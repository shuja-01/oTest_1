const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'all', 'sources',
  'across', 'compare', 'between', 'please', 'loaded', 'using', 'based'
]);

function tokenizeQuestion(question) {
  return String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));
}

function selectJiraContextExcerpts(jiraContextState, question, maxChars = 6500) {
  if (!jiraContextState?.loaded || !jiraContextState.count) return [];

  const tokens = tokenizeQuestion(question);
  const analytics = jiraContextState.analytics || {};
  const typeSummary = Object.entries(analytics.issueTypeDistribution || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  const statusSummary = Object.entries(analytics.statusDistribution || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');

  const overviewText = [
    `Domain: ${jiraContextState.domain || 'All'} | Application: ${jiraContextState.application || 'All'}`,
    jiraContextState.programProject ? `Program/Project: ${jiraContextState.programProject}` : '',
    `Issues Loaded: ${jiraContextState.count} of ${jiraContextState.total ?? jiraContextState.count}`,
    typeSummary ? `Issue Types: ${typeSummary}` : '',
    statusSummary ? `Statuses: ${statusSummary}` : '',
    analytics.scenarios?.length ? `Top Scenarios: ${analytics.scenarios.slice(0, 10).join(', ')}` : ''
  ].filter(Boolean).join('\n');

  const excerpts = [
    {
      sourceCategory: 'Jira',
      title: `Jira Overview (${jiraContextState.application || jiraContextState.programProject || 'Active Context'})`,
      content: overviewText
    }
  ];

  const issues = Array.isArray(jiraContextState.issues) ? jiraContextState.issues : [];
  if (issues.length > 0) {
    const scored = issues.map((issue, idx) => {
      const hay = `${issue.key} ${issue.summary} ${issue.issuetype} ${issue.status} ${issue.testPhase} ${issue.scenario} ${(issue.components || []).join(' ')} ${(issue.labels || []).join(' ')}`.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (hay.includes(t)) score += 3;
      }
      if (String(question || '').toLowerCase().includes(String(issue.key || '').toLowerCase())) {
        score += 15;
      }
      return { issue, score, idx };
    });

    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    const chosen = scored.slice(0, 28).map(s => s.issue);
    const issueLines = chosen.map(i =>
      `- ${i.key} [${i.issuetype || 'Issue'} | ${i.status || 'Unknown'}${i.priority ? ` | ${i.priority}` : ''}] ${i.summary}` +
      (i.testPhase ? ` | Phase: ${i.testPhase}` : '') +
      (i.scenario ? ` | Scenario: ${i.scenario}` : '')
    );

    let body = issueLines.join('\n');
    if (body.length > maxChars) {
      body = body.slice(0, maxChars) + '\n... [truncated]';
    }

    excerpts.push({
      sourceCategory: 'Jira',
      title: `Jira Matching Work Items (${chosen.length} of ${issues.length})`,
      content: body
    });
  }

  return excerpts;
}

function buildUnifiedContext({
  question,
  requestedSources = null,
  jiraContextState = null,
  programStatus = null,
  programAnalyticsState = null,
  searchProgramProjectChunks = null,
  bitbucketStatus = null,
  searchBitbucketChunks = null,
  confluenceStatus = null,
  searchConfluenceChunks = null,
  documentStatus = null,
  searchMultiDocumentChunks = null
}) {
  const allowSet = Array.isArray(requestedSources) && requestedSources.length > 0
    ? new Set(requestedSources.map(s => String(s || '').toLowerCase()))
    : null;
  const isAllowed = key => !allowSet || allowSet.has(key);

  const activeSources = [];
  const allExcerpts = [];

  // 1. Jira Context
  if (isAllowed('jira') && jiraContextState?.loaded && jiraContextState.count > 0) {
    const jiraExcerpts = selectJiraContextExcerpts(jiraContextState, question, 5500);
    if (jiraExcerpts.length > 0) {
      activeSources.push({
        key: 'jira',
        label: 'Jira Context',
        detail: `${jiraContextState.count} issues`
      });
      allExcerpts.push(...jiraExcerpts);
    }
  }

  // 2. Program Knowledge
  if (isAllowed('program') && programStatus?.loaded && typeof searchProgramProjectChunks === 'function') {
    const progChunks = searchProgramProjectChunks(question, 6) || [];
    const progAnalytics = programAnalyticsState?.analytics;
    const typeLine = progAnalytics
      ? Object.entries(progAnalytics.issueTypeDistribution || {}).map(([k, v]) => `${k}: ${v}`).join(', ')
      : '';

    activeSources.push({
      key: 'program',
      label: 'Program KB',
      detail: `${programStatus.projectName || 'Program'} (${programStatus.totalIssues || 0} issues)`
    });

    if (typeLine) {
      allExcerpts.push({
        sourceCategory: 'Program KB',
        title: `Program KB Summary (${programStatus.projectName})`,
        content: `Program/Project: ${programStatus.projectName}\nTotal Issues: ${programStatus.totalIssues}\nIssue Types: ${typeLine}`
      });
    }

    progChunks.slice(0, 5).forEach((chunk, idx) => {
      const text = typeof chunk === 'string' ? chunk : String(chunk?.content || chunk?.text || '');
      if (!text.trim()) return;
      allExcerpts.push({
        sourceCategory: 'Program KB',
        title: `Program KB Excerpt #${idx + 1} (${programStatus.projectName})`,
        content: text.slice(0, 1500)
      });
    });
  }

  // 3. Bitbucket Repositories
  if (isAllowed('bitbucket') && bitbucketStatus?.loaded && typeof searchBitbucketChunks === 'function') {
    const bbChunks = searchBitbucketChunks(question, 6) || [];
    if (bbChunks.length > 0) {
      activeSources.push({
        key: 'bitbucket',
        label: 'Bitbucket',
        detail: `${bitbucketStatus.repository} (${bitbucketStatus.totalFiles || 0} files)`
      });
      bbChunks.forEach(chunk => {
        const rawTitle = chunk.title || chunk.path || 'Code';
        const title = rawTitle.startsWith('[') ? rawTitle : `${chunk.repository || bitbucketStatus.repository} • ${rawTitle}`;
        allExcerpts.push({
          sourceCategory: 'Bitbucket',
          title,
          content: String(chunk.content || '').slice(0, 1600)
        });
      });
    }
  }

  // 4. Confluence Pages
  if (isAllowed('confluence') && confluenceStatus?.loaded && typeof searchConfluenceChunks === 'function') {
    const confChunks = searchConfluenceChunks(question, 5) || [];
    if (confChunks.length > 0) {
      activeSources.push({
        key: 'confluence',
        label: 'Confluence',
        detail: `${confluenceStatus.totalPages || 0} pages`
      });
      confChunks.forEach(chunk => {
        allExcerpts.push({
          sourceCategory: 'Confluence',
          title: chunk.title || 'Confluence Page',
          content: String(chunk.content || '').slice(0, 1600)
        });
      });
    }
  }

  // 5. Uploaded Documents (Multi-Document Library)
  if (
    isAllowed('document') &&
    documentStatus?.loaded &&
    documentStatus?.hasActiveDocuments !== false &&
    typeof searchMultiDocumentChunks === 'function'
  ) {
    const docChunks = searchMultiDocumentChunks(question, { maxResults: 5 }) || [];
    if (docChunks.length > 0) {
      const docCount = documentStatus.activeDocuments || documentStatus.totalDocuments || 1;
      activeSources.push({
        key: 'document',
        label: 'Documents',
        detail: docCount > 1 ? `${docCount} documents` : (documentStatus.fileName || '1 document')
      });
      docChunks.forEach(chunk => {
        allExcerpts.push({
          sourceCategory: 'Document',
          title: `${chunk.fileName} (Chunk #${chunk.chunkIndex})`,
          content: String(chunk.text || '').slice(0, 1500)
        });
      });
    }
  }

  // Bound total prompt size cleanly (~26,000 chars) while preserving excerpts from every active source
  const MAX_TOTAL_CHARS = 26000;
  let usedChars = 0;
  const boundedExcerpts = [];

  for (const ex of allExcerpts) {
    if (usedChars >= MAX_TOTAL_CHARS) break;
    const remaining = MAX_TOTAL_CHARS - usedChars;
    const trimmedContent = ex.content.length > remaining
      ? ex.content.slice(0, remaining) + '\n... [truncated]'
      : ex.content;
    usedChars += trimmedContent.length;
    boundedExcerpts.push({
      ...ex,
      content: trimmedContent
    });
  }

  const promptContext = boundedExcerpts
    .map((ex, idx) => `### [Source ${idx + 1} | ${ex.sourceCategory}] ${ex.title}\n${ex.content}`)
    .join('\n\n---\n\n');

  const sources = boundedExcerpts.map((ex, idx) => ({
    sourceId: idx + 1,
    sourceCategory: ex.sourceCategory,
    title: `[${ex.sourceCategory}] ${ex.title}`,
    preview: ex.content.length > 210 ? ex.content.slice(0, 210) + '...' : ex.content
  }));

  return {
    activeSources,
    excerpts: boundedExcerpts,
    promptContext,
    sources
  };
}

function buildUnifiedSystemPrompt(activeSources) {
  const sourceList = activeSources.map(s => `- ${s.label}: ${s.detail}`).join('\n');
  return `You are the Unified Application Knowledge Assistant answering across multiple enterprise knowledge sources simultaneously.

ACTIVE KNOWLEDGE SOURCES:
${sourceList}

STRICT RULES:
1. Use ONLY the supplied excerpts from the active sources above. Never invent Jira keys, code paths, Confluence pages, metrics, or requirements.
2. ALWAYS cite the exact source tag and identifier inline — e.g., **[Jira: KEY-123]**, **[Program KB]**, **[Bitbucket: path/to/file.js]**, **[Confluence: Page Title]**, or **[Document: report.docx]**.
3. Synthesize and connect insights across sources! When asked to compare, verify alignment, or identify gaps, clearly separate:
   - What is confirmed across sources
   - Any discrepancies or mismatches between specs/docs, code, and Jira tickets
   - Missing coverage or open gaps
4. If a specific source has no relevant excerpt for the question, state that transparently instead of guessing.
5. If none of the supplied excerpts contain information related to the question, respond:
   "The answer was not found in the currently loaded knowledge sources."
6. Format responses cleanly with markdown headings (## / ###) and concise bullet points.`;
}

module.exports = {
  buildUnifiedContext,
  buildUnifiedSystemPrompt
};
