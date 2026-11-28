const {
  cleanBaseUrl,
  buildBitbucketHeaders,
  encodePathSegments,
  bitbucketRequest,
  fetchPaginated
} = require('./bitbucket/http');

async function listRepositories({ baseUrl, session, token, buildHeadersFn, limit = 100 }) {
  const values = await fetchPaginated({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    basePath: '/rest/api/1.0/repos',
    pageLimit: Math.min(limit, 100),
    maxItems: limit
  });

  return values.map(repo => ({
    id: repo.id,
    slug: repo.slug,
    name: repo.name,
    description: repo.description || '',
    projectKey: repo.project?.key || '',
    projectName: repo.project?.name || '',
    isPersonal: repo.project?.type === 'PERSONAL',
    browseUrl: repo.links?.self?.[0]?.href || ''
  }));
}

async function getRepositoryDetails({ baseUrl, session, token, buildHeadersFn, projectKey, repoSlug }) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  return bitbucketRequest({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    path: `/rest/api/1.0/projects/${pKey}/repos/${rSlug}`
  });
}

async function getDefaultBranch({ baseUrl, session, token, buildHeadersFn, projectKey, repoSlug }) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  try {
    const data = await bitbucketRequest({
      baseUrl,
      session,
      token,
      buildHeadersFn,
      path: `/rest/api/1.0/projects/${pKey}/repos/${rSlug}/default-branch`
    });
    return data.displayId || data.id?.replace(/^refs\/heads\//, '') || '';
  } catch {
    return '';
  }
}

async function listBranches({ baseUrl, session, token, buildHeadersFn, projectKey, repoSlug, limit = 25 }) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  const values = await fetchPaginated({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    basePath: `/rest/api/1.0/projects/${pKey}/repos/${rSlug}/branches`,
    pageLimit: Math.min(limit, 100),
    maxItems: limit
  });

  return values.map(branch => ({
    id: branch.id,
    name: branch.displayId || branch.id?.replace(/^refs\/heads\//, '') || '',
    isDefault: Boolean(branch.isDefault),
    latestCommit: branch.latestCommit || ''
  }));
}

async function listCommits({ baseUrl, session, token, buildHeadersFn, projectKey, repoSlug, branchName, limit = 25 }) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  const params = new URLSearchParams();
  if (branchName) {
    const ref = branchName.startsWith('refs/') ? branchName : `refs/heads/${branchName}`;
    params.set('until', ref);
  }
  const query = params.toString();
  const basePath = `/rest/api/1.0/projects/${pKey}/repos/${rSlug}/commits${query ? `?${query}` : ''}`;

  const values = await fetchPaginated({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    basePath,
    pageLimit: Math.min(limit, 100),
    maxItems: limit
  });

  return values.map(commit => ({
    id: commit.id,
    displayId: commit.displayId || commit.id?.slice(0, 11) || '',
    message: (commit.message || '').trim(),
    author: commit.author?.displayName || commit.author?.name || 'Unknown',
    authorTimestamp: commit.authorTimestamp
      ? new Date(commit.authorTimestamp).toISOString()
      : null
  }));
}

async function listFiles({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  projectKey,
  repoSlug,
  branchName,
  dirPath = '',
  maxFiles = 500
}) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  const encodedDir = encodePathSegments(dirPath);
  const dirSuffix = encodedDir ? `/${encodedDir}` : '';
  const params = new URLSearchParams();
  if (branchName) {
    const ref = branchName.startsWith('refs/') ? branchName : `refs/heads/${branchName}`;
    params.set('at', ref);
  }
  const query = params.toString();
  const basePath = `/rest/api/1.0/projects/${pKey}/repos/${rSlug}/files${dirSuffix}${query ? `?${query}` : ''}`;

  return fetchPaginated({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    basePath,
    pageLimit: 100,
    maxItems: maxFiles
  });
}

async function getRawFile({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  projectKey,
  repoSlug,
  filePath,
  branchName
}) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  const encodedFile = encodePathSegments(filePath);
  const params = new URLSearchParams();
  if (branchName) {
    const ref = branchName.startsWith('refs/') ? branchName : `refs/heads/${branchName}`;
    params.set('at', ref);
  }
  const query = params.toString();
  const path = `/rest/api/1.0/projects/${pKey}/repos/${rSlug}/raw/${encodedFile}${query ? `?${query}` : ''}`;

  return bitbucketRequest({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    path,
    accept: 'text/plain',
    rawText: true
  });
}

async function listPullRequests({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  projectKey,
  repoSlug,
  state = 'ALL',
  limit = 25
}) {
  const pKey = encodeURIComponent(projectKey);
  const rSlug = encodeURIComponent(repoSlug);
  const params = new URLSearchParams({ state });
  const basePath = `/rest/api/1.0/projects/${pKey}/repos/${rSlug}/pull-requests?${params.toString()}`;

  const values = await fetchPaginated({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    basePath,
    pageLimit: Math.min(limit, 100),
    maxItems: limit
  });

  return values.map(pr => ({
    id: pr.id,
    title: pr.title || '',
    description: (pr.description || '').slice(0, 500),
    state: pr.state || '',
    author: pr.author?.user?.displayName || pr.author?.user?.name || 'Unknown',
    fromBranch: pr.fromRef?.displayId || '',
    toBranch: pr.toRef?.displayId || '',
    updatedDate: pr.updatedDate
      ? new Date(pr.updatedDate).toISOString()
      : null
  }));
}

module.exports = {
  cleanBaseUrl,
  buildBitbucketHeaders,
  listRepositories,
  getRepositoryDetails,
  getDefaultBranch,
  listBranches,
  listCommits,
  listFiles,
  getRawFile,
  listPullRequests
};
