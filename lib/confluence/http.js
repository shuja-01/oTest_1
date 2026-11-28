const { logExternalRequest, logExternalResponse } = require('../logger');
const { cleanBaseUrl } = require('./parser');

function buildConfluenceHeaders({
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

async function confluenceRequest({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  path,
  accept = 'application/json',
  timeoutMs = 30000
}) {
  const normalizedBase = cleanBaseUrl(baseUrl);
  if (!normalizedBase) {
    throw new Error('CONFLUENCE_BASE_URL is not configured in .env.');
  }
  if (!session && !token) {
    throw new Error('Connect to Jira first.');
  }

  const fullPath = path.startsWith('http://') || path.startsWith('https://')
    ? path
    : `${normalizedBase}${path.startsWith('/') ? '' : '/'}${path}`;

  const start = Date.now();
  logExternalRequest({ service: 'CONFLUENCE', method: 'GET', url: fullPath });

  let response;
  try {
    response = await fetch(fullPath, {
      method: 'GET',
      headers: buildConfluenceHeaders({ session, token, accept, buildHeadersFn }),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    logExternalResponse({
      service: 'CONFLUENCE',
      method: 'GET',
      url: fullPath,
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
        details = errJson?.message || errJson?.data?.errors?.[0]?.message?.translation || '';
      } else {
        details = (await response.text()).slice(0, 200);
      }
    } catch {
      // Ignore parse failures on error responses
    }

    logExternalResponse({
      service: 'CONFLUENCE',
      method: 'GET',
      url: fullPath,
      statusCode: response.status,
      durationMs: Date.now() - start,
      error: details || `Confluence HTTP ${response.status}`
    });

    if (response.status === 400) {
      throw new Error(details || 'Confluence HTTP 400 Bad Request: invalid CQL query or expansion.');
    }
    if (response.status === 401) {
      throw new Error(details || 'Confluence HTTP 401 Unauthorized: check your active session or CONFLUENCE_TOKEN.');
    }
    if (response.status === 403) {
      throw new Error(details || 'Confluence HTTP 403 Forbidden: account lacks permission for this space or page.');
    }
    if (response.status === 404) {
      throw new Error(details || 'Confluence HTTP 404 Not Found: check the Page ID or Space Key (case-sensitive).');
    }
    if (response.status === 429) {
      throw new Error(details || 'Confluence HTTP 429 Too Many Requests: rate limited by Confluence.');
    }
    throw new Error(details || `Confluence HTTP ${response.status}`);
  }

  if (!contentType.includes('application/json')) {
    const snippet = (await response.text()).slice(0, 140);
    logExternalResponse({
      service: 'CONFLUENCE',
      method: 'GET',
      url: fullPath,
      statusCode: response.status,
      durationMs: Date.now() - start,
      error: 'Non-JSON response from Confluence'
    });
    if (/<html[\s>]/i.test(snippet)) {
      throw new Error('Confluence returned an HTML login page instead of JSON. Check CONFLUENCE_BASE_URL and session/PAT authentication.');
    }
    throw new Error('Confluence returned a non-JSON response.');
  }

  const jsonData = await response.json();
  logExternalResponse({
    service: 'CONFLUENCE',
    method: 'GET',
    url: fullPath,
    statusCode: response.status,
    durationMs: Date.now() - start,
    body: Array.isArray(jsonData?.results)
      ? { results: jsonData.results.length, hasNext: Boolean(jsonData?._links?.next) }
      : { id: jsonData?.id, title: jsonData?.title }
  });
  return jsonData;
}

async function fetchPaginatedResults({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  initialPath,
  maxItems = 50
}) {
  const results = [];
  let nextPath = initialPath;
  let guard = 0;

  while (nextPath && results.length < maxItems && guard < 20) {
    guard += 1;
    const data = await confluenceRequest({
      baseUrl,
      session,
      token,
      buildHeadersFn,
      path: nextPath
    });

    const batch = Array.isArray(data.results) ? data.results : [];
    results.push(...batch);

    if (batch.length === 0 || results.length >= maxItems) {
      break;
    }

    const nextLink = data._links?.next;
    if (nextLink) {
      nextPath = nextLink;
    } else {
      break;
    }
  }

  return results.slice(0, maxItems);
}

module.exports = {
  buildConfluenceHeaders,
  confluenceRequest,
  fetchPaginatedResults
};
