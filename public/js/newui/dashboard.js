function updateDynamicDashboard() {
  // 1. AI provider card
  if (liveState.ai) {
    $("aiStatusBadge").textContent = liveState.ai.enabled ? "● Active" : "● Disabled";
    $("aiStatusBadge").style.color = liveState.ai.enabled ? "#059669" : "#dc2626";
    if (!$("aiProviderText").dataset.custom) {
      $("aiProviderText").textContent = liveState.ai.enabled
        ? `Model: ${liveState.ai.model} - Ready for grounded Q&A.`
        : `Internal LLM disabled in .env.`;
    }
  }

  // 2. Metric cards & sidebar counters
  const jiraData = liveState.jiraContext;
  if (jiraData && jiraData.count > 0) {
    $("metricJiraCount").textContent = jiraData.count;
    const typeLine = formatIssueTypeSummaryLine(jiraData.analytics?.issueTypeDistribution);
    const totalMatch = jiraData.total ?? jiraData.count;
    $("metricJiraSub").textContent = typeLine || `${jiraData.count} loaded of ${totalMatch} matching`;
  } else {
    $("metricJiraCount").textContent = "0";
    $("metricJiraSub").textContent = jiraConnected ? "Click 'Get Context' to load" : "Connect to Jira first";
  }

  if (liveState.programStatus?.loaded) {
    $("metricProgramCount").textContent = liveState.programStatus.totalIssues ?? 0;
    const progTypeLine = formatIssueTypeSummaryLine(liveState.programStatus.analytics?.issueTypeDistribution);
    $("metricProgramSub").textContent = progTypeLine || liveState.programStatus.projectName || "Loaded";
  } else {
    $("metricProgramCount").textContent = "0";
    $("metricProgramSub").textContent = "Not loaded yet";
  }

  if (liveState.bitbucketStatus?.loaded) {
    const bbFiles = liveState.bitbucketStatus.totalFiles ?? 0;
    $("metricBitbucketCount").textContent = bbFiles;
    $("metricBitbucketSub").textContent = `${liveState.bitbucketStatus.repository || "Repo"} (${liveState.bitbucketStatus.branch || "default"})`;
    $("navCountBB").textContent = bbFiles;
    $("navCountBB").classList.add("on");
  } else {
    $("metricBitbucketCount").textContent = "0";
    $("metricBitbucketSub").textContent = "No repository indexed";
    $("navCountBB").textContent = "0";
    $("navCountBB").classList.remove("on");
  }

  if (liveState.confluenceStatus?.loaded) {
    const confPages = liveState.confluenceStatus.totalPages ?? 0;
    $("navCountConf").textContent = confPages;
    $("navCountConf").classList.add("on");
  } else {
    $("navCountConf").textContent = "0";
    $("navCountConf").classList.remove("on");
  }

  if (liveState.documentStatus?.loaded) {
    const docCount = liveState.documentStatus.totalDocuments || 1;
    $("metricDocCount").textContent = liveState.documentStatus.totalChunks ?? 0;
    $("metricDocSub").textContent = docCount > 1
      ? `${liveState.documentStatus.activeDocuments ?? docCount}/${docCount} docs loaded`
      : (liveState.documentStatus.fileName || "Uploaded");
    $("navCountDoc").textContent = docCount;
    $("navCountDoc").classList.add("on");
  } else {
    $("metricDocCount").textContent = "0";
    $("metricDocSub").textContent = "No documents uploaded";
    $("navCountDoc").textContent = "0";
    $("navCountDoc").classList.remove("on");
  }

  // 3. Knowledge readiness
  let readiness = 0;
  const activeLabels = [];
  const hasJira = Boolean(jiraData && jiraData.count > 0);
  const hasProgram = Boolean(liveState.programStatus?.loaded);
  const hasBB = Boolean(liveState.bitbucketStatus?.loaded);
  const hasConfluence = Boolean(liveState.confluenceStatus?.loaded);
  const hasDoc = Boolean(liveState.documentStatus?.loaded);

  if (jiraConnected) readiness += 15;
  if (hasJira) { readiness += 25; activeLabels.push(`${jiraData.count} Jira items`); }
  if (hasProgram) { readiness += 20; activeLabels.push("Program KB"); }
  if (hasBB) { readiness += 15; activeLabels.push("Bitbucket"); }
  if (hasConfluence) { readiness += 15; activeLabels.push(`Confluence (${liveState.confluenceStatus.totalPages || 0} pages)`); }
  if (hasDoc) { readiness += 10; activeLabels.push("Document"); }
  readiness = Math.min(readiness, 100);

  $("chipJira").classList.toggle("on", hasJira);
  $("chipProgram").classList.toggle("on", hasProgram);
  $("chipBitbucket").classList.toggle("on", hasBB);
  if ($("chipConfluence")) $("chipConfluence").classList.toggle("on", hasConfluence);
  $("chipDoc").classList.toggle("on", hasDoc);

  $("readinessPercent").textContent = `${readiness}%`;
  $("readinessBar").style.width = `${readiness}%`;
  $("readinessDesc").textContent = activeLabels.length
    ? `Active: ${activeLabels.join(", ")}.`
    : (jiraConnected ? "Jira connected - load a knowledge source to raise readiness." : "Connect Jira and load context to build knowledge readiness.");

  // 4. Analytics strip & Application snapshot card
  renderJiraAnalytics(jiraData, liveState.programStatus);
  updateSelectedWorkspaceLabels();

  if (jiraData && jiraData.count > 0) {
    const analytics = jiraData.analytics || {};
    $("factJiraStatus").textContent = `${jiraData.count} / ${jiraData.total ?? jiraData.count} total`;
    $("snapshotBadge").textContent = "Live Jira data";
    $("snapshotSummary").textContent =
      `Loaded ${jiraData.count} Jira work items (out of ${jiraData.total ?? jiraData.count} matching) for ${jiraData.application || application || "selected application"} in ${jiraData.domain || domain || "selected domain"}.`;

    const pills = [
      ...Object.entries(analytics.issueTypeDistribution || {}).map(([t, cnt]) => `${t}: ${cnt}`),
      ...Object.entries(analytics.statusDistribution || {}).map(([st, cnt]) => `${st}: ${cnt}`),
      ...(analytics.components || []).slice(0, 5).map(c => `Component: ${c}`),
      ...(analytics.labels || []).slice(0, 4).map(l => `#${l}`)
    ];
    if (hasProgram) pills.push(`Program: ${liveState.programStatus.totalIssues} issues`);
    if (hasBB) pills.push(`Bitbucket: ${liveState.bitbucketStatus.totalFiles} files`);
    if (hasConfluence) pills.push(`Confluence: ${liveState.confluenceStatus.totalPages} pages`);
    if (hasDoc) pills.push(`Doc: ${liveState.documentStatus.totalChunks} chunks`);

    $("snapshotPills").innerHTML = pills.length
      ? pills.map(p => `<span class="pill">${escapeHtml(p)}</span>`).join("")
      : `<span class="pill">Context loaded</span>`;
  } else {
    $("factJiraStatus").textContent = "0 loaded";
    $("snapshotBadge").textContent = activeLabels.length ? "Partial context" : "Waiting";
    $("snapshotSummary").textContent = activeLabels.length
      ? `Active sources: ${activeLabels.join(", ")}. Click "Get Context" above to load Jira test cases for the selected application.`
      : `No Jira context loaded yet. Connect to Jira, pick a Domain & Application, and click "Get Context" to populate this snapshot dynamically.`;

    $("snapshotPills").innerHTML = activeLabels.length
      ? activeLabels.map(p => `<span class="pill">${escapeHtml(p)}</span>`).join("")
      : `<span class="pill">No context loaded</span>`;
  }

  // 5. Health banner
  const banner = $("healthBanner");
  const loadedCount = (hasJira ? 1 : 0) + (hasProgram ? 1 : 0) + (hasBB ? 1 : 0) + (hasConfluence ? 1 : 0) + (hasDoc ? 1 : 0);

  if (jiraConnected || loadedCount > 0) {
    banner.classList.remove("warn");
    $("healthTitle").textContent = `✓ ${loadedCount} knowledge source${loadedCount === 1 ? "" : "s"} active`;
    $("healthDesc").innerHTML = `${jiraConnected ? "Jira session is active." : "Local knowledge active."} Last synced: <span id="lastSync">${escapeHtml($("lastSync")?.textContent || "Just now")}</span>.`;
  } else {
    banner.classList.add("warn");
    $("healthTitle").textContent = "Waiting for connection";
    $("healthDesc").innerHTML = `Connect to Jira or load a Bitbucket/Confluence/Document source. Last synced: <span id="lastSync">${escapeHtml($("lastSync")?.textContent || "Not synced yet")}</span>.`;
  }

  // 6. Connected knowledge list & Unified Ask-All bar
  renderSources();
  renderUnifiedSourcesBar();
}

