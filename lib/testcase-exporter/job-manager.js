const fs = require('fs');
const path = require('path');
const { getSession } = require('../server/state');
const { executeExportJob, pushJobLog, safeUnlink } = require('./job-runner');

const EXPORT_DIR = path.resolve(__dirname, '..', '..', 'exports-cache');
const MAX_JOBS_RETAINED = 8;

const jobs = new Map();

function ensureExportDir() {
  if (!fs.existsSync(EXPORT_DIR)) fs.mkdirSync(EXPORT_DIR, { recursive: true });
}

function pruneOldJobs() {
  const all = Array.from(jobs.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  for (let i = MAX_JOBS_RETAINED; i < all.length; i++) {
    const old = all[i];
    if (old.status === 'running' || old.status === 'paused') continue;
    jobs.delete(old.jobId);
    safeUnlink(old.filePath);
    safeUnlink(old.baseFilePath);
    safeUnlink(old.enrichedFilePath);
  }
}

function startExportJob(options = {}) {
  const jql = String(options.jql || '').trim();
  if (!jql) throw new Error('JQL query is required.');
  if (!getSession()) throw new Error('Connect to Jira first.');

  ensureExportDir();
  pruneOldJobs();

  const jobId = `tc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const baseFilePath = path.join(EXPORT_DIR, `${jobId}.base.jsonl`);
  const enrichedFilePath = path.join(EXPORT_DIR, `${jobId}.jsonl`);
  const job = {
    jobId, filePath: baseFilePath, baseFilePath, enrichedFilePath,
    phase: 'metadata', status: 'running', paused: false, cancelled: false, error: '',
    createdAtMs: Date.now(), stepPhaseStartedAtMs: 0, createdAt: new Date().toISOString(), completedAt: null,
    options: {
      jql,
      stepMode: options.stepMode || 'auto',
      stepScope: options.stepScope || 'representative',
      repPerScenario: Math.max(1, Math.min(Number(options.repPerScenario) || 1, 10)),
      maxStepCalls: options.maxStepCalls === 'unlimited' ? 0 : (Number(options.maxStepCalls) || 300),
      includeCycles: Boolean(options.includeCycles),
      maxIssues: options.maxIssues || 'all',
      pageSize: Number(options.pageSize) || 500,
      paginationMode: options.paginationMode || 'keyset',
      stepConcurrency: Number(options.stepConcurrency) || 3,
      onlyTestCases: Boolean(options.onlyTestCases)
    },
    totalMatching: 0, fetchedIssues: 0, skippedNonTestCases: 0, pagesFetched: 0,
    uniqueFeatureGroups: 0, stepsProcessedIssues: 0, stepsFetchedIssues: 0,
    stepsMissingIssues: 0, stepsGroupedIssues: 0, totalStepsExtracted: 0, cyclesScanned: 0,
    issueTypeCounts: {}, statusCounts: {}, applicationCounts: {}, cycleCounts: {},
    preview: [], logs: [], _pacer: null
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
  const activeCount = job.phase === 'steps' ? job.stepsProcessedIssues : job.fetchedIssues;
  const activeElapsed = job.phase === 'steps' && job.stepPhaseStartedAtMs
    ? Math.max((Date.now() - job.stepPhaseStartedAtMs) / 1000, 0.1)
    : elapsedSec;
  const issuesPerSec = Number((activeCount / activeElapsed).toFixed(2));
  const remaining = Math.max(effectiveTotal - activeCount, 0);
  const etaSeconds = (job.status === 'running' && issuesPerSec > 0 && remaining > 0) ? Math.round(remaining / issuesPerSec) : 0;

  let fileSizeBytes = 0;
  try {
    const fp = fs.existsSync(job.filePath) ? job.filePath : job.baseFilePath;
    if (fp && fs.existsSync(fp)) fileSizeBytes = fs.statSync(fp).size;
  } catch { /* ignore */ }

  const ps = job._pacer ? job._pacer.getStats() : { spacingMs: 0, rateLimitHits: 0, detectedRateLabel: '' };
  return {
    jobId: job.jobId, phase: job.phase, status: job.status, paused: job.paused, error: job.error,
    createdAt: job.createdAt, completedAt: job.completedAt, options: job.options,
    totalMatching: job.totalMatching, effectiveTotal, fetchedIssues: job.fetchedIssues,
    uniqueFeatureGroups: job.uniqueFeatureGroups, stepsProcessedIssues: job.stepsProcessedIssues,
    skippedNonTestCases: job.skippedNonTestCases, pagesFetched: job.pagesFetched,
    stepsFetchedIssues: job.stepsFetchedIssues, stepsMissingIssues: job.stepsMissingIssues,
    stepsGroupedIssues: job.stepsGroupedIssues, totalStepsExtracted: job.totalStepsExtracted,
    cyclesScanned: job.cyclesScanned, issuesPerSec, etaSeconds, fileSizeBytes,
    pacingMs: ps.spacingMs, rateLimitHits: ps.rateLimitHits, detectedRateLabel: ps.detectedRateLabel,
    issueTypeCounts: job.issueTypeCounts, statusCounts: job.statusCounts,
    applicationCounts: job.applicationCounts, cycleCounts: job.cycleCounts,
    logs: job.logs, preview: includePreview ? job.preview : undefined
  };
}

function getJob(jobId) { return jobs.get(String(jobId || '')) || null; }
function getJobStatus(jobId, opts = {}) { const j = getJob(jobId); return j ? serializeJobStatus(j, opts) : null; }
function listJobs() {
  return Array.from(jobs.values()).sort((a, b) => b.createdAtMs - a.createdAtMs).map(j => serializeJobStatus(j, { includePreview: false }));
}

function controlJob(jobId, action) {
  const job = getJob(jobId);
  if (!job) throw new Error('Export job not found.');
  if (action === 'pause' && job.status === 'running') {
    job.paused = true; job.status = 'paused'; pushJobLog(job, 'Paused by user.');
  } else if (action === 'resume' && job.status === 'paused') {
    job.paused = false; job.status = 'running'; pushJobLog(job, 'Resumed by user.');
  } else if (action === 'cancel' && (job.status === 'running' || job.status === 'paused')) {
    job.cancelled = true; job.paused = false; pushJobLog(job, 'Stopping and preserving all extracted test cases...');
  } else if (action === 'delete') {
    job.cancelled = true; job.paused = false; jobs.delete(job.jobId);
    safeUnlink(job.filePath); safeUnlink(job.baseFilePath); safeUnlink(job.enrichedFilePath);
    return { deleted: true, jobId };
  }
  return serializeJobStatus(job, { includePreview: false });
}

module.exports = { startExportJob, getJob, getJobStatus, listJobs, controlJob };
