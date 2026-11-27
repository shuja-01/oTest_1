let pageStore = new Map(); // pageId -> { ...page, enabled, attachments: [], comments: [] }
let lastMode = '';
let lastRootPageId = '';
let lastRootPageTitle = '';
let lastLoadedAt = null;
let cachedChunks = [];

function splitTextIntoChunks(text, chunkSize = 1800, overlap = 200) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const parts = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(start + chunkSize, clean.length);
    parts.push(clean.slice(start, end));
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }
  return parts;
}

function getAllStoredPages() {
  return Array.from(pageStore.values());
}

function getActiveStoredPages() {
  return getAllStoredPages().filter(p => p.enabled !== false);
}

function rebuildConfluenceChunks() {
  const activePages = getActiveStoredPages();
  const chunks = [];

  if (activePages.length === 0) {
    cachedChunks = [];
    return cachedChunks;
  }

  const allAttachments = [];
  const allComments = [];
  const spaceSet = new Set();

  for (const page of activePages) {
    if (page.spaceKey) spaceSet.add(page.spaceKey);
    (page.attachments || []).forEach(a => allAttachments.push(a));
    (page.comments || []).forEach(c => allComments.push(c));
  }

  const overviewLines = [
    'Confluence Knowledge Overview',
    spaceSet.size ? `Spaces: ${[...spaceSet].join(', ')}` : '',
    `Total Active Pages: ${activePages.length}`,
    `Total Attachments: ${allAttachments.length}`,
    `Total Comments: ${allComments.length}`,
    `Loaded Pages:\n${activePages
      .map(
        p =>
          `- [${p.id}] ${p.title} (${p.spaceKey || 'SPACE'} • v${p.version}${p.labels?.length ? ` | labels: ${p.labels.join(', ')}` : ''})`
      )
      .join('\n')}`
  ].filter(Boolean);

  chunks.push({
    sourceType: 'overview',
    title: 'Confluence Knowledge Overview',
    pageId: activePages[0]?.id || '',
    content: overviewLines.join('\n')
  });

  for (const page of activePages) {
    const breadcrumb = (page.ancestors || []).map(a => a.title).filter(Boolean).join(' > ');
    const header = [
      `Page: ${page.title} (ID: ${page.id})`,
      `Space: ${page.spaceName || page.spaceKey} (${page.spaceKey})`,
      breadcrumb ? `Hierarchy: ${breadcrumb} > ${page.title}` : '',
      `Version: v${page.version}${page.lastUpdatedBy ? ` by ${page.lastUpdatedBy}` : ''}${page.lastModified ? ` on ${page.lastModified}` : ''}`,
      page.labels?.length ? `Labels: ${page.labels.join(', ')}` : ''
    ].filter(Boolean).join('\n');

    const parts = splitTextIntoChunks(page.plainText || '', 1800, 200);
    if (parts.length === 0) {
      chunks.push({
        sourceType: 'page',
        title: page.title,
        pageId: page.id,
        content: `${header}\n\n(No text content on page)`
      });
    } else {
      parts.forEach((part, idx) => {
        const label = parts.length > 1 ? ` (part ${idx + 1}/${parts.length})` : '';
        chunks.push({
          sourceType: 'page',
          title: `${page.title}${label}`,
          pageId: page.id,
          content: `${header}\n\n${part}`
        });
      });
    }
  }

  if (allComments.length > 0) {
    const commentText = allComments
      .map(c => `- [${c.pageTitle || 'Page'}] ${c.author} (${(c.createdAt || '').slice(0, 10)}): ${c.bodyText.slice(0, 400)}`)
      .join('\n');
    splitTextIntoChunks(commentText, 1800, 150).forEach((part, idx) => {
      chunks.push({
        sourceType: 'comments',
        title: `Page Comments${idx > 0 ? ` (${idx + 1})` : ''}`,
        pageId: '',
        content: `Confluence Page Comments:\n${part}`
      });
    });
  }

  if (allAttachments.length > 0) {
    chunks.push({
      sourceType: 'attachments',
      title: `Page Attachments (${allAttachments.length})`,
      pageId: '',
      content:
        'Confluence Attachments:\n' +
        allAttachments
          .map(a => `- [${a.pageTitle || 'Page'}] ${a.title} (${a.mediaType || 'file'}, ${a.fileSize || 0} bytes)`)
          .join('\n')
    });
  }

  cachedChunks = chunks;
  return cachedChunks;
}

