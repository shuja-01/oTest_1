const $ = id => document.getElementById(id);

let activeJobId = null;
let pollTimer = null;
let lastJobState = null;
let previewRecords = [];

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `${m}m ${remS}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function updateDownloadSlicers(job) {
  const appSel = $("dlAppFilter");
  const chunkSel = $("dlChunkSize");
  const partSel = $("dlPartSelect");
  if (!appSel || !chunkSel || !partSel || !job) return;

  const prevApp = appSel.value;
  const appEntries = Object.entries(job.applicationCounts || {}).sort((a, b) => b[1] - a[1]);
  appSel.innerHTML = `<option value="">All Extracted Applications (${job.fetchedIssues.toLocaleString()} TCs)</option>` +
    appEntries.map(([name, cnt]) => `<option value="${escapeHtml(name)}">${escapeHtml(name)} (${cnt.toLocaleString()})</option>`).join("");
  if (prevApp && appEntries.some(([n]) => n === prevApp)) appSel.value = prevApp;

  const activeTotal = appSel.value ? (job.applicationCounts?.[appSel.value] || job.fetchedIssues) : job.fetchedIssues;
  const chunkSize = Number(chunkSel.value) || 0;
  const prevPart = Number(partSel.value) || 1;

  if (chunkSize <= 0 || activeTotal <= chunkSize) {
    partSel.innerHTML = `<option value="1">Part 1 (All ${activeTotal.toLocaleString()} TCs)</option>`;
    partSel.disabled = true;
  } else {
    const totalParts = Math.max(1, Math.ceil(activeTotal / chunkSize));
    partSel.innerHTML = Array.from({ length: totalParts }, (_, i) => {
      const p = i + 1;
      const from = i * chunkSize + 1;
      const to = Math.min(p * chunkSize, activeTotal);
      return `<option value="${p}">Part ${p} (${from.toLocaleString()}–${to.toLocaleString()})</option>`;
    }).join("");
    partSel.value = String(Math.min(prevPart, totalParts));
    partSel.disabled = false;
  }
}

function updateDownloadButtons(job) {
  const canDownload = Boolean(job && job.fetchedIssues > 0);
  document.querySelectorAll(".dl-btn[data-format]").forEach(btn => {
    btn.disabled = !canDownload;
  });
  if (job) updateDownloadSlicers(job);
}

function renderPreviewTable() {
  const card = $("previewCard");
  const tbody = $("previewTableBody");
  if (!previewRecords.length) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  const q = ($("previewSearch").value || "").trim().toLowerCase();
  const rows = previewRecords.filter(r => {
    if (!q) return true;
    const hay = `${r.key} ${r.testCaseId} ${r.summary} ${r.application} ${r.domain} ${r.scenarioId} ${r.testPhase} ${r.cycleName}`.toLowerCase();
    return hay.includes(q);
  });

  $("previewCountLabel").textContent = `(showing ${rows.length} of first ${previewRecords.length} extracted)`;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:14px">No preview rows match your filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((r, idx) => {
    const stepCount = (r.steps || []).length;
    const metaBadges = [
      r.programProject ? `<strong>Program:</strong> ${escapeHtml(r.programProject)}` : "",
      r.scenarioId ? `<strong>Scenario:</strong> ${escapeHtml(r.scenarioId)}` : "",
      r.fsReference ? `<strong>FS Ref:</strong> ${escapeHtml(r.fsReference)}` : "",
      r.platform ? `<strong>Platform:</strong> ${escapeHtml(r.platform)}` : "",
      r.automationStatus ? `<strong>Automation:</strong> ${escapeHtml(r.automationStatus)}` : "",
      r.cycleName ? `<strong>Cycle:</strong> ${escapeHtml(r.cycleName)}` : "",
      r.stepSource ? `<strong>Step Source:</strong> ${escapeHtml(r.stepSource)}` : ""
    ].filter(Boolean).join(" • ");

    const stepsTable = stepCount > 0
      ? `<table class="steps-mini"><thead><tr><th style="width:50px">#</th><th>Test Step</th><th>Test Data</th><th>Expected Result</th></tr></thead><tbody>
          ${r.steps.map((s, i) => `<tr><td>${s.orderId || i + 1}</td><td>${escapeHtml(s.step)}</td><td>${escapeHtml(s.data)}</td><td>${escapeHtml(s.result)}</td></tr>`).join("")}
         </tbody></table>`
      : `<div class="muted" style="font-size:12px">${r.representativeKey ? `Follows same step flow as ${escapeHtml(r.representativeKey)}.` : (r.stepSource === "representative-grouped" ? "Steps covered by sibling representative test case." : "No test steps found for this test case.")}</div>`;

    return `
      <tr class="tc-row" data-tc-idx="${idx}">
        <td><strong>${escapeHtml(r.key)}</strong></td>
        <td>${escapeHtml(r.testCaseId || "-")}</td>
        <td>${escapeHtml(r.summary || "(No summary)")}</td>
        <td>${escapeHtml([r.application, r.domain].filter(Boolean).join(" / ") || "-")}</td>
        <td>${escapeHtml([r.testPhase, r.status].filter(Boolean).join(" • "))}</td>
        <td><span class="step-badge ${stepCount ? "" : "zero"}">${stepCount > 0 ? `${stepCount} step${stepCount === 1 ? "" : "s"}` : (r.stepSource === "representative-grouped" ? "Grouped" : "0 steps")}</span></td>
      </tr>
      <tr class="tc-detail-row hidden" id="tcDetail_${idx}">
        <td colspan="6">
          <div class="detail-meta">${metaBadges || "No extra custom fields"}</div>
          ${r.description ? `<div style="font-size:12px;margin-bottom:8px"><strong>Description:</strong> ${escapeHtml(r.description)}</div>` : ""}
          ${stepsTable}
        </td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("tr.tc-row").forEach(tr => {
    tr.onclick = () => {
      const detail = $(`tcDetail_${tr.dataset.tcIdx}`);
      if (detail) detail.classList.toggle("hidden");
    };
  });
}

