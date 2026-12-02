const { sleep } = require('../server/http-helpers');

function cleanStepText(val) {
  if (val == null) return '';
  return String(val).replace(/\r\n/g, '\n').trim();
}

function normalizeStepList(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((s, idx) => ({
      orderId: Number(s?.orderId ?? s?.index ?? idx + 1) || (idx + 1),
      step: cleanStepText(s?.step ?? s?.description ?? s?.action ?? ''),
      data: cleanStepText(s?.data ?? s?.testData ?? ''),
      result: cleanStepText(s?.result ?? s?.expectedResult ?? s?.expected ?? ''),
      stepStatus: cleanStepText(s?.statusName ?? s?.status ?? ''),
      comment: cleanStepText(s?.comment ?? '')
    }))
    .filter(s => s.step || s.data || s.result)
    .sort((a, b) => a.orderId - b.orderId);
}

async function fetchDirectZapiTestSteps(jiraFetch, issueId) {
  if (!issueId) return { ok: false, steps: [] };
  const data = await jiraFetch(`/rest/zapi/latest/teststep/${encodeURIComponent(String(issueId))}`);
  const list = Array.isArray(data)
    ? data
    : (data?.stepBeanCollection || data?.steps || data?.testSteps || []);
  return { ok: true, steps: normalizeStepList(list) };
}

async function fetchExecutionStepResults(jiraFetch, executionId) {
  if (!executionId) return [];
  const data = await jiraFetch(`/rest/zapi/latest/stepResult?executionId=${encodeURIComponent(String(executionId))}`);
  const list = Array.isArray(data)
    ? data
    : (data?.stepResults || data?.stepBeanCollection || []);
  return normalizeStepList(list);
}

function extractCyclesFromResponse(data) {
  if (!data || typeof data !== 'object') return [];
  const cycles = [];
  for (const [key, val] of Object.entries(data)) {
    if (key === 'recordsCount') continue;
    if (val && typeof val === 'object' && !Array.isArray(val) && (val.name || val.projectKey || val.versionId !== undefined)) {
      cycles.push({
        id: String(val.id ?? key),
        name: String(val.name || `Cycle ${key}`),
        versionName: String(val.versionName || ''),
        projectKey: String(val.projectKey || '')
      });
    }
  }
  return cycles;
}

async function fetchCycleExecutions(jiraFetch, { projectId, versionId, cycleId, shouldStop }) {
  const executions = [];
  const PAGE = 100;
  let offset = 0;
  let total = Infinity;

  while (offset < total) {
    if (shouldStop && shouldStop()) break;
    const qs = new URLSearchParams({
      cycleId: String(cycleId),
      projectId: String(projectId),
      versionId: String(versionId),
      offset: String(offset),
      limit: String(PAGE)
    });
    const data = await jiraFetch(`/rest/zapi/latest/execution?${qs.toString()}`);
    const page = Array.isArray(data?.executions) ? data.executions : [];
    total = Number(data?.recordsCount ?? page.length);
    if (!page.length) break;
    executions.push(...page);
    offset += page.length;
    if (page.length < PAGE) break;
    await sleep(60);
  }
  return executions;
}

async function ensureCycleCacheForScope(jiraFetch, cycleCache, projectId, versionId, hooks = {}) {
  const scopeKey = `${projectId}:${versionId}`;
  if (cycleCache.loadedScopes.has(scopeKey)) return;
  cycleCache.loadedScopes.add(scopeKey);

  try {
    const qs = new URLSearchParams({
      projectId: String(projectId),
      versionId: String(versionId)
    });
    const cycleRes = await jiraFetch(`/rest/zapi/latest/cycle?${qs.toString()}`);
    const cycles = extractCyclesFromResponse(cycleRes);

    for (const cycle of cycles) {
      if (hooks.shouldStop && hooks.shouldStop()) break;
      if (hooks.onCycleScanned) hooks.onCycleScanned(cycle);
      try {
        const execs = await fetchCycleExecutions(jiraFetch, {
          projectId,
          versionId,
          cycleId: cycle.id,
          shouldStop: hooks.shouldStop
        });
        for (const ex of execs) {
          const iid = String(ex?.issueId || '').trim();
          const exId = String(ex?.id || '').trim();
          if (!iid || !exId) continue;
          const prev = cycleCache.byIssueId.get(iid);
          // Prefer most recent execution id if multiple cycles reference the same test case
          if (!prev || Number(exId) > Number(prev.executionId)) {
            cycleCache.byIssueId.set(iid, {
              executionId: exId,
              cycleId: cycle.id,
              cycleName: ex.cycleName || cycle.name,
              versionName: ex.versionName || cycle.versionName || '',
              executionStatus: String(ex.executionStatus || '')
            });
          }
        }
      } catch {
        // Non-fatal: continue scanning remaining cycles
      }
    }
  } catch {
    // Non-fatal: ZAPI cycle endpoint may be restricted or version may have no cycles
  }
}

function createCycleCache() {
  return {
    loadedScopes: new Set(),
    byIssueId: new Map(),
    directEndpointDisabled: false
  };
}

