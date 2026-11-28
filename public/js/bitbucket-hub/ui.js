let currentRepoStatus = null;
let activeInsightTab = 'files';
let inspectedRepoId = '';
let queuedRepoUrls = [];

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
  html = html.replace(/^### (.*)$/gm, '<div class="ai-section-title">$1</div>');
  html = html.replace(/^## (.*)$/gm, '<div class="ai-section-title">$1</div>');
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
  html = html.replace(/^- (.*)$/gm, '<div class="ai-bullet">• $1</div>');
  html = html.replace(/\n/g, '<br>');
  return html;
}

function setSessionIndicator(ok, text) {
  document.getElementById('sessionDot').classList.toggle('ok', Boolean(ok));
  document.getElementById('sessionText').textContent = text;
}

function getSelectedRepoCoords() {
  const manualProject = document.getElementById('manualProjectKey').value.trim();
  const manualSlug = document.getElementById('manualRepoSlug').value.trim();
  if (manualProject && manualSlug) {
    return { projectKey: manualProject, repoSlug: manualSlug };
  }
  const selectVal = document.getElementById('repositorySelect').value;
  if (selectVal && selectVal.includes('::')) {
    const [projectKey, repoSlug] = selectVal.split('::');
    return { projectKey, repoSlug };
  }
  return { projectKey: '', repoSlug: '' };
}

function renderUrlQueue() {
  const box = document.getElementById('urlQueueList');
  const clearBtn = document.getElementById('clearQueueBtn');
  if (!queuedRepoUrls.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    clearBtn.classList.add('hidden');
    return;
  }

  clearBtn.classList.remove('hidden');
  box.classList.remove('hidden');
  box.innerHTML = queuedRepoUrls
    .map((item, idx) => `
      <span class="queue-chip" title="${escapeHtml(item.sourceUrl)}">
        <span>📦 ${escapeHtml(item.projectKey)}/${escapeHtml(item.repoSlug)}${item.branch ? ` (${escapeHtml(item.branch)})` : ''}</span>
        <button type="button" data-remove-queue="${idx}" aria-label="Remove">×</button>
      </span>
    `)
    .join('');

  box.querySelectorAll('[data-remove-queue]').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = Number(btn.dataset.removeQueue);
      queuedRepoUrls.splice(i, 1);
      renderUrlQueue();
    });
  });
}

function getInspectedDataSource() {
  if (!currentRepoStatus || !currentRepoStatus.loaded) return null;
  if (inspectedRepoId) {
    const match = (currentRepoStatus.repositories || []).find(r => r.id === inspectedRepoId);
    if (match) return match;
  }
  return currentRepoStatus;
}

