const {
  LAYER_PALETTE,
  sanitizeId,
  escapeMermaidLabel
} = require('./diagram-utils');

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

module.exports = {
  compileMermaidFromGraph,
  normalizeAiGraph
};
