function renderDistributionBars(containerId, distObj, totalCount, maxItems = 12) {
  const el = $(containerId);
  const entries = Object.entries(distObj || {}).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    el.innerHTML = `<div class="muted" style="font-size:11px">No data in loaded issues</div>`;
    return;
  }
  const denom = Math.max(totalCount || entries.reduce((s, [, v]) => s + v, 0), 1);
  el.innerHTML = entries
    .slice(0, maxItems)
    .map(([label, val]) => {
      const pct = Math.max(Math.round((val / denom) * 100), 4);
      return `
        <div class="dist-row">
          <span class="dist-label" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
          <div class="dist-bar-bg"><div class="dist-bar-fill" style="width:${pct}%"></div></div>
          <span class="dist-val">${val}</span>
        </div>
      `;
    })
    .join("");
}

function getIssueTypeStyle(typeName) {
  const lower = String(typeName || "").toLowerCase();
  if (lower.includes("defect") || lower.includes("bug") || lower.includes("incident")) {
    return { cls: "t-defect", icon: "🐞" };
  }
  if (lower.includes("test")) {
    return { cls: "t-test", icon: "🧪" };
  }
  if (lower.includes("story") || lower.includes("ust") || lower.includes("requirement") || lower.includes("feature")) {
    return { cls: "t-story", icon: "📘" };
  }
  if (lower.includes("epic")) {
    return { cls: "t-epic", icon: "⚡" };
  }
  return { cls: "t-task", icon: "📌" };
}

function formatIssueTypeSummaryLine(issueTypeDistribution) {
  const entries = Object.entries(issueTypeDistribution || {}).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) return "";
  return entries.map(([type, count]) => `${type}: ${count}`).join(" • ");
}

function renderApplicationHealthTable(rows, activeSource) {
  const section = $("appHealthSection");
  const tbody = $("appHealthTableBody");
  const countEl = $("appHealthCount");
  const allRows = Array.isArray(rows) ? rows : [];

  if (allRows.length === 0) {
    section.classList.add("hidden");
    tbody.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");
  const query = ($("appHealthSearch")?.value || "").trim().toLowerCase();
  const visibleRows = allRows.filter(r =>
    !query ||
    r.application.toLowerCase().includes(query) ||
    (r.domains || []).join(" ").toLowerCase().includes(query)
  );

  countEl.textContent = `(${visibleRows.length} of ${allRows.length} applications - click a row to filter)`;

  if (visibleRows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:16px">No matching applications</td></tr>`;
    return;
  }

  tbody.innerHTML = visibleRows.map(r => {
    const riskCls = r.defectRatio >= 25 ? "high" : r.defectRatio >= 10 ? "med" : "low";
    const isSelected = activeSource === "program" && programFilter.application === r.application;
    const domStr = (r.domains || []).join(", ") || "-";
    return `
      <tr class="${isSelected ? "selected-row" : ""}" data-health-app="${escapeHtml(r.application)}" title="${activeSource === "program" ? "Click to filter Program KB to this application (0 Jira API calls)" : "Click Ask AI to analyze this application"}">
        <td><strong>${escapeHtml(r.application)}</strong>${isSelected ? ' <span style="color:#4f46e5;font-size:10px">● Filtered</span>' : ""}</td>
        <td>${escapeHtml(domStr)}</td>
        <td><strong>${r.total.toLocaleString()}</strong></td>
        <td>${r.testCases.toLocaleString()}</td>
        <td>${r.defects.toLocaleString()} <span style="color:${r.openDefects > 0 ? "#dc2626" : "#64748b"};font-size:11px">(${r.openDefects} open)</span></td>
        <td>${r.stories.toLocaleString()}</td>
        <td><span class="risk-pill ${riskCls}">${r.defectRatio}%</span></td>
        <td><button type="button" class="row-ask-btn" data-ask-app="${escapeHtml(r.application)}">✦ Ask AI</button></td>
      </tr>
    `;
  }).join("");

  tbody.querySelectorAll("tr[data-health-app]").forEach(tr => {
    tr.onclick = e => {
      if (e.target.closest("[data-ask-app]")) return;
      const appName = tr.dataset.healthApp;
      if (activeSource === "program") {
        const nextApp = programFilter.application === appName ? "" : appName;
        applyProgramZeroApiFilter(programFilter.domain, nextApp);
      }
    };
  });

  tbody.querySelectorAll("[data-ask-app]").forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      const appName = btn.dataset.askApp;
      if (activeSource === "program") {
        if (programFilter.application !== appName) {
          await applyProgramZeroApiFilter(programFilter.domain, appName);
        }
        $("knowledgeSource").value = "program";
      } else {
        $("knowledgeSource").value = "jira";
      }
      $("knowledgeSource").onchange();
      ask(`Analyze application "${appName}": summarize its test case coverage, open defects, key risks, and priority focus areas.`);
      $("chatCard").scrollIntoView({ behavior: "smooth", block: "start" });
    };
  });
}

async function applyProgramZeroApiFilter(newDomain, newApp) {
  programFilter.domain = newDomain || "";
  programFilter.application = newApp || "";
  application = programFilter.application;
  if ($("appSelect")) $("appSelect").value = application;
  if ($("contextApp")) $("contextApp").value = application;

  if (!liveState.programStatus?.loaded) {
    programFilter.filteredResult = null;
    updateDynamicDashboard();
    return;
  }

  try {
    const params = new URLSearchParams();
    if (programFilter.domain) params.set("domain", programFilter.domain);
    if (programFilter.application) params.set("application", programFilter.application);
    const data = await api(`/api/program-project/analytics?${params.toString()}`);
    programFilter.filteredResult = data;
    activeAnalyticsSource = "program";
    updateDynamicDashboard();
  } catch (err) {
    console.warn("Program filter failed:", err.message);
  }
}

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
    cardsRow.innerHTML = typeEntries
      .map(([typeName, count]) => {
        const st = getIssueTypeStyle(typeName);
        const pct = Math.round((count / denom) * 100);
        return `
          <div class="type-card ${st.cls}" data-issue-type="${escapeHtml(typeName)}" title="Click to ask AI about ${escapeHtml(typeName)} tickets">
            <div class="type-card-icon">${st.icon}</div>
            <div>
              <div class="type-card-name">${escapeHtml(typeName)}</div>
              <div class="type-card-count">${count}<span class="type-card-pct">${pct}%</span></div>
            </div>
          </div>
        `;
      })
      .join("");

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

  const scenarios = analytics.scenarios || [];
  if (scenarios.length === 0) {
    $("scenarioChips").innerHTML = `<span class="pill">No scenario field values</span>`;
  } else {
    $("scenarioChips").innerHTML = scenarios
      .slice(0, 10)
      .map(sc => `<span class="pill clickable" data-scenario="${escapeHtml(sc)}">${escapeHtml(sc)}</span>`)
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
