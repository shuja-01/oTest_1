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
  const url = session.baseUrl + endpoint;
  const method = options.method || 'GET';
  const maxRetries = 3;

  logExternalRequest({
    service: 'JIRA',
    method,
    url,
    body: options.body
  });

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptStart = Date.now();
    try {
      const response = await fetch(url, {
        ...options,
        headers: buildHeaders(session, options.headers || {})
      });

      const textBody = await response.text();
      const durationMs = Date.now() - attemptStart;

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
        const retryAfterSec = Number(response.headers.get('retry-after'));
        const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 15000)
          : Math.min(2000 * Math.pow(2, attempt), 15000);
        logWarn('JIRA-RETRY', `Rate limited (HTTP ${response.status}) on ${url}. Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries})`);
        await sleep(delayMs);
        continue;
      }

      if (!response.ok) {
        logExternalResponse({
          service: 'JIRA',
          method,
          url,
          statusCode: response.status,
          durationMs,
          error: errorMessage
        });
        const err = new Error(
          isRateLimited
            ? 'Jira rate limit exceeded. Wait 30–60 seconds or reduce Max Issues (e.g. 200–500) before retrying.'
            : errorMessage
        );
        err.statusCode = response.status === 429 ? 429 : 500;
        throw err;
      }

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
      return data;
    } catch (err) {
      if (attempt >= maxRetries || !/rate\s*limit/i.test(err.message || '')) {
        logExternalResponse({
          service: 'JIRA',
          method,
          url,
          statusCode: err.statusCode || 'ERR',
          durationMs: Date.now() - attemptStart,
          error: err.message
        });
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
