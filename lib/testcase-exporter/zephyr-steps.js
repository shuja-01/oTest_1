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

// Group sibling test cases by Application + Normalized Summary (ignores per-TC unique scenarioId/numbers)
function getFeatureGroupKey(rec) {
  const app = String(rec.application || rec.projectKey || 'general').trim().toLowerCase();
  const rawSummary = String(rec.summary || rec.testCaseId || rec.key || '').trim();
  const norm = rawSummary
    .toLowerCase()
    .replace(/^(tc|test\s*case)[_\-\s]+/i, '')
    .replace(/\b\d+(\.\d+)*\b/g, ' ')
    .replace(/[_\-\s#:]+$/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 64);
  return `${app}::${norm || rec.key}`;
}

function createCycleCache() {
  return {
    loadedScopes: new Set(),
    byIssueId: new Map(),
    directEndpointDisabled: false,
    groupStepCounts: new Map(),
    groupRepKey: new Map(),
    stepCallsMade: 0
  };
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

async function fetchDirectZapiTestSteps(pacedFetch, issueId, hooks) {
  if (!issueId) return { ok: false, steps: [] };
  const data = await pacedFetch(`/rest/zapi/latest/teststep/${encodeURIComponent(String(issueId))}`, {}, hooks);
  const list = Array.isArray(data) ? data : (data?.stepBeanCollection || data?.steps || data?.testSteps || []);
  return { ok: true, steps: normalizeStepList(list) };
}

async function fetchExecutionStepResults(pacedFetch, executionId, hooks) {
  if (!executionId) return [];
  const data = await pacedFetch(`/rest/zapi/latest/stepResult?executionId=${encodeURIComponent(String(executionId))}`, {}, hooks);
  const list = Array.isArray(data) ? data : (data?.stepResults || data?.stepBeanCollection || []);
  return normalizeStepList(list);
}

async function fetchCycleExecutions(pacedFetch, { projectId, versionId, cycleId }, hooks) {
  const executions = [];
  const PAGE = 100;
  let offset = 0;
  let total = Infinity;

  while (offset < total) {
    if (hooks.shouldStop && hooks.shouldStop()) break;
    const qs = new URLSearchParams({
      cycleId: String(cycleId), projectId: String(projectId),
      versionId: String(versionId), offset: String(offset), limit: String(PAGE)
    });
    const data = await pacedFetch(`/rest/zapi/latest/execution?${qs.toString()}`, {}, hooks);
    const page = Array.isArray(data?.executions) ? data.executions : [];
    total = Number(data?.recordsCount ?? page.length);
    if (!page.length) break;
    executions.push(...page);
    offset += page.length;
    if (page.length < PAGE) break;
  }
  return executions;
}

async function ensureCycleCacheForScope(pacedFetch, cycleCache, projectId, versionId, hooks = {}) {
  const scopeKey = `${projectId}:${versionId}`;
  if (cycleCache.loadedScopes.has(scopeKey)) return;
  cycleCache.loadedScopes.add(scopeKey);

  try {
    const qs = new URLSearchParams({ projectId: String(projectId), versionId: String(versionId) });
    const cycleRes = await pacedFetch(`/rest/zapi/latest/cycle?${qs.toString()}`, {}, hooks);
    const cycles = extractCyclesFromResponse(cycleRes);

    for (const cycle of cycles) {
      if (hooks.shouldStop && hooks.shouldStop()) break;
      if (hooks.onCycleScanned) hooks.onCycleScanned(cycle);
      try {
        const execs = await fetchCycleExecutions(pacedFetch, { projectId, versionId, cycleId: cycle.id }, hooks);
        for (const ex of execs) {
          const iid = String(ex?.issueId || '').trim();
          const exId = String(ex?.id || '').trim();
          if (!iid || !exId) continue;
          const prev = cycleCache.byIssueId.get(iid);
          if (!prev || Number(exId) > Number(prev.executionId)) {
            cycleCache.byIssueId.set(iid, {
              executionId: exId, cycleId: cycle.id,
              cycleName: ex.cycleName || cycle.name,
              versionName: ex.versionName || cycle.versionName || '',
              executionStatus: String(ex.executionStatus || '')
            });
          }
        }
      } catch { /* non-fatal */ }
    }
  } catch { /* non-fatal */ }
}

async function preloadCyclesForScopes(pacedFetch, scopePairs, cycleCache, hooks = {}) {
  for (const pair of scopePairs) {
    if (hooks.shouldStop && hooks.shouldStop()) break;
    await ensureCycleCacheForScope(pacedFetch, cycleCache, pair.projectId, pair.versionId, hooks);
  }
}

async function fetchStepsForRecord(pacedFetch, rec, options, cycleCache, hooks) {
  const mode = options.stepMode || 'auto';
  const execInfo = cycleCache.byIssueId.get(String(rec.issueId)) || null;
  if (mode === 'none' || !rec.issueId) {
    return { steps: [], stepSource: 'skipped', cycleInfo: execInfo };
  }

  const gKey = getFeatureGroupKey(rec);
  if (options.stepScope === 'representative') {
    const repLimit = Math.max(1, Math.min(Number(options.repPerScenario) || 1, 10));
    const prevCount = cycleCache.groupStepCounts.get(gKey) || 0;
    if (prevCount >= repLimit) {
      return {
        steps: [],
        stepSource: 'representative-grouped',
        representativeKey: cycleCache.groupRepKey.get(gKey) || '',
        cycleInfo: execInfo
      };
    }
    cycleCache.groupStepCounts.set(gKey, prevCount + 1);
    if (!cycleCache.groupRepKey.has(gKey)) cycleCache.groupRepKey.set(gKey, rec.key);
  }

  const maxBudget = Number(options.maxStepCalls) > 0 ? Number(options.maxStepCalls) : Infinity;
  if (cycleCache.stepCallsMade >= maxBudget) {
    return {
      steps: [],
      stepSource: 'budget-capped',
      representativeKey: cycleCache.groupRepKey.get(gKey) || '',
      cycleInfo: execInfo
    };
  }
  cycleCache.stepCallsMade += 1;

  if (mode === 'cycle') {
    if (execInfo?.executionId) {
      try {
        const steps = await fetchExecutionStepResults(pacedFetch, execInfo.executionId, hooks);
        if (steps.length > 0) return { steps, stepSource: 'cycle-stepResult', cycleInfo: execInfo };
      } catch { /* fallback */ }
    }
    if (!cycleCache.directEndpointDisabled) {
      try {
        const direct = await fetchDirectZapiTestSteps(pacedFetch, rec.issueId, hooks);
        return { steps: direct.steps, stepSource: direct.steps.length ? 'zapi-teststep-fallback' : 'none', cycleInfo: execInfo };
      } catch {
        return { steps: [], stepSource: 'unavailable', cycleInfo: execInfo };
      }
    }
    return { steps: [], stepSource: 'none', cycleInfo: execInfo };
  }

  if (!cycleCache.directEndpointDisabled) {
    try {
      const direct = await fetchDirectZapiTestSteps(pacedFetch, rec.issueId, hooks);
      if (direct.steps.length > 0 || mode === 'direct') {
        return { steps: direct.steps, stepSource: direct.steps.length ? 'zapi-teststep' : 'none', cycleInfo: execInfo };
      }
    } catch (err) {
      if (err?.cancelled) throw err;
      const code = Number(err?.statusCode || 0);
      if (code === 403 || code === 404 || code === 405) cycleCache.directEndpointDisabled = true;
      if (mode === 'direct') return { steps: [], stepSource: 'error', cycleInfo: execInfo };
    }
  }

  if (execInfo?.executionId) {
    try {
      const steps = await fetchExecutionStepResults(pacedFetch, execInfo.executionId, hooks);
      return { steps, stepSource: steps.length ? 'cycle-stepResult' : 'none', cycleInfo: execInfo };
    } catch (err) {
      if (err?.cancelled) throw err;
      return { steps: [], stepSource: 'error', cycleInfo: execInfo };
    }
  }
  return { steps: [], stepSource: 'none', cycleInfo: execInfo };
}

async function enrichMicroBatch(pacedFetch, records, options, cycleCache, hooks = {}) {
  if (!records.length) return records;
  const concurrency = Math.max(1, Math.min(Number(options.stepConcurrency) || 3, 6));
  let cursor = 0;

  async function worker() {
    while (true) {
      if (hooks.shouldStop && hooks.shouldStop()) break;
      if (hooks.waitIfPaused) await hooks.waitIfPaused();
      if (hooks.shouldStop && hooks.shouldStop()) break;

      const idx = cursor++;
      if (idx >= records.length) break;
      const rec = records[idx];
      if (!rec) break;
      try {
        const res = await fetchStepsForRecord(pacedFetch, rec, options, cycleCache, hooks);
        rec.steps = res.steps || [];
        rec.stepSource = res.stepSource || 'none';
        if (res.representativeKey) rec.representativeKey = res.representativeKey;
        if (res.cycleInfo) {
          rec.cycleName = res.cycleInfo.cycleName || '';
          rec.executionStatus = res.cycleInfo.executionStatus || '';
        }
      } catch (err) {
        if (err?.cancelled) break;
        rec.steps = [];
        rec.stepSource = 'error';
      }
      if (hooks.onStepProcessed) hooks.onStepProcessed(rec);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, records.length) }, () => worker());
  await Promise.all(workers);
  return records;
}

module.exports = {
  createCycleCache,
  getFeatureGroupKey,
  preloadCyclesForScopes,
  enrichMicroBatch,
  normalizeStepList
};
