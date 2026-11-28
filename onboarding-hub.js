(() => {
  const OH = window.OnboardingHub;
  let selectedRole = 'general';
  let currentPackResult = null;
  let toastTimer = null;

  const $ = id => document.getElementById(id);

  function showToast(msg, type = '') {
    const el = $('toast');
    el.textContent = msg;
    el.className = `toast show ${type}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3400);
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
        .map(p => `<span class="s-pill ${p.ok ? 'on' : ''}">${p.ok ? '✓' : '○'} ${OH.escapeHtml(p.label)}</span>`)
        .join('');

      const sel = $('onboardingProfileSelect');
      const list = profData.profiles || [];
      if (list.length === 0) {
        sel.innerHTML = '<option value="">No saved Workspace Profiles (save one on Jira Hub)</option>';
        $('loadProfileFromOnboardingBtn').disabled = true;
      } else {
        sel.innerHTML = `<option value="">Select Workspace Profile...</option>` +
          list.map(p => `<option value="${OH.escapeHtml(p.id)}">${OH.escapeHtml(p.name)}</option>`).join('');
        $('loadProfileFromOnboardingBtn').disabled = false;
      }
    } catch (err) {
      $('activeSourcePills').innerHTML = `<span class="s-pill">Unable to load summary: ${OH.escapeHtml(err.message)}</span>`;
    }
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

    $('glossarySearch').addEventListener('input', () => OH.renderGlossary(currentPackResult));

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
          return `<span class="s-pill ${cls}">${icon} ${OH.escapeHtml(st.source.toUpperCase())}: ${OH.escapeHtml(st.summary)}</span>`;
        }).join('');
        await loadSummaryAndProfiles();
        showToast(`Workspace "${res.profile?.name}" loaded!`, 'success');
      } catch (err) {
        stepsEl.innerHTML = `<span class="s-pill" style="color:#b91c1c">${OH.escapeHtml(err.message)}</span>`;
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
        currentPackResult = result;
        OH.renderPack(result);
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
        OH.renderQuiz(quiz);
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
