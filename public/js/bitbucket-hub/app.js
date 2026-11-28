async function loadBitbucketStatus() {
  try {
    const response = await fetch('/api/bitbucket/status');
    const data = await response.json();
    renderStatus(data);
  } catch {
    const status = document.getElementById('repositoryStatus');
    status.className = 'status error';
    status.textContent = 'Unable to load repository status.';
  }
}

async function loadBranchesForSelection() {
  const { projectKey, repoSlug } = getSelectedRepoCoords();
  const branchSelect = document.getElementById('branchSelect');
  if (!projectKey || !repoSlug) {
    branchSelect.innerHTML = '<option value="">Default branch</option>';
    branchSelect.disabled = true;
    return;
  }

  branchSelect.disabled = true;
  branchSelect.innerHTML = '<option value="">Loading branches...</option>';

  try {
    const response = await fetch(
      `/api/bitbucket/branches?projectKey=${encodeURIComponent(projectKey)}&repoSlug=${encodeURIComponent(repoSlug)}`
    );
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to load branches.');
    }

    const branches = data.branches || [];
    if (branches.length === 0) {
      branchSelect.innerHTML = '<option value="">Default branch</option>';
    } else {
      branchSelect.innerHTML = branches
        .map(b => `<option value="${escapeHtml(b.name)}"${b.name === data.defaultBranch ? ' selected' : ''}>${escapeHtml(b.name)}${b.isDefault ? ' (default)' : ''}</option>`)
        .join('');
    }
    branchSelect.disabled = false;
  } catch {
    branchSelect.innerHTML = '<option value="">Default branch</option>';
    branchSelect.disabled = false;
  }
}

document.getElementById('loadRepositoriesBtn').addEventListener('click', async () => {
  const btn = document.getElementById('loadRepositoriesBtn');
  const status = document.getElementById('repositoryStatus');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Loading...';

  try {
    const response = await fetch('/api/bitbucket/repos');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load repositories.');

    const select = document.getElementById('repositorySelect');
    if (!data.repositories || data.repositories.length === 0) {
      select.innerHTML = '<option value="">No repositories visible</option>';
      select.disabled = true;
      status.className = 'status';
      status.textContent = 'No repositories returned. You can enter Project Key and Repository Slug directly above.';
      return;
    }

    select.innerHTML = data.repositories
      .map(repo => `<option value="${escapeHtml(repo.project)}::${escapeHtml(repo.slug)}">${escapeHtml(repo.project)} - ${escapeHtml(repo.name)}</option>`)
      .join('');

    select.disabled = false;
    status.className = 'status';
    status.textContent = `${data.count} repositories loaded. Select a repository and click "Load Repository Knowledge".`;

    await loadBranchesForSelection();
  } catch (err) {
    status.className = 'status error';
    status.textContent = err.message || 'Unable to load repositories.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Load Repositories';
  }
});

document.getElementById('repositorySelect').addEventListener('change', loadBranchesForSelection);

document.getElementById('loadRepositoryKnowledgeBtn').addEventListener('click', async () => {
  const btn = document.getElementById('loadRepositoryKnowledgeBtn');
  const status = document.getElementById('repositoryStatus');
  const { projectKey, repoSlug } = getSelectedRepoCoords();
  const branch = document.getElementById('branchSelect').value.trim();
  const maxFiles = Number(document.getElementById('maxFilesSelect').value) || 30;

  if (!projectKey || !repoSlug) {
    status.className = 'status error';
    status.textContent = 'Please select a repository from the dropdown or enter Project Key and Repository Slug.';
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Indexing Repository...';
  status.className = 'status';
  status.textContent = `Fetching files, branches, commits, and pull requests for ${projectKey}/${repoSlug}...`;

  try {
    const response = await fetch('/api/bitbucket/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectKey, repoSlug, branch, maxFiles })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to load repository knowledge.');

    renderStatus(data);

    const messages = document.getElementById('chatMessages');
    messages.innerHTML = `
      <div class="msg-assistant">
        <strong>Assistant:</strong><br>
        Loaded repository <strong>${escapeHtml(data.repository)}</strong> (branch: <strong>${escapeHtml(data.branch || 'default')}</strong>) with
        <strong>${data.totalFiles}</strong> source files, <strong>${data.totalCommits}</strong> recent commits, and <strong>${data.totalPullRequests}</strong> pull requests.
        Ask me anything about its code, architecture, commits, or PRs!
      </div>
    `;
  } catch (err) {
    status.className = 'status error';
    status.textContent = err.message || 'Failed to load repository knowledge.';
  } finally {
    btn.disabled = false;
    btn.textContent = '🧠 Load Repository Knowledge';
  }
});

document.getElementById('resetBitbucketBtn').addEventListener('click', async () => {
  try {
    await fetch('/api/bitbucket/reset', { method: 'POST' });
    document.getElementById('chatMessages').innerHTML =
      '<div style="color:#64748b">Repository context cleared. Load a repository to start a new session.</div>';
    await loadBitbucketStatus();
  } catch {
    alert('Failed to reset repository context.');
  }
});

async function askRepositoryQuestion(prefill) {
  const input = document.getElementById('repositoryQuestion');
  const question = (prefill || input.value).trim();
  if (!question) return;

  const messages = document.getElementById('chatMessages');
  const askBtn = document.getElementById('askRepositoryBtn');

  messages.innerHTML += `<div class="msg-user">${escapeHtml(question)}</div>`;
  input.value = '';

  const loadingEl = document.createElement('div');
  loadingEl.className = 'msg-assistant';
  loadingEl.innerHTML = '<span class="spin"></span> Analyzing repository knowledge...';
  messages.appendChild(loadingEl);
  messages.scrollTop = messages.scrollHeight;
  askBtn.disabled = true;

  try {
    const response = await fetch('/api/bitbucket/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question })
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
    messages.innerHTML += `<div class="msg-error">${escapeHtml(err.message || 'Error contacting Bitbucket assistant.')}</div>`;
    messages.scrollTop = messages.scrollHeight;
  } finally {
    askBtn.disabled = false;
  }
}

document.getElementById('askRepositoryBtn').addEventListener('click', () => askRepositoryQuestion());

document.getElementById('repositoryQuestion').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    askRepositoryQuestion();
  }
});

document.getElementById('starterPrompts').addEventListener('click', (e) => {
  if (e.target.classList.contains('starter')) {
    askRepositoryQuestion(e.target.textContent);
  }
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
