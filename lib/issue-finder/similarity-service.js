'use strict';

const { callInternalLlm } = require('../ai-client');
const { logWarn } = require('../logger');
const {
  buildQueryUnderstandingMessages,
  buildSemanticBatchMessages
} = require('../prompts/issue-finder-prompts');
const {
  getProgramFieldConfig,
  escapeJqlValue,
  sanitizeJqlText,
  fetchIssueByKey,
  searchJiraIssues
} = require('./jira-helpers');
const {
  uniqueOrdered,
  buildFallbackQueryPlan,
  scoreLexicalCandidates
} = require('./lexical-scorer');
const { parseJsonObject, analyzeIssueImage } = require('./image-analyzer');

const ISSUE_KEY_RE = /\b([A-Z][A-Z0-9_]{1,15}-\d+)\b/g;

function getRuntimeLimits() {
  return {
    maxCandidates: Math.min(100, Math.max(15, Number(process.env.ISSUE_FINDER_MAX_CANDIDATES || 50))),
    aiTopN: Math.min(30, Math.max(5, Number(process.env.ISSUE_FINDER_AI_TOP_N || 20))),
    aiBatchSize: Math.min(8, Math.max(2, Number(process.env.ISSUE_FINDER_AI_BATCH_SIZE || 5))),
    aiEnabled: process.env.INTERNAL_LLM_ENABLED === 'true'
  };
}

async function understandQuery(query, scope, signal) {
  const fallback = buildFallbackQueryPlan(query);
  const { aiEnabled } = getRuntimeLimits();
  if (!aiEnabled) return fallback;

  try {
    const llm = await callInternalLlm({
      messages: buildQueryUnderstandingMessages(query, scope),
      temperature: 0.05,
      signal
    });
    if (llm.blocked || !llm.content) return fallback;
    const parsed = parseJsonObject(llm.content);
    const coreKeywords = uniqueOrdered([
      ...(Array.isArray(parsed.coreKeywords) ? parsed.coreKeywords : []),
      ...fallback.coreKeywords
    ]).slice(0, 8);
    const synonyms = uniqueOrdered(Array.isArray(parsed.synonyms) ? parsed.synonyms : []).slice(0, 8);
    const phrases = uniqueOrdered([
      ...(Array.isArray(parsed.phrases) ? parsed.phrases : []),
      ...fallback.phrases
    ]).slice(0, 4);

    return {
      interpretedQuery: String(parsed.interpretedQuery || fallback.interpretedQuery).trim().slice(0, 260),
      coreKeywords,
      synonyms,
      phrases,
      aiUsed: true,
      model: llm.model || ''
    };
  } catch (err) {
    if (err.name === 'ClientAbortError') throw err;
    logWarn('ISSUE-FINDER', `Query understanding fell back to lexical mode: ${err.message}`);
    return fallback;
  }
}

function buildScopeClauses({ programProject, issueType, includeResolved }) {
  const clauses = [];
  const { fieldName } = getProgramFieldConfig();

  if (programProject && programProject !== 'ALL') {
    clauses.push(`"${escapeJqlValue(fieldName)}" = "${escapeJqlValue(programProject)}"`);
  }
  if (issueType && issueType !== 'ALL') {
    clauses.push(`issuetype = "${escapeJqlValue(issueType)}"`);
  }
  if (!includeResolved) {
    clauses.push('resolution = Unresolved');
  }
  return clauses;
}

function buildSearchPasses(query, queryPlan, scopeClauses) {
  const prefix = scopeClauses.length ? `${scopeClauses.join(' AND ')} AND ` : '';
  const suffix = ' ORDER BY updated DESC';
  const passes = [];

  const summaryTerms = (queryPlan.coreKeywords || []).slice(0, 5).map(sanitizeJqlText).filter(Boolean);
  if (summaryTerms.length > 0) {
    const expr = summaryTerms.slice(0, 4).map(t => `summary ~ "${escapeJqlValue(t)}"`).join(' OR ');
    passes.push({ label: 'Summary keywords', jql: `${prefix}(${expr})${suffix}` });
  }

  const rawText = sanitizeJqlText(query).split(' ').slice(0, 8).join(' ');
  if (rawText.length >= 3) {
    passes.push({ label: 'Full-text search', jql: `${prefix}text ~ "${escapeJqlValue(rawText)}"${suffix}` });
  }

  const expanded = uniqueOrdered([
    ...(queryPlan.phrases || []).slice(0, 2),
    ...(queryPlan.synonyms || []).slice(0, 4),
    ...(queryPlan.coreKeywords || []).slice(0, 4)
  ]).map(sanitizeJqlText).filter(t => t.length >= 3).slice(0, 6);

  if (expanded.length > 0) {
    const expr = expanded.map(t => `text ~ "${escapeJqlValue(t)}"`).join(' OR ');
    passes.push({ label: 'Synonym & phrase expansion', jql: `${prefix}(${expr})${suffix}` });
  }

  return passes.slice(0, 3);
}

