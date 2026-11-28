const {
  cleanBaseUrl,
  parseConfluenceInput,
  extractPageIdFromInput,
  htmlToPlainText,
  escapeCqlString
} = require('./confluence/parser');
const {
  confluenceRequest,
  fetchPaginatedResults
} = require('./confluence/http');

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

  if (cleanSpace) clauses.push(`space="${cleanSpace}"`);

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
    // Fall through to CQL search
  }

  const tryTitleSearch = async (targetSpace) => {
    try {
      const res = await searchPages({
        baseUrl,
        session,
        token,
        buildHeadersFn,
        query: cleanTitle,
        spaceKey: targetSpace,
        mode: 'title',
        limit: 10
      });
      const exactMatch = res.pages.find(p => p.title.toLowerCase() === cleanTitle.toLowerCase());
      return exactMatch || res.pages[0] || null;
    } catch {
      return null;
    }
  };

  const scoped = await tryTitleSearch(cleanSpace);
  if (scoped) return scoped;
  if (cleanSpace) return await tryTitleSearch('');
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
