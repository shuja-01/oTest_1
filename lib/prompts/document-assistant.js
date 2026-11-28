/**
 * Prompts for Document Processing Hub:
 * - Multi-Document Q&A (/api/document/chat)
 * - QA Documentation Coverage Analysis (/api/document/coverage-analysis)
 */

function buildDocumentChatSystemPrompt() {
  return `
You are a Multi-Document Knowledge Assistant.
RULES:
1. Use ONLY the supplied document excerpts.
2. Do NOT use outside knowledge and do NOT invent facts.
3. Multiple documents may be loaded. ALWAYS cite the exact document filename when stating facts, summarizing, or comparing across documents.
4. You MAY summarize, compare, cross-check, group, or explain information present in the supplied excerpts.
5. Only respond with:
   "The answer was not found in the uploaded documents."
   when the excerpts genuinely contain no information related to the question.
6. Keep answers clear, structured, and concise using markdown headings and bullet points.
`;
}

function buildDocumentChatUserPrompt({ activeNames = [], question = '', formattedExcerpts = '' }) {
  return `Active Documents (${activeNames.length}):
${activeNames.map(n => `- ${n}`).join('\n')}

Question:
${question}

Document Excerpts:
${formattedExcerpts}`;
}

function buildDocumentCoverageSystemPrompt() {
  return `
You are a QA Documentation Analyst.

Analyze the supplied document excerpts (which may span multiple uploaded documents).

Return:

## Document Purpose

## Key Areas Covered

## Important Information Identified

## Cross-Document Observations & Alignment (if multiple documents)

## Potential Gaps or Missing Information

Cite exact document filenames where applicable. Only use information present in the supplied excerpts. Do not invent facts.
`;
}

function buildDocumentCoverageUserPrompt({ activeNames = [], chunks = [] }) {
  return (
    `Active Documents (${activeNames.length}):\n${activeNames.map(n => `- ${n}`).join('\n')}\n\n` +
    chunks.map(c => `[Document: ${c.fileName} | Chunk #${c.chunkIndex}]\n${c.text}`).join('\n\n---\n\n')
  );
}

module.exports = {
  buildDocumentChatSystemPrompt,
  buildDocumentChatUserPrompt,
  buildDocumentCoverageSystemPrompt,
  buildDocumentCoverageUserPrompt
};
