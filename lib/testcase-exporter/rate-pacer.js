const { sleep } = require('../server/http-helpers');

function createRatePacer({ initialSpacingMs = 110, minSpacingMs = 45, maxSpacingMs = 2000 } = {}) {
  let spacingMs = Math.max(minSpacingMs, Number(initialSpacingMs) || 110);
  let nextSlotAt = 0;
  let cooldownUntil = 0;
  let consecutiveOk = 0;
  let rateLimitHits = 0;
  let totalCalls = 0;
  let detectedRateLabel = '';

  function observeHeaders(info) {
    if (!info) return;
    const fillRate = Number(info.fillRate);
    const intervalSec = Number(info.intervalSec);
    if (Number.isFinite(fillRate) && fillRate > 0 && Number.isFinite(intervalSec) && intervalSec > 0) {
      // Lock gently just below server's reported fill rate (add 12% safety buffer)
      const idealMs = Math.ceil((intervalSec * 1000 / fillRate) * 1.12);
      const bounded = Math.max(minSpacingMs, Math.min(idealMs, maxSpacingMs));
      if (!detectedRateLabel) {
        spacingMs = bounded;
      }
      detectedRateLabel = `${fillRate} req / ${intervalSec}s`;
    }

    const rem = info.remaining !== null && info.remaining !== undefined ? Number(info.remaining) : NaN;
    if (Number.isFinite(rem) && rem <= 1) {
      const waitMs = (Number.isFinite(intervalSec) && intervalSec > 0)
        ? Math.min(intervalSec * 1000, 3000)
        : Math.max(spacingMs * 2, 400);
      cooldownUntil = Math.max(cooldownUntil, Date.now() + waitMs);
    }
  }

  function recordSuccess() {
    consecutiveOk += 1;
    if (consecutiveOk >= 18) {
      consecutiveOk = 0;
      spacingMs = Math.max(minSpacingMs, Math.round(spacingMs * 0.92));
    }
  }

  function recordRateLimit(retryAfterMs) {
    rateLimitHits += 1;
    consecutiveOk = 0;
    const backoffMs = retryAfterMs > 0
      ? Math.min(retryAfterMs, 12000)
      : Math.min(1200 + Math.min(rateLimitHits, 6) * 400, 6000);
    cooldownUntil = Math.max(cooldownUntil, Date.now() + backoffMs);
    spacingMs = Math.min(maxSpacingMs, Math.max(Math.round(spacingMs * 1.45), spacingMs + 60));
    return backoffMs;
  }

  async function acquireSlot(hooks = {}) {
    while (true) {
      if (hooks.shouldStop && hooks.shouldStop()) return false;
      if (hooks.waitIfPaused) await hooks.waitIfPaused();
      if (hooks.shouldStop && hooks.shouldStop()) return false;

      const now = Date.now();
      if (cooldownUntil > now) {
        await sleep(Math.min(cooldownUntil - now, 500));
        continue;
      }

      const scheduled = Math.max(now, nextSlotAt);
      nextSlotAt = scheduled + spacingMs;
      const waitMs = scheduled - now;
      if (waitMs > 0) {
        await sleep(waitMs);
      }
      // Re-check if another worker triggered a 429 cooldown while we waited
      if (cooldownUntil > Date.now()) continue;
      return true;
    }
  }

  async function runPaced(jiraFetch, endpoint, fetchOptions = {}, hooks = {}) {
    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const okToRun = await acquireSlot(hooks);
      if (!okToRun) {
        const abortErr = new Error('Cancelled');
        abortErr.cancelled = true;
        throw abortErr;
      }

      totalCalls += 1;
      try {
        const res = await jiraFetch(endpoint, {
          ...fetchOptions,
          silent: true,
          skipRateRetry: true,
          onRateHeaders: observeHeaders
        });
        recordSuccess();
        return res;
      } catch (err) {
        const is429 = err?.statusCode === 429 || /rate\s*limit/i.test(err?.message || '');
        if (is429 && attempt < maxAttempts) {
          const waitMs = recordRateLimit(err.retryAfterMs || 0);
          if (hooks.onRateLimit) hooks.onRateLimit({ waitMs, spacingMs, rateLimitHits, attempt });
          continue;
        }
        throw err;
      }
    }
  }

  function getStats() {
    return { spacingMs, rateLimitHits, totalCalls, detectedRateLabel };
  }

  return { runPaced, getStats };
}

module.exports = { createRatePacer };
