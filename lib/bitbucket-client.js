const { logExternalRequest, logExternalResponse } = require('./logger');

function cleanBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function buildBitbucketHeaders({
  session,
  token,
  accept = 'application/json',
  buildHeadersFn
} = {}) {
  if (token) {
    return {
      Accept: accept,
      'User-Agent': 'ApplicationKnowledgeHub/0.1',
      Authorization: `Bearer ${String(token).trim()}`
    };
  }

  if (typeof buildHeadersFn === 'function' && session) {
    const baseHeaders = buildHeadersFn(session, { Accept: accept });
    return {
      ...baseHeaders,
      Accept: accept
    };
  }

  const headers = {
    Accept: accept,
    'User-Agent': 'ApplicationKnowledgeHub/0.1'
  };

  if (session) {
    const secret = session.secret || session.token || '';
    if (session.authType === 'bearer') {
      headers.Authorization = `Bearer ${secret}`;
    } else if (session.username && secret) {
      const encoded = Buffer.from(`${session.username}:${secret}`).toString('base64');
      headers.Authorization = `Basic ${encoded}`;
    }
  }

  return headers;
}

function encodePathSegments(filePath) {
  return String(filePath || '')
    .split('/')
    .filter(Boolean)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

async function bitbucketRequest({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  path,
  accept = 'application/json',
  rawText = false,
  timeoutMs = 30000
}) {
  const normalizedBase = cleanBaseUrl(baseUrl);
  if (!normalizedBase) {
    throw new Error('BITBUCKET_BASE_URL is not configured in .env.');
  }
  if (!session && !token) {
    throw new Error('Connect to Jira first.');
  }

  const url = `${normalizedBase}${path}`;
  const start = Date.now();
  logExternalRequest({ service: 'BITBUCKET', method: 'GET', url });

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: buildBitbucketHeaders({ session, token, accept, buildHeadersFn }),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    logExternalResponse({
      service: 'BITBUCKET',
      method: 'GET',
      url,
      statusCode: 'ERR',
      durationMs: Date.now() - start,
      error: err.message
    });
    throw err;
  }

  const contentType = response.headers.get('content-type') || '';

  if (!response.ok) {
    let details = '';
    try {
      if (contentType.includes('application/json')) {
        const errJson = await response.json();
        details =
          errJson?.errors?.[0]?.message ||
          errJson?.message ||
          '';
      } else {
        details = (await response.text()).slice(0, 200);
      }
    } catch {
      // Ignore parse errors on error bodies
    }

    logExternalResponse({
      service: 'BITBUCKET',
      method: 'GET',
      url,
      statusCode: response.status,
      durationMs: Date.now() - start,
      error: details || `Bitbucket HTTP ${response.status}`
    });

    if (response.status === 401) {
      throw new Error(details || 'Bitbucket HTTP 401 Unauthorized: check your active session or credentials.');
    }
    if (response.status === 403) {
      throw new Error(details || 'Bitbucket HTTP 403 Forbidden: account lacks permission for this resource.');
    }
    if (response.status === 404) {
      throw new Error(details || 'Bitbucket HTTP 404 Not Found: check project key, repository slug, or path.');
    }
    if (response.status === 429) {
      throw new Error(details || 'Bitbucket HTTP 429 Too Many Requests: rate limit exceeded.');
    }
    throw new Error(details || `Bitbucket HTTP ${response.status}`);
  }

  if (rawText) {
    const text = await response.text();
    if (contentType.includes('text/html') && /<html[\s>]/i.test(text) && /login/i.test(text)) {
      logExternalResponse({
        service: 'BITBUCKET',
        method: 'GET',
        url,
        statusCode: response.status,
        durationMs: Date.now() - start,
        error: 'HTML login page returned instead of raw file'
      });
      throw new Error('Bitbucket returned an HTML login page instead of raw file content.');
    }
    logExternalResponse({
      service: 'BITBUCKET',
      method: 'GET',
      url,
      statusCode: response.status,
      durationMs: Date.now() - start,
      body: { rawChars: text.length }
    });
    return text;
  }

  if (!contentType.includes('application/json')) {
    const snippet = (await response.text()).slice(0, 120);
    logExternalResponse({
      service: 'BITBUCKET',
      method: 'GET',
      url,
      statusCode: response.status,
      durationMs: Date.now() - start,
      error: 'Non-JSON response from Bitbucket'
    });
    if (/<html[\s>]/i.test(snippet)) {
      throw new Error('Bitbucket returned HTML instead of JSON. Verify BITBUCKET_BASE_URL and session authentication.');
    }
    throw new Error('Bitbucket returned a non-JSON response.');
  }

  const jsonData = await response.json();
  logExternalResponse({
    service: 'BITBUCKET',
    method: 'GET',
    url,
    statusCode: response.status,
    durationMs: Date.now() - start,
    body: Array.isArray(jsonData?.values) ? { count: jsonData.values.length, isLastPage: jsonData.isLastPage } : { ok: true }
  });
  return jsonData;
}

async function fetchPaginated({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  basePath,
  pageLimit = 100,
  maxItems = 200
}) {
  const allValues = [];
  let start = 0;
  let isLastPage = false;

  while (!isLastPage && allValues.length < maxItems) {
    const separator = basePath.includes('?') ? '&' : '?';
    const pagePath = `${basePath}${separator}limit=${pageLimit}&start=${start}`;
    const data = await bitbucketRequest({
      baseUrl,
      session,
      token,
      buildHeadersFn,
      path: pagePath
    });

    const values = Array.isArray(data.values) ? data.values : [];
    allValues.push(...values);

    isLastPage = data.isLastPage !== false;
    if (!isLastPage) {
      if (typeof data.nextPageStart === 'number') {
        start = data.nextPageStart;
      } else {
        break;
      }
    }
  }

  return allValues.slice(0, maxItems);
}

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
