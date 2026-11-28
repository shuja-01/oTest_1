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

  const safeMaxFiles = Math.min(Math.max(Number(maxFiles) || 30, 1), 80);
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
    listFiles({ ...bbAuth, projectKey, repoSlug, branchName: activeBranch, maxFiles: 500 }).catch(() => [])
  ]);

  const selectedPaths = selectFilesForIndexing(allFilePaths, safeMaxFiles);
  const loadedFiles = [];
  const MAX_FILE_CHARS = 40000;

  for (const filePath of selectedPaths) {
    try {
      const raw = await getRawFile({
        ...bbAuth,
        projectKey,
        repoSlug,
        filePath,
        branchName: activeBranch
      });
      const content =
        raw.length > MAX_FILE_CHARS
          ? raw.slice(0, MAX_FILE_CHARS) + '\n\n[FILE TRUNCATED]'
          : raw;
      loadedFiles.push({ path: filePath, content });
    } catch {
      // Skip unreadable or binary files cleanly
    }
  }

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

  return { entry, loadedFiles, activeBranch };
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
        totalFiles: result.loadedFiles.length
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
