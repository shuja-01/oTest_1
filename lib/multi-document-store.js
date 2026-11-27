let documents = [];
let nextDocSeq = 1;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'file', 'files', 'doc',
  'docs', 'document', 'documents', 'please', 'between', 'these', 'those'
]);

const SUMMARY_OR_COMPARE_PATTERNS = [
  'summary',
  'summarize',
  'summarise',
  'overview',
  'document overview',
  'file overview',
  'about this document',
  'about these documents',
  'about the document',
  'about the documents',
  'about this file',
  'about the file',
  'what is this document about',
  'what are these documents about',
  'what does this document contain',
  'what do these documents contain',
  'tell me about this document',
  'tell me about these documents',
  'describe this document',
  'describe these documents',
  'compare',
  'comparison',
  'difference',
  'differences',
  'all documents',
  'all uploaded'
];

function splitTextIntoChunks(rawText, chunkSize = 1500, overlap = 200) {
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

function addDocument({ fileName, rawText }) {
  const cleanName = String(fileName || 'Untitled').trim();
  const cleanText = String(rawText || '').trim();
  const textChunks = splitTextIntoChunks(cleanText, 1500, 200);

  // If a document with the exact same fileName already exists, update it in place
  const existingIdx = documents.findIndex(
    d => d.fileName.toLowerCase() === cleanName.toLowerCase()
  );

  const docId = existingIdx !== -1
    ? documents[existingIdx].id
    : `doc-${nextDocSeq++}`;

  const docObj = {
    id: docId,
    fileName: cleanName,
    uploadedAt: new Date().toISOString(),
    enabled: true,
    rawText: cleanText,
    chunks: textChunks.map((text, idx) => ({
      chunkIndex: idx + 1,
      docId,
      fileName: cleanName,
      text
    })),
    metadata: {
      totalChunks: textChunks.length,
      totalCharacters: cleanText.length
    }
  };

  if (existingIdx !== -1) {
    documents[existingIdx] = docObj;
  } else {
    documents.push(docObj);
  }

  return {
    replaced: existingIdx !== -1,
    document: summarizeDocument(docObj),
    status: getMultiDocumentStatus()
  };
}

function summarizeDocument(doc) {
  return {
    id: doc.id,
    fileName: doc.fileName,
    uploadedAt: doc.uploadedAt,
    enabled: doc.enabled !== false,
    totalChunks: doc.metadata.totalChunks,
    totalCharacters: doc.metadata.totalCharacters
  };
}

function removeDocument(docId) {
  const before = documents.length;
  documents = documents.filter(d => d.id !== docId);
  return {
    removed: documents.length < before,
    status: getMultiDocumentStatus()
  };
}

function toggleDocument(docId, enabled) {
  const target = documents.find(d => d.id === docId);
  if (!target) {
    return { found: false, status: getMultiDocumentStatus() };
  }
  target.enabled = Boolean(enabled);
  return {
    found: true,
    document: summarizeDocument(target),
    status: getMultiDocumentStatus()
  };
}

function resetDocuments() {
  documents = [];
}

function getActiveDocuments(docIds = null) {
  if (Array.isArray(docIds) && docIds.length > 0) {
    const allowed = new Set(docIds);
    return documents.filter(d => allowed.has(d.id));
  }
  return documents.filter(d => d.enabled !== false);
}

function getMultiDocumentStatus() {
  const activeDocs = documents.filter(d => d.enabled !== false);
  const totalChunks = activeDocs.reduce((sum, d) => sum + d.metadata.totalChunks, 0);
  const totalCharacters = activeDocs.reduce((sum, d) => sum + d.metadata.totalCharacters, 0);
  const latestDoc = documents.length ? documents[documents.length - 1] : null;

  let displayFileName = '';
  if (documents.length === 1) {
    displayFileName = documents[0].fileName;
  } else if (documents.length > 1) {
    displayFileName = `${activeDocs.length} of ${documents.length} documents active`;
  }

  return {
    loaded: documents.length > 0,
    hasActiveDocuments: activeDocs.length > 0,
    fileName: displayFileName,
    uploadedAt: latestDoc ? latestDoc.uploadedAt : null,
    totalDocuments: documents.length,
    activeDocuments: activeDocs.length,
    totalChunks,
    totalCharacters,
    documents: documents.map(summarizeDocument)
  };
}

function getMultiDocumentDebug(docId = '') {
  const targetDocs = docId
    ? documents.filter(d => d.id === docId)
    : documents;

  const allChunks = [];
  for (const doc of targetDocs) {
    for (const ch of doc.chunks) {
      allChunks.push({
        docId: doc.id,
        fileName: doc.fileName,
        chunkIndex: ch.chunkIndex,
        text: ch.text
      });
    }
  }

  return {
    loaded: documents.length > 0,
    totalDocuments: documents.length,
    totalChunks: allChunks.length,
    documents: documents.map(summarizeDocument),
    chunks: allChunks
  };
}

function isSummaryOrCompareQuestion(question) {
  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return SUMMARY_OR_COMPARE_PATTERNS.some(p => normalized.includes(p));
}

function getBalancedChunksAcrossDocs(maxTotal = 10, docIds = null) {
  const activeDocs = getActiveDocuments(docIds);
  if (activeDocs.length === 0) return [];

  const result = [];
  const perDocCap = Math.max(1, Math.floor(maxTotal / activeDocs.length));

  // Round-robin pick opening chunks from each active document so all docs are represented
  for (let round = 0; round < perDocCap + 2 && result.length < maxTotal; round++) {
    let addedInRound = false;
    for (const doc of activeDocs) {
      if (result.length >= maxTotal) break;
      if (round < doc.chunks.length) {
        result.push(doc.chunks[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
  }

  return result;
}

function searchMultiDocumentChunks(question, { maxResults = 10, docIds = null } = {}) {
  const activeDocs = getActiveDocuments(docIds);
  if (activeDocs.length === 0) return [];

  if (isSummaryOrCompareQuestion(question)) {
    return getBalancedChunksAcrossDocs(maxResults, docIds);
  }

  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = normalized
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  const scored = [];
  activeDocs.forEach((doc, docOrder) => {
    const fileNameLower = doc.fileName.toLowerCase();
    doc.chunks.forEach((chunk, idx) => {
      const textLower = chunk.text.toLowerCase();
      let score = 0;

      for (const token of tokens) {
        if (fileNameLower.includes(token)) score += 6;
        if (textLower.includes(token)) {
          score += 3;
          // Small bonus for multiple occurrences in the same chunk
          const count = textLower.split(token).length - 1;
          score += Math.min(count - 1, 4);
        }
      }

      if (normalized.length > 6 && textLower.includes(normalized)) {
        score += 10;
      }

      if (score > 0) {
        scored.push({ chunk, score, docOrder, idx });
      }
    });
  });

  if (scored.length === 0) {
    return getBalancedChunksAcrossDocs(Math.min(6, maxResults), docIds);
  }

  scored.sort((a, b) => b.score - a.score || a.docOrder - b.docOrder || a.idx - b.idx);

  // If multiple docs matched, ensure diversity (at least 1 top match per matched doc before filling remaining slots)
  const selected = [];
  const usedKeys = new Set();
  const seenDocs = new Set();

  for (const item of scored) {
    if (selected.length >= maxResults) break;
    if (!seenDocs.has(item.chunk.docId)) {
      seenDocs.add(item.chunk.docId);
      const key = `${item.chunk.docId}:${item.chunk.chunkIndex}`;
      usedKeys.add(key);
      selected.push(item.chunk);
    }
  }

  for (const item of scored) {
    if (selected.length >= maxResults) break;
    const key = `${item.chunk.docId}:${item.chunk.chunkIndex}`;
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      selected.push(item.chunk);
    }
  }

  return selected;
}

module.exports = {
  addDocument,
  removeDocument,
  toggleDocument,
  resetDocuments,
  getMultiDocumentStatus,
  getMultiDocumentDebug,
  getBalancedChunksAcrossDocs,
  searchMultiDocumentChunks
};
