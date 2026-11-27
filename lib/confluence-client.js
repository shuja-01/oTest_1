const { logExternalRequest, logExternalResponse } = require('./logger');

function cleanBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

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

function parseConfluenceInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return { pageId: '', spaceKey: '', title: '' };
  if (/^\d+$/.test(raw)) return { pageId: raw, spaceKey: '', title: '' };

  // Match /pages/12345678/...
  const pagesMatch = raw.match(/\/pages\/(\d+)/i);
  if (pagesMatch) return { pageId: pagesMatch[1], spaceKey: '', title: '' };

  // Try full URL parsing for viewpage.action?pageId=..., viewpage.action?spaceKey=...&title=..., /display/SPACE/Title
  try {
    const parsedUrl = new URL(raw);
    const qPageId = (parsedUrl.searchParams.get('pageId') || '').trim();
    if (/^\d+$/.test(qPageId)) {
      return { pageId: qPageId, spaceKey: '', title: '' };
    }

    const qSpaceKey = (parsedUrl.searchParams.get('spaceKey') || '').trim();
    const qTitle = (parsedUrl.searchParams.get('title') || '').trim();
    if (qSpaceKey || qTitle) {
      return { pageId: '', spaceKey: qSpaceKey, title: qTitle };
    }

    // Match /display/<spaceKey>/<pageTitle> or /spaces/<spaceKey>/...
    const displayMatch = parsedUrl.pathname.match(/\/display\/([^/]+)(?:\/([^/]+))?/i);
    if (displayMatch) {
      const spaceKey = decodeURIComponent(displayMatch[1] || '').trim();
      const rawTitle = displayMatch[2] ? displayMatch[2].replace(/\+/g, ' ') : '';
      let title = rawTitle;
      try {
        title = decodeURIComponent(rawTitle).trim();
      } catch {
        title = rawTitle.trim();
      }
      return { pageId: '', spaceKey, title };
    }
  } catch {
    // Not a full URL — fall back to regex checks below
  }

  // Fallback regex for ?pageId=12345678
  const queryMatch = raw.match(/[?&]pageId=(\d+)/i);
  if (queryMatch) return { pageId: queryMatch[1], spaceKey: '', title: '' };

  return { pageId: '', spaceKey: '', title: '' };
}