async function retrieveCandidates(jiraFetch, baseUrl, query, queryPlan, scope) {
  const { maxCandidates } = getRuntimeLimits();
  const byKey = new Map();
  const executedQueries = [];

  const exactKeys = uniqueOrdered(Array.from(String(query || '').toUpperCase().matchAll(ISSUE_KEY_RE), m => m[1])).slice(0, 3);
  for (const key of exactKeys) {
    const exactIssue = await fetchIssueByKey(jiraFetch, baseUrl, key);
    if (exactIssue) byKey.set(exactIssue.key, exactIssue);
  }

  const scopeClauses = buildScopeClauses(scope);
  const passes = buildSearchPasses(query, queryPlan, scopeClauses);

  for (const pass of passes) {
    if (byKey.size >= maxCandidates) break;
    try {
      const remaining = Math.max(15, maxCandidates - byKey.size);
      const result = await searchJiraIssues(jiraFetch, baseUrl, pass.jql, Math.min(45, remaining + 10));
      executedQueries.push({ label: pass.label, jql: pass.jql, total: result.total, fetched: result.issues.length });
      for (const issue of result.issues) {
        if (!byKey.has(issue.key)) byKey.set(issue.key, issue);
        if (byKey.size >= maxCandidates) break;
      }
    } catch (err) {
      logWarn('ISSUE-FINDER', `JQL pass "${pass.label}" failed: ${err.message}`);
      executedQueries.push({ label: pass.label, jql: pass.jql, error: err.message });
    }
  }

  return {
    exactKeys,
    candidates: Array.from(byKey.values()),
    executedQueries
  };
}

async function runAiRerank(query, queryPlan, rankedLexical, signal) {
  const { aiEnabled, aiTopN, aiBatchSize } = getRuntimeLimits();
  if (!aiEnabled || rankedLexical.length === 0) {
    return { assessments: new Map(), aiRerankedCount: 0, aiWarning: aiEnabled ? '' : 'Internal AI is disabled — showing lexical relevance scores.' };
  }

  const topSlice = rankedLexical.slice(0, aiTopN);
  const batches = [];
  for (let i = 0; i < topSlice.length; i += aiBatchSize) {
    batches.push(topSlice.slice(i, i + aiBatchSize));
  }

  const assessments = new Map();
  let aiWarning = '';
  let cursor = 0;

  async function worker() {
    while (cursor < batches.length) {
      const batch = batches[cursor++];
      try {
        const llm = await callInternalLlm({
          messages: buildSemanticBatchMessages(query, queryPlan, batch),
          temperature: 0.05,
          signal
        });
        if (llm.blocked || !llm.content) continue;
        const parsed = parseJsonObject(llm.content);
        for (const item of parsed.assessments || []) {
          if (!item?.key) continue;
          const score = Math.max(0, Math.min(100, Math.round(Number(item.aiRelevance) || 0)));
          assessments.set(String(item.key).toUpperCase(), {
            aiRelevance: score,
            confidence: ['High', 'Medium', 'Low'].includes(item.confidence) ? item.confidence : (score >= 70 ? 'High' : score >= 45 ? 'Medium' : 'Low'),
            explanation: String(item.explanation || '').trim().slice(0, 420),
            sharedConcepts: Array.isArray(item.sharedConcepts) ? item.sharedConcepts.slice(0, 5) : [],
            importantDifferences: Array.isArray(item.importantDifferences) ? item.importantDifferences.slice(0, 5) : []
          });
        }
      } catch (err) {
        if (err.name === 'ClientAbortError') throw err;
        logWarn('ISSUE-FINDER', `AI rerank batch failed: ${err.message}`);
        aiWarning = 'AI semantic reranking was partially unavailable; lexical fallback applied.';
      }
    }
  }

  const workers = Array.from({ length: Math.min(2, batches.length) }, () => worker());
  await Promise.all(workers);

  return { assessments, aiRerankedCount: assessments.size, aiWarning };
}

