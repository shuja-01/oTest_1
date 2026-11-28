const { URL } = require('url');
const { send, readJson, buildHeaders } = require('../server/http-helpers');
const { getSession } = require('../server/state');
const { callInternalLlm } = require('../ai-client');
const {
  listRepositories,
  getDefaultBranch,
  listBranches
} = require('../bitbucket-client');
const {
  getBitbucketContext,
  getBitbucketStatus,
  resetBitbucketContext,
  searchBitbucketChunks
} = require('../bitbucket-service');
const {
  generateRepositoryDiagram,
  getIndexedFilePreview,
  resetDiagramCache
} = require('../bitbucket-diagram-service');
const { loadBitbucketRepository } = require('../bitbucket/loader');

async function handleBitbucketRoutes(req, res) {
  const session = getSession();

  if (req.method === 'GET' && req.url === '/api/bitbucket/status') {
    send(res, 200, getBitbucketStatus(session));
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/bitbucket/repos') {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
    if (!bitbucketBaseUrl) {
      send(res, 500, { error: 'BITBUCKET_BASE_URL is not configured in .env.' });
      return true;
    }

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
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
    if (!bitbucketBaseUrl) {
      send(res, 500, { error: 'BITBUCKET_BASE_URL is not configured in .env.' });
      return true;
    }

    const parsedUrl = new URL(req.url, 'http://localhost');
    const projectKey = (parsedUrl.searchParams.get('projectKey') || '').trim();
    const repoSlug = (parsedUrl.searchParams.get('repoSlug') || '').trim();

    if (!projectKey || !repoSlug) {
      send(res, 400, { error: 'projectKey and repoSlug are required.' });
      return true;
    }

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
      defaultBranch:
        defaultBranch ||
        branches.find(b => b.isDefault)?.name ||
        branches[0]?.name ||
        '',
      branches
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/load') {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first.' });
      return true;
    }
    const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
    if (!bitbucketBaseUrl) {
      send(res, 500, { error: 'BITBUCKET_BASE_URL is not configured in .env.' });
      return true;
    }

    const body = await readJson(req);
    const projectKey = (body?.projectKey || '').trim();
    const repoSlug = (body?.repoSlug || '').trim();
    const requestedBranch = (body?.branch || '').trim();

    if (!projectKey || !repoSlug) {
      send(res, 400, { error: 'projectKey and repoSlug are required.' });
      return true;
    }

    await loadBitbucketRepository({
      session,
      bitbucketBaseUrl,
      projectKey,
      repoSlug,
      requestedBranch,
      maxFiles: body?.maxFiles
    });

    send(res, 200, {
      success: true,
      ...getBitbucketStatus(session)
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/bitbucket/chat') {
    const body = await readJson(req);
    const question = (body?.question || '').trim();

    if (!question) {
      send(res, 400, { error: 'Question is required.' });
      return true;
    }

    const status = getBitbucketStatus(session);
    if (!status.loaded) {
      send(res, 400, { error: 'Please load repository knowledge first.' });
      return true;
    }

    const matches = searchBitbucketChunks(question, 8);
    if (matches.length === 0) {
      send(res, 200, {
        answer: 'The answer was not found in the loaded Bitbucket repository knowledge.',
        sources: []
      });
      return true;
    }

    const aiResponse = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: `
You are a Bitbucket Repository Knowledge Assistant.

RULES:
1. Use ONLY the supplied repository excerpts (file contents, overview, branches, commits, and pull requests).
2. Do NOT use outside knowledge or invent code, files, commits, or PR details.
3. Cite exact file paths, commit IDs, branch names, or PR numbers from the supplied excerpts whenever relevant.
4. You may summarize, explain architecture, trace code flows, and list findings based strictly on the supplied excerpts.
5. If the requested information is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Bitbucket repository knowledge."
6. Keep responses structured and concise using markdown headings and bullet points.
`
        },
        {
          role: 'user',
          content: `
Repository: ${status.repository} (branch: ${status.branch || 'default'})

Question:
${question}

Repository Excerpts:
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

  if (req.method === 'POST' && req.url === '/api/bitbucket/diagram') {
    const bbContext = getBitbucketContext();
    if (!bbContext?.loaded) {
      send(res, 400, { error: 'Please load a Bitbucket repository first in Bitbucket Hub.' });
      return true;
    }

    const body = await readJson(req);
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
    const bbContext = getBitbucketContext();
    if (!bbContext?.loaded) {
      send(res, 400, { error: 'No Bitbucket repository loaded.' });
      return true;
    }

    const parsedUrl = new URL(req.url, 'http://localhost');
    const filePath = (parsedUrl.searchParams.get('path') || '').trim();
    if (!filePath) {
      send(res, 400, { error: 'path query parameter is required.' });
      return true;
    }

    const preview = getIndexedFilePreview(bbContext, filePath);
    if (!preview) {
      send(res, 404, { error: `File "${filePath}" is not among the currently indexed files.` });
      return true;
    }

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
