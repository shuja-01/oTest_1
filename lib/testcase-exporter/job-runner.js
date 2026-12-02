const fs = require('fs');
const readline = require('readline');
const { once } = require('events');
const { sleep } = require('../server/http-helpers');
const { getSession, jiraFetch } = require('../server/state');
const { ensureDynamicJiraFieldsLoaded, isTestCaseIssueType } = require('../jira-field-mapping');
const { stripTrailingOrderBy, buildSearchFieldsList, runJiraSearchPage, mapRawIssueToRecord } = require('./jira-fetcher');
const { createCycleCache, getFeatureGroupKey, preloadCyclesForScopes, enrichMicroBatch } = require('./zephyr-steps');
const { createRatePacer } = require('./rate-pacer');

const MAX_PREVIEW_ITEMS = 40;

function safeUnlink(fp) {
  try { if (fp && fs.existsSync(fp)) fs.unlinkSync(fp); } catch { /* ignore */ }
}

function pushJobLog(job, message) {
  job.logs.push(`[${new Date().toLocaleTimeString()}] ${message}`);
  if (job.logs.length > 40) job.logs.shift();
}

function bumpCount(mapObj, key) {
  const k = String(key || '').trim();
  if (k) mapObj[k] = (mapObj[k] || 0) + 1;
}

async function writeLine(stream, line) {
  if (!stream.write(line)) await once(stream, 'drain');
}

async function runPhase1Metadata(job, scopePairs, waitIfPaused) {
  job.phase = 'metadata';
  const baseStream = fs.createWriteStream(job.baseFilePath, { encoding: 'utf8' });
  const seenKeys = new Set();
  const uniqueGroups = new Set();

  try {
    pushJobLog(job, 'Phase 1/2: Fetching all Jira test case metadata (fast 500/page)...');
    await ensureDynamicJiraFieldsLoaded(jiraFetch, getSession());
    const searchFields = buildSearchFieldsList();

    const rawJql = job.options.jql;
    const baseJql = stripTrailingOrderBy(rawJql);
    let useKeyset = job.options.paginationMode !== 'offset';
    let lastNumericId = null;
    let startAt = 0;
    const pageSize = Math.max(50, Math.min(Number(job.options.pageSize) || 500, 500));
    const maxIssues = job.options.maxIssues === 'all' ? Infinity : Math.max(1, Number(job.options.maxIssues) || 1000);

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
      let maxPageId = lastNumericId;

      for (const issue of rawPage) {
        const numericId = Number(issue?.id);
        if (Number.isFinite(numericId) && (maxPageId === null || numericId > maxPageId)) maxPageId = numericId;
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

        if (rec.projectId) {
          scopePairs.set(`${rec.projectId}:-1`, { projectId: rec.projectId, versionId: '-1' });
          for (const vid of (rec.fixVersionIds || [])) {
            scopePairs.set(`${rec.projectId}:${vid}`, { projectId: rec.projectId, versionId: vid });
          }
        }
        uniqueGroups.add(getFeatureGroupKey(rec));

        await writeLine(baseStream, JSON.stringify(rec) + '\n');
        job.fetchedIssues += 1;
        bumpCount(job.issueTypeCounts, rec.issueType);
        bumpCount(job.statusCounts, rec.status);
        if (rec.application) bumpCount(job.applicationCounts, rec.application);
        if (job.preview.length < MAX_PREVIEW_ITEMS) job.preview.push(rec);
      }

      job.uniqueFeatureGroups = uniqueGroups.size;
      if (useKeyset) {
        if (maxPageId === lastNumericId) break;
        lastNumericId = maxPageId;
      } else {
        startAt += rawPage.length;
        if (startAt >= job.totalMatching) break;
      }
      if (rawPage.length < remaining) break;
      await sleep(120);
    }
  } finally {
    await new Promise((resolve, reject) => {
      baseStream.end(() => resolve());
      baseStream.on('error', reject);
    });
  }

  pushJobLog(
    job,
    `Phase 1 done: ${job.fetchedIssues.toLocaleString()} test case(s) saved across ${job.uniqueFeatureGroups.toLocaleString()} unique feature/scenario group(s). Ready to download now!`
  );
}

