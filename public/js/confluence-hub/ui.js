let currentStatus = null;
let activeInsightTab = 'pages';
let toastTimer = null;

function showToast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 3400);
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMarkdown(text) {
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

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function appendMessage({ role, text, sources = [], isError = false }) {
  const empty = document.getElementById('emptyChatState');
  if (empty) empty.remove();

  const messages = document.getElementById('chatMessages');
  const row = document.createElement('div');
  row.className = `msg-row ${role}`;
  const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const sourcesHtml = Array.isArray(sources) && sources.length > 0
    ? sources.map((s, idx) => `
        <div class="source-card">
          <strong>Source ${s.sourceId || idx + 1}: ${escapeHtml(s.title || s.sourceType || 'Page Excerpt')}</strong><br>
          ${escapeHtml(s.preview || '')}
        </div>
      `).join('')
    : '';

  const copyBtnHtml = role === 'assistant' && !isError
    ? '<button class="copy-btn" type="button">Copy</button>'
    : '';

  row.innerHTML = `
    <div class="msg-bubble ${isError ? 'error-bubble' : ''}">
      <div>${role === 'user' ? escapeHtml(text) : formatMarkdown(text)}</div>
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
      copyBtn.textContent = 'Copied ✓';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
    });
  }

  messages.appendChild(row);
  messages.scrollTop = messages.scrollHeight;
}

function renderInsights() {
  const listEl = document.getElementById('insightList');
  if (!currentStatus || !currentStatus.loaded) {
    listEl.innerHTML = '<div class="muted">No Confluence data loaded.</div>';
    return;
  }

  if (activeInsightTab === 'pages') {
    const pages = currentStatus.pages || [];
    listEl.innerHTML = pages.length
      ? pages.map(p => {
          const enabled = p.enabled !== false;
          return `
            <div class="insight-item" style="align-items:flex-start;opacity:${enabled ? '1' : '0.58'}">
              <div style="display:flex;align-items:flex-start;gap:8px;flex:1;min-width:0">
                <input type="checkbox" class="conf-page-toggle" data-page-id="${escapeHtml(p.id)}" ${enabled ? 'checked' : ''} style="margin-top:3px;accent-color:#2563eb;cursor:pointer" title="Include/exclude this page in AI Q&A" />
                <div style="min-width:0;flex:1;overflow-wrap:anywhere">
                  <strong>${escapeHtml(p.title)}</strong>
                  <div class="muted" style="font-size:11px;margin-top:2px">${escapeHtml(p.spaceKey || '')} • ID: ${escapeHtml(p.id)} • v${p.version} • ${(p.charCount || 0).toLocaleString()} chars</div>
                </div>
              </div>
              <button type="button" class="conf-page-remove" data-remove-page="${escapeHtml(p.id)}" style="border:0;background:transparent;color:#94a3b8;font-weight:700;padding:2px 6px;border-radius:6px;cursor:pointer" title="Remove this page from memory">✕</button>
            </div>
          `;
        }).join('')
      : '<div class="muted">No pages loaded.</div>';

    listEl.querySelectorAll('.conf-page-toggle').forEach(cb => {
      cb.addEventListener('change', async () => {
        try {
          const res = await fetch('/api/confluence/toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pageId: cb.dataset.pageId, enabled: cb.checked })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Toggle failed');
          renderStatus(data);
        } catch (err) {
          cb.checked = !cb.checked;
          showToast(err.message || 'Unable to toggle page.', 'error');
        }
      });
    });

    listEl.querySelectorAll('.conf-page-remove').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          const res = await fetch('/api/confluence/remove', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pageId: btn.dataset.removePage })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Remove failed');
          renderStatus(data);
          showToast('Page removed from Confluence context.', 'success');
        } catch (err) {
          showToast(err.message || 'Unable to remove page.', 'error');
        }
      });
    });
    return;
  }

  if (activeInsightTab === 'attachments') {
    const atts = currentStatus.attachments || [];
    listEl.innerHTML = atts.length
      ? atts.map(a => `
          <div class="insight-item">
            <div>
              <strong>📎 ${escapeHtml(a.title)}</strong>
              <div class="muted" style="font-size:11px;margin-top:2px">${escapeHtml(a.pageTitle || '')} • ${escapeHtml(a.mediaType || 'file')}</div>
            </div>
            <span class="pill-badge">${formatBytes(a.fileSize)}</span>
          </div>
        `).join('')
      : '<div class="muted">No attachments found on loaded pages.</div>';
    return;
  }

  if (activeInsightTab === 'comments') {
    const comments = currentStatus.comments || [];
    listEl.innerHTML = comments.length
      ? comments.map(c => `
          <div class="insight-item">
            <div>
              <strong>${escapeHtml(c.author)}</strong> <span class="muted" style="font-size:10.5px">(${escapeHtml((c.createdAt || '').slice(0, 10))})</span>
              <div style="margin-top:3px;color:var(--slate700)">${escapeHtml((c.bodyText || '').slice(0, 180))}</div>
            </div>
          </div>
        `).join('')
      : '<div class="muted">No comments found on loaded pages.</div>';
  }
}

function renderStatus(data) {
  currentStatus = data;
  const dot = document.getElementById('sessionDot');
  const txt = document.getElementById('sessionText');

  if (data.connected) {
    dot.classList.add('ok');
    txt.textContent = `Session active (${data.username || 'Jira user'})`;
  } else {
    dot.classList.remove('ok');
    txt.textContent = 'Not connected — Login on Jira Hub first';
  }

  const statusEl = document.getElementById('confluenceStatus');
  const statsGrid = document.getElementById('confStatsGrid');
  const insightsWrap = document.getElementById('insightsWrap');
  const spaceBadge = document.getElementById('loadedSpaceBadge');
  const chatSubtitle = document.getElementById('chatSubtitle');

  if (!data.loaded) {
    statusEl.className = 'status';
    statusEl.textContent = data.connected
      ? 'Session active. Paste a Confluence page URL/ID, browse a space, or run a search above.'
      : 'Not connected. Please connect to Jira on the home page first, then return here.';
    statsGrid.classList.add('hidden');
    insightsWrap.classList.add('hidden');
    spaceBadge.classList.add('hidden');
    chatSubtitle.textContent = '✓ Answers strictly grounded in loaded Confluence pages & comments';
    return;
  }

  const activePages = data.activePages ?? data.totalPages ?? 0;
  statusEl.className = 'status loaded';
  statusEl.innerHTML = `
    <strong>✓ ${activePages} of ${data.totalPages} Confluence Page(s) Active</strong><br>
    ${data.rootPageTitle && data.totalPages === 1 ? `Page: <strong>${escapeHtml(data.rootPageTitle)}</strong><br>` : ''}
    Space(s): <strong>${escapeHtml(data.spaceName || data.spaceKey || '—')}</strong>
  `;

  document.getElementById('statPages').textContent = `${activePages}/${data.totalPages || 0}`;
  document.getElementById('statChunks').textContent = data.totalChunks || 0;
  document.getElementById('statAttachments').textContent = data.totalAttachments || 0;
  document.getElementById('statComments').textContent = data.totalComments || 0;

  statsGrid.classList.remove('hidden');
  insightsWrap.classList.remove('hidden');
  if (data.spaceKey) {
    spaceBadge.textContent = data.spaceKey;
    spaceBadge.classList.remove('hidden');
  }
  chatSubtitle.textContent = `✓ Grounded across ${activePages} active Confluence page(s) (${data.totalChunks} chunks)`;
  renderInsights();
}

async function loadConfluenceStatus() {
  try {
    const res = await fetch('/api/confluence/status');
    const data = await res.json();
    renderStatus(data);
  } catch {
    const statusEl = document.getElementById('confluenceStatus');
    statusEl.className = 'status error';
    statusEl.textContent = 'Unable to load Confluence status.';
  }
}

async function loadConfluenceByPayload(payload, triggerBtn, originalLabel) {
  const statusEl = document.getElementById('confluenceStatus');
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.innerHTML = '<span class="spin">⟳</span> Loading Confluence...';
  }
  statusEl.className = 'status';
  statusEl.textContent = 'Fetching Confluence content, child pages, comments, and attachments...';

  try {
    const res = await fetch('/api/confluence/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load Confluence content.');

    renderStatus(data);
    const addedInfo = typeof data.addedCount === 'number'
      ? `Added ${data.addedCount} new page(s)${data.updatedCount ? `, updated ${data.updatedCount}` : ''} — `
      : '';
    showToast(`${addedInfo}${data.totalPages} total Confluence page(s) in memory.`, 'success');
    const failedNote = Array.isArray(data.failedInputs) && data.failedInputs.length
      ? `\n\nCould not load ${data.failedInputs.length} item(s):\n${data.failedInputs.map(f => `- ${f.input}: ${f.error}`).join('\n')}`
      : '';
    appendMessage({
      role: 'assistant',
      text: `${addedInfo}**${data.totalPages}** Confluence page(s) are now loaded in memory (${data.totalChunks} chunks, ${data.totalComments} comments, ${data.totalAttachments} attachments). You can add more Confluence URLs/spaces anytime or ask cross-page questions below!${failedNote}`
    });
  } catch (err) {
    statusEl.className = 'status error';
    statusEl.textContent = err.message || 'Failed to load Confluence content.';
    showToast(err.message || 'Load failed.', 'error');
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = originalLabel;
    }
  }
}
