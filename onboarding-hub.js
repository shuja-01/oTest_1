(() => {
  let selectedRole = 'general';
  let currentPackResult = null;
  let currentQuiz = null;
  let quizAnswers = {};
  let toastTimer = null;

  const $ = id => document.getElementById(id);

  function showToast(msg, type = '') {
    const el = $('toast');
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3400);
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
    html = html.replace(/^###\s+(.*)$/gm, '<div style="font-weight:700;color:#1e293b;margin:10px 0 4px;font-size:14px">$1</div>');
    html = html.replace(/^##\s+(.*)$/gm, '<div style="font-weight:700;color:#4338ca;margin:12px 0 6px;font-size:15px">$1</div>');
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
    html = html.replace(/^[-*]\s+(.*)$/gm, '<div style="margin:4px 0;padding-left:14px">• $1</div>');
    html = html.replace(/\n/g, '<br>');
    return html;
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    return body;
  }

  async function loadSummaryAndProfiles() {
    try {
      const [summary, profData] = await Promise.all([
        api('/api/dashboard/summary'),
        api('/api/profiles').catch(() => ({ profiles: [] }))
      ]);

      const pills = [
        { ok: Boolean(summary.jira?.loaded && summary.jira.count > 0), label: `Jira (${summary.jira?.count || 0})` },
        { ok: Boolean(summary.program?.loaded), label: `Program KB (${summary.program?.totalIssues || 0})` },
        { ok: Boolean(summary.bitbucket?.loaded), label: `Bitbucket (${summary.bitbucket?.totalFiles || 0} files)` },
        { ok: Boolean(summary.confluence?.loaded), label: `Confluence (${summary.confluence?.activePages ?? summary.confluence?.totalPages ?? 0} pages)` },
        { ok: Boolean(summary.document?.loaded), label: `Documents (${summary.document?.totalDocuments || 0})` }
      ];

      $('activeSourcePills').innerHTML = pills
        .map(p => `<span class="s-pill ${p.ok ? 'on' : ''}">${p.ok ? '✓' : '○'} ${escapeHtml(p.label)}</span>`)
        .join('');

      const sel = $('onboardingProfileSelect');
      const list = profData.profiles || [];
      if (list.length === 0) {
        sel.innerHTML = '<option value="">No saved Workspace Profiles (save one on Jira Hub)</option>';
        $('loadProfileFromOnboardingBtn').disabled = true;
      } else {
        sel.innerHTML = `<option value="">Select Workspace Profile...</option>` +
          list.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
        $('loadProfileFromOnboardingBtn').disabled = false;
      }
    } catch (err) {
      $('activeSourcePills').innerHTML = `<span class="s-pill">Unable to load summary: ${escapeHtml(err.message)}</span>`;
    }
  }

  function renderGlossary() {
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
        ${g.source ? `<span class="glossary-source">${escapeHtml(g.source)}</span>` : ''}
        <div class="glossary-term">${escapeHtml(g.term)}</div>
        <div class="glossary-meaning">${escapeHtml(g.meaning)}</div>
      </div>
    `).join('');
  }

  function renderSmes() {
    const grid = $('smeGrid');
    const smes = currentPackResult?.smes || [];
    if (smes.length === 0) {
      grid.innerHTML = '<div class="muted">Load a Bitbucket repository or Confluence pages to auto-discover active contributors and SMEs.</div>';
      return;
    }

    grid.innerHTML = smes.map(p => `
      <div class="sme-card">
        <div class="sme-name">👤 ${escapeHtml(p.name)}</div>
        <div class="sme-tags">
          ${(p.sources || []).map(s => `<span class="sme-tag">${escapeHtml(s)}</span>`).join('')}
          <span class="sme-tag" style="background:#eef2ff;color:#4338ca;border-color:#c7d2fe">${p.contributions} activity</span>
        </div>
        <div style="font-size:12px;color:#475569;line-height:1.5">
          ${(p.highlights || []).map(h => `• ${escapeHtml(h)}`).join('<br>')}
        </div>
      </div>
    `).join('');
  }

  function renderChecklist() {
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
          <div><span class="day-pill">${escapeHtml(item.day || `Step ${idx + 1}`)}</span><strong>${escapeHtml(item.task)}</strong></div>
          ${item.why ? `<div class="muted" style="font-size:12px;margin-top:3px">${escapeHtml(item.why)}</div>` : ''}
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
  }

  function renderPack(result) {
    currentPackResult = result;
    const pack = result.pack;
    $('packOutputCard').classList.remove('hidden');

    $('ktTitle').textContent = pack.title || 'New Joiner Onboarding Pack';
    $('ktSubtitle').textContent = `${pack.subtitle || ''} • Sources: ${(result.activeSources || []).map(s => `${s.label} (${s.detail})`).join(' • ')}`;
    $('ktExecSummary').textContent = pack.executiveSummary || '';

    $('ktSectionsContainer').innerHTML = (pack.sections || []).map(sec => `
      <div class="kt-section">
        <h4>${escapeHtml(sec.heading)}</h4>
        <div class="kt-body">${formatMarkdown(sec.markdown || '')}</div>
      </div>
    `).join('');

    $('glossaryCount').textContent = (pack.glossary || []).length;
    $('smeCount').textContent = (result.smes || []).length;
    $('checkCount').textContent = (pack.checklist || []).length;
    $('openDiagramFromKtBtn').classList.toggle('hidden', !result.hasBitbucketDiagram);

    renderGlossary();
    renderSmes();
    renderChecklist();
  }

  function renderQuiz(quizData) {
    currentQuiz = quizData;
    quizAnswers = {};
    $('quizScoreBanner').classList.add('hidden');
    const container = $('quizContainer');
    const questions = quizData.questions || [];

    container.innerHTML = questions.map((q, qIdx) => `
      <div class="quiz-card" data-qidx="${qIdx}">
        <div style="font-weight:700;font-size:14px;color:#0f172a">Q${qIdx + 1}. ${escapeHtml(q.question)}</div>
        <div>
          ${q.options.map((opt, oIdx) => `
            <button type="button" class="quiz-opt" data-q="${qIdx}" data-o="${oIdx}">${String.fromCharCode(65 + oIdx)}. ${escapeHtml(opt)}</button>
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
        exp.innerHTML = `<strong>${oIdx === qObj.correctIndex ? '✓ Correct!' : '✕ Not quite.'}</strong> ${escapeHtml(qObj.explanation || '')}`;

        const answeredCount = Object.keys(quizAnswers).length;
        if (answeredCount === questions.length) {
          const score = questions.filter((q, i) => quizAnswers[i] === q.correctIndex).length;
          const banner = $('quizScoreBanner');
          banner.classList.remove('hidden');
          banner.innerHTML = `<strong>🎯 Quiz Complete: You scored ${score} / ${questions.length}!</strong>`;
        }
      });
    });
  }

  function bindEvents() {
    $('personaGrid').addEventListener('click', e => {
      const card = e.target.closest('.persona-card');
      if (!card) return;
      $('personaGrid').querySelectorAll('.persona-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      selectedRole = card.dataset.role || 'general';
    });

    $('studioTabGroup').addEventListener('click', e => {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      const tab = btn.dataset.tab;
      $('studioTabGroup').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      $('tabGuide').classList.toggle('hidden', tab !== 'guide');
      $('tabGlossary').classList.toggle('hidden', tab !== 'glossary');
      $('tabSmes').classList.toggle('hidden', tab !== 'smes');
      $('tabChecklist').classList.toggle('hidden', tab !== 'checklist');
      $('tabQuiz').classList.toggle('hidden', tab !== 'quiz');
    });

    $('glossarySearch').addEventListener('input', renderGlossary);

    $('loadProfileFromOnboardingBtn').addEventListener('click', async () => {
      const id = $('onboardingProfileSelect').value;
      if (!id) return showToast('Select a Workspace Profile first.', 'error');
      const btn = $('loadProfileFromOnboardingBtn');
      const stepsEl = $('profileLoadSteps');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin">⟳</span> Loading Workspace...';
      stepsEl.classList.remove('hidden');
      stepsEl.innerHTML = '<span class="s-pill">Loading Jira, Bitbucket, and Confluence from profile...</span>';

      try {
        const res = await api('/api/profiles/load', {
          method: 'POST',
          body: JSON.stringify({ id })
        });
        stepsEl.innerHTML = (res.steps || []).map(st => {
          const icon = st.status === 'ok' ? '✓' : st.status === 'error' ? '✕' : '–';
          const cls = st.status === 'ok' ? 'on' : '';
          return `<span class="s-pill ${cls}">${icon} ${escapeHtml(st.source.toUpperCase())}: ${escapeHtml(st.summary)}</span>`;
        }).join('');
        await loadSummaryAndProfiles();
        showToast(`Workspace "${res.profile?.name}" loaded!`, 'success');
      } catch (err) {
        stepsEl.innerHTML = `<span class="s-pill" style="color:#b91c1c">${escapeHtml(err.message)}</span>`;
        showToast(err.message || 'Profile load failed.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '🚀 Load Profile';
      }
    });

    $('generatePackBtn').addEventListener('click', async () => {
      const btn = $('generatePackBtn');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin">⟳</span> Generating KT Pack...';
      try {
        const result = await api('/api/onboarding/generate', {
          method: 'POST',
          body: JSON.stringify({
            role: selectedRole,
            focus: $('onboardingFocusInput').value.trim()
          })
        });
        renderPack(result);
        showToast('Onboarding & KT Pack generated!', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to generate Onboarding Pack.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '🎓 Generate Onboarding Pack';
      }
    });

    $('generateQuizBtn').addEventListener('click', async () => {
      const btn = $('generateQuizBtn');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin">⟳</span> Creating Quiz...';
      try {
        const quiz = await api('/api/onboarding/quiz', {
          method: 'POST',
          body: JSON.stringify({ role: selectedRole })
        });
        renderQuiz(quiz);
        showToast('5-question Knowledge Check ready!', 'success');
      } catch (err) {
        showToast(err.message || 'Failed to generate quiz.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '🧠 Generate 5-Question Quiz';
      }
    });

    $('copyMarkdownBtn').addEventListener('click', () => {
      if (!currentPackResult?.markdownExport) return;
      navigator.clipboard?.writeText(currentPackResult.markdownExport);
      showToast('KT Pack Markdown copied to clipboard!', 'success');
    });

    $('downloadMdBtn').addEventListener('click', () => {
      if (!currentPackResult?.markdownExport) return;
      const blob = new Blob([currentPackResult.markdownExport], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `onboarding-kt-${selectedRole}.md`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloaded onboarding KT Markdown!', 'success');
    });

    $('printPdfBtn').addEventListener('click', () => window.print());
  }

  bindEvents();
  loadSummaryAndProfiles();
})();
