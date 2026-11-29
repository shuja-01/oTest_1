// Mode tab switching
document.querySelectorAll('#loadModeTabs .tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#loadModeTabs .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const mode = btn.dataset.mode;
    document.getElementById('modePage').classList.toggle('hidden', mode !== 'page');
    document.getElementById('modeSpace').classList.toggle('hidden', mode !== 'space');
    document.getElementById('modeSearch').classList.toggle('hidden', mode !== 'search');
  });
});

// Insight tab switching
document.querySelectorAll('.insight-tabs .tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.insight-tabs .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeInsightTab = btn.dataset.itab;
    renderInsights();
  });
});

// Mode 1: Multi-URL queue
let queuedConfluenceUrls = [];

function formatShortUrlLabel(raw) {
  const str = String(raw || '').trim();
  if (/^\d+$/.test(str)) return `Page ID: ${str}`;
  try {
    const u = new URL(str);
    const title = u.searchParams.get('title');
    const spaceKey = u.searchParams.get('spaceKey');
    const pageId = u.searchParams.get('pageId');
    if (title) return `${spaceKey ? `[${spaceKey}] ` : ''}${title}`;
    if (pageId) return `Page ID: ${pageId}`;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length) return decodeURIComponent(parts[parts.length - 1].replace(/\+/g, ' '));
  } catch {
    // fallback to raw text
  }
  return str;
}

function renderQueuedUrls() {
  const box = document.getElementById('queuedUrlsBox');
  const loadBtn = document.getElementById('loadPageBtn');
  if (!queuedConfluenceUrls.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    loadBtn.textContent = '🧠 Load Page(s) into Context';
    return;
  }

  box.classList.remove('hidden');
  loadBtn.textContent = `🧠 Load ${queuedConfluenceUrls.length} Queued Page${queuedConfluenceUrls.length === 1 ? '' : 's'}`;
  box.innerHTML = queuedConfluenceUrls.map((url, idx) => `
    <div class="url-queue-item" title="${escapeHtml(url)}">
      <span class="url-queue-label">🔗 ${escapeHtml(formatShortUrlLabel(url))}</span>
      <button type="button" class="url-queue-rm" data-q-idx="${idx}" title="Remove URL">✕</button>
    </div>
  `).join('');

  box.querySelectorAll('.url-queue-rm').forEach(btn => {
    btn.addEventListener('click', () => {
      queuedConfluenceUrls.splice(Number(btn.dataset.qIdx), 1);
      renderQueuedUrls();
    });
  });
}

function enqueueInputUrls(rawText) {
  const items = String(rawText || '')
    .split(/[\r\n]+/)
    .map(s => s.trim())
    .filter(Boolean);
  let added = 0;
  for (const item of items) {
    if (!queuedConfluenceUrls.includes(item)) {
      queuedConfluenceUrls.push(item);
      added++;
    }
  }
  renderQueuedUrls();
  return added;
}

document.getElementById('queueUrlBtn').addEventListener('click', () => {
  const input = document.getElementById('pageInput');
  const val = input.value.trim();
  if (!val) {
    showToast('Paste a Confluence URL or Page ID first.', 'error');
    input.focus();
    return;
  }
  enqueueInputUrls(val);
  input.value = '';
  input.focus();
});

document.getElementById('pageInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const val = e.target.value.trim();
    if (val) {
      enqueueInputUrls(val);
      e.target.value = '';
    }
  }
});

document.getElementById('loadPageBtn').addEventListener('click', async () => {
  const input = document.getElementById('pageInput');
  const pendingVal = input.value.trim();
  if (pendingVal) {
    enqueueInputUrls(pendingVal);
    input.value = '';
  }

  if (queuedConfluenceUrls.length === 0) {
    showToast('Paste a Confluence Page URL or Page ID first.', 'error');
    input.focus();
    return;
  }

  const urlsToLoad = queuedConfluenceUrls.slice();
  await loadConfluenceByPayload({
    pageInputs: urlsToLoad,
    append: true,
    includeChildren: document.getElementById('includeChildrenCheck').checked,
    includeComments: document.getElementById('includeCommentsCheck').checked,
    includeAttachments: document.getElementById('includeAttachmentsCheck').checked
  }, document.getElementById('loadPageBtn'), '🧠 Load Page(s) into Context');

  queuedConfluenceUrls = [];
  renderQueuedUrls();
});

