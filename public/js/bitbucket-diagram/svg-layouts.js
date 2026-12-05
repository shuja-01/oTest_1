window.BitbucketDiagram = window.BitbucketDiagram || {};

(() => {
  const BD = window.BitbucketDiagram;

  function getThemeColors() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      isDark,
      cardFill: isDark ? '#161b22' : '#ffffff',
      titleFill: isDark ? '#e6edf3' : '#172b4d',
      subFill: isDark ? '#9fadbc' : '#5e6c84',
      edgeStroke: isDark ? '#579dff' : '#0052cc',
      returnStroke: isDark ? '#9fadbc' : '#5e6c84',
      lblFill: isDark ? '#1d2125' : '#ffffff',
      lblStroke: isDark ? '#38414a' : '#cbd5e1',
      lblText: isDark ? '#e6edf3' : '#172b4d',
      laneBg: isDark ? '#121820' : '#f7faff',
      laneStroke: isDark ? '#264973' : '#cce0ff',
      lifeline: isDark ? '#38414a' : '#b3c2d6',
      activation: isDark ? '#1c2b41' : '#e9f2ff'
    };
  }

  function svgDefs(tc) {
    return `<defs>
      <marker id="arrowHead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
        <polygon points="0 0, 10 3.5, 0 7" fill="${tc.edgeStroke}"/>
      </marker>
      <marker id="arrowReturn" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
        <polygon points="0 0, 10 3.5, 0 7" fill="${tc.returnStroke}"/>
      </marker>
    </defs>`;
  }

  function trimTxt(s, max) {
    const str = String(s || '');
    return str.length > max ? str.slice(0, max - 1) + '…' : str;
  }

  function renderCard(node, x, y, w, h, stroke, badgeText, tc) {
    const title = trimTxt(node.label, 24);
    const sub = trimTxt(node.subtitle || node.files?.[0] || '', 30);
    return `
      <g data-node-id="${BD.escapeHtml(node.id)}" tabindex="0" role="button">
        <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12"
          fill="${tc.cardFill}" stroke="${stroke}" stroke-width="2"/>
        <rect x="${x + 1}" y="${y + 1}" width="7" height="${h - 2}" rx="3.5" fill="${stroke}"/>
        <text x="${x + 18}" y="${y + 28}" font-size="13.5" font-weight="700" fill="${tc.titleFill}">${BD.escapeHtml(title)}</text>
        <text x="${x + 18}" y="${y + 47}" font-size="11" fill="${tc.subFill}">${BD.escapeHtml(sub)}</text>
        ${badgeText ? `
          <rect x="${x + 18}" y="${y + h - 22}" width="${Math.min(badgeText.length * 6.4 + 16, w - 30)}" height="16" rx="8" fill="${tc.activation}" stroke="${stroke}" stroke-opacity="0.5"/>
          <text x="${x + 26}" y="${y + h - 11}" font-size="9.5" font-weight="700" fill="${tc.edgeStroke}">${BD.escapeHtml(badgeText)}</text>
        ` : ''}
      </g>`;
  }

  // 1. REQUEST & DATA FLOW — Left-to-Right Horizontal Swimlane Pipeline
  BD.renderDataflowSvg = function renderDataflowSvg(diagram) {
    const tc = getThemeColors();
    const layers = Array.isArray(diagram.layers) && diagram.layers.length
      ? diagram.layers
      : [{ id: 'stage1', label: 'Pipeline Stage', color: 'api' }];
    const nodes = Array.isArray(diagram.nodes) ? diagram.nodes : [];
    const edges = Array.isArray(diagram.edges) ? diagram.edges : [];

    const byLayer = new Map();
    layers.forEach(l => byLayer.set(l.id, []));
    nodes.forEach(n => {
      const lid = byLayer.has(n.layer) ? n.layer : layers[0].id;
      byLayer.get(lid).push(n);
    });
    const active = layers.filter(l => (byLayer.get(l.id) || []).length > 0);

    const colW = 264;
    const colGap = 92;
    const nodeW = 224;
    const nodeH = 78;
    const nodeGapY = 30;
    const headerH = 56;
    const maxNodesInCol = Math.max(1, ...active.map(l => (byLayer.get(l.id) || []).length));
    const laneH = headerH + maxNodesInCol * nodeH + Math.max(maxNodesInCol - 1, 0) * nodeGapY + 34;
    const canvasW = 48 + active.length * colW + Math.max(active.length - 1, 0) * colGap + 48;
    const canvasH = laneH + 72;

    const pos = new Map();
    const lanesSvg = [];
    const nodesSvg = [];

    active.forEach((layer, cIdx) => {
      const list = byLayer.get(layer.id) || [];
      const st = BD.LAYER_STYLES[layer.color] || BD.LAYER_STYLES.api;
      const lx = 48 + cIdx * (colW + colGap);
      const ly = 32;

      lanesSvg.push(`
        <g class="lane-col">
          <rect x="${lx}" y="${ly}" width="${colW}" height="${laneH}" rx="14"
            fill="${tc.laneBg}" stroke="${tc.laneStroke}" stroke-width="1.5"/>
          <rect x="${lx}" y="${ly}" width="${colW}" height="38" rx="14" fill="${st.stroke}"/>
          <text x="${lx + 14}" y="${ly + 24}" font-size="12" font-weight="700" fill="#ffffff">STAGE ${cIdx + 1}: ${BD.escapeHtml(trimTxt(layer.label, 24))}</text>
        </g>`);

      const totalStackH = list.length * nodeH + Math.max(list.length - 1, 0) * nodeGapY;
      const startY = ly + headerH + Math.round((laneH - headerH - 22 - totalStackH) / 2);

      list.forEach((node, rIdx) => {
        const nx = lx + Math.round((colW - nodeW) / 2);
        const ny = startY + rIdx * (nodeH + nodeGapY);
        pos.set(node.id, { x: nx, y: ny, cx: nx + nodeW / 2, cy: ny + nodeH / 2, left: nx, right: nx + nodeW, top: ny, bottom: ny + nodeH });
        const fc = (node.files || []).length;
        nodesSvg.push(renderCard(node, nx, ny, nodeW, nodeH, st.stroke, fc ? `${fc} file${fc > 1 ? 's' : ''}` : '', tc));
      });
    });

    const edgesSvg = [];
    edges.forEach((edge, idx) => {
      const a = pos.get(edge.from);
      const b = pos.get(edge.to);
      if (!a || !b) return;
      const sameCol = Math.abs(a.cx - b.cx) < 20;
      const fwd = a.cx <= b.cx;
      const x1 = sameCol ? a.cx : (fwd ? a.right : a.left);
      const y1 = sameCol ? (a.cy < b.cy ? a.bottom : a.top) : a.cy;
      const x2 = sameCol ? b.cx : (fwd ? b.left : b.right);
      const y2 = sameCol ? (a.cy < b.cy ? b.top : b.bottom) : b.cy;
      const dx = Math.max(Math.abs(x2 - x1) * 0.45, 42);
      const pathD = sameCol
        ? `M ${x1} ${y1} L ${x2} ${y2}`
        : `M ${x1} ${y1} C ${fwd ? x1 + dx : x1 - dx} ${y1}, ${fwd ? x2 - dx : x2 + dx} ${y2}, ${x2} ${y2}`;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 + ((idx % 3) - 1) * 12;
      const lbl = trimTxt(edge.label || `Step ${idx + 1}`, 22);
      const badgeW = lbl.length * 6.5 + 32;

      edgesSvg.push(`
        <g class="edge-group">
          <path d="${pathD}" fill="none" stroke="${fwd ? tc.edgeStroke : tc.returnStroke}" stroke-width="2.2"
            ${!fwd || edge.dashed ? 'stroke-dasharray="6 4"' : ''} marker-end="url(#${fwd ? 'arrowHead' : 'arrowReturn'})"/>
          <rect x="${mx - badgeW / 2}" y="${my - 11}" width="${badgeW}" height="22" rx="11" fill="${tc.lblFill}" stroke="${tc.lblStroke}"/>
          <circle cx="${mx - badgeW / 2 + 12}" cy="${my}" r="8" fill="${tc.edgeStroke}"/>
          <text x="${mx - badgeW / 2 + 12}" y="${my + 3.5}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ffffff">${idx + 1}</text>
          <text x="${mx + 8}" y="${my + 3.5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${tc.lblText}">${BD.escapeHtml(lbl)}</text>
        </g>`);
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">${svgDefs(tc)}${lanesSvg.join('')}${edgesSvg.join('')}${nodesSvg.join('')}</svg>`;
  };

  // 2. MODULE DEPENDENCIES — 3-Column Hub-and-Spoke Coupling Graph (Callers -> Core Hubs -> Leaf Dependencies)
  BD.renderDependenciesSvg = function renderDependenciesSvg(diagram) {
    const tc = getThemeColors();
    const nodes = Array.isArray(diagram.nodes) ? diagram.nodes : [];
    const edges = Array.isArray(diagram.edges) ? diagram.edges : [];

    const inDeg = new Map();
    const outDeg = new Map();
    nodes.forEach(n => { inDeg.set(n.id, 0); outDeg.set(n.id, 0); });
    edges.forEach(e => {
      if (outDeg.has(e.from)) outDeg.set(e.from, outDeg.get(e.from) + 1);
      if (inDeg.has(e.to)) inDeg.set(e.to, inDeg.get(e.to) + 1);
    });

    const leftCol = [];
    const centerCol = [];
    const rightCol = [];

    nodes.forEach(n => {
      const i = inDeg.get(n.id) || 0;
      const o = outDeg.get(n.id) || 0;
      if (i === 0 && o > 0) leftCol.push(n);
      else if (o === 0 && i > 0) rightCol.push(n);
      else centerCol.push(n);
    });

    // Balance if one column is empty
    if (!centerCol.length && leftCol.length > 1) centerCol.push(leftCol.pop());
    if (!leftCol.length && centerCol.length > 2) leftCol.push(centerCol.shift());
    if (!rightCol.length && centerCol.length > 2) rightCol.push(centerCol.pop());

    centerCol.sort((a, b) => ((inDeg.get(b.id) + outDeg.get(b.id)) - (inDeg.get(a.id) + outDeg.get(a.id))));

    const columns = [
      { title: 'ENTRYPOINTS / CALLERS', color: '#0070ad', list: leftCol },
      { title: 'CORE HUB MODULES', color: '#0052cc', list: centerCol },
      { title: 'LEAF DEPENDENCIES & CLIENTS', color: '#00875a', list: rightCol }
    ].filter(c => c.list.length > 0);

    const colW = 286;
    const colGap = 118;
    const nodeW = 248;
    const nodeH = 82;
    const gapY = 26;
    const maxLen = Math.max(1, ...columns.map(c => c.list.length));
    const colH = 64 + maxLen * nodeH + Math.max(maxLen - 1, 0) * gapY + 28;
    const canvasW = 54 + columns.length * colW + Math.max(columns.length - 1, 0) * colGap + 54;
    const canvasH = colH + 64;

    const pos = new Map();
    const bgSvg = [];
    const nodesSvg = [];

    columns.forEach((col, cIdx) => {
      const cx = 54 + cIdx * (colW + colGap);
      bgSvg.push(`
        <rect x="${cx}" y="28" width="${colW}" height="${colH}" rx="14"
          fill="${tc.laneBg}" stroke="${tc.laneStroke}" stroke-dasharray="5 4" stroke-width="1.4"/>
        <text x="${cx + colW / 2}" y="52" text-anchor="middle" font-size="11.5" font-weight="800" fill="${col.color}">${col.title} (${col.list.length})</text>
      `);

      const stackH = col.list.length * nodeH + Math.max(col.list.length - 1, 0) * gapY;
      const startY = 70 + Math.round((colH - 64 - stackH) / 2);

      col.list.forEach((node, rIdx) => {
        const nx = cx + Math.round((colW - nodeW) / 2);
        const ny = startY + rIdx * (nodeH + gapY);
        pos.set(node.id, { cx: nx + nodeW / 2, cy: ny + nodeH / 2, left: nx, right: nx + nodeW, top: ny, bottom: ny + nodeH });
        const i = inDeg.get(node.id) || 0;
        const o = outDeg.get(node.id) || 0;
        const badge = `← ${i} in • ${o} out →`;
        nodesSvg.push(renderCard(node, nx, ny, nodeW, nodeH, col.color, badge, tc));
      });
    });

    const edgesSvg = [];
    edges.forEach((edge, idx) => {
      const a = pos.get(edge.from);
      const b = pos.get(edge.to);
      if (!a || !b) return;
      const sameCol = Math.abs(a.cx - b.cx) < 20;
      const fwd = a.cx <= b.cx;
      const x1 = sameCol ? a.right : (fwd ? a.right : a.left);
      const y1 = a.cy;
      const x2 = sameCol ? b.right : (fwd ? b.left : b.right);
      const y2 = b.cy;
      const bend = sameCol ? 44 + (idx % 3) * 14 : Math.max(Math.abs(x2 - x1) * 0.45, 50);
      const pathD = sameCol
        ? `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 + bend} ${y2}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${fwd ? x1 + bend : x1 - bend} ${y1}, ${fwd ? x2 - bend : x2 + bend} ${y2}, ${x2} ${y2}`;
      const lbl = trimTxt(edge.label || 'imports', 18);
      const lx = sameCol ? x1 + bend * 0.72 : (x1 + x2) / 2;
      const ly = (y1 + y2) / 2 + ((idx % 3) - 1) * 10;

      edgesSvg.push(`
        <g class="edge-group">
          <path d="${pathD}" fill="none" stroke="${tc.edgeStroke}" stroke-width="1.8" opacity="0.85" marker-end="url(#arrowHead)"/>
          <rect x="${lx - lbl.length * 3.4 - 8}" y="${ly - 9}" width="${lbl.length * 6.8 + 16}" height="18" rx="9" fill="${tc.lblFill}" stroke="${tc.lblStroke}"/>
          <text x="${lx}" y="${ly + 3}" text-anchor="middle" font-size="10" font-weight="600" fill="${tc.lblText}">${BD.escapeHtml(lbl)}</text>
        </g>`);
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">${svgDefs(tc)}${bgSvg.join('')}${edgesSvg.join('')}${nodesSvg.join('')}</svg>`;
  };

  // 3. TRUE UML SEQUENCE DIAGRAM — Participants + Vertical Lifelines + Chronological Numbered Message Arrows
  BD.renderSequenceSvg = function renderSequenceSvg(diagram) {
    const tc = getThemeColors();
    const nodes = (Array.isArray(diagram.nodes) ? diagram.nodes : []).slice(0, 10);
    const rawEdges = Array.isArray(diagram.edges) ? diagram.edges : [];
    if (!nodes.length) return '';

    const nodeIndex = new Map(nodes.map((n, i) => [n.id, i]));
    let steps = rawEdges.filter(e => nodeIndex.has(e.from) && nodeIndex.has(e.to) && e.from !== e.to);
    if (!steps.length && nodes.length >= 2) {
      steps = nodes.slice(0, -1).map((n, i) => ({ from: n.id, to: nodes[i + 1].id, label: 'calls' }));
    }

    const pW = 178;
    const pH = 58;
    const pGap = 44;
    const topY = 28;
    const stepH = 56;
    const firstStepY = topY + pH + 44;
    const bottomY = firstStepY + Math.max(steps.length, 1) * stepH + 26;
    const canvasW = 48 + nodes.length * pW + Math.max(nodes.length - 1, 0) * pGap + 48;
    const canvasH = bottomY + pH + 30;

    const colX = new Map();
    const lifelinesSvg = [];
    const headersSvg = [];

    nodes.forEach((node, idx) => {
      const x = 48 + idx * (pW + pGap);
      const cx = x + pW / 2;
      colX.set(node.id, cx);
      const st = BD.LAYER_STYLES[node.colorKey || node.layer] || BD.LAYER_STYLES.service;

      lifelinesSvg.push(`
        <line x1="${cx}" y1="${topY + pH}" x2="${cx}" y2="${bottomY}" stroke="${tc.lifeline}" stroke-width="2" stroke-dasharray="6 5"/>
      `);

      [topY, bottomY].forEach(y => {
        headersSvg.push(`
          <g data-node-id="${BD.escapeHtml(node.id)}" tabindex="0" role="button">
            <rect x="${x}" y="${y}" width="${pW}" height="${pH}" rx="10" fill="${tc.cardFill}" stroke="${st.stroke}" stroke-width="2"/>
            <rect x="${x}" y="${y}" width="${pW}" height="6" rx="3" fill="${st.stroke}"/>
            <text x="${cx}" y="${y + 29}" text-anchor="middle" font-size="12.5" font-weight="700" fill="${tc.titleFill}">${BD.escapeHtml(trimTxt(node.label, 20))}</text>
            <text x="${cx}" y="${y + 46}" text-anchor="middle" font-size="10.5" fill="${tc.subFill}">${BD.escapeHtml(trimTxt(node.subtitle || '', 23))}</text>
          </g>`);
      });
    });

    const msgsSvg = [];
    steps.forEach((step, idx) => {
      const x1 = colX.get(step.from);
      const x2 = colX.get(step.to);
      const y = firstStepY + idx * stepH;
      const isReturn = Boolean(step.dashed) || (x2 < x1 && /return|response|reply|result|200|ack/i.test(step.label || ''));
      const dir = x2 >= x1 ? 1 : -1;
      const sx1 = x1 + dir * 7;
      const sx2 = x2 - dir * 7;
      const mx = (x1 + x2) / 2;
      const lbl = trimTxt(step.label || (isReturn ? 'Response' : 'Calls'), 32);
      const pillW = Math.min(lbl.length * 6.4 + 34, Math.max(Math.abs(x2 - x1) - 18, 120));

      msgsSvg.push(`
        <g class="seq-step">
          <rect x="${x1 - 5}" y="${y - 10}" width="10" height="24" rx="3" fill="${tc.activation}" stroke="${tc.edgeStroke}" stroke-width="1.2"/>
          <rect x="${x2 - 5}" y="${y - 4}" width="10" height="24" rx="3" fill="${tc.activation}" stroke="${tc.edgeStroke}" stroke-width="1.2"/>
          <line x1="${sx1}" y1="${y}" x2="${sx2}" y2="${y}" stroke="${isReturn ? tc.returnStroke : tc.edgeStroke}" stroke-width="2.2"
            ${isReturn ? 'stroke-dasharray="6 4"' : ''} marker-end="url(#${isReturn ? 'arrowReturn' : 'arrowHead'})"/>
          <rect x="${mx - pillW / 2}" y="${y - 24}" width="${pillW}" height="20" rx="10" fill="${tc.lblFill}" stroke="${tc.lblStroke}"/>
          <circle cx="${mx - pillW / 2 + 11}" cy="${y - 14}" r="7.5" fill="${isReturn ? tc.returnStroke : tc.edgeStroke}"/>
          <text x="${mx - pillW / 2 + 11}" y="${y - 10.5}" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">${idx + 1}</text>
          <text x="${mx + 8}" y="${y - 10.5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${tc.lblText}">${BD.escapeHtml(lbl)}</text>
        </g>`);
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">${svgDefs(tc)}${lifelinesSvg.join('')}${msgsSvg.join('')}${headersSvg.join('')}</svg>`;
  };
})();
