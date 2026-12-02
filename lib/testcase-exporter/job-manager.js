const fs = require('fs');
const path = require('path');
const { once } = require('events');
const { sleep } = require('../server/http-helpers');
const { getSession, jiraFetch } = require('../server/state');
const { ensureDynamicJiraFieldsLoaded, isTestCaseIssueType } = require('../jira-field-mapping');
const { stripTrailingOrderBy, buildSearchFieldsList, runJiraSearchPage, mapRawIssueToRecord } = require('./jira-fetcher');
const { createCycleCache, enrichBatchWithTestSteps } = require('./zephyr-steps');

const EXPORT_DIR = path.resolve(__dirname, '..', '..', 'exports-cache');
const MAX_PREVIEW_ITEMS = 40;
const MAX_JOBS_RETAINED = 8;

const jobs = new Map();

function ensureExportDir() {
  if (!fs.existsSync(EXPORT_DIR)) {
    fs.mkdirSync(EXPORT_DIR, { recursive: true });
  }
}

function pruneOldJobs() {
  const all = Array.from(jobs.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  for (let i = MAX_JOBS_RETAINED; i < all.length; i++) {
    const old = all[i];
    if (old.status === 'running' || old.status === 'paused') continue;
    jobs.delete(old.jobId);
    try {
      if (old.filePath && fs.existsSync(old.filePath)) fs.unlinkSync(old.filePath);
    } catch { /* ignore */ }
  }
}

function pushJobLog(job, message) {
  job.logs.push(`[${new Date().toLocaleTimeString()}] ${message}`);
  if (job.logs.length > 35) job.logs.shift();
}

function bumpCount(mapObj, key) {
  const k = String(key || '').trim();
  if (k) mapObj[k] = (mapObj[k] || 0) + 1;
}

async function writeLineWithBackpressure(stream, line) {
  if (!stream.write(line)) {
    await once(stream, 'drain');
  }
}

async function executeExportJob(job) {
  ensureExportDir();
  const stream = fs.createWriteStream(job.filePath, { encoding: 'utf8' });
  const cycleCache = createCycleCache();
  const seenKeys = new Set();

  const waitIfPaused = async () => {
    while (job.paused && !job.cancelled) await sleep(250);
  };
  const shouldStop = () => job.cancelled;

  try {
    pushJobLog(job, 'Loading Jira custom field definitions...');
    await ensureDynamicJiraFieldsLoaded(jiraFetch, getSession());
    const searchFields = buildSearchFieldsList();

    const rawJql = job.options.jql;
    const baseJql = stripTrailingOrderBy(rawJql);
    let useKeyset = job.options.paginationMode !== 'offset';
    let lastNumericId = null;
    let startAt = 0;
    const pageSize = Math.max(25, Math.min(Number(job.options.pageSize) || 250, 500));
    const maxIssues = job.options.maxIssues === 'all'
      ? Infinity
      : Math.max(1, Number(job.options.maxIssues) || 1000);

    pushJobLog(
      job,
      `Starting Jira fetch (${useKeyset ? 'Keyset ID cursor' : 'Offset startAt'}, pageSize=${pageSize}, steps=${job.options.stepMode})...`
    );

    while (!job.cancelled && job.fetchedIssues < maxIssues) {
      await waitIfPaused();
      if (job.cancelled) break;

      const remaining = maxIssues === Infinity ? pageSize : Math.min(pageSize, maxIssues - job.fetchedIssues);
      let pageJql = rawJql;
      let pageStartAt = startAt;

      if (useKeyset) {
        pageStartAt = 0;
        const clause = lastNumericId != null
          ? (baseJql ? `(${baseJql}) AND id > ${lastNumericId}` : `id > ${lastNumericId}`)
          : baseJql;
        pageJql = clause ? `${clause} ORDER BY id ASC` : 'ORDER BY id ASC';
      }

      let data;
      try {
        data = await runJiraSearchPage({ jql: pageJql, startAt: pageStartAt, maxResults: remaining, fields: searchFields });
      } catch (err) {
        if (useKeyset && job.pagesFetched === 0 && err.statusCode !== 429) {
          useKeyset = false;
          pushJobLog(job, `Keyset JQL unsupported (${err.message}); switching to startAt offset pagination.`);
          continue;
        }
        throw err;
      }

      if (job.pagesFetched === 0) {
        job.totalMatching = Number(data.total || 0);
        pushJobLog(job, `Jira matched ${job.totalMatching.toLocaleString()} ticket(s).`);
      }

      const rawPage = Array.isArray(data.issues) ? data.issues : [];
      if (!rawPage.length) break;

      job.pagesFetched += 1;
      const batchRecords = [];
      let maxPageId = lastNumericId;

      for (const issue of rawPage) {
        const numericId = Number(issue?.id);
        if (Number.isFinite(numericId) && (maxPageId === null || numericId > maxPageId)) {
          maxPageId = numericId;
        }
        const key = String(issue?.key || '');
        if (!key) continue;
        if (!useKeyset) {
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
        }

        const rec = mapRawIssueToRecord(issue);
        if (job.options.onlyTestCases && !isTestCaseIssueType(rec.issueType)) {
          job.skippedNonTestCases += 1;
          continue;
        }
        batchRecords.push(rec);
      }

      if (batchRecords.length > 0 && job.options.stepMode !== 'none') {
        await enrichBatchWithTestSteps(jiraFetch, batchRecords, job.options, cycleCache, {
          shouldStop,
          waitIfPaused,
          onCycleScanned: cycle => {
            job.cyclesScanned += 1;
            if (job.cyclesScanned <= 5 || job.cyclesScanned % 25 === 0) {
              pushJobLog(job, `Cycle Fetch scanned ${job.cyclesScanned} cycle(s) (latest: ${cycle.name})`);
            }
          },
          onRecordEnriched: rec => {
            if (rec.steps && rec.steps.length > 0) {
              job.stepsFetchedIssues += 1;
              job.totalStepsExtracted += rec.steps.length;
            } else {
              job.stepsMissingIssues += 1;
            }
          }
        });
      }

      for (const rec of batchRecords) {
        await writeLineWithBackpressure(stream, JSON.stringify(rec) + '\n');
        job.fetchedIssues += 1;
        bumpCount(job.issueTypeCounts, rec.issueType);
        bumpCount(job.statusCounts, rec.status);
        if (rec.application) bumpCount(job.applicationCounts, rec.application);
        if (job.preview.length < MAX_PREVIEW_ITEMS) job.preview.push(rec);
      }

      if (useKeyset) {
        if (maxPageId === lastNumericId) break;
        lastNumericId = maxPageId;
      } else {
        startAt += rawPage.length;
        if (startAt >= job.totalMatching) break;
      }

      if (rawPage.length < remaining) break;
      if (!job.cancelled && job.fetchedIssues < maxIssues) await sleep(180);
    }

    await new Promise((resolve, reject) => {
      stream.end(() => resolve());
      stream.on('error', reject);
    });

    job.completedAt = new Date().toISOString();
    job.status = job.cancelled ? 'stopped' : 'completed';
    pushJobLog(
      job,
      job.cancelled
        ? `Stopped by user. Saved ${job.fetchedIssues.toLocaleString()} test case(s) to disk — ready to download.`
        : `Completed! Extracted ${job.fetchedIssues.toLocaleString()} test case(s) with ${job.totalStepsExtracted.toLocaleString()} total step(s).`
    );
  } catch (err) {
    try { stream.end(); } catch { /* ignore */ }
    job.status = 'failed';
    job.error = err.message || 'Extraction failed';
    job.completedAt = new Date().toISOString();
    pushJobLog(job, `Error: ${job.error}`);
  }
}

function startExportJob(options = {}) {
  const jql = String(options.jql || '').trim();
  if (!jql) throw new Error('JQL query is required.');
  if (!getSession()) throw new Error('Connect to Jira first.');

  ensureExportDir();
  pruneOldJobs();

  const jobId = `tc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const filePath = path.join(EXPORT_DIR, `${jobId}.jsonl`);
  const job = {
    jobId, filePath, status: 'running', paused: false, cancelled: false, error: '',
    createdAtMs: Date.now(), createdAt: new Date().toISOString(), completedAt: null,
    options: {
      jql,
      stepMode: options.stepMode || 'auto',
      maxIssues: options.maxIssues || 'all',
      pageSize: Number(options.pageSize) || 250,
      paginationMode: options.paginationMode || 'keyset',
      stepConcurrency: Number(options.stepConcurrency) || 4,
      stepDelayMs: Number(options.stepDelayMs) || 80,
      onlyTestCases: Boolean(options.onlyTestCases)
    },
    totalMatching: 0, fetchedIssues: 0, skippedNonTestCases: 0, pagesFetched: 0,
    stepsFetchedIssues: 0, stepsMissingIssues: 0, totalStepsExtracted: 0, cyclesScanned: 0,
    issueTypeCounts: {}, statusCounts: {}, applicationCounts: {}, preview: [], logs: []
  };

  jobs.set(jobId, job);
  setImmediate(() => { executeExportJob(job); });
  return serializeJobStatus(job, { includePreview: true });
}

function serializeJobStatus(job, { includePreview = false } = {}) {
  const elapsedSec = Math.max((Date.now() - job.createdAtMs) / 1000, 0.1);
  const targetTotal = job.options.maxIssues === 'all'
    ? job.totalMatching
    : Math.min(job.totalMatching || Number(job.options.maxIssues) || 0, Number(job.options.maxIssues) || 0);
  const effectiveTotal = Math.max(targetTotal, job.fetchedIssues);
  const issuesPerSec = Number((job.fetchedIssues / elapsedSec).toFixed(2));
  const remaining = Math.max(effectiveTotal - job.fetchedIssues, 0);
  const etaSeconds = (job.status === 'running' && issuesPerSec > 0 && remaining > 0)
    ? Math.round(remaining / issuesPerSec)
    : 0;

  let fileSizeBytes = 0;
  try {
    if (fs.existsSync(job.filePath)) fileSizeBytes = fs.statSync(job.filePath).size;
  } catch { /* ignore */ }

  return {
    jobId: job.jobId,
    status: job.status,
    paused: job.paused,
    error: job.error,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
    options: job.options,
    totalMatching: job.totalMatching,
    effectiveTotal,
    fetchedIssues: job.fetchedIssues,
    skippedNonTestCases: job.skippedNonTestCases,
    pagesFetched: job.pagesFetched,
    stepsFetchedIssues: job.stepsFetchedIssues,
    stepsMissingIssues: job.stepsMissingIssues,
    totalStepsExtracted: job.totalStepsExtracted,
    cyclesScanned: job.cyclesScanned,
    issuesPerSec,
    etaSeconds,
    fileSizeBytes,
    issueTypeCounts: job.issueTypeCounts,
    statusCounts: job.statusCounts,
    applicationCounts: job.applicationCounts,
    logs: job.logs,
    preview: includePreview ? job.preview : undefined
  };
}

function getJob(jobId) {
  return jobs.get(String(jobId || '')) || null;
}

function getJobStatus(jobId, opts = {}) {
  const job = getJob(jobId);
  return job ? serializeJobStatus(job, opts) : null;
}

function listJobs() {
  return Array.from(jobs.values())
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .map(j => serializeJobStatus(j, { includePreview: false }));
}

function controlJob(jobId, action) {
  const job = getJob(jobId);
  if (!job) throw new Error('Export job not found.');

  if (action === 'pause' && job.status === 'running') {
    job.paused = true;
    job.status = 'paused';
    pushJobLog(job, 'Paused by user.');
  } else if (action === 'resume' && job.status === 'paused') {
    job.paused = false;
    job.status = 'running';
    pushJobLog(job, 'Resumed by user.');
  } else if (action === 'cancel' && (job.status === 'running' || job.status === 'paused')) {
    job.cancelled = true;
    job.paused = false;
    pushJobLog(job, 'Stopping extraction and saving fetched test cases...');
  } else if (action === 'delete') {
    job.cancelled = true;
    job.paused = false;
    jobs.delete(job.jobId);
    try {
      if (job.filePath && fs.existsSync(job.filePath)) fs.unlinkSync(job.filePath);
    } catch { /* ignore */ }
    return { deleted: true, jobId };
  }
  return serializeJobStatus(job, { includePreview: false });
}

module.exports = { startExportJob, getJob, getJobStatus, listJobs, controlJob };
