const { logExternalRequest, logExternalResponse } = require('../logger');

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

module.exports = {
  cleanBaseUrl,
  buildBitbucketHeaders,
  encodePathSegments,
  bitbucketRequest,
  fetchPaginated
};
