async function runRepositoryQuestion({ question, repository }, signal) {
  const messages = document.getElementById('chatMessages');
  messages.innerHTML += `<div class="msg-user">${escapeHtml(question)}</div>`;

  const loadingEl = document.createElement('div');
  loadingEl.className = 'msg-assistant';
  loadingEl.innerHTML = '<span class="spin"></span> Analyzing repository knowledge... <button type="button" class="inline-stop-btn">⏹ Stop</button>';
  loadingEl.querySelector('.inline-stop-btn')?.addEventListener('click', () => bbChatQueue.stopCurrent());
  messages.appendChild(loadingEl);
  messages.scrollTop = messages.scrollHeight;

  try {
    const response = await fetch('/api/bitbucket/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ question, repository })
    });
    const data = await response.json();
    loadingEl.remove();
    if (!response.ok) throw new Error(data.error || 'Failed to answer question.');

    const sourcesHtml = (data.sources || [])
      .map(s => `
        <div class="source-box">
          <strong>Source ${s.sourceId}: ${escapeHtml(s.title || s.sourceType || 'Excerpt')}</strong><br>
          ${escapeHtml(s.preview)}
        </div>
      `)
      .join('');

    messages.innerHTML += `
      <div class="msg-assistant">
        <strong>Assistant:</strong><br>
        ${formatMarkdown(data.answer)}
        ${sourcesHtml}
      </div>
    `;
    messages.scrollTop = messages.scrollHeight;
  } catch (err) {
    loadingEl.remove();
    if (window.ChatQueue?.isAbortError(err)) {
      messages.innerHTML += '<div class="msg-assistant msg-stopped">⏹ Response stopped by user.</div>';
      messages.scrollTop = messages.scrollHeight;
      return;
    }
    messages.innerHTML += `<div class="msg-error">${escapeHtml(err.message || 'Error contacting Bitbucket assistant.')}</div>`;
    messages.scrollTop = messages.scrollHeight;
  }
}

const bbChatQueue = window.ChatQueue.createController({
  runTask: runRepositoryQuestion,
  queueBarEl: document.getElementById('bbQueueBar'),
  stopBtnEl: document.getElementById('stopRepositoryBtn')
});

function askRepositoryQuestion(prefill) {
  const input = document.getElementById('repositoryQuestion');
  const question = (prefill || input.value).trim();
  if (!question) return;
  if (!prefill) input.value = '';
  const repository = document.getElementById('chatRepoScope')?.value || '';
  bbChatQueue.enqueue({ question, repository });
}

document.getElementById('askRepositoryBtn').addEventListener('click', () => askRepositoryQuestion());
document.getElementById('repositoryQuestion').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    askRepositoryQuestion();
  }
});
document.getElementById('starterPrompts').addEventListener('click', (e) => {
  if (e.target.classList.contains('starter')) askRepositoryQuestion(e.target.textContent);
});
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeInsightTab = btn.dataset.tab;
    renderInsightTab();
  });
});

loadBitbucketStatus();
