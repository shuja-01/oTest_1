async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(body.error || body.message || `HTTP ${res.status}`);
  return body;
}

function setSessionUi(connected, text) {
  $("sessionDot").classList.toggle("ok", Boolean(connected));
  $("sessionText").textContent = text;
  if (!connected) $("loginCard").classList.remove("hidden");
}

async function checkJiraSession() {
  try {
    const summary = await api("/api/dashboard/summary");
    if (summary.defaultJiraUrl && !$("jiraUrl").value.trim()) {
      $("jiraUrl").value = summary.defaultJiraUrl;
    }
    if (summary.connected && summary.user) {
      setSessionUi(true, `Connected as ${summary.user.displayName || summary.user.username}`);
      $("loginCard").classList.add("hidden");
    } else {
      setSessionUi(false, "Not connected — sign in to Jira");
    }
  } catch (err) {
    setSessionUi(false, err.message || "Session check failed");
  }
}

function stopPolling() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

async function selectJob(jobId) {
  stopPolling();
  activeJobId = jobId;
  await pollJobStatus(true);
}

async function loadRecentJobs() {
  try {
    const data = await api("/api/testcase-export/jobs");
    const jobs = data.jobs || [];
    if (!jobs.length) {
      $("recentJobsCard").classList.add("hidden");
      return;
    }
    $("recentJobsCard").classList.remove("hidden");
    $("recentJobsList").innerHTML = jobs.map(j => `
      <div class="recent-item">
        <div>
          <strong>${escapeHtml(j.jobId)}</strong>
          <span class="status-badge ${escapeHtml(j.status)}" style="margin-left:6px">${escapeHtml(j.status.toUpperCase())}</span>
          <div class="muted" style="margin-top:3px">
            <code>${escapeHtml(j.options?.jql || "")}</code> •
            ${j.fetchedIssues.toLocaleString()} TCs •
            ${j.totalStepsExtracted.toLocaleString()} steps •
            ${formatBytes(j.fileSizeBytes)}
          </div>
        </div>
        <div class="btn-group">
          <button class="btn" type="button" data-open-job="${escapeHtml(j.jobId)}">Open / Download</button>
          <button class="btn danger" type="button" data-delete-job="${escapeHtml(j.jobId)}">Delete</button>
        </div>
      </div>
    `).join("");

    $("recentJobsList").querySelectorAll("[data-open-job]").forEach(btn => {
      btn.onclick = () => selectJob(btn.dataset.openJob);
    });
    $("recentJobsList").querySelectorAll("[data-delete-job]").forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.deleteJob;
        await api("/api/testcase-export/control", {
          method: "POST",
          body: JSON.stringify({ jobId: id, action: "delete" })
        });
        if (activeJobId === id) {
          stopPolling();
          activeJobId = null;
          $("progressCard").classList.add("hidden");
          $("previewCard").classList.add("hidden");
        }
        await loadRecentJobs();
      };
    });

    if (!activeJobId && jobs[0]) selectJob(jobs[0].jobId);
  } catch { /* ignore */ }
}

async function pollJobStatus(includePreview = false) {
  if (!activeJobId) return;
  try {
    const needPreview = includePreview || previewRecords.length < 40;
    const job = await api(`/api/testcase-export/status?jobId=${encodeURIComponent(activeJobId)}&preview=${needPreview ? "1" : "0"}`);
    renderJobStatus(job);
    if (job.status === "running" || job.status === "paused") {
      pollTimer = setTimeout(() => pollJobStatus(false), 1200);
    } else {
      await loadRecentJobs();
    }
  } catch (err) {
    stopPolling();
    alert("Failed to check job status: " + err.message);
  }
}

$("toggleLoginBtn").onclick = () => $("loginCard").classList.toggle("hidden");

$("connectJiraBtn").onclick = async () => {
  const btn = $("connectJiraBtn");
  btn.disabled = true;
  btn.textContent = "⟳ Connecting...";
  try {
    const res = await api("/api/connect", {
      method: "POST",
      body: JSON.stringify({
        baseUrl: $("jiraUrl").value.trim(),
        username: $("jiraUser").value.trim(),
        secret: $("jiraSecret").value,
        authType: $("authType").value
      })
    });
    $("jiraSecret").value = "";
    $("loginCard").classList.add("hidden");
    setSessionUi(true, `Connected as ${res.displayName || res.username}`);
  } catch (err) {
    alert("Jira login failed: " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "⚡ Connect";
  }
};

$("jqlPresets").onclick = e => {
  const chip = e.target.closest("[data-jql]");
  if (chip) $("jqlInput").value = chip.dataset.jql;
};

$("startExportBtn").onclick = async () => {
  const jql = $("jqlInput").value.trim();
  if (!jql) return alert("Please enter a JQL query first.");

  previewRecords = [];
  $("previewCard").classList.add("hidden");

  try {
    const job = await api("/api/testcase-export/start", {
      method: "POST",
      body: JSON.stringify({
        jql,
        stepMode: $("stepModeSelect").value,
        maxIssues: $("maxIssuesSelect").value,
        paginationMode: $("paginationModeSelect").value,
        pageSize: Number($("pageSizeSelect").value),
        stepConcurrency: Number($("stepConcurrencySelect").value),
        stepDelayMs: Number($("stepDelaySelect").value),
        onlyTestCases: $("onlyTestCasesCheck").checked
      })
    });
    activeJobId = job.jobId;
    renderJobStatus(job);
    stopPolling();
    pollTimer = setTimeout(() => pollJobStatus(true), 900);
    loadRecentJobs();
  } catch (err) {
    alert("Could not start extraction: " + err.message);
  }
};

$("pauseResumeBtn").onclick = async () => {
  if (!activeJobId || !lastJobState) return;
  const action = lastJobState.status === "paused" ? "resume" : "pause";
  const job = await api("/api/testcase-export/control", {
    method: "POST",
    body: JSON.stringify({ jobId: activeJobId, action })
  });
  renderJobStatus(job);
};

$("stopJobBtn").onclick = async () => {
  if (!activeJobId) return;
  const job = await api("/api/testcase-export/control", {
    method: "POST",
    body: JSON.stringify({ jobId: activeJobId, action: "cancel" })
  });
  renderJobStatus(job);
};

document.querySelectorAll(".dl-btn[data-format]").forEach(btn => {
  btn.onclick = () => {
    if (!activeJobId) return;
    const fmt = btn.dataset.format;
    window.location.href = `/api/testcase-export/download?jobId=${encodeURIComponent(activeJobId)}&format=${encodeURIComponent(fmt)}`;
  };
});

$("previewSearch").oninput = () => renderPreviewTable();

checkJiraSession();
loadRecentJobs();
