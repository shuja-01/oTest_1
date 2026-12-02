const fs = require('fs');
const readline = require('readline');
const { once } = require('events');

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function csvCell(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(cols) {
  return cols.map(csvCell).join(',') + '\r\n';
}

function formatCompactStepsText(steps) {
  if (!Array.isArray(steps) || !steps.length) return '';
  return steps
    .map((s, i) => {
      const parts = [`${s.orderId || i + 1}. ${s.step || '(No action)'}`];
      if (s.data) parts.push(`Data: ${s.data}`);
      if (s.result) parts.push(`Expected: ${s.result}`);
      return parts.join(' | ');
    })
    .join('\n');
}

async function writeChunk(res, text) {
  if (res.destroyed || res.writableEnded) return false;
  if (!res.write(text)) await once(res, 'drain');
  return true;
}

function matchesExportFilter(rec, filterOpts = {}) {
  const appFilter = String(filterOpts.appFilter || '').trim().toLowerCase();
  if (!appFilter) return true;
  const recApp = String(rec.application || '').trim().toLowerCase();
  return recApp === appFilter || recApp.split(',').map(s => s.trim()).includes(appFilter);
}

async function forEachFilteredRecord(filePath, res, filterOpts, onRecord) {
  const chunkSize = Number(filterOpts.chunkSize) > 0 ? Number(filterOpts.chunkSize) : 0;
  const part = Number(filterOpts.part) > 0 ? Number(filterOpts.part) : 1;
  const startIdx = chunkSize > 0 ? ((part - 1) * chunkSize) + 1 : 1;
  const endIdx = chunkSize > 0 ? (part * chunkSize) : Infinity;

  const input = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let matchedIdx = 0;
  let emittedIdx = 0;

  try {
    for await (const line of rl) {
      if (res.destroyed || res.writableEnded) break;
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec;
      try { rec = JSON.parse(trimmed); } catch { continue; }
      if (!matchesExportFilter(rec, filterOpts)) continue;

      matchedIdx += 1;
      if (matchedIdx < startIdx) continue;
      if (matchedIdx > endIdx) break;

      emittedIdx += 1;
      const keepGoing = await onRecord(rec, matchedIdx, emittedIdx);
      if (keepGoing === false) break;
    }
  } finally {
    rl.close();
    input.destroy();
  }
}

function buildCompactMetaLines(rec) {
  const core = [
    rec.application ? `App: ${rec.application}` : '',
    rec.domain ? `Domain: ${rec.domain}` : '',
    rec.programProject ? `Program: ${rec.programProject}` : '',
    rec.testPhase ? `Phase: ${rec.testPhase}` : '',
    rec.status ? `Status: ${rec.status}` : '',
    rec.priority ? `Priority: ${rec.priority}` : '',
    rec.cycleName ? `Cycle: ${rec.cycleName}${rec.executionStatus ? ` (${rec.executionStatus})` : ''}` : ''
  ].filter(Boolean);

  const detail = [
    rec.scenarioId || rec.scenarioDescription
      ? `Scenario: ${[rec.scenarioId, rec.scenarioDescription].filter(Boolean).join(' - ')}`
      : '',
    rec.subScenarioId || rec.subScenarioDescription
      ? `Sub-Scenario: ${[rec.subScenarioId, rec.subScenarioDescription].filter(Boolean).join(' - ')}`
      : '',
    rec.fsSetName || rec.fsReference ? `FS: ${[rec.fsSetName, rec.fsReference].filter(Boolean).join(' / ')}` : '',
    rec.country ? `Country: ${rec.country}` : '',
    rec.platform || rec.osType || rec.browser
      ? `Env: ${[rec.platform, rec.osType, rec.browser].filter(Boolean).join(' / ')}`
      : '',
    rec.positiveNegative ? `Case: ${rec.positiveNegative}` : '',
    rec.testExecutionType ? `Exec: ${rec.testExecutionType}` : '',
    rec.testType ? `Type: ${rec.testType}` : '',
    rec.testComplexity ? `Complexity: ${rec.testComplexity}` : '',
    rec.automationStatus || rec.automationTool
      ? `Automation: ${[rec.automationStatus, rec.automationTool, rec.automationReference].filter(Boolean).join(' / ')}`
      : '',
    rec.fixVersions?.length ? `FixVersions: ${rec.fixVersions.join(', ')}` : '',
    rec.components?.length ? `Components: ${rec.components.join(', ')}` : '',
    rec.labels?.length ? `Labels: ${rec.labels.join(', ')}` : '',
    rec.linkedIssues?.length ? `Links: ${rec.linkedIssues.join('; ')}` : '',
    rec.assignee ? `Assignee: ${rec.assignee}` : ''
  ].filter(Boolean);

  return { core, detail };
}

function formatSummaryCounts(mapObj, limit = 15) {
  return Object.entries(mapObj || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k, v]) => `${k}: ${v.toLocaleString()}`)
    .join(', ');
}

