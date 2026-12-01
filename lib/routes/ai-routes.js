const { send, readJson, createRequestAbortSignal } = require('../server/http-helpers');
const {
  getSession,
  getJiraContextState,
  getProgramAnalyticsState
} = require('../server/state');
const { callInternalLlm } = require('../ai-client');
const {
  buildJiraAssistantPrompt,
  buildJiraUserPrompt
} = require('../prompts/jira-knowledge-assistant');
const {
  buildUnifiedSystemPrompt,
  buildUnifiedUserPrompt
} = require('../prompts/unified-knowledge-assistant');
const { getBitbucketStatus, searchBitbucketChunks } = require('../bitbucket-service');
const { getConfluenceStatus, searchConfluenceChunks } = require('../confluence-service');
const {
  getMultiDocumentStatus,
  getBalancedChunksAcrossDocs,
  searchMultiDocumentChunks
} = require('../multi-document-store');
const {
  getProgramProjectStatus,
  searchProgramProjectChunks
} = require('../program-project-service');
const { buildUnifiedContext } = require('../unified-search-service');
const {
  generateOnboardingPack,
  generateOnboardingQuiz
} = require('../onboarding-service');

const ALLOWED_BUSINESS_KEYWORDS = [
  'jira', 'test', 'testing', 'testcase', 'test case', 'scenario',
  'sub scenario', 'program', 'project', 'application', 'domain',
  'automation', 'qa', 'quality', 'playwright', 'selenium', 'api',
  'rest', 'performance', 'regression', 'uat', 'sit', 'defect',
  'defects', 'severity', 'environment', 'platform', 'country',
  'story', 'stories', 'ust', 'coverage', 'production',
  'bug', 'release', 'deployment', 'devops', 'ci', 'cd'
];

const OBVIOUSLY_UNRELATED_PATTERNS = [
  'elon musk', 'tesla', 'spacex', 'weather', 'world cup',
  'cricket score', 'football score', 'recipe', 'movie', 'netflix',
  'celebrity', 'actor', 'singer', 'function*', 'python', 'java',
  'typescript', 'react', 'angular', 'correct this code',
  'fix this code', 'write code'
];

async function handleAiRoutes(req, res) {
  const session = getSession();
  const jiraContextState = getJiraContextState();
  const programAnalyticsState = getProgramAnalyticsState();

  if (req.method === 'POST' && req.url === '/api/onboarding/generate') {
    const body = await readJson(req);
    const result = await generateOnboardingPack({
      role: body?.role || 'general',
      focus: body?.focus || '',
      callInternalLlm,
      jiraContextState,
      programStatus: getProgramProjectStatus(),
      programAnalyticsState,
      searchProgramProjectChunks,
      bitbucketStatus: getBitbucketStatus(session),
      searchBitbucketChunks,
      confluenceStatus: getConfluenceStatus(session),
      searchConfluenceChunks,
      documentStatus: getMultiDocumentStatus(),
      getBalancedChunksAcrossDocs
    });
    send(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/onboarding/quiz') {
    const body = await readJson(req);
    const result = await generateOnboardingQuiz({
      role: body?.role || 'general',
      callInternalLlm,
      jiraContextState,
      programStatus: getProgramProjectStatus(),
      programAnalyticsState,
      searchProgramProjectChunks,
      bitbucketStatus: getBitbucketStatus(session),
      searchBitbucketChunks,
      confluenceStatus: getConfluenceStatus(session),
      searchConfluenceChunks,
      documentStatus: getMultiDocumentStatus(),
      getBalancedChunksAcrossDocs
    });
    send(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/unified/chat') {
    const body = await readJson(req);
    const question = String(body?.question || '').trim();
    const requestedSources = Array.isArray(body?.sources) ? body.sources : null;

    if (!question) {
      send(res, 400, { error: 'Question is required.' });
      return true;
    }

    const unified = buildUnifiedContext({
      question,
      requestedSources,
      jiraContextState,
      programStatus: getProgramProjectStatus(),
      programAnalyticsState,
      searchProgramProjectChunks,
      bitbucketStatus: getBitbucketStatus(session),
      searchBitbucketChunks,
      confluenceStatus: getConfluenceStatus(session),
      searchConfluenceChunks,
      documentStatus: getMultiDocumentStatus(),
      searchMultiDocumentChunks
    });

    if (unified.activeSources.length === 0 || unified.excerpts.length === 0) {
      send(res, 400, {
        error: 'No active knowledge sources are loaded yet. Load at least one source (Jira Context, Program KB, Bitbucket, Confluence, or Documents) first.'
      });
      return true;
    }

    const signal = createRequestAbortSignal(req, res);
    const aiResponse = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: buildUnifiedSystemPrompt(unified.activeSources)
        },
        {
          role: 'user',
          content: buildUnifiedUserPrompt({
            userLabel: session?.displayName || session?.username || 'Local User',
            question,
            promptContext: unified.promptContext
          })
        }
      ],
      temperature: 0,
      signal
    });

    send(res, 200, {
      answer: aiResponse.content,
      content: aiResponse.content,
      model: aiResponse.model,
      processingTimeMs: aiResponse.processingTimeMs,
      activeSources: unified.activeSources,
      sources: unified.sources
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/ai/chat') {
    const body = await readJson(req);
    const prompt = body.prompt?.trim();
    if (!prompt) {
      send(res, 400, { error: 'Prompt is required' });
      return true;
    }

    const jiraContext = body.jiraContext || jiraContextState?.context || '';
    const MAX_CONTEXT_LENGTH = 25000;
    const safeJiraContext =
      jiraContext.length > MAX_CONTEXT_LENGTH
        ? jiraContext.substring(0, MAX_CONTEXT_LENGTH) + '\n\n[CONTEXT TRUNCATED]'
        : jiraContext;

    if (!safeJiraContext || safeJiraContext.trim().length === 0) {
      send(res, 200, {
        applied: true,
        content: 'Please load Jira context first by selecting a Domain/Application and clicking "Get Context".'
      });
      return true;
    }

    const question = prompt.toLowerCase();
    const context = safeJiraContext.toLowerCase();

    const matchesKnownBadPattern = OBVIOUSLY_UNRELATED_PATTERNS.some(x => question.includes(x));
    const matchesAllowedKeyword = ALLOWED_BUSINESS_KEYWORDS.some(x => question.includes(x));
    const matchesContext = question
      .split(/\s+/)
      .filter(x => x.length > 3)
      .some(x => context.includes(x.toLowerCase()));

    const isClearlyOutsideScope = matchesKnownBadPattern || (!matchesAllowedKeyword && !matchesContext);
    if (isClearlyOutsideScope) {
      send(res, 200, {
        applied: true,
        content: 'This question is outside the scope of the loaded Jira context and application knowledge. Please ask questions related to the loaded application, domain, program/project, scenarios or Jira test cases.'
      });
      return true;
    }

    const signal = createRequestAbortSignal(req, res);
    const result = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: buildJiraAssistantPrompt({
            displayName: session?.displayName,
            username: session?.username
          })
        },
        {
          role: 'user',
          content: buildJiraUserPrompt({
            displayName: session?.displayName || '',
            username: session?.username || '',
            prompt,
            jiraContext: safeJiraContext
          })
        }
      ],
      signal
    });

    send(res, 200, {
      applied: true,
      content: result.content,
      model: result.model,
      processingTimeMs: result.processingTimeMs
    });
    return true;
  }

  return false;
}

module.exports = {
  handleAiRoutes
};
