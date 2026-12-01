async function runConfluenceQuestion({ question }, signal) {
  appendMessage({ role: 'user', text: question });

  const messages = document.getElementById('chatMessages');
  const loadingRow = document.createElement('div');
  loadingRow.className = 'msg-row assistant';
  loadingRow.innerHTML = '<div class="msg-bubble"><span class="spin">⟳</span> Searching loaded Confluence excerpts... <button type="button" class="inline-stop-btn">⏹ Stop</button></div>';
  loadingRow.querySelector('.inline-stop-btn')?.addEventListener('click', () => confChatQueue.stopCurrent());
  messages.appendChild(loadingRow);
  messages.scrollTop = messages.scrollHeight;

  try {
    const res = await fetch('/api/confluence/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ question })
    });
    const data = await res.json();
    loadingRow.remove();

    if (!res.ok) throw new Error(data.error || 'Failed to answer question.');
    appendMessage({ role: 'assistant', text: data.answer, sources: data.sources || [] });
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
    appendMessage({ role: 'assistant', text: err.message || 'Error contacting Confluence assistant.', isError: true });
  }
}

const confChatQueue = window.ChatQueue.createController({
  runTask: runConfluenceQuestion,
  queueBarEl: document.getElementById('confQueueBar'),
  stopBtnEl: document.getElementById('stopConfluenceBtn')
});

function askConfluenceQuestion(prefill) {
  const input = document.getElementById('confluenceQuestion');
  const question = (prefill || input.value).trim();
  if (!question) return;
  if (!prefill) input.value = '';
  confChatQueue.enqueue({ question });
}

document.getElementById('resetConfluenceBtn').addEventListener('click', async () => {
  confChatQueue.stopAll();
  try {
    await fetch('/api/confluence/reset', { method: 'POST' });
    document.getElementById('chatMessages').innerHTML = `
      <div class="empty-state" id="emptyChatState">
        <div class="empty-state-icon">📘</div>
        <h4>Confluence context cleared</h4>
        <p>Load another Confluence page or space on the left to start a fresh session.</p>
      </div>
    `;
    await loadConfluenceStatus();
    showToast('Confluence context cleared.', 'success');
  } catch {
    showToast('Failed to reset context.', 'error');
  }
});

document.getElementById('clearChatBtn').addEventListener('click', () => {
  confChatQueue.stopAll();
  document.getElementById('chatMessages').innerHTML = `
    <div class="empty-state" id="emptyChatState">
      <div class="empty-state-icon">📘</div>
      <h4>Chat cleared</h4>
      <p>Your loaded Confluence pages are still active. Ask a new question below.</p>
    </div>
  `;
});

document.getElementById('askConfluenceBtn').addEventListener('click', () => askConfluenceQuestion());
document.getElementById('confluenceQuestion').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    askConfluenceQuestion();
  }
});
document.getElementById('starterPrompts').addEventListener('click', (e) => {
  if (e.target.classList.contains('starter')) {
    askConfluenceQuestion(e.target.textContent);
  }
});

loadConfluenceStatus();