function buildScopeLabel(filterOpts = {}) {
  const parts = [];
  if (filterOpts.appFilter) parts.push(`Application: ${filterOpts.appFilter}`);
  if (Number(filterOpts.chunkSize) > 0) {
    const p = Number(filterOpts.part) || 1;
    const cs = Number(filterOpts.chunkSize);
    parts.push(`Part ${p} (items ${(p - 1) * cs + 1}–${p * cs})`);
  }
  return parts.length ? parts.join(' | ') : 'All Extracted Test Cases';
}

async function streamMarkdownExport(res, job, filterOpts = {}) {
  const header = [
    '# Jira Test Cases Knowledge Context',
    '',
    '> Structured AI-ready & human-readable reference built from Jira Test Cases and Zephyr Test Steps.',
    '',
    `- **JQL:** \`${job.options.jql}\``,
    `- **Export Scope:** ${buildScopeLabel(filterOpts)}`,
    `- **Job Totals:** ${job.fetchedIssues.toLocaleString()} test cases | ${job.totalStepsExtracted.toLocaleString()} test steps`,
    `- **Exported At:** ${new Date().toISOString()}`,
    formatSummaryCounts(job.applicationCounts) ? `- **Applications:** ${formatSummaryCounts(job.applicationCounts)}` : '',
    formatSummaryCounts(job.statusCounts) ? `- **Statuses:** ${formatSummaryCounts(job.statusCounts)}` : '',
    formatSummaryCounts(job.cycleCounts) ? `- **Cycles:** ${formatSummaryCounts(job.cycleCounts)}` : '',
    '',
    '---',
    ''
  ].filter(Boolean).join('\n');

  await writeChunk(res, header);

  await forEachFilteredRecord(job.filePath, res, filterOpts, async (rec, globalIdx) => {
    const { core, detail } = buildCompactMetaLines(rec);
    const lines = [
      `## ${globalIdx}. ${rec.key}${rec.testCaseId ? ` (${rec.testCaseId})` : ''} — ${rec.summary || '(No summary)'}`
    ];
    if (core.length) lines.push(`**Meta:** ${core.join(' | ')}`);
    if (detail.length) lines.push(`**Details:** ${detail.join(' | ')}`);
    if (rec.description) lines.push(`**Description:** ${rec.description}`);

    if (Array.isArray(rec.steps) && rec.steps.length > 0) {
      lines.push(`**Test Steps (${rec.steps.length}):**`);
      rec.steps.forEach((s, i) => {
        const parts = [`${s.orderId || i + 1}. ${s.step || '(No action)'}`];
        if (s.data) parts.push(`_Data:_ ${s.data.replace(/\n+/g, ' ')}`);
        if (s.result) parts.push(`_Expected:_ ${s.result.replace(/\n+/g, ' ')}`);
        lines.push(parts.join(' → '));
      });
    } else if (rec.stepSource === 'representative-grouped' || rec.stepSource === 'budget-capped') {
      const ref = rec.representativeKey ? ` (${rec.representativeKey})` : '';
      lines.push(`_Follows same workflow steps as representative test case${ref}._`);
    }
    lines.push('');
    return await writeChunk(res, lines.join('\n') + '\n');
  });
}

