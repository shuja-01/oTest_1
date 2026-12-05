const repoCardCallbacks = {
  onToggle: async (repository, enabled) => {
    try {
      const res = await fetch('/api/bitbucket/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repository, enabled })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Toggle failed.');
      renderStatus(data, repoCardCallbacks);
    } catch (err) {
      alert(err.message || 'Failed to toggle repository.');
    }
  },
  onRemove: async (repository) => {
    try {
      const res = await fetch('/api/bitbucket/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repository })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Remove failed.');
      renderStatus(data, repoCardCallbacks);
    } catch (err) {
      alert(err.message || 'Failed to remove repository.');
    }
  }
};

async function loadBitbucketStatus() {
  try {
    const response = await fetch('/api/bitbucket/status');
    const data = await response.json();
    renderStatus(data, repoCardCallbacks);
  } catch {
    const status = document.getElementById('repositoryStatus');
    status.className = 'status error';
    status.textContent = 'Unable to load repository status.';
  }
}

async function parseAndQueueUrlInput() {
  const inputEl = document.getElementById('repoUrlInput');
  const raw = inputEl.value.trim();
  const status = document.getElementById('repositoryStatus');
  if (!raw) return { added: 0, errors: [] };

  const res = await fetch('/api/bitbucket/parse-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoUrls: raw })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not parse Bitbucket URL.');

  let added = 0;
  for (const r of data.repos || []) {
    const key = `${r.projectKey.toLowerCase()}/${r.repoSlug.toLowerCase()}`;
    const exists = queuedRepoUrls.some(q => `${q.projectKey.toLowerCase()}/${q.repoSlug.toLowerCase()}` === key);
    if (!exists) {
      queuedRepoUrls.push(r);
      added += 1;
    }
  }

  renderUrlQueue();
  if ((data.errors || []).length > 0) {
    status.className = 'status error';
    status.textContent = data.errors.map(e => e.error).join(' | ');
  } else if (added > 0) {
    inputEl.value = '';
    status.className = 'status';
    status.textContent = `Queued ${queuedRepoUrls.length} repository URL(s). Click "Load URL(s) into Library" to index them.`;
  }
  return { added, errors: data.errors || [] };
}

document.getElementById('addRepoUrlBtn').addEventListener('click', async () => {
  try {
    const raw = document.getElementById('repoUrlInput').value.trim();
    if (!raw) {
      const status = document.getElementById('repositoryStatus');
      status.className = 'status error';
      status.textContent = 'Paste a Bitbucket repository URL first.';
      return;
    }
    await parseAndQueueUrlInput();
  } catch (err) {
    const status = document.getElementById('repositoryStatus');
    status.className = 'status error';
    status.textContent = err.message || 'Invalid Bitbucket URL.';
  }
});

document.getElementById('clearQueueBtn').addEventListener('click', () => {
  queuedRepoUrls = [];
  renderUrlQueue();
});

document.getElementById('loadRepoUrlsBtn').addEventListener('click', async () => {
  const btn = document.getElementById('loadRepoUrlsBtn');
  const status = document.getElementById('repositoryStatus');
  const rawMax = document.getElementById('maxFilesSelect').value;
  const maxFiles = rawMax === 'all' ? 'all' : (Number(rawMax) || 30);

  try {
    if (document.getElementById('repoUrlInput').value.trim()) {
      await parseAndQueueUrlInput();
    }
    if (queuedRepoUrls.length === 0) {
      status.className = 'status error';
      status.textContent = 'Paste one or more valid Bitbucket repository URLs first.';
      return;
    }

    btn.disabled = true;
    btn.innerHTML = `<span class="spin"></span> Loading ${queuedRepoUrls.length} Repo(s)...`;
    status.className = 'status';
    status.textContent = `Indexing ${queuedRepoUrls.length} Bitbucket repository(ies) from URL...`;

    const res = await fetch('/api/bitbucket/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repos: queuedRepoUrls,
        maxFiles,
        append: true
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load repositories from URL.');

    queuedRepoUrls = [];
    renderUrlQueue();
    renderStatus(data, repoCardCallbacks);

    const loadedSummary = (data.loadedRepos || [])
      .map(r => `<strong>${escapeHtml(r.repository)}</strong> (${escapeHtml(r.branch || 'default')}, ${r.totalFiles} files)`)
      .join(', ');
    const errNote = (data.errors || []).length
      ? `<br><span style="color:#b91c1c">Skipped ${data.errors.length}: ${escapeHtml(data.errors.map(e => `${e.repository || e.input}: ${e.error}`).join('; '))}</span>`
      : '';

    const messages = document.getElementById('chatMessages');
    messages.innerHTML += `
      <div class="msg-assistant">
        <strong>Assistant:</strong><br>
        Added ${loadedSummary} to your Bitbucket library. Total active repositories: <strong>${data.activeRepositories}</strong> (${data.totalFiles} indexed files).${errNote}
      </div>
    `;
    messages.scrollTop = messages.scrollHeight;
  } catch (err) {
    status.className = 'status error';
    status.textContent = err.message || 'Failed to load repository URL(s).';
  } finally {
    btn.disabled = false;
    btn.textContent = '🔗 Load URL(s) into Library';
  }
});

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
    if (!response.ok) throw new Error(data.error || 'Failed to load branches.');

    const branches = data.branches || [];
    branchSelect.innerHTML = branches.length === 0
      ? '<option value="">Default branch</option>'
      : branches.map(b => `<option value="${escapeHtml(b.name)}"${b.name === data.defaultBranch ? ' selected' : ''}>${escapeHtml(b.name)}${b.isDefault ? ' (default)' : ''}</option>`).join('');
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
      status.textContent = 'No repositories returned. Paste a Bitbucket URL or enter Project Key & Slug directly above.';
      return;
    }

    select.innerHTML = data.repositories
      .map(repo => `<option value="${escapeHtml(repo.project)}::${escapeHtml(repo.slug)}">${escapeHtml(repo.project)} - ${escapeHtml(repo.name)}</option>`)
      .join('');
    select.disabled = false;
    status.className = 'status';
    status.textContent = `${data.count} repositories available. Pick any repository and click "Add & Index Selected Repo" (you can add multiple).`;
    await loadBranchesForSelection();
  } catch (err) {
    status.className = 'status error';
    status.textContent = err.message || 'Unable to load repositories.';
  } finally {
    btn.disabled = false;
    btn.textContent = '📂 Load Repositories List';
  }
});

