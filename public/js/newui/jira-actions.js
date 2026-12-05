$("sendBtn").onclick = () => ask();
$("question").onkeydown = e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    ask();
  }
};
$("starters").onclick = e => {
  if (e.target.classList.contains("starter")) ask(e.target.textContent);
};
$("sourceSearch").oninput = () => renderSources();
$("sourceFilter").onchange = () => renderSources();
$("analyticsDomainFilter").onchange = () => {
  applyProgramZeroApiFilter($("analyticsDomainFilter").value, $("analyticsAppFilter").value);
};
$("analyticsAppFilter").onchange = () => {
  applyProgramZeroApiFilter($("analyticsDomainFilter").value, $("analyticsAppFilter").value);
};
$("clearAnalyticsFilterBtn").onclick = () => {
  applyProgramZeroApiFilter("", "");
};
$("appHealthSearch").oninput = () => {
  renderJiraAnalytics(liveState.jiraContext, liveState.programStatus);
};
$("toggleAllSourcesBtn").onclick = () => {
  showAllSources = !showAllSources;
  renderSources();
};

$("toggleSetupBodyBtn").onclick = () => {
  const hidden = $("setupBody").classList.toggle("hidden");
  $("toggleSetupBodyBtn").textContent = hidden ? "▸ Show Loader" : "▾ Hide Loader";
};

$("hideContextCardBtn").onclick = () => {
  $("contextCard").classList.add("hidden");
};

$("openQuickGuideBtn").onclick = () => {
  $("quickGuideModal").classList.remove("hidden");
};
$("closeQuickGuideBtn").onclick = () => {
  $("quickGuideModal").classList.add("hidden");
};
$("quickGuideModal").onclick = e => {
  if (e.target === $("quickGuideModal")) $("quickGuideModal").classList.add("hidden");
};

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    $("profileManagerModal").classList.add("hidden");
    $("quickGuideModal").classList.add("hidden");
    $("domainMenu").classList.add("hidden");
  }
});

