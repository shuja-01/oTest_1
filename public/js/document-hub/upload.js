const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('documentFile');

async function loadDocumentStatus() {
  try {
    const response = await fetch('/api/document/status');
    const data = await response.json();

    const statusElement = document.getElementById('documentStatus');
    const statsGrid = document.getElementById('docStatsGrid');
    const topDot = document.getElementById('topStatusDot');
    const topText = document.getElementById('topStatusText');
    const typeBadge = document.getElementById('statusTypeBadge');
    const chatSubtitle = document.getElementById('chatDocSubtitle');

    loadedDocuments = Array.isArray(data.documents) ? data.documents : [];

    if (!data.loaded || loadedDocuments.length === 0) {
      statusElement.className = 'status';
      statusElement.textContent = 'No documents loaded. Upload one or more files above to begin.';
      statsGrid.classList.add('hidden');
      typeBadge.classList.add('hidden');
      topDot.classList.remove('ok');
      topText.textContent = 'No documents loaded';
      topText.title = 'No documents loaded';
      chatSubtitle.textContent = '✓ Answers strictly grounded in your uploaded documents';
      document.getElementById('chunksCard').classList.add('hidden');
      renderDocumentLibrary([]);
      renderStarterPrompts(0);
      return;
    }

    const totalDocs = data.totalDocuments || loadedDocuments.length;
    const activeDocs = data.activeDocuments ?? loadedDocuments.filter(d => d.enabled !== false).length;

    statusElement.className = 'status loaded';
    statusElement.innerHTML =
      totalDocs === 1
        ? `<strong>✓ 1 Document Indexed &amp; Ready</strong><br>File: <strong>${escapeHtml(loadedDocuments[0].fileName)}</strong>`
        : `<strong>✓ ${activeDocs} of ${totalDocs} Documents Active in Context</strong><br>Check/uncheck individual files below to scope AI answers.`;

    document.getElementById('statDocs').textContent = `${activeDocs}/${totalDocs}`;
    document.getElementById('statChunks').textContent = (data.totalChunks || 0).toLocaleString();
    document.getElementById('statChars').textContent = (data.totalCharacters || 0).toLocaleString();
    statsGrid.classList.remove('hidden');

    typeBadge.textContent = `${totalDocs} doc${totalDocs === 1 ? '' : 's'}`;
    typeBadge.classList.remove('hidden');
    topDot.classList.add('ok');
    const topLabel = totalDocs === 1 ? loadedDocuments[0].fileName : `${activeDocs} of ${totalDocs} documents loaded`;
    topText.textContent = topLabel;
    topText.title = loadedDocuments.map(d => d.fileName).join('\n');

    const subtitleText = totalDocs === 1
      ? `✓ Grounded in ${loadedDocuments[0].fileName} (${data.totalChunks} chunks)`
      : `✓ Grounded across ${activeDocs} active document${activeDocs === 1 ? '' : 's'} (${data.totalChunks} total chunks)`;
    chatSubtitle.textContent = subtitleText;
    chatSubtitle.title = loadedDocuments.filter(d => d.enabled !== false).map(d => d.fileName).join(', ');

    renderDocumentLibrary(loadedDocuments);
    renderStarterPrompts(activeDocs);
    await loadChunksPreview();
  } catch {
    const statusElement = document.getElementById('documentStatus');
    statusElement.className = 'status error';
    statusElement.textContent = 'Unable to load document status.';
  }
}

function renderQueuedFiles() {
  const listEl = document.getElementById('queuedFilesList');
  if (!queuedFiles.length) {
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  listEl.classList.remove('hidden');
  listEl.innerHTML = queuedFiles.map((file, idx) => `
    <div class="queued-item">
      <span class="queued-item-name" title="${escapeHtml(file.name)}">📎 ${escapeHtml(file.name)}</span>
      <span class="selected-file-size">${formatFileSize(file.size)}</span>
      <button type="button" class="queued-remove" data-queue-idx="${idx}" title="Remove from queue">✕</button>
    </div>
  `).join('');

  listEl.querySelectorAll('.queued-remove').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.queueIdx);
      queuedFiles.splice(idx, 1);
      renderQueuedFiles();
    });
  });
}

function addFilesToQueue(fileList) {
  const incoming = Array.from(fileList || []);
  for (const f of incoming) {
    const exists = queuedFiles.some(q => q.name === f.name && q.size === f.size);
    if (!exists) queuedFiles.push(f);
  }
  renderQueuedFiles();
}

fileInput.addEventListener('change', () => {
  if (fileInput.files?.length) {
    addFilesToQueue(fileInput.files);
    fileInput.value = '';
  }
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => {
  dropzone.classList.remove('dragover');
});
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer?.files?.length) {
    addFilesToQueue(e.dataTransfer.files);
  }
});

document.getElementById('uploadDocumentBtn').addEventListener('click', async () => {
  if (queuedFiles.length === 0) {
    showToast('Please select or drop one or more documents first.', 'error');
    return;
  }

  const btn = document.getElementById('uploadDocumentBtn');
  btn.disabled = true;

  const filesToUpload = queuedFiles.slice();
  const uploadedSummaries = [];
  const failedFiles = [];

  try {
    for (let i = 0; i < filesToUpload.length; i++) {
      const file = filesToUpload[i];
      btn.innerHTML = `<span class="spin">⟳</span> Uploading ${i + 1}/${filesToUpload.length}: ${escapeHtml(file.name.slice(0, 24))}...`;
      try {
        const response = await fetch('/api/document/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name)
          },
          body: file
        });

        const result = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        if (!response.ok) throw new Error(result.error || 'Upload failed.');

        uploadedSummaries.push({
          fileName: file.name,
          characters: result.characters || 0,
          chunks: result.document?.totalChunks || 0
        });
      } catch (fileErr) {
        failedFiles.push(`${file.name}: ${fileErr.message}`);
      }
    }

    queuedFiles = [];
    renderQueuedFiles();
    await loadDocumentStatus();

    if (uploadedSummaries.length > 0) {
      const totalChars = uploadedSummaries.reduce((s, x) => s + x.characters, 0);
      showToast(
        `Added ${uploadedSummaries.length} document${uploadedSummaries.length === 1 ? '' : 's'} (${totalChars.toLocaleString()} chars).`,
        'success'
      );

      const summaryList = uploadedSummaries
        .map(u => `- **${u.fileName}** (${u.chunks} chunks, ${u.characters.toLocaleString()} chars)`)
        .join('\n');

      appendChatMessage({
        role: 'assistant',
        text: `Added ${uploadedSummaries.length} document${uploadedSummaries.length === 1 ? '' : 's'} to the in-memory library (**${loadedDocuments.length} total loaded**):\n${summaryList}\n\nYou can upload more files anytime, toggle individual files on/off on the left, or ask cross-document questions below.`
      });
    }

    if (failedFiles.length > 0) {
      showToast(`Failed: ${failedFiles[0]}`, 'error');
      appendChatMessage({
        role: 'assistant',
        text: `Some files could not be indexed:\n${failedFiles.map(f => `- ${f}`).join('\n')}`,
        isError: true
      });
    }
  } finally {
    btn.disabled = false;
    btn.textContent = '⬆️ Upload & Add to Context';
  }
});
