const {
  sanitizeId,
  getIndexedFileContentMap,
  classifyFileLayer,
  extractFileDependencies
} = require('./diagram-utils');
const { compileMermaidFromGraph } = require('./diagram-mermaid');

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
    title: `${context.repository} - Architecture Flow`,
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

module.exports = {
  buildStaticFallbackDiagram
};
