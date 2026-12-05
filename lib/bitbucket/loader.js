const { buildHeaders } = require('../server/http-helpers');
const {
  getRepositoryDetails,
  getDefaultBranch,
  listBranches,
  listCommits,
  listFiles,
  getRawFile,
  listPullRequests
} = require('../bitbucket-client');
const {
  setBitbucketContext,
  selectFilesForIndexing
} = require('../bitbucket-service');
const { resetDiagramCache } = require('../bitbucket-diagram-service');

const MAX_ALL_FILES_CAP = 2000;
const RAW_FILE_CONCURRENCY = 6;
const MAX_FILE_CHARS = 40000;

function resolveMaxFilesLimit(rawMax) {
  const s = String(rawMax ?? '').trim().toLowerCase();
  if (s === 'all' || s === '0' || s === 'unlimited') {
    return { loadAll: true, limit: MAX_ALL_FILES_CAP, listCap: 5000 };
  }
  const n = Math.min(Math.max(Number(rawMax) || 30, 1), MAX_ALL_FILES_CAP);
  return { loadAll: false, limit: n, listCap: Math.max(500, n * 4) };
}

async function fetchRawFilesInParallel(bbAuth, { projectKey, repoSlug, branchName, filePaths }) {
  const results = new Array(filePaths.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= filePaths.length) break;
      const filePath = filePaths[idx];
      try {
        const raw = await getRawFile({ ...bbAuth, projectKey, repoSlug, filePath, branchName });
        const content = raw.length > MAX_FILE_CHARS
          ? raw.slice(0, MAX_FILE_CHARS) + '\n\n[FILE TRUNCATED]'
          : raw;
        results[idx] = { path: filePath, content };
      } catch {
        results[idx] = null;
      }
    }
  }

  const workers = Array.from({ length: Math.min(RAW_FILE_CONCURRENCY, filePaths.length) }, () => worker());
  await Promise.all(workers);
  return results.filter(Boolean);
}

async function loadBitbucketRepository({
  session,
  bitbucketBaseUrl,
  projectKey,
  repoSlug,
  requestedBranch = '',
  maxFiles = 30,
  append = true,
  sourceUrl = ''
}) {
  const effectiveBaseUrl = (bitbucketBaseUrl || process.env.BITBUCKET_BASE_URL || '').trim();
  if (!effectiveBaseUrl) {
    throw new Error('Bitbucket Base URL is required (configure BITBUCKET_BASE_URL in .env or provide a full Bitbucket URL).');
  }

  const { loadAll, limit: safeMaxFiles, listCap } = resolveMaxFilesLimit(maxFiles);
  const bbAuth = {
    baseUrl: effectiveBaseUrl,
    session,
    token: process.env.BITBUCKET_TOKEN,
    buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
  };

  const [details, branches, detectedDefaultBranch] = await Promise.all([
    getRepositoryDetails({ ...bbAuth, projectKey, repoSlug }),
    listBranches({ ...bbAuth, projectKey, repoSlug, limit: 25 }).catch(() => []),
    requestedBranch
      ? Promise.resolve(requestedBranch)
      : getDefaultBranch({ ...bbAuth, projectKey, repoSlug })
  ]);

  const activeBranch =
    requestedBranch ||
    detectedDefaultBranch ||
    branches.find(b => b.isDefault)?.name ||
    branches[0]?.name ||
    '';

  const [commits, pullRequests, allFilePaths] = await Promise.all([
    listCommits({ ...bbAuth, projectKey, repoSlug, branchName: activeBranch, limit: 25 }).catch(() => []),
    listPullRequests({ ...bbAuth, projectKey, repoSlug, state: 'ALL', limit: 25 }).catch(() => []),
    listFiles({ ...bbAuth, projectKey, repoSlug, branchName: activeBranch, maxFiles: listCap }).catch(() => [])
  ]);

  const selectedPaths = selectFilesForIndexing(allFilePaths, safeMaxFiles);
  console.log(`[Bitbucket Loader] ${projectKey}/${repoSlug}@${activeBranch}: ${allFilePaths.length} listed, fetching ${selectedPaths.length} code files (${loadAll ? 'ALL' : `max ${safeMaxFiles}`})...`);

  const loadedFiles = await fetchRawFilesInParallel(bbAuth, {
    projectKey,
    repoSlug,
    branchName: activeBranch,
    filePaths: selectedPaths
  });

  resetDiagramCache();
  const entry = setBitbucketContext(
    {
      projectKey,
      repoSlug,
      repository: `${projectKey}/${repoSlug}`,
      branch: activeBranch,
      sourceUrl,
      baseUrl: effectiveBaseUrl,
      details,
      branches,
      commits,
      pullRequests,
      files: loadedFiles
    },
    { append }
  );

  return { entry, loadedFiles, activeBranch, totalDiscovered: allFilePaths.length };
}

async function loadMultipleBitbucketRepositories({
  session,
  defaultBaseUrl = '',
  repos = [],
  maxFiles = 30,
  append = true
}) {
  const loaded = [];
  const errors = [];

  for (let i = 0; i < repos.length; i++) {
    const item = repos[i];
    const shouldAppend = i === 0 ? append : true;
    const baseUrl = (item.baseUrl || defaultBaseUrl || process.env.BITBUCKET_BASE_URL || '').trim();

    try {
      const result = await loadBitbucketRepository({
        session,
        bitbucketBaseUrl: baseUrl,
        projectKey: item.projectKey,
        repoSlug: item.repoSlug,
        requestedBranch: item.branch || '',
        maxFiles: item.maxFiles || maxFiles,
        append: shouldAppend,
        sourceUrl: item.sourceUrl || ''
      });
      loaded.push({
        repository: result.entry.repository,
        branch: result.activeBranch,
        totalFiles: result.loadedFiles.length,
        totalDiscovered: result.totalDiscovered
      });
    } catch (err) {
      errors.push({
        repository: `${item.projectKey}/${item.repoSlug}`,
        sourceUrl: item.sourceUrl || '',
        error: err.message || 'Failed to load repository.'
      });
    }
  }

  return { loaded, errors };
}

module.exports = {
  loadBitbucketRepository,
  loadMultipleBitbucketRepositories
};
