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

function extractPageIdFromInput(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return raw;

  // Match /pages/12345678/...
  const pagesMatch = raw.match(/\/pages\/(\d+)/i);
  if (pagesMatch) return pagesMatch[1];

  // Match ?pageId=12345678
  const queryMatch = raw.match(/[?&]pageId=(\d+)/i);
  if (queryMatch) return queryMatch[1];

  return '';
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

  const response = await fetch(fullPath, {
    method: 'GET',
    headers: buildConfluenceHeaders({ session, token, accept, buildHeadersFn }),
    signal: AbortSignal.timeout(timeoutMs)
  });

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
    if (/<html[\s>]/i.test(snippet)) {
      throw new Error('Confluence returned an HTML login page instead of JSON. Check CONFLUENCE_BASE_URL and session/PAT authentication.');
    }
    throw new Error('Confluence returned a non-JSON response.');
  }

  return response.json();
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

module.exports = {
  cleanBaseUrl,
  extractPageIdFromInput,
  htmlToPlainText,
  listSpaces,
  getSpaceDetails,
  listSpacePages,
  getPageById,
  getChildPages,
  getPageAttachments,
  getPageComments,
  getPageLabels,
  searchPages
};