function extractPageIdFromInput(input) {
  return parseConfluenceInput(input).pageId;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function htmlToPlainText(html) {
  if (!html) return '';
  let text = String(html);
  // Remove scripts, styles, and macro parameter noise
  text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  text = text.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  // Preserve structural breaks
  text = text.replace(/<\/?(h[1-6]|p|div|section|article|blockquote|pre|tr|table)[^>]*>/gi, '\n');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<li[^>]*>/gi, '\n- ');
  text = text.replace(/<\/li>/gi, '');
  text = text.replace(/<\/?(td|th)[^>]*>/gi, ' | ');
  // Strip remaining HTML/XHTML tags
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeHtmlEntities(text);
  // Clean whitespace
  text = text
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function escapeCqlString(val) {
  return String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').trim();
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

async function listSpaces({ baseUrl, session, token, buildHeadersFn, limit = 50 }) {
  const results = await fetchPaginatedResults({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    initialPath: `/rest/api/space?limit=${Math.min(limit, 50)}`,
    maxItems: limit
  });

  return results.map(space => ({
    key: space.key,
    name: space.name || space.key,
    type: space.type || ''
  }));
}

async function getSpaceDetails({ baseUrl, session, token, buildHeadersFn, spaceKey }) {
  return confluenceRequest({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    path: `/rest/api/space/${encodeURIComponent(spaceKey)}?expand=description.plain,homepage`
  });
}

async function listSpacePages({ baseUrl, session, token, buildHeadersFn, spaceKey, limit = 25 }) {
  const params = new URLSearchParams({
    spaceKey,
    type: 'page',
    status: 'current',
    limit: String(Math.min(limit, 50)),
    expand: 'version,space'
  });

  const results = await fetchPaginatedResults({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    initialPath: `/rest/api/content?${params.toString()}`,
    maxItems: limit
  });

  return results.map(page => ({
    id: String(page.id),
    title: page.title || 'Untitled',
    spaceKey: page.space?.key || spaceKey,
    spaceName: page.space?.name || spaceKey,
    version: page.version?.number || 1,
    lastModified: page.version?.when || null,
    lastUpdatedBy: page.version?.by?.displayName || page.version?.by?.username || '',
    webUrl: page._links?.webui ? `${cleanBaseUrl(baseUrl)}${page._links.webui}` : ''
  }));
}

async function getPageById({ baseUrl, session, token, buildHeadersFn, pageId, includeBody = true }) {
  const expand = includeBody
    ? 'body.view,body.storage,space,version,ancestors'
    : 'space,version,ancestors';

  const page = await confluenceRequest({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    path: `/rest/api/content/${encodeURIComponent(pageId)}?expand=${expand}`
  });

  const rawHtml = page.body?.view?.value || page.body?.storage?.value || '';
  const plainText = htmlToPlainText(rawHtml);

  return {
    id: String(page.id),
    title: page.title || 'Untitled',
    spaceKey: page.space?.key || '',
    spaceName: page.space?.name || page.space?.key || '',
    version: page.version?.number || 1,
    lastModified: page.version?.when || null,
    lastUpdatedBy: page.version?.by?.displayName || page.version?.by?.username || '',
    ancestors: (page.ancestors || []).map(a => ({ id: String(a.id), title: a.title || '' })),
    webUrl: page._links?.webui ? `${cleanBaseUrl(baseUrl)}${page._links.webui}` : '',
    plainText
  };
}

async function getChildPages({ baseUrl, session, token, buildHeadersFn, pageId, limit = 25 }) {
  const results = await fetchPaginatedResults({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    initialPath: `/rest/api/content/${encodeURIComponent(pageId)}/child/page?limit=${Math.min(limit, 50)}&expand=version,space`,
    maxItems: limit
  });

  return results.map(page => ({
    id: String(page.id),
    title: page.title || 'Untitled',
    spaceKey: page.space?.key || '',
    version: page.version?.number || 1,
    lastModified: page.version?.when || null
  }));
}

async function getPageAttachments({ baseUrl, session, token, buildHeadersFn, pageId, limit = 50 }) {
  const results = await fetchPaginatedResults({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    initialPath: `/rest/api/content/${encodeURIComponent(pageId)}/child/attachment?limit=${Math.min(limit, 50)}&expand=version`,
    maxItems: limit
  });

  return results.map(att => ({
    id: String(att.id),
    title: att.title || 'Attachment',
    mediaType: att.metadata?.mediaType || att.extensions?.mediaType || '',
    fileSize: att.extensions?.fileSize || 0,
    downloadPath: att._links?.download || '',
    version: att.version?.number || 1
  }));
}

async function getPageComments({ baseUrl, session, token, buildHeadersFn, pageId, limit = 50 }) {
  const results = await fetchPaginatedResults({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    initialPath: `/rest/api/content/${encodeURIComponent(pageId)}/child/comment?limit=${Math.min(limit, 50)}&expand=body.view,version`,
    maxItems: limit
  });

  return results.map(comment => ({
    id: String(comment.id),
    title: comment.title || '',
    author: comment.version?.by?.displayName || comment.version?.by?.username || 'Unknown',
    createdAt: comment.version?.when || null,
    bodyText: htmlToPlainText(comment.body?.view?.value || '')
  })).filter(c => c.bodyText);
}

async function getPageLabels({ baseUrl, session, token, buildHeadersFn, pageId, limit = 50 }) {
  const data = await confluenceRequest({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    path: `/rest/api/content/${encodeURIComponent(pageId)}/label?limit=${Math.min(limit, 50)}`
  });

  return (data.results || []).map(l => l.name).filter(Boolean);
}

async function searchPages({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  query = '',
  spaceKey = '',
  mode = 'text',
  limit = 25
}) {
  const clauses = ['type=page'];
  const cleanSpace = escapeCqlString(spaceKey);
  const cleanQuery = escapeCqlString(query);

  if (cleanSpace) {
    clauses.push(`space="${cleanSpace}"`);
  }

  let orderBy = '';

  if (mode === 'title' && cleanQuery) {
    clauses.push(`title ~ "${cleanQuery}"`);
  } else if (mode === 'jiraKey' && cleanQuery) {
    clauses.push(`text ~ "${cleanQuery}"`);
  } else if (mode === 'recent') {
    orderBy = ' ORDER BY lastmodified DESC';
  } else if (mode === 'myPages') {
    clauses.push('contributor=currentUser()');
    orderBy = ' ORDER BY lastmodified DESC';
  } else if (cleanQuery) {
    clauses.push(`text ~ "${cleanQuery}"`);
  } else {
    orderBy = ' ORDER BY lastmodified DESC';
  }

  const cql = clauses.join(' AND ') + orderBy;
  const params = new URLSearchParams({
    cql,
    limit: String(Math.min(limit, 50)),
    expand: 'space,version'
  });

  const results = await fetchPaginatedResults({
    baseUrl,
    session,
    token,
    buildHeadersFn,
    initialPath: `/rest/api/content/search?${params.toString()}`,
    maxItems: limit
  });

  return {
    cql,
    pages: results.map(page => ({
      id: String(page.id),
      title: page.title || 'Untitled',
      spaceKey: page.space?.key || spaceKey || '',
      spaceName: page.space?.name || page.space?.key || '',
      version: page.version?.number || 1,
      lastModified: page.version?.when || null,
      lastUpdatedBy: page.version?.by?.displayName || page.version?.by?.username || '',
      webUrl: page._links?.webui ? `${cleanBaseUrl(baseUrl)}${page._links.webui}` : ''
    }))
  };
}

async function findPageBySpaceAndTitle({
  baseUrl,
  session,
  token,
  buildHeadersFn,
  spaceKey = '',
  title = ''
}) {
  const cleanSpace = String(spaceKey || '').trim();
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) return null;

  // 1. Direct exact lookup via /rest/api/content?spaceKey=...&title=...
  const directParams = new URLSearchParams({
    type: 'page',
    status: 'current',
    title: cleanTitle,
    limit: '5',
    expand: 'space,version'
  });
  if (cleanSpace) directParams.set('spaceKey', cleanSpace);

  try {
    const directData = await confluenceRequest({
      baseUrl,
      session,
      token,
      buildHeadersFn,
      path: `/rest/api/content?${directParams.toString()}`
    });
    const directResults = Array.isArray(directData?.results) ? directData.results : [];
    if (directResults.length > 0) {
      return {
        id: String(directResults[0].id),
        title: directResults[0].title || cleanTitle,
        spaceKey: directResults[0].space?.key || cleanSpace
      };
    }
  } catch {
    // Fall through to CQL search (e.g. if spaceKey case differs)
  }

  // 2. Fallback to CQL title search (handles case-insensitive spaceKey or minor title encoding differences)
  try {
    const cqlSearch = await searchPages({
      baseUrl,
      session,
      token,
      buildHeadersFn,
      query: cleanTitle,
      spaceKey: cleanSpace,
      mode: 'title',
      limit: 10
    });
    const exactMatch = cqlSearch.pages.find(
      p => p.title.toLowerCase() === cleanTitle.toLowerCase()
    );
    const chosen = exactMatch || cqlSearch.pages[0];
    if (chosen) return chosen;
  } catch {
    // Try without spaceKey filter below
  }

  if (cleanSpace) {
    try {
      const globalSearch = await searchPages({
        baseUrl,
        session,
        token,
        buildHeadersFn,
        query: cleanTitle,
        spaceKey: '',
        mode: 'title',
        limit: 10
      });
      const exactMatch = globalSearch.pages.find(
        p => p.title.toLowerCase() === cleanTitle.toLowerCase()
      );
      const chosen = exactMatch || globalSearch.pages[0];
      if (chosen) return chosen;
    } catch {
      // Nothing found
    }
  }

  return null;
}

module.exports = {
  cleanBaseUrl,
  parseConfluenceInput,
  extractPageIdFromInput,
  htmlToPlainText,
  listSpaces,
  getSpaceDetails,
  listSpacePages,
  findPageBySpaceAndTitle,
  getPageById,
  getChildPages,
  getPageAttachments,
  getPageComments,
  getPageLabels,
  searchPages
};
