const {
  getIndexedFilePreview,
  buildRepoArchitectureDigest,
  parseJsonFromLlm
} = require('./bitbucket/diagram-utils');
const { normalizeAiGraph } = require('./bitbucket/diagram-mermaid');
const { buildStaticFallbackDiagram } = require('./bitbucket/diagram-fallback');
const {
  buildBitbucketDiagramSystemPrompt,
  buildBitbucketDiagramUserPrompt
} = require('./prompts/bitbucket-diagram-prompt');

const diagramCache = new Map();

function resetDiagramCache() {
  diagramCache.clear();
}

async function generateRepositoryDiagram({
  context,
  callInternalLlm,
  diagramType = 'architecture',
  customInstructions = '',
  forceRefresh = false
}) {
  if (!context?.loaded) {
    throw new Error('Please load a Bitbucket repository first in Bitbucket Hub.');
  }

  const validTypes = new Set(['architecture', 'dataflow', 'dependencies', 'sequence']);
  const safeType = validTypes.has(diagramType) ? diagramType : 'architecture';
  const cleanInstructions = String(customInstructions || '').trim().slice(0, 500);
  const cacheKey = `${context.repository}::${context.branch}::${context.loadedAt}::${safeType}::${cleanInstructions}`;

  if (!forceRefresh && diagramCache.has(cacheKey)) {
    return {
      ...diagramCache.get(cacheKey),
      cached: true
    };
  }

  const digest = buildRepoArchitectureDigest(context);
  let result = null;

  if (typeof callInternalLlm === 'function' && process.env.INTERNAL_LLM_ENABLED === 'true') {
    try {
      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: buildBitbucketDiagramSystemPrompt()
          },
          {
            role: 'user',
            content: buildBitbucketDiagramUserPrompt({
              diagramType: safeType,
              customInstructions: cleanInstructions,
              digest
            })
          }
        ],
        temperature: 0.1
      });

      const parsed = parseJsonFromLlm(aiResponse?.content);
      result = normalizeAiGraph(parsed, context, safeType);
    } catch (err) {
      console.warn('[Bitbucket Diagram] AI generation failed, falling back to static analysis:', err.message);
    }
  }

  if (!result) {
    result = buildStaticFallbackDiagram(context, safeType);
  }

  const finalPayload = {
    ...result,
    repository: context.repository,
    branch: context.branch || 'default',
    totalFiles: context.files?.length || 0,
    diagramType: safeType,
    customInstructions: cleanInstructions,
    generatedAt: new Date().toISOString(),
    cached: false
  };

  diagramCache.set(cacheKey, finalPayload);
  return finalPayload;
}

module.exports = {
  generateRepositoryDiagram,
  buildStaticFallbackDiagram,
  getIndexedFilePreview,
  resetDiagramCache
};