function addConfluenceContext({
  mode = 'page',
  spaceKey = '',
  spaceName = '',
  rootPageId = '',
  rootPageTitle = '',
  pages = [],
  attachments = [],
  comments = [],
  append = true
}) {
  if (!append) {
    pageStore.clear();
  }

  // Group incoming attachments & comments by pageId (or fallback pageTitle)
  const attByPageId = new Map();
  const attByTitle = new Map();
  for (const att of attachments || []) {
    if (att.pageId) {
      if (!attByPageId.has(String(att.pageId))) attByPageId.set(String(att.pageId), []);
      attByPageId.get(String(att.pageId)).push(att);
    } else if (att.pageTitle) {
      if (!attByTitle.has(att.pageTitle)) attByTitle.set(att.pageTitle, []);
      attByTitle.get(att.pageTitle).push(att);
    }
  }

  const comByPageId = new Map();
  const comByTitle = new Map();
  for (const com of comments || []) {
    if (com.pageId) {
      if (!comByPageId.has(String(com.pageId))) comByPageId.set(String(com.pageId), []);
      comByPageId.get(String(com.pageId)).push(com);
    } else if (com.pageTitle) {
      if (!comByTitle.has(com.pageTitle)) comByTitle.set(com.pageTitle, []);
      comByTitle.get(com.pageTitle).push(com);
    }
  }

  let addedCount = 0;
  let updatedCount = 0;

  for (const p of pages || []) {
    const pid = String(p.id);
    const existing = pageStore.get(pid);
    const pageAtts = attByPageId.get(pid) || attByTitle.get(p.title) || existing?.attachments || [];
    const pageComs = comByPageId.get(pid) || comByTitle.get(p.title) || existing?.comments || [];

    pageStore.set(pid, {
      id: pid,
      title: p.title || 'Untitled',
      spaceKey: p.spaceKey || spaceKey || '',
      spaceName: p.spaceName || spaceName || p.spaceKey || spaceKey || '',
      version: p.version || 1,
      lastModified: p.lastModified || null,
      lastUpdatedBy: p.lastUpdatedBy || '',
      labels: p.labels || [],
      ancestors: p.ancestors || [],
      webUrl: p.webUrl || '',
      plainText: String(p.plainText || ''),
      charCount: String(p.plainText || '').length,
      attachments: pageAtts,
      comments: pageComs,
      enabled: existing ? existing.enabled !== false : true,
      loadedAt: new Date().toISOString()
    });

    if (existing) updatedCount += 1;
    else addedCount += 1;
  }

  lastMode = mode || lastMode || 'page';
  if (rootPageId) lastRootPageId = String(rootPageId);
  if (rootPageTitle) lastRootPageTitle = rootPageTitle;
  lastLoadedAt = new Date().toISOString();

  rebuildConfluenceChunks();

  return {
    addedCount,
    updatedCount,
    context: getConfluenceContext()
  };
}

function setConfluenceContext(opts) {
  return addConfluenceContext({ ...opts, append: false }).context;
}

function removeConfluencePage(pageId) {
  const pid = String(pageId || '').trim();
  const removed = pageStore.delete(pid);
  rebuildConfluenceChunks();
  return { removed, status: getConfluenceStatus() };
}

function toggleConfluencePage(pageId, enabled) {
  const pid = String(pageId || '').trim();
  const entry = pageStore.get(pid);
  if (!entry) return { found: false, status: getConfluenceStatus() };
  entry.enabled = Boolean(enabled);
  rebuildConfluenceChunks();
  return { found: true, status: getConfluenceStatus() };
}

function resetConfluenceContext() {
  pageStore.clear();
  cachedChunks = [];
  lastMode = '';
  lastRootPageId = '';
  lastRootPageTitle = '';
  lastLoadedAt = null;
}

function getConfluenceContext() {
  const allPages = getAllStoredPages();
  const activePages = getActiveStoredPages();
  const allAttachments = activePages.flatMap(p => p.attachments || []);
  const allComments = activePages.flatMap(p => p.comments || []);
  const spaces = [...new Set(allPages.map(p => p.spaceKey).filter(Boolean))];
  const totalCharacters = activePages.reduce((sum, p) => sum + (p.charCount || 0), 0);

  return {
    loaded: allPages.length > 0,
    hasActivePages: activePages.length > 0,
    mode: lastMode,
    spaces,
    spaceKey: spaces.length === 1 ? spaces[0] : (spaces.length > 1 ? `${spaces.length} spaces` : ''),
    spaceName: spaces.length === 1 ? (allPages[0]?.spaceName || spaces[0]) : spaces.join(', '),
    rootPageId: lastRootPageId,
    rootPageTitle: allPages.length === 1 ? allPages[0].title : (allPages.length > 1 ? `${activePages.length} of ${allPages.length} pages active` : ''),
    loadedAt: lastLoadedAt,
    pages: allPages.map(p => ({
      id: p.id,
      title: p.title,
      spaceKey: p.spaceKey,
      spaceName: p.spaceName,
      version: p.version,
      lastModified: p.lastModified,
      lastUpdatedBy: p.lastUpdatedBy,
      labels: p.labels,
      ancestors: p.ancestors,
      webUrl: p.webUrl,
      charCount: p.charCount,
      enabled: p.enabled !== false,
      attachmentCount: (p.attachments || []).length,
      commentCount: (p.comments || []).length
    })),
    attachments: allAttachments,
    comments: allComments,
    chunks: cachedChunks,
    metadata: {
      totalPages: allPages.length,
      activePages: activePages.length,
      totalChunks: cachedChunks.length,
      totalAttachments: allAttachments.length,
      totalComments: allComments.length,
      totalCharacters
    }
  };
}

