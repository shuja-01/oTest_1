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

function escapeMdCell(val) {
  return String(val ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '<br>')
    .trim();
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
  if (!res.write(text)) {
    await once(res, 'drain');
  }
  return true;
}

async function forEachJsonlRecord(filePath, res, onRecord) {
  const input = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let index = 0;
  try {
    for await (const line of rl) {
      if (res.destroyed || res.writableEnded) break;
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec;
      try {
        rec = JSON.parse(trimmed);
      } catch {
        continue;
      }
      index += 1;
      const keepGoing = await onRecord(rec, index);
      if (keepGoing === false) break;
    }
  } finally {
    rl.close();
    input.destroy();
  }
}

function buildMetaPairs(rec) {
  const pairs = [
    ['Jira Key', rec.key],
    ['Test Case ID', rec.testCaseId],
    ['Issue Type', rec.issueType],
    ['Status', rec.status],
    ['Priority', rec.priority],
    ['Program / Project', rec.programProject],
    ['Jira Project', rec.projectName || rec.projectKey],
    ['Domain', rec.domain],
    ['Application', rec.application],
    ['Test Phase', rec.testPhase],
    ['Country', rec.country],
    ['Platform', rec.platform],
    ['OS Type', rec.osType],
    ['Browser', rec.browser],
    ['Scenario ID', rec.scenarioId],
    ['Scenario Description', rec.scenarioDescription],
    ['Sub-Scenario ID', rec.subScenarioId],
    ['Sub-Scenario Description', rec.subScenarioDescription],
    ['FS Set Name', rec.fsSetName],
    ['FS Reference', rec.fsReference],
    ['Positive / Negative', rec.positiveNegative],
    ['Execution Type', rec.testExecutionType],
    ['Test Type', rec.testType],
    ['Test Complexity', rec.testComplexity],
    ['Automation Status', rec.automationStatus],
    ['Automation Tool', rec.automationTool],
    ['Automation Reference', rec.automationReference],
    ['Cycle Name', rec.cycleName],
    ['Execution Status', rec.executionStatus],
    ['Assignee', rec.assignee],
    ['Reporter', rec.reporter],
    ['Fix Versions', (rec.fixVersions || []).join(', ')],
    ['Components', (rec.components || []).join(', ')],
    ['Labels', (rec.labels || []).join(', ')],
    ['Linked Issues', (rec.linkedIssues || []).join('; ')]
  ];
  return pairs.filter(([, v]) => String(v || '').trim() !== '');
}

function formatSummaryCounts(mapObj) {
  return Object.entries(mapObj || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([k, v]) => `${k}: ${v.toLocaleString()}`)
    .join(', ');
}

async function streamMarkdownExport(res, job) {
  const header = [
    '# Jira Test Cases Context Export',
    '',
    `- **JQL:** \`${job.options.jql}\``,
    `- **Extracted Test Cases:** ${job.fetchedIssues.toLocaleString()} (of ${job.totalMatching.toLocaleString()} matched)`,
    `- **Total Test Steps:** ${job.totalStepsExtracted.toLocaleString()}`,
    `- **Step Fetch Mode:** ${job.options.stepMode}`,
    `- **Exported At:** ${new Date().toISOString()}`,
    formatSummaryCounts(job.issueTypeCounts) ? `- **Issue Types:** ${formatSummaryCounts(job.issueTypeCounts)}` : '',
    formatSummaryCounts(job.applicationCounts) ? `- **Applications:** ${formatSummaryCounts(job.applicationCounts)}` : '',
    '',
    '---',
    ''
  ].filter(Boolean).join('\n');

  await writeChunk(res, header);

  await forEachJsonlRecord(job.filePath, res, async (rec, idx) => {
    const lines = [
      `## ${idx}. ${rec.key}${rec.testCaseId ? ` (${rec.testCaseId})` : ''} — ${rec.summary || '(No summary)'}`,
      ''
    ];
    for (const [label, val] of buildMetaPairs(rec)) {
      lines.push(`- **${label}:** ${val}`);
    }
    if (rec.description) {
      lines.push('', '### Description', rec.description);
    }
    if (Array.isArray(rec.steps) && rec.steps.length > 0) {
      lines.push('', `### Test Steps (${rec.steps.length})`, '| # | Test Step | Test Data | Expected Result |', '|---:|---|---|---|');
      rec.steps.forEach((s, i) => {
        lines.push(`| ${s.orderId || i + 1} | ${escapeMdCell(s.step)} | ${escapeMdCell(s.data)} | ${escapeMdCell(s.result)} |`);
      });
    } else {
      lines.push('', '_No test steps recorded._');
    }
    lines.push('', '---', '');
    return await writeChunk(res, lines.join('\n'));
  });
}