async function fetchStepsForRecord(jiraFetch, rec, options, cycleCache) {
  const mode = options.stepMode || 'auto';
  if (mode === 'none' || !rec.issueId) {
    return { steps: [], stepSource: 'skipped', cycleInfo: null };
  }

  // 1. Cycle Fetch Mode (explicit)
  if (mode === 'cycle') {
    const execInfo = cycleCache.byIssueId.get(String(rec.issueId));
    if (execInfo?.executionId) {
      try {
        const steps = await fetchExecutionStepResults(jiraFetch, execInfo.executionId);
        if (steps.length > 0) {
          return { steps, stepSource: 'cycle-stepResult', cycleInfo: execInfo };
        }
      } catch {
        // Fallback to direct teststep if stepResult fails for this execution
      }
    }
    if (!cycleCache.directEndpointDisabled) {
      try {
        const direct = await fetchDirectZapiTestSteps(jiraFetch, rec.issueId);
        return { steps: direct.steps, stepSource: direct.steps.length ? 'zapi-teststep-fallback' : 'none', cycleInfo: execInfo || null };
      } catch {
        return { steps: [], stepSource: 'unavailable', cycleInfo: execInfo || null };
      }
    }
    return { steps: [], stepSource: 'none', cycleInfo: execInfo || null };
  }

  // 2. Direct ZAPI or Auto Mode (try direct teststep first; auto falls back to cycle stepResult)
  if (!cycleCache.directEndpointDisabled) {
    try {
      const direct = await fetchDirectZapiTestSteps(jiraFetch, rec.issueId);
      if (direct.steps.length > 0 || mode === 'direct') {
        const execInfo = cycleCache.byIssueId.get(String(rec.issueId)) || null;
        return { steps: direct.steps, stepSource: direct.steps.length ? 'zapi-teststep' : 'none', cycleInfo: execInfo };
      }
    } catch (err) {
      const msg = String(err?.message || '');
      if (/\b(404|403|405)\b/.test(msg) || /not found|forbidden/i.test(msg)) {
        cycleCache.directEndpointDisabled = true;
      }
      if (mode === 'direct') {
        return { steps: [], stepSource: 'error', error: msg, cycleInfo: null };
      }
    }
  }

  // Auto fallback to cycle execution stepResult
  const execInfo = cycleCache.byIssueId.get(String(rec.issueId));
  if (execInfo?.executionId) {
    try {
      const steps = await fetchExecutionStepResults(jiraFetch, execInfo.executionId);
      return { steps, stepSource: steps.length ? 'cycle-stepResult' : 'none', cycleInfo: execInfo };
    } catch (err) {
      return { steps: [], stepSource: 'error', error: err.message, cycleInfo: execInfo };
    }
  }
  return { steps: [], stepSource: 'none', cycleInfo: null };
}

async function enrichBatchWithTestSteps(jiraFetch, records, options, cycleCache, hooks = {}) {
  const mode = options.stepMode || 'auto';
  if (mode === 'none' || !records.length) {
    return records;
  }

  // Pre-load cycle executions for any newly encountered (projectId, versionId) scopes
  if (mode === 'cycle' || (mode === 'auto' && cycleCache.directEndpointDisabled)) {
    const scopePairs = new Map();
    for (const r of records) {
      if (!r.projectId) continue;
      scopePairs.set(`${r.projectId}:-1`, { projectId: r.projectId, versionId: '-1' });
      for (const vid of (r.fixVersionIds || [])) {
        scopePairs.set(`${r.projectId}:${vid}`, { projectId: r.projectId, versionId: vid });
      }
    }
    for (const pair of scopePairs.values()) {
      if (hooks.shouldStop && hooks.shouldStop()) break;
      await ensureCycleCacheForScope(jiraFetch, cycleCache, pair.projectId, pair.versionId, hooks);
    }
  }

  const concurrency = Math.max(1, Math.min(Number(options.stepConcurrency) || 4, 10));
  const delayMs = Math.max(0, Math.min(Number(options.stepDelayMs) || 80, 5000));
  let cursor = 0;

  async function worker() {
    while (cursor < records.length) {
      if (hooks.shouldStop && hooks.shouldStop()) break;
      if (hooks.waitIfPaused) await hooks.waitIfPaused();
      if (hooks.shouldStop && hooks.shouldStop()) break;

      const idx = cursor++;
      const rec = records[idx];
      const res = await fetchStepsForRecord(jiraFetch, rec, options, cycleCache);
      rec.steps = res.steps || [];
      rec.stepSource = res.stepSource || 'none';
      if (res.cycleInfo) {
        rec.cycleName = res.cycleInfo.cycleName || '';
        rec.executionStatus = res.cycleInfo.executionStatus || '';
      }
      if (hooks.onRecordEnriched) hooks.onRecordEnriched(rec, res);
      if (delayMs > 0 && cursor < records.length) {
        await sleep(delayMs);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, records.length) }, () => worker());
  await Promise.all(workers);

  // If auto mode discovered that direct ZAPI is disabled mid-batch, retry empty records via cycle fetch
  if (mode === 'auto' && cycleCache.directEndpointDisabled) {
    const missing = records.filter(r => (!r.steps || !r.steps.length) && r.projectId);
    if (missing.length > 0 && !(hooks.shouldStop && hooks.shouldStop())) {
      await enrichBatchWithTestSteps(
        jiraFetch,
        missing,
        { ...options, stepMode: 'cycle' },
        cycleCache,
        hooks
      );
    }
  }

  return records;
}

module.exports = {
  createCycleCache,
  enrichBatchWithTestSteps,
  normalizeStepList
};
