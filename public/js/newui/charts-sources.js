function renderJiraAnalytics(jiraData, programData) {
  const strip = $("jiraAnalyticsStrip");
  const filterBar = $("programFilterBar");
  const hasJira = Boolean(jiraData && jiraData.count > 0);
  const hasProgram = Boolean(programData && programData.loaded && programData.analytics);

  if (!hasJira && !hasProgram) {
    strip.classList.add("hidden");
    return;
  }

  const useJira = (activeAnalyticsSource === "program" && hasProgram) ? false : hasJira;
  const activeSource = useJira ? "jira" : "program";

  let totalCount;
  let totalMatching;
  let analytics;
  let healthRows = [];

  if (useJira) {
    filterBar.classList.add("hidden");
    totalCount = jiraData.count;
    totalMatching = jiraData.total ?? jiraData.count;
    analytics = jiraData.analytics || {};
    healthRows = analytics.applicationHealth || [];
  } else {
    filterBar.classList.remove("hidden");
    const filt = programFilter.filteredResult;
    const isFiltered = Boolean(filt && (programFilter.domain || programFilter.application));
    totalCount = isFiltered ? filt.filteredIssues : (programData.totalIssues || 0);
    totalMatching = programData.totalIssues || 0;
    analytics = isFiltered ? (filt.analytics || {}) : (programData.analytics || {});
    healthRows = (filt?.fullApplicationHealth?.length ? filt.fullApplicationHealth : programData.analytics?.applicationHealth) || [];

    const availDomains = (filt?.availableDomains?.length ? filt.availableDomains : programData.availableDomains || programData.analytics?.domains) || [];
    const availApps = (filt?.availableApplications?.length ? filt.availableApplications : programData.availableApplications || programData.analytics?.applications) || [];

    const domSel = $("analyticsDomainFilter");
    const appSel = $("analyticsAppFilter");
    domSel.innerHTML = `<option value="">All Domains (${availDomains.length})</option>` +
      availDomains.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
    domSel.value = programFilter.domain;

    appSel.innerHTML = `<option value="">All Applications (${availApps.length})</option>` +
      availApps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
    appSel.value = programFilter.application;

    $("clearAnalyticsFilterBtn").classList.toggle("hidden", !isFiltered);
  }

  strip.classList.remove("hidden");
  const filterTag = (!useJira && (programFilter.domain || programFilter.application))
    ? ` • Filtered: ${[programFilter.domain, programFilter.application].filter(Boolean).join(" / ")}`
    : "";
  $("analyticsHeading").textContent = useJira
    ? "Live Jira Ticket Breakdown"
    : `Live Program Knowledge Breakdown (${programData.projectName || "Program"})${filterTag}`;
  $("analyticsMeta").textContent = `${totalCount} ${useJira ? "loaded" : "shown"}${totalMatching > totalCount ? ` of ${totalMatching} total` : ""}`;

  const typeEntries = Object.entries(analytics.issueTypeDistribution || {}).sort((a, b) => b[1] - a[1]);
  const cardsRow = $("issueTypeCardsRow");
  if (typeEntries.length === 0) {
    cardsRow.innerHTML = `<div class="muted" style="font-size:12px">No tickets match the selected Domain/Application filter.</div>`;
  } else {
    const denom = Math.max(totalCount, 1);
    const typeCardsHtml = typeEntries
      .map(([typeName, count]) => {
        const st = getIssueTypeStyle(typeName);
        const pct = Math.round((count / denom) * 100);
        return `
          <div class="type-card ${st.cls}" data-issue-type="${escapeHtml(typeName)}" data-tip="Click to ask the AI Assistant to summarize all ${count} loaded '${escapeHtml(typeName)}' tickets.">
            <div class="type-card-icon">${st.icon}</div>
            <div>
              <div class="type-card-name">${escapeHtml(typeName)}</div>
              <div class="type-card-count">${count}<span class="type-card-pct">${pct}%</span></div>
            </div>
          </div>
        `;
      })
      .join("");

    // Fill remaining grid slots with rich summary stat tiles when fewer than 4 issue types are loaded
    const extraTiles = [];
    if (typeEntries.length < 4) {
      const appCount = (healthRows || []).filter(r => r.application && r.application !== "Unspecified Application").length;
      const scenarioCount = (analytics.scenarios || []).length;
      const statusCount = Object.keys(analytics.statusDistribution || {}).length;

      extraTiles.push(`
        <div class="type-card stat-card t-task" data-tip="Total tickets matching this Jira query / Program scope.">
          <div class="type-card-icon">🎯</div>
          <div>
            <div class="type-card-name">Total Matching</div>
            <div class="type-card-count">${(totalMatching || totalCount).toLocaleString()}<span class="type-card-pct">${totalCount} loaded</span></div>
          </div>
        </div>
      `);
      if (typeEntries.length + extraTiles.length < 4) {
        extraTiles.push(`
          <div class="type-card stat-card t-story" data-tip="Distinct Applications detected across the loaded Jira tickets.">
            <div class="type-card-icon">🧩</div>
            <div>
              <div class="type-card-name">Applications</div>
              <div class="type-card-count">${appCount || 1}<span class="type-card-pct">detected</span></div>
            </div>
          </div>
        `);
      }
      if (typeEntries.length + extraTiles.length < 4) {
        extraTiles.push(`
          <div class="type-card stat-card t-epic" data-tip="Unique Scenarios found in the loaded tickets (click any scenario below to ask AI).">
            <div class="type-card-icon">⚡</div>
            <div>
              <div class="type-card-name">Scenarios</div>
              <div class="type-card-count">${scenarioCount}<span class="type-card-pct">${statusCount} status${statusCount === 1 ? "" : "es"}</span></div>
            </div>
          </div>
        `);
      }
    }

    cardsRow.innerHTML = typeCardsHtml + extraTiles.join("");

    cardsRow.querySelectorAll("[data-issue-type]").forEach(card => {
      card.onclick = () => {
        const t = card.dataset.issueType;
        $("knowledgeSource").value = activeSource;
        $("knowledgeSource").onchange();
        const scopeHint = (!useJira && (programFilter.domain || programFilter.application))
          ? ` in ${[programFilter.domain, programFilter.application].filter(Boolean).join(" / ")}`
          : "";
        ask(`Summarize all loaded "${t}" Jira tickets${scopeHint}, including key issues and statuses.`);
        $("chatCard").scrollIntoView({ behavior: "smooth", block: "start" });
      };
    });
  }

  renderDistributionBars("issueTypeDistList", analytics.issueTypeDistribution, totalCount, 20);
  renderDistributionBars("statusDistList", analytics.statusDistribution, totalCount, 8);
  renderDistributionBars("phaseDistList", analytics.testPhaseDistribution, totalCount, 8);

  const defectSec = $("defectAnalyticsSection");
  const ds = analytics.defectSummary;
  if (defectSec) {
    if (ds && ds.totalDefects > 0) {
      defectSec.classList.remove("hidden");
      if ($("defectAnalyticsMeta")) {
        $("defectAnalyticsMeta").textContent =
          `(${ds.totalDefects.toLocaleString()} defects • ${ds.openDefects.toLocaleString()} open • ${ds.closedDefects.toLocaleString()} closed/resolved)`;
      }
      renderDistributionBars("defectSeverityDistList", ds.bySeverity, ds.totalDefects, 8, "defect-bar");
      renderDistributionBars("defectEnvDistList", ds.byEnvironment, ds.totalDefects, 8, "defect-bar");
      renderDistributionBars("defectPhaseDistList", ds.byPhase, ds.totalDefects, 8, "defect-bar");

      const mergedPlatCountry = {};
      Object.entries(ds.byPlatform || {}).forEach(([k, v]) => {
        mergedPlatCountry[`Platform: ${k}`] = v;
      });
      Object.entries(ds.byCountry || {}).forEach(([k, v]) => {
        mergedPlatCountry[`Country: ${k}`] = v;
      });
      renderDistributionBars("defectPlatformCountryList", mergedPlatCountry, ds.totalDefects, 8, "defect-bar");
    } else {
      defectSec.classList.add("hidden");
    }
  }

  const scenarios = analytics.scenarios || [];
  if (scenarios.length === 0) {
    $("scenarioChips").innerHTML = `<span class="pill">No scenario field values</span>`;
  } else {
    $("scenarioChips").innerHTML = scenarios
      .slice(0, 10)
      .map(sc => `<span class="pill clickable" data-scenario="${escapeHtml(sc)}" data-tip="Click to ask the AI Assistant about tickets &amp; coverage for scenario: ${escapeHtml(sc)}">${escapeHtml(sc)}</span>`)
      .join("");
    $("scenarioChips").querySelectorAll("[data-scenario]").forEach(chip => {
      chip.onclick = () => {
        $("knowledgeSource").value = activeSource;
        renderStarters();
        ask(`Explain the tickets and coverage for scenario: ${chip.dataset.scenario}`);
        $("chatCard").scrollIntoView({ behavior: "smooth", block: "start" });
      };
    });
  }

  renderApplicationHealthTable(healthRows, activeSource);
}

