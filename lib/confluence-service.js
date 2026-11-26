let confluenceContext = createEmptyContext();

function createEmptyContext() {
  return {
    loaded: false,
    mode: '',
    spaceKey: '',
    spaceName: '',
    rootPageId: '',
    rootPageTitle: '',
    loadedAt: null,
    pages: [],
    attachments: [],
    comments: [],
    chunks: [],
    metadata: {
      totalPages: 0,
      totalChunks: 0,
      totalAttachments: 0,
      totalComments: 0,
      totalCharacters: 0
    }
  };
}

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

function buildConfluenceChunks({
  spaceKey,
  spaceName,
  rootPageTitle,
  pages = [],
  attachments = [],
  comments = []
}) {
  const chunks = [];

  const overviewLines = [
    `Confluence Knowledge Overview`,
    spaceKey ? `Space: ${spaceName || spaceKey} (${spaceKey})` : '',
    rootPageTitle ? `Root Page: ${rootPageTitle}` : '',
    `Total Loaded Pages: ${pages.length}`,
    `Total Attachments: ${attachments.length}`,
    `Total Comments: ${comments.length}`,
    `Loaded Pages:\n${pages.map(p => `- [${p.id}] ${p.title} (v${p.version}${p.labels?.length ? ` | labels: ${p.labels.join(', ')}` : ''})`).join('\n')}`
  ].filter(Boolean);

  chunks.push({
    sourceType: 'overview',
    title: 'Confluence Knowledge Overview',
    pageId: pages[0]?.id || '',
    content: overviewLines.join('\n')
  });

  for (const page of pages) {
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

  if (comments.length > 0) {
    const commentText = comments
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

  if (attachments.length > 0) {
    chunks.push({
      sourceType: 'attachments',
      title: `Page Attachments (${attachments.length})`,
      pageId: '',
      content:
        `Confluence Attachments:\n` +
        attachments
          .map(a => `- [${a.pageTitle || 'Page'}] ${a.title} (${a.mediaType || 'file'}, ${a.fileSize || 0} bytes)`)
          .join('\n')
    });
  }

  return chunks;
}

function setConfluenceContext({
  mode = 'page',
  spaceKey = '',
  spaceName = '',
  rootPageId = '',
  rootPageTitle = '',
  pages = [],
  attachments = [],
  comments = []
}) {
  const chunks = buildConfluenceChunks({
    spaceKey,
    spaceName,
    rootPageTitle,
    pages,
    attachments,
    comments
  });

  const totalCharacters = pages.reduce((sum, p) => sum + String(p.plainText || '').length, 0);

  confluenceContext = {
    loaded: true,
    mode,
    spaceKey,
    spaceName: spaceName || spaceKey,
    rootPageId,
    rootPageTitle,
    loadedAt: new Date().toISOString(),
    pages: pages.map(p => ({
      id: p.id,
      title: p.title,
      spaceKey: p.spaceKey,
      spaceName: p.spaceName,
      version: p.version,
      lastModified: p.lastModified,
      lastUpdatedBy: p.lastUpdatedBy,
      labels: p.labels || [],
      ancestors: p.ancestors || [],
      webUrl: p.webUrl || '',
      charCount: String(p.plainText || '').length
    })),
    attachments,
    comments,
    chunks,
    metadata: {
      totalPages: pages.length,
      totalChunks: chunks.length,
      totalAttachments: attachments.length,
      totalComments: comments.length,
      totalCharacters
    }
  };

  return confluenceContext;
}

function getConfluenceContext() {
  return confluenceContext;
}

function getConfluenceStatus(session = null) {
  return {
    connected: Boolean(session),
    username: session?.username || null,
    loaded: confluenceContext.loaded,
    mode: confluenceContext.mode,
    spaceKey: confluenceContext.spaceKey,
    spaceName: confluenceContext.spaceName,
    rootPageId: confluenceContext.rootPageId,
    rootPageTitle: confluenceContext.rootPageTitle,
    loadedAt: confluenceContext.loadedAt,
    totalPages: confluenceContext.metadata.totalPages,
    totalChunks: confluenceContext.metadata.totalChunks,
    totalAttachments: confluenceContext.metadata.totalAttachments,
    totalComments: confluenceContext.metadata.totalComments,
    totalCharacters: confluenceContext.metadata.totalCharacters,
    pages: confluenceContext.pages.slice(0, 50),
    attachments: confluenceContext.attachments.slice(0, 30),
    comments: confluenceContext.comments.slice(0, 20)
  };
}

function resetConfluenceContext() {
  confluenceContext = createEmptyContext();
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'page', 'confluence'
]);

function searchConfluenceChunks(question, maxResults = 8) {
  if (!confluenceContext.loaded || !confluenceContext.chunks.length) {
    return [];
  }

  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^\w\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const overviewPatterns = [
    'summary', 'summarize', 'summarise', 'overview', 'what is this page',
    'what is this about', 'describe', 'key points', 'highlights', 'decisions'
  ];
  const isOverview = overviewPatterns.some(p => normalized.includes(p));

  const tokens = normalized
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  const scored = confluenceContext.chunks.map((chunk, idx) => {
    const titleLower = String(chunk.title || '').toLowerCase();
    const contentLower = String(chunk.content || '').toLowerCase();
    let score = 0;

    if (isOverview && (chunk.sourceType === 'overview' || idx <= 2)) {
      score += 10;
    }
    if (normalized.includes('comment') && chunk.sourceType === 'comments') {
      score += 12;
    }
    if ((normalized.includes('attachment') || normalized.includes('file')) && chunk.sourceType === 'attachments') {
      score += 12;
    }

    for (const token of tokens) {
      if (titleLower.includes(token)) score += 5;
      if (contentLower.includes(token)) score += 2;
    }

    return { chunk, score, idx };
  });

  const matched = scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, maxResults)
    .map(item => item.chunk);

  if (matched.length > 0) {
    return matched;
  }

  return confluenceContext.chunks.slice(0, Math.min(4, maxResults));
}

module.exports = {
  setConfluenceContext,
  getConfluenceContext,
  getConfluenceStatus,
  resetConfluenceContext,
  searchConfluenceChunks
};
