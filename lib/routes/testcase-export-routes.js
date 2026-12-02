const fs = require('fs');
const { URL } = require('url');
const { send, readJson } = require('../server/http-helpers');
const {
  startExportJob,
  getJob,
  getJobStatus,
  listJobs,
  controlJob
} = require('../testcase-exporter/job-manager');
const { FORMAT_CONFIG } = require('../testcase-exporter/formatters');

function buildDownloadName(job, formatKey, ext, filterOpts = {}) {
  const stamp = new Date().toISOString().slice(0, 10);
  const appSlug = filterOpts.appFilter
    ? '_' + String(filterOpts.appFilter).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28)
    : '';
  const partSlug = Number(filterOpts.chunkSize) > 0 ? `_part${Number(filterOpts.part) || 1}` : '';
  const suffix = formatKey === 'csv-steps' ? '_steps' : '';
  return `jira-context${appSlug}${partSlug}_${job.fetchedIssues}tc${suffix}_${stamp}.${ext}`;
}

async function handleTestcaseExportRoutes(req, res) {
  const parsedUrl = new URL(req.url, 'http://localhost');
  const pathname = parsedUrl.pathname;

  if (req.method === 'GET' && pathname === '/api/testcase-export/jobs') {
    send(res, 200, { jobs: listJobs() });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/testcase-export/start') {
    const body = await readJson(req);
    try {
      const status = startExportJob({
        jql: body.jql,
        stepMode: body.stepMode,
        stepScope: body.stepScope,
        repPerScenario: body.repPerScenario,
        maxStepCalls: body.maxStepCalls,
        includeCycles: body.includeCycles,
        maxIssues: body.maxIssues,
        pageSize: body.pageSize,
        paginationMode: body.paginationMode,
        stepConcurrency: body.stepConcurrency,
        stepDelayMs: body.stepDelayMs,
        onlyTestCases: body.onlyTestCases
      });
      send(res, 200, status);
    } catch (err) {
      send(res, 400, { error: err.message || 'Failed to start extraction job.' });
    }
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/testcase-export/status') {
    const jobId = parsedUrl.searchParams.get('jobId') || '';
    const includePreview = parsedUrl.searchParams.get('preview') !== '0';
    const status = getJobStatus(jobId, { includePreview });
    if (!status) {
      send(res, 404, { error: 'Export job not found.' });
      return true;
    }
    send(res, 200, status);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/testcase-export/control') {
    const body = await readJson(req);
    try {
      const result = controlJob(body.jobId, body.action);
      send(res, 200, result);
    } catch (err) {
      send(res, 404, { error: err.message || 'Export job not found.' });
    }
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/testcase-export/download') {
    const jobId = parsedUrl.searchParams.get('jobId') || '';
    const formatKey = String(parsedUrl.searchParams.get('format') || 'md').toLowerCase();
    const filterOpts = {
      appFilter: (parsedUrl.searchParams.get('app') || '').trim(),
      chunkSize: Number(parsedUrl.searchParams.get('chunkSize') || 0) || 0,
      part: Number(parsedUrl.searchParams.get('part') || 1) || 1
    };

    const cfg = FORMAT_CONFIG[formatKey];
    if (!cfg) {
      send(res, 400, { error: `Unsupported export format: ${formatKey}` });
      return true;
    }

    const job = getJob(jobId);
    if (!job || !job.filePath || !fs.existsSync(job.filePath)) {
      send(res, 404, { error: 'Export file not found. Run an extraction first.' });
      return true;
    }
    if (job.fetchedIssues <= 0) {
      send(res, 400, { error: 'No test cases have been extracted yet.' });
      return true;
    }

    const fileName = buildDownloadName(job, formatKey, cfg.ext, filterOpts);
    if (typeof req.setTimeout === 'function') req.setTimeout(0);
    if (typeof res.setTimeout === 'function') res.setTimeout(0);

    res._logContentType = cfg.mime;
    res._logResponseBody = {
      streamedExport: true,
      jobId: job.jobId,
      format: formatKey,
      fileName,
      fetchedIssues: job.fetchedIssues,
      ...filterOpts
    };

    res.writeHead(200, {
      'Content-Type': cfg.mime,
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });

    try {
      await cfg.streamer(res, job, filterOpts);
    } finally {
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
    return true;
  }

  return false;
}

module.exports = { handleTestcaseExportRoutes };
