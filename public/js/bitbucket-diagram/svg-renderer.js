window.BitbucketDiagram = window.BitbucketDiagram || {};

(() => {
  const BD = window.BitbucketDiagram;

  BD.LAYER_STYLES = {
    ui: { fill: '#eef2ff', stroke: '#4f46e5', text: '#1e1b4b', bg: '#f5f7ff' },
    api: { fill: '#ecfeff', stroke: '#0891b2', text: '#164e63', bg: '#f0fdff' },
    service: { fill: '#f0fdf4', stroke: '#059669', text: '#064e3b', bg: '#f3fdf7' },
    data: { fill: '#fffbeb', stroke: '#d97706', text: '#78350f', bg: '#fffdf2' },
    external: { fill: '#fdf2f8', stroke: '#db2777', text: '#831843', bg: '#fef6fa' },
    config: { fill: '#f8fafc', stroke: '#64748b', text: '#0f172a', bg: '#f8fafc' }
  };

  let mermaidReady = false;
  let mermaidLoadAttempted = false;

  BD.escapeHtml = function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  };

  BD.formatMarkdown = function formatMarkdown(text) {
    let html = BD.escapeHtml(text);
    html = html.replace(/\n{3,}/g, '\n\n');
    html = html.replace(/^###\s+(.*)$/gm, '<h3>$1</h3>');
    html = html.replace(/^##\s+(.*)$/gm, '<h2>$1</h2>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
    html = html.replace(/^[-*]\s+(.*)$/gm, '<div style="margin:4px 0;padding-left:12px">• $1</div>');
    html = html.replace(/\n/g, '<br>');
    return html;
  };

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

  BD.ensureMermaidLoaded = async function ensureMermaidLoaded() {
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
  };

  BD.renderBuiltInSvg = function renderBuiltInSvg(diagram) {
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
      const style = BD.LAYER_STYLES[item.layer.color] || BD.LAYER_STYLES.service;
      const boxX = Math.round((canvasW - maxRowWidth) / 2);
      const boxY = curY;

      layerRectsSvg.push(`
        <g class="layer-group">
          <rect x="${boxX}" y="${boxY}" width="${maxRowWidth}" height="${item.height}" rx="16"
            fill="${style.bg}" stroke="${style.stroke}" stroke-opacity="0.38" stroke-width="1.5" stroke-dasharray="6 4"/>
          <rect x="${boxX + 14}" y="${boxY + 10}" width="${Math.min(item.layer.label.length * 7.8 + 26, maxRowWidth - 28)}" height="22" rx="11"
            fill="${style.fill}" stroke="${style.stroke}" stroke-width="1"/>
          <text x="${boxX + 26}" y="${boxY + 25}" font-size="11" font-weight="700" fill="${style.text}">${BD.escapeHtml(item.layer.label)}</text>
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
          x: nx, y: ny, cx: nx + nodeW / 2, cy: ny + nodeH / 2,
          top: ny, bottom: ny + nodeH, left: nx, right: nx + nodeW
        });

        const nStyle = BD.LAYER_STYLES[node.colorKey || item.layer.color] || style;
        const title = node.label.length > 26 ? node.label.slice(0, 25) + '…' : node.label;
        const sub = (node.subtitle || (node.files?.[0] || '')).slice(0, 30);

        nodesSvg.push(`
          <g data-node-id="${BD.escapeHtml(node.id)}" tabindex="0" role="button">
            <rect x="${nx}" y="${ny}" width="${nodeW}" height="${nodeH}" rx="12"
              fill="#ffffff" stroke="${nStyle.stroke}" stroke-width="2"
              style="filter:drop-shadow(0 3px 8px rgba(15,23,42,.08))"/>
            <rect x="${nx}" y="${ny}" width="7" height="${nodeH}" rx="3" fill="${nStyle.stroke}"/>
            <text x="${nx + 18}" y="${ny + 28}" font-size="13" font-weight="700" fill="#0f172a">${BD.escapeHtml(title)}</text>
            <text x="${nx + 18}" y="${ny + 47}" font-size="11" fill="#64748b">${BD.escapeHtml(sub)}</text>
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
          x1 = fromPos.right; y1 = fromPos.cy; x2 = toPos.left; y2 = toPos.cy;
        } else {
          x1 = fromPos.left; y1 = fromPos.cy; x2 = toPos.right; y2 = toPos.cy;
        }
      } else if (fromPos.cy > toPos.cy) {
        y1 = fromPos.top; y2 = toPos.bottom;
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
            <text x="${lblX}" y="${lblY + 3}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#475569">${BD.escapeHtml(lblText)}</text>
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
  };

  BD.findNodeByDomElement = function findNodeByDomElement(el, nodes) {
    const directId = el.getAttribute('data-node-id');
    if (directId) return nodes.find(n => n.id === directId) || null;

    const domId = (el.getAttribute('id') || '').toLowerCase();
    for (const n of nodes) {
      const needle = n.id.toLowerCase();
      if (domId === needle || domId.includes(`-${needle}-`) || domId.endsWith(`-${needle}`)) {
        return n;
      }
    }

    const text = (el.textContent || '').trim().toLowerCase();
    if (text) return nodes.find(n => text.includes(n.label.toLowerCase())) || null;
    return null;
  };
})();