async function streamWordExport(res, job) {
  const head = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="en">
<head><meta charset="UTF-8"><title>Jira Test Cases Context Export</title>
<style>
body{font-family:Calibri,Arial,sans-serif;font-size:10.5pt;color:#0f172a;line-height:1.45}
h1{font-size:18pt;color:#1e1b4b;border-bottom:2px solid #4f46e5;padding-bottom:6px}
h2{font-size:13pt;color:#312e81;margin-top:18px;margin-bottom:6px;page-break-after:avoid}
.summary{background:#f8fafc;border:1px solid #cbd5e1;padding:10px 12px;margin-bottom:14px}
table{width:100%;border-collapse:collapse;margin:8px 0 12px;font-size:9.5pt}
th,td{border:1px solid #cbd5e1;padding:5px 7px;text-align:left;vertical-align:top}
th{background:#eef2ff;color:#1e1b4b;font-weight:bold}
.meta-tbl td.k{width:22%;background:#f8fafc;font-weight:bold;color:#334155}
.desc{background:#fafafa;border-left:3px solid #6366f1;padding:6px 10px;margin:6px 0}
.muted{color:#64748b;font-style:italic}
hr{border:0;border-top:1px solid #e2e8f0;margin:14px 0}
</style></head><body>
<h1>Jira Test Cases Context Export</h1>
<div class="summary">
  <div><strong>JQL:</strong> ${escapeHtml(job.options.jql)}</div>
  <div><strong>Extracted Test Cases:</strong> ${job.fetchedIssues.toLocaleString()} (of ${job.totalMatching.toLocaleString()} matched) &bull; <strong>Total Test Steps:</strong> ${job.totalStepsExtracted.toLocaleString()}</div>
  <div><strong>Exported At:</strong> ${escapeHtml(new Date().toLocaleString())}</div>
</div>`;

  await writeChunk(res, head);

  await forEachJsonlRecord(job.filePath, res, async (rec, idx) => {
    const pairs = buildMetaPairs(rec);
    const metaRows = pairs
      .map(([k, v]) => `<tr><td class="k">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
      .join('');
    const descHtml = rec.description
      ? `<div class="desc"><strong>Description:</strong> ${escapeHtml(rec.description)}</div>`
      : '';
    let stepsHtml = `<p class="muted">No test steps recorded.</p>`;
    if (Array.isArray(rec.steps) && rec.steps.length > 0) {
      const sRows = rec.steps
        .map((s, i) => `<tr><td>${s.orderId || i + 1}</td><td>${escapeHtml(s.step).replace(/\n/g, '<br>')}</td><td>${escapeHtml(s.data).replace(/\n/g, '<br>')}</td><td>${escapeHtml(s.result).replace(/\n/g, '<br>')}</td></tr>`)
        .join('');
      stepsHtml = `<table><thead><tr><th style="width:6%">#</th><th style="width:34%">Test Step</th><th style="width:26%">Test Data</th><th style="width:34%">Expected Result</th></tr></thead><tbody>${sRows}</tbody></table>`;
    }
    const block = `<h2>${idx}. ${escapeHtml(rec.key)}${rec.testCaseId ? ` (${escapeHtml(rec.testCaseId)})` : ''} — ${escapeHtml(rec.summary || '(No summary)')}</h2>
<table class="meta-tbl"><tbody>${metaRows}</tbody></table>${descHtml}${stepsHtml}<hr>`;
    return await writeChunk(res, block);
  });

  await writeChunk(res, '</body></html>');
}

async function streamExcelSummaryCsv(res, job) {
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

  await forEachJsonlRecord(job.filePath, res, async rec => {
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

async function streamExcelStepsCsv(res, job) {
  const headers = [
    'Jira Key', 'Test Case ID', 'Summary', 'Status', 'Priority', 'Program / Project',
    'Domain', 'Application', 'Test Phase', 'Country', 'Platform',
    'Scenario ID', 'Scenario Description', 'Sub-Scenario ID', 'FS Reference',
    'Automation Status', 'Cycle Name', 'Execution Status',
    'Step #', 'Test Step', 'Test Data', 'Expected Result', 'Step Status'
  ];
  await writeChunk(res, '\uFEFF' + csvRow(headers));

  await forEachJsonlRecord(job.filePath, res, async rec => {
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

async function streamJsonlExport(res, job) {
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(job.filePath);
    stream.on('error', reject);
    stream.on('end', resolve);
    res.on('close', () => {
      stream.destroy();
      resolve();
    });
    stream.pipe(res, { end: false });
  });
}

const FORMAT_CONFIG = {
  md: { ext: 'md', mime: 'text/markdown; charset=utf-8', streamer: streamMarkdownExport },
  doc: { ext: 'doc', mime: 'application/msword; charset=utf-8', streamer: streamWordExport },
  csv: { ext: 'csv', mime: 'text/csv; charset=utf-8', streamer: streamExcelSummaryCsv },
  'csv-steps': { ext: 'csv', mime: 'text/csv; charset=utf-8', streamer: streamExcelStepsCsv },
  jsonl: { ext: 'jsonl', mime: 'application/x-ndjson; charset=utf-8', streamer: streamJsonlExport }
};

module.exports = {
  FORMAT_CONFIG
};