function buildDynamicSources() {
  const items = [];

  if (liveState.jiraContext && Array.isArray(liveState.jiraContext.issues)) {
    liveState.jiraContext.issues.forEach(issue => {
      const extra = [
        issue.issuetype,
        issue.status,
        issue.application,
        issue.defectSeverity ? `Sev: ${issue.defectSeverity}` : "",
        issue.testEnvironment ? `Env: ${issue.testEnvironment}` : "",
        issue.testPhase,
        issue.priority
      ].filter(Boolean).join(" • ");
      items.push({
        type: "Jira",
        icon: "J",
        iconClass: "violet",
        title: `${issue.key} - ${issue.summary || "(No summary)"}`,
        meta: `Jira • ${extra || "Loaded"}`,
        askPrompt: `Give details and coverage summary for Jira issue ${issue.key}`,
        tip: `Click to ask AI for full details and coverage summary of ${issue.key}.`
      });
    });
  }

  if (liveState.programStatus?.loaded) {
    items.push({
      type: "Program",
      icon: "P",
      iconClass: "blue",
      title: `Program KB: ${liveState.programStatus.projectName}`,
      meta: `Program • ${liveState.programStatus.totalIssues || 0} issues • ${liveState.programStatus.totalChunks || 0} chunks`,
      askPrompt: `Summarize the loaded Program/Project ${liveState.programStatus.projectName}`,
      tip: `Click to ask AI for an executive summary of ${liveState.programStatus.projectName}.`
    });
  }

  if (liveState.bitbucketStatus?.loaded) {
    items.push({
      type: "Bitbucket",
      icon: "B",
      iconClass: "cyan",
      title: `Repo: ${liveState.bitbucketStatus.repository} (${liveState.bitbucketStatus.branch || "default"})`,
      meta: `Bitbucket • ${liveState.bitbucketStatus.totalFiles || 0} files • ${liveState.bitbucketStatus.totalCommits || 0} commits`,
      href: "/bitbucket-hub.html",
      tip: "Click to open Bitbucket Hub for this repository."
    });
    (liveState.bitbucketStatus.files || []).slice(0, 12).forEach(f => {
      items.push({
        type: "Bitbucket",
        icon: "F",
        iconClass: "cyan",
        title: f.path,
        meta: `Bitbucket File • ${f.size || 0} chars`,
        href: "/bitbucket-hub.html",
        tip: "Click to inspect indexed files in Bitbucket Hub."
      });
    });
  }

  if (liveState.confluenceStatus?.loaded) {
    items.push({
      type: "Confluence",
      icon: "C",
      iconClass: "blue",
      title: `Confluence: ${liveState.confluenceStatus.rootPageTitle || liveState.confluenceStatus.spaceName || liveState.confluenceStatus.spaceKey || "Loaded Pages"}`,
      meta: `Confluence • ${liveState.confluenceStatus.totalPages || 0} pages • ${liveState.confluenceStatus.totalChunks || 0} chunks`,
      href: "/confluence-hub.html",
      tip: "Click to open Confluence Hub and manage loaded pages."
    });
    (liveState.confluenceStatus.pages || []).slice(0, 12).forEach(p => {
      items.push({
        type: "Confluence",
        icon: "P",
        iconClass: "blue",
        title: p.title || `Page ${p.id}`,
        meta: `Confluence Page • ${p.spaceKey || ""} • v${p.version || 1}`,
        href: "/confluence-hub.html",
        tip: "Click to open Confluence Hub."
      });
    });
  }

  if (liveState.documentStatus?.loaded) {
    const docs = Array.isArray(liveState.documentStatus.documents) ? liveState.documentStatus.documents : [];
    if (docs.length > 0) {
      docs.forEach(d => {
        items.push({
          type: "Document",
          icon: "D",
          iconClass: "amber",
          title: `Document: ${d.fileName}`,
          meta: `Document • ${d.totalChunks || 0} chunks • ${(d.totalCharacters || 0).toLocaleString()} chars${d.enabled === false ? " (excluded)" : ""}`,
          href: "/document-hub.html",
          tip: "Click to open Document Processing Hub."
        });
      });
    } else {
      items.push({
        type: "Document",
        icon: "D",
        iconClass: "amber",
        title: `Document: ${liveState.documentStatus.fileName}`,
        meta: `Document • ${liveState.documentStatus.totalChunks || 0} chunks • ${liveState.documentStatus.totalCharacters || 0} chars`,
        href: "/document-hub.html",
        tip: "Click to open Document Processing Hub."
      });
    }
  }

  return items;
}