document.getElementById('repositorySelect').addEventListener('change', loadBranchesForSelection);

document.getElementById('loadRepositoryKnowledgeBtn').addEventListener('click', async () => {
  const btn = document.getElementById('loadRepositoryKnowledgeBtn');
  const status = document.getElementById('repositoryStatus');
  const { projectKey, repoSlug } = getSelectedRepoCoords();
  const branch = document.getElementById('branchSelect').value.trim();
  const rawMax = document.getElementById('maxFilesSelect').value;
  const maxFiles = rawMax === 'all' ? 'all' : (Number(rawMax) || 30);

  if (!projectKey || !repoSlug) {
    status.className = 'status error';
    status.textContent = 'Select a repository, enter Project Key & Slug, or paste a Bitbucket URL above.';
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Indexing Repo...';
  status.className = 'status';
  status.textContent = `Fetching files, branches, commits, and pull requests for ${projectKey}/${repoSlug}...`;

  try {
    const response = await fetch('/api/bitbucket/load', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectKey, repoSlug, branch, maxFiles, append: true })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Failed to load repository knowledge.');

    renderStatus(data, repoCardCallbacks);
    const addedInfo = data.loadedRepos?.[0];
    const messages = document.getElementById('chatMessages');
    messages.innerHTML += `
      <div class="msg-assistant">
        <strong>Assistant:</strong><br>
        Added repository <strong>${escapeHtml(addedInfo?.repository || `${projectKey}/${repoSlug}`)}</strong> (branch: <strong>${escapeHtml(addedInfo?.branch || branch || 'default')}</strong>, <strong>${addedInfo?.totalFiles ?? data.totalFiles}</strong> files).
        Active library now has <strong>${data.activeRepositories}</strong> repo(s) and <strong>${data.totalFiles}</strong> indexed files.
      </div>
    `;
    messages.scrollTop = messages.scrollHeight;
  } catch (err) {
    status.className = 'status error';
    status.textContent = err.message || 'Failed to load repository knowledge.';
  } finally {
    btn.disabled = false;
    btn.textContent = '➕ Add & Index Selected Repo';
  }
});

document.getElementById('resetBitbucketBtn').addEventListener('click', async () => {
  if (typeof bbChatQueue !== 'undefined') bbChatQueue.stopAll();
  try {
    await fetch('/api/bitbucket/reset', { method: 'POST' });
    inspectedRepoId = '';
    document.getElementById('chatMessages').innerHTML =
      '<div style="color:#64748b">All repositories cleared. Load one or more repositories via URL or dropdown to start a new session.</div>';
    await loadBitbucketStatus();
  } catch {
    alert('Failed to reset repository context.');
  }
});

document.getElementById('inspectRepoFilter').addEventListener('change', (e) => {
  inspectedRepoId = e.target.value;
  renderLoadedReposList(currentRepoStatus?.repositories || [], repoCardCallbacks);
  renderInsightTab();
});