function buildVerdict(results) {
  if (!results.length) {
    return {
      code: 'NO_MATCHES',
      title: 'No Similar Tickets Found',
      summary: 'No matching Jira tickets were found in the selected scope. You are likely clear to create a new ticket (or broaden filters to include resolved issues).'
    };
  }
  const top = results[0];
  const highCount = results.filter(r => r.overallScore >= 75).length;
  const medCount = results.filter(r => r.overallScore >= 50 && r.overallScore < 75).length;

  if (top.overallScore >= 78) {
    return {
      code: 'LIKELY_DUPLICATE',
      title: `Likely Duplicate Detected (${top.key} — ${top.overallScore}%)`,
      summary: `${highCount} high-confidence match${highCount === 1 ? '' : 'es'} found. Review ${top.key} before raising a new Jira ticket to avoid duplication.`
    };
  }
  if (top.overallScore >= 55) {
    return {
      code: 'POSSIBLE_OVERLAP',
      title: `Possible Overlap Found (Top: ${top.key} — ${top.overallScore}%)`,
      summary: `${highCount + medCount} related ticket${highCount + medCount === 1 ? '' : 's'} touch the same area or symptoms. Compare details to decide whether to link or create new.`
    };
  }
  return {
    code: 'LOW_OVERLAP',
    title: `Low Overlap (Top: ${top.key} — ${top.overallScore}%)`,
    summary: 'Returned candidates share partial keywords only. Review the top few items quickly, otherwise it looks safe to create a new Jira ticket.'
  };
}

async function runSimilaritySearch({ jiraFetch, session, query, imageDataUrl, imageName, programProject, issueType, includeResolved, signal }) {
  const startedAt = Date.now();
  const scope = {
    programProject: String(programProject || 'ALL').trim() || 'ALL',
    issueType: String(issueType || 'ALL').trim() || 'ALL',
    includeResolved: Boolean(includeResolved)
  };

  let imageAnalysis = null;
  let effectiveQuery = String(query || '').trim();
  let queryPlan;

  if (imageDataUrl) {
    imageAnalysis = await analyzeIssueImage({ imageDataUrl, imageName, userHint: effectiveQuery, scope, signal });
    effectiveQuery = imageAnalysis.effectiveQuery || effectiveQuery || imageAnalysis.issueSummary;
    queryPlan = {
      interpretedQuery: imageAnalysis.issueSummary,
      coreKeywords: imageAnalysis.coreKeywords,
      synonyms: imageAnalysis.synonyms,
      phrases: imageAnalysis.phrases,
      aiUsed: true,
      model: imageAnalysis.model || ''
    };
  } else {
    queryPlan = await understandQuery(effectiveQuery, scope, signal);
  }

  const { exactKeys, candidates, executedQueries } = await retrieveCandidates(
    jiraFetch,
    session.baseUrl,
    effectiveQuery,
    queryPlan,
    scope
  );

  const lexicalRanked = scoreLexicalCandidates(effectiveQuery, queryPlan, candidates, exactKeys)
    .sort((a, b) => b.keywordScore - a.keywordScore);

  const { assessments, aiRerankedCount, aiWarning } = await runAiRerank(effectiveQuery, queryPlan, lexicalRanked, signal);

  const exactSet = new Set(exactKeys.map(k => k.toUpperCase()));
  const results = lexicalRanked.map(issue => {
    const ai = assessments.get(issue.key.toUpperCase()) || null;
    const isExact = exactSet.has(issue.key.toUpperCase());
    const overallScore = isExact
      ? 100
      : ai
        ? Math.round(ai.aiRelevance * 0.65 + issue.keywordScore * 0.35)
        : issue.keywordScore;
    const matchTier = overallScore >= 75 ? 'high' : overallScore >= 50 ? 'medium' : 'low';

    return {
      ...issue,
      overallScore,
      matchTier,
      aiRelevance: ai ? ai.aiRelevance : null,
      confidence: ai ? ai.confidence : (matchTier === 'high' ? 'High' : matchTier === 'medium' ? 'Medium' : 'Low'),
      explanation: ai?.explanation || (
        issue.matchSignals.length
          ? `Matched on ${issue.matchSignals.join(' • ')}.`
          : 'Partial lexical similarity with your query.'
      ),
      sharedConcepts: ai?.sharedConcepts || issue.matchedTerms.slice(0, 4),
      importantDifferences: ai?.importantDifferences || [],
      aiScored: Boolean(ai)
    };
  }).sort((a, b) => b.overallScore - a.overallScore || b.keywordScore - a.keywordScore);

  const issueTypeCounts = {};
  for (const item of results) {
    issueTypeCounts[item.issueType] = (issueTypeCounts[item.issueType] || 0) + 1;
  }

  return {
    query: effectiveQuery,
    originalQuery: String(query || '').trim(),
    imageAnalysis,
    scope,
    queryPlan,
    verdict: buildVerdict(results),
    results,
    issueTypeCounts,
    stats: {
      candidateCount: candidates.length,
      resultCount: results.length,
      aiRerankedCount,
      aiEnabled: getRuntimeLimits().aiEnabled,
      aiWarning,
      durationMs: Date.now() - startedAt,
      executedQueries
    }
  };
}

module.exports = {
  runSimilaritySearch
};
