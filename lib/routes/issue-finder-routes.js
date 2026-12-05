'use strict';

const { URL } = require('url');
const { send, readJson } = require('../server/http-helpers');
const { getSession, getMetadataCache, jiraFetch } = require('../server/state');
const {
  getProgramFieldConfig,
  fetchProgramProjectOptions,
  fetchIssueTypes
} = require('../issue-finder/jira-helpers');
const { runSimilaritySearch } = require('../issue-finder/similarity-service');

const METADATA_TTL_MS = 10 * 60 * 1000;
let finderMetaCache = null;

async function handleIssueFinderRoutes(req, res) {
  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;

  if (req.method === 'GET' && pathname === '/api/issue-finder/metadata') {
    const session = getSession();
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first to load Program/Project and Issue Type filters.' });
      return true;
    }

    const forceRefresh = parsed.searchParams.get('refresh') === 'true';
    const isFresh =
      !forceRefresh &&
      finderMetaCache &&
      finderMetaCache.username === session.username &&
      (Date.now() - finderMetaCache.loadedAt) < METADATA_TTL_MS;

    if (isFresh) {
      send(res, 200, { ...finderMetaCache.payload, cached: true });
      return true;
    }

    const cachedHubMeta = getMetadataCache();
    const [programProjects, issueTypes] = await Promise.all([
      fetchProgramProjectOptions(jiraFetch, cachedHubMeta?.programProjects || []),
      fetchIssueTypes(jiraFetch)
    ]);

    const { fieldName, customFieldKey } = getProgramFieldConfig();
    const payload = {
      programFieldName: fieldName,
      programFieldKey: customFieldKey,
      programProjects,
      issueTypes,
      aiEnabled: process.env.INTERNAL_LLM_ENABLED === 'true',
      aiModel: process.env.INTERNAL_LLM_MODEL || '',
      loadedAt: new Date().toISOString()
    };

    finderMetaCache = {
      username: session.username,
      loadedAt: Date.now(),
      payload
    };

    send(res, 200, { ...payload, cached: false });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/issue-finder/search') {
    const session = getSession();
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first before searching for similar issues.' });
      return true;
    }

    const body = await readJson(req);
    const query = String(body?.query || '').trim();
    const imageDataUrl = typeof body?.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const imageName = typeof body?.imageName === 'string' ? body.imageName.trim() : '';

    if (query.length < 4 && !imageDataUrl) {
      send(res, 400, { error: 'Please describe the issue (at least 4 characters), enter a Jira key, or upload/paste a screenshot.' });
      return true;
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.on('close', onClose);

    try {
      const result = await runSimilaritySearch({
        jiraFetch,
        session,
        query: query.slice(0, 2000),
        imageDataUrl: imageDataUrl || null,
        imageName,
        programProject: body.programProject || 'ALL',
        issueType: body.issueType || 'ALL',
        includeResolved: Boolean(body.includeResolved),
        signal: abortController.signal
      });
      send(res, 200, result);
    } finally {
      req.removeListener('close', onClose);
    }
    return true;
  }

  return false;
}

module.exports = {
  handleIssueFinderRoutes
};
