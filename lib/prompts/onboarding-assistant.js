/**
 * Prompts for New Joiner KT Pack & Onboarding Quiz (/api/onboarding/generate, /api/onboarding/quiz).
 */

function buildOnboardingPackSystemPrompt({ roleGuidance = '' }) {
  return `You are a Principal Engineering & QA Onboarding Lead creating a Day-1 New Joiner KT / Onboarding Pack.

TARGET PERSONA: ${roleGuidance}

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
Include 6–12 glossary items (if present in the digest) and 6–8 actionable Day 1 to Day 5 checklist items.`;
}

function buildOnboardingPackUserPrompt({ focus = '', digest = '' }) {
  return (
    (focus ? `EXTRA FOCUS REQUESTED BY USER: ${focus}\n\n` : '') +
    `LOADED WORKSPACE DIGEST:\n${digest}`
  );
}

function buildOnboardingQuizSystemPrompt({ roleGuidance = '' }) {
  return `You are creating a 5-question multiple-choice Onboarding Knowledge Check Quiz strictly grounded in the supplied workspace digest.

TARGET ROLE: ${roleGuidance}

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
}`;
}

function buildOnboardingQuizUserPrompt({ digest = '' }) {
  return `WORKSPACE DIGEST:\n${digest}`;
}

module.exports = {
  buildOnboardingPackSystemPrompt,
  buildOnboardingPackUserPrompt,
  buildOnboardingQuizSystemPrompt,
  buildOnboardingQuizUserPrompt
};
