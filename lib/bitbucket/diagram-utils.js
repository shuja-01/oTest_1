const LAYER_PALETTE = {
  ui: { fill: '#eef2ff', stroke: '#4f46e5', text: '#1e1b4b', badge: '#4f46e5' },
  api: { fill: '#ecfeff', stroke: '#0891b2', text: '#164e63', badge: '#0891b2' },
  service: { fill: '#f0fdf4', stroke: '#059669', text: '#064e3b', badge: '#059669' },
  data: { fill: '#fffbeb', stroke: '#d97706', text: '#78350f', badge: '#d97706' },
  external: { fill: '#fdf2f8', stroke: '#db2777', text: '#831843', badge: '#db2777' },
  config: { fill: '#f8fafc', stroke: '#64748b', text: '#0f172a', badge: '#475569' }
};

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

function parseJsonFromLlm(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;

  try {
    return JSON.parse(candidate);
  } catch {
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

module.exports = {
  LAYER_PALETTE,
  sanitizeId,
  escapeMermaidLabel,
  getIndexedFileContentMap,
  getIndexedFilePreview,
  classifyFileLayer,
  extractFileDependencies,
  buildRepoArchitectureDigest,
  parseJsonFromLlm
};
