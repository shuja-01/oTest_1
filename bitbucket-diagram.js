(() => {
  const BD = window.BitbucketDiagram;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let toastTimer = null;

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

  function fitDiagramToViewport() {
    const viewport = $('diagramViewport');
    const stage = $('diagramStage');
    const svg = stage.querySelector('svg');
    if (!svg) return;

    const vpRect = viewport.getBoundingClientRect();
    const svgWidth = svg.viewBox?.baseVal?.width || svg.getBoundingClientRect().width / Math.max(zoom, 0.1) || 900;
    const svgHeight = svg.viewBox?.baseVal?.height || svg.getBoundingClientRect().height / Math.max(zoom, 0.1) || 600;

    const padX = 120;
    const padY = 150;
    const availW = Math.max(vpRect.width - padX, 240);
    const availH = Math.max(vpRect.height - padY, 200);

    const nextZoom = Math.min(Math.max(Math.min(availW / svgWidth, availH / svgHeight), 0.35), 1.35);
    zoom = Number(nextZoom.toFixed(2));
    panX = Math.max(16, Math.round((vpRect.width - (svgWidth + 120) * zoom) / 2));
    panY = Math.max(12, Math.round((vpRect.height - (svgHeight + 120) * zoom) / 2));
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
    let usedMermaid = false;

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

    if (!usedMermaid) {
      stage.innerHTML = BD.renderBuiltInSvg(diagram);
    }

    badge.textContent = usedMermaid
      ? (diagram.source === 'ai-generated' ? '✦ AI + Mermaid' : '⚙ Static + Mermaid')
      : (diagram.source === 'ai-generated' ? '✦ AI + Built-in SVG' : '⚙ Static + Built-in SVG');
    badge.className = `engine-badge${usedMermaid ? '' : ' fallback'}`;

    BD.renderLegend(diagram.layers || []);
    bindNodeClickHandlers();
    requestAnimationFrame(() => fitDiagramToViewport());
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
        body: JSON.stringify({ diagramType, customInstructions, forceRefresh })
      });

      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) throw new Error(data.error || 'Failed to generate diagram.');

      BD.currentDiagram = data;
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
    $('customInstructionsInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        generateDiagram(true);
      }
    });

    $('zoomInBtn').addEventListener('click', () => {
      zoom = Math.min(Number((zoom + 0.15).toFixed(2)), 2.5);
      applyTransform();
    });
    $('zoomOutBtn').addEventListener('click', () => {
      zoom = Math.max(Number((zoom - 0.15).toFixed(2)), 0.3);
      applyTransform();
    });
    $('fitBtn').addEventListener('click', fitDiagramToViewport);
    $('resetViewBtn').addEventListener('click', () => {
      zoom = 1;
      panX = 24;
      panY = 16;
      applyTransform();
    });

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
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      zoom = Math.min(Math.max(Number((zoom + delta).toFixed(2)), 0.3), 2.5);
      applyTransform();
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

      $('repoDot').classList.add('ok');
      $('repoNameText').textContent = `${status.repository} (${status.branch || 'default'})`;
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