document.querySelectorAll(".nav button").forEach(b => {
  if (!b.dataset.section) return;
  b.onclick = () => {
    document.querySelectorAll(".nav button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    const targetId = b.dataset.section;
    if (targetId && $(targetId)) {
      $(targetId).scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
});

function setConnection(ok, text) {
  jiraConnected = Boolean(ok);
  $("jiraDot").classList.toggle("ok", jiraConnected);
  $("topConnPill").classList.toggle("connected", jiraConnected);
  $("connectionText").textContent = text;
}

async function api(path, options = {}) {
  const r = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error || body.message || `HTTP ${r.status}`);
  return body;
}

async function loadMetadata() {
  const data = await api("/api/metadata");
  jiraMetadata = data;
  metadataLoaded = true;

  const domainSelect = $("contextDomain");
  const applicationSelect = $("contextApp");
  const programProjectSelect = $("contextProgramProject");

  domainSelect.innerHTML = (data.domains || [])
    .map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`)
    .join("");

  applicationSelect.innerHTML = (data.applications || [])
    .map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`)
    .join("");

  programProjectSelect.innerHTML =
    `<option value="">All / Select Program</option>` +
    (data.programProjects || [])
      .map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`)
      .join("");

  domainSelect.disabled = !(data.domains || []).length;
  applicationSelect.disabled = !(data.applications || []).length;
  programProjectSelect.disabled = !(data.programProjects || []).length;

  const activeAnalytics = getActiveLoadedAnalytics();
  const loadedRows = (activeAnalytics?.applicationHealth || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );

  if (!domain && (data.domains || []).length > 0) domain = data.domains[0];
  if (loadedRows.length === 0 && !application && (data.applications || []).length > 0) {
    application = data.applications[0];
  }
  if (domain && (data.domains || []).includes(domain)) domainSelect.value = domain;
  if (application && (data.applications || []).includes(application)) applicationSelect.value = application;

  restoreProgramProjectSelection();
  fillDomainMenu();
  fillAppSelectDropdown();
  updateSelectedWorkspaceLabels();
  updateDynamicDashboard();
}

if ($("toggleConfig")) {
  $("toggleConfig").onclick = () => {
    $("setupBody").classList.remove("hidden");
    $("toggleSetupBodyBtn").textContent = "▾ Hide Loader";
    if ($("jiraConfig")) $("jiraConfig").classList.toggle("hidden");
  };
}

$("contextDomain").onchange = () => {
  domain = $("contextDomain").value;
  updateSelectedWorkspaceLabels();
};

if ($("connectJira")) {
  $("connectJira").onclick = async () => {
    const b = $("connectJira");
    b.disabled = true;
    b.innerHTML = `<span class="spin">⟳</span> Connecting`;
    try {
      const result = await api("/api/connect", {
        method: "POST",
        body: JSON.stringify({
          baseUrl: $("jiraUrl").value.trim(),
          username: $("jiraUser").value.trim(),
          secret: $("jiraSecret").value,
          authType: $("authType").value
        })
      });

      setConnection(true, `Connected as ${result.displayName || result.username || "Jira user"}`);
      $("contextJql").value = `issuetype = "Test Cases" AND assignee = "${result.username}"`;
      applyUserProfile(result);

      await loadMetadata();
      await refreshDashboardSummary();

      $("jiraSecret").value = "";
      if ($("jiraConfig")) $("jiraConfig").classList.add("hidden");
    } catch (e) {
      setConnection(false, e.message);
      alert("Jira connection failed: " + e.message);
    } finally {
      b.disabled = false;
      b.textContent = "⚡ Connect";
    }
  };
}

$("loadContext").onclick = async () => {
  const b = $("loadContext");
  const box = $("contextOutput");
  $("contextCard").classList.remove("hidden");
  $("contextBoxTitle").textContent = "Jira testcase-derived context";
  box.className = "context-output";
  box.textContent = "Loading Jira test cases and building AI knowledge context...";
  b.disabled = true;
  b.innerHTML = `<span class="spin">⟳</span> Loading...`;
  try {
    const rawMax = $("maxIssues").value;
    const data = await api("/api/context", {
      method: "POST",
      body: JSON.stringify({
        domain: $("contextDomain").value,
        application: $("contextApp").value,
        programProject: $("contextProgramProject").value,
        jql: $("contextJql").value.trim(),
        maxResults: rawMax === "all" ? "all" : Number(rawMax)
      })
    });

    domain = data.analytics?.domains?.[0] || data.domain || $("contextDomain").value;
    application = data.application || "";
    window.JiraContext = data;
    liveState.jiraContext = data;
    activeAnalyticsSource = "jira";
    syncDropdownsFromLoadedAnalytics(data.analytics, { preserveSelection: false });

    const loadedAppCount = (data.analytics?.applicationHealth || []).filter(
      r => r.application && r.application !== "Unspecified Application"
    ).length;
    const appSummaryLabel = application || (loadedAppCount > 1 ? `All Loaded Applications (${loadedAppCount} apps)` : (data.application || "-"));

    $("issueCount").textContent = `${data.count} issues`;
    $("contextSubtitle").textContent = `${data.programProject ? `${data.programProject} • ` : ""}${domain} / ${appSummaryLabel} • ${data.jql}`;
    const typeSummary = Object.entries(data.analytics?.issueTypeDistribution || {})
      .map(([t, c]) => `${t}: ${c}`)
      .join(", ");
    renderContextSummaryChips([
      { label: "Status", value: "✓ Ready" },
      data.programProject ? { label: "Program", value: data.programProject } : null,
      { label: "Domain", value: domain || "-" },
      { label: "Application", value: appSummaryLabel },
      { label: "Loaded", value: `${data.count} of ${data.total} matching` },
      typeSummary ? { label: "Types", value: typeSummary } : null
    ]);

    updateDynamicDashboard();
    renderStarters();

    addMessage(
      "assistant",
      `I have loaded ${data.count} Jira issues${data.programProject ? ` for Program/Project ${data.programProject}` : ` for ${data.application}`}${typeSummary ? ` (${typeSummary})` : ""}. You can now ask questions about test cases, defects, user stories, business flows, validations, and coverage gaps.`
    );
  } catch (e) {
    box.classList.add("error");
    box.textContent = "Context loading failed.\n" + e.message;
  } finally {
    b.disabled = false;
    b.textContent = "📥 Get Context";
  }
};

$("loadProgramKnowledge").onclick = async () => {
  const selectedProgramProject = $("contextProgramProject").value;
  if (!selectedProgramProject) {
    alert("Please select a Program / Project.");
    return;
  }

  const btn = $("loadProgramKnowledge");
  const output = $("contextOutput");
  $("contextCard").classList.remove("hidden");
  $("contextBoxTitle").textContent = "Program / Project knowledge context";
  output.textContent = "Loading Program Knowledge...";
  output.className = "context-output";
  btn.disabled = true;
  btn.innerHTML = `<span class="spin">⟳</span> Loading KB...`;

  try {
    const response = await fetch("/api/program-project/load", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        programProject: selectedProgramProject,
        jql: ""
      })
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Failed to load Program Knowledge.");
    }

    const progTypeSummary = formatIssueTypeSummaryLine(data.analytics?.issueTypeDistribution);
    $("issueCount").textContent = `${data.totalIssues} program issues`;
    $("contextSubtitle").textContent = `Program/Project: ${data.projectName}`;
    renderContextSummaryChips([
      { label: "Status", value: "✓ Program KB Ready" },
      { label: "Program", value: data.projectName },
      { label: "Total Loaded", value: `${data.totalIssues} issues` },
      progTypeSummary ? { label: "Types", value: progTypeSummary } : null
    ]);

    activeAnalyticsSource = "program";
    programFilter = { domain: "", application: "", filteredResult: null };
    await refreshDashboardSummary();
    syncDropdownsFromLoadedAnalytics(data.analytics, { preserveSelection: false });
    addMessage(
      "assistant",
      `Loaded ${data.totalIssues} Jira issues for Program/Project **${data.projectName}**${progTypeSummary ? ` (${progTypeSummary})` : ""}. Switch Knowledge Source to Program Knowledge or click any ticket-type card below to ask questions.`
    );
  } catch (err) {
    output.textContent = err.message || "Failed to load Program Knowledge.";
    output.classList.add("error");
  } finally {
    btn.disabled = false;
    btn.textContent = "🗂️ Load Program KB";
  }
};

$("clearChatBtn").onclick = () => {
  if (typeof mainChatQueue !== "undefined") mainChatQueue.stopAll();
  $("messages").innerHTML = "";
  addMessage("assistant", welcomeMessageText);
};

$("newContextBtn").onclick = async () => {
  if (typeof mainChatQueue !== "undefined") mainChatQueue.stopAll();
  await api("/api/context/reset", { method: "POST" }).catch(() => { });
  window.JiraContext = null;
  liveState.jiraContext = null;
  $("messages").innerHTML = "";
  $("contextOutput").className = "context-output";
  $("contextOutput").textContent = "Context not loaded";
  $("issueCount").textContent = "0 test cases";
  $("contextSubtitle").textContent = "";
  updateDynamicDashboard();
  addMessage("assistant", "Context cleared. Please click Get Context to load Jira test cases again.");
};

$("documentHubBtn").onclick = () => { window.location.href = "/document-hub.html"; };
$("bitbucketHubBtn").onclick = () => { window.location.href = "/bitbucket-hub.html"; };
$("confluenceHubBtn").onclick = () => { window.location.href = "/confluence-hub.html"; };
$("onboardingHubBtn").onclick = () => { window.location.href = "/onboarding-hub.html"; };