function renderInsightTab() {
  const listEl = document.getElementById('insightList');
  const src = getInspectedDataSource();
  if (!src) {
    listEl.innerHTML = '<div class="muted">No repository data loaded.</div>';
    return;
  }

  if (activeInsightTab === 'files') {
    const files = src.files || [];
    listEl.innerHTML = files.length
      ? files.map(f => `<div class="insight-item"><span><code>${escapeHtml(f.path)}</code></span><span class="badge">${f.size} chars</span></div>`).join('')
      : '<div class="muted">No files indexed.</div>';
    return;
  }

  if (activeInsightTab === 'commits') {
    const commits = src.commits || [];
    listEl.innerHTML = commits.length
      ? commits.map(c => `<div class="insight-item"><div><strong>${escapeHtml(c.displayId)}</strong>${c.repository && !inspectedRepoId ? ` <span class="badge">${escapeHtml(c.repository)}</span>` : ''} — ${escapeHtml((c.message || '').split('\n')[0])}<div class="muted">${escapeHtml(c.author)}</div></div><span class="badge">${escapeHtml((c.authorTimestamp || '').slice(0, 10))}</span></div>`).join('')
      : '<div class="muted">No commits loaded.</div>';
    return;
  }

  if (activeInsightTab === 'prs') {
    const prs = src.pullRequests || [];
    listEl.innerHTML = prs.length
      ? prs.map(pr => {
          const stateClass = String(pr.state || '').toLowerCase();
          return `<div class="insight-item"><div><strong>#${escapeHtml(pr.id)}</strong>${pr.repository && !inspectedRepoId ? ` <span class="badge">${escapeHtml(pr.repository)}</span>` : ''} ${escapeHtml(pr.title)}<div class="muted">${escapeHtml(pr.author)} • ${escapeHtml(pr.fromBranch)} → ${escapeHtml(pr.toBranch)}</div></div><span class="badge ${stateClass}">${escapeHtml(pr.state)}</span></div>`;
        }).join('')
      : '<div class="muted">No pull requests found.</div>';
    return;
  }

  if (activeInsightTab === 'branches') {
    const branches = src.branches || [];
    listEl.innerHTML = branches.length
      ? branches.map(b => `<div class="insight-item"><span><strong>${escapeHtml(b.name)}</strong>${b.repository && !inspectedRepoId ? ` <span class="badge">${escapeHtml(b.repository)}</span>` : ''}</span><span class="badge">${b.isDefault ? 'default' : escapeHtml((b.latestCommit || '').slice(0, 8))}</span></div>`).join('')
      : '<div class="muted">No branches loaded.</div>';
  }
}

function renderLoadedReposList(repos, callbacks = {}) {
  const container = document.getElementById('loadedReposList');
  if (!Array.isArray(repos) || repos.length === 0) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  container.classList.remove('hidden');
  container.innerHTML = repos
    .map(r => `
      <div class="repo-card-item ${r.enabled ? '' : 'disabled'} ${inspectedRepoId === r.id ? 'selected-inspect' : ''}">
        <div class="repo-card-top">
          <label class="repo-check-label" title="Include or exclude ${escapeHtml(r.repository)} in AI Q&A">
            <input type="checkbox" data-toggle-repo="${escapeHtml(r.id)}" ${r.enabled ? 'checked' : ''}>
            <span>📦 ${escapeHtml(r.repository)}</span>
          </label>
          <span class="badge" title="${escapeHtml(r.branch || 'default')}">${escapeHtml(r.branch || 'default')}</span>
        </div>
        <div class="repo-card-meta">
          <span>${r.totalFiles} files</span> •
          <span>${r.totalChunks} chunks</span> •
          <span>${r.totalCommits} commits</span> •
          <span>${r.totalPullRequests} PRs</span>
        </div>
        <div class="repo-card-actions">
          <button type="button" class="btn-xs" data-inspect-repo="${escapeHtml(r.id)}">${inspectedRepoId === r.id ? '✓ Inspecting' : '👁 Inspect'}</button>
          <button type="button" class="btn-xs diagram" data-diagram-repo="${escapeHtml(r.id)}">🔀 Diagram</button>
          <button type="button" class="btn-xs danger" data-remove-repo="${escapeHtml(r.id)}">✕ Remove</button>
        </div>
      </div>
    `)
    .join('');

  container.querySelectorAll('[data-toggle-repo]').forEach(cb => {
    cb.addEventListener('change', () => callbacks.onToggle?.(cb.dataset.toggleRepo, cb.checked));
  });
  container.querySelectorAll('[data-inspect-repo]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.inspectRepo;
      inspectedRepoId = inspectedRepoId === id ? '' : id;
      const sel = document.getElementById('inspectRepoFilter');
      if (sel) sel.value = inspectedRepoId;
      renderLoadedReposList(repos, callbacks);
      renderInsightTab();
    });
  });
  container.querySelectorAll('[data-diagram-repo]').forEach(btn => {
    btn.addEventListener('click', () => {
      window.location.href = `/bitbucket-diagram.html?repo=${encodeURIComponent(btn.dataset.diagramRepo)}`;
    });
  });
  container.querySelectorAll('[data-remove-repo]').forEach(btn => {
    btn.addEventListener('click', () => callbacks.onRemove?.(btn.dataset.removeRepo));
  });
}