function getLoadedSourceMap() {
  return {
    jira: {
      loaded: Boolean(liveState.jiraContext && liveState.jiraContext.count > 0),
      label: "Jira",
      detail: liveState.jiraContext?.count ? `${liveState.jiraContext.count} issues` : "",
      href: null
    },
    program: {
      loaded: Boolean(liveState.programStatus?.loaded),
      label: "Program KB",
      detail: liveState.programStatus?.totalIssues ? `${liveState.programStatus.totalIssues} issues` : "",
      href: null
    },
    bitbucket: {
      loaded: Boolean(liveState.bitbucketStatus?.loaded),
      label: "Bitbucket",
      detail: liveState.bitbucketStatus?.totalFiles ? `${liveState.bitbucketStatus.totalFiles} files` : "",
      href: "/bitbucket-hub.html"
    },
    confluence: {
      loaded: Boolean(liveState.confluenceStatus?.loaded),
      label: "Confluence",
      detail: liveState.confluenceStatus?.totalPages ? `${liveState.confluenceStatus.totalPages} pages` : "",
      href: "/confluence-hub.html"
    },
    document: {
      loaded: Boolean(liveState.documentStatus?.loaded && liveState.documentStatus?.hasActiveDocuments !== false),
      label: "Documents",
      detail: liveState.documentStatus?.totalDocuments
        ? `${liveState.documentStatus.activeDocuments ?? liveState.documentStatus.totalDocuments} doc(s)`
        : "",
      href: "/document-hub.html"
    }
  };
}