function renderJobStatus(job) {
  lastJobState = job;
  $("progressCard").classList.remove("hidden");

  const badge = $("jobStatusBadge");
  badge.textContent = job.status.toUpperCase();
  badge.className = `status-badge ${job.status}`;

  const phaseLabel = job.phase === "metadata"
    ? "Phase 1/2: Fast Metadata Fetch"
    : (job.phase === "steps" ? "Phase 2/2: Enriching Zephyr Steps" : "Ready to Download");

  $("jobTitle").textContent = `${phaseLabel} — ${job.jobId}`;
  $("jobSubline").textContent = `JQL: ${job.options?.jql || ""} • ${job.uniqueFeatureGroups ? `${job.uniqueFeatureGroups.toLocaleString()} unique feature groups • ` : ""}Scope: ${job.options?.stepScope || "all"}`;

  const denom = Math.max(job.effectiveTotal || job.totalMatching || 0, 1);
  const activeCount = job.phase === "steps" ? (job.stepsProcessedIssues || 0) : job.fetchedIssues;
  const pct = job.status === "completed" ? 100 : Math.min(100, Math.round((activeCount / denom) * 100));

  $("progressFill").style.width = `${pct}%`;
  $("progressPct").textContent = `${pct}%`;
  $("progressCounts").textContent = job.phase === "steps"
    ? `Steps phase: ${activeCount.toLocaleString()} / ${job.fetchedIssues.toLocaleString()} TCs scanned (all ${job.fetchedIssues.toLocaleString()} TCs saved!)`
    : `${job.fetchedIssues.toLocaleString()} / ${(job.effectiveTotal || job.totalMatching || 0).toLocaleString()} test cases fetched`;
  $("progressEta").textContent = job.status === "running"
    ? (job.etaSeconds > 0 ? `ETA: ~${formatDuration(job.etaSeconds)}` : "ETA: estimating...")
    : (job.error ? `Error: ${job.error}` : `Status: ${job.status}`);

  $("kpiFetched").textContent = job.fetchedIssues.toLocaleString();
  $("kpiMatched").textContent = `of ${job.totalMatching.toLocaleString()} matched`;
  $("kpiSteps").textContent = job.totalStepsExtracted.toLocaleString();
  const grpNote = job.stepsGroupedIssues > 0 ? ` • ${job.stepsGroupedIssues.toLocaleString()} grouped` : "";
  $("kpiStepsCoverage").textContent = `${job.stepsFetchedIssues.toLocaleString()} TCs with steps${grpNote}`;
  $("kpiCycles").textContent = job.pacingMs ? `${job.pacingMs} ms` : `${job.cyclesScanned}`;
  $("kpiPages").textContent = `${job.pagesFetched} pages • ${job.cyclesScanned} cycles • ${job.rateLimitHits || 0} 429s`;
  $("kpiSpeed").textContent = `${job.issuesPerSec} /s`;
  $("kpiDisk").textContent = `${formatBytes(job.fileSizeBytes)} streamed`;

  const isActive = job.status === "running" || job.status === "paused";
  $("startExportBtn").disabled = isActive;
  $("pauseResumeBtn").classList.toggle("hidden", !isActive);
  $("stopJobBtn").classList.toggle("hidden", !isActive);
  $("pauseResumeBtn").textContent = job.status === "paused" ? "▶ Resume" : "⏸ Pause";

  $("jobLogBox").innerHTML = (job.logs || []).map(l => `<div>${escapeHtml(l)}</div>`).join("");
  $("jobLogBox").scrollTop = $("jobLogBox").scrollHeight;

  updateDownloadButtons(job);
  if (Array.isArray(job.preview)) {
    previewRecords = job.preview;
    renderPreviewTable();
  }
}
