/**
 * Prompts for Bitbucket Flow Diagram Studio (/api/bitbucket/diagram).
 */

const DIAGRAM_MODE_DESCRIPTIONS = {
  architecture: 'High-level system architecture flowchart grouping Frontend/UI, Server/API, Core Services, Data/Storage, and External Integrations (like GitDiagram).',
  dataflow: 'End-to-end request and data flow diagram showing how user requests travel through endpoints, services, external APIs, and responses.',
  dependencies: 'Module and component dependency map showing how key files and internal services import and depend on each other.',
  sequence: 'Step-by-step runtime interaction sequence across the main actors, UI, backend router, internal services, and external APIs.'
};

function buildBitbucketDiagramSystemPrompt() {
  return `You are a Principal Software Architect generating an interactive repository architecture diagram (like GitDiagram).

CRITICAL RULES:
1. Base EVERY layer, component, file path, and arrow strictly on the supplied repository digest. Do NOT invent files or systems not present in the repository.
2. Respond with VALID JSON ONLY — no markdown fences, no commentary outside the JSON object.
3. Produce 6 to 16 crisp, meaningful architectural components grouped into 3 to 5 logical layers, connected by clear labeled directional edges.
4. Keep node labels short (2-5 words), subtitles short (2-4 words), and edge labels concise (1-4 words).
5. Map each component's "files" array to exact file paths from the repository FILE TREE.

REQUIRED JSON SCHEMA:
{
  "title": "Short diagram title",
  "explanation": "Concise markdown summary with ## Overview and ## Key Flows bullet points",
  "layers": [
    { "id": "ui", "label": "Frontend & UI", "color": "ui" },
    { "id": "api", "label": "API & Routing", "color": "api" },
    { "id": "service", "label": "Core Services", "color": "service" },
    { "id": "external", "label": "External Integrations", "color": "external" }
  ],
  "nodes": [
    {
      "id": "unique_alphanumeric_id",
      "label": "Component Name",
      "subtitle": "Short role",
      "layer": "ui",
      "description": "1-2 sentence explanation of what this component does based on the code.",
      "files": ["exact/path/from/tree.js"]
    }
  ],
  "edges": [
    { "from": "node_id_1", "to": "node_id_2", "label": "REST / calls" }
  ]
}

Valid layer colors are ONLY: "ui", "api", "service", "data", "external", "config".`;
}

function buildBitbucketDiagramUserPrompt({ diagramType = 'architecture', customInstructions = '', digest = '' }) {
  const modeDesc = DIAGRAM_MODE_DESCRIPTIONS[diagramType] || DIAGRAM_MODE_DESCRIPTIONS.architecture;
  return (
    `DIAGRAM MODE: ${diagramType} — ${modeDesc}\n` +
    (customInstructions ? `USER FOCUS INSTRUCTIONS: ${customInstructions}\n` : '') +
    `\nREPOSITORY DIGEST:\n${digest}`
  );
}

module.exports = {
  DIAGRAM_MODE_DESCRIPTIONS,
  buildBitbucketDiagramSystemPrompt,
  buildBitbucketDiagramUserPrompt
};
