'use strict';

(function attachIssueFinderRenderers(global) {
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function renderVerdict(data) {
    const banner = document.getElementById('verdictBanner');
    const badge = document.getElementById('verdictBadge');
    const title = document.getElementById('verdictTitle');
    const summary = document.getElementById('verdictSummary');
    if (!banner || !data?.verdict) return;

    const code = data.verdict.code || 'LOW_OVERLAP';
    banner.className = 'if-verdict ' + (
      code === 'LIKELY_DUPLICATE' ? 'v-dup' :
      code === 'POSSIBLE_OVERLAP' ? 'v-overlap' :
      code === 'NO_MATCHES' ? 'v-clear' : 'v-low'
    );
    badge.textContent = code.replace(/_/g, ' ');
    title.textContent = data.verdict.title || 'Search Complete';
    summary.textContent = data.verdict.summary || '';
  }

  function renderImageAnalysis(data, onUseText) {
    const card = document.getElementById('imageAnalysisCard');
    if (!card) return;
    const img = data?.imageAnalysis;
    if (!img) {
      card.classList.add('hidden');
      card.innerHTML = '';
      return;
    }
    card.classList.remove('hidden');
    const modBadge = img.screenOrModule ? `<span class="if-badge">Screen: ${esc(img.screenOrModule)}</span>` : '';
    const ocrHtml = img.extractedText
      ? `<div class="if-img-ocr"><strong>Visible Text / Errors:</strong> ${esc(img.extractedText)}</div>`
      : '';
    card.innerHTML = `
      <div class="if-img-analysis-head">
        <div class="if-key-row">
          <strong>📷 Extracted from Screenshot (${esc(img.fileName || 'image')})</strong>
          ${modBadge}
        </div>
        <button type="button" class="btn sm" id="useExtractedTextBtn">✎ Copy into Search Box</button>
      </div>
      <p>${esc(img.issueSummary || '')}</p>
      ${ocrHtml}
    `;
    const btn = document.getElementById('useExtractedTextBtn');
    if (btn && typeof onUseText === 'function') {
      btn.addEventListener('click', () => onUseText(img.effectiveQuery || img.issueSummary || ''));
    }
  }

  function renderEnrichment(data) {
    const el = document.getElementById('enrichmentStrip');
    if (!el || !data) return;

    const plan = data.queryPlan || {};
    const stats = data.stats || {};
    const kwHtml = (plan.coreKeywords || []).map(k => `<span class="if-term-pill">${esc(k)}</span>`).join('');
    const synHtml = (plan.synonyms || []).slice(0, 6).map(s => `<span class="if-term-pill syn">${esc(s)}</span>`).join('');
    const warnHtml = stats.aiWarning ? `<div class="muted" style="width:100%;font-size:11.5px;margin-top:4px">⚠ ${esc(stats.aiWarning)}</div>` : '';

    el.innerHTML = `
      <div class="if-enrich-terms">
        <strong>Intent:</strong>
        <span>${esc(plan.interpretedQuery || data.query)}</span>
        ${kwHtml}${synHtml}
      </div>
      <div class="muted" style="white-space:nowrap">
        ${stats.candidateCount || 0} candidates • ${stats.aiRerankedCount || 0} AI-scored • ${((stats.durationMs || 0) / 1000).toFixed(1)}s
      </div>
      ${warnHtml}
    `;
  }

  function renderTypeTabs(data, activeType, onPick) {
    const el = document.getElementById('typeTabs');
    if (!el) return;
    const counts = data?.issueTypeCounts || {};
    const total = (data?.results || []).length;
    const types = Object.entries(counts).sort((a, b) => b[1] - a[1]);

    const items = [['ALL', total], ...types];
    el.innerHTML = items.map(([type, count]) => {
      const cls = activeType === type ? 'chip active' : 'chip';
      const label = type === 'ALL' ? `All Types (${count})` : `${type} (${count})`;
      return `<button type="button" class="${cls}" data-type="${esc(type)}">${esc(label)}</button>`;
    }).join('');

    el.querySelectorAll('button[data-type]').forEach(btn => {
      btn.addEventListener('click', () => onPick(btn.dataset.type));
    });
  }

  function renderResultsList(items, selectedKey, onSelect) {
    const meta = document.getElementById('listMeta');
    const list = document.getElementById('resultsList');
    if (!list || !meta) return;

    meta.textContent = `Showing ${items.length} matching ticket${items.length === 1 ? '' : 's'} (click any ticket or use ↑/↓ keys to inspect)`;

    if (!items.length) {
      list.innerHTML = `<div class="card" style="padding:24px;text-align:center"><strong>No tickets match the current filter</strong><div class="muted" style="margin-top:4px;font-size:12.5px">Try switching Match Tier to All or clearing the filter box.</div></div>`;
      return;
    }

    list.innerHTML = items.map(item => {
      const selCls = item.key === selectedKey ? 'if-card selected' : 'if-card';
      const signals = (item.matchSignals || []).slice(0, 3).map(s => `<span class="if-sig">${esc(s)}</span>`).join('');
      const aiTag = item.aiScored ? `AI ${item.aiRelevance}%` : `Keyword ${item.keywordScore}%`;
      return `
        <article class="${selCls}" data-key="${esc(item.key)}" tabindex="0">
          <div class="if-card-top">
            <div class="if-key-row">
              <span class="if-key">${esc(item.key)}</span>
              <span class="if-badge">${esc(item.issueType)}</span>
              <span class="if-badge">${esc(item.status)}</span>
            </div>
            <span class="if-score-pill ${esc(item.matchTier)}">${item.overallScore}% Match</span>
          </div>
          <h4 class="if-card-title">${esc(item.summary)}</h4>
          <p class="if-card-why">${esc(item.explanation)}</p>
          <div class="if-card-foot">
            <div class="if-signals">${signals}</div>
            <span>${esc(aiTag)} • Updated ${formatDate(item.updated)}</span>
          </div>
        </article>
      `;
    }).join('');

    list.querySelectorAll('.if-card[data-key]').forEach(card => {
      card.addEventListener('click', () => onSelect(card.dataset.key));
      card.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(card.dataset.key);
        }
      });
    });
  }

  function renderInspector(item) {
    const panel = document.getElementById('inspectorPanel');
    if (!panel) return;
    if (!item) {
      panel.innerHTML = `<div class="muted" style="padding:20px;text-align:center">Select a ticket from the list to inspect full similarity reasoning, description, links, and recent comments.</div>`;
      return;
    }

    const sharedHtml = (item.sharedConcepts || []).length
      ? `<ul class="if-ul">${item.sharedConcepts.map(c => `<li>${esc(c)}</li>`).join('')}</ul>`
      : '<span class="muted">No specific shared concepts listed.</span>';

    const diffHtml = (item.importantDifferences || []).length
      ? `<ul class="if-ul">${item.importantDifferences.map(d => `<li>${esc(d)}</li>`).join('')}</ul>`
      : '<span class="muted">No major differences flagged.</span>';

    const linksHtml = (item.linkedIssues || []).length
      ? item.linkedIssues.map(l => `<div class="if-comment"><strong>${esc(l.key)}</strong> (${esc(l.relation)}) — ${esc(l.summary)} <span class="muted">[${esc(l.status)}]</span></div>`).join('')
      : '<span class="muted">No linked issues.</span>';

    const commentsHtml = (item.comments || []).length
      ? item.comments.map(c => `
          <div class="if-comment">
            <div class="if-comment-head"><strong>${esc(c.author)}</strong><span>${formatDate(c.created)}</span></div>
            <div>${esc(c.body)}</div>
          </div>
        `).join('')
      : '<span class="muted">No recent comments.</span>';

    const jiraLink = item.url
      ? `<a class="btn sm primary" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;white-space:nowrap">Open in Jira ↗</a>`
      : '';

    panel.innerHTML = `
      <div class="if-ins-head">
        <div>
          <div class="if-key-row">
            <span class="if-key">${esc(item.key)}</span>
            <span class="if-badge">${esc(item.issueType)}</span>
            <span class="if-badge">${esc(item.status)}</span>
            ${item.resolution ? `<span class="if-badge">Resolution: ${esc(item.resolution)}</span>` : ''}
          </div>
          <h3>${esc(item.summary)}</h3>
        </div>
        ${jiraLink}
      </div>

      <div class="if-score-grid">
        <div class="if-score-box"><span>Overall Match</span><strong>${item.overallScore}%</strong></div>
        <div class="if-score-box"><span>AI Relevance</span><strong>${item.aiScored ? `${item.aiRelevance}%` : 'N/A'}</strong></div>
        <div class="if-score-box"><span>Keyword Score</span><strong>${item.keywordScore}%</strong></div>
      </div>

      <div class="if-ins-section">
        <h4>Similarity Assessment (${esc(item.confidence)} Confidence)</h4>
        <div class="if-ins-box">${esc(item.explanation)}</div>
      </div>

      <div class="if-kv-grid">
        <div><small>Program / Project</small><b>${esc(item.programProject || '—')}</b></div>
        <div><small>Priority</small><b>${esc(item.priority || '—')}</b></div>
        <div><small>Assignee</small><b>${esc(item.assignee || 'Unassigned')}</b></div>
        <div><small>Updated</small><b>${formatDate(item.updated)}</b></div>
      </div>

      <div class="if-ins-section">
        <h4>Shared Concepts</h4>
        ${sharedHtml}
      </div>

      <div class="if-ins-section">
        <h4>Important Differences</h4>
        ${diffHtml}
      </div>

      <div class="if-ins-section">
        <h4>Description</h4>
        <div class="if-ins-box">${esc(item.description || 'No description provided in Jira.')}</div>
      </div>

      <div class="if-ins-section">
        <h4>Linked Issues (${(item.linkedIssues || []).length})</h4>
        ${linksHtml}
      </div>

      <div class="if-ins-section">
        <h4>Recent Comments (${item.commentCount || 0})</h4>
        ${commentsHtml}
      </div>
    `;
  }

  function buildMarkdownSummary(data) {
    const lines = [
      `## Similar Jira Issue Check`,
      `**Query:** ${data.query}`,
      `**Verdict:** ${data.verdict?.title || ''} — ${data.verdict?.summary || ''}`,
      `**Scope:** Program=${data.scope?.programProject || 'ALL'}, Type=${data.scope?.issueType || 'ALL'}, IncludeResolved=${Boolean(data.scope?.includeResolved)}`,
      '',
      '| Key | Score | Type | Status | Summary |',
      '|---|---:|---|---|---|'
    ];
    for (const r of (data.results || []).slice(0, 15)) {
      const safeSum = String(r.summary || '').replace(/\|/g, '/');
      lines.push(`| ${r.key} | ${r.overallScore}% | ${r.issueType} | ${r.status} | ${safeSum} |`);
    }
    return lines.join('\n');
  }

  function buildCsvExport(data) {
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Key', 'OverallScore', 'AIRelevance', 'KeywordScore', 'IssueType', 'Status', 'Resolution', 'ProgramProject', 'Updated', 'Summary', 'Explanation', 'URL'].map(cell).join(',')
    ];
    for (const r of data.results || []) {
      rows.push([
        r.key, r.overallScore, r.aiScored ? r.aiRelevance : '', r.keywordScore,
        r.issueType, r.status, r.resolution, r.programProject, r.updated,
        r.summary, r.explanation, r.url
      ].map(cell).join(','));
    }
    return rows.join('\r\n');
  }

  global.IssueFinderRenderers = {
    renderVerdict,
    renderImageAnalysis,
    renderEnrichment,
    renderTypeTabs,
    renderResultsList,
    renderInspector,
    buildMarkdownSummary,
    buildCsvExport
  };
})(window);
