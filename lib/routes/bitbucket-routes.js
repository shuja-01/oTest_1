const { URL } = require('url');
const { send, readJson, buildHeaders } = require('../server/http-helpers');
const { getSession } = require('../server/state');
const { callInternalLlm } = require('../ai-client');
const { listRepositories, getDefaultBranch, listBranches } = require('../bitbucket-client');
const {
  getBitbucketRepoContext,
  toggleBitbucketRepo,
  removeBitbucketRepo,
  getBitbucketStatus,
  resetBitbucketContext,
  searchBitbucketChunks
} = require('../bitbucket-service');
const {
  generateRepositoryDiagram,
  getIndexedFilePreview,
  resetDiagramCache
} = require('../bitbucket-diagram-service');
const { parseBitbucketRepoUrl, parseBitbucketRepoInputs } = require('../bitbucket/url-parser');
const { loadMultipleBitbucketRepositories } = require('../bitbucket/loader');

function collectLoadTargets(body) {
  const targets = [];
  const parseErrors = [];
  const seen = new Set();

  const addTarget = (t) => {
    const key = `${String(t.projectKey || '').toLowerCase()}/${String(t.repoSlug || '').toLowerCase()}`;
    if (!t.projectKey || !t.repoSlug || seen.has(key)) return;
    seen.add(key);
    targets.push(t);
  };

  if (body?.repoUrl) {
    const parsed = parseBitbucketRepoUrl(body.repoUrl);
    if (parsed.error) parseErrors.push({ input: body.repoUrl, error: parsed.error });
    else addTarget({ ...parsed, branch: (body.branch || parsed.branch || '').trim(), maxFiles: body.maxFiles });
  }

  if (body?.repoUrls) {
    const { repos, errors } = parseBitbucketRepoInputs(body.repoUrls);
    errors.forEach(e => parseErrors.push(e));
    repos.forEach(r => addTarget({ ...r, maxFiles: body.maxFiles }));
  }

  if (Array.isArray(body?.repos)) {
    for (const item of body.repos) {
      if (typeof item === 'string') {
        const parsed = parseBitbucketRepoUrl(item);
        if (parsed.error) parseErrors.push({ input: item, error: parsed.error });
        else addTarget({ ...parsed, maxFiles: body.maxFiles });
      } else if (item && item.repoUrl) {
        const parsed = parseBitbucketRepoUrl(item.repoUrl);
        if (parsed.error) parseErrors.push({ input: item.repoUrl, error: parsed.error });
        else addTarget({ ...parsed, branch: (item.branch || parsed.branch || '').trim(), maxFiles: item.maxFiles || body.maxFiles });
      } else if (item && item.projectKey && item.repoSlug) {
        addTarget({
          baseUrl: (item.baseUrl || '').trim(),
          projectKey: String(item.projectKey).trim(),
          repoSlug: String(item.repoSlug).trim(),
          branch: String(item.branch || '').trim(),
          maxFiles: item.maxFiles || body.maxFiles,
          sourceUrl: String(item.sourceUrl || '').trim()
        });
      }
    }
  }

  const directProj = (body?.projectKey || '').trim();
  const directSlug = (body?.repoSlug || '').trim();
  if (directProj && directSlug) {
    addTarget({
      baseUrl: (body?.baseUrl || '').trim(),
      projectKey: directProj,
      repoSlug: directSlug,
      branch: (body?.branch || '').trim(),
      maxFiles: body?.maxFiles,
      sourceUrl: ''
    });
  }

  return { targets, parseErrors };
}

