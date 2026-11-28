const {
  selectFilesForIndexing,
  buildRepositoryChunks
} = require('./bitbucket/indexing');

let bitbucketContext = createEmptyContext();

function createEmptyContext() {
  return {
    loaded: false,
    projectKey: '',
    repoSlug: '',
    repository: null,
    branch: '',
    loadedAt: null,
    details: null,
    branches: [],
    commits: [],
    pullRequests: [],
    files: [],
    chunks: [],
    metadata: {
      totalFiles: 0,
      totalChunks: 0,
      totalBranches: 0,
      totalCommits: 0,
      totalPullRequests: 0,
      totalCharacters: 0
    }
  };
}

function getBitbucketContext() {
  return bitbucketContext;
}

function setBitbucketContext({
  projectKey = '',
  repoSlug = '',
  repository,
  branch = '',
  details = null,
  branches = [],
  commits = [],
  pullRequests = [],
  files = [],
  chunks
}) {
  const computedChunks = Array.isArray(chunks)
    ? chunks
    : buildRepositoryChunks({
        projectKey,
        repoSlug,
        branch,
        details,
        branches,
        commits,
        pullRequests,
        files
      });

  const totalCharacters = files.reduce((sum, f) => sum + String(f.content || '').length, 0);

  bitbucketContext = {
    loaded: true,
    projectKey,
    repoSlug,
    repository: repository || `${projectKey}/${repoSlug}`,
    branch,
    loadedAt: new Date().toISOString(),
    details,
    branches,
    commits,
    pullRequests,
    files: files.map(f => ({
      path: f.path,
      size: String(f.content || '').length
    })),
    chunks: computedChunks,
    metadata: {
      totalFiles: files.length,
      totalChunks: computedChunks.length,
      totalBranches: branches.length,
      totalCommits: commits.length,
      totalPullRequests: pullRequests.length,
      totalCharacters
    }
  };

  return bitbucketContext;
}

function getBitbucketStatus(session = null) {
  return {
    connected: Boolean(session),
    username: session?.username || null,
    loaded: bitbucketContext.loaded,
    projectKey: bitbucketContext.projectKey,
    repoSlug: bitbucketContext.repoSlug,
    repository: bitbucketContext.repository,
    branch: bitbucketContext.branch,
    loadedAt: bitbucketContext.loadedAt,
    totalFiles: bitbucketContext.metadata.totalFiles,
    totalChunks: bitbucketContext.metadata.totalChunks,
    totalBranches: bitbucketContext.metadata.totalBranches,
    totalCommits: bitbucketContext.metadata.totalCommits,
    totalPullRequests: bitbucketContext.metadata.totalPullRequests,
    totalCharacters: bitbucketContext.metadata.totalCharacters,
    files: bitbucketContext.files.slice(0, 50),
    branches: bitbucketContext.branches.slice(0, 20),
    commits: bitbucketContext.commits.slice(0, 10),
    pullRequests: bitbucketContext.pullRequests.slice(0, 10)
  };
}

function resetBitbucketContext() {
  bitbucketContext = createEmptyContext();
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'repo', 'repository'
]);

function searchBitbucketChunks(question, maxResults = 8) {
  if (!bitbucketContext.loaded || !bitbucketContext.chunks.length) {
    return [];
  }

  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^\w\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const summaryPatterns = [
    'summary', 'summarize', 'summarise', 'overview', 'architecture',
    'what is this repo', 'what is this repository', 'what does this repo',
    'explain this repo', 'project structure', 'entry point', 'how does this work'
  ];

  const isOverviewQuery = summaryPatterns.some(p => normalized.includes(p));

  const tokens = normalized
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  const scored = bitbucketContext.chunks.map((chunk, idx) => {
    const titleLower = String(chunk.title || '').toLowerCase();
    const contentLower = String(chunk.content || '').toLowerCase();
    let score = 0;

    if (isOverviewQuery && (chunk.sourceType === 'overview' || titleLower.includes('readme') || titleLower.includes('package.json'))) {
      score += 10;
    }
    if ((normalized.includes('commit') || normalized.includes('recent change') || normalized.includes('history')) && chunk.sourceType === 'commits') {
      score += 12;
    }
    if ((normalized.includes('pull request') || normalized.includes('pr ') || normalized.endsWith('pr') || normalized.includes('prs') || normalized.includes('merge')) && chunk.sourceType === 'pull-requests') {
      score += 12;
    }
    if (normalized.includes('branch') && chunk.sourceType === 'branches') {
      score += 12;
    }

    for (const token of tokens) {
      if (titleLower.includes(token)) score += 5;
      if (contentLower.includes(token)) score += 2;
    }

    return { chunk, score, idx };
  });

  const matched = scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, maxResults)
    .map(item => item.chunk);

  if (matched.length > 0) {
    return matched;
  }

  return bitbucketContext.chunks.slice(0, Math.min(4, maxResults));
}

module.exports = {
  getBitbucketContext,
  setBitbucketContext,
  getBitbucketStatus,
  resetBitbucketContext,
  selectFilesForIndexing,
  buildRepositoryChunks,
  searchBitbucketChunks
};
