async function runDocumentQuestion({ question }, signal) {
  appendChatMessage({ role: 'user', text: question });

  const messages = document.getElementById('chatMessages');
  const loadingRow = document.createElement('div');
  loadingRow.className = 'msg-row assistant';
  loadingRow.innerHTML = `<div class="msg-bubble"><span class="spin">⟳</span> Searching document excerpts &amp; generating answer... <button type="button" class="inline-stop-btn">⏹ Stop</button></div>`;
  loadingRow.querySelector('.inline-stop-btn')?.addEventListener('click', () => docChatQueue.stopCurrent());
  messages.appendChild(loadingRow);
  messages.scrollTop = messages.scrollHeight;

  try {
    const response = await fetch('/api/document/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ question })
    });
    const data = await response.json();
    loadingRow.remove();

    if (!response.ok) throw new Error(data.error || 'Failed to answer question.');

    appendChatMessage({
      role: 'assistant',
      text: data.answer,
      sources: data.sources || []
    });
  } catch (err) {
    loadingRow.remove();
    if (window.ChatQueue?.isAbortError(err)) {
      const stoppedRow = document.createElement('div');
      stoppedRow.className = 'msg-row assistant';
      stoppedRow.innerHTML = '<div class="msg-bubble msg-stopped">⏹ Response stopped by user.</div>';
      messages.appendChild(stoppedRow);
      messages.scrollTop = messages.scrollHeight;
      return;
    }
    appendChatMessage({
      role: 'assistant',
      text: err.message || 'Unable to process question.',
      isError: true
    });
  }
}

const docChatQueue = window.ChatQueue.createController({
  runTask: runDocumentQuestion,
  queueBarEl: document.getElementById('docQueueBar'),
  stopBtnEl: document.getElementById('stopDocumentBtn')
});

function askDocumentQuestion(prefill) {
  const input = document.getElementById('documentQuestion');
  const question = (prefill || input.value).trim();
  if (!question) return;
  if (!prefill) input.value = '';
  docChatQueue.enqueue({ question });
}

document.getElementById('askDocumentBtn').addEventListener('click', () => askDocumentQuestion());
document.getElementById('documentQuestion').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    askDocumentQuestion();
  }
});
document.getElementById('starterPrompts').addEventListener('click', (e) => {
  if (e.target.classList.contains('starter')) askDocumentQuestion(e.target.textContent);
});
document.getElementById('chunkSearch').addEventListener('input', renderChunkPreview);
document.getElementById('chunkDocFilter').addEventListener('change', renderChunkPreview);

document.getElementById('clearChatBtn').addEventListener('click', () => {
  docChatQueue.stopAll();
  document.getElementById('chatMessages').innerHTML = `
    <div class="empty-state" id="emptyChatState">
      <div class="empty-state-icon">📄</div>
      <h4>Chat cleared</h4>
      <p>Your document context is still active. Ask a new question or click a starter prompt below.</p>
    </div>
  `;
});

document.getElementById('coverageAnalysisBtn').addEventListener('click', async () => {
  const btn = document.getElementById('coverageAnalysisBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin">⟳</span> Analyzing...';

  try {
    const response = await fetch('/api/document/coverage-analysis', { method: 'POST' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Analysis failed.');

    appendChatMessage({
      role: 'assistant',
      text: data.analysis,
      isAnalysis: true
    });
    showToast('Coverage analysis generated.', 'success');
  } catch (err) {
    showToast(err.message || 'Coverage analysis failed.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '📊 Coverage Analysis';
  }
});

document.getElementById('resetDocumentBtn').addEventListener('click', async () => {
  if (!confirm('Clear ALL loaded documents from memory?')) return;
  docChatQueue.stopAll();

  try {
    const response = await fetch('/api/document/reset', { method: 'POST' });
    const result = await response.json();
    if (!result.success) throw new Error('Reset failed');

    document.getElementById('chatMessages').innerHTML = `
      <div class="empty-state" id="emptyChatState">
        <div class="empty-state-icon">📄</div>
        <h4>Ready to analyze your documents</h4>
        <p>Upload one or more PDF, Word, Markdown, or text files on the left, then ask questions or run Coverage Analysis.</p>
      </div>
    `;
    fileInput.value = '';
    queuedFiles = [];
    renderQueuedFiles();
    document.getElementById('documentQuestion').value = '';
    await loadDocumentStatus();
    showToast('All documents cleared from memory.', 'success');
  } catch (err) {
    showToast(err.message || 'Failed to reset context.', 'error');
  }
});

loadDocumentStatus();
