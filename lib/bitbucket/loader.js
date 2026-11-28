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
  maxFiles = 30
}) {
  const safeMaxFiles = Math.min(Math.max(Number(maxFiles) || 30, 1), 80);
  const bbAuth = {
    baseUrl: bitbucketBaseUrl,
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
  setBitbucketContext({
    projectKey,
    repoSlug,
    repository: `${projectKey}/${repoSlug}`,
    branch: activeBranch,
    details,
    branches,
    commits,
    pullRequests,
    files: loadedFiles
  });

  return { loadedFiles, activeBranch };
}

module.exports = {
  loadBitbucketRepository
};
