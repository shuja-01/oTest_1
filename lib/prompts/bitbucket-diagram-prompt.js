/**
 * Prompts for Bitbucket Flow Diagram Studio (/api/bitbucket/diagram).
 */

const DIAGRAM_MODE_DESCRIPTIONS = {
  architecture:
    'TOP-DOWN LAYERED SYSTEM ARCHITECTURE: Group components into 3 to 5 horizontal architectural tiers (Frontend/UI, API & Routing, Core Services, Data/Storage, External Integrations). Focus on system boundaries and responsibilities.',
  dataflow:
    'LEFT-TO-RIGHT END-TO-END REQUEST & DATA PIPELINE: Order layers strictly from Entry/Trigger (Stage 1) -> Ingestion/Routing (Stage 2) -> Processing/Transform (Stage 3) -> Output/Storage/External (Stage 4). Order "edges" chronologically from request start to response, labeling every edge with the exact data payload or protocol (e.g., "HTTP JSON", "Normalized DTO", "SQL Query", "API Response").',
  dependencies:
    'MODULE & FILE DEPENDENCY GRAPH: Represent actual key source modules/classes/files as nodes (grouped into Entrypoints/Callers, Core Hub Modules, Utilities/Clients, External/Config). Every edge MUST represent a real code dependency ("imports", "requires", "instantiates", "calls") so hub modules and fan-in/fan-out coupling are clearly visible.',
  sequence:
    'CHRONOLOGICAL UML SEQUENCE DIAGRAM: Produce 4 to 7 runtime participants as "nodes" ordered left-to-right from Caller/Client -> Controller/Router -> Service -> Helper/Repository -> External API/DB. Produce 6 to 16 strictly chronological "edges" representing step-by-step runtime calls AND return responses (include "dashed": true on return/response edges, e.g., {"from":"service","to":"api","label":"Return parsed result","dashed":true}).'
};

function buildBitbucketDiagramSystemPrompt() {
  return `You are a Principal Software Architect generating an interactive repository diagram.

CRITICAL RULES:
1. Base EVERY layer, component, participant, file path, and edge strictly on the supplied repository digest. Do NOT invent files or systems not present in the repository.
2. Tailor the structure STRICTLY to the requested DIAGRAM MODE (architecture vs dataflow vs dependencies vs sequence) — do NOT return the same generic architecture graph for every mode!
3. Respond with VALID JSON ONLY — no markdown fences, no commentary outside the JSON object.
4. Keep node labels short (2-5 words), subtitles short (2-4 words), and edge labels concise (2-5 words).
5. Map each node's "files" array to exact file paths from the repository FILE TREE.

REQUIRED JSON SCHEMA:
{
  "title": "Short mode-specific diagram title",
  "explanation": "Concise markdown summary with ## Overview and ## Key Flows bullet points",
  "layers": [
    { "id": "ui", "label": "Stage or Layer Label", "color": "ui" }
  ],
  "nodes": [
    {
      "id": "unique_alphanumeric_id",
      "label": "Component / Module / Participant Name",
      "subtitle": "Short role or filename",
      "layer": "ui",
      "description": "1-2 sentence explanation based on the code.",
      "files": ["exact/path/from/tree.js"]
    }
  ],
  "edges": [
    { "from": "node_id_1", "to": "node_id_2", "label": "Action / payload / imports", "dashed": false }
  ]
}

Valid layer colors are ONLY: "ui", "api", "service", "data", "external", "config".`;
}

function buildBitbucketDiagramUserPrompt({ diagramType = 'architecture', customInstructions = '', digest = '' }) {
  const modeDesc = DIAGRAM_MODE_DESCRIPTIONS[diagramType] || DIAGRAM_MODE_DESCRIPTIONS.architecture;
  return (
    `DIAGRAM MODE: ${diagramType.toUpperCase()}\n` +
    `MODE INSTRUCTIONS: ${modeDesc}\n` +
    (customInstructions ? `USER FOCUS INSTRUCTIONS: ${customInstructions}\n` : '') +
    `\nREPOSITORY DIGEST:\n${digest}`
  );
}

module.exports = {
  DIAGRAM_MODE_DESCRIPTIONS,
  buildBitbucketDiagramSystemPrompt,
  buildBitbucketDiagramUserPrompt
};
