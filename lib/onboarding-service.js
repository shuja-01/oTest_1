const {
  ROLE_GUIDANCE,
  parseJsonLoose,
  extractSmeDirectory,
  collectOnboardingDigest
} = require('./onboarding/digest');
const {
  buildOnboardingPackSystemPrompt,
  buildOnboardingPackUserPrompt,
  buildOnboardingQuizSystemPrompt,
  buildOnboardingQuizUserPrompt
} = require('./prompts/onboarding-assistant');

async function generateOnboardingPack({
  role = 'general',
  focus = '',
  callInternalLlm,
  ...sources
}) {
  const safeRole = ROLE_GUIDANCE[role] ? role : 'general';
  const { activeSources, digest } = collectOnboardingDigest(sources);
  const smes = extractSmeDirectory({
    bitbucketStatus: sources.bitbucketStatus,
    confluenceStatus: sources.confluenceStatus
  });

  if (activeSources.length === 0) {
    throw new Error('No knowledge sources are loaded yet. Load a Workspace Profile or load Jira, Bitbucket, Confluence, or Documents first.');
  }

  const aiResponse = await callInternalLlm({
    messages: [
      {
        role: 'system',
        content: buildOnboardingPackSystemPrompt({ roleGuidance: ROLE_GUIDANCE[safeRole] })
      },
      {
        role: 'user',
        content: buildOnboardingPackUserPrompt({ focus, digest })
      }
    ],
    temperature: 0.1
  });

  const parsed = parseJsonLoose(aiResponse?.content);
  const pack = parsed && Array.isArray(parsed.sections)
    ? {
        title: parsed.title || 'New Joiner Onboarding & KT Pack',
        subtitle: parsed.subtitle || `Generated for ${safeRole.toUpperCase()} persona`,
        executiveSummary: parsed.executiveSummary || '',
        sections: parsed.sections,
        glossary: Array.isArray(parsed.glossary) ? parsed.glossary : [],
        checklist: Array.isArray(parsed.checklist) ? parsed.checklist : []
      }
    : {
        title: 'New Joiner Onboarding & KT Pack',
        subtitle: `Generated for ${safeRole.toUpperCase()} persona`,
        executiveSummary: 'Generated directly from your currently loaded enterprise knowledge sources.',
        sections: [
          {
            id: 'overview',
            heading: 'Onboarding Overview',
            markdown: aiResponse?.content || 'Unable to parse structured KT sections.'
          }
        ],
        glossary: [],
        checklist: []
      };

  const markdownExport = [
    `# ${pack.title}`,
    `_${pack.subtitle}_`,
    '',
    `> **Sources Included:** ${activeSources.map(s => `${s.label} (${s.detail})`).join(' • ')}`,
    '',
    pack.executiveSummary ? `## Executive Summary\n${pack.executiveSummary}\n` : '',
    ...pack.sections.map(s => `## ${s.heading}\n${s.markdown}\n`),
    pack.glossary.length
      ? `## Project Acronym & Term Glossary\n| Term | Meaning | Source |\n|---|---|---|\n${pack.glossary.map(g => `| **${g.term}** | ${g.meaning} | ${g.source || ''} |`).join('\n')}\n`
      : '',
    pack.checklist.length
      ? `## Day 1–5 Onboarding Checklist\n${pack.checklist.map(c => `- [ ] **${c.day}:** ${c.task}${c.why ? ` _(${c.why})_` : ''}`).join('\n')}\n`
      : '',
    smes.length
      ? `## Active Contributors & SMEs\n${smes.map(p => `- **${p.name}** (${p.sources.join(', ')}) — ${p.highlights.slice(0, 2).join('; ')}`).join('\n')}\n`
      : ''
  ].filter(Boolean).join('\n');

  return {
    role: safeRole,
    activeSources,
    smes,
    hasBitbucketDiagram: Boolean(sources.bitbucketStatus?.loaded),
    generatedAt: new Date().toISOString(),
    model: aiResponse?.model || '',
    processingTimeMs: aiResponse?.processingTimeMs || 0,
    pack,
    markdownExport
  };
}

async function generateOnboardingQuiz({
  role = 'general',
  callInternalLlm,
  ...sources
}) {
  const safeRole = ROLE_GUIDANCE[role] ? role : 'general';
  const { activeSources, digest } = collectOnboardingDigest(sources);

  if (activeSources.length === 0) {
    throw new Error('Load at least one knowledge source before generating a Knowledge Check quiz.');
  }

  const aiResponse = await callInternalLlm({
    messages: [
      {
        role: 'system',
        content: buildOnboardingQuizSystemPrompt({ roleGuidance: ROLE_GUIDANCE[safeRole] })
      },
      {
        role: 'user',
        content: buildOnboardingQuizUserPrompt({ digest })
      }
    ],
    temperature: 0.1
  });

  const parsed = parseJsonLoose(aiResponse?.content);
  const questions = Array.isArray(parsed?.questions)
    ? parsed.questions
        .filter(q => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
        .slice(0, 5)
    : [];

  if (questions.length === 0) {
    throw new Error('Could not generate quiz questions from the current sources. Try loading more context.');
  }

  return {
    role: safeRole,
    activeSources,
    questions
  };
}

module.exports = {
  generateOnboardingPack,
  generateOnboardingQuiz,
  extractSmeDirectory
};
