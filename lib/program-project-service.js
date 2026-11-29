const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'all', 'please',
  'loaded', 'program', 'project', 'jira', 'issues', 'tickets'
]);

const OVERVIEW_PATTERNS = [
  'summarize',
  'summary',
  'summarise',
  'overview',
  'group',
  'breakdown',
  'distribution',
  'all issues',
  'all tickets',
  'highlight'
];

let programProjectContext = {
  loaded: false,
  projectName: '',
  loadedAt: null,
  issues: [],
  chunks: [],
  metadata: {
    totalIssues: 0,
    totalChunks: 0
  }
};

function extractFieldText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(extractFieldText).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    if (v.value) return extractFieldText(v.value);
    if (v.name) return extractFieldText(v.name);
    if (v.text) return v.text;
    if (v.content) return extractFieldText(v.content);
    return Object.values(v).map(extractFieldText).filter(Boolean).join(' ');
  }
  return String(v);
}

function formatIssueChunk(issue) {
  const f = issue?.fields || {};
  const issueType = f.issuetype?.name || issue?.issuetype || 'Unknown';
  const status = f.status?.name || issue?.status || 'Unknown';
  const priority = f.priority?.name || issue?.priority || '';
  const summary = f.summary || issue?.summary || '';
  const program = extractFieldText(f.customfield_15309).trim();
  const domain = extractFieldText(f.customfield_10130).trim();
  const application = extractFieldText(f.customfield_11002).trim();
  const testPhase = extractFieldText(f.customfield_10949).trim();
  const scenario = extractFieldText(f.customfield_18605).trim();
  const components = (f.components || []).map(c => c?.name || c).filter(Boolean).join(', ');
  const labels = (f.labels || []).filter(Boolean).join(', ');
  const desc = extractFieldText(f.description).replace(/\s+/g, ' ').trim().slice(0, 600);

  return [
    `Issue Key: ${issue?.key || 'UNKNOWN'}`,
    `Issue Type: ${issueType} | Status: ${status}${priority ? ` | Priority: ${priority}` : ''}`,
    `Summary: ${summary}`,
    program ? `Program/Project: ${program}` : '',
    domain || application ? `Domain: ${domain || '-'} | Application: ${application || '-'}` : '',
    testPhase ? `Test Phase: ${testPhase}` : '',
    scenario ? `Scenario: ${scenario}` : '',
    components ? `Components: ${components}` : '',
    labels ? `Labels: ${labels}` : '',
    desc ? `Description: ${desc}` : ''
  ].filter(Boolean).join('\n');
}

function getProgramProjectContext() {
  return programProjectContext;
}

function setProgramProjectContext({ projectName = '', issues = [] } = {}) {
  const safeIssues = Array.isArray(issues) ? issues : [];
  const chunks = safeIssues.map(formatIssueChunk).filter(Boolean);

  programProjectContext = {
    loaded: safeIssues.length > 0 || Boolean(String(projectName || '').trim()),
    projectName: String(projectName || '').trim(),
    loadedAt: new Date().toISOString(),
    issues: safeIssues,
    chunks,
    metadata: {
      totalIssues: safeIssues.length,
      totalChunks: chunks.length
    }
  };

  return programProjectContext;
}

function isOverviewQuery(question) {
  const lower = String(question || '').toLowerCase();
  return OVERVIEW_PATTERNS.some(p => lower.includes(p));
}

function pickDiverseChunks(chunks, maxResults) {
  if (chunks.length <= maxResults) return chunks.slice(0, maxResults);
  const byType = new Map();
  chunks.forEach(chunk => {
    const m = chunk.match(/^Issue Type:\s*([^|\n]+)/m);
    const key = m ? m[1].trim() : 'Other';
    if (!byType.has(key)) byType.set(key, []);
    byType.get(key).push(chunk);
  });

  const lists = Array.from(byType.values());
  const selected = [];
  let idx = 0;
  while (selected.length < maxResults) {
    let added = false;
    for (const list of lists) {
      if (selected.length >= maxResults) break;
      if (idx < list.length) {
        selected.push(list[idx]);
        added = true;
      }
    }
    if (!added) break;
    idx += 1;
  }
  return selected;
}

function searchProgramProjectChunks(question, maxResults = 10) {
  if (!programProjectContext.loaded || !programProjectContext.chunks.length) {
    return [];
  }

  const limit = Math.max(1, Number(maxResults) || 10);
  const qText = String(question || '').trim();
  const qLower = qText.toLowerCase();

  const tokens = qLower
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  if (!tokens.length || isOverviewQuery(qText)) {
    const scoredOverview = programProjectContext.chunks.map((chunk, idx) => {
      const lower = chunk.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (lower.includes(t)) score += 3;
      }
      return { chunk, score, idx };
    });
    const matched = scoredOverview.filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.idx - b.idx);
    if (matched.length >= limit) {
      return matched.slice(0, limit).map(x => x.chunk);
    }
    const diverse = pickDiverseChunks(programProjectContext.chunks, limit);
    if (!matched.length) return diverse;
    const seen = new Set(matched.map(x => x.chunk));
    const combined = matched.map(x => x.chunk);
    for (const ch of diverse) {
      if (combined.length >= limit) break;
      if (!seen.has(ch)) {
        seen.add(ch);
        combined.push(ch);
      }
    }
    return combined;
  }

  const scored = [];
  programProjectContext.chunks.forEach((chunk, idx) => {
    const lower = chunk.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (lower.includes(token)) {
        score += 3;
        if (lower.includes(`issue key: ${token}`)) score += 12;
      }
    }
    if (qLower.length > 6 && lower.includes(qLower)) {
      score += 10;
    }
    if (score > 0) {
      scored.push({ chunk, score, idx });
    }
  });

  if (!scored.length) {
    return pickDiverseChunks(programProjectContext.chunks, Math.min(limit, 8));
  }

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, limit).map(x => x.chunk);
}

function getProgramProjectStatus() {
  return {
    loaded: programProjectContext.loaded,
    projectName: programProjectContext.projectName,
    loadedAt: programProjectContext.loadedAt,
    totalIssues: programProjectContext.metadata.totalIssues,
    totalChunks: programProjectContext.metadata.totalChunks
  };
}

function resetProgramProjectContext() {
  programProjectContext = {
    loaded: false,
    projectName: '',
    loadedAt: null,
    issues: [],
    chunks: [],
    metadata: {
      totalIssues: 0,
      totalChunks: 0
    }
  };
}

module.exports = {
  getProgramProjectContext,
  setProgramProjectContext,
  getProgramProjectStatus,
  resetProgramProjectContext,
  searchProgramProjectChunks
};
