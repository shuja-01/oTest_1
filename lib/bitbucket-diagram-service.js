const diagramCache = new Map();

const LAYER_PALETTE = {
  ui: { fill: '#eef2ff', stroke: '#4f46e5', text: '#1e1b4b', badge: '#4f46e5' },
  api: { fill: '#ecfeff', stroke: '#0891b2', text: '#164e63', badge: '#0891b2' },
  service: { fill: '#f0fdf4', stroke: '#059669', text: '#064e3b', badge: '#059669' },
  data: { fill: '#fffbeb', stroke: '#d97706', text: '#78350f', badge: '#d97706' },
  external: { fill: '#fdf2f8', stroke: '#db2777', text: '#831843', badge: '#db2777' },
  config: { fill: '#f8fafc', stroke: '#64748b', text: '#0f172a', badge: '#475569' }
};

function resetDiagramCache() {
  diagramCache.clear();
}

function sanitizeId(raw, fallback = 'node') {
  const clean = String(raw || '')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^_+/, '')
    .replace(/_+/g, '_')
    .slice(0, 32);
  if (!clean) return fallback;
  return /^[0-9]/.test(clean) ? `n_${clean}` : clean;
}

function escapeMermaidLabel(text) {
  return String(text || '')
    .replace(/"/g, "'")
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/`/g, "'")
    .trim()
    .slice(0, 72);
}

function getIndexedFileContentMap(context) {
  const fileChunks = new Map();
  for (const chunk of context?.chunks || []) {
    if (chunk.sourceType !== 'file' || !chunk.path) continue;
    const raw = String(chunk.content || '').replace(/^File:\s*[^\n]+\n\n/, '');
    if (!fileChunks.has(chunk.path)) {
      fileChunks.set(chunk.path, []);
    }
    fileChunks.get(chunk.path).push(raw);
  }

  const contentMap = new Map();
  for (const [filePath, parts] of fileChunks.entries()) {
    contentMap.set(filePath, parts.join('\n'));
  }
  return contentMap;
}

function getIndexedFilePreview(context, targetPath) {
  if (!context?.loaded) return null;
  const cleanTarget = String(targetPath || '').trim().replace(/^\/+/, '');
  if (!cleanTarget) return null;

  const contentMap = getIndexedFileContentMap(context);
  let matchedPath = cleanTarget;
  if (!contentMap.has(matchedPath)) {
    const lower = cleanTarget.toLowerCase();
    matchedPath = Array.from(contentMap.keys()).find(
      p => p.toLowerCase() === lower || p.toLowerCase().endsWith('/' + lower)
    ) || '';
  }

  if (!matchedPath || !contentMap.has(matchedPath)) {
    return null;
  }

  const content = contentMap.get(matchedPath) || '';
  return {
    path: matchedPath,
    size: content.length,
    preview: content.length > 14000 ? content.slice(0, 14000) + '\n\n... [preview truncated]' : content
  };
}

function classifyFileLayer(filePath) {
  const lower = String(filePath || '').toLowerCase();
  const base = lower.split('/').pop() || '';

  if (
    base.endsWith('.html') ||
    base.endsWith('.tsx') ||
    base.endsWith('.jsx') ||
    base.endsWith('.vue') ||
    base.endsWith('.css') ||
    base.endsWith('.scss') ||
    lower.includes('/ui/') ||
    lower.includes('/frontend/') ||
    lower.includes('/pages/') ||
    lower.includes('/components/') ||
    lower.includes('/views/')
  ) {
    return 'ui';
  }

  if (
    base.includes('server') ||
    base.includes('router') ||
    base.includes('route') ||
    base.includes('controller') ||
    base.includes('endpoint') ||
    base.includes('api') ||
    base.includes('gateway') ||
    base === 'app.js' ||
    base === 'app.ts' ||
    base === 'main.py' ||
    base === 'main.java'
  ) {
    return 'api';
  }

  if (
    base.includes('client') ||
    base.includes('connector') ||
    base.includes('adapter') ||
    base.includes('integration') ||
    lower.includes('external')
  ) {
    return 'external';
  }

  if (
    base.includes('model') ||
    base.includes('schema') ||
    base.includes('repo') ||
    base.includes('dao') ||
    base.includes('db') ||
    base.includes('store') ||
    base.includes('migration') ||
    base.endsWith('.sql')
  ) {
    return 'data';
  }

  if (
    base === 'package.json' ||
    base === 'pom.xml' ||
    base === 'build.gradle' ||
    base === 'dockerfile' ||
    base.endsWith('.md') ||
    base.endsWith('.yml') ||
    base.endsWith('.yaml') ||
    base.endsWith('.json') ||
    base.endsWith('.env.example') ||
    base.includes('config')
  ) {
    return 'config';
  }

  return 'service';
}

function extractFileDependencies(content) {
  const deps = new Set();
  const text = String(content || '');

  const requireRegex = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = requireRegex.exec(text)) !== null) {
    deps.add(m[1]);
  }

  const importRegex = /from\s+['"]([^'"]+)['"]/g;
  while ((m = importRegex.exec(text)) !== null) {
    deps.add(m[1]);
  }

  const fetchRouteRegex = /fetch\(\s*[`'"](\/api\/[^`'"?$\s]+)/g;
  while ((m = fetchRouteRegex.exec(text)) !== null) {
    deps.add(m[1]);
  }

  return Array.from(deps).slice(0, 12);
}

function buildRepoArchitectureDigest(context) {
  const contentMap = getIndexedFileContentMap(context);
  const fileSummaries = [];

  for (const fileMeta of (context.files || []).slice(0, 45)) {
    const content = contentMap.get(fileMeta.path) || '';
    const deps = extractFileDependencies(content);
    const snippet = content
      .split('\n')
      .slice(0, 32)
      .join('\n')
      .slice(0, 520);

    fileSummaries.push(
      `FILE: ${fileMeta.path} (${fileMeta.size} chars)\n` +
      (deps.length ? `REFERENCES: ${deps.join(', ')}\n` : '') +
      (snippet ? `EXCERPT:\n${snippet}\n` : '')
    );
  }

  const digest = [
    `REPOSITORY: ${context.repository} (branch: ${context.branch || 'default'})`,
    context.details?.description ? `DESCRIPTION: ${context.details.description}` : '',
    `TOTAL INDEXED FILES: ${context.files?.length || 0}`,
    `BRANCHES: ${(context.branches || []).slice(0, 8).map(b => b.name).join(', ')}`,
    `FILE TREE:\n${(context.files || []).map(f => `- ${f.path}`).join('\n')}`,
    `KEY FILE EXCERPTS:\n${fileSummaries.join('\n---\n')}`
  ].filter(Boolean).join('\n\n');

  return digest.length > 22000 ? digest.slice(0, 22000) + '\n\n[DIGEST TRUNCATED]' : digest;
}

function compileMermaidFromGraph({ layers = [], nodes = [], edges = [], diagramType = 'architecture' }) {
  if (diagramType === 'sequence') {
    const lines = ['sequenceDiagram'];
    const validIds = new Set();
    nodes.slice(0, 12).forEach(n => {
      const id = sanitizeId(n.id, 'P');
      validIds.add(id);
      lines.push(`  participant ${id} as ${escapeMermaidLabel(n.label)}`);
    });
    edges.forEach(e => {
      const from = sanitizeId(e.from);
      const to = sanitizeId(e.to);
      if (validIds.has(from) && validIds.has(to) && from !== to) {
        const lbl = escapeMermaidLabel(e.label || 'calls');
        lines.push(`  ${from}->>${to}: ${lbl}`);
      }
    });
    if (lines.length <= 2 && nodes.length >= 2) {
      for (let i = 0; i < Math.min(nodes.length - 1, 6); i++) {
        lines.push(`  ${sanitizeId(nodes[i].id)}->>${sanitizeId(nodes[i + 1].id)}: interacts`);
      }
    }
    return lines.join('\n');
  }

  const direction = diagramType === 'dependencies' ? 'LR' : 'TD';
  const lines = [`flowchart ${direction}`];

  const layerMap = new Map();
  layers.forEach(l => {
    layerMap.set(l.id, {
      id: sanitizeId(l.id, 'layer'),
      rawId: l.id,
      label: escapeMermaidLabel(l.label || l.id),
      color: l.color || 'service',
      nodes: []
    });
  });

  const validNodeIds = new Set();
  const orphanNodes = [];

  nodes.forEach((n, idx) => {
    const id = sanitizeId(n.id, `node_${idx + 1}`);
    validNodeIds.add(id);
    const normalized = {
      ...n,
      safeId: id,
      safeLabel: escapeMermaidLabel(n.label || id),
      safeSub: escapeMermaidLabel(n.subtitle || '')
    };
    if (n.layer && layerMap.has(n.layer)) {
      layerMap.get(n.layer).nodes.push(normalized);
    } else {
      orphanNodes.push(normalized);
    }
  });

  for (const layer of layerMap.values()) {
    if (layer.nodes.length === 0) continue;
    lines.push(`  subgraph ${layer.id}["${layer.label}"]`);
    layer.nodes.forEach(n => {
      const fullLabel = n.safeSub ? `${n.safeLabel} - ${n.safeSub}` : n.safeLabel;
      lines.push(`    ${n.safeId}["${fullLabel}"]`);
    });
    lines.push('  end');
  }

  orphanNodes.forEach(n => {
    const fullLabel = n.safeSub ? `${n.safeLabel} - ${n.safeSub}` : n.safeLabel;
    lines.push(`  ${n.safeId}["${fullLabel}"]`);
  });

  const addedEdges = new Set();
  edges.forEach(e => {
    const from = sanitizeId(e.from);
    const to = sanitizeId(e.to);
    if (!validNodeIds.has(from) || !validNodeIds.has(to) || from === to) return;
    const edgeKey = `${from}->${to}:${e.label || ''}`;
    if (addedEdges.has(edgeKey)) return;
    addedEdges.add(edgeKey);
    const lbl = escapeMermaidLabel(e.label || '');
    if (lbl) {
      lines.push(`  ${from} -->|"${lbl}"| ${to}`);
    } else {
      lines.push(`  ${from} --> ${to}`);
    }
  });

  // Add clean GitDiagram-inspired color classes
  lines.push('  classDef ui fill:#eef2ff,stroke:#4f46e5,stroke-width:2px,color:#1e1b4b');
  lines.push('  classDef api fill:#ecfeff,stroke:#0891b2,stroke-width:2px,color:#164e63');
  lines.push('  classDef service fill:#f0fdf4,stroke:#059669,stroke-width:2px,color:#064e3b');
  lines.push('  classDef data fill:#fffbeb,stroke:#d97706,stroke-width:2px,color:#78350f');
  lines.push('  classDef external fill:#fdf2f8,stroke:#db2777,stroke-width:2px,color:#831843');
  lines.push('  classDef config fill:#f8fafc,stroke:#64748b,stroke-width:1.5px,color:#0f172a');

  nodes.forEach((n, idx) => {
    const id = sanitizeId(n.id, `node_${idx + 1}`);
    const cls = LAYER_PALETTE[n.layer] ? n.layer : 'service';
    lines.push(`  class ${id} ${cls}`);
  });

  return lines.join('\n');
}

function buildStaticFallbackDiagram(context, diagramType = 'architecture') {
  const contentMap = getIndexedFileContentMap(context);
  const layerMeta = {
    ui: { id: 'ui', label: 'Frontend & User Interface', color: 'ui' },
    api: { id: 'api', label: 'Server & API Layer', color: 'api' },
    service: { id: 'service', label: 'Core Services & Modules', color: 'service' },
    data: { id: 'data', label: 'Data & Storage Layer', color: 'data' },
    external: { id: 'external', label: 'External Clients & Integrations', color: 'external' },
    config: { id: 'config', label: 'Configuration & Documentation', color: 'config' }
  };

  const buckets = { ui: [], api: [], service: [], data: [], external: [], config: [] };
  (context.files || []).forEach(f => {
    const layer = classifyFileLayer(f.path);
    buckets[layer].push(f.path);
  });

  const nodes = [];
  const fileToNodeId = new Map();

  for (const [layerId, paths] of Object.entries(buckets)) {
    if (paths.length === 0) continue;
    // Group up to 4 prominent nodes per layer so the diagram stays readable
    const primary = paths.slice(0, 4);
    const overflow = paths.slice(4);

    primary.forEach((filePath, idx) => {
      const base = filePath.split('/').pop() || filePath;
      const nodeId = sanitizeId(`${layerId}_${base.replace(/\.[^.]+$/, '')}_${idx + 1}`);
      nodes.push({
        id: nodeId,
        label: base,
        subtitle: filePath.includes('/') ? filePath.split('/').slice(0, -1).join('/') : layerMeta[layerId].label,
        layer: layerId,
        description: `Indexed repository file (${filePath}) in the ${layerMeta[layerId].label} layer.`,
        files: [filePath]
      });
      fileToNodeId.set(filePath, nodeId);
    });

    if (overflow.length > 0) {
      const groupId = sanitizeId(`${layerId}_more`);
      nodes.push({
        id: groupId,
        label: `${layerMeta[layerId].label} (+${overflow.length} files)`,
        subtitle: 'Grouped modules',
        layer: layerId,
        description: `Contains ${overflow.length} additional files in ${layerMeta[layerId].label}.`,
        files: overflow
      });
      overflow.forEach(p => fileToNodeId.set(p, groupId));
    }
  }

  const edges = [];
  const edgeKeys = new Set();
  const addEdge = (from, to, label) => {
    if (!from || !to || from === to) return;
    const key = `${from}->${to}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from, to, label });
  };

  // Detect real import/require edges from indexed file contents
  for (const [filePath, content] of contentMap.entries()) {
    const fromId = fileToNodeId.get(filePath);
    if (!fromId) continue;
    const deps = extractFileDependencies(content);
    for (const dep of deps) {
      const cleanDep = dep.replace(/^\.\//, '').replace(/^\.\.\//, '').toLowerCase();
      for (const [candidatePath, toId] of fileToNodeId.entries()) {
        if (fromId === toId) continue;
        const candLower = candidatePath.toLowerCase();
        if (
          candLower.includes(cleanDep) ||
          (dep.startsWith('/api/') && classifyFileLayer(candidatePath) === 'api')
        ) {
          addEdge(fromId, toId, dep.startsWith('/api/') ? 'HTTP API' : 'imports');
          break;
        }
      }
    }
  }

  // Ensure sensible layer-to-layer flow if static import analysis found few edges
  const firstIn = layer => nodes.find(n => n.layer === layer)?.id;
  if (edges.length < 2) {
    if (firstIn('ui') && firstIn('api')) addEdge(firstIn('ui'), firstIn('api'), 'requests');
    if (firstIn('api') && firstIn('service')) addEdge(firstIn('api'), firstIn('service'), 'delegates');
    if (firstIn('service') && firstIn('external')) addEdge(firstIn('service'), firstIn('external'), 'integrates');
    if (firstIn('service') && firstIn('data')) addEdge(firstIn('service'), firstIn('data'), 'reads/writes');
    if (firstIn('api') && firstIn('external') && !firstIn('service')) addEdge(firstIn('api'), firstIn('external'), 'calls');
  }

  const activeLayers = Object.values(layerMeta).filter(l => nodes.some(n => n.layer === l.id));
  const mermaidCode = compileMermaidFromGraph({
    layers: activeLayers,
    nodes,
    edges,
    diagramType
  });

  return {
    title: `${context.repository} — Architecture Flow`,
    explanation:
      `## Overview\nAutomatically generated architectural flow for **${context.repository}** (branch \`${context.branch || 'default'}\`) from **${context.files?.length || 0}** indexed files.\n\n` +
      `## Detected Layers\n` +
      activeLayers.map(l => `- **${l.label}**: ${buckets[l.id].length} file(s)`).join('\n'),
    layers: activeLayers,
    nodes,
    edges,
    mermaidCode,
    source: 'static-analysis'
  };
}

function parseJsonFromLlm(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // Strip ```json ... ``` fences if present
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;

  try {
    return JSON.parse(candidate);
  } catch {
    // Try extracting outermost { ... }
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeAiGraph(parsed, context, diagramType) {
  if (!parsed || !Array.isArray(parsed.nodes) || parsed.nodes.length === 0) {
    return null;
  }

  const allowedColors = new Set(Object.keys(LAYER_PALETTE));
  const indexedPaths = (context.files || []).map(f => f.path);

  const layers = (Array.isArray(parsed.layers) ? parsed.layers : [])
    .map((l, idx) => {
      const id = sanitizeId(l.id || l.label || `layer_${idx + 1}`);
      const color = allowedColors.has(String(l.color || l.id || '').toLowerCase())
        ? String(l.color || l.id).toLowerCase()
        : (idx === 0 ? 'ui' : idx === 1 ? 'api' : idx === 2 ? 'service' : idx === 3 ? 'data' : 'external');
      return {
        id,
        label: escapeMermaidLabel(l.label || l.id || `Layer ${idx + 1}`),
        color
      };
    })
    .slice(0, 6);

  const layerIds = new Set(layers.map(l => l.id));

  const nodes = parsed.nodes
    .map((n, idx) => {
      const id = sanitizeId(n.id || n.label || `comp_${idx + 1}`);
      const rawLayer = sanitizeId(n.layer || '');
      const layer = layerIds.has(rawLayer)
        ? rawLayer
        : (layers[0]?.id || 'service');
      const rawFiles = Array.isArray(n.files) ? n.files : [];
      const files = rawFiles
        .map(f => String(f || '').trim())
        .filter(Boolean)
        .map(f => {
          const exact = indexedPaths.find(p => p.toLowerCase() === f.toLowerCase() || p.toLowerCase().endsWith('/' + f.toLowerCase()));
          return exact || f;
        });

      return {
        id,
        label: escapeMermaidLabel(n.label || id),
        subtitle: escapeMermaidLabel(n.subtitle || ''),
        layer,
        description: String(n.description || '').trim() || `Component in ${context.repository}.`,
        files
      };
    })
    .slice(0, 22);

  // Deduplicate node IDs
  const seenNodeIds = new Set();
  const uniqueNodes = [];
  for (const n of nodes) {
    let finalId = n.id;
    let suffix = 2;
    while (seenNodeIds.has(finalId)) {
      finalId = `${n.id}_${suffix++}`;
    }
    seenNodeIds.add(finalId);
    uniqueNodes.push({ ...n, id: finalId });
  }

  const edges = (Array.isArray(parsed.edges) ? parsed.edges : [])
    .map(e => ({
      from: sanitizeId(e.from),
      to: sanitizeId(e.to),
      label: escapeMermaidLabel(e.label || '')
    }))
    .filter(e => seenNodeIds.has(e.from) && seenNodeIds.has(e.to) && e.from !== e.to)
    .slice(0, 40);

  // Assign each layer its color palette key on nodes for styling
  const layerColorById = new Map(layers.map(l => [l.id, l.color]));
  const styledNodes = uniqueNodes.map(n => ({
    ...n,
    colorKey: layerColorById.get(n.layer) || 'service'
  }));

  const mermaidCode = compileMermaidFromGraph({
    layers,
    nodes: styledNodes.map(n => ({ ...n, layer: n.layer })),
    edges,
    diagramType
  });

  // Override class lines to match each node's layer colorKey cleanly
  const finalMermaid = mermaidCode
    .split('\n')
    .map(line => {
      const m = line.match(/^  class (\S+) (\S+)$/);
      if (!m) return line;
      const nodeObj = styledNodes.find(n => n.id === m[1]);
      return `  class ${m[1]} ${nodeObj?.colorKey || 'service'}`;
    })
    .join('\n');

  return {
    title: String(parsed.title || `${context.repository} — Architecture Flow`).trim(),
    explanation: String(parsed.explanation || '').trim() || `Interactive architecture diagram for **${context.repository}**.`,
    layers,
    nodes: styledNodes,
    edges,
    mermaidCode: finalMermaid,
    source: 'ai-generated'
  };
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
  const modeDescriptions = {
    architecture: 'High-level system architecture flowchart grouping Frontend/UI, Server/API, Core Services, Data/Storage, and External Integrations (like GitDiagram).',
    dataflow: 'End-to-end request and data flow diagram showing how user requests travel through endpoints, services, external APIs, and responses.',
    dependencies: 'Module and component dependency map showing how key files and internal services import and depend on each other.',
    sequence: 'Step-by-step runtime interaction sequence across the main actors, UI, backend router, internal services, and external APIs.'
  };

  let result = null;

  if (typeof callInternalLlm === 'function' && process.env.INTERNAL_LLM_ENABLED === 'true') {
    try {
      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `You are a Principal Software Architect generating an interactive repository architecture diagram (like GitDiagram).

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

Valid layer colors are ONLY: "ui", "api", "service", "data", "external", "config".`
          },
          {
            role: 'user',
            content:
              `DIAGRAM MODE: ${safeType} — ${modeDescriptions[safeType]}\n` +
              (cleanInstructions ? `USER FOCUS INSTRUCTIONS: ${cleanInstructions}\n` : '') +
              `\nREPOSITORY DIGEST:\n${digest}`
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
