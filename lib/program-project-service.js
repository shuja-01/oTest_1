const { formatRichIssueChunk } = require('./server/jira-analytics');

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

function formatIssueChunk(issue) {
  return formatRichIssueChunk(issue, { maxDescChars: 600 });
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

  const wantsDefect = /\b(defect|defects|bug|bugs|severity|production|prod|environment)\b/i.test(qLower);
  const wantsStory = /\b(story|stories|ust|requirement|requirements|epic|coverage)\b/i.test(qLower);

  if (!tokens.length || isOverviewQuery(qText)) {
    const scoredOverview = programProjectContext.chunks.map((chunk, idx) => {
      const lower = chunk.toLowerCase();
      let score = 0;
      for (const t of tokens) {
        if (lower.includes(t)) score += 3;
      }
      if (wantsDefect && /^issue type:\s*(defect|bug|incident)/im.test(chunk)) score += 5;
      if (wantsStory && /^issue type:\s*.*(story|ust|requirement|epic)/im.test(chunk)) score += 5;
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
    if (wantsDefect && /^issue type:\s*(defect|bug|incident)/im.test(chunk)) {
      score += 5;
    }
    if (wantsStory && /^issue type:\s*.*(story|ust|requirement|epic)/im.test(chunk)) {
      score += 4;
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