// Fast Word-compatible HTML/MSO document (uses lightweight paragraphs/lists, ZERO nested tables so MS Word opens 3,000+ TCs in seconds)
async function streamWordExport(res, job, filterOpts = {}) {
  const head = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="en">
<head><meta charset="UTF-8"><title>Jira Test Cases Knowledge Context</title>
<style>
body{font-family:Calibri,Arial,sans-serif;font-size:10pt;color:#0f172a;line-height:1.38}
h1{font-size:17pt;color:#1e1b4b;border-bottom:2px solid #4f46e5;padding-bottom:4px;margin-bottom:8px}
h2{font-size:11.5pt;color:#312e81;margin:12px 0 3px;page-break-after:avoid}
.summary{background:#f8fafc;border:1px solid #cbd5e1;padding:8px 10px;margin-bottom:12px;font-size:9.5pt}
.tc{border-left:3px solid #6366f1;padding-left:9px;margin-bottom:10px}
p.meta{margin:2px 0;font-size:9pt;color:#334155}
p.desc{margin:3px 0;font-size:9.5pt;color:#1e293b}
ol.steps{margin:4px 0 6px 18px;padding:0;font-size:9.5pt}
ol.steps li{margin-bottom:2px}
.lbl{color:#4338ca;font-weight:bold}
.muted{color:#64748b;font-style:italic;font-size:9pt;margin:2px 0}
</style></head><body>
<h1>Jira Test Cases Knowledge Context</h1>
<div class="summary">
  <div><strong>JQL:</strong> ${escapeHtml(job.options.jql)}</div>
  <div><strong>Scope:</strong> ${escapeHtml(buildScopeLabel(filterOpts))} &bull; <strong>Totals:</strong> ${job.fetchedIssues.toLocaleString()} TCs, ${job.totalStepsExtracted.toLocaleString()} steps</div>
  <div><strong>Exported:</strong> ${escapeHtml(new Date().toLocaleString())}</div>
</div>`;

  await writeChunk(res, head);

  await forEachFilteredRecord(job.filePath, res, filterOpts, async (rec, globalIdx) => {
    const { core, detail } = buildCompactMetaLines(rec);
    let html = `<div class="tc"><h2>${globalIdx}. ${escapeHtml(rec.key)}${rec.testCaseId ? ` (${escapeHtml(rec.testCaseId)})` : ''} — ${escapeHtml(rec.summary || '(No summary)')}</h2>`;
    if (core.length) html += `<p class="meta"><strong>${escapeHtml(core.join(' | '))}</strong></p>`;
    if (detail.length) html += `<p class="meta">${escapeHtml(detail.join(' | '))}</p>`;
    if (rec.description) html += `<p class="desc"><span class="lbl">Description:</span> ${escapeHtml(rec.description)}</p>`;

    if (Array.isArray(rec.steps) && rec.steps.length > 0) {
      const items = rec.steps.map(s => {
        let li = escapeHtml(s.step || '(No action)').replace(/\n/g, '<br>');
        if (s.data) li += ` <span class="lbl">[Data:]</span> ${escapeHtml(s.data).replace(/\n/g, ' ')}`;
        if (s.result) li += ` <span class="lbl">[Expected:]</span> ${escapeHtml(s.result).replace(/\n/g, ' ')}`;
        return `<li>${li}</li>`;
      }).join('');
      html += `<ol class="steps">${items}</ol>`;
    } else if (rec.stepSource === 'representative-grouped' || rec.stepSource === 'budget-capped') {
      const ref = rec.representativeKey ? ` (${escapeHtml(rec.representativeKey)})` : '';
      html += `<p class="muted">Follows same workflow steps as representative test case${ref}.</p>`;
    }
    html += `</div>`;
    return await writeChunk(res, html);
  });

  await writeChunk(res, '</body></html>');
}

async function streamExcelSummaryCsv(res, job, filterOpts = {}) {
  const headers = [
    'Jira Key', 'Test Case ID', 'Summary', 'Description', 'Issue Type', 'Status', 'Priority',
    'Program / Project', 'Jira Project', 'Domain', 'Application', 'Test Phase', 'Country',
    'Platform', 'OS Type', 'Browser', 'Scenario ID', 'Scenario Description',
    'Sub-Scenario ID', 'Sub-Scenario Description', 'FS Set Name', 'FS Reference',
    'Positive / Negative', 'Execution Type', 'Test Type', 'Test Complexity',
    'Automation Status', 'Automation Tool', 'Automation Reference',
    'Cycle Name', 'Execution Status', 'Assignee', 'Reporter',
    'Fix Versions', 'Components', 'Labels', 'Linked Issues',
    'Step Count', 'Test Steps'
  ];
  await writeChunk(res, '\uFEFF' + csvRow(headers));

  await forEachFilteredRecord(job.filePath, res, filterOpts, async rec => {
    const row = [
      rec.key, rec.testCaseId, rec.summary, rec.description, rec.issueType, rec.status, rec.priority,
      rec.programProject, rec.projectName || rec.projectKey, rec.domain, rec.application, rec.testPhase, rec.country,
      rec.platform, rec.osType, rec.browser, rec.scenarioId, rec.scenarioDescription,
      rec.subScenarioId, rec.subScenarioDescription, rec.fsSetName, rec.fsReference,
      rec.positiveNegative, rec.testExecutionType, rec.testType, rec.testComplexity,
      rec.automationStatus, rec.automationTool, rec.automationReference,
      rec.cycleName, rec.executionStatus, rec.assignee, rec.reporter,
      (rec.fixVersions || []).join('; '), (rec.components || []).join('; '),
      (rec.labels || []).join('; '), (rec.linkedIssues || []).join('; '),
      (rec.steps || []).length, formatCompactStepsText(rec.steps)
    ];
    return await writeChunk(res, csvRow(row));
  });
}

async function streamExcelStepsCsv(res, job, filterOpts = {}) {
  const headers = [
    'Jira Key', 'Test Case ID', 'Summary', 'Status', 'Priority', 'Program / Project',
    'Domain', 'Application', 'Test Phase', 'Country', 'Platform',
    'Scenario ID', 'Scenario Description', 'Sub-Scenario ID', 'FS Reference',
    'Automation Status', 'Cycle Name', 'Execution Status',
    'Step #', 'Test Step', 'Test Data', 'Expected Result', 'Step Status'
  ];
  await writeChunk(res, '\uFEFF' + csvRow(headers));

  await forEachFilteredRecord(job.filePath, res, filterOpts, async rec => {
    const base = [
      rec.key, rec.testCaseId, rec.summary, rec.status, rec.priority, rec.programProject,
      rec.domain, rec.application, rec.testPhase, rec.country, rec.platform,
      rec.scenarioId, rec.scenarioDescription, rec.subScenarioId, rec.fsReference,
      rec.automationStatus, rec.cycleName, rec.executionStatus
    ];
    const steps = Array.isArray(rec.steps) && rec.steps.length ? rec.steps : [null];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const ok = await writeChunk(
        res,
        csvRow([...base, s ? (s.orderId || i + 1) : '', s?.step || '', s?.data || '', s?.result || '', s?.stepStatus || ''])
      );
      if (!ok) return false;
    }
    return true;
  });
}

async function streamJsonlExport(res, job, filterOpts = {}) {
  const hasFilter = Boolean(filterOpts.appFilter || Number(filterOpts.chunkSize) > 0);
  if (!hasFilter) {
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(job.filePath);
      stream.on('error', reject);
      stream.on('end', resolve);
      res.on('close', () => { stream.destroy(); resolve(); });
      stream.pipe(res, { end: false });
    });
    return;
  }
  await forEachFilteredRecord(job.filePath, res, filterOpts, async rec => {
    return await writeChunk(res, JSON.stringify(rec) + '\n');
  });
}

const FORMAT_CONFIG = {
  md: { ext: 'md', mime: 'text/markdown; charset=utf-8', streamer: streamMarkdownExport },
  doc: { ext: 'doc', mime: 'application/msword; charset=utf-8', streamer: streamWordExport },
  csv: { ext: 'csv', mime: 'text/csv; charset=utf-8', streamer: streamExcelSummaryCsv },
  'csv-steps': { ext: 'csv', mime: 'text/csv; charset=utf-8', streamer: streamExcelStepsCsv },
  jsonl: { ext: 'jsonl', mime: 'application/x-ndjson; charset=utf-8', streamer: streamJsonlExport }
};

module.exports = { FORMAT_CONFIG };
