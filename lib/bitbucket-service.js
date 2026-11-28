const {
  selectFilesForIndexing,
  buildRepositoryChunks,
  searchInRepositories
} = require('./bitbucket/indexing');

let loadedRepositories = [];

function normalizeRepoId(projectKey, repoSlug, repository) {
  if (projectKey && repoSlug) return `${projectKey}/${repoSlug}`;
  return String(repository || '').trim();
}

function findRepoIndex(repoId) {
  const target = String(repoId || '').trim().toLowerCase();
  if (!target) return -1;
  return loadedRepositories.findIndex(r => r.id.toLowerCase() === target);
}

function getEnabledRepos() {
  return loadedRepositories.filter(r => r.enabled !== false);
}

function buildEmptyContext() {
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
    repositories: [],
    metadata: {
      totalRepositories: 0,
      activeRepositories: 0,
      totalFiles: 0,
      totalChunks: 0,
      totalBranches: 0,
      totalCommits: 0,
      totalPullRequests: 0,
      totalCharacters: 0
    }
  };
}

function setBitbucketContext(
  {
    projectKey = '',
    repoSlug = '',
    repository,
    branch = '',
    sourceUrl = '',
    baseUrl = '',
    details = null,
    branches = [],
    commits = [],
    pullRequests = [],
    files = [],
    chunks
  },
  { append = true } = {}
) {
  const id = normalizeRepoId(projectKey, repoSlug, repository);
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
  const entry = {
    id,
    loaded: true,
    enabled: true,
    projectKey,
    repoSlug,
    repository: id,
    branch,
    sourceUrl,
    baseUrl,
    loadedAt: new Date().toISOString(),
    details,
    branches,
    commits,
    pullRequests,
    files: files.map(f => ({
      path: f.path,
      repository: id,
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

  if (!append) {
    loadedRepositories = [entry];
  } else {
    const idx = findRepoIndex(id);
    if (idx !== -1) {
      entry.enabled = loadedRepositories[idx].enabled !== false;
      loadedRepositories[idx] = entry;
    } else {
      loadedRepositories.push(entry);
    }
  }

  return entry;
}

function toggleBitbucketRepo(repoId, enabled) {
  const idx = findRepoIndex(repoId);
  if (idx === -1) return null;
  loadedRepositories[idx].enabled = Boolean(enabled);
  return loadedRepositories[idx];
}

function removeBitbucketRepo(repoId) {
  const idx = findRepoIndex(repoId);
  if (idx === -1) return false;
  loadedRepositories.splice(idx, 1);
  return true;
}

function getBitbucketRepoContext(repoId = '') {
  if (!loadedRepositories.length) return buildEmptyContext();
  if (repoId) {
    const idx = findRepoIndex(repoId);
    if (idx !== -1) return loadedRepositories[idx];
  }
  return getEnabledRepos()[0] || loadedRepositories[0];
}

function getBitbucketContext(repoId = '') {
  if (!loadedRepositories.length) return buildEmptyContext();
  if (repoId) return getBitbucketRepoContext(repoId);

  const active = getEnabledRepos();
  const list = active.length ? active : loadedRepositories;
  if (list.length === 1) {
    return { ...list[0], repositories: loadedRepositories };
  }

  const primary = list[0];
  const allFiles = list.flatMap(r => r.files.map(f => ({ ...f, path: `${r.id}/${f.path}`, rawPath: f.path })));
  const allChunks = list.flatMap(r => r.chunks);
  const allBranches = list.flatMap(r => r.branches.map(b => ({ ...b, repository: r.id })));
  const allCommits = list.flatMap(r => r.commits.map(c => ({ ...c, repository: r.id })));
  const allPRs = list.flatMap(r => r.pullRequests.map(pr => ({ ...pr, repository: r.id })));

  return {
    loaded: true,
    projectKey: primary.projectKey,
    repoSlug: primary.repoSlug,
    repository: `${list.length} repos (${list.map(r => r.repoSlug).slice(0, 3).join(', ')}${list.length > 3 ? '...' : ''})`,
    branch: list.map(r => r.branch || 'default').slice(0, 2).join(', '),
    loadedAt: list[list.length - 1].loadedAt,
    details: primary.details,
    branches: allBranches,
    commits: allCommits,
    pullRequests: allPRs,
    files: allFiles,
    chunks: allChunks,
    repositories: loadedRepositories,
    metadata: {
      totalRepositories: loadedRepositories.length,
      activeRepositories: active.length,
      totalFiles: list.reduce((s, r) => s + r.metadata.totalFiles, 0),
      totalChunks: list.reduce((s, r) => s + r.metadata.totalChunks, 0),
      totalBranches: list.reduce((s, r) => s + r.metadata.totalBranches, 0),
      totalCommits: list.reduce((s, r) => s + r.metadata.totalCommits, 0),
      totalPullRequests: list.reduce((s, r) => s + r.metadata.totalPullRequests, 0),
      totalCharacters: list.reduce((s, r) => s + r.metadata.totalCharacters, 0)
    }
  };
}

function getBitbucketStatus(session = null) {
  const totalRepos = loadedRepositories.length;
  const active = getEnabledRepos();
  const scope = active.length ? active : loadedRepositories;

  const repoSummaries = loadedRepositories.map(r => ({
    id: r.id,
    projectKey: r.projectKey,
    repoSlug: r.repoSlug,
    repository: r.repository,
    branch: r.branch,
    sourceUrl: r.sourceUrl || '',
    enabled: r.enabled !== false,
    loadedAt: r.loadedAt,
    totalFiles: r.metadata.totalFiles,
    totalChunks: r.metadata.totalChunks,
    totalBranches: r.metadata.totalBranches,
    totalCommits: r.metadata.totalCommits,
    totalPullRequests: r.metadata.totalPullRequests,
    files: r.files.slice(0, 50),
    branches: r.branches.slice(0, 20),
    commits: r.commits.slice(0, 10),
    pullRequests: r.pullRequests.slice(0, 10)
  }));

  if (!totalRepos) {
    return {
      connected: Boolean(session),
      username: session?.username || null,
      loaded: false,
      hasActiveRepositories: false,
      projectKey: '',
      repoSlug: '',
      repository: null,
      branch: '',
      loadedAt: null,
      totalRepositories: 0,
      activeRepositories: 0,
      totalFiles: 0,
      totalChunks: 0,
      totalBranches: 0,
      totalCommits: 0,
      totalPullRequests: 0,
      totalCharacters: 0,
      repositories: [],
      files: [],
      branches: [],
      commits: [],
      pullRequests: []
    };
  }

  const single = scope.length === 1 ? scope[0] : null;
  const repoLabel = single
    ? single.repository
    : `${scope.length} repositories (${scope.map(r => r.repoSlug).slice(0, 3).join(', ')}${scope.length > 3 ? '...' : ''})`;

  return {
    connected: Boolean(session),
    username: session?.username || null,
    loaded: true,
    hasActiveRepositories: active.length > 0,
    projectKey: single ? single.projectKey : scope[0].projectKey,
    repoSlug: single ? single.repoSlug : scope[0].repoSlug,
    repository: repoLabel,
    branch: single ? single.branch : `${scope.length} repos`,
    loadedAt: loadedRepositories[loadedRepositories.length - 1].loadedAt,
    totalRepositories: totalRepos,
    activeRepositories: active.length,
    totalFiles: scope.reduce((s, r) => s + r.metadata.totalFiles, 0),
    totalChunks: scope.reduce((s, r) => s + r.metadata.totalChunks, 0),
    totalBranches: scope.reduce((s, r) => s + r.metadata.totalBranches, 0),
    totalCommits: scope.reduce((s, r) => s + r.metadata.totalCommits, 0),
    totalPullRequests: scope.reduce((s, r) => s + r.metadata.totalPullRequests, 0),
    totalCharacters: scope.reduce((s, r) => s + r.metadata.totalCharacters, 0),
    repositories: repoSummaries,
    files: scope.flatMap(r => r.files.map(f => ({
      path: scope.length > 1 ? `${r.id}/${f.path}` : f.path,
      rawPath: f.path,
      repository: r.id,
      size: f.size
    }))).slice(0, 120),
    branches: scope.flatMap(r => r.branches.map(b => ({ ...b, repository: r.id }))).slice(0, 40),
    commits: scope.flatMap(r => r.commits.map(c => ({ ...c, repository: r.id }))).slice(0, 30),
    pullRequests: scope.flatMap(r => r.pullRequests.map(pr => ({ ...pr, repository: r.id }))).slice(0, 30)
  };
}

function resetBitbucketContext() {
  loadedRepositories = [];
}

function searchBitbucketChunks(question, maxResults = 10, repoFilter = '') {
  const pool = repoFilter
    ? [getBitbucketRepoContext(repoFilter)].filter(r => r?.loaded)
    : getEnabledRepos();
  return searchInRepositories(pool, question, maxResults);
}

module.exports = {
  getBitbucketContext,
  getBitbucketRepoContext,
  setBitbucketContext,
  toggleBitbucketRepo,
  removeBitbucketRepo,
  getBitbucketStatus,
  resetBitbucketContext,
  selectFilesForIndexing,
  buildRepositoryChunks,
  searchBitbucketChunks
};
