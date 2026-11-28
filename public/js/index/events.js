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
      if (summary.jira.domain) domain = summary.jira.domain;
      if (summary.jira.application) application = summary.jira.application;

      $("contextCard").classList.remove("hidden");
      $("issueCount").textContent = `${summary.jira.count} test cases`;
      $("contextSubtitle").textContent = `${summary.jira.domain || ""} / ${summary.jira.application || ""} • ${summary.jira.jql || ""}`;
      $("contextOutput").className = "context-output success";
      $("contextOutput").textContent =
        `Context loaded successfully.\n` +
        `Domain: ${summary.jira.domain || "—"}\n` +
        `Application: ${summary.jira.application || "—"}\n` +
        `Test Cases Loaded: ${summary.jira.count}\n` +
        `Total Matching Test Cases: ${summary.jira.total}\n` +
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
        loadMetadata().catch(() => {});
      }
    }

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

  if (!domain && (data.domains || []).length > 0) domain = data.domains[0];
  if (!application && (data.applications || []).length > 0) application = data.applications[0];
  if (domain && (data.domains || []).includes(domain)) domainSelect.value = domain;
  if (application && (data.applications || []).includes(application)) applicationSelect.value = application;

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
$("sourceSearch").oninput = renderSources;
$("sourceFilter").onchange = renderSources;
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