async function runPhase2Steps(job, scopePairs, pacer, waitIfPaused) {
  job.phase = 'steps';
  job.stepPhaseStartedAtMs = Date.now();
  const cycleCache = createCycleCache();
  const shouldStop = () => job.cancelled;

  const hooks = {
    shouldStop,
    waitIfPaused,
    onRateLimit: ({ waitMs, spacingMs, rateLimitHits }) => {
      if (rateLimitHits <= 3 || rateLimitHits % 10 === 0) {
        pushJobLog(job, `Jira 429 handled cleanly (#${rateLimitHits}) — paused ${waitMs}ms, pacer set to ${spacingMs}ms/req.`);
      }
    },
    onCycleScanned: cycle => {
      job.cyclesScanned += 1;
      if (job.cyclesScanned <= 5 || job.cyclesScanned % 25 === 0) {
        pushJobLog(job, `Cycle Fetch scanned ${job.cyclesScanned} cycle(s) (latest: ${cycle.name})`);
      }
    },
    onStepProcessed: rec => {
      job.stepsProcessedIssues += 1;
      if (rec.steps && rec.steps.length > 0) {
        job.stepsFetchedIssues += 1;
        job.totalStepsExtracted += rec.steps.length;
      } else if (rec.stepSource === 'representative-grouped' || rec.stepSource === 'budget-capped') {
        job.stepsGroupedIssues += 1;
      } else {
        job.stepsMissingIssues += 1;
      }
      if (rec.cycleName) bumpCount(job.cycleCounts, rec.cycleName);
    }
  };

  const pacedFetch = (endpoint, opts = {}) => pacer.runPaced(jiraFetch, endpoint, opts, hooks);
  const needCycles = job.options.stepMode === 'cycle' || Boolean(job.options.includeCycles);
  if (needCycles && scopePairs.size > 0) {
    pushJobLog(job, `Loading Zephyr cycles across ${scopePairs.size} project/version scope(s)...`);
    await preloadCyclesForScopes(pacedFetch, Array.from(scopePairs.values()), cycleCache, hooks);
  }

  const budgetLabel = Number(job.options.maxStepCalls) > 0 ? `max ${job.options.maxStepCalls} ZAPI calls` : 'unlimited';
  pushJobLog(job, `Phase 2/2: Enriching Zephyr test steps (${job.options.stepScope}, ${budgetLabel})...`);

  const outStream = fs.createWriteStream(job.enrichedFilePath, { encoding: 'utf8' });
  const input = fs.createReadStream(job.baseFilePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const MICRO_BATCH = 20;
  let batch = [];
  const updatedPreview = [];

  async function flushBatch() {
    if (!batch.length) return;
    if (!job.cancelled) await enrichMicroBatch(pacedFetch, batch, job.options, cycleCache, hooks);
    for (const rec of batch) {
      await writeLine(outStream, JSON.stringify(rec) + '\n');
      if (updatedPreview.length < MAX_PREVIEW_ITEMS) updatedPreview.push(rec);
    }
    job.preview = updatedPreview.slice();
    batch = [];
  }

  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let rec;
      try { rec = JSON.parse(trimmed); } catch { continue; }
      if (job.cancelled) {
        await writeLine(outStream, JSON.stringify(rec) + '\n');
        if (updatedPreview.length < MAX_PREVIEW_ITEMS) updatedPreview.push(rec);
        continue;
      }
      batch.push(rec);
      if (batch.length >= MICRO_BATCH) await flushBatch();
    }
    await flushBatch();
  } finally {
    rl.close();
    input.destroy();
    await new Promise((resolve, reject) => {
      outStream.end(() => resolve());
      outStream.on('error', reject);
    });
  }

  job.preview = updatedPreview;
  job.filePath = job.enrichedFilePath;
  safeUnlink(job.baseFilePath);
}

async function executeExportJob(job) {
  const scopePairs = new Map();
  const pacer = createRatePacer({ initialSpacingMs: 320, minSpacingMs: 120, maxSpacingMs: 2500 });
  job._pacer = pacer;

  const waitIfPaused = async () => {
    while (job.paused && !job.cancelled) await sleep(250);
  };

  try {
    await runPhase1Metadata(job, scopePairs, waitIfPaused);
    job.filePath = job.baseFilePath;

    if (!job.cancelled && job.fetchedIssues > 0 && job.options.stepMode !== 'none') {
      await runPhase2Steps(job, scopePairs, pacer, waitIfPaused);
    }

    job.phase = 'done';
    job.completedAt = new Date().toISOString();
    job.status = job.cancelled ? 'stopped' : 'completed';
    const ps = pacer.getStats();
    pushJobLog(
      job,
      job.cancelled
        ? `Stopped cleanly — ALL ${job.fetchedIssues.toLocaleString()} TC(s) & ${job.totalStepsExtracted.toLocaleString()} step(s) saved and ready to download.`
        : `Completed! ${job.fetchedIssues.toLocaleString()} TC(s), ${job.totalStepsExtracted.toLocaleString()} step(s) across ${job.uniqueFeatureGroups.toLocaleString()} feature groups (${ps.rateLimitHits} 429s).`
    );
  } catch (err) {
    job.phase = 'done';
    job.status = 'failed';
    job.error = err.message || 'Extraction failed';
    job.completedAt = new Date().toISOString();
    pushJobLog(job, `Error: ${job.error}`);
  }
}

module.exports = { executeExportJob, pushJobLog, safeUnlink };
