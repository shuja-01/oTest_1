const pdfParseModule = require('pdf-parse');
const mammoth = require('mammoth');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'file', 'document'
]);

const TEXT_EXTENSIONS = [
  '.txt', '.md', '.csv', '.json', '.xml', '.log', '.yaml', '.yml', '.html', '.htm'
];

let documentContext = {
  loaded: false,
  fileName: '',
  uploadedAt: null,
  rawText: '',
  chunks: [],
  metadata: {
    totalChunks: 0,
    totalCharacters: 0
  }
};

function buildChunks(rawText, chunkSize = 1500, overlap = 200) {
  const clean = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(start + chunkSize, clean.length);
    chunks.push(clean.slice(start, end));
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

function getDocumentContext() {
  return documentContext;
}

function resetDocumentContext() {
  documentContext = {
    loaded: false,
    fileName: '',
    uploadedAt: null,
    rawText: '',
    chunks: [],
    metadata: {
      totalChunks: 0,
      totalCharacters: 0
    }
  };
}

function setDocumentContext({ fileName = '', rawText = '' } = {}) {
  const safeText = String(rawText || '');
  const chunks = buildChunks(safeText);

  documentContext = {
    loaded: true,
    fileName: String(fileName || 'Untitled'),
    uploadedAt: new Date().toISOString(),
    rawText: safeText,
    chunks,
    metadata: {
      totalChunks: chunks.length,
      totalCharacters: safeText.length
    }
  };

  return documentContext;
}

async function parsePdfBuffer(fileBuffer) {
  if (typeof pdfParseModule === 'function') {
    const result = await pdfParseModule(fileBuffer);
    return result?.text || '';
  }

  const PDFParse = pdfParseModule?.PDFParse || pdfParseModule?.default?.PDFParse || pdfParseModule?.default;
  if (typeof PDFParse === 'function') {
    try {
      const parser = new PDFParse({ data: fileBuffer });
      const result = await parser.getText();
      if (typeof parser.destroy === 'function') {
        await parser.destroy().catch(() => {});
      }
      return result?.text || '';
    } catch {
      const result = await PDFParse(fileBuffer);
      return result?.text || '';
    }
  }

  throw new Error('Unable to initialize pdf-parse module.');
}

async function extractTextFromDocument({ fileName = '', fileBuffer, buffer } = {}) {
  const buf = fileBuffer || buffer;
  if (!buf || !Buffer.isBuffer(buf)) {
    throw new Error('Valid file buffer is required.');
  }

  const lowerName = String(fileName || '').toLowerCase();

  if (TEXT_EXTENSIONS.some(ext => lowerName.endsWith(ext))) {
    return buf.toString('utf8');
  }

  if (lowerName.endsWith('.pdf')) {
    return parsePdfBuffer(buf);
  }

  if (lowerName.endsWith('.docx')) {
    const result = await mammoth.extractRawText({ buffer: buf });
    return result?.value || '';
  }

  throw new Error('Unsupported file type');
}

function searchRelevantChunks(question, maxResults = 8) {
  if (!documentContext.loaded || !documentContext.chunks.length) {
    return [];
  }

  const limit = Math.max(1, Number(maxResults) || 8);
  const qLower = String(question || '').trim().toLowerCase();
  const tokens = qLower
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  if (!tokens.length) {
    return documentContext.chunks.slice(0, limit);
  }

  const scored = documentContext.chunks
    .map((chunk, idx) => {
      const lower = chunk.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (lower.includes(token)) score += 3;
      }
      if (qLower.length > 6 && lower.includes(qLower)) score += 10;
      return { chunk, score, idx };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  if (!scored.length) {
    return documentContext.chunks.slice(0, Math.min(limit, 6));
  }

  return scored.slice(0, limit).map(x => x.chunk);
}

function getDocumentStatus() {
  return {
    loaded: documentContext.loaded,
    fileName: documentContext.fileName,
    uploadedAt: documentContext.uploadedAt,
    totalChunks: documentContext.metadata.totalChunks,
    totalCharacters: documentContext.metadata.totalCharacters
  };
}

module.exports = {
  getDocumentContext,
  setDocumentContext,
  getDocumentStatus,
  resetDocumentContext,
  extractTextFromDocument,
  searchRelevantChunks
};
