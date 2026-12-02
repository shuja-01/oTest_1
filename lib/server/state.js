const {
  logWarn,
  logExternalRequest,
  logExternalResponse
} = require('../logger');
const { buildHeaders, sleep } = require('./http-helpers');

let session = null;
let jiraContextState = null;
let programAnalyticsState = null;
let metadataCache = null;

function getSession() {
  return session;
}

function setSession(next) {
  session = next;
  metadataCache = null;
}

function getMetadataCache() {
  return metadataCache;
}

function setMetadataCache(next) {
  metadataCache = next;
}

function getJiraContextState() {
  return jiraContextState;
}

function setJiraContextState(next) {
  jiraContextState = next;
}

function getProgramAnalyticsState() {
  return programAnalyticsState;
}

function setProgramAnalyticsState(next) {
  programAnalyticsState = next;
}

async function jiraFetch(endpoint, options = {}) {
  if (!session) {
    throw new Error('Connect to Jira first');
  }
  const { silent = false, skipRateRetry = false, onRateHeaders = null, ...fetchOptions } = options;
  const url = session.baseUrl + endpoint;
  const method = fetchOptions.method || 'GET';
  const maxRetries = skipRateRetry ? 0 : 3;

  if (!silent) {
    logExternalRequest({ service: 'JIRA', method, url, body: fetchOptions.body });
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptStart = Date.now();
    try {
      const response = await fetch(url, {
        ...fetchOptions,
        headers: buildHeaders(session, fetchOptions.headers || {})
      });

      const textBody = await response.text();
      const durationMs = Date.now() - attemptStart;

      const retryAfterSec = Number(response.headers.get('retry-after'));
      const retryAfterMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(retryAfterSec * 1000, 30000)
        : 0;
      const rateInfo = {
        status: response.status,
        retryAfterMs,
        remaining: response.headers.get('x-ratelimit-remaining'),
        fillRate: response.headers.get('x-ratelimit-fillrate'),
        intervalSec: response.headers.get('x-ratelimit-interval-seconds')
      };
      if (typeof onRateHeaders === 'function') {
        try { onRateHeaders(rateInfo); } catch { /* ignore */ }
      }

      let data;
      try {
        data = JSON.parse(textBody);
      } catch {
        data = { message: textBody };
      }

      const errorMessage =
        data.errorMessages?.join('; ') ||
        data.message ||
        `Jira returned HTTP ${response.status}`;

      const isRateLimited =
        response.status === 429 ||
        /rate\s*limit/i.test(errorMessage);

      if (isRateLimited && attempt < maxRetries) {
        const delayMs = retryAfterMs > 0
          ? Math.min(retryAfterMs, 15000)
          : Math.min(2000 * Math.pow(2, attempt), 15000);
        if (!silent) {
          logWarn('JIRA-RETRY', `Rate limited (HTTP ${response.status}) on ${url}. Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries})`);
        }
        await sleep(delayMs);
        continue;
      }

      if (!response.ok) {
        if (!silent) {
          logExternalResponse({ service: 'JIRA', method, url, statusCode: response.status, durationMs, error: errorMessage });
        }
        const err = new Error(
          isRateLimited
            ? 'Jira rate limit exceeded. Wait 30–60 seconds or reduce Max Issues (e.g. 200–500) before retrying.'
            : errorMessage
        );
        err.statusCode = response.status === 429 ? 429 : (response.status || 500);
        err.retryAfterMs = retryAfterMs;
        throw err;
      }

      if (!silent) {
        logExternalResponse({
          service: 'JIRA',
          method,
          url,
          statusCode: response.status,
          durationMs,
          body: typeof data?.total === 'number'
            ? { total: data.total, returned: Array.isArray(data.issues) ? data.issues.length : undefined }
            : data
        });
      }
      return data;
    } catch (err) {
      if (skipRateRetry || attempt >= maxRetries || !/rate\s*limit/i.test(err.message || '')) {
        if (!silent) {
          logExternalResponse({ service: 'JIRA', method, url, statusCode: err.statusCode || 'ERR', durationMs: Date.now() - attemptStart, error: err.message });
        }
        throw err;
      }
    }
  }
}

module.exports = {
  getSession,
  setSession,
  getMetadataCache,
  setMetadataCache,
  getJiraContextState,
  setJiraContextState,
  getProgramAnalyticsState,
  setProgramAnalyticsState,
  jiraFetch
};
