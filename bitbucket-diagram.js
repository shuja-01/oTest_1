(() => {
  const BD = window.BitbucketDiagram;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let toastTimer = null;
  let preferredRenderer = 'auto';
  let selectedRepoId = new URLSearchParams(window.location.search).get('repo') || '';

  const $ = id => document.getElementById(id);

  function showToast(msg, type = '') {
    const el = $('toast');
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, 3200);
  }

  function setOverlay({ visible, loading = false, title = '', message = '', showActions = false }) {
    const overlay = $('stateOverlay');
    if (!visible) {
      overlay.classList.add('hidden');
      return;
    }
    overlay.classList.remove('hidden');
    $('stateSpinner').classList.toggle('hidden', !loading);
    $('stateTitle').textContent = title;
    $('stateMessage').textContent = message;
    $('stateActions').classList.toggle('hidden', !showActions);
  }

  function applyTransform() {
    $('diagramStage').style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    $('zoomReadout').textContent = `${Math.round(zoom * 100)}%`;
  }

  function getSvgMetrics() {
    const svg = $('diagramStage').querySelector('svg');
    if (!svg) return null;
    const w = parseFloat(svg.getAttribute('width')) || svg.viewBox?.baseVal?.width || 960;
    const h = parseFloat(svg.getAttribute('height')) || svg.viewBox?.baseVal?.height || 600;
    return { svg, w, h };
  }

  function fitDiagramToViewport() {
    const viewport = $('diagramViewport');
    const metrics = getSvgMetrics();
    if (!metrics) return;

    const vpRect = viewport.getBoundingClientRect();
    const topInset = 72;
    const bottomInset = 56;
    const sideInset = 44;
    const availW = Math.max(vpRect.width - sideInset * 2, 260);
    const availH = Math.max(vpRect.height - topInset - bottomInset, 220);

    const fitScale = Math.min(availW / metrics.w, availH / metrics.h);
    zoom = Number(Math.min(Math.max(fitScale, 0.3), 1.85).toFixed(2));
    panX = Math.round((vpRect.width - metrics.w * zoom) / 2);
    panY = Math.round(topInset + (availH - metrics.h * zoom) / 2);
    applyTransform();
  }

  function resetDiagramView() {
    const viewport = $('diagramViewport');
    const metrics = getSvgMetrics();
    if (!metrics) return;

    const vpRect = viewport.getBoundingClientRect();
    zoom = 1;
    panX = Math.round((vpRect.width - metrics.w) / 2);
    panY = Math.max(76, Math.round((vpRect.height - metrics.h) / 2));
    applyTransform();
  }

  function bindNodeClickHandlers() {
    const stage = $('diagramStage');
    const nodes = BD.currentDiagram?.nodes || [];
    const clickable = stage.querySelectorAll('g[data-node-id], g.node');

    clickable.forEach(el => {
      el.style.cursor = 'pointer';
      el.addEventListener('click', e => {
        e.stopPropagation();
        const node = BD.findNodeByDomElement(el, nodes);
        if (node) BD.openInspector(node);
      });
    });
  }

  async function renderDiagramVisual(diagram) {
    const stage = $('diagramStage');
    const badge = $('engineBadge');
    const toggleBtn = $('toggleRendererBtn');
    let usedMermaid = false;

    const wantBuiltIn = preferredRenderer === 'cards' && diagram.diagramType !== 'sequence';
    if (!wantBuiltIn) {
      const canUseMermaid = await BD.ensureMermaidLoaded();
      if (canUseMermaid && window.mermaid && diagram.mermaidCode) {
        try {
          const renderId = `repoFlow_${Date.now()}`;
          const rendered = await window.mermaid.render(renderId, diagram.mermaidCode);
          if (rendered?.svg) {
            stage.innerHTML = rendered.svg;
            usedMermaid = true;
          }
        } catch (err) {
          console.warn('[Diagram] Mermaid render failed, switching to built-in SVG renderer:', err.message);
        }
      }
    }

    if (!usedMermaid) {
      stage.innerHTML = BD.renderBuiltInSvg(diagram);
    }

    BD.normalizeRenderedSvg(stage.querySelector('svg'));

    badge.textContent = usedMermaid
      ? (diagram.source === 'ai-generated' ? '✦ AI + Mermaid' : '⚙ Static + Mermaid')
      : (diagram.source === 'ai-generated' ? '✦ AI + Card View' : '⚙ Static + Card View');
    badge.className = `engine-badge${usedMermaid ? '' : ' fallback'}`;

    if (toggleBtn) {
      const hideToggle = diagram.diagramType === 'sequence';
      toggleBtn.classList.toggle('hidden', hideToggle);
      toggleBtn.textContent = usedMermaid ? '▤ Card View' : '🔀 Mermaid View';
    }

    BD.renderLegend(diagram.layers || []);
    bindNodeClickHandlers();
    requestAnimationFrame(() => requestAnimationFrame(() => fitDiagramToViewport()));
  }

  async function generateDiagram(forceRefresh = false) {
    const diagramType = $('diagramTypeSelect').value || 'architecture';
    const customInstructions = $('customInstructionsInput').value.trim();
    const btn = $('generateDiagramBtn');

    btn.disabled = true;
    btn.textContent = '⟳ Generating...';
    setOverlay({
      visible: true,
      loading: true,
      title: 'Generating Repository Flow Diagram',
      message: 'Analyzing indexed Bitbucket files, dependencies, and architecture layers...',
      showActions: false
    });

    try {
      const res = await fetch('/api/bitbucket/diagram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repository: selectedRepoId, diagramType, customInstructions, forceRefresh })
      });

      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) throw new Error(data.error || 'Failed to generate diagram.');

      BD.currentDiagram = data;
      BD.activeRepository = data.repository || selectedRepoId;
      selectedRepoId = BD.activeRepository;
      $('repoDot').classList.add('ok');
      $('repoNameText').textContent = `${data.repository} (${data.branch || 'default'})`;
      $('repoPill').title = `${data.repository} • branch: ${data.branch || 'default'} • ${data.totalFiles || 0} indexed files`;

      BD.renderCodeAndNotes(data);
      await renderDiagramVisual(data);
      setOverlay({ visible: false });
      showToast(
        data.cached
          ? 'Loaded cached architecture diagram.'
          : `Generated ${diagramType} diagram (${(data.nodes || []).length} components).`,
        'success'
      );
    } catch (err) {
      setOverlay({
        visible: true,
        loading: false,
        title: 'Cannot Generate Flow Diagram',
        message: err.message || 'Load a Bitbucket repository first in Bitbucket Hub.',
        showActions: true
      });
      showToast(err.message || 'Diagram generation failed.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Regenerate Diagram';
    }
  }

  function zoomAroundPoint(nextZoom, clientX, clientY) {
    const viewport = $('diagramViewport');
    const rect = viewport.getBoundingClientRect();
    const vx = clientX - rect.left;
    const vy = clientY - rect.top;
    const clamped = Math.min(Math.max(Number(nextZoom.toFixed(2)), 0.25), 3.5);
    const ratio = clamped / zoom;
    panX = Math.round(vx - (vx - panX) * ratio);
    panY = Math.round(vy - (vy - panY) * ratio);
    zoom = clamped;
    applyTransform();
  }

  function bindEvents() {
    $('viewTabs').addEventListener('click', e => {
      const btn = e.target.closest('button[data-view]');
      if (!btn) return;
      const view = btn.dataset.view;
      $('viewTabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      $('visualPane').classList.toggle('hidden', view !== 'visual');
      $('codePane').classList.toggle('hidden', view !== 'code');
      $('notesPane').classList.toggle('hidden', view !== 'notes');
      if (view === 'visual') requestAnimationFrame(() => fitDiagramToViewport());
    });

    $('generateDiagramBtn').addEventListener('click', () => generateDiagram(true));
    $('retryDiagramBtn').addEventListener('click', () => generateDiagram(true));
    $('diagramTypeSelect').addEventListener('change', () => generateDiagram(false));
    const repoSel = $('diagramRepoSelect');
    if (repoSel) {
      repoSel.addEventListener('change', () => {
        selectedRepoId = repoSel.value;
        generateDiagram(false);
      });
    }
    $('customInstructionsInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        generateDiagram(true);
      }
    });

    const toggleBtn = $('toggleRendererBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        if (!BD.currentDiagram) return;
        preferredRenderer = preferredRenderer === 'cards' ? 'auto' : 'cards';
        renderDiagramVisual(BD.currentDiagram);
      });
    }

    $('zoomInBtn').addEventListener('click', () => {
      const rect = $('diagramViewport').getBoundingClientRect();
      zoomAroundPoint(zoom + 0.2, rect.left + rect.width / 2, rect.top + rect.height / 2);
    });
    $('zoomOutBtn').addEventListener('click', () => {
      const rect = $('diagramViewport').getBoundingClientRect();
      zoomAroundPoint(zoom - 0.2, rect.left + rect.width / 2, rect.top + rect.height / 2);
    });
    $('fitBtn').addEventListener('click', fitDiagramToViewport);
    $('resetViewBtn').addEventListener('click', resetDiagramView);

    const viewport = $('diagramViewport');
    viewport.addEventListener('mousedown', e => {
      if (e.target.closest('g[data-node-id], g.node')) return;
      isDragging = true;
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
    });
    window.addEventListener('mousemove', e => {
      if (!isDragging) return;
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
      applyTransform();
    });
    window.addEventListener('mouseup', () => {
      isDragging = false;
    });
    viewport.addEventListener('wheel', e => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      zoomAroundPoint(zoom * factor, e.clientX, e.clientY);
    }, { passive: false });

    const copyMermaid = () => {
      if (!BD.currentDiagram?.mermaidCode) return showToast('No Mermaid code available.', 'error');
      navigator.clipboard?.writeText(BD.currentDiagram.mermaidCode);
      showToast('Mermaid code copied to clipboard.', 'success');
    };
    $('copyMermaidBtn').addEventListener('click', copyMermaid);
    $('copyCodePaneBtn').addEventListener('click', copyMermaid);
    $('exportSvgBtn').addEventListener('click', () => BD.exportSvgFile(showToast));
    $('exportPngBtn').addEventListener('click', () => BD.exportPngFile(showToast));

    $('closeInspectorBtn').addEventListener('click', () => {
      $('inspectorDrawer').classList.add('hidden');
    });
    $('copyFilePreviewBtn').addEventListener('click', () => {
      if (!BD.currentFilePreviewText) return;
      navigator.clipboard?.writeText(BD.currentFilePreviewText);
      showToast('File preview copied.', 'success');
    });
  }

  async function init() {
    bindEvents();
    try {
      const res = await fetch('/api/bitbucket/status');
      const status = await res.json();
      if (!status.loaded) {
        $('repoDot').classList.remove('ok');
        $('repoNameText').textContent = 'No repository loaded';
        setOverlay({
          visible: true,
          loading: false,
          title: 'No Bitbucket Repository Loaded',
          message: 'Load a repository in Bitbucket Hub first, then click "View Flow Diagram" to visualize its architecture.',
          showActions: true
        });
        return;
      }

      const repos = Array.isArray(status.repositories) ? status.repositories : [];
      const repoSel = $('diagramRepoSelect');
      if (repoSel && repos.length > 1) {
        repoSel.innerHTML = repos
          .map(r => `<option value="${BD.escapeHtml(r.id)}">📦 ${BD.escapeHtml(r.repository)} (${BD.escapeHtml(r.branch || 'default')})</option>`)
          .join('');
        if (!selectedRepoId || !repos.some(r => r.id === selectedRepoId)) {
          selectedRepoId = (repos.find(r => r.enabled) || repos[0]).id;
        }
        repoSel.value = selectedRepoId;
        repoSel.classList.remove('hidden');
      } else if (repos.length === 1 && !selectedRepoId) {
        selectedRepoId = repos[0].id;
      }

      $('repoDot').classList.add('ok');
      $('repoNameText').textContent = `${selectedRepoId || status.repository} (${status.branch || 'default'})`;
      await generateDiagram(false);
    } catch (err) {
      setOverlay({
        visible: true,
        loading: false,
        title: 'Unable to Reach Local Server',
        message: err.message || 'Verify the local Knowledge Hub server is running.',
        showActions: true
      });
    }
  }

  init();
})();
