// ======================================================
// Dashboard Analysis Exporter (HTML Report / CSV / JSON)
// ======================================================
function getCurrentDashboardAnalysisSnapshot() {
  const jiraData = liveState.jiraContext;
  const programData = liveState.programStatus;
  const hasJira = Boolean(jiraData && jiraData.count > 0);
  const hasProgram = Boolean(programData && programData.loaded && programData.analytics);
  if (!hasJira && !hasProgram) return null;

  const useJira = (activeAnalyticsSource === "program" && hasProgram) ? false : hasJira;
  const generatedAt = new Date().toISOString();

  if (useJira) {
    const analytics = jiraData.analytics || {};
    return {
      mode: "jira-context",
      title: "Live Jira Ticket Breakdown",
      programProject: jiraData.programProject || "",
      domain: domain || jiraData.domain || "",
      application: application || jiraData.application || "",
      jql: jiraData.jql || "",
      activeFilter: "",
      totalShown: jiraData.count || 0,
      totalMatching: jiraData.total ?? jiraData.count ?? 0,
      generatedAt,
      analytics,
      healthRows: analytics.applicationHealth || []
    };
  }

  const filt = programFilter.filteredResult;
  const isFiltered = Boolean(filt && (programFilter.domain || programFilter.application));
  const analytics = isFiltered ? (filt.analytics || {}) : (programData.analytics || {});
  const healthRows = (filt?.fullApplicationHealth?.length ? filt.fullApplicationHealth : programData.analytics?.applicationHealth) || [];
  const activeFilter = [programFilter.domain, programFilter.application].filter(Boolean).join(" / ");

  return {
    mode: "program-kb",
    title: `Live Program Knowledge Breakdown (${programData.projectName || "Program"})`,
    programProject: programData.projectName || "",
    domain: programFilter.domain || domain || "",
    application: programFilter.application || application || "",
    jql: programData.jql || "",
    activeFilter,
    totalShown: isFiltered ? (filt.filteredIssues || 0) : (programData.totalIssues || 0),
    totalMatching: programData.totalIssues || 0,
    generatedAt,
    analytics,
    healthRows
  };
}

function makeExportFileName(snap, ext) {
  const scopeRaw = snap.programProject || snap.application || snap.domain || "jira-context";
  const safeScope = String(scopeRaw).replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 42) || "analysis";
  const stamp = new Date().toISOString().slice(0, 10);
  return `dashboard-analysis_${safeScope}_${stamp}.${ext}`;
}

