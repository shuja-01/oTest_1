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
              nodeSpacing: 56,
              rankSpacing: 76,
              padding: 22,
              htmlLabels: true,
              useMaxWidth: false,
              wrappingWidth: 260
            },
            sequence: {
              useMaxWidth: false,
              diagramMarginX: 40,
              diagramMarginY: 20,
              actorMargin: 60,
              boxMargin: 12,
              messageMargin: 42
            },
            themeVariables: {
              fontFamily: "Inter, 'Segoe UI', system-ui, sans-serif",
              fontSize: '14px',
              primaryColor: '#eef2ff',
              primaryBorderColor: '#4f46e5',
              primaryTextColor: '#0f172a',
              lineColor: '#64748b',
              edgeLabelBackground: '#ffffff',
              clusterBkg: '#f8fafc',
              clusterBorder: '#cbd5e1',
              actorBkg: '#eef2ff',
              actorBorder: '#4f46e5',
              actorTextColor: '#1e1b4b',
              signalColor: '#475569'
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

  BD.normalizeRenderedSvg = function normalizeRenderedSvg(svg) {
    if (!svg) return { width: 900, height: 600 };

    let w = 0;
    let h = 0;
    const vb = svg.viewBox?.baseVal;
    if (vb && vb.width > 0 && vb.height > 0) {
      w = Math.ceil(vb.width);
      h = Math.ceil(vb.height);
    } else {
      try {
        const box = svg.getBBox();
        if (box.width > 0 && box.height > 0) {
          const pad = 20;
          w = Math.ceil(box.width + pad * 2);
          h = Math.ceil(box.height + pad * 2);
          svg.setAttribute('viewBox', `${Math.floor(box.x - pad)} ${Math.floor(box.y - pad)} ${w} ${h}`);
        }
      } catch {
        // Ignore getBBox errors on detached SVGs
      }
    }

    if (w < 100) w = parseFloat(svg.getAttribute('width')) || 960;
    if (h < 100) h = parseFloat(svg.getAttribute('height')) || 600;

    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.style.width = `${w}px`;
    svg.style.height = `${h}px`;
    svg.style.maxWidth = 'none';
    svg.style.display = 'block';

    svg.querySelectorAll('.node rect').forEach(rect => {
      rect.setAttribute('rx', '12');
      rect.setAttribute('ry', '12');
    });
    svg.querySelectorAll('.cluster rect').forEach(rect => {
      rect.setAttribute('rx', '16');
      rect.setAttribute('ry', '16');
    });

    return { width: w, height: h };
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
    const nodeW = 248;
    const nodeH = 78;
    const gapX = 34;
    const padInnerX = 32;
    const padInnerTop = 52;
    const padInnerBottom = 26;
    const layerGapY = 66;
    const maxCols = 4;

    let maxRowWidth = 840;
    const layerLayouts = activeLayers.map(layer => {
      const list = nodesByLayer.get(layer.id) || [];
      const cols = Math.min(list.length, maxCols);
      const rows = Math.ceil(list.length / maxCols);
      const width = padInnerX * 2 + cols * nodeW + Math.max(cols - 1, 0) * gapX;
      const height = padInnerTop + rows * nodeH + Math.max(rows - 1, 0) * 30 + padInnerBottom;
      if (width > maxRowWidth) maxRowWidth = width;
      return { layer, list, cols, rows, width, height };
    });

    const canvasW = maxRowWidth + 96;
    let curY = 28;
    const nodePositions = new Map();
    const layerRectsSvg = [];
    const nodesSvg = [];

    layerLayouts.forEach(item => {
      const style = BD.LAYER_STYLES[item.layer.color] || BD.LAYER_STYLES.service;
      const boxX = Math.round((canvasW - maxRowWidth) / 2);
      const boxY = curY;

      layerRectsSvg.push(`
        <g class="layer-group">
          <rect x="${boxX}" y="${boxY}" width="${maxRowWidth}" height="${item.height}" rx="18"
            fill="${style.bg}" stroke="${style.stroke}" stroke-opacity="0.4" stroke-width="1.6" stroke-dasharray="6 4"/>
          <rect x="${boxX + 16}" y="${boxY + 12}" width="${Math.min(item.layer.label.length * 8.2 + 30, maxRowWidth - 32)}" height="26" rx="13"
            fill="${style.fill}" stroke="${style.stroke}" stroke-width="1.2"/>
          <text x="${boxX + 30}" y="${boxY + 29}" font-size="12" font-weight="700" fill="${style.text}">${BD.escapeHtml(item.layer.label)}</text>
        </g>
      `);

      item.list.forEach((node, idx) => {
        const row = Math.floor(idx / maxCols);
        const col = idx % maxCols;
        const rowCount = Math.min(item.list.length - row * maxCols, maxCols);
        const rowW = rowCount * nodeW + Math.max(rowCount - 1, 0) * gapX;
        const startX = boxX + Math.round((maxRowWidth - rowW) / 2);
        const nx = startX + col * (nodeW + gapX);
        const ny = boxY + padInnerTop + row * (nodeH + 30);

        nodePositions.set(node.id, {
          x: nx, y: ny, cx: nx + nodeW / 2, cy: ny + nodeH / 2,
          top: ny, bottom: ny + nodeH, left: nx, right: nx + nodeW
        });

        const nStyle = BD.LAYER_STYLES[node.colorKey || item.layer.color] || style;
        const title = node.label.length > 26 ? node.label.slice(0, 25) + '…' : node.label;
        const sub = (node.subtitle || (node.files?.[0] || '')).slice(0, 32);
        const fileCount = (node.files || []).length;

        nodesSvg.push(`
          <g data-node-id="${BD.escapeHtml(node.id)}" tabindex="0" role="button">
            <rect x="${nx}" y="${ny}" width="${nodeW}" height="${nodeH}" rx="14"
              fill="#ffffff" stroke="${nStyle.stroke}" stroke-width="2"
              style="filter:drop-shadow(0 6px 14px rgba(15,23,42,.08))"/>
            <rect x="${nx + 1}" y="${ny + 1}" width="8" height="${nodeH - 2}" rx="4" fill="${nStyle.stroke}"/>
            <text x="${nx + 20}" y="${ny + 31}" font-size="14" font-weight="700" fill="#0f172a">${BD.escapeHtml(title)}</text>
            <text x="${nx + 20}" y="${ny + 51}" font-size="11.5" fill="#64748b">${BD.escapeHtml(sub)}</text>
            ${fileCount ? `
              <rect x="${nx + nodeW - 58}" y="${ny + nodeH - 24}" width="46" height="17" rx="8" fill="${nStyle.fill}"/>
              <text x="${nx + nodeW - 35}" y="${ny + nodeH - 12}" text-anchor="middle" font-size="10" font-weight="700" fill="${nStyle.text}">${fileCount} file${fileCount > 1 ? 's' : ''}</text>
            ` : ''}
          </g>
        `);
      });

      curY += item.height + layerGapY;
    });

    const canvasH = curY + 14;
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
      const curveOffset = ((idx % 3) - 1) * 16;
      const pathD = Math.abs(fromPos.cy - toPos.cy) < 20
        ? `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${y1 - 28 + curveOffset} ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1 + curveOffset} ${midY}, ${x2 + curveOffset} ${midY}, ${x2} ${y2}`;

      const lblX = (x1 + x2) / 2 + curveOffset * 0.4;
      const lblY = Math.abs(fromPos.cy - toPos.cy) < 20 ? y1 - 16 : midY - 4;
      const lblText = edge.label ? (edge.label.length > 24 ? edge.label.slice(0, 23) + '…' : edge.label) : '';

      edgesSvg.push(`
        <g class="edge-group">
          <path d="${pathD}" fill="none" stroke="#64748b" stroke-width="2" marker-end="url(#arrowHead)" opacity="0.88"/>
          ${lblText ? `
            <rect x="${lblX - (lblText.length * 3.6 + 10)}" y="${lblY - 11}" width="${lblText.length * 7.2 + 20}" height="20" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.1"/>
            <text x="${lblX}" y="${lblY + 3}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">${BD.escapeHtml(lblText)}</text>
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
