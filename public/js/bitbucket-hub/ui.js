let currentRepoStatus = null;
let activeInsightTab = 'files';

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

function renderInsightTab() {
  const listEl = document.getElementById('insightList');
  if (!currentRepoStatus || !currentRepoStatus.loaded) {
    listEl.innerHTML = '<div class="muted">No repository data loaded.</div>';
    return;
  }

  if (activeInsightTab === 'files') {
    const files = currentRepoStatus.files || [];
    listEl.innerHTML = files.length
      ? files.map(f => `<div class="insight-item"><span><code>${escapeHtml(f.path)}</code></span><span class="badge">${f.size} chars</span></div>`).join('')
      : '<div class="muted">No files indexed.</div>';
    return;
  }

  if (activeInsightTab === 'commits') {
    const commits = currentRepoStatus.commits || [];
    listEl.innerHTML = commits.length
      ? commits.map(c => `<div class="insight-item"><div><strong>${escapeHtml(c.displayId)}</strong> — ${escapeHtml((c.message || '').split('\n')[0])}<div class="muted">${escapeHtml(c.author)}</div></div><span class="badge">${escapeHtml((c.authorTimestamp || '').slice(0, 10))}</span></div>`).join('')
      : '<div class="muted">No commits loaded.</div>';
    return;
  }

  if (activeInsightTab === 'prs') {
    const prs = currentRepoStatus.pullRequests || [];
    listEl.innerHTML = prs.length
      ? prs.map(pr => {
          const stateClass = String(pr.state || '').toLowerCase();
          return `<div class="insight-item"><div><strong>#${escapeHtml(pr.id)}</strong> ${escapeHtml(pr.title)}<div class="muted">${escapeHtml(pr.author)} • ${escapeHtml(pr.fromBranch)} → ${escapeHtml(pr.toBranch)}</div></div><span class="badge ${stateClass}">${escapeHtml(pr.state)}</span></div>`;
        }).join('')
      : '<div class="muted">No pull requests found.</div>';
    return;
  }

  if (activeInsightTab === 'branches') {
    const branches = currentRepoStatus.branches || [];
    listEl.innerHTML = branches.length
      ? branches.map(b => `<div class="insight-item"><span><strong>${escapeHtml(b.name)}</strong></span><span class="badge">${b.isDefault ? 'default' : escapeHtml((b.latestCommit || '').slice(0, 8))}</span></div>`).join('')
      : '<div class="muted">No branches loaded.</div>';
  }
}

function renderStatus(data) {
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

  if (!data.loaded) {
    status.className = 'status';
    status.textContent = data.connected
      ? 'Session active. Click "Load Repositories" or enter Project Key & Slug, then click "Load Repository Knowledge".'
      : 'Not connected. Please go to Jira Hub and connect first, then return here.';
    metrics.classList.add('hidden');
    insights.classList.add('hidden');
    if (flowBtn) flowBtn.classList.add('hidden');
    if (statusFlowBtn) statusFlowBtn.classList.add('hidden');
    return;
  }

  status.className = 'status success';
  status.innerHTML = `
    <strong>Repository Loaded</strong><br>
    Repository: <strong>${escapeHtml(data.repository)}</strong> &nbsp;|&nbsp;
    Branch: <strong>${escapeHtml(data.branch || 'default')}</strong><br>
    Indexed Files: ${data.totalFiles} &nbsp;|&nbsp; Chunks: ${data.totalChunks} &nbsp;|&nbsp;
    Loaded At: ${escapeHtml(data.loadedAt || '')}
  `;

  document.getElementById('metricFiles').textContent = data.totalFiles || 0;
  document.getElementById('metricChunks').textContent = data.totalChunks || 0;
  document.getElementById('metricBranches').textContent = data.totalBranches || 0;
  document.getElementById('metricCommits').textContent = data.totalCommits || 0;
  document.getElementById('metricPRs').textContent = data.totalPullRequests || 0;

  metrics.classList.remove('hidden');
  insights.classList.remove('hidden');
  if (flowBtn) flowBtn.classList.remove('hidden');
  if (statusFlowBtn) statusFlowBtn.classList.remove('hidden');
  renderInsightTab();
}