function syncRepoDropdowns(repos) {
  const inspectSel = document.getElementById('inspectRepoFilter');
  const chatSel = document.getElementById('chatRepoScope');
  if (!repos || repos.length <= 1) {
    inspectSel.classList.add('hidden');
    chatSel.classList.add('hidden');
    inspectedRepoId = '';
    chatSel.value = '';
    return;
  }

  inspectSel.classList.remove('hidden');
  inspectSel.innerHTML =
    `<option value="">Inspect: All Loaded (${repos.length})</option>` +
    repos.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.repository)} (${r.totalFiles} files)</option>`).join('');
  if (repos.some(r => r.id === inspectedRepoId)) inspectSel.value = inspectedRepoId;
  else inspectedRepoId = '';

  const prevChat = chatSel.value;
  chatSel.classList.remove('hidden');
  chatSel.innerHTML =
    `<option value="">Scope: All Active Repos (${repos.filter(r => r.enabled).length})</option>` +
    repos.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.repository)}${r.enabled ? '' : ' (excluded)'}</option>`).join('');
  if (repos.some(r => r.id === prevChat)) chatSel.value = prevChat;
}

function renderStatus(data, callbacks = {}) {
  currentRepoStatus = data;

  if (data.connected) {
    setSessionIndicator(true, `Session active (${data.username || 'Jira user'})`);
  } else {
    setSessionIndicator(false, 'Not connected — Login on Jira Hub first');
  }

  const status = document.getElementById('repositoryStatus');
  const metrics = document.getElementById('repoMetrics');
  const insights = document.getElementById('repoInsightsPanel');
  const flowBtn = document.getElementById('openFlowDiagramBtn');
  const statusFlowBtn = document.getElementById('statusFlowDiagramBtn');
  const repos = Array.isArray(data.repositories) ? data.repositories : [];

  syncRepoDropdowns(repos);
  renderLoadedReposList(repos, callbacks);

  if (!data.loaded) {
    status.className = 'status';
    status.textContent = data.connected
      ? 'Session active. Paste Bitbucket repo URL(s) above or click "Load Repositories List" to index one or more repos.'
      : 'Not connected. Please go to Jira Hub and connect first, then return here.';
    metrics.classList.add('hidden');
    insights.classList.add('hidden');
    if (flowBtn) flowBtn.classList.add('hidden');
    if (statusFlowBtn) statusFlowBtn.classList.add('hidden');
    return;
  }

  const totalReposCount = data.totalRepositories || 1;
  status.className = 'status success';
  status.innerHTML = `
    <strong>${totalReposCount} ${totalReposCount === 1 ? 'Repository' : 'Repositories'} Loaded (${data.activeRepositories ?? totalReposCount} Active)</strong><br>
    Active Scope: <strong>${escapeHtml(data.repository)}</strong> &nbsp;|&nbsp;
    Indexed Files: ${data.totalFiles} &nbsp;|&nbsp; Chunks: ${data.totalChunks}
  `;

  document.getElementById('metricRepos').textContent = `${data.activeRepositories ?? repos.length}/${data.totalRepositories ?? repos.length}`;
  document.getElementById('metricFiles').textContent = data.totalFiles || 0;
  document.getElementById('metricChunks').textContent = data.totalChunks || 0;
  document.getElementById('metricCommits').textContent = data.totalCommits || 0;
  document.getElementById('metricPRs').textContent = data.totalPullRequests || 0;

  metrics.classList.remove('hidden');
  insights.classList.remove('hidden');
  if (flowBtn) flowBtn.classList.remove('hidden');
  if (statusFlowBtn) statusFlowBtn.classList.remove('hidden');
  renderInsightTab();
}