function triggerFileDownload(content, mimeType, fileName) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(val) {
  const s = String(val ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function appendDistCsv(rows, sectionTitle, distObj, total) {
  const entries = Object.entries(distObj || {}).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return;
  const denom = Math.max(total || entries.reduce((s, [, v]) => s + v, 0), 1);
  rows.push([]);
  rows.push([sectionTitle, "Count", "Percent"]);
  entries.forEach(([k, v]) => {
    rows.push([k, v, `${Math.round((v / denom) * 100)}%`]);
  });
}

function buildAnalysisCsv(snap) {
  const rows = [
    ["Application Knowledge Hub - Dashboard Analysis Export"],
    ["Report Title", snap.title],
    ["Source Mode", snap.mode === "program-kb" ? "Program Knowledge Base" : "Jira Context"],
    ["Program / Project", snap.programProject || "-"],
    ["Domain", snap.domain || "-"],
    ["Application", snap.application || "-"],
    ["Active Filter", snap.activeFilter || "None"],
    ["JQL", snap.jql || "-"],
    ["Issues Shown", snap.totalShown],
    ["Total Matching Issues", snap.totalMatching],
    ["Exported At", snap.generatedAt]
  ];

  const a = snap.analytics || {};
  appendDistCsv(rows, "Issue Type Distribution", a.issueTypeDistribution, snap.totalShown);
  appendDistCsv(rows, "Status Distribution", a.statusDistribution, snap.totalShown);
  appendDistCsv(rows, "Test Phase Distribution", a.testPhaseDistribution, snap.totalShown);

  const ds = a.defectSummary;
  if (ds && ds.totalDefects > 0) {
    rows.push([]);
    rows.push(["Defect Analysis Summary", "Count"]);
    rows.push(["Total Defects", ds.totalDefects]);
    rows.push(["Open Defects", ds.openDefects]);
    rows.push(["Closed / Resolved Defects", ds.closedDefects]);
    appendDistCsv(rows, "Defect Severity", ds.bySeverity, ds.totalDefects);
    appendDistCsv(rows, "Defect Test Environment", ds.byEnvironment, ds.totalDefects);
    appendDistCsv(rows, "Defect Test Phase", ds.byPhase, ds.totalDefects);
    appendDistCsv(rows, "Defect Platform", ds.byPlatform, ds.totalDefects);
    appendDistCsv(rows, "Defect Country", ds.byCountry, ds.totalDefects);
  }

  if ((snap.healthRows || []).length > 0) {
    rows.push([]);
    rows.push(["Application Health Comparison"]);
    rows.push(["Application", "Domains", "Total", "Test Cases", "Defects", "Open Defects", "Stories / UST", "Defect %"]);
    snap.healthRows.forEach(r => {
      rows.push([
        r.application,
        (r.domains || []).join("; "),
        r.total,
        r.testCases,
        r.defects,
        r.openDefects,
        r.stories,
        `${r.defectRatio}%`
      ]);
    });
  }

  if ((a.scenarios || []).length > 0) {
    rows.push([]);
    rows.push(["Scenarios"]);
    a.scenarios.forEach(sc => rows.push([sc]));
  }

  return "\uFEFF" + rows.map(r => r.map(csvCell).join(",")).join("\r\n");
}

function buildDistHtmlPanel(title, distObj, total, barColor = "#4f46e5") {
  const entries = Object.entries(distObj || {}).sort((a, b) => b[1] - a[1]);
  const denom = Math.max(total || entries.reduce((s, [, v]) => s + v, 0), 1);
  const body = entries.length
    ? entries.map(([k, v]) => {
        const pct = Math.round((v / denom) * 100);
        return `<div class="bar-row"><span class="bar-lbl">${escapeHtml(k)}</span><div class="bar-bg"><div class="bar-fill" style="width:${Math.max(pct, 3)}%;background:${barColor}"></div></div><span class="bar-val">${v} (${pct}%)</span></div>`;
      }).join("")
    : `<div class="muted">No data</div>`;
  return `<div class="panel"><h4>${escapeHtml(title)}</h4>${body}</div>`;
}

function buildAnalysisHtmlReport(snap) {
  const a = snap.analytics || {};
  const ds = a.defectSummary;
  const typeCards = Object.entries(a.issueTypeDistribution || {})
    .sort((x, y) => y[1] - x[1])
    .map(([t, c]) => {
      const pct = Math.round((c / Math.max(snap.totalShown, 1)) * 100);
      return `<div class="kpi"><small>${escapeHtml(t)}</small><b>${c.toLocaleString()}</b><span>${pct}% of shown</span></div>`;
    }).join("");

  const defectHtml = ds && ds.totalDefects > 0
    ? `<h3>Defect Analysis Breakdown (${ds.totalDefects.toLocaleString()} total • ${ds.openDefects.toLocaleString()} open • ${ds.closedDefects.toLocaleString()} closed/resolved)</h3>
       <div class="grid-4">
         ${buildDistHtmlPanel("Defect Severity", ds.bySeverity, ds.totalDefects, "#e11d48")}
         ${buildDistHtmlPanel("Test Environment", ds.byEnvironment, ds.totalDefects, "#e11d48")}
         ${buildDistHtmlPanel("Defect Test Phase", ds.byPhase, ds.totalDefects, "#e11d48")}
         ${buildDistHtmlPanel("Platform & Country", { ...Object.fromEntries(Object.entries(ds.byPlatform || {}).map(([k, v]) => [`Platform: ${k}`, v])), ...Object.fromEntries(Object.entries(ds.byCountry || {}).map(([k, v]) => [`Country: ${k}`, v])) }, ds.totalDefects, "#e11d48")}
       </div>`
    : "";

  const healthHtml = (snap.healthRows || []).length > 0
    ? `<h3>Application Health Comparison (${snap.healthRows.length} applications)</h3>
       <table><thead><tr><th>Application</th><th>Domain</th><th>Total</th><th>Test Cases</th><th>Defects (Open)</th><th>Stories / UST</th><th>Defect %</th></tr></thead><tbody>
       ${snap.healthRows.map(r => `<tr><td><strong>${escapeHtml(r.application)}</strong></td><td>${escapeHtml((r.domains || []).join(", ") || "-")}</td><td><strong>${r.total}</strong></td><td>${r.testCases}</td><td>${r.defects} (${r.openDefects} open)</td><td>${r.stories}</td><td><span class="risk ${r.defectRatio >= 25 ? "high" : r.defectRatio >= 10 ? "med" : "low"}">${r.defectRatio}%</span></td></tr>`).join("")}
       </tbody></table>`
    : "";

  const scenariosHtml = (a.scenarios || []).length > 0
    ? `<h3>Scenarios (${a.scenarios.length})</h3><div class="pills">${a.scenarios.map(s => `<span class="pill">${escapeHtml(s)}</span>`).join("")}</div>`
    : "";

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${escapeHtml(snap.title)}</title>
<style>
  body{font-family:'Segoe UI',system-ui,Arial,sans-serif;margin:0;padding:28px;background:#f8fafc;color:#0f172a;line-height:1.5}
  .wrap{max-width:1180px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:26px 30px}
  .head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;border-bottom:1px solid #e2e8f0;padding-bottom:14px;margin-bottom:18px}
  h1{margin:0;font-size:22px} h3{margin:22px 0 10px;font-size:15px;color:#1e293b} h4{margin:0 0 10px;font-size:12px;text-transform:uppercase;color:#64748b;letter-spacing:.04em}
  .meta{font-size:12px;color:#475569;margin-top:6px} .badge{padding:4px 10px;border-radius:999px;background:#eef2ff;color:#3730a3;font-size:11.5px;font-weight:700}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:18px}
  .kpi{padding:14px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc} .kpi small{display:block;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase} .kpi b{display:block;font-size:24px;margin:4px 0} .kpi span{font-size:11px;color:#64748b}
  .grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px} .grid-4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
  .panel{padding:14px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc}
  .bar-row{display:grid;grid-template-columns:minmax(80px,1fr) 1.2fr auto;gap:8px;align-items:center;margin-bottom:7px;font-size:11.5px}
  .bar-lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .bar-bg{height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden} .bar-fill{height:100%;border-radius:99px} .bar-val{font-weight:700;color:#334155;white-space:nowrap}
  table{width:100%;border-collapse:collapse;font-size:12.5px} th,td{padding:9px 11px;border-bottom:1px solid #e2e8f0;text-align:left} th{background:#f1f5f9;font-size:11px;text-transform:uppercase;color:#475569}
  .risk{padding:2px 8px;border-radius:999px;font-weight:700;font-size:11px} .risk.high{background:#fef2f2;color:#b91c1c} .risk.med{background:#fffbeb;color:#b45309} .risk.low{background:#ecfdf5;color:#047857}
  .pills{display:flex;flex-wrap:wrap;gap:6px} .pill{padding:4px 10px;border-radius:999px;background:#f1f5f9;border:1px solid #e2e8f0;font-size:11.5px}
  .muted{color:#64748b;font-size:12px}
  @media(max-width:900px){.grid-3,.grid-4{grid-template-columns:1fr}}
  @media print{body{padding:0;background:#fff}.wrap{border:0;padding:0}}
</style></head><body><div class="wrap">
  <div class="head">
    <div><h1>${escapeHtml(snap.title)}</h1>
      <div class="meta">Program: <strong>${escapeHtml(snap.programProject || "-")}</strong> • Domain: <strong>${escapeHtml(snap.domain || "-")}</strong> • Application: <strong>${escapeHtml(snap.application || "All")}</strong>${snap.activeFilter ? ` • Active Filter: <strong>${escapeHtml(snap.activeFilter)}</strong>` : ""}<br>Exported: ${escapeHtml(new Date(snap.generatedAt).toLocaleString())}</div>
    </div>
    <span class="badge">${snap.totalShown.toLocaleString()} shown / ${snap.totalMatching.toLocaleString()} total</span>
  </div>
  <div class="kpis">${typeCards}</div>
  <div class="grid-3">
    ${buildDistHtmlPanel("All Issue Types", a.issueTypeDistribution, snap.totalShown)}
    ${buildDistHtmlPanel("Status Distribution", a.statusDistribution, snap.totalShown, "#0284c7")}
    ${buildDistHtmlPanel("Test Phases", a.testPhaseDistribution, snap.totalShown, "#0d9488")}
  </div>
  ${defectHtml}
  ${healthHtml}
  ${scenariosHtml}
</div></body></html>`;
}

function wireDashboardAnalysisExports() {
  const htmlBtn = $("exportAnalysisHtmlBtn");
  const csvBtn = $("exportAnalysisCsvBtn");
  const jsonBtn = $("exportAnalysisJsonBtn");

  if (htmlBtn) {
    htmlBtn.onclick = () => {
      const snap = getCurrentDashboardAnalysisSnapshot();
      if (!snap) return alert("Load Jira Context or Program KB first before exporting.");
      triggerFileDownload(buildAnalysisHtmlReport(snap), "text/html;charset=utf-8", makeExportFileName(snap, "html"));
    };
  }
  if (csvBtn) {
    csvBtn.onclick = () => {
      const snap = getCurrentDashboardAnalysisSnapshot();
      if (!snap) return alert("Load Jira Context or Program KB first before exporting.");
      triggerFileDownload(buildAnalysisCsv(snap), "text/csv;charset=utf-8", makeExportFileName(snap, "csv"));
    };
  }
  if (jsonBtn) {
    jsonBtn.onclick = () => {
      const snap = getCurrentDashboardAnalysisSnapshot();
      if (!snap) return alert("Load Jira Context or Program KB first before exporting.");
      triggerFileDownload(JSON.stringify(snap, null, 2), "application/json;charset=utf-8", makeExportFileName(snap, "json"));
    };
  }
}

wireDashboardAnalysisExports();
