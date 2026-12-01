function fillDomainMenu() {
  const domainsList = jiraMetadata.domains || [];
  if (domainsList.length === 0) {
    $("domainMenu").innerHTML = `<div class="muted" style="padding:8px;font-size:11px">Connect to Jira to load domains</div>`;
    return;
  }
  $("domainMenu").innerHTML = domainsList
    .map(d => `<button class="btn sm ghost" type="button" style="width:100%;margin:2px 0;justify-content:flex-start" data-domain="${escapeHtml(d)}" data-tip="Switch workspace Domain to ${escapeHtml(d)}">${escapeHtml(d)}</button>`)
    .join("");
}

function buildApplicationOptionsHtml(loadedHealthRows, allMetaApps) {
  const loadedRows = (loadedHealthRows || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  const loadedSet = new Set(loadedRows.map(r => r.application));
  const remainingApps = (allMetaApps || []).filter(a => a && !loadedSet.has(a));

  if (loadedRows.length === 0) {
    if (remainingApps.length === 0) {
      return `<option value="">No application loaded</option>`;
    }
    return remainingApps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
  }

  const parts = [];
  if (loadedRows.length > 1) {
    parts.push(`<option value="">All Loaded Applications (${loadedRows.length} apps)</option>`);
  }
  parts.push(
    `<optgroup label="In Loaded Tickets (${loadedRows.length})">` +
    loadedRows.map(r => `<option value="${escapeHtml(r.application)}">${escapeHtml(r.application)} (${r.total.toLocaleString()})</option>`).join("") +
    `</optgroup>`
  );
  if (remainingApps.length > 0) {
    parts.push(
      `<optgroup label="All Jira Applications">` +
      remainingApps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("") +
      `</optgroup>`
    );
  }
  return parts.join("");
}

function syncDropdownsFromLoadedAnalytics(analytics, { preserveSelection = false } = {}) {
  if (!analytics) return;

  const detectedDomains = (analytics.domains || []).filter(Boolean);
  if (detectedDomains.length > 0) {
    const primaryDomain = detectedDomains[0];
    domain = primaryDomain;

    const domSelect = $("contextDomain");
    if (domSelect) {
      const existingVals = new Set(Array.from(domSelect.options).map(o => o.value));
      detectedDomains.forEach(d => {
        if (!existingVals.has(d)) {
          const opt = document.createElement("option");
          opt.value = d;
          opt.textContent = d;
          domSelect.appendChild(opt);
        }
      });
      domSelect.disabled = false;
      domSelect.value = primaryDomain;
    }
    if (!(jiraMetadata.domains || []).includes(primaryDomain)) {
      jiraMetadata.domains = [primaryDomain, ...(jiraMetadata.domains || [])];
      fillDomainMenu();
    }
  }

  const loadedHealthRows = (analytics.applicationHealth || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  const allMetaApps = jiraMetadata.applications || [];
  const optionsHtml = buildApplicationOptionsHtml(loadedHealthRows, allMetaApps);

  if ($("contextApp")) {
    $("contextApp").innerHTML = optionsHtml;
    $("contextApp").disabled = loadedHealthRows.length === 0 && allMetaApps.length === 0;
  }
  if ($("appSelect")) {
    $("appSelect").innerHTML = optionsHtml;
    $("appSelect").disabled = loadedHealthRows.length === 0 && allMetaApps.length === 0;
  }

  if (!preserveSelection) {
    if (loadedHealthRows.length === 1) {
      application = loadedHealthRows[0].application;
    } else if (loadedHealthRows.length > 1) {
      application = "";
    }
  }

  if ($("contextApp")) $("contextApp").value = application;
  if ($("appSelect")) $("appSelect").value = application;

  updateSelectedWorkspaceLabels();
  renderStarters();
}

function fillAppSelectDropdown() {
  const activeAnalytics =
    (activeAnalyticsSource === "program" && liveState.programStatus?.analytics)
      ? liveState.programStatus.analytics
      : (liveState.jiraContext?.analytics || liveState.programStatus?.analytics);
  const loadedRows = (activeAnalytics?.applicationHealth || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  if (loadedRows.length > 0) {
    syncDropdownsFromLoadedAnalytics(activeAnalytics, { preserveSelection: true });
    return;
  }

  const apps = jiraMetadata.applications || [];
  const s = $("appSelect");
  if (apps.length === 0) {
    s.innerHTML = `<option value="">No application loaded</option>`;
    s.disabled = true;
    return;
  }
  s.disabled = false;
  s.innerHTML = apps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
  if (application && apps.includes(application)) {
    s.value = application;
  } else {
    application = apps[0];
    s.value = application;
  }
  updateSelectedWorkspaceLabels();
  renderStarters();
}

function renderDistributionBars(containerId, distObj, totalCount, maxItems = 12, barClass = "") {
  const el = $(containerId);
  if (!el) return;
  const entries = Object.entries(distObj || {}).sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) {
    el.innerHTML = `<div class="muted" style="font-size:11px">No data in loaded issues</div>`;
    return;
  }
  const denom = Math.max(totalCount || entries.reduce((s, [, v]) => s + v, 0), 1);
  const fillCls = barClass ? `dist-bar-fill ${barClass}` : "dist-bar-fill";
  el.innerHTML = entries
    .slice(0, maxItems)
    .map(([label, val]) => {
      const pct = Math.max(Math.round((val / denom) * 100), 4);
      return `
        <div class="dist-row" data-tip="${escapeHtml(label)}: ${val} ticket(s) (${Math.round((val / denom) * 100)}%)">
          <span class="dist-label">${escapeHtml(label)}</span>
          <div class="dist-bar-bg"><div class="${fillCls}" style="width:${pct}%"></div></div>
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
    const sevEntries = Object.entries(r.defectSeverities || {}).sort((a, b) => b[1] - a[1]);
    const sevSummary = sevEntries.length
      ? ` • Defect Severities: ${sevEntries.map(([k, v]) => `${k}: ${v}`).join(", ")}`
      : "";
    const rowTip = activeSource === "program"
      ? `Click row to ${isSelected ? "clear filter" : `filter Program KB to ${r.application}`} (0 Jira API calls)${sevSummary}.`
      : `Click 'Ask AI' on the right to analyze ${r.application}${sevSummary}.`;
    return `
      <tr class="${isSelected ? "selected-row" : ""}" data-health-app="${escapeHtml(r.application)}" data-tip="${escapeHtml(rowTip)}">
        <td><strong>${escapeHtml(r.application)}</strong>${isSelected ? ' <span style="color:#4f46e5;font-size:10px">● Filtered</span>' : ""}</td>
        <td>${escapeHtml(domStr)}</td>
        <td><strong>${r.total.toLocaleString()}</strong></td>
        <td>${r.testCases.toLocaleString()}</td>
        <td>${r.defects.toLocaleString()} <span style="color:${r.openDefects > 0 ? "#dc2626" : "#64748b"};font-size:11px">(${r.openDefects} open)</span></td>
        <td>${r.stories.toLocaleString()}</td>
        <td><span class="risk-pill ${riskCls}">${r.defectRatio}%</span></td>
        <td><button type="button" class="row-ask-btn" data-ask-app="${escapeHtml(r.application)}" data-tip="Scope AI to ${escapeHtml(r.application)} and generate a coverage, defect severity/environment &amp; risk analysis.">✦ Ask AI</button></td>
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
      ask(`Analyze application "${appName}": summarize its test case coverage, open vs closed defects (including Defect Severity, Test Environment, Test Phase, and Platform), key risks, and priority focus areas.`);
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
