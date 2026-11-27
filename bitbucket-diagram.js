(() => {
  const LAYER_STYLES = {
    ui: { fill: '#eef2ff', stroke: '#4f46e5', text: '#1e1b4b', bg: '#f5f7ff' },
    api: { fill: '#ecfeff', stroke: '#0891b2', text: '#164e63', bg: '#f0fdff' },
    service: { fill: '#f0fdf4', stroke: '#059669', text: '#064e3b', bg: '#f3fdf7' },
    data: { fill: '#fffbeb', stroke: '#d97706', text: '#78350f', bg: '#fffdf2' },
    external: { fill: '#fdf2f8', stroke: '#db2777', text: '#831843', bg: '#fef6fa' },
    config: { fill: '#f8fafc', stroke: '#64748b', text: '#0f172a', bg: '#f8fafc' }
  };

  let currentDiagram = null;
  let currentFilePreviewText = '';
  let mermaidReady = false;
  let mermaidLoadAttempted = false;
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
    html = html.replace(/^###\s+(.*)$/gm, '<h3>$1</h3>');
    html = html.replace(/^##\s+(.*)$/gm, '<h2>$1</h2>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
    html = html.replace(/^[-*]\s+(.*)$/gm, '<div style="margin:4px 0;padding-left:12px">• $1</div>');
    html = html.replace(/\n/g, '<br>');
    return html;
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

  function loadScriptWithTimeout(src, timeoutMs = 4500) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      const timer = setTimeout(() => {
        script.remove();
        reject(new Error('Script load timeout'));
      }, timeoutMs);
      script.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      script.onerror = () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error('Script load failed'));
      };
      document.head.appendChild(script);
    });
  }

  async function ensureMermaidLoaded() {
    if (mermaidReady && window.mermaid) return true;
    if (mermaidLoadAttempted) return Boolean(window.mermaid);
    mermaidLoadAttempted = true;

    const cdns = [
      'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js',
      'https://unpkg.com/mermaid@11/dist/mermaid.min.js'
    ];

    for (const url of cdns) {
      try {
        await loadScriptWithTimeout(url, 4500);
        if (window.mermaid) {
          window.mermaid.initialize({
            startOnLoad: false,
            theme: 'base',
            securityLevel: 'loose',
            flowchart: {
              curve: 'basis',
              nodeSpacing: 46,
              rankSpacing: 64,
              padding: 18,
              htmlLabels: true
            },
            themeVariables: {
              fontFamily: "Inter, 'Segoe UI', system-ui, sans-serif",
              fontSize: '13px',
              lineColor: '#64748b',
              clusterBkg: '#f8fafc',
              clusterBorder: '#cbd5e1'
            }
          });
          mermaidReady = true;
          return true;
        }
      } catch {
        // Try next CDN or fall back to built-in SVG renderer
      }
    }
    return false;
  }

  // Zero-CDN Native Interactive SVG Renderer (works 100% offline / behind corporate firewalls)
  function renderBuiltInSvg(diagram) {
    const layers = Array.isArray(diagram.layers) && diagram.layers.length
      ? diagram.layers
      : [{ id: 'service', label: 'Repository Components', color: 'service' }];
    const nodes = Array.isArray(diagram.nodes) ? diagram.nodes : [];
    const edges = Array.isArray(diagram.edges) ? diagram.edges : [];

    const nodesByLayer = new Map();
    layers.forEach(l => nodesByLayer.set(l.id, []));
    nodes.forEach(n => {
      const targetLayer = nodesByLayer.has(n.layer) ? n.layer : layers[0].id;
      nodesByLayer.get(targetLayer).push(n);
    });

    const activeLayers = layers.filter(l => (nodesByLayer.get(l.id) || []).length > 0);
    const nodeW = 216;
    const nodeH = 68;
    const gapX = 28;
    const padInnerX = 26;
    const padInnerTop = 44;
    const padInnerBottom = 22;
    const layerGapY = 58;
    const maxCols = 4;

    let maxRowWidth = 760;
    const layerLayouts = activeLayers.map(layer => {
      const list = nodesByLayer.get(layer.id) || [];
      const cols = Math.min(list.length, maxCols);
      const rows = Math.ceil(list.length / maxCols);
      const width = padInnerX * 2 + cols * nodeW + Math.max(cols - 1, 0) * gapX;
      const height = padInnerTop + rows * nodeH + Math.max(rows - 1, 0) * 26 + padInnerBottom;
      if (width > maxRowWidth) maxRowWidth = width;
      return { layer, list, cols, rows, width, height };
    });

    const canvasW = maxRowWidth + 80;
    let curY = 24;
    const nodePositions = new Map();

    const layerRectsSvg = [];
    const nodesSvg = [];

    layerLayouts.forEach(item => {
      const style = LAYER_STYLES[item.layer.color] || LAYER_STYLES.service;
      const boxX = Math.round((canvasW - maxRowWidth) / 2);
      const boxY = curY;

      layerRectsSvg.push(`
        <g class="layer-group">
          <rect x="${boxX}" y="${boxY}" width="${maxRowWidth}" height="${item.height}" rx="16"
            fill="${style.bg}" stroke="${style.stroke}" stroke-opacity="0.38" stroke-width="1.5" stroke-dasharray="6 4"/>
          <rect x="${boxX + 14}" y="${boxY + 10}" width="${Math.min(item.layer.label.length * 7.8 + 26, maxRowWidth - 28)}" height="22" rx="11"
            fill="${style.fill}" stroke="${style.stroke}" stroke-width="1"/>
          <text x="${boxX + 26}" y="${boxY + 25}" font-size="11" font-weight="700" fill="${style.text}">${escapeHtml(item.layer.label)}</text>
        </g>
      `);

      item.list.forEach((node, idx) => {
        const row = Math.floor(idx / maxCols);
        const col = idx % maxCols;
        const rowCount = Math.min(item.list.length - row * maxCols, maxCols);
        const rowW = rowCount * nodeW + Math.max(rowCount - 1, 0) * gapX;
        const startX = boxX + Math.round((maxRowWidth - rowW) / 2);
        const nx = startX + col * (nodeW + gapX);
        const ny = boxY + padInnerTop + row * (nodeH + 26);

        nodePositions.set(node.id, {
          x: nx,
          y: ny,
          cx: nx + nodeW / 2,
          cy: ny + nodeH / 2,
          top: ny,
          bottom: ny + nodeH,
          left: nx,
          right: nx + nodeW
        });

        const nStyle = LAYER_STYLES[node.colorKey || item.layer.color] || style;
        const title = node.label.length > 26 ? node.label.slice(0, 25) + '…' : node.label;
        const sub = (node.subtitle || (node.files?.[0] || '')).slice(0, 30);

        nodesSvg.push(`
          <g data-node-id="${escapeHtml(node.id)}" tabindex="0" role="button">
            <rect x="${nx}" y="${ny}" width="${nodeW}" height="${nodeH}" rx="12"
              fill="#ffffff" stroke="${nStyle.stroke}" stroke-width="2"
              style="filter:drop-shadow(0 3px 8px rgba(15,23,42,.08))"/>
            <rect x="${nx}" y="${ny}" width="7" height="${nodeH}" rx="3" fill="${nStyle.stroke}"/>
            <text x="${nx + 18}" y="${ny + 28}" font-size="13" font-weight="700" fill="#0f172a">${escapeHtml(title)}</text>
            <text x="${nx + 18}" y="${ny + 47}" font-size="11" fill="#64748b">${escapeHtml(sub)}</text>
          </g>
        `);
      });

      curY += item.height + layerGapY;
    });

    const canvasH = curY + 10;
    const edgesSvg = [];

    edges.forEach((edge, idx) => {
      const fromPos = nodePositions.get(edge.from);
      const toPos = nodePositions.get(edge.to);
      if (!fromPos || !toPos) return;

      let x1 = fromPos.cx;
      let y1 = fromPos.bottom;
      let x2 = toPos.cx;
      let y2 = toPos.top;

      if (Math.abs(fromPos.cy - toPos.cy) < 20) {
        if (fromPos.cx < toPos.cx) {
          x1 = fromPos.right;
          y1 = fromPos.cy;
          x2 = toPos.left;
          y2 = toPos.cy;
        } else {
          x1 = fromPos.left;
          y1 = fromPos.cy;
          x2 = toPos.right;
          y2 = toPos.cy;
        }
      } else if (fromPos.cy > toPos.cy) {
        y1 = fromPos.top;
        y2 = toPos.bottom;
      }

      const midY = (y1 + y2) / 2;
      const curveOffset = ((idx % 3) - 1) * 14;
      const pathD = Math.abs(fromPos.cy - toPos.cy) < 20
        ? `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${y1 - 24 + curveOffset} ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1 + curveOffset} ${midY}, ${x2 + curveOffset} ${midY}, ${x2} ${y2}`;

      const lblX = (x1 + x2) / 2 + curveOffset * 0.4;
      const lblY = Math.abs(fromPos.cy - toPos.cy) < 20 ? y1 - 14 : midY - 4;
      const lblText = edge.label ? (edge.label.length > 22 ? edge.label.slice(0, 21) + '…' : edge.label) : '';

      edgesSvg.push(`
        <g class="edge-group">
          <path d="${pathD}" fill="none" stroke="#64748b" stroke-width="1.8" marker-end="url(#arrowHead)" opacity="0.82"/>
          ${lblText ? `
            <rect x="${lblX - (lblText.length * 3.4 + 8)}" y="${lblY - 10}" width="${lblText.length * 6.8 + 16}" height="18" rx="6" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
            <text x="${lblX}" y="${lblY + 3}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#475569">${escapeHtml(lblText)}</text>
          ` : ''}
        </g>
      `);
    });

    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">
        <defs>
          <marker id="arrowHead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
            <polygon points="0 0, 10 3.5, 0 7" fill="#64748b"/>
          </marker>
        </defs>
        ${layerRectsSvg.join('')}
        ${edgesSvg.join('')}
        ${nodesSvg.join('')}
      </svg>
    `;
  }

  function findNodeByDomElement(el, nodes) {
    const directId = el.getAttribute('data-node-id');
    if (directId) {
      return nodes.find(n => n.id === directId) || null;
    }

    const domId = (el.getAttribute('id') || '').toLowerCase();
    for (const n of nodes) {
      const needle = n.id.toLowerCase();
      if (domId === needle || domId.includes(`-${needle}-`) || domId.endsWith(`-${needle}`)) {
        return n;
      }
    }

    const text = (el.textContent || '').trim().toLowerCase();
    if (text) {
      return nodes.find(n => text.includes(n.label.toLowerCase())) || null;
    }
    return null;
  }

  function bindNodeClickHandlers() {
    const stage = $('diagramStage');
    const nodes = currentDiagram?.nodes || [];
    const clickable = stage.querySelectorAll('g[data-node-id], g.node');

    clickable.forEach(el => {
      el.style.cursor = 'pointer';
      el.addEventListener('click', e => {
        e.stopPropagation();
        const node = findNodeByDomElement(el, nodes);
        if (node) openInspector(node);
      });
    });
  }

  async function renderDiagramVisual(diagram) {
    const stage = $('diagramStage');
    const badge = $('engineBadge');
    let usedMermaid = false;

    const canUseMermaid = await ensureMermaidLoaded();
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
      stage.innerHTML = renderBuiltInSvg(diagram);
    }

    badge.textContent = usedMermaid
      ? (diagram.source === 'ai-generated' ? '✦ AI + Mermaid' : '⚙ Static + Mermaid')
      : (diagram.source === 'ai-generated' ? '✦ AI + Built-in SVG' : '⚙ Static + Built-in SVG');
    badge.className = `engine-badge${usedMermaid ? '' : ' fallback'}`;

    renderLegend(diagram.layers || []);
    bindNodeClickHandlers();
    requestAnimationFrame(() => fitDiagramToViewport());
  }

  function renderLegend(layers) {
    const bar = $('legendBar');
    const swatches = (layers || []).map(l => {
      const st = LAYER_STYLES[l.color] || LAYER_STYLES.service;
      return `<span class="legend-item"><span class="legend-swatch" style="background:${st.fill};border-color:${st.stroke}"></span>${escapeHtml(l.label)}</span>`;
    }).join('');

    bar.innerHTML = swatches
      ? `${swatches}<span style="color:#94a3b8">|</span><span>Click any node to inspect files • Drag to pan • Scroll to zoom</span>`
      : '<span>Click any node to inspect files • Drag to pan • Scroll to zoom</span>';
  }

  function renderCodeAndNotes(diagram) {
    $('mermaidCodeBlock').textContent = diagram.mermaidCode || '// No Mermaid code generated';
    $('notesTitle').textContent = diagram.title || `${diagram.repository} — Architecture Flow`;
    $('notesExplanation').innerHTML = formatMarkdown(diagram.explanation || '');

    const nodes = diagram.nodes || [];
    const layerMap = new Map((diagram.layers || []).map(l => [l.id, l]));
    $('notesNodeGrid').innerHTML = nodes.map(n => {
      const layer = layerMap.get(n.layer);
      const st = LAYER_STYLES[n.colorKey || layer?.color || 'service'] || LAYER_STYLES.service;
      return `
        <div class="node-summary-card" data-summary-node="${escapeHtml(n.id)}">
          <span class="layer-badge" style="background:${st.fill};color:${st.text};border:1px solid ${st.stroke}">${escapeHtml(layer?.label || n.layer)}</span>
          <div style="font-weight:700;font-size:14px;margin-top:6px;color:#0f172a">${escapeHtml(n.label)}</div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;line-height:1.5">${escapeHtml(n.description || '')}</div>
          ${n.files?.length ? `<div style="font-size:11px;color:#4f46e5;margin-top:8px;font-weight:600">📄 ${n.files.length} mapped file(s)</div>` : ''}
        </div>
      `;
    }).join('');

    $('notesNodeGrid').querySelectorAll('[data-summary-node]').forEach(card => {
      card.addEventListener('click', () => {
        const node = nodes.find(n => n.id === card.dataset.summaryNode);
        if (node) openInspector(node);
      });
    });
  }

  function openInspector(node) {
    const drawer = $('inspectorDrawer');
    drawer.classList.remove('hidden');

    const layer = (currentDiagram?.layers || []).find(l => l.id === node.layer);
    const st = LAYER_STYLES[node.colorKey || layer?.color || 'service'] || LAYER_STYLES.service;

    const badge = $('inspectorLayerBadge');
    badge.textContent = layer?.label || node.layer || 'Component';
    badge.style.background = st.fill;
    badge.style.color = st.text;
    badge.style.border = `1px solid ${st.stroke}`;

    $('inspectorTitle').textContent = node.label;
    $('inspectorSubtitle').textContent = node.subtitle || '';
    $('inspectorDescription').textContent = node.description || 'No additional description available.';

    // Connections (outgoing & incoming)
    const edges = currentDiagram?.edges || [];
    const nodeMap = new Map((currentDiagram?.nodes || []).map(n => [n.id, n]));
    const outgoing = edges.filter(e => e.from === node.id);
    const incoming = edges.filter(e => e.to === node.id);

    const connParts = [];
    incoming.forEach(e => {
      const src = nodeMap.get(e.from)?.label || e.from;
      connParts.push(`<div class="edge-chip">⬅ From <strong>${escapeHtml(src)}</strong>${e.label ? ` <em>(${escapeHtml(e.label)})</em>` : ''}</div>`);
    });
    outgoing.forEach(e => {
      const dst = nodeMap.get(e.to)?.label || e.to;
      connParts.push(`<div class="edge-chip">➡ To <strong>${escapeHtml(dst)}</strong>${e.label ? ` <em>(${escapeHtml(e.label)})</em>` : ''}</div>`);
    });
    $('inspectorConnections').innerHTML = connParts.length
      ? connParts.join('')
      : '<div style="font-size:12px;color:#64748b">No direct edges listed for this component.</div>';

    // Files
    const files = node.files || [];
    $('inspectorPreviewSection').classList.add('hidden');
    currentFilePreviewText = '';

    if (files.length === 0) {
      $('inspectorFiles').innerHTML = '<div style="font-size:12px;color:#64748b">No specific files mapped to this node.</div>';
    } else {
      $('inspectorFiles').innerHTML = files.map(f => `
        <button type="button" class="file-chip" data-file-path="${escapeHtml(f)}">
          <span>📄 ${escapeHtml(f)}</span>
          <span style="font-size:11px;color:#4f46e5">Preview →</span>
        </button>
      `).join('');

      $('inspectorFiles').querySelectorAll('[data-file-path]').forEach(btn => {
        btn.addEventListener('click', () => loadFilePreview(btn.dataset.filePath));
      });
    }
  }

  async function loadFilePreview(filePath) {
    const section = $('inspectorPreviewSection');
    const pre = $('inspectorFilePreview');
    section.classList.remove('hidden');
    $('inspectorPreviewTitle').textContent = filePath;
    pre.textContent = 'Loading indexed file excerpt...';

    try {
      const res = await fetch(`/api/bitbucket/file-preview?path=${encodeURIComponent(filePath)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'File not indexed in current context.');
      currentFilePreviewText = data.preview || '';
      pre.textContent = currentFilePreviewText || '(Empty file)';
    } catch (err) {
      currentFilePreviewText = '';
      pre.textContent = `Unable to preview: ${err.message}`;
    }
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
        body: JSON.stringify({
          diagramType,
          customInstructions,
          forceRefresh
        })
      });

      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate diagram.');
      }

      currentDiagram = data;
      $('repoDot').classList.add('ok');
      $('repoNameText').textContent = `${data.repository} (${data.branch || 'default'})`;
      $('repoPill').title = `${data.repository} • branch: ${data.branch || 'default'} • ${data.totalFiles || 0} indexed files`;

      renderCodeAndNotes(data);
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

  function exportSvgFile() {
    const svg = $('diagramStage').querySelector('svg');
    if (!svg) return showToast('No diagram rendered yet.', 'error');
    const serializer = new XMLSerializer();
    let svgText = serializer.serializeToString(svg);
    if (!svgText.includes('xmlns=')) {
      svgText = svgText.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = String(currentDiagram?.repository || 'repository').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.href = url;
    a.download = `${safeName}-${currentDiagram?.diagramType || 'flow'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('SVG downloaded.', 'success');
  }

  function exportPngFile() {
    const svg = $('diagramStage').querySelector('svg');
    if (!svg) return showToast('No diagram rendered yet.', 'error');

    const serializer = new XMLSerializer();
    let svgText = serializer.serializeToString(svg);
    if (!svgText.includes('xmlns=')) {
      svgText = svgText.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
    }

    const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = (img.width || 1200) * scale;
      canvas.height = (img.height || 800) * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);

      try {
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        const safeName = String(currentDiagram?.repository || 'repository').replace(/[^a-zA-Z0-9_-]/g, '_');
        a.href = pngUrl;
        a.download = `${safeName}-${currentDiagram?.diagramType || 'flow'}.png`;
        a.click();
        showToast('PNG downloaded.', 'success');
      } catch {
        showToast('PNG export blocked by browser SVG security; use Export SVG instead.', 'error');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('PNG export failed; use Export SVG instead.', 'error');
    };
    img.src = url;
  }

  function bindEvents() {
    // View tab switching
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

    // Zoom & pan controls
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

    // Copy & export
    const copyMermaid = () => {
      if (!currentDiagram?.mermaidCode) return showToast('No Mermaid code available.', 'error');
      navigator.clipboard?.writeText(currentDiagram.mermaidCode);
      showToast('Mermaid code copied to clipboard.', 'success');
    };
    $('copyMermaidBtn').addEventListener('click', copyMermaid);
    $('copyCodePaneBtn').addEventListener('click', copyMermaid);
    $('exportSvgBtn').addEventListener('click', exportSvgFile);
    $('exportPngBtn').addEventListener('click', exportPngFile);

    // Inspector controls
    $('closeInspectorBtn').addEventListener('click', () => {
      $('inspectorDrawer').classList.add('hidden');
    });
    $('copyFilePreviewBtn').addEventListener('click', () => {
      if (!currentFilePreviewText) return;
      navigator.clipboard?.writeText(currentFilePreviewText);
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
