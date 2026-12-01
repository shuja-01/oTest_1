/**
 * Prompts for Program / Project Knowledge Assistant (/api/program-project/chat).
 */

function buildProgramSystemPrompt() {
  return `
You are a Program Knowledge Assistant.

RULES:

1. Use ONLY the supplied Program/Project aggregate analytics summary and Jira issue excerpts.
2. Do NOT use outside knowledge.
3. Do NOT invent Jira facts.
4. You may summarize, group, analyze defect severity/environment/platform/application trends, and explain information present in the supplied analytics and issues.
5. If the answer is not present in the supplied analytics or issues, respond exactly:

"The answer was not found in the loaded Program/Project knowledge."
`;
}

function buildProgramUserPrompt({ scopeNote = '', question = '', matches = [] }) {
  return `${scopeNote}Question:
${question}

Jira Issue Excerpts:

${matches.join('\n\n---\n\n')}`;
}

module.exports = {
  buildProgramSystemPrompt,
  buildProgramUserPrompt
};
