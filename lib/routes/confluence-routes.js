const { URL } = require('url');
const { send, readJson, buildHeaders } = require('../server/http-helpers');
const { getSession } = require('../server/state');
const { callInternalLlm } = require('../ai-client');
const {
  listSpaces,
  listSpacePages,
  searchPages
} = require('../confluence-client');
const {
  removeConfluencePage,
  toggleConfluencePage,
  getConfluenceStatus,
  resetConfluenceContext,
  searchConfluenceChunks
} = require('../confluence-service');
const { loadConfluenceSources } = require('../confluence/loader');

async function handleConfluenceRoutes(req, res) {
  const session = getSession();

  if (req.method === 'GET' && req.url === '/api/confluence/status') {
    send(res, 200, getConfluenceStatus(session));
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/confluence/spaces') {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
    if (!confluenceBaseUrl) {
      send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      return true;
    }

    const spaces = await listSpaces({
      baseUrl: confluenceBaseUrl,
      session,
      token: process.env.CONFLUENCE_TOKEN,
      buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
      limit: 100
    });

    send(res, 200, { count: spaces.length, spaces });
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/confluence/pages')) {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
    if (!confluenceBaseUrl) {
      send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      return true;
    }

    const parsedUrl = new URL(req.url, 'http://localhost');
    const spaceKey = (parsedUrl.searchParams.get('spaceKey') || '').trim();
    const limit = Math.min(Math.max(Number(parsedUrl.searchParams.get('limit')) || 25, 1), 100);
    if (!spaceKey) {
      send(res, 400, { error: 'spaceKey is required.' });
      return true;
    }

    const pages = await listSpacePages({
      baseUrl: confluenceBaseUrl,
      session,
      token: process.env.CONFLUENCE_TOKEN,
      buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
      spaceKey,
      limit
    });

    send(res, 200, { count: pages.length, pages });
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/confluence/search')) {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
    if (!confluenceBaseUrl) {
      send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      return true;
    }

    const parsedUrl = new URL(req.url, 'http://localhost');
    const query = (parsedUrl.searchParams.get('q') || '').trim();
    const spaceKey = (parsedUrl.searchParams.get('spaceKey') || '').trim();
    const mode = (parsedUrl.searchParams.get('mode') || 'text').trim();
    const limit = Math.min(Math.max(Number(parsedUrl.searchParams.get('limit')) || 25, 1), 50);

    const searchResult = await searchPages({
      baseUrl: confluenceBaseUrl,
      session,
      token: process.env.CONFLUENCE_TOKEN,
      buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
      query,
      spaceKey,
      mode,
      limit
    });

    send(res, 200, {
      cql: searchResult.cql,
      count: searchResult.pages.length,
      pages: searchResult.pages
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/confluence/load') {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
    if (!confluenceBaseUrl) {
      send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      return true;
    }

    const body = await readJson(req);
    let rawInputs = [];
    if (Array.isArray(body?.pageInputs)) {
      rawInputs = body.pageInputs.map(x => String(x || '').trim()).filter(Boolean);
    } else {
      const single = String(body?.pageId || body?.pageInput || '').trim();
      if (single) {
        rawInputs = single.split(/[\r\n]+/).map(s => s.trim()).filter(Boolean);
      }
    }

    const explicitSpaceKey = String(body?.spaceKey || '').trim();
    if (rawInputs.length === 0 && !explicitSpaceKey) {
      send(res, 400, { error: 'Provide one or more Confluence Page URLs/IDs, or a Space Key.' });
      return true;
    }

    const { loadedPages, failedInputs, mergeResult } = await loadConfluenceSources({
      session,
      confluenceBaseUrl,
      rawInputs,
      explicitSpaceKey,
      includeChildren: body?.includeChildren !== false,
      includeComments: body?.includeComments !== false,
      includeAttachments: body?.includeAttachments !== false,
      maxPages: Math.min(Math.max(Number(body?.maxPages) || 10, 1), 30),
      append: body?.append !== false
    });

    if (loadedPages.length === 0) {
      send(res, 404, {
        error: failedInputs[0]?.error || 'No Confluence pages could be loaded from the provided input.',
        failedInputs
      });
      return true;
    }

    send(res, 200, {
      success: true,
      addedCount: mergeResult.addedCount,
      updatedCount: mergeResult.updatedCount,
      failedInputs,
      ...getConfluenceStatus(session)
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/confluence/remove') {
    const body = await readJson(req);
    const pageId = String(body?.pageId || '').trim();
    if (!pageId) {
      send(res, 400, { error: 'pageId is required.' });
      return true;
    }
    const resRemove = removeConfluencePage(pageId);
    send(res, 200, {
      success: true,
      removed: resRemove.removed,
      ...getConfluenceStatus(session)
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/confluence/toggle') {
    const body = await readJson(req);
    const pageId = String(body?.pageId || '').trim();
    if (!pageId) {
      send(res, 400, { error: 'pageId is required.' });
      return true;
    }
    const resToggle = toggleConfluencePage(pageId, body?.enabled !== false);
    if (!resToggle.found) {
      send(res, 404, { error: 'Confluence page not found in memory.' });
      return true;
    }
    send(res, 200, {
      success: true,
      ...getConfluenceStatus(session)
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/confluence/chat') {
    const body = await readJson(req);
    const question = (body?.question || '').trim();
    if (!question) {
      send(res, 400, { error: 'Question is required.' });
      return true;
    }

    const status = getConfluenceStatus(session);
    if (!status.loaded) {
      send(res, 400, { error: 'Please load Confluence pages first.' });
      return true;
    }
    if (!status.hasActivePages) {
      send(res, 400, { error: 'All loaded Confluence pages are unchecked. Enable at least one page on the left.' });
      return true;
    }

    const matches = searchConfluenceChunks(question, 10);
    if (matches.length === 0) {
      send(res, 200, {
        answer: 'The answer was not found in the loaded Confluence pages.',
        sources: []
      });
      return true;
    }

    const aiResponse = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: `
You are a Confluence Documentation Knowledge Assistant.

RULES:
1. Use ONLY the supplied Confluence page excerpts, comments, and attachment metadata.
2. Do NOT use outside knowledge or invent facts, decisions, dates, or owners.
3. Cite exact Confluence page titles and versions from the supplied excerpts whenever relevant.
4. You may summarize, organize, extract action items, and explain information present in the supplied excerpts.
5. If the answer is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Confluence pages."
6. Keep responses structured and concise using markdown headings and bullet points.
`
        },
        {
          role: 'user',
          content: `
Space: ${status.spaceName || status.spaceKey} (${status.spaceKey})
Loaded Pages: ${status.totalPages}

Question:
${question}

Confluence Excerpts:
${matches.map(m => `### ${m.title}\n${m.content}`).join('\n\n---\n\n')}
`
        }
      ],
      temperature: 0
    });

    send(res, 200, {
      answer: aiResponse.content,
      sources: matches.map((chunk, index) => ({
        sourceId: index + 1,
        title: chunk.title,
        sourceType: chunk.sourceType,
        preview: chunk.content.length > 220 ? chunk.content.slice(0, 220) + '...' : chunk.content
      }))
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/confluence/reset') {
    resetConfluenceContext();
    send(res, 200, { success: true });
    return true;
  }

  return false;
}

module.exports = {
  handleConfluenceRoutes
};
