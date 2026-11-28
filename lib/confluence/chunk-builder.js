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

function buildConfluenceChunks(activePages) {
  const chunks = [];
  if (activePages.length === 0) {
    return chunks;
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

  return chunks;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'page', 'pages', 'confluence'
]);

function searchConfluenceChunkList(cachedChunks, question, maxResults = 10) {
  if (!cachedChunks.length) return [];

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

    if (normalized.includes('comment') && chunk.sourceType === 'comments') score += 12;
    if ((normalized.includes('attachment') || normalized.includes('file')) && chunk.sourceType === 'attachments') score += 12;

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
      if (!selected.includes(item.chunk)) selected.push(item.chunk);
    }
    return selected;
  }

  return cachedChunks.slice(0, Math.min(6, maxResults));
}

module.exports = {
  splitTextIntoChunks,
  buildConfluenceChunks,
  searchConfluenceChunkList
};
