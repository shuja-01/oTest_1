$("toggleConfig").onclick = () => $("jiraConfig").classList.toggle("hidden");

$("contextDomain").onchange = () => {
  domain = $("contextDomain").value;
  updateSelectedWorkspaceLabels();
};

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
    $("jiraConfig").classList.add("hidden");
  } catch (e) {
    setConnection(false, e.message);
    alert("Jira connection failed: " + e.message);
  } finally {
    b.disabled = false;
    b.textContent = "Connect";
  }
};

$("loadContext").onclick = async () => {
  const b = $("loadContext");
  const box = $("contextOutput");
  $("contextCard").classList.remove("hidden");
  $("contextBoxTitle").textContent = "Jira testcase-derived context";
  box.className = "context-output";
  box.textContent = "Loading Jira test cases and building AI knowledge context...";
  b.disabled = true;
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
    box.classList.add("success");
    const typeSummary = Object.entries(data.analytics?.issueTypeDistribution || {})
      .map(([t, c]) => `${t}: ${c}`)
      .join(", ");
    box.textContent =
      `Context loaded successfully.\n` +
      (data.programProject ? `Program/Project: ${data.programProject}\n` : "") +
      `Domain: ${domain}\n` +
      `Application: ${appSummaryLabel}\n` +
      `Issues Loaded: ${data.count} of ${data.total} matching\n` +
      (typeSummary ? `Issue Types: ${typeSummary}\n` : "") +
      `Knowledge Assistant is ready.`;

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
    b.textContent = "Get context";
  }
};

$("loadProgramKnowledge").onclick = async () => {
  const selectedProgramProject = $("contextProgramProject").value;
  if (!selectedProgramProject) {
    alert("Please select a Program / Project.");
    return;
  }

  const output = $("contextOutput");
  $("contextCard").classList.remove("hidden");
  $("contextBoxTitle").textContent = "Program / Project knowledge context";
  output.textContent = "Loading Program Knowledge...";
  output.className = "context-output";

  try {
    const response = await fetch("/api/program-project/load", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ programProject: selectedProgramProject, jql: "" })
    });

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Failed to load Program Knowledge.");

    const progTypeSummary = formatIssueTypeSummaryLine(data.analytics?.issueTypeDistribution);
    $("issueCount").textContent = `${data.totalIssues} program issues`;
    $("contextSubtitle").textContent = `Program/Project: ${data.projectName}`;
    output.innerHTML =
      `Program Knowledge loaded successfully.<br>` +
      `Program/Project: ${escapeHtml(data.projectName)}<br>` +
      `Total Issues Loaded: ${data.totalIssues}<br>` +
      (progTypeSummary ? `Issue Types: <strong>${escapeHtml(progTypeSummary)}</strong><br>` : "") +
      `Knowledge Assistant is ready.`;
    output.classList.add("success");

    activeAnalyticsSource = "program";
    programFilter = { domain: "", application: "", filteredResult: null };
    await refreshDashboardSummary();
    syncDropdownsFromLoadedAnalytics(data.analytics, { preserveSelection: false });
    addMessage(
      "assistant",
      `Loaded ${data.totalIssues} Jira issues for Program/Project **${data.projectName}**${progTypeSummary ? ` (${progTypeSummary})` : ""}. Switch Knowledge Source to Program Knowledge or click any ticket-type card above to ask questions.`
    );
  } catch (err) {
    output.textContent = err.message || "Failed to load Program Knowledge.";
    output.classList.add("error");
  }
};

$("clearChatBtn").onclick = () => {
  $("messages").innerHTML = "";
  addMessage("assistant", welcomeMessageText);
};

$("newContextBtn").onclick = async () => {
  await api("/api/context/reset", { method: "POST" }).catch(() => { });
  window.JiraContext = null;
  liveState.jiraContext = null;
  $("messages").innerHTML = "";
  $("contextOutput").className = "context-output";
  $("contextOutput").textContent = "Context not loaded";
  $("issueCount").textContent = "0 test cases";
  $("contextSubtitle").textContent = "";
  updateDynamicDashboard();
  addMessage("assistant", "Context cleared. Please click Get context to load Jira test cases again.");
};

$("documentHubBtn").onclick = () => { window.location.href = "/document-hub.html"; };
$("bitbucketHubBtn").onclick = () => { window.location.href = "/bitbucket-hub.html"; };
$("confluenceHubBtn").onclick = () => { window.location.href = "/confluence-hub.html"; };
$("onboardingHubBtn").onclick = () => { window.location.href = "/onboarding-hub.html"; };
