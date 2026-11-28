/**
 * Prompts for Confluence Knowledge Base Chat (/api/confluence/chat).
 */

function buildConfluenceSystemPrompt() {
  return `
You are a Confluence Documentation Knowledge Assistant.

RULES:
1. Use ONLY the supplied Confluence page excerpts, comments, and attachment metadata.
2. Do NOT use outside knowledge or invent facts, decisions, dates, or owners.
3. Cite exact Confluence page titles and versions from the supplied excerpts whenever relevant.
4. You may summarize, organize, extract action items, and explain information present in the supplied excerpts.
5. If the answer is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Confluence pages."
6. Keep responses structured and concise using markdown headings and bullet points.
`;
}

function buildConfluenceUserPrompt({ spaceLabel = '', spaceKey = '', totalPages = 0, question = '', matches = [] }) {
  return `
Space: ${spaceLabel || spaceKey} (${spaceKey})
Loaded Pages: ${totalPages}

Question:
${question}

Confluence Excerpts:
${matches.map(m => `### ${m.title}\n${m.content}`).join('\n\n---\n\n')}
`;
}

module.exports = {
  buildConfluenceSystemPrompt,
  buildConfluenceUserPrompt
};