async function handleBitbucketRoutes(req, res) {
  const session = getSession();

  if (req.method === 'GET' && req.url === '/api/bitbucket/status') {
    send(res, 200, getBitbucketStatus(session));
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/parse-url') {
    const body = await readJson(req);
    const raw = body?.repoUrls ?? body?.repoUrl ?? body?.input ?? '';
    const { repos, errors } = parseBitbucketRepoInputs(raw);
    send(res, 200, { repos, errors });
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/bitbucket/repos') {
    if (!session) return send(res, 401, { error: 'Connect to Jira first.' }), true;
    const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
    if (!bitbucketBaseUrl) return send(res, 500, { error: 'BITBUCKET_BASE_URL is not configured in .env.' }), true;

    const repositories = await listRepositories({
      baseUrl: bitbucketBaseUrl,
      session,
      token: process.env.BITBUCKET_TOKEN,
      buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
      limit: 100
    });

    send(res, 200, {
      count: repositories.length,
      repositories: repositories.map(repo => ({
        id: repo.id,
        slug: repo.slug,
        name: repo.name,
        project: repo.projectKey,
        projectName: repo.projectName,
        description: repo.description
      }))
    });
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/bitbucket/branches')) {
    if (!session) return send(res, 401, { error: 'Connect to Jira first.' }), true;
    const parsedUrl = new URL(req.url, 'http://localhost');
    const projectKey = (parsedUrl.searchParams.get('projectKey') || '').trim();
    const repoSlug = (parsedUrl.searchParams.get('repoSlug') || '').trim();
    const bitbucketBaseUrl = (parsedUrl.searchParams.get('baseUrl') || process.env.BITBUCKET_BASE_URL || '').trim();
    if (!bitbucketBaseUrl) return send(res, 500, { error: 'BITBUCKET_BASE_URL is not configured in .env.' }), true;
    if (!projectKey || !repoSlug) return send(res, 400, { error: 'projectKey and repoSlug are required.' }), true;

    const bbAuth = {
      baseUrl: bitbucketBaseUrl,
      session,
      token: process.env.BITBUCKET_TOKEN,
      buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
    };

    const [branches, defaultBranch] = await Promise.all([
      listBranches({ ...bbAuth, projectKey, repoSlug, limit: 50 }),
      getDefaultBranch({ ...bbAuth, projectKey, repoSlug })
    ]);

    send(res, 200, {
      defaultBranch: defaultBranch || branches.find(b => b.isDefault)?.name || branches[0]?.name || '',
      branches
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/load') {
    if (!session) return send(res, 401, { error: 'Connect to Jira first.' }), true;

    const body = await readJson(req);
    const { targets, parseErrors } = collectLoadTargets(body);
    if (targets.length === 0) {
      const msg = parseErrors[0]?.error || 'Provide a Bitbucket URL, or select a repository (projectKey and repoSlug).';
      send(res, 400, { error: msg, errors: parseErrors });
      return true;
    }

    const defaultBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
    const missingBase = targets.find(t => !t.baseUrl && !defaultBaseUrl);
    if (missingBase) {
      send(res, 500, { error: 'BITBUCKET_BASE_URL is not configured in .env. Paste a full Bitbucket URL or configure BITBUCKET_BASE_URL.' });
      return true;
    }

    const append = body?.append !== false;
    const { loaded, errors } = await loadMultipleBitbucketRepositories({
      session,
      defaultBaseUrl,
      repos: targets,
      maxFiles: body?.maxFiles || 30,
      append
    });

    const allErrors = [...parseErrors, ...errors];
    if (loaded.length === 0) {
      send(res, 500, {
        error: allErrors[0]?.error || 'Failed to load Bitbucket repository.',
        errors: allErrors
      });
      return true;
    }

    send(res, 200, {
      success: true,
      loadedRepos: loaded,
      errors: allErrors,
      ...getBitbucketStatus(session)
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/toggle') {
    const body = await readJson(req);
    const repoId = (body?.repository || body?.id || '').trim();
    const updated = toggleBitbucketRepo(repoId, body?.enabled !== false);
    if (!updated) return send(res, 404, { error: 'Repository not found in loaded list.' }), true;
    send(res, 200, { success: true, ...getBitbucketStatus(session) });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/remove') {
    const body = await readJson(req);
    const repoId = (body?.repository || body?.id || '').trim();
    const removed = removeBitbucketRepo(repoId);
    if (!removed) return send(res, 404, { error: 'Repository not found in loaded list.' }), true;
    resetDiagramCache();
    send(res, 200, { success: true, ...getBitbucketStatus(session) });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/chat') {
    const body = await readJson(req);
    const question = (body?.question || '').trim();
    const repoFilter = (body?.repository || '').trim();
    if (!question) return send(res, 400, { error: 'Question is required.' }), true;

    const status = getBitbucketStatus(session);
    if (!status.loaded) return send(res, 400, { error: 'Please load repository knowledge first.' }), true;
    if (!repoFilter && !status.hasActiveRepositories) {
      send(res, 400, { error: 'All loaded repositories are currently excluded. Enable at least one repository.' });
      return true;
    }

    const maxChunks = status.activeRepositories > 1 && !repoFilter ? 12 : 8;
    const matches = searchBitbucketChunks(question, maxChunks, repoFilter);
    if (matches.length === 0) {
      send(res, 200, { answer: 'The answer was not found in the loaded Bitbucket repository knowledge.', sources: [] });
      return true;
    }

    const scopeLabel = repoFilter
      ? `Repository: ${repoFilter}`
      : `Loaded Repositories (${status.activeRepositories}): ${status.repositories.filter(r => r.enabled).map(r => `${r.repository} [${r.branch || 'default'}]`).join(', ')}`;

    const aiResponse = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: `You are a Bitbucket Multi-Repository Knowledge Assistant.

RULES:
1. Use ONLY the supplied repository excerpts (file contents, overviews, branches, commits, and pull requests).
2. Do NOT use outside knowledge or invent code, files, commits, or PR details.
3. Always cite the repository name and exact file paths, commit IDs, branch names, or PR numbers from the supplied excerpts.
4. When multiple repositories are supplied, compare, correlate, or summarize across them clearly.
5. If the requested information is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Bitbucket repository knowledge."
6. Keep responses structured and concise using markdown headings and bullet points.`
        },
        {
          role: 'user',
          content: `${scopeLabel}\n\nQuestion:\n${question}\n\nRepository Excerpts:\n${matches.map(m => `### ${m.title}\n${m.content}`).join('\n\n---\n\n')}`
        }
      ],
      temperature: 0
    });

    send(res, 200, {
      answer: aiResponse.content,
      sources: matches.map((chunk, index) => ({
        sourceId: index + 1,
        repository: chunk.repository || '',
        title: chunk.title,
        sourceType: chunk.sourceType,
        preview: chunk.content.length > 220 ? chunk.content.slice(0, 220) + '...' : chunk.content
      }))
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/diagram') {
    const body = await readJson(req);
    const bbContext = getBitbucketRepoContext((body?.repository || '').trim());
    if (!bbContext?.loaded) {
      send(res, 400, { error: 'Please load a Bitbucket repository first in Bitbucket Hub.' });
      return true;
    }

    const diagram = await generateRepositoryDiagram({
      context: bbContext,
      callInternalLlm,
      diagramType: body?.diagramType || 'architecture',
      customInstructions: body?.customInstructions || '',
      forceRefresh: Boolean(body?.forceRefresh)
    });

    send(res, 200, diagram);
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/bitbucket/file-preview')) {
    const parsedUrl = new URL(req.url, 'http://localhost');
    const repoId = (parsedUrl.searchParams.get('repository') || '').trim();
    const bbContext = getBitbucketRepoContext(repoId);
    if (!bbContext?.loaded) return send(res, 400, { error: 'No Bitbucket repository loaded.' }), true;

    const filePath = (parsedUrl.searchParams.get('path') || '').trim();
    if (!filePath) return send(res, 400, { error: 'path query parameter is required.' }), true;

    const preview = getIndexedFilePreview(bbContext, filePath);
    if (!preview) return send(res, 404, { error: `File "${filePath}" is not among the currently indexed files.` }), true;

    send(res, 200, preview);
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/reset') {
    resetBitbucketContext();
    resetDiagramCache();
    send(res, 200, { success: true });
    return true;
  }

  return false;
}

module.exports = {
  handleBitbucketRoutes
};
