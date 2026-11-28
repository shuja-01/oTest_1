function restoreProgramProjectSelection() {
  const prog = liveState.jiraContext?.programProject || liveState.programStatus?.projectName || "";
  const progSelect = $("contextProgramProject");
  if (!progSelect || !prog) return;
  const exists = Array.from(progSelect.options).some(o => o.value === prog);
  if (!exists) {
    const opt = document.createElement("option");
    opt.value = prog;
    opt.textContent = prog;
    progSelect.appendChild(opt);
  }
  progSelect.disabled = false;
  progSelect.value = prog;
}

function getActiveLoadedAnalytics() {
  return (activeAnalyticsSource === "program" && liveState.programStatus?.analytics)
    ? liveState.programStatus.analytics
    : (liveState.jiraContext?.analytics || liveState.programStatus?.analytics || null);
}

async function refreshDashboardSummary() {
  try {
    const summary = await api("/api/dashboard/summary");
    liveState.ai = summary.ai || liveState.ai;
    liveState.programStatus = summary.program || liveState.programStatus;
    liveState.bitbucketStatus = summary.bitbucket || liveState.bitbucketStatus;
    liveState.confluenceStatus = summary.confluence || liveState.confluenceStatus;
    liveState.documentStatus = summary.document || liveState.documentStatus;

    if (summary.jira && summary.jira.loaded) {
      liveState.jiraContext = summary.jira;
      window.JiraContext = summary.jira;
    }

    const showProgramBanner = Boolean(
      summary.program?.loaded &&
      (activeAnalyticsSource === "program" || !(summary.jira && summary.jira.loaded))
    );

    if (showProgramBanner) {
      activeAnalyticsSource = "program";
      const progAnalytics = summary.program.analytics || {};
      const loadedApps = (progAnalytics.applicationHealth || []).filter(
        r => r.application && r.application !== "Unspecified Application"
      );
      domain = progAnalytics.domains?.[0] || domain;
      if (loadedApps.length === 1) {
        application = loadedApps[0].application;
      } else if (loadedApps.length > 1 && !loadedApps.some(r => r.application === application)) {
        application = "";
      }

      const appLabel = application || (loadedApps.length > 1 ? `All Loaded Applications (${loadedApps.length} apps)` : "—");
      const progTypeSummary = formatIssueTypeSummaryLine(progAnalytics.issueTypeDistribution);
      $("contextCard").classList.remove("hidden");
      $("contextBoxTitle").textContent = "Program / Project knowledge context";
      $("issueCount").textContent = `${summary.program.totalIssues} program issues`;
      $("contextSubtitle").textContent = `Program/Project: ${summary.program.projectName}`;
      $("contextOutput").className = "context-output success";
      $("contextOutput").innerHTML =
        `Program Knowledge loaded successfully.<br>` +
        `Program/Project: ${escapeHtml(summary.program.projectName)}<br>` +
        `Domain: ${escapeHtml(domain || "—")}<br>` +
        `Application: ${escapeHtml(appLabel)}<br>` +
        `Total Issues Loaded: ${summary.program.totalIssues}<br>` +
        (progTypeSummary ? `Issue Types: <strong>${escapeHtml(progTypeSummary)}</strong><br>` : "") +
        `Knowledge Assistant is ready.`;
    } else if (summary.jira && summary.jira.loaded) {
      const loadedApps = (summary.jira.analytics?.applicationHealth || []).filter(
        r => r.application && r.application !== "Unspecified Application"
      );
      domain = summary.jira.analytics?.domains?.[0] || summary.jira.domain || domain;
      if (loadedApps.length === 1) {
        application = loadedApps[0].application;
      } else if (loadedApps.length > 1) {
        const matchesLoaded = loadedApps.some(r => r.application === summary.jira.application);
        application = matchesLoaded ? summary.jira.application : "";
      } else if (summary.jira.application) {
        application = summary.jira.application;
      }

      const appLabel = application || (loadedApps.length > 1 ? `All Loaded Applications (${loadedApps.length} apps)` : "—");
      $("contextCard").classList.remove("hidden");
      $("contextBoxTitle").textContent = "Jira testcase-derived context";
      $("issueCount").textContent = `${summary.jira.count} issues`;
      $("contextSubtitle").textContent = `${summary.jira.programProject ? `${summary.jira.programProject} • ` : ""}${domain || ""} / ${appLabel} • ${summary.jira.jql || ""}`;
      $("contextOutput").className = "context-output success";
      $("contextOutput").textContent =
        `Context loaded successfully.\n` +
        (summary.jira.programProject ? `Program/Project: ${summary.jira.programProject}\n` : "") +
        `Domain: ${domain || "—"}\n` +
        `Application: ${appLabel}\n` +
        `Issues Loaded: ${summary.jira.count}\n` +
        `Total Matching Issues: ${summary.jira.total}\n` +
        `Knowledge Assistant is ready.`;
    }

    if (summary.connected) {
      jiraConnected = true;
      if (summary.user) {
        applyUserProfile(summary.user);
        setConnection(true, `Connected as ${summary.user.displayName || summary.user.username}`);
      } else {
        setConnection(true, "Connected to Jira session");
      }
      if (!metadataLoaded) {
        await loadMetadata().catch(() => {});
      }
    }

    const activeAnalytics = getActiveLoadedAnalytics();
    if (activeAnalytics) {
      syncDropdownsFromLoadedAnalytics(activeAnalytics, { preserveSelection: true });
    }
    restoreProgramProjectSelection();

    const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    updateDynamicDashboard();
    if ($("lastSync")) $("lastSync").textContent = nowStr;
    renderStarters();
  } catch {
    // Ignore transient errors on initial load
  }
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

$("domainSelector").onclick = () => $("domainMenu").classList.toggle("hidden");

$("domainMenu").onclick = e => {
  const d = e.target.dataset.domain;
  if (!d) return;
  domain = d;
  if ($("contextDomain")) $("contextDomain").value = d;
  $("domainMenu").classList.add("hidden");
  updateSelectedWorkspaceLabels();
};

$("appSelect").onchange = e => {
  application = e.target.value;
  if ($("contextApp")) $("contextApp").value = application;
  updateSelectedWorkspaceLabels();
  renderStarters();
  if (liveState.programStatus?.loaded && activeAnalyticsSource === "program") {
    applyProgramZeroApiFilter(programFilter.domain, application);
  }
};

$("contextApp").onchange = e => {
  application = e.target.value;
  if ($("appSelect")) $("appSelect").value = application;
  updateSelectedWorkspaceLabels();
  renderStarters();
  if (liveState.programStatus?.loaded && activeAnalyticsSource === "program") {
    applyProgramZeroApiFilter(programFilter.domain, application);
  }
};

$("contextProgramProject").onchange = () => {
  const selectedProg = $("contextProgramProject").value.trim();
  const currentJql = $("contextJql").value.trim();
  if (selectedProg) {
    if (/^issuetype\s*=\s*"Test Cases"/i.test(currentJql)) {
      $("contextJql").value = "";
    }
  } else if (!currentJql) {
    $("contextJql").value = connectedUser?.username
      ? `issuetype = "Test Cases" AND assignee = "${connectedUser.username}"`
      : 'issuetype = "Test Cases"';
  }
  updateSelectedWorkspaceLabels();
};

$("syncBtn").onclick = async () => {
  const b = $("syncBtn");
  b.innerHTML = `<span class="spin">⟳</span> Syncing`;
  b.disabled = true;
  try {
    await refreshDashboardSummary();
  } finally {
    b.innerHTML = `↻ Sync sources`;
    b.disabled = false;
  }
};

$("metricCardJira").onclick = () => {
  activeAnalyticsSource = "jira";
  updateDynamicDashboard();
  $("knowledgeSource").value = "jira";
  $("knowledgeSource").onchange();
  ($("jiraAnalyticsStrip").classList.contains("hidden") ? $("chatCard") : $("jiraAnalyticsStrip")).scrollIntoView({ behavior: "smooth", block: "start" });
};
$("metricCardProgram").onclick = () => {
  activeAnalyticsSource = "program";
  updateDynamicDashboard();
  $("knowledgeSource").value = "program";
  $("knowledgeSource").onchange();
  ($("jiraAnalyticsStrip").classList.contains("hidden") ? $("chatCard") : $("jiraAnalyticsStrip")).scrollIntoView({ behavior: "smooth", block: "start" });
};
$("metricCardBitbucket").onclick = () => { window.location.href = "/bitbucket-hub.html"; };
$("metricCardDoc").onclick = () => { window.location.href = "/document-hub.html"; };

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

document.querySelectorAll(".nav button").forEach(b => {
  if (b.id === "documentHubBtn" || b.id === "bitbucketHubBtn" || b.id === "confluenceHubBtn" || b.id === "onboardingHubBtn") return;
  b.onclick = () => {
    document.querySelectorAll(".nav button").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    const targetId = b.dataset.section;
    if (targetId && $(targetId)) {
      $(targetId).scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
});
