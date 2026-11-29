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
      return `<button type="button" class="u-chip loaded ${isChecked ? "checked" : ""}" data-unified-key="${key}" title="Click to ${isChecked ? "exclude" : "include"} ${info.label} in unified answers">${isChecked ? "✓" : "○"} ${escapeHtml(info.label)}${info.detail ? ` (${escapeHtml(info.detail)})` : ""}</button>`;
    }
    return `<button type="button" class="u-chip unloaded" data-unified-open="${info.href || ""}" title="${info.href ? `Open ${info.label} Hub to load` : `Load ${info.label} above`}">+ ${escapeHtml(info.label)}</button>`;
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
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    };
  });

  if (isUnified) {
    $("chatGroundSubtitle").textContent = activeNames.length
      ? `✓ Unified mode across ${activeNames.length} source${activeNames.length === 1 ? "" : "s"}: ${activeNames.join(", ")}`
      : "Load any source (Jira, Program KB, Bitbucket, Confluence, or Documents) to ask unified questions";
  }
}

function updateDynamicDashboard() {
  if (liveState.ai) {
    $("aiStatusBadge").textContent = liveState.ai.enabled ? "● Active" : "● Disabled";
    $("aiStatusBadge").style.color = liveState.ai.enabled ? "#86efac" : "#fca5a5";
    if (!$("aiProviderText").dataset.custom) {
      $("aiProviderText").textContent = liveState.ai.enabled
        ? `Model: ${liveState.ai.model} - Ready for grounded Q&A.`
        : `Internal LLM disabled in .env.`;
    }
  }

  const jiraData = liveState.jiraContext;
  if (jiraData && jiraData.count > 0) {
    $("metricJiraCount").textContent = jiraData.count;
    const typeLine = formatIssueTypeSummaryLine(jiraData.analytics?.issueTypeDistribution);
    const totalMatch = jiraData.total ?? jiraData.count;
    $("metricJiraSub").textContent = typeLine || `${jiraData.count} loaded of ${totalMatch} matching`;
    $("metricJiraSub").title = typeLine || `${jiraData.count} loaded of ${totalMatch} matching`;
  } else {
    $("metricJiraCount").textContent = "0";
    $("metricJiraSub").textContent = jiraConnected ? "Click 'Get context' to load" : "Connect to Jira first";
  }

  if (liveState.programStatus?.loaded) {
    $("metricProgramCount").textContent = liveState.programStatus.totalIssues ?? 0;
    const progTypeLine = formatIssueTypeSummaryLine(liveState.programStatus.analytics?.issueTypeDistribution);
    $("metricProgramSub").textContent = progTypeLine || liveState.programStatus.projectName || "Loaded";
    $("metricProgramSub").title = progTypeLine || liveState.programStatus.projectName || "Loaded";
  } else {
    $("metricProgramCount").textContent = "0";
    $("metricProgramSub").textContent = "Not loaded yet";
  }

  if (liveState.bitbucketStatus?.loaded) {
    $("metricBitbucketCount").textContent = liveState.bitbucketStatus.totalFiles ?? 0;
    $("metricBitbucketSub").textContent = `${liveState.bitbucketStatus.repository || "Repo"} (${liveState.bitbucketStatus.branch || "default"})`;
  } else {
    $("metricBitbucketCount").textContent = "0";
    $("metricBitbucketSub").textContent = "No repository indexed";
  }

  if (liveState.documentStatus?.loaded) {
    const docCount = liveState.documentStatus.totalDocuments || 1;
    $("metricDocCount").textContent = liveState.documentStatus.totalChunks ?? 0;
    $("metricDocSub").textContent = docCount > 1
      ? `${liveState.documentStatus.activeDocuments ?? docCount}/${docCount} docs loaded`
      : (liveState.documentStatus.fileName || "Uploaded");
  } else {
    $("metricDocCount").textContent = "0";
    $("metricDocSub").textContent = "No documents uploaded";
  }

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
      ? `Active sources: ${activeLabels.join(", ")}. Click "Get context" above to load Jira test cases for the selected application.`
      : `No Jira context loaded yet. Connect to Jira, pick a Domain & Application, and click "Get context" to populate this snapshot dynamically.`;

    $("snapshotPills").innerHTML = activeLabels.length
      ? activeLabels.map(p => `<span class="pill">${escapeHtml(p)}</span>`).join("")
      : `<span class="pill">No context loaded</span>`;
  }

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

  renderSources();
  renderUnifiedSourcesBar();
}
