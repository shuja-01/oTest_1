'use strict';

(function initIssueFinderApp() {
  const R = window.IssueFinderRenderers;
  const IMG = window.IssueFinderImage;
  const RECENT_KEY = 'kh_issue_finder_recent_v1';
  const $ = id => document.getElementById(id);

  const state = {
    connected: false,
    allPrograms: [],
    lastData: null,
    activeType: 'ALL',
    activeTier: 'all',
    sortBy: 'overall',
    subFilter: '',
    selectedKey: null,
    activeAbort: null,
    stageTimer: null
  };

  function showError(msg) {
    const el = $('errorBanner');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function updateCharCount() {
    const len = ($('queryInput')?.value || '').length;
    if ($('charCount')) $('charCount').textContent = `${len} / 2000`;
  }

  function populateProgramOptions(filterText) {
    const sel = $('programSelect');
    if (!sel) return;
    const prev = sel.value || 'ALL';
    const needle = String(filterText || '').trim().toLowerCase();
    const filtered = needle
      ? state.allPrograms.filter(p => p.toLowerCase().includes(needle))
      : state.allPrograms;
    sel.innerHTML = `<option value="ALL">All Programs / Projects (${state.allPrograms.length})</option>` +
      filtered.map(p => `<option value="${p.replace(/"/g, '&quot;')}">${p.replace(/</g, '&lt;')}</option>`).join('');
    if (prev !== 'ALL' && filtered.includes(prev)) sel.value = prev;
  }

  async function loadMetadata(refresh = false) {
    if (!state.connected) return;
    const btn = $('refreshMetaBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch(`/api/issue-finder/metadata${refresh ? '?refresh=true' : ''}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load Jira filters');
      state.allPrograms = Array.isArray(data.programProjects) ? data.programProjects : [];
      if ($('programLabel') && data.programFieldName) {
        $('programLabel').textContent = `${data.programFieldName.toUpperCase()} FILTER`;
      }
      populateProgramOptions($('programFilterInput')?.value || '');
      const typeSel = $('issueTypeSelect');
      if (typeSel) {
        const types = Array.isArray(data.issueTypes) ? data.issueTypes : [];
        typeSel.innerHTML = `<option value="ALL">All Issue Types (${types.length})</option>` +
          types.map(t => `<option value="${t.replace(/"/g, '&quot;')}">${t.replace(/</g, '&lt;')}</option>`).join('');
      }
      if ($('aiModeTag')) $('aiModeTag').textContent = data.aiEnabled ? 'HYBRID AI' : 'LEXICAL MODE';
    } catch (err) {
      showError(err.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function checkSession() {
    try {
      const res = await fetch('/api/dashboard/summary');
      const data = await res.json();
      state.connected = Boolean(data.connected);
      $('connPill')?.classList.toggle('connected', state.connected);
      if (state.connected) {
        if ($('sessionDot')) $('sessionDot').className = 'dot ok';
        if ($('sessionText')) $('sessionText').textContent = `Connected: ${data.user?.displayName || data.user?.username || 'Jira'}`;
        $('loginCard')?.classList.add('hidden');
        if ($('aiModeTag')) $('aiModeTag').textContent = data.ai?.enabled ? 'HYBRID AI' : 'LEXICAL MODE';
        await loadMetadata(false);
      } else {
        if ($('sessionDot')) $('sessionDot').className = 'dot err';
        if ($('sessionText')) $('sessionText').textContent = 'Not connected — Sign in';
        $('loginCard')?.classList.remove('hidden');
      }
    } catch {
      if ($('sessionDot')) $('sessionDot').className = 'dot err';
      if ($('sessionText')) $('sessionText').textContent = 'Session check failed';
    }
  }

  function loadRecentSearches() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(list) ? list.slice(0, 6) : [];
    } catch { return []; }
  }

  function saveRecentSearch(query) {
    const trimmed = String(query || '').trim();
    if (!trimmed) return;
    const next = [trimmed, ...loadRecentSearches().filter(x => x.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    renderRecentSearches();
  }

  function renderRecentSearches() {
    const items = loadRecentSearches();
    const wrap = $('recentWrap');
    const container = $('recentChips');
    if (!wrap || !container) return;
    wrap.classList.toggle('hidden', !items.length);
    if (!items.length) return;
    container.innerHTML = items.map(q => {
      const short = q.length > 56 ? `${q.slice(0, 56)}…` : q;
      return `<button type="button" class="chip" data-q="${q.replace(/"/g, '&quot;')}">${short.replace(/</g, '&lt;')}</button>`;
    }).join('');
    container.querySelectorAll('button[data-q]').forEach(btn => {
      btn.addEventListener('click', () => {
        $('queryInput').value = btn.dataset.q;
        updateCharCount();
        runSearch();
      });
    });
  }

  function setPipelineStage(stage, hasImage = false) {
    ['step1', 'step2', 'step3'].forEach((id, idx) => {
      const el = $(id);
      if (!el) return;
      el.classList.remove('active', 'done');
      if (idx + 1 < stage) el.classList.add('done');
      else if (idx + 1 === stage) el.classList.add('active');
    });
    const labels = [
      hasImage ? 'Reading screenshot/photo with internal AI to extract errors & intent...' : 'Extracting core keywords, phrases & synonyms...',
      'Running scoped multi-pass JQL queries against Jira...',
      'Scoring candidates with IDF keyword + AI semantic comparison...'
    ];
    if ($('progressSub')) $('progressSub').textContent = labels[Math.min(stage - 1, 2)];
  }

  function getFilteredResults() {
    const all = state.lastData?.results || [];
    const needle = state.subFilter.trim().toLowerCase();
    const filtered = all.filter(item => {
      if (state.activeType !== 'ALL' && item.issueType !== state.activeType) return false;
      if (state.activeTier !== 'all' && item.matchTier !== state.activeTier) return false;
      if (needle) {
        const hay = `${item.key} ${item.summary} ${item.status} ${item.issueType} ${item.programProject} ${item.explanation}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (state.sortBy === 'ai') sorted.sort((a, b) => (b.aiRelevance ?? -1) - (a.aiRelevance ?? -1) || b.overallScore - a.overallScore);
    else if (state.sortBy === 'keyword') sorted.sort((a, b) => b.keywordScore - a.keywordScore || b.overallScore - a.overallScore);
    else if (state.sortBy === 'updated') sorted.sort((a, b) => new Date(b.updated || 0) - new Date(a.updated || 0));
    else sorted.sort((a, b) => b.overallScore - a.overallScore || b.keywordScore - a.keywordScore);
    return sorted;
  }

  function refreshResultsView() {
    if (!state.lastData) return;
    const filtered = getFilteredResults();
    if (!filtered.some(x => x.key === state.selectedKey)) state.selectedKey = filtered[0]?.key || null;
    R.renderTypeTabs(state.lastData, state.activeType, nextType => { state.activeType = nextType; refreshResultsView(); });
    R.renderResultsList(filtered, state.selectedKey, key => { state.selectedKey = key; refreshResultsView(); });
    R.renderInspector(filtered.find(x => x.key === state.selectedKey) || null);
  }

  async function runSearch() {
    showError('');
    if (!state.connected) {
      showError('Please sign in to Jira first before searching for similar tickets.');
      $('loginCard')?.classList.remove('hidden');
      return;
    }
    const query = ($('queryInput')?.value || '').trim();
    const attachedImage = IMG?.getImage ? IMG.getImage() : null;
    if (query.length < 4 && !attachedImage) {
      showError('Please enter at least 4 characters describing the issue, a Jira key, or upload/paste a screenshot.');
      $('queryInput')?.focus();
      return;
    }

    if (state.activeAbort) state.activeAbort.abort();
    const controller = new AbortController();
    state.activeAbort = controller;

    $('searchBtn').disabled = true;
    $('cancelBtn').classList.remove('hidden');
    $('welcomeState')?.classList.add('hidden');
    $('progressCard')?.classList.remove('hidden');
    setPipelineStage(1, Boolean(attachedImage));

    let stage = 1;
    clearInterval(state.stageTimer);
    state.stageTimer = setInterval(() => { if (stage < 3) setPipelineStage(++stage, Boolean(attachedImage)); }, 2000);

    try {
      const res = await fetch('/api/issue-finder/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          query,
          imageDataUrl: attachedImage ? attachedImage.dataUrl : undefined,
          imageName: attachedImage ? attachedImage.name : undefined,
          programProject: $('programSelect')?.value || 'ALL',
          issueType: $('issueTypeSelect')?.value || 'ALL',
          includeResolved: Boolean($('includeResolvedChk')?.checked)
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Search failed (HTTP ${res.status})`);

      state.lastData = data;
      state.activeType = 'ALL';
      state.activeTier = 'all';
      state.selectedKey = data.results?.[0]?.key || null;
      document.querySelectorAll('#tierPills button').forEach(b => b.classList.toggle('active', b.dataset.tier === 'all'));

      if (data.query) saveRecentSearch(data.query);
      R.renderVerdict(data);
      R.renderImageAnalysis(data, text => {
        $('queryInput').value = text;
        updateCharCount();
        $('queryInput').focus();
      });
      R.renderEnrichment(data);
      $('resultsSection')?.classList.remove('hidden');
      refreshResultsView();
    } catch (err) {
      if (err.name !== 'AbortError') showError(err.message || 'Search failed unexpectedly.');
    } finally {
      clearInterval(state.stageTimer);
      state.activeAbort = null;
      $('searchBtn').disabled = false;
      $('cancelBtn').classList.add('hidden');
      $('progressCard')?.classList.add('hidden');
    }
  }

  function wireEvents() {
    $('queryInput')?.addEventListener('input', updateCharCount);
    $('programFilterInput')?.addEventListener('input', e => populateProgramOptions(e.target.value));
    $('searchBtn')?.addEventListener('click', runSearch);
    $('cancelBtn')?.addEventListener('click', () => state.activeAbort?.abort());
    $('refreshMetaBtn')?.addEventListener('click', () => loadMetadata(true));
    $('sortSelect')?.addEventListener('change', e => { state.sortBy = e.target.value; refreshResultsView(); });
    $('subSearchInput')?.addEventListener('input', e => { state.subFilter = e.target.value; refreshResultsView(); });
    $('clearRecentBtn')?.addEventListener('click', () => {
      try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
      renderRecentSearches();
    });

    document.querySelectorAll('#exampleChips button[data-q]').forEach(btn => {
      btn.addEventListener('click', () => { $('queryInput').value = btn.dataset.q; updateCharCount(); $('queryInput').focus(); });
    });

    document.querySelectorAll('#tierPills button[data-tier]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeTier = btn.dataset.tier;
        document.querySelectorAll('#tierPills button').forEach(b => b.classList.toggle('active', b === btn));
        refreshResultsView();
      });
    });

    $('copySummaryBtn')?.addEventListener('click', async () => {
      if (!state.lastData) return;
      try {
        await navigator.clipboard.writeText(R.buildMarkdownSummary(state.lastData));
        const btn = $('copySummaryBtn');
        btn.textContent = '✓ Copied!';
        setTimeout(() => { btn.textContent = '📋 Copy Markdown'; }, 1800);
      } catch {
        showError('Clipboard write failed — copy manually from the results view.');
      }
    });

    $('exportCsvBtn')?.addEventListener('click', () => {
      if (!state.lastData) return;
      const blob = new Blob([R.buildCsvExport(state.lastData)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `similar-issues-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

    document.addEventListener('keydown', e => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (e.key === '/' && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
        e.preventDefault();
        $('queryInput')?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runSearch();
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && state.lastData && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
        const list = getFilteredResults();
        if (!list.length) return;
        const idx = list.findIndex(x => x.key === state.selectedKey);
        const nextIdx = e.key === 'ArrowDown' ? Math.min(list.length - 1, idx + 1) : Math.max(0, idx - 1);
        if (list[nextIdx]) { e.preventDefault(); state.selectedKey = list[nextIdx].key; refreshResultsView(); }
      }
    });
  }

  IMG?.setErrorHandler(showError);
  wireEvents();
  updateCharCount();
  renderRecentSearches();
  checkSession();
})();