function renderUnifiedSourcesBar() {
  const bar = $("unifiedSourcesBar");
  if (!bar) return;

  const isUnified = $("knowledgeSource").value === "all";
  bar.classList.toggle("hidden", !isUnified);

  const map = getLoadedSourceMap();
  const activeNames = [];

  const chipsHtml = Object.entries(map).map(([key, info]) => {
    const isChecked = info.loaded && unifiedEnabledSources[key] !== false;
    if (isChecked) activeNames.push(info.label);
    if (info.loaded) {
      return `<button type="button" class="u-chip loaded ${isChecked ? "checked" : ""}" data-unified-key="${key}" data-tip="Click to ${isChecked ? "exclude" : "include"} ${escapeHtml(info.label)} when answering unified AI questions.">${isChecked ? "✓" : "○"} ${escapeHtml(info.label)}${info.detail ? ` (${escapeHtml(info.detail)})` : ""}</button>`;
    }
    return `<button type="button" class="u-chip unloaded" data-unified-open="${info.href || ""}" data-tip="${info.href ? `Not loaded yet - click to open ${escapeHtml(info.label)} Hub and load data.` : `Not loaded yet - click to scroll up and load ${escapeHtml(info.label)}.`}">+ ${escapeHtml(info.label)}</button>`;
  }).join("");

  bar.innerHTML = `<span class="unified-bar-label">✦ Querying:</span>${chipsHtml}`;

  bar.querySelectorAll("[data-unified-key]").forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.unifiedKey;
      unifiedEnabledSources[k] = !unifiedEnabledSources[k];
      renderUnifiedSourcesBar();
    };
  });

  bar.querySelectorAll("[data-unified-open]").forEach(btn => {
    btn.onclick = () => {
      const href = btn.dataset.unifiedOpen;
      if (href) {
        window.location.href = href;
      } else {
        $("setupBody").classList.remove("hidden");
        $("toggleSetupBodyBtn").textContent = "▾ Hide Loader";
        $("setupSection").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  });

  if (isUnified) {
    $("chatGroundSubtitle").textContent = activeNames.length
      ? `✓ Unified mode across ${activeNames.length} source${activeNames.length === 1 ? "" : "s"}: ${activeNames.join(", ")}`
      : "Load any source (Jira, Program KB, Bitbucket, Confluence, or Documents) to ask unified questions";
  }
}

async function refreshDashboardSummary() {
  try {
    const summary = await api("/api/dashboard/summary");
    if (summary.defaultJiraUrl && $("jiraUrl") && !$("jiraUrl").value.trim()) {
      $("jiraUrl").value = summary.defaultJiraUrl;
    }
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

      const appLabel = application || (loadedApps.length > 1 ? `All Loaded Applications (${loadedApps.length} apps)` : "-");
      const progTypeSummary = formatIssueTypeSummaryLine(progAnalytics.issueTypeDistribution);
      $("contextCard").classList.remove("hidden");
      $("contextBoxTitle").textContent = "Program / Project knowledge context";
      $("issueCount").textContent = `${summary.program.totalIssues} program issues`;
      $("contextSubtitle").textContent = `Program/Project: ${summary.program.projectName}`;
      renderContextSummaryChips([
        { label: "Status", value: "✓ Program KB Ready" },
        { label: "Program", value: summary.program.projectName },
        { label: "Domain", value: domain || "-" },
        { label: "Application", value: appLabel },
        { label: "Total Loaded", value: `${summary.program.totalIssues} issues` },
        progTypeSummary ? { label: "Types", value: progTypeSummary } : null
      ]);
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

      const appLabel = application || (loadedApps.length > 1 ? `All Loaded Applications (${loadedApps.length} apps)` : "-");
      $("contextCard").classList.remove("hidden");
      $("contextBoxTitle").textContent = "Jira testcase-derived context";
      $("issueCount").textContent = `${summary.jira.count} issues`;
      $("contextSubtitle").textContent = `${summary.jira.programProject ? `${summary.jira.programProject} • ` : ""}${domain || ""} / ${appLabel} • ${summary.jira.jql || ""}`;
      renderContextSummaryChips([
        { label: "Status", value: "✓ Ready" },
        summary.jira.programProject ? { label: "Program", value: summary.jira.programProject } : null,
        { label: "Domain", value: domain || "-" },
        { label: "Application", value: appLabel },
        { label: "Loaded", value: `${summary.jira.count} of ${summary.jira.total ?? summary.jira.count} matching` }
      ]);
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
        await loadMetadata().catch(() => { });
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