function renderSources() {
  const q = $("sourceSearch").value.toLowerCase().trim();
  const f = $("sourceFilter").value;
  const allItems = buildDynamicSources();
  const filtered = allItems.filter(s =>
    (f === "All" || s.type === f) &&
    (s.title.toLowerCase().includes(q) || s.meta.toLowerCase().includes(q))
  );

  const visible = showAllSources ? filtered : filtered.slice(0, 8);
  const toggleBtn = $("toggleAllSourcesBtn");

  if (filtered.length <= 8) {
    toggleBtn.classList.add("hidden");
  } else {
    toggleBtn.classList.remove("hidden");
    toggleBtn.textContent = showAllSources
      ? "Show fewer sources"
      : `Show all ${filtered.length} loaded sources`;
  }

  if (visible.length === 0) {
    $("sourceList").innerHTML = `<p class="muted" style="text-align:center;padding:18px;font-size:12px">${allItems.length === 0 ? "No sources loaded yet. Load Jira context, Program KB, Bitbucket repo, Confluence pages, or a document." : "No matching sources"}</p>`;
    return;
  }

  $("sourceList").innerHTML = visible
    .map((s, idx) => `
      <div class="source" data-source-idx="${idx}" data-tip="${escapeHtml(s.tip || "Click to inspect or ask AI.")}">
        <div class="source-icon ${s.iconClass}">${escapeHtml(s.icon)}</div>
        <div style="min-width:0">
          <div class="source-title">${escapeHtml(s.title)}</div>
          <div class="source-meta">${escapeHtml(s.meta)}</div>
        </div>
      </div>
    `)
    .join("");

  $("sourceList").querySelectorAll(".source").forEach((el, idx) => {
    el.onclick = () => {
      const item = visible[idx];
      if (!item) return;
      if (item.href) {
        window.location.href = item.href;
      } else if (item.askPrompt) {
        if (item.type === "Program") $("knowledgeSource").value = "program";
        if (item.type === "Jira") $("knowledgeSource").value = "jira";
        renderStarters();
        ask(item.askPrompt);
        $("chatCard").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  });
}
