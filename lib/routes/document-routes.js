const { URL } = require('url');
const { send, readRawBody, readJson, createRequestAbortSignal } = require('../server/http-helpers');
const { callInternalLlm } = require('../ai-client');
const {
  buildDocumentChatSystemPrompt,
  buildDocumentChatUserPrompt,
  buildDocumentCoverageSystemPrompt,
  buildDocumentCoverageUserPrompt
} = require('../prompts/document-assistant');
const {
  extractTextFromDocument,
  resetDocumentContext
} = require('../document-service');
const {
  addDocument,
  removeDocument,
  toggleDocument,
  resetDocuments,
  getMultiDocumentStatus,
  getMultiDocumentDebug,
  getBalancedChunksAcrossDocs,
  searchMultiDocumentChunks
} = require('../multi-document-store');

async function handleDocumentRoutes(req, res) {
  if (req.method === 'GET' && req.url === '/api/document/status') {
    send(res, 200, getMultiDocumentStatus());
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/reset') {
    resetDocuments();
    if (typeof resetDocumentContext === 'function') {
      try { resetDocumentContext(); } catch {}
    }
    send(res, 200, {
      success: true,
      status: getMultiDocumentStatus()
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/remove') {
    const body = await readJson(req);
    const docId = String(body?.id || '').trim();
    if (!docId) {
      send(res, 400, { error: 'Document id is required.' });
      return true;
    }
    const result = removeDocument(docId);
    send(res, 200, { success: true, ...result });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/toggle') {
    const body = await readJson(req);
    const docId = String(body?.id || '').trim();
    if (!docId) {
      send(res, 400, { error: 'Document id is required.' });
      return true;
    }
    const result = toggleDocument(docId, body?.enabled !== false);
    if (!result.found) {
      send(res, 404, { error: 'Document not found.' });
      return true;
    }
    send(res, 200, { success: true, ...result });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/upload') {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    let fileName = '';
    let buffer = null;

    if (contentType.includes('application/octet-stream')) {
      const rawHeaderName = req.headers['x-file-name'] || '';
      try {
        fileName = decodeURIComponent(String(rawHeaderName)).trim();
      } catch {
        fileName = String(rawHeaderName).trim();
      }
      buffer = await readRawBody(req, 100 * 1024 * 1024);
    } else {
      const body = await readJson(req, 100 * 1024 * 1024);
      fileName = String(body?.fileName || '').trim();
      if (body?.content) {
        buffer = Buffer.from(body.content, 'base64');
      }
    }

    if (!fileName || !buffer || buffer.length === 0) {
      send(res, 400, { error: 'fileName and file content are required' });
      return true;
    }

    const fnHeader = Function.prototype.toString.call(extractTextFromDocument).slice(0, 220);
    let extractedText;
    if (/^\s*(?:async\s+)?function[^(]*\(\s*\{/.test(fnHeader) || /^\s*(?:async\s+)?\(\s*\{/.test(fnHeader)) {
      extractedText = await extractTextFromDocument({ fileName, fileBuffer: buffer, buffer });
    } else {
      const paramMatch = fnHeader.match(/\(([^)]*)\)/);
      const params = paramMatch ? paramMatch[1].split(',').map(p => p.trim()) : [];
      if (params.length >= 2 && params[0].toLowerCase().includes('buf')) {
        extractedText = await extractTextFromDocument(buffer, fileName);
      } else if (params.length >= 2) {
        extractedText = await extractTextFromDocument(fileName, buffer);
      } else {
        extractedText = await extractTextFromDocument({ fileName, fileBuffer: buffer, buffer });
      }
    }

    const added = addDocument({ fileName, rawText: extractedText });
    send(res, 200, {
      success: true,
      fileName,
      characters: String(extractedText || '').length,
      replaced: added.replaced,
      document: added.document,
      status: added.status
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/search') {
    const body = await readJson(req);
    if (!body?.question) {
      send(res, 400, { error: 'question is required' });
      return true;
    }
    const chunks = searchMultiDocumentChunks(body.question, { maxResults: 10 });
    send(res, 200, {
      question: body.question,
      matchedChunks: chunks
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/chat') {
    const body = await readJson(req);
    const question = body?.question?.trim();

    if (!question) {
      send(res, 400, { error: 'Question is required.' });
      return true;
    }

    const documentStatus = getMultiDocumentStatus();
    if (!documentStatus.loaded) {
      send(res, 400, { error: 'Please upload at least one document first.' });
      return true;
    }
    if (!documentStatus.hasActiveDocuments) {
      send(res, 400, {
        error: 'All uploaded documents are currently unchecked. Enable at least one document in the library.'
      });
      return true;
    }

    const chunks = searchMultiDocumentChunks(question, { maxResults: 10 });
    if (!chunks || chunks.length === 0) {
      send(res, 200, {
        answer: 'The answer was not found in the uploaded documents.',
        sources: []
      });
      return true;
    }

    const activeNames = documentStatus.documents.filter(d => d.enabled).map(d => d.fileName);
    const formattedExcerpts = chunks
      .map((c, idx) => `[Source ${idx + 1} | Document: ${c.fileName} | Chunk #${c.chunkIndex}]\n${c.text}`)
      .join('\n\n---\n\n');

    const signal = createRequestAbortSignal(req, res);
    const response = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: buildDocumentChatSystemPrompt()
        },
        {
          role: 'user',
          content: buildDocumentChatUserPrompt({ activeNames, question, formattedExcerpts })
        }
      ],
      temperature: 0,
      signal
    });

    send(res, 200, {
      answer: response.content,
      sources: chunks.map((chunk, index) => ({
        chunkId: index + 1,
        docId: chunk.docId,
        fileName: chunk.fileName,
        chunkIndex: chunk.chunkIndex,
        title: `${chunk.fileName} (Chunk #${chunk.chunkIndex})`,
        preview: chunk.text.length > 220 ? chunk.text.slice(0, 220) + '...' : chunk.text
      }))
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/document/coverage-analysis') {
    const documentStatus = getMultiDocumentStatus();
    if (!documentStatus.loaded || !documentStatus.hasActiveDocuments) {
      send(res, 400, { error: 'Please upload and enable at least one document first.' });
      return true;
    }

    const chunks = getBalancedChunksAcrossDocs(12);
    const activeNames = documentStatus.documents.filter(d => d.enabled).map(d => d.fileName);

    const response = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: buildDocumentCoverageSystemPrompt()
        },
        {
          role: 'user',
          content: buildDocumentCoverageUserPrompt({ activeNames, chunks })
        }
      ],
      temperature: 0
    });

    send(res, 200, { analysis: response.content });
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/document/debug')) {
    const parsedUrl = new URL(req.url, 'http://localhost');
    const docId = (parsedUrl.searchParams.get('docId') || '').trim();
    send(res, 200, getMultiDocumentDebug(docId));
    return true;
  }

  return false;
}

module.exports = {
  handleDocumentRoutes
};
