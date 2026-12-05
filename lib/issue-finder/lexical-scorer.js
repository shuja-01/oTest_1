'use strict';

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'can', 'could',
  'did', 'do', 'does', 'done', 'for', 'from', 'get', 'gets', 'getting', 'got',
  'had', 'has', 'have', 'having', 'here', 'how', 'i', 'if', 'in', 'into', 'is',
  'it', 'its', 'just', 'like', 'may', 'me', 'more', 'most', 'my', 'need', 'no',
  'not', 'now', 'of', 'on', 'only', 'or', 'other', 'our', 'out', 'over', 'please',
  'same', 'see', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their',
  'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to',
  'too', 'under', 'up', 'us', 'use', 'used', 'using', 'very', 'want', 'was', 'we',
  'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with',
  'would', 'you', 'your', 'issue', 'issues', 'ticket', 'tickets', 'jira', 'problem',
  'check', 'find', 'similar', 'duplicate', 'already', 'exists', 'exist', 'logged',
  'reported', 'happening', 'occurs', 'occurring', 'seeing', 'getting', 'after', 'before'
]);

const GENERIC_JQL_TERMS = new Set([
  'error', 'fail', 'failed', 'failure', 'bug', 'defect', 'working', 'work',
  'broken', 'unable', 'cannot', 'cant', 'doesnt', 'showing', 'page', 'screen',
  'button', 'click', 'user', 'users', 'system', 'application', 'app', 'data'
]);

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_/-]+/g, ' ')
    .split(/\s+/)
    .map(t => t.replace(/^[-_/]+|[-_/]+$/g, ''))
    .filter(t => t.length >= 2 && !STOP_WORDS.has(t));
}

function uniqueOrdered(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const val = String(raw || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
  }
  return out;
}

function extractBigrams(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i].length >= 3 && tokens[i + 1].length >= 3) {
      out.push(`${tokens[i]} ${tokens[i + 1]}`);
    }
  }
  return uniqueOrdered(out).slice(0, 6);
}

function buildFallbackQueryPlan(query) {
  const tokens = uniqueOrdered(tokenize(query));
  const specific = tokens.filter(t => !GENERIC_JQL_TERMS.has(t));
  const coreKeywords = (specific.length >= 2 ? specific : tokens).slice(0, 8);
  const phrases = extractBigrams(coreKeywords).slice(0, 4);

  return {
    interpretedQuery: String(query || '').trim().slice(0, 220),
    coreKeywords,
    synonyms: [],
    phrases,
    aiUsed: false
  };
}

function buildTermWeights(terms, candidates) {
  const docCount = Math.max(1, candidates.length);
  const weights = new Map();
  for (const term of terms) {
    const lower = term.toLowerCase();
    let df = 0;
    for (const c of candidates) {
      const hay = `${c.summary} ${c.descriptionExcerpt} ${c.components.join(' ')} ${c.labels.join(' ')}`.toLowerCase();
      if (hay.includes(lower)) df += 1;
    }
    const idf = Math.log((docCount + 1) / (df + 1)) + 1;
    weights.set(lower, idf);
  }
  return weights;
}

function scoreLexicalCandidates(query, queryPlan, candidates, exactKeys = []) {
  const exactSet = new Set((exactKeys || []).map(k => k.toUpperCase()));
  const coreTerms = uniqueOrdered([
    ...(queryPlan.coreKeywords || []),
    ...tokenize(query)
  ]).slice(0, 14);
  const synTerms = uniqueOrdered(queryPlan.synonyms || []).slice(0, 10);
  const phrases = uniqueOrdered(queryPlan.phrases || []).slice(0, 6);

  const coreWeights = buildTermWeights(coreTerms, candidates);
  const totalCoreWeight = Array.from(coreWeights.values()).reduce((sum, w) => sum + w, 0) || 1;

  return candidates.map(issue => {
    const summaryLower = issue.summary.toLowerCase();
    const descLower = `${issue.description} ${(issue.comments || []).map(c => c.body).join(' ')}`.toLowerCase();
    const metaLower = `${issue.components.join(' ')} ${issue.labels.join(' ')} ${issue.programProject} ${issue.issueType}`.toLowerCase();

    const matchedSummary = [];
    const matchedDesc = [];
    const matchedMeta = [];
    const matchedSynonyms = [];
    const matchedPhrases = [];

    let sumW = 0;
    let descW = 0;
    let metaW = 0;

    for (const term of coreTerms) {
      const lower = term.toLowerCase();
      const w = coreWeights.get(lower) || 1;
      if (summaryLower.includes(lower)) {
        sumW += w;
        matchedSummary.push(term);
      }
      if (descLower.includes(lower)) {
        descW += w;
        matchedDesc.push(term);
      }
      if (metaLower.includes(lower)) {
        metaW += w;
        matchedMeta.push(term);
      }
    }

    for (const syn of synTerms) {
      const lower = syn.toLowerCase();
      if (summaryLower.includes(lower) || descLower.includes(lower)) {
        matchedSynonyms.push(syn);
      }
    }

    for (const phrase of phrases) {
      const lower = phrase.toLowerCase();
      if (summaryLower.includes(lower) || descLower.includes(lower)) {
        matchedPhrases.push(phrase);
      }
    }

    const summaryRatio = Math.min(1, sumW / totalCoreWeight);
    const descRatio = Math.min(1, descW / totalCoreWeight);
    const metaRatio = Math.min(1, metaW / totalCoreWeight);
    const phraseRatio = phrases.length ? Math.min(1, matchedPhrases.length / Math.min(3, phrases.length)) : 0;
    const synBonus = synTerms.length ? Math.min(12, (matchedSynonyms.length / Math.min(4, synTerms.length)) * 12) : 0;

    let keywordScore = Math.round(
      summaryRatio * 54 +
      descRatio * 22 +
      phraseRatio * 14 +
      metaRatio * 6 +
      synBonus
    );

    const matchSignals = [];
    if (exactSet.has(issue.key.toUpperCase())) {
      keywordScore = 100;
      matchSignals.push('Exact key match');
    }
    if (matchedPhrases.length > 0) {
      matchSignals.push(`Phrase: "${matchedPhrases[0]}"`);
    }
    if (matchedSummary.length > 0) {
      matchSignals.push(`Summary: ${matchedSummary.slice(0, 3).join(', ')}`);
    }
    if (matchedMeta.length > 0) {
      matchSignals.push(`Tags: ${matchedMeta.slice(0, 2).join(', ')}`);
    }
    if (matchedSynonyms.length > 0) {
      matchSignals.push(`Related term: ${matchedSynonyms.slice(0, 2).join(', ')}`);
    }
    if (matchedDesc.length > 0 && matchedSummary.length === 0) {
      matchSignals.push(`In description: ${matchedDesc.slice(0, 3).join(', ')}`);
    }

    keywordScore = Math.max(1, Math.min(100, keywordScore));

    return {
      ...issue,
      keywordScore,
      matchSignals: matchSignals.slice(0, 4),
      matchedTerms: uniqueOrdered([...matchedSummary, ...matchedDesc, ...matchedSynonyms]).slice(0, 8)
    };
  });
}

module.exports = {
  tokenize,
  uniqueOrdered,
  extractBigrams,
  buildFallbackQueryPlan,
  scoreLexicalCandidates
};