// Mode 2: Browse spaces & pages
document.getElementById('loadSpacesBtn').addEventListener('click', async () => {
  const btn = document.getElementById('loadSpacesBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin">⟳</span> Loading Spaces...';
  try {
    const res = await fetch('/api/confluence/spaces');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Unable to load spaces.');

    const sel = document.getElementById('spaceSelect');
    const spaces = data.spaces || [];
    if (spaces.length === 0) {
      sel.innerHTML = '<option value="">No spaces visible</option>';
      sel.disabled = true;
    } else {
      sel.innerHTML = spaces
        .map(s => `<option value="${escapeHtml(s.key)}">${escapeHtml(s.key)} - ${escapeHtml(s.name)}</option>`)
        .join('');
      sel.disabled = false;
    }
    showToast(`${spaces.length} Confluence space(s) loaded.`, 'success');
  } catch (err) {
    showToast(err.message || 'Unable to load spaces.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Load Accessible Spaces';
  }
});

function getSelectedSpaceKey() {
  return document.getElementById('manualSpaceKey').value.trim() || document.getElementById('spaceSelect').value.trim();
}

document.getElementById('listSpacePagesBtn').addEventListener('click', async () => {
  const spaceKey = getSelectedSpaceKey();
  if (!spaceKey) {
    showToast('Select a space or enter a Space Key first.', 'error');
    return;
  }
  const btn = document.getElementById('listSpacePagesBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin">⟳</span> Listing...';
  try {
    const res = await fetch(`/api/confluence/pages?spaceKey=${encodeURIComponent(spaceKey)}&limit=50`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Unable to list pages.');

    const sel = document.getElementById('spacePageSelect');
    const pages = data.pages || [];
    sel.innerHTML = `<option value="">All top pages in ${escapeHtml(spaceKey)}</option>` +
      pages.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)} (v${p.version})</option>`).join('');
    sel.disabled = false;
    showToast(`Found ${pages.length} page(s) in space ${spaceKey}.`, 'success');
  } catch (err) {
    showToast(err.message || 'Unable to list space pages.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'List Space Pages';
  }
});

document.getElementById('loadSpaceBtn').addEventListener('click', () => {
  const spaceKey = getSelectedSpaceKey();
  const selectedPageId = document.getElementById('spacePageSelect').value.trim();
  const maxPages = Number(document.getElementById('spaceMaxPages').value) || 10;

  if (!spaceKey && !selectedPageId) {
    showToast('Select a Space or enter a Space Key first.', 'error');
    return;
  }

  const payload = selectedPageId
    ? { pageId: selectedPageId, append: true, includeChildren: true, includeComments: true, includeAttachments: true }
    : { spaceKey, append: true, maxPages, includeComments: false, includeAttachments: true };

  loadConfluenceByPayload(payload, document.getElementById('loadSpaceBtn'), '➕ Add Space / Selected Page');
});

// Mode 3: Search / Jira Key
document.getElementById('searchConfluenceBtn').addEventListener('click', async () => {
  const mode = document.getElementById('searchModeSelect').value;
  const q = document.getElementById('searchQueryInput').value.trim();
  const spaceKey = document.getElementById('searchSpaceKey').value.trim();

  if (!q && mode !== 'recent' && mode !== 'myPages') {
    showToast('Enter a search phrase or Jira issue key.', 'error');
    return;
  }

  const btn = document.getElementById('searchConfluenceBtn');
  const box = document.getElementById('searchResultsBox');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin">⟳</span> Searching...';

  try {
    const params = new URLSearchParams({ mode, q, spaceKey, limit: '25' });
    const res = await fetch(`/api/confluence/search?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Confluence search failed.');

    const pages = data.pages || [];
    box.classList.remove('hidden');
    if (pages.length === 0) {
      box.innerHTML = '<div style="padding:14px;text-align:center;font-size:12px;color:var(--slate500)">No matching Confluence pages found.</div>';
      return;
    }

    box.innerHTML = pages.map(p => `
      <div class="search-item">
        <div>
          <div class="search-item-title">${escapeHtml(p.title)}</div>
          <div class="search-item-meta">${escapeHtml(p.spaceKey)} • ID: ${escapeHtml(p.id)} • v${p.version}${p.lastUpdatedBy ? ` • ${escapeHtml(p.lastUpdatedBy)}` : ''}</div>
        </div>
        <button class="btn sm primary" data-load-page="${escapeHtml(p.id)}">+ Add</button>
      </div>
    `).join('');

    box.querySelectorAll('[data-load-page]').forEach(loadBtn => {
      loadBtn.addEventListener('click', () => {
        loadConfluenceByPayload({
          pageId: loadBtn.dataset.loadPage,
          append: true,
          includeChildren: true,
          includeComments: true,
          includeAttachments: true
        }, loadBtn, '+ Add');
      });
    });
  } catch (err) {
    showToast(err.message || 'Search failed.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🔍 Search Confluence';
  }
});
