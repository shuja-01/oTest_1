window.BitbucketDiagram = window.BitbucketDiagram || {};

(() => {
  const BD = window.BitbucketDiagram;
  const $ = id => document.getElementById(id);

  BD.currentFilePreviewText = '';

  BD.renderLegend = function renderLegend(layers) {
    const bar = $('legendBar');
    const swatches = (layers || []).map(l => {
      const st = BD.LAYER_STYLES[l.color] || BD.LAYER_STYLES.service;
      return `<span class="legend-item"><span class="legend-swatch" style="background:${st.fill};border-color:${st.stroke}"></span>${BD.escapeHtml(l.label)}</span>`;
    }).join('');

    bar.innerHTML = swatches
      ? `${swatches}<span style="color:#94a3b8">|</span><span>Click any node to inspect files • Drag to pan • Scroll to zoom</span>`
      : '<span>Click any node to inspect files • Drag to pan • Scroll to zoom</span>';
  };

  BD.renderCodeAndNotes = function renderCodeAndNotes(diagram) {
    $('mermaidCodeBlock').textContent = diagram.mermaidCode || '// No Mermaid code generated';
    $('notesTitle').textContent = diagram.title || `${diagram.repository} - Architecture Flow`;
    $('notesExplanation').innerHTML = BD.formatMarkdown(diagram.explanation || '');

    const nodes = diagram.nodes || [];
    const layerMap = new Map((diagram.layers || []).map(l => [l.id, l]));
    $('notesNodeGrid').innerHTML = nodes.map(n => {
      const layer = layerMap.get(n.layer);
      const st = BD.LAYER_STYLES[n.colorKey || layer?.color || 'service'] || BD.LAYER_STYLES.service;
      return `
        <div class="node-summary-card" data-summary-node="${BD.escapeHtml(n.id)}">
          <span class="layer-badge" style="background:${st.fill};color:${st.text};border:1px solid ${st.stroke}">${BD.escapeHtml(layer?.label || n.layer)}</span>
          <div style="font-weight:700;font-size:14px;margin-top:6px;color:#0f172a">${BD.escapeHtml(n.label)}</div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;line-height:1.5">${BD.escapeHtml(n.description || '')}</div>
          ${n.files?.length ? `<div style="font-size:11px;color:#4f46e5;margin-top:8px;font-weight:600">📄 ${n.files.length} mapped file(s)</div>` : ''}
        </div>
      `;
    }).join('');

    $('notesNodeGrid').querySelectorAll('[data-summary-node]').forEach(card => {
      card.addEventListener('click', () => {
        const node = nodes.find(n => n.id === card.dataset.summaryNode);
        if (node) BD.openInspector(node);
      });
    });
  };

  BD.loadFilePreview = async function loadFilePreview(filePath) {
    const section = $('inspectorPreviewSection');
    const pre = $('inspectorFilePreview');
    section.classList.remove('hidden');
    $('inspectorPreviewTitle').textContent = filePath;
    pre.textContent = 'Loading indexed file excerpt...';

    try {
      const repoParam = BD.activeRepository ? `&repository=${encodeURIComponent(BD.activeRepository)}` : '';
      const res = await fetch(`/api/bitbucket/file-preview?path=${encodeURIComponent(filePath)}${repoParam}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'File not indexed in current context.');
      BD.currentFilePreviewText = data.preview || '';
      pre.textContent = BD.currentFilePreviewText || '(Empty file)';
    } catch (err) {
      BD.currentFilePreviewText = '';
      pre.textContent = `Unable to preview: ${err.message}`;
    }
  };

  BD.openInspector = function openInspector(node) {
    const currentDiagram = BD.currentDiagram;
    const drawer = $('inspectorDrawer');
    drawer.classList.remove('hidden');

    const layer = (currentDiagram?.layers || []).find(l => l.id === node.layer);
    const st = BD.LAYER_STYLES[node.colorKey || layer?.color || 'service'] || BD.LAYER_STYLES.service;

    const badge = $('inspectorLayerBadge');
    badge.textContent = layer?.label || node.layer || 'Component';
    badge.style.background = st.fill;
    badge.style.color = st.text;
    badge.style.border = `1px solid ${st.stroke}`;

    $('inspectorTitle').textContent = node.label;
    $('inspectorSubtitle').textContent = node.subtitle || '';
    $('inspectorDescription').textContent = node.description || 'No additional description available.';

    const edges = currentDiagram?.edges || [];
    const nodeMap = new Map((currentDiagram?.nodes || []).map(n => [n.id, n]));
    const outgoing = edges.filter(e => e.from === node.id);
    const incoming = edges.filter(e => e.to === node.id);

    const connParts = [];
    incoming.forEach(e => {
      const src = nodeMap.get(e.from)?.label || e.from;
      connParts.push(`<div class="edge-chip">⬅ From <strong>${BD.escapeHtml(src)}</strong>${e.label ? ` <em>(${BD.escapeHtml(e.label)})</em>` : ''}</div>`);
    });
    outgoing.forEach(e => {
      const dst = nodeMap.get(e.to)?.label || e.to;
      connParts.push(`<div class="edge-chip">➡ To <strong>${BD.escapeHtml(dst)}</strong>${e.label ? ` <em>(${BD.escapeHtml(e.label)})</em>` : ''}</div>`);
    });
    $('inspectorConnections').innerHTML = connParts.length
      ? connParts.join('')
      : '<div style="font-size:12px;color:#64748b">No direct edges listed for this component.</div>';

    const files = node.files || [];
    $('inspectorPreviewSection').classList.add('hidden');
    BD.currentFilePreviewText = '';

    if (files.length === 0) {
      $('inspectorFiles').innerHTML = '<div style="font-size:12px;color:#64748b">No specific files mapped to this node.</div>';
    } else {
      $('inspectorFiles').innerHTML = files.map(f => `
        <button type="button" class="file-chip" data-file-path="${BD.escapeHtml(f)}">
          <span>📄 ${BD.escapeHtml(f)}</span>
          <span style="font-size:11px;color:#4f46e5">Preview →</span>
        </button>
      `).join('');

      $('inspectorFiles').querySelectorAll('[data-file-path]').forEach(btn => {
        btn.addEventListener('click', () => BD.loadFilePreview(btn.dataset.filePath));
      });
    }
  };

  BD.exportSvgFile = function exportSvgFile(showToast) {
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
    const safeName = String(BD.currentDiagram?.repository || 'repository').replace(/[^a-zA-Z0-9_-]/g, '_');
    a.href = url;
    a.download = `${safeName}-${BD.currentDiagram?.diagramType || 'flow'}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('SVG downloaded.', 'success');
  };

  BD.exportPngFile = function exportPngFile(showToast) {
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
        const safeName = String(BD.currentDiagram?.repository || 'repository').replace(/[^a-zA-Z0-9_-]/g, '_');
        a.href = pngUrl;
        a.download = `${safeName}-${BD.currentDiagram?.diagramType || 'flow'}.png`;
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
  };
})();
