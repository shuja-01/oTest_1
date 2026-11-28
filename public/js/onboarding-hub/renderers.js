window.OnboardingHub = window.OnboardingHub || {};

(() => {
  const OH = window.OnboardingHub;
  const $ = id => document.getElementById(id);

  OH.escapeHtml = function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  };

  OH.formatMarkdown = function formatMarkdown(text) {
    let html = OH.escapeHtml(text);
    html = html.replace(/\n{3,}/g, '\n\n');
    html = html.replace(/^###\s+(.*)$/gm, '<div style="font-weight:700;color:#1e293b;margin:10px 0 4px;font-size:14px">$1</div>');
    html = html.replace(/^##\s+(.*)$/gm, '<div style="font-weight:700;color:#4338ca;margin:12px 0 6px;font-size:15px">$1</div>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
    html = html.replace(/^[-*]\s+(.*)$/gm, '<div style="margin:4px 0;padding-left:14px">• $1</div>');
    html = html.replace(/\n/g, '<br>');
    return html;
  };

  OH.renderGlossary = function renderGlossary(currentPackResult) {
    const grid = $('glossaryGrid');
    const q = ($('glossarySearch').value || '').trim().toLowerCase();
    const list = (currentPackResult?.pack?.glossary || []).filter(g =>
      !q ||
      String(g.term || '').toLowerCase().includes(q) ||
      String(g.meaning || '').toLowerCase().includes(q)
    );

    if (list.length === 0) {
      grid.innerHTML = '<div class="muted">No matching glossary terms found.</div>';
      return;
    }

    grid.innerHTML = list.map(g => `
      <div class="glossary-card">
        ${g.source ? `<span class="glossary-source">${OH.escapeHtml(g.source)}</span>` : ''}
        <div class="glossary-term">${OH.escapeHtml(g.term)}</div>
        <div class="glossary-meaning">${OH.escapeHtml(g.meaning)}</div>
      </div>
    `).join('');
  };

  OH.renderSmes = function renderSmes(currentPackResult) {
    const grid = $('smeGrid');
    const smes = currentPackResult?.smes || [];
    if (smes.length === 0) {
      grid.innerHTML = '<div class="muted">Load a Bitbucket repository or Confluence pages to auto-discover active contributors and SMEs.</div>';
      return;
    }

    grid.innerHTML = smes.map(p => `
      <div class="sme-card">
        <div class="sme-name">👤 ${OH.escapeHtml(p.name)}</div>
        <div class="sme-tags">
          ${(p.sources || []).map(s => `<span class="sme-tag">${OH.escapeHtml(s)}</span>`).join('')}
          <span class="sme-tag" style="background:#eef2ff;color:#4338ca;border-color:#c7d2fe">${p.contributions} activity</span>
        </div>
        <div style="font-size:12px;color:#475569;line-height:1.5">
          ${(p.highlights || []).map(h => `• ${OH.escapeHtml(h)}`).join('<br>')}
        </div>
      </div>
    `).join('');
  };

  OH.renderChecklist = function renderChecklist(currentPackResult) {
    const container = $('checklistContainer');
    const items = currentPackResult?.pack?.checklist || [];
    const storageKey = `kt_checks_${currentPackResult?.pack?.title || 'default'}`;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch {}

    if (items.length === 0) {
      container.innerHTML = '<div class="muted">No checklist items generated.</div>';
      $('checklistProgress').textContent = '0 / 0 completed';
      return;
    }

    const updateProgress = () => {
      const done = items.filter((_, i) => saved[i]).length;
      $('checklistProgress').textContent = `${done} / ${items.length} completed`;
    };

    container.innerHTML = items.map((item, idx) => `
      <div class="check-item ${saved[idx] ? 'done' : ''}" data-cidx="${idx}">
        <input type="checkbox" ${saved[idx] ? 'checked' : ''} data-check-idx="${idx}" />
        <div>
          <div><span class="day-pill">${OH.escapeHtml(item.day || `Step ${idx + 1}`)}</span><strong>${OH.escapeHtml(item.task)}</strong></div>
          ${item.why ? `<div class="muted" style="font-size:12px;margin-top:3px">${OH.escapeHtml(item.why)}</div>` : ''}
        </div>
      </div>
    `).join('');

    updateProgress();

    container.querySelectorAll('[data-check-idx]').forEach(cb => {
      cb.addEventListener('change', () => {
        const idx = Number(cb.dataset.checkIdx);
        saved[idx] = cb.checked;
        try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch {}
        cb.closest('.check-item').classList.toggle('done', cb.checked);
        updateProgress();
      });
    });
  };

  OH.renderPack = function renderPack(result) {
    const pack = result.pack;
    $('packOutputCard').classList.remove('hidden');

    $('ktTitle').textContent = pack.title || 'New Joiner Onboarding Pack';
    $('ktSubtitle').textContent = `${pack.subtitle || ''} • Sources: ${(result.activeSources || []).map(s => `${s.label} (${s.detail})`).join(' • ')}`;
    $('ktExecSummary').textContent = pack.executiveSummary || '';

    $('ktSectionsContainer').innerHTML = (pack.sections || []).map(sec => `
      <div class="kt-section">
        <h4>${OH.escapeHtml(sec.heading)}</h4>
        <div class="kt-body">${OH.formatMarkdown(sec.markdown || '')}</div>
      </div>
    `).join('');

    $('glossaryCount').textContent = (pack.glossary || []).length;
    $('smeCount').textContent = (result.smes || []).length;
    $('checkCount').textContent = (pack.checklist || []).length;
    $('openDiagramFromKtBtn').classList.toggle('hidden', !result.hasBitbucketDiagram);

    OH.renderGlossary(result);
    OH.renderSmes(result);
    OH.renderChecklist(result);
  };

  OH.renderQuiz = function renderQuiz(quizData) {
    const quizAnswers = {};
    $('quizScoreBanner').classList.add('hidden');
    const container = $('quizContainer');
    const questions = quizData.questions || [];

    container.innerHTML = questions.map((q, qIdx) => `
      <div class="quiz-card" data-qidx="${qIdx}">
        <div style="font-weight:700;font-size:14px;color:#0f172a">Q${qIdx + 1}. ${OH.escapeHtml(q.question)}</div>
        <div>
          ${q.options.map((opt, oIdx) => `
            <button type="button" class="quiz-opt" data-q="${qIdx}" data-o="${oIdx}">${String.fromCharCode(65 + oIdx)}. ${OH.escapeHtml(opt)}</button>
          `).join('')}
        </div>
        <div class="quiz-explain hidden" id="quizExplain_${qIdx}"></div>
      </div>
    `).join('');

    container.querySelectorAll('.quiz-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const qIdx = Number(btn.dataset.q);
        const oIdx = Number(btn.dataset.o);
        if (quizAnswers[qIdx] !== undefined) return;
        quizAnswers[qIdx] = oIdx;

        const qObj = questions[qIdx];
        const card = container.querySelector(`.quiz-card[data-qidx="${qIdx}"]`);
        card.querySelectorAll('.quiz-opt').forEach(b => {
          b.disabled = true;
          const idx = Number(b.dataset.o);
          if (idx === qObj.correctIndex) b.classList.add('correct');
          else if (idx === oIdx) b.classList.add('wrong');
        });

        const exp = $(`quizExplain_${qIdx}`);
        exp.classList.remove('hidden');
        exp.innerHTML = `<strong>${oIdx === qObj.correctIndex ? '✓ Correct!' : '✕ Not quite.'}</strong> ${OH.escapeHtml(qObj.explanation || '')}`;

        const answeredCount = Object.keys(quizAnswers).length;
        if (answeredCount === questions.length) {
          const score = questions.filter((q, i) => quizAnswers[i] === q.correctIndex).length;
          const banner = $('quizScoreBanner');
          banner.classList.remove('hidden');
          banner.innerHTML = `<strong>🎯 Quiz Complete: You scored ${score} / ${questions.length}!</strong>`;
        }
      });
    });
  };
})();
