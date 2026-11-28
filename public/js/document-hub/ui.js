let currentChunks = [];
let loadedDocuments = [];
let queuedFiles = [];
let toastTimer = null;

function showToast(message, type = '') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = 'toast';
  }, 3200);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatFileSize(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileExt(name) {
  const parts = String(name || '').split('.');
  return parts.length > 1 ? parts.pop().toUpperCase() : 'FILE';
}

function formatAnalysis(text) {
  let html = escapeHtml(text);
  html = html.replace(/\n{3,}/g, '\n\n');
  html = html.replace(/^###\s+(.*)$/gm, '<div class="ai-section-title">$1</div>');
  html = html.replace(/^##\s+(.*)$/gm, '<div class="ai-section-title">$1</div>');
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
  html = html.replace(/^[-*]\s+(.*)$/gm, '<div class="ai-bullet">• $1</div>');
  html = html.replace(/\n/g, '<br>');
  return html;
}

function removeEmptyState() {
  const empty = document.getElementById('emptyChatState');
  if (empty) empty.remove();
}

function appendChatMessage({ role, text, sources = [], isAnalysis = false, isError = false }) {
  removeEmptyState();
  const messages = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = `msg-row ${role}`;
  const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const sourcesHtml = Array.isArray(sources) && sources.length > 0
    ? sources.map((source, idx) => `
        <div class="source-card">
          <strong>Source ${source.chunkId || idx + 1}${source.fileName ? ` — ${escapeHtml(source.fileName)}${source.chunkIndex ? ` (Chunk #${source.chunkIndex})` : ''}` : ''}:</strong><br>
          ${escapeHtml(source.preview)}
        </div>
      `).join('')
    : '';

  const bubbleClasses = [
    'msg-bubble',
    isAnalysis ? 'analysis' : '',
    isError ? 'error-bubble' : ''
  ].filter(Boolean).join(' ');

  const headerHtml = isAnalysis
    ? '<div style="font-weight:700;color:#92400e;margin-bottom:6px">📊 Document Coverage Analysis</div>'
    : '';

  const copyBtnHtml = role === 'assistant' && !isError
    ? `<button class="copy-btn" type="button">${isAnalysis ? 'Copy report' : 'Copy'}</button>`
    : '';

  row.innerHTML = `
    <div class="${bubbleClasses}">
      ${headerHtml}
      <div>${role === 'user' ? escapeHtml(text) : formatAnalysis(text)}</div>
      ${sourcesHtml}
      <div class="msg-meta">
        <span>${timeStr}</span>
        ${copyBtnHtml}
      </div>
    </div>
  `;

  const copyBtn = row.querySelector('.copy-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(String(text || ''));
      const original = copyBtn.textContent;
      copyBtn.textContent = 'Copied ✓';
      setTimeout(() => { copyBtn.textContent = original; }, 1500);
    });
  }

  messages.appendChild(row);
  messages.scrollTop = messages.scrollHeight;
}

function renderStarterPrompts(docCount) {
  const startersEl = document.getElementById('starterPrompts');
  const prompts = docCount > 1
    ? [
        'Summarize all loaded documents',
        'Compare the uploaded documents and highlight key differences',
        'List main requirements, validations, or rules across all documents',
        'What gaps or inconsistencies exist across these documents?'
      ]
    : [
        'What is this document about?',
        'Summarize the key requirements and sections',
        'List main validations, rules, or constraints',
        'What gaps or open questions exist in this document?'
      ];

  startersEl.innerHTML = prompts
    .map(p => `<button class="starter">${escapeHtml(p)}</button>`)
    .join('');
}

function renderChunkPreview() {
  const query = document.getElementById('chunkSearch').value.trim().toLowerCase();
  const selectedDocId = document.getElementById('chunkDocFilter').value;
  const listEl = document.getElementById('chunkList');
  const filtered = currentChunks
    .map((chunk, idx) => {
      if (typeof chunk === 'string') {
        return { docId: '', fileName: '', chunkIndex: idx + 1, text: chunk };
      }
      return {
        docId: chunk.docId || '',
        fileName: chunk.fileName || '',
        chunkIndex: chunk.chunkIndex || idx + 1,
        text: String(chunk.text || '')
      };
    })
    .filter(c => (!selectedDocId || c.docId === selectedDocId))
    .filter(c => !query || c.text.toLowerCase().includes(query) || c.fileName.toLowerCase().includes(query));

  if (filtered.length === 0) {
    listEl.innerHTML = '<div class="muted" style="text-align:center;padding:12px;font-size:12px">No matching chunks.</div>';
    return;
  }

  listEl.innerHTML = filtered
    .slice(0, 25)
    .map(c => `
      <div class="chunk-item">
        <div class="chunk-item-head">
          <span>${c.fileName ? `${escapeHtml(c.fileName)} • ` : ''}Chunk #${c.chunkIndex}</span>
          <span>${c.text.length} chars</span>
        </div>
        <div>${escapeHtml(c.text.length > 240 ? c.text.slice(0, 240) + '...' : c.text)}</div>
      </div>
    `)
    .join('');
}

async function loadChunksPreview() {
  const chunksCard = document.getElementById('chunksCard');
  const filterSelect = document.getElementById('chunkDocFilter');
  try {
    const response = await fetch('/api/document/debug');
    const data = await response.json();
    if (!data.loaded || !Array.isArray(data.chunks) || data.chunks.length === 0) {
      currentChunks = [];
      chunksCard.classList.add('hidden');
      return;
    }
    currentChunks = data.chunks;
    const prevVal = filterSelect.value;
    const docs = Array.isArray(data.documents) ? data.documents : loadedDocuments;
    filterSelect.innerHTML =
      `<option value="">All loaded documents (${data.totalChunks} chunks)</option>` +
      docs.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.fileName)} (${d.totalChunks} chunks)</option>`).join('');
    if (prevVal && docs.some(d => d.id === prevVal)) {
      filterSelect.value = prevVal;
    }
    document.getElementById('chunkCountBadge').textContent = `${data.totalChunks} chunks`;
    chunksCard.classList.remove('hidden');
    renderChunkPreview();
  } catch {
    chunksCard.classList.add('hidden');
  }
}

function renderDocumentLibrary(docs) {
  const listEl = document.getElementById('docLibraryList');
  if (!Array.isArray(docs) || docs.length === 0) {
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  listEl.classList.remove('hidden');
  listEl.innerHTML = docs.map(doc => {
    const ext = getFileExt(doc.fileName);
    const enabled = doc.enabled !== false;
    return `
      <div class="doc-item ${enabled ? 'active-doc' : 'muted-doc'}" data-doc-id="${escapeHtml(doc.id)}">
        <input type="checkbox" class="doc-toggle-cb" data-doc-id="${escapeHtml(doc.id)}" ${enabled ? 'checked' : ''} title="Include/exclude this document in AI answers" />
        <div class="doc-item-main">
          <div class="doc-item-name">${escapeHtml(doc.fileName)}</div>
          <div class="doc-item-meta">
            <span class="doc-ext-pill">${escapeHtml(ext)}</span>
            <span>${(doc.totalChunks || 0).toLocaleString()} chunks</span>
            <span>• ${(doc.totalCharacters || 0).toLocaleString()} chars</span>
          </div>
        </div>
        <button type="button" class="doc-del-btn" data-remove-id="${escapeHtml(doc.id)}" title="Remove this document from memory">✕</button>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.doc-toggle-cb').forEach(cb => {
    cb.addEventListener('change', async () => {
      const id = cb.dataset.docId;
      try {
        const res = await fetch('/api/document/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, enabled: cb.checked })
        });
        if (!res.ok) throw new Error('Toggle failed');
        await loadDocumentStatus();
      } catch (err) {
        cb.checked = !cb.checked;
        showToast(err.message || 'Unable to update document selection.', 'error');
      }
    });
  });

  listEl.querySelectorAll('.doc-del-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.removeId;
      try {
        const res = await fetch('/api/document/remove', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id })
        });
        if (!res.ok) throw new Error('Remove failed');
        await loadDocumentStatus();
        showToast('Document removed from memory.', 'success');
      } catch (err) {
        showToast(err.message || 'Unable to remove document.', 'error');
      }
    });
  });
}
