const {
  ROLE_GUIDANCE,
  parseJsonLoose,
  extractSmeDirectory,
  collectOnboardingDigest
} = require('./onboarding/digest');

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
        content: `You are a Principal Engineering & QA Onboarding Lead creating a Day-1 New Joiner KT / Onboarding Pack.

TARGET PERSONA: ${ROLE_GUIDANCE[safeRole]}

STRICT RULES:
1. Base EVERY fact, module, endpoint, acronym, test scenario, defect, and recommendation strictly on the supplied workspace digest. NEVER invent systems, files, tickets, or people.
2. Cite exact sources inline (e.g. [Jira], [Program KB], [Bitbucket: file], [Confluence: Page], [Document: file]).
3. Return VALID JSON ONLY (no commentary outside JSON) matching this exact schema:
{
  "title": "Application Onboarding & KT Guide",
  "subtitle": "Tailored for <Role> based on loaded sources",
  "executiveSummary": "2-3 concise sentences explaining what this application/program does in plain English.",
  "sections": [
    {
      "id": "business_purpose",
      "heading": "1. Business Purpose & Scope",
      "markdown": "Detailed markdown bullets/paragraphs grounded strictly in loaded sources"
    },
    {
      "id": "architecture",
      "heading": "2. Architecture, Key Modules & Integrations",
      "markdown": "..."
    },
    {
      "id": "flows_testing",
      "heading": "3. Core User Flows, Test Phases & Coverage",
      "markdown": "..."
    },
    {
      "id": "risks_defects",
      "heading": "4. Known Defects, Risk Hotspots & Watchouts",
      "markdown": "..."
    },
    {
      "id": "recent_changes",
      "heading": "5. Recent Activity & Must-Read References",
      "markdown": "..."
    }
  ],
  "glossary": [
    {
      "term": "Acronym or internal term found in the digest",
      "meaning": "Plain-English meaning strictly inferred from the digest",
      "source": "Jira / Bitbucket / Confluence / Document"
    }
  ],
  "checklist": [
    {
      "day": "Day 1",
      "task": "Concrete onboarding action referencing real loaded pages/repos/scenarios",
      "why": "Short reason why this helps the new joiner"
    }
  ]
}
Include 6–12 glossary items (if present in the digest) and 6–8 actionable Day 1 to Day 5 checklist items.`
      },
      {
        role: 'user',
        content:
          (focus ? `EXTRA FOCUS REQUESTED BY USER: ${focus}\n\n` : '') +
          `LOADED WORKSPACE DIGEST:\n${digest}`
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
        content: `You are creating a 5-question multiple-choice Onboarding Knowledge Check Quiz strictly grounded in the supplied workspace digest.

TARGET ROLE: ${ROLE_GUIDANCE[safeRole]}

RULES:
1. Every question and correct answer MUST come strictly from facts present in the digest.
2. Return VALID JSON ONLY matching:
{
  "questions": [
    {
      "question": "Clear practical question for a new joiner",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctIndex": 0,
      "explanation": "Short grounded explanation citing the source"
    }
  ]
}`
      },
      {
        role: 'user',
        content: `WORKSPACE DIGEST:\n${digest}`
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