function getConfluenceStatus(session = null) {
  const ctx = getConfluenceContext();
  return {
    connected: Boolean(session),
    username: session?.username || null,
    loaded: ctx.loaded,
    hasActivePages: ctx.hasActivePages,
    mode: ctx.mode,
    spaces: ctx.spaces,
    spaceKey: ctx.spaceKey,
    spaceName: ctx.spaceName,
    rootPageId: ctx.rootPageId,
    rootPageTitle: ctx.rootPageTitle,
    loadedAt: ctx.loadedAt,
    totalPages: ctx.metadata.totalPages,
    activePages: ctx.metadata.activePages,
    totalChunks: ctx.metadata.totalChunks,
    totalAttachments: ctx.metadata.totalAttachments,
    totalComments: ctx.metadata.totalComments,
    totalCharacters: ctx.metadata.totalCharacters,
    pages: ctx.pages.slice(0, 100),
    attachments: ctx.attachments.slice(0, 50),
    comments: ctx.comments.slice(0, 30)
  };
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'page', 'pages', 'confluence'
]);

function searchConfluenceChunks(question, maxResults = 10) {
  if (!cachedChunks.length) {
    return [];
  }

  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^\w\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const overviewPatterns = [
    'summary', 'summarize', 'summarise', 'overview', 'what is this page',
    'what are these pages', 'what is this about', 'describe', 'key points',
    'highlights', 'decisions', 'compare', 'comparison', 'difference', 'all pages'
  ];
  const isOverview = overviewPatterns.some(p => normalized.includes(p));

  const tokens = normalized
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  // For overview / compare across multiple pages, return overview + balanced first chunk from each active page
  if (isOverview) {
    const result = [];
    const seenPages = new Set();
    const overviewChunk = cachedChunks.find(c => c.sourceType === 'overview');
    if (overviewChunk) result.push(overviewChunk);

    for (const ch of cachedChunks) {
      if (result.length >= maxResults) break;
      if (ch.sourceType === 'page' && ch.pageId && !seenPages.has(ch.pageId)) {
        seenPages.add(ch.pageId);
        result.push(ch);
      }
    }
    for (const ch of cachedChunks) {
      if (result.length >= maxResults) break;
      if (!result.includes(ch)) result.push(ch);
    }
    return result;
  }

  const scored = cachedChunks.map((chunk, idx) => {
    const titleLower = String(chunk.title || '').toLowerCase();
    const contentLower = String(chunk.content || '').toLowerCase();
    let score = 0;

    if (normalized.includes('comment') && chunk.sourceType === 'comments') {
      score += 12;
    }
    if ((normalized.includes('attachment') || normalized.includes('file')) && chunk.sourceType === 'attachments') {
      score += 12;
    }

    for (const token of tokens) {
      if (titleLower.includes(token)) score += 6;
      if (contentLower.includes(token)) score += 2;
    }

    return { chunk, score, idx };
  });

  const matched = scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  if (matched.length > 0) {
    // Ensure multi-page diversity first
    const selected = [];
    const seenPages = new Set();
    for (const item of matched) {
      if (selected.length >= maxResults) break;
      if (item.chunk.pageId && !seenPages.has(item.chunk.pageId)) {
        seenPages.add(item.chunk.pageId);
        selected.push(item.chunk);
      }
    }
    for (const item of matched) {
      if (selected.length >= maxResults) break;
      if (!selected.includes(item.chunk)) {
        selected.push(item.chunk);
      }
    }
    return selected;
  }

  return cachedChunks.slice(0, Math.min(6, maxResults));
}

module.exports = {
  addConfluenceContext,
  setConfluenceContext,
  removeConfluencePage,
  toggleConfluencePage,
  getConfluenceContext,
  getConfluenceStatus,
  resetConfluenceContext,
  searchConfluenceChunks
};
