const {
  buildConfluenceChunks,
  searchConfluenceChunkList
} = require('./confluence/chunk-builder');

let pageStore = new Map();
let lastMode = '';
let lastRootPageId = '';
let lastRootPageTitle = '';
let lastLoadedAt = null;
let cachedChunks = [];

function getAllStoredPages() {
  return Array.from(pageStore.values());
}

function getActiveStoredPages() {
  return getAllStoredPages().filter(p => p.enabled !== false);
}

function rebuildConfluenceChunks() {
  cachedChunks = buildConfluenceChunks(getActiveStoredPages());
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

  const attByPageId = new Map();
  const attByTitle = new Map();
  for (const att of attachments || []) {
    if (att.pageId) {
      const key = String(att.pageId);
      if (!attByPageId.has(key)) attByPageId.set(key, []);
      attByPageId.get(key).push(att);
    } else if (att.pageTitle) {
      if (!attByTitle.has(att.pageTitle)) attByTitle.set(att.pageTitle, []);
      attByTitle.get(att.pageTitle).push(att);
    }
  }

  const comByPageId = new Map();
  const comByTitle = new Map();
  for (const com of comments || []) {
    if (com.pageId) {
      const key = String(com.pageId);
      if (!comByPageId.has(key)) comByPageId.set(key, []);
      comByPageId.get(key).push(com);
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

function searchConfluenceChunks(question, maxResults = 10) {
  return searchConfluenceChunkList(cachedChunks, question, maxResults);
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
