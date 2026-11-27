require('dotenv').config();

const {
  logInfo,
  logWarn,
  logError,
  logHttpRequest,
  logHttpResponse,
  logExternalRequest,
  logExternalResponse,
  logServerUp,
  logServerDown
} = require('./lib/logger');

const {
  listRepositories,
  getRepositoryDetails,
  getDefaultBranch,
  listBranches,
  listCommits,
  listFiles,
  getRawFile,
  listPullRequests
} = require('./lib/bitbucket-client');

const {
  getBitbucketContext,
  getBitbucketStatus,
  setBitbucketContext,
  resetBitbucketContext,
  selectFilesForIndexing,
  searchBitbucketChunks
} = require('./lib/bitbucket-service');

const {
  generateRepositoryDiagram,
  getIndexedFilePreview,
  resetDiagramCache
} = require('./lib/bitbucket-diagram-service');

const {
  parseConfluenceInput,
  extractPageIdFromInput,
  listSpaces,
  listSpacePages,
  findPageBySpaceAndTitle,
  getPageById,
  getChildPages,
  getPageAttachments,
  getPageComments,
  getPageLabels,
  searchPages
} = require('./lib/confluence-client');

const {
  addConfluenceContext,
  setConfluenceContext,
  removeConfluencePage,
  toggleConfluencePage,
  getConfluenceStatus,
  resetConfluenceContext,
  searchConfluenceChunks
} = require('./lib/confluence-service');

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const {
  jiraSearch
} = require('./lib/jira-client');

const {
  getDomainApplicationMetadata
} = require('./lib/metadata-service');

const {
  callInternalLlm
} = require('./lib/ai-client');

const {
  buildJiraAssistantPrompt
} = require('./lib/prompts/jira-knowledge-assistant');

const {
  getDocumentContext,
  getDocumentStatus,
  setDocumentContext,
  extractTextFromDocument,
  searchRelevantChunks,
  resetDocumentContext
} = require('./lib/document-service');

const {
  addDocument,
  removeDocument,
  toggleDocument,
  resetDocuments,
  getMultiDocumentStatus,
  getMultiDocumentDebug,
  getBalancedChunksAcrossDocs,
  searchMultiDocumentChunks
} = require('./lib/multi-document-store');

const {
  buildUnifiedContext,
  buildUnifiedSystemPrompt
} = require('./lib/unified-search-service');

const {
  listProfiles,
  getProfileById,
  saveProfile,
  deleteProfile,
  buildProfileFromCurrentState
} = require('./lib/workspace-profile-service');

const {
  generateOnboardingPack,
  generateOnboardingQuiz
} = require('./lib/onboarding-service');

const {
  getProgramProjectContext,
  setProgramProjectContext,
  getProgramProjectStatus,
  resetProgramProjectContext,
  searchProgramProjectChunks
} = require('./lib/program-project-service');

// Internal Jira may use enterprise SSL certificates that are not
// trusted by the local Node runtime. Disable certificate validation
// for local POC development only if needed.
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// DNS troubleshooting endpoint support.
// Allows verification that the Jira hostname is resolvable
// from the local machine before API calls are attempted.
const dns = require('dns').promises;

const PORT = process.env.PORT || 8080;

// Active Jira session & in-memory Jira/Program context summaries.
// Credentials are stored in server memory only and never written to disk.
let session = null;
let jiraContextState = null;
let programAnalyticsState = null;
let requestCounter = 0;

function send(res, status, body, type = 'application/json') {
  res._logResponseBody = body;
  res._logContentType = type;
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(type.includes('json') ? JSON.stringify(body) : body);
}

function readRawBody(req, maxBytes = 100 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let exceeded = false;

    req.on('data', chunk => {
      if (exceeded) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        exceeded = true;
        const err = new Error(`Upload too large. Maximum allowed size is ${Math.round(maxBytes / (1024 * 1024))} MB.`);
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!exceeded) {
        const buf = Buffer.concat(chunks);
        if (!req._isJsonRead && !req._reqLogged) {
          req._reqLogged = true;
          logHttpRequest({
            requestId: req._requestId || 'req',
            method: req.method,
            url: req.url,
            ip: req.socket?.remoteAddress,
            contentType: req.headers['content-type'],
            contentLength: buf.length,
            body: {
              binaryUpload: true,
              fileName: req.headers['x-file-name'] || 'unknown',
              bytes: buf.length
            }
          });
        }
        resolve(buf);
      }
    });

    req.on('error', err => {
      if (!exceeded) reject(err);
    });
  });
}

async function readJson(req, maxBytes = 25 * 1024 * 1024) {
  req._isJsonRead = true;
  const buf = await readRawBody(req, maxBytes);
  const textBody = buf.toString('utf8');
  const parsed = JSON.parse(textBody || '{}');
  if (!req._reqLogged) {
    req._reqLogged = true;
    logHttpRequest({
      requestId: req._requestId || 'req',
      method: req.method,
      url: req.url,
      ip: req.socket?.remoteAddress,
      contentType: req.headers['content-type'],
      contentLength: buf.length,
      body: parsed
    });
  }
  return parsed;
}

// HTTP Header Builder.
// Creates standardized Jira request headers.
// Supports:
// - Basic Authentication
// - Bearer Token Authentication
// - Custom additional headers
function buildHeaders(session, extra = {}) {
  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'ZephyrApiClient/1.0',
    ...extra
  };
  if (session.authType === 'bearer') {
    headers.Authorization = `Bearer ${session.secret}`;
  } else {
    headers.Authorization = `Basic ${Buffer.from(`${session.username}:${session.secret}`).toString('base64')}`;
  }
  return headers;
}

function cleanBase(url) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only HTTP/HTTPS Jira URLs are allowed');
  return u.toString().replace(/\/$/, '');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Common Jira API wrapper.
// Handles:
// - Authentication
// - Request execution
// - Automatic HTTP 429 rate-limit retry with Retry-After / exponential backoff
// - JSON parsing
// - Error handling
// - Diagnostic logging
// All Jira and Zephyr API calls should go through this function.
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
        headers: buildHeaders(
          session,
          options.headers || {}
        )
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

function text(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(text).join(' ');
  if (typeof v === 'object') {
    if (v.value) return text(v.value);
    if (v.name) return text(v.name);
    if (v.text) return v.text;
    if (v.content) return text(v.content);
    return Object.values(v).map(text).join(' ');
  }
  return String(v);
}

// Context Builder.
// Converts Jira issue data into structured text
// that can be consumed by the Knowledge Hub AI assistant.
// Produces summaries, issue type & status distribution, components,
// and issue references.
function makeContext(domain, application, issues, jql) {
  const detailedIssues = issues.map(issue => {
    const f = issue.fields || {};
    return {
      key: issue.key,
      issueType: f.issuetype?.name || 'Unknown',
      status: f.status?.name || 'Unknown',
      priority: f.priority?.name || '',
      summary: f.summary,
      programProject: text(f.customfield_15309),
      domain: text(f.customfield_10130),
      application: text(f.customfield_11002),
      testPhase: text(f.customfield_10949),
      scenario: text(f.customfield_18605),
      scenarioId: text(f.customfield_18606),
      subScenario: text(f.customfield_18607),
      subScenarioId: text(f.customfield_18608)
    };
  });

  const statuses = {};
  const issueTypes = {};
  issues.forEach(i => {
    const s = i.fields?.status?.name || 'Unknown';
    statuses[s] = (statuses[s] || 0) + 1;
    const t = i.fields?.issuetype?.name || 'Unknown';
    issueTypes[t] = (issueTypes[t] || 0) + 1;
  });

  const components = [...new Set(issues.flatMap(i => (i.fields?.components || []).map(c => c.name)).filter(Boolean))];

  return `APPLICATION KNOWLEDGE CONTEXT
APPLICATION: ${application || 'All'}
DOMAIN: ${domain || 'All'}
JQL: ${jql}
Issues retrieved: ${issues.length}
Issue type distribution: ${Object.entries(issueTypes).map(([k, v]) => `${k}: ${v}`).join(', ')}
Status distribution: ${Object.entries(statuses).map(([k, v]) => `${k}: ${v}`).join(', ')}
Components: ${components.join(', ') || 'Not available'}

JIRA ISSUES KNOWLEDGE:
${detailedIssues
    .slice(0, 120)
    .map(x => `
Issue Key: ${x.key}
Issue Type: ${x.issueType}
Status: ${x.status}${x.priority ? ` | Priority: ${x.priority}` : ''}
Summary: ${x.summary}
Program/Project: ${x.programProject}
Domain: ${x.domain}
Application: ${x.application}
Scenario: ${x.scenario}
Test Phase: ${x.testPhase}
`)
    .join('\n')}`;
}

function isClosedStatus(statusName) {
  return /\b(closed|done|resolved|rejected|cancelled|canceled|verified|fixed|completed|pass|passed)\b/i.test(String(statusName || ''));
}

function buildJiraAnalytics(issues) {
  const issueTypeDistribution = {};
  const statusDistribution = {};
  const priorityDistribution = {};
  const testPhaseDistribution = {};
  const scenarioSet = new Set();
  const componentSet = new Set();
  const labelSet = new Set();
  const domainSet = new Set();
  const appSet = new Set();
  const appMap = new Map();

  (issues || []).forEach(issue => {
    const f = issue.fields || {};
    const issueType = f.issuetype?.name || 'Unknown';
    const typeLower = issueType.toLowerCase();
    issueTypeDistribution[issueType] = (issueTypeDistribution[issueType] || 0) + 1;

    const status = f.status?.name || 'Unknown';
    statusDistribution[status] = (statusDistribution[status] || 0) + 1;

    const priority = f.priority?.name || 'Unspecified';
    priorityDistribution[priority] = (priorityDistribution[priority] || 0) + 1;

    const phase = text(f.customfield_10949).trim();
    if (phase) {
      testPhaseDistribution[phase] = (testPhaseDistribution[phase] || 0) + 1;
    }

    const scenario = text(f.customfield_18605).trim();
    if (scenario) scenarioSet.add(scenario);

    const domVal = text(f.customfield_10130).trim();
    if (domVal) domainSet.add(domVal);

    const appVal = text(f.customfield_11002).trim();
    if (appVal) appSet.add(appVal);

    const appKey = appVal || 'Unspecified Application';
    if (!appMap.has(appKey)) {
      appMap.set(appKey, {
        application: appKey,
        domains: new Set(),
        total: 0,
        testCases: 0,
        defects: 0,
        openDefects: 0,
        stories: 0,
        other: 0
      });
    }
    const row = appMap.get(appKey);
    row.total += 1;
    if (domVal) row.domains.add(domVal);

    if (typeLower.includes('test')) {
      row.testCases += 1;
    } else if (typeLower.includes('defect') || typeLower.includes('bug') || typeLower.includes('incident')) {
      row.defects += 1;
      if (!isClosedStatus(status)) row.openDefects += 1;
    } else if (typeLower.includes('story') || typeLower.includes('ust') || typeLower.includes('requirement') || typeLower.includes('feature') || typeLower.includes('epic')) {
      row.stories += 1;
    } else {
      row.other += 1;
    }

    (f.components || []).forEach(c => {
      if (c?.name) componentSet.add(c.name);
    });

    (f.labels || []).forEach(l => {
      if (l) labelSet.add(l);
    });
  });

  const applicationHealth = Array.from(appMap.values())
    .map(r => ({
      application: r.application,
      domains: [...r.domains].sort(),
      total: r.total,
      testCases: r.testCases,
      defects: r.defects,
      openDefects: r.openDefects,
      stories: r.stories,
      other: r.other,
      defectRatio: r.total > 0 ? Math.round((r.defects / r.total) * 100) : 0
    }))
    .sort((a, b) => b.total - a.total);

  return {
    issueTypeDistribution,
    statusDistribution,
    priorityDistribution,
    testPhaseDistribution,
    scenarios: [...scenarioSet].slice(0, 20),
    components: [...componentSet].slice(0, 20),
    labels: [...labelSet].slice(0, 20),
    domains: [...domainSet].sort(),
    applications: [...appSet].sort(),
    applicationHealth
  };
}

function filterIssuesByDomainApp(issues, domainFilter = '', appFilter = '') {
  const dLower = String(domainFilter || '').trim().toLowerCase();
  const aLower = String(appFilter || '').trim().toLowerCase();
  if (!dLower && !aLower) return issues || [];

  return (issues || []).filter(issue => {
    const f = issue.fields || {};
    if (dLower) {
      const dom = text(f.customfield_10130).trim().toLowerCase();
      if (!dom || (dom !== dLower && !dom.includes(dLower))) return false;
    }
    if (aLower) {
      const app = text(f.customfield_11002).trim().toLowerCase();
      if (aLower === 'unspecified application') {
        if (app) return false;
      } else if (!app || (app !== aLower && !app.includes(aLower))) {
        return false;
      }
    }
    return true;
  });
}

function searchFilteredIssuesAsChunks(issues, question, maxResults = 20) {
  const tokens = String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2);

  const scored = (issues || []).map((issue, idx) => {
    const f = issue.fields || {};
    const hay = [
      issue.key,
      f.summary,
      f.issuetype?.name,
      f.status?.name,
      f.priority?.name,
      text(f.customfield_10130),
      text(f.customfield_11002),
      text(f.customfield_10949),
      text(f.customfield_18605),
      text(f.description).slice(0, 500)
    ].join(' ').toLowerCase();

    let score = 0;
    for (const t of tokens) {
      if (hay.includes(t)) score += 3;
    }
    return { issue, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, maxResults).map(({ issue }) => {
    const f = issue.fields || {};
    const desc = text(f.description).replace(/\s+/g, ' ').trim().slice(0, 350);
    return [
      `Issue Key: ${issue.key}`,
      `Type: ${f.issuetype?.name || 'Unknown'} | Status: ${f.status?.name || 'Unknown'}${f.priority?.name ? ` | Priority: ${f.priority.name}` : ''}`,
      `Summary: ${f.summary || ''}`,
      text(f.customfield_10130) ? `Domain: ${text(f.customfield_10130)}` : '',
      text(f.customfield_11002) ? `Application: ${text(f.customfield_11002)}` : '',
      text(f.customfield_10949) ? `Test Phase: ${text(f.customfield_10949)}` : '',
      text(f.customfield_18605) ? `Scenario: ${text(f.customfield_18605)}` : '',
      desc ? `Description: ${desc}` : ''
    ].filter(Boolean).join('\n');
  });
}

// Main HTTP Server.
// Hosts the Knowledge Hub UI and acts as a proxy
// between the front-end and Jira/Zephyr/Bitbucket/Confluence APIs.
const server = http.createServer(async (req, res) => {
  const requestId = `req-${++requestCounter}`;
  const startTime = Date.now();
  req._requestId = requestId;
  req._startTime = startTime;
  req._reqLogged = false;

  // For requests without a body (GET/HEAD/OPTIONS), log immediately
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    req._reqLogged = true;
    logHttpRequest({
      requestId,
      method: req.method,
      url: req.url,
      ip: req.socket?.remoteAddress
    });
  }

  // Capture final status, content-type, and payload on every response
  let capturedStatus = 200;
  let capturedType = '';
  const origWriteHead = res.writeHead.bind(res);
  res.writeHead = (statusCode, ...rest) => {
    capturedStatus = statusCode;
    const maybeHeaders = typeof rest[0] === 'object' ? rest[0] : rest[1];
    if (maybeHeaders && typeof maybeHeaders === 'object') {
      const ctKey = Object.keys(maybeHeaders).find(k => k.toLowerCase() === 'content-type');
      if (ctKey) capturedType = String(maybeHeaders[ctKey]);
    }
    return origWriteHead(statusCode, ...rest);
  };

  const origEnd = res.end.bind(res);
  res.end = (chunk, ...rest) => {
    if (!req._reqLogged) {
      req._reqLogged = true;
      logHttpRequest({
        requestId,
        method: req.method,
        url: req.url,
        ip: req.socket?.remoteAddress,
        contentType: req.headers['content-type'],
        contentLength: req.headers['content-length']
      });
    }

    const finalType = res._logContentType || capturedType || String(res.getHeader('content-type') || '');
    const finalBody = res._logResponseBody !== undefined
      ? res._logResponseBody
      : (typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8', 0, 500) : undefined);

    logHttpResponse({
      requestId,
      method: req.method,
      url: req.url,
      statusCode: res.statusCode || capturedStatus,
      durationMs: Date.now() - startTime,
      contentType: finalType,
      body: finalBody
    });

    return origEnd(chunk, ...rest);
  };

  try {
    // Serves the main Knowledge Hub UI.
    // Returns the index.html page when users access the root URL.
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && (req.url === '/newUI.html' || req.url === '/newui.html' || req.url === '/newui')) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'newUI.html'), 'utf8'), 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && (req.url === '/how-it-works.html' || req.url === '/guide' || req.url === '/help')) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'how-it-works.html'), 'utf8'), 'text/html; charset=utf-8');
    }

    if (
      req.method === 'GET' &&
      req.url === '/document-hub.html'
    ) {
      const html = await fs.promises.readFile(
        path.join(__dirname, 'document-hub.html'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      res.end(html);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/bitbucket-hub.html'
    ) {
      const html = await fs.promises.readFile(
        path.join(__dirname, 'bitbucket-hub.html'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      res.end(html);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/bitbucket-diagram.html'
    ) {
      const html = await fs.promises.readFile(
        path.join(__dirname, 'bitbucket-diagram.html'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      res.end(html);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/bitbucket-diagram.js'
    ) {
      const js = await fs.promises.readFile(
        path.join(__dirname, 'bitbucket-diagram.js'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store'
      });

      res.end(js);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/confluence-hub.html'
    ) {
      const html = await fs.promises.readFile(
        path.join(__dirname, 'confluence-hub.html'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      res.end(html);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/onboarding-hub.html'
    ) {
      const html = await fs.promises.readFile(
        path.join(__dirname, 'onboarding-hub.html'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      res.end(html);
      return;
    }

    if (
      req.method === 'GET' &&
      req.url === '/onboarding-hub.js'
    ) {
      const js = await fs.promises.readFile(
        path.join(__dirname, 'onboarding-hub.js'),
        'utf8'
      );

      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store'
      });

      res.end(js);
      return;
    }

    // Unified Dashboard Summary API.
    // Returns live state across Jira, Program KB, Bitbucket, Document, and AI config.
    if (
      req.method === 'GET' &&
      req.url === '/api/dashboard/summary'
    ) {
      return send(res, 200, {
        connected: Boolean(session),
        user: session
          ? {
              username: session.username,
              displayName: session.displayName || session.username,
              authType: session.authType
            }
          : null,
        ai: {
          enabled: process.env.INTERNAL_LLM_ENABLED === 'true',
          model: process.env.INTERNAL_LLM_MODEL || 'Not configured'
        },
        jira: jiraContextState,
        program: {
          ...getProgramProjectStatus(),
          analytics: programAnalyticsState?.analytics || null,
          jql: programAnalyticsState?.jql || '',
          availableDomains: programAnalyticsState?.analytics?.domains || [],
          availableApplications: programAnalyticsState?.analytics?.applications || []
        },
        bitbucket: getBitbucketStatus(session),
        confluence: getConfluenceStatus(session),
        document: getMultiDocumentStatus(),
        serverTime: new Date().toISOString()
      });
    }

    // Jira Authentication API.
    // Validates Jira credentials and establishes an in-memory session.
    // Supports both Basic Auth and Bearer Token authentication.
    // Attempts Jira API version fallback (latest -> v3) during validation.
    if (req.method === 'POST' && req.url === '/api/connect') {
      const b = await readJson(req);
      if (!b.baseUrl || !b.username || !b.secret) {
        return send(res, 400, { error: 'Jira URL, login ID, and password/token are required' });
      }
      const candidate = {
        baseUrl: cleanBase(b.baseUrl),
        username: b.username,
        secret: b.secret,
        authType: b.authType || 'basic'
      };
      session = candidate;

      // Log connection details to simplify Jira connectivity
      // troubleshooting during local development.
      console.log('==================================');
      console.log('Jira URL:', candidate.baseUrl);
      console.log('Username:', candidate.username);
      console.log('Auth Type:', candidate.authType);
      console.log('==================================');

      // Jira installations differ in supported API versions.
      // Attempt latest first, then fallback to v3.
      try {
        let me;
        try {
          me = await jiraFetch('/rest/api/latest/myself');
        } catch {
          me = await jiraFetch('/rest/api/3/myself');
        }
        session.username = me.name || me.emailAddress || candidate.username;
        session.displayName = me.displayName || session.username;

        return send(res, 200, {
          connected: true,
          username: session.username,
          displayName: session.displayName
        });
      } catch (e) {
        session = null;
        throw e;
      }
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/program-project/status'
    ) {
      return send(
        res,
        200,
        getProgramProjectStatus()
      );
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/bitbucket/status'
    ) {
      return send(
        res,
        200,
        getBitbucketStatus(session)
      );
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/bitbucket/repos'
    ) {
      if (!session) {
        return send(res, 401, {
          error: 'Connect to Jira first.'
        });
      }

      const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
      if (!bitbucketBaseUrl) {
        return send(res, 500, {
          error: 'BITBUCKET_BASE_URL is not configured in .env.'
        });
      }

      const repositories = await listRepositories({
        baseUrl: bitbucketBaseUrl,
        session,
        token: process.env.BITBUCKET_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
        limit: 100
      });

      return send(res, 200, {
        count: repositories.length,
        repositories: repositories.map(repo => ({
          id: repo.id,
          slug: repo.slug,
          name: repo.name,
          project: repo.projectKey,
          projectName: repo.projectName,
          description: repo.description
        }))
      });
    }

    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/bitbucket/branches')
    ) {
      if (!session) {
        return send(res, 401, {
          error: 'Connect to Jira first.'
        });
      }

      const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
      if (!bitbucketBaseUrl) {
        return send(res, 500, {
          error: 'BITBUCKET_BASE_URL is not configured in .env.'
        });
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const projectKey = (parsedUrl.searchParams.get('projectKey') || '').trim();
      const repoSlug = (parsedUrl.searchParams.get('repoSlug') || '').trim();

      if (!projectKey || !repoSlug) {
        return send(res, 400, {
          error: 'projectKey and repoSlug are required.'
        });
      }

      const bbAuth = {
        baseUrl: bitbucketBaseUrl,
        session,
        token: process.env.BITBUCKET_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
      };

      const [branches, defaultBranch] = await Promise.all([
        listBranches({
          ...bbAuth,
          projectKey,
          repoSlug,
          limit: 50
        }),
        getDefaultBranch({
          ...bbAuth,
          projectKey,
          repoSlug
        })
      ]);

      return send(res, 200, {
        defaultBranch:
          defaultBranch ||
          branches.find(b => b.isDefault)?.name ||
          branches[0]?.name ||
          '',
        branches
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/load'
    ) {
      if (!session) {
        return send(res, 401, {
          error: 'Connect to Jira first.'
        });
      }

      const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
      if (!bitbucketBaseUrl) {
        return send(res, 500, {
          error: 'BITBUCKET_BASE_URL is not configured in .env.'
        });
      }

      const body = await readJson(req);
      const projectKey = (body?.projectKey || '').trim();
      const repoSlug = (body?.repoSlug || '').trim();
      const requestedBranch = (body?.branch || '').trim();
      const maxFiles = Math.min(Math.max(Number(body?.maxFiles) || 30, 1), 80);

      if (!projectKey || !repoSlug) {
        return send(res, 400, {
          error: 'projectKey and repoSlug are required.'
        });
      }

      const bbAuth = {
        baseUrl: bitbucketBaseUrl,
        session,
        token: process.env.BITBUCKET_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
      };

      const [details, branches, detectedDefaultBranch] = await Promise.all([
        getRepositoryDetails({
          ...bbAuth,
          projectKey,
          repoSlug
        }),
        listBranches({
          ...bbAuth,
          projectKey,
          repoSlug,
          limit: 25
        }).catch(() => []),
        requestedBranch
          ? Promise.resolve(requestedBranch)
          : getDefaultBranch({
              ...bbAuth,
              projectKey,
              repoSlug
            })
      ]);

      const activeBranch =
        requestedBranch ||
        detectedDefaultBranch ||
        branches.find(b => b.isDefault)?.name ||
        branches[0]?.name ||
        '';

      const [commits, pullRequests, allFilePaths] = await Promise.all([
        listCommits({
          ...bbAuth,
          projectKey,
          repoSlug,
          branchName: activeBranch,
          limit: 25
        }).catch(() => []),
        listPullRequests({
          ...bbAuth,
          projectKey,
          repoSlug,
          state: 'ALL',
          limit: 25
        }).catch(() => []),
        listFiles({
          ...bbAuth,
          projectKey,
          repoSlug,
          branchName: activeBranch,
          maxFiles: 500
        }).catch(() => [])
      ]);

      const selectedPaths = selectFilesForIndexing(allFilePaths, maxFiles);
      const loadedFiles = [];
      const MAX_FILE_CHARS = 40000;

      for (const filePath of selectedPaths) {
        try {
          const raw = await getRawFile({
            ...bbAuth,
            projectKey,
            repoSlug,
            filePath,
            branchName: activeBranch
          });
          const content =
            raw.length > MAX_FILE_CHARS
              ? raw.slice(0, MAX_FILE_CHARS) + '\n\n[FILE TRUNCATED]'
              : raw;
          loadedFiles.push({
            path: filePath,
            content
          });
        } catch {
          // Skip unreadable or binary files cleanly
        }
      }

      resetDiagramCache();
      setBitbucketContext({
        projectKey,
        repoSlug,
        repository: `${projectKey}/${repoSlug}`,
        branch: activeBranch,
        details,
        branches,
        commits,
        pullRequests,
        files: loadedFiles
      });

      return send(res, 200, {
        success: true,
        ...getBitbucketStatus(session)
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/chat'
    ) {
      const body = await readJson(req);
      const question = (body?.question || '').trim();

      if (!question) {
        return send(res, 400, {
          error: 'Question is required.'
        });
      }

      const status = getBitbucketStatus(session);
      if (!status.loaded) {
        return send(res, 400, {
          error: 'Please load repository knowledge first.'
        });
      }

      const matches = searchBitbucketChunks(question, 8);
      if (matches.length === 0) {
        return send(res, 200, {
          answer: 'The answer was not found in the loaded Bitbucket repository knowledge.',
          sources: []
        });
      }

      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `
You are a Bitbucket Repository Knowledge Assistant.

RULES:
1. Use ONLY the supplied repository excerpts (file contents, overview, branches, commits, and pull requests).
2. Do NOT use outside knowledge or invent code, files, commits, or PR details.
3. Cite exact file paths, commit IDs, branch names, or PR numbers from the supplied excerpts whenever relevant.
4. You may summarize, explain architecture, trace code flows, and list findings based strictly on the supplied excerpts.
5. If the requested information is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Bitbucket repository knowledge."
6. Keep responses structured and concise using markdown headings and bullet points.
`
          },
          {
            role: 'user',
            content: `
Repository: ${status.repository} (branch: ${status.branch || 'default'})

Question:
${question}

Repository Excerpts:
${matches.map(m => `### ${m.title}\n${m.content}`).join('\n\n---\n\n')}
`
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        answer: aiResponse.content,
        sources: matches.map((chunk, index) => ({
          sourceId: index + 1,
          title: chunk.title,
          sourceType: chunk.sourceType,
          preview:
            chunk.content.length > 220
              ? chunk.content.slice(0, 220) + '...'
              : chunk.content
        }))
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/diagram'
    ) {
      const bbContext = getBitbucketContext();
      if (!bbContext?.loaded) {
        return send(res, 400, {
          error: 'Please load a Bitbucket repository first in Bitbucket Hub.'
        });
      }

      const body = await readJson(req);
      const diagram = await generateRepositoryDiagram({
        context: bbContext,
        callInternalLlm,
        diagramType: body?.diagramType || 'architecture',
        customInstructions: body?.customInstructions || '',
        forceRefresh: Boolean(body?.forceRefresh)
      });

      return send(res, 200, diagram);
    }

    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/bitbucket/file-preview')
    ) {
      const bbContext = getBitbucketContext();
      if (!bbContext?.loaded) {
        return send(res, 400, {
          error: 'No Bitbucket repository loaded.'
        });
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const filePath = (parsedUrl.searchParams.get('path') || '').trim();
      if (!filePath) {
        return send(res, 400, { error: 'path query parameter is required.' });
      }

      const preview = getIndexedFilePreview(bbContext, filePath);
      if (!preview) {
        return send(res, 404, {
          error: `File "${filePath}" is not among the currently indexed files.`
        });
      }

      return send(res, 200, preview);
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/bitbucket/reset'
    ) {
      resetBitbucketContext();
      resetDiagramCache();
      return send(res, 200, {
        success: true
      });
    }

    // ======================================================
    // Confluence Data Center APIs (reuses active Jira session)
    // ======================================================
    if (
      req.method === 'GET' &&
      req.url === '/api/confluence/status'
    ) {
      return send(res, 200, getConfluenceStatus(session));
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/confluence/spaces'
    ) {
      if (!session) {
        return send(res, 401, { error: 'Connect to Jira first.' });
      }
      const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
      if (!confluenceBaseUrl) {
        return send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      }

      const spaces = await listSpaces({
        baseUrl: confluenceBaseUrl,
        session,
        token: process.env.CONFLUENCE_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
        limit: 100
      });

      return send(res, 200, { count: spaces.length, spaces });
    }

    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/confluence/pages')
    ) {
      if (!session) {
        return send(res, 401, { error: 'Connect to Jira first.' });
      }
      const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
      if (!confluenceBaseUrl) {
        return send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const spaceKey = (parsedUrl.searchParams.get('spaceKey') || '').trim();
      const limit = Math.min(Math.max(Number(parsedUrl.searchParams.get('limit')) || 25, 1), 100);
      if (!spaceKey) {
        return send(res, 400, { error: 'spaceKey is required.' });
      }

      const pages = await listSpacePages({
        baseUrl: confluenceBaseUrl,
        session,
        token: process.env.CONFLUENCE_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
        spaceKey,
        limit
      });

      return send(res, 200, { count: pages.length, pages });
    }

    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/confluence/search')
    ) {
      if (!session) {
        return send(res, 401, { error: 'Connect to Jira first.' });
      }
      const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
      if (!confluenceBaseUrl) {
        return send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const query = (parsedUrl.searchParams.get('q') || '').trim();
      const spaceKey = (parsedUrl.searchParams.get('spaceKey') || '').trim();
      const mode = (parsedUrl.searchParams.get('mode') || 'text').trim();
      const limit = Math.min(Math.max(Number(parsedUrl.searchParams.get('limit')) || 25, 1), 50);

      const searchResult = await searchPages({
        baseUrl: confluenceBaseUrl,
        session,
        token: process.env.CONFLUENCE_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined,
        query,
        spaceKey,
        mode,
        limit
      });

      return send(res, 200, {
        cql: searchResult.cql,
        count: searchResult.pages.length,
        pages: searchResult.pages
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/confluence/load'
    ) {
      if (!session) {
        return send(res, 401, { error: 'Connect to Jira first.' });
      }
      const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
      if (!confluenceBaseUrl) {
        return send(res, 500, { error: 'CONFLUENCE_BASE_URL is not configured in .env.' });
      }

      const body = await readJson(req);
      const append = body?.append !== false;
      const includeChildren = body?.includeChildren !== false;
      const includeComments = body?.includeComments !== false;
      const includeAttachments = body?.includeAttachments !== false;
      const maxPages = Math.min(Math.max(Number(body?.maxPages) || 10, 1), 30);

      // Accept multiple Page URLs/IDs via array `pageInputs` or newline/comma-separated `pageInput`/`pageId`
      let rawInputs = [];
      if (Array.isArray(body?.pageInputs)) {
        rawInputs = body.pageInputs.map(x => String(x || '').trim()).filter(Boolean);
      } else {
        const single = String(body?.pageId || body?.pageInput || '').trim();
        if (single) {
          rawInputs = single
            .split(/[\r\n]+/)
            .map(s => s.trim())
            .filter(Boolean);
        }
      }

      const explicitSpaceKey = String(body?.spaceKey || '').trim();

      if (rawInputs.length === 0 && !explicitSpaceKey) {
        return send(res, 400, {
          error: 'Provide one or more Confluence Page URLs/IDs, or a Space Key.'
        });
      }

      const confAuth = {
        baseUrl: confluenceBaseUrl,
        session,
        token: process.env.CONFLUENCE_TOKEN,
        buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
      };

      const loadedPages = [];
      const loadedAttachments = [];
      const loadedComments = [];
      const failedInputs = [];
      let rootPageId = '';
      let rootPageTitle = '';
      let activeSpaceKey = explicitSpaceKey;
      let activeSpaceName = explicitSpaceKey;
      let loadMode = rawInputs.length > 0 ? 'page' : 'space';

      const loadSinglePageAndExtras = async (targetPageId) => {
        const pageObj = await getPageById({ ...confAuth, pageId: targetPageId, includeBody: true });
        pageObj.labels = await getPageLabels({ ...confAuth, pageId: targetPageId }).catch(() => []);
        loadedPages.push(pageObj);

        if (!rootPageId) {
          rootPageId = pageObj.id;
          rootPageTitle = pageObj.title;
        }
        activeSpaceKey = pageObj.spaceKey || activeSpaceKey;
        activeSpaceName = pageObj.spaceName || activeSpaceKey;

        const extraFetches = [];
        if (includeAttachments) {
          extraFetches.push(
            getPageAttachments({ ...confAuth, pageId: targetPageId, limit: 50 })
              .then(list => list.forEach(a => loadedAttachments.push({ ...a, pageId: pageObj.id, pageTitle: pageObj.title })))
              .catch(() => {})
          );
        }
        if (includeComments) {
          extraFetches.push(
            getPageComments({ ...confAuth, pageId: targetPageId, limit: 50 })
              .then(list => list.forEach(c => loadedComments.push({ ...c, pageId: pageObj.id, pageTitle: pageObj.title })))
              .catch(() => {})
          );
        }
        await Promise.all(extraFetches);

        if (includeChildren) {
          const children = await getChildPages({ ...confAuth, pageId: targetPageId, limit: 15 }).catch(() => []);
          for (const child of children) {
            try {
              const childPage = await getPageById({ ...confAuth, pageId: child.id, includeBody: true });
              childPage.labels = await getPageLabels({ ...confAuth, pageId: child.id }).catch(() => []);
              loadedPages.push(childPage);
            } catch {
              // Skip unreadable child pages cleanly
            }
          }
        }
      };

      if (rawInputs.length > 0) {
        for (const item of rawInputs) {
          try {
            const parsed = parseConfluenceInput(item);
            let targetId = parsed.pageId;
            const itemSpace = explicitSpaceKey || parsed.spaceKey;

            if (!targetId && parsed.title) {
              const matched = await findPageBySpaceAndTitle({
                ...confAuth,
                spaceKey: itemSpace,
                title: parsed.title
              });
              if (!matched) {
                throw new Error(`Page not found for title "${parsed.title}"${itemSpace ? ` in space "${itemSpace}"` : ''}.`);
              }
              targetId = matched.id;
            }

            if (targetId) {
              await loadSinglePageAndExtras(targetId);
            } else if (itemSpace) {
              const spacePages = await listSpacePages({ ...confAuth, spaceKey: itemSpace, limit: maxPages });
              for (const p of spacePages) {
                try {
                  const fullPage = await getPageById({ ...confAuth, pageId: p.id, includeBody: true });
                  fullPage.labels = await getPageLabels({ ...confAuth, pageId: p.id }).catch(() => []);
                  loadedPages.push(fullPage);
                  activeSpaceKey = fullPage.spaceKey || itemSpace;
                  activeSpaceName = fullPage.spaceName || activeSpaceKey;
                  if (includeAttachments) {
                    const atts = await getPageAttachments({ ...confAuth, pageId: p.id, limit: 20 }).catch(() => []);
                    atts.forEach(a => loadedAttachments.push({ ...a, pageId: fullPage.id, pageTitle: fullPage.title }));
                  }
                } catch {}
              }
            } else {
              throw new Error('Could not extract Page ID, title, or Space Key from input.');
            }
          } catch (itemErr) {
            failedInputs.push({ input: item, error: itemErr.message || 'Failed to load' });
          }
        }
      } else {
        const spacePages = await listSpacePages({ ...confAuth, spaceKey: explicitSpaceKey, limit: maxPages });
        for (const p of spacePages) {
          try {
            const fullPage = await getPageById({ ...confAuth, pageId: p.id, includeBody: true });
            fullPage.labels = await getPageLabels({ ...confAuth, pageId: p.id }).catch(() => []);
            loadedPages.push(fullPage);
            activeSpaceKey = fullPage.spaceKey || explicitSpaceKey;
            activeSpaceName = fullPage.spaceName || activeSpaceKey;

            if (includeAttachments) {
              const atts = await getPageAttachments({ ...confAuth, pageId: p.id, limit: 20 }).catch(() => []);
              atts.forEach(a => loadedAttachments.push({ ...a, pageId: fullPage.id, pageTitle: fullPage.title }));
            }
          } catch {
            // Skip unreadable pages cleanly
          }
        }
      }

      if (loadedPages.length === 0) {
        return send(res, 404, {
          error: failedInputs[0]?.error || 'No Confluence pages could be loaded from the provided input.',
          failedInputs
        });
      }

      const mergeResult = addConfluenceContext({
        mode: loadMode,
        spaceKey: activeSpaceKey,
        spaceName: activeSpaceName,
        rootPageId,
        rootPageTitle,
        pages: loadedPages,
        attachments: loadedAttachments,
        comments: loadedComments,
        append
      });

      return send(res, 200, {
        success: true,
        addedCount: mergeResult.addedCount,
        updatedCount: mergeResult.updatedCount,
        failedInputs,
        ...getConfluenceStatus(session)
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/confluence/remove'
    ) {
      const body = await readJson(req);
      const pageId = String(body?.pageId || '').trim();
      if (!pageId) {
        return send(res, 400, { error: 'pageId is required.' });
      }
      const resRemove = removeConfluencePage(pageId);
      return send(res, 200, {
        success: true,
        removed: resRemove.removed,
        ...getConfluenceStatus(session)
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/confluence/toggle'
    ) {
      const body = await readJson(req);
      const pageId = String(body?.pageId || '').trim();
      if (!pageId) {
        return send(res, 400, { error: 'pageId is required.' });
      }
      const resToggle = toggleConfluencePage(pageId, body?.enabled !== false);
      if (!resToggle.found) {
        return send(res, 404, { error: 'Confluence page not found in memory.' });
      }
      return send(res, 200, {
        success: true,
        ...getConfluenceStatus(session)
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/confluence/chat'
    ) {
      const body = await readJson(req);
      const question = (body?.question || '').trim();
      if (!question) {
        return send(res, 400, { error: 'Question is required.' });
      }

      const status = getConfluenceStatus(session);
      if (!status.loaded) {
        return send(res, 400, { error: 'Please load Confluence pages first.' });
      }
      if (!status.hasActivePages) {
        return send(res, 400, { error: 'All loaded Confluence pages are unchecked. Enable at least one page on the left.' });
      }

      const matches = searchConfluenceChunks(question, 10);
      if (matches.length === 0) {
        return send(res, 200, {
          answer: 'The answer was not found in the loaded Confluence pages.',
          sources: []
        });
      }

      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `
You are a Confluence Documentation Knowledge Assistant.

RULES:
1. Use ONLY the supplied Confluence page excerpts, comments, and attachment metadata.
2. Do NOT use outside knowledge or invent facts, decisions, dates, or owners.
3. Cite exact Confluence page titles and versions from the supplied excerpts whenever relevant.
4. You may summarize, organize, extract action items, and explain information present in the supplied excerpts.
5. If the answer is genuinely absent from the supplied excerpts, respond:
   "The answer was not found in the loaded Confluence pages."
6. Keep responses structured and concise using markdown headings and bullet points.
`
          },
          {
            role: 'user',
            content: `
Space: ${status.spaceName || status.spaceKey} (${status.spaceKey})
Loaded Pages: ${status.totalPages}

Question:
${question}

Confluence Excerpts:
${matches.map(m => `### ${m.title}\n${m.content}`).join('\n\n---\n\n')}
`
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        answer: aiResponse.content,
        sources: matches.map((chunk, index) => ({
          sourceId: index + 1,
          title: chunk.title,
          sourceType: chunk.sourceType,
          preview:
            chunk.content.length > 220
              ? chunk.content.slice(0, 220) + '...'
              : chunk.content
        }))
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/confluence/reset'
    ) {
      resetConfluenceContext();
      return send(res, 200, { success: true });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/program-project/load'
    ) {
      const b = await readJson(req);

      const selectedProgramProject = (b.programProject || '').trim();

      if (!selectedProgramProject) {
        return send(res, 400, {
          error: 'Program/Project is required.'
        });
      }

      const projectClause = `"Program/Project" = "${selectedProgramProject}"`;

      const finalJql = b.jql?.trim()
        ? `(${projectClause}) AND (${b.jql.trim()})`
        : projectClause;

      const PAGE_SIZE = 500;
      let startAt = 0;
      let total = 0;
      const issues = [];

      do {
        const data = await jiraFetch(
          '/rest/api/latest/search?' +
          new URLSearchParams({
            jql: finalJql,
            startAt: String(startAt),
            maxResults: String(PAGE_SIZE),
            fields: [
              'summary',
              'status',
              'issuetype',
              'priority',
              'labels',
              'components',
              'description',
              'customfield_15309',
              'customfield_10130',
              'customfield_11002',
              'customfield_10949',
              'customfield_18605'
            ].join(',')
          })
        );

        total = data.total || 0;
        const pageIssues = data.issues || [];
        if (pageIssues.length === 0) break;
        issues.push(...pageIssues);

        startAt += pageIssues.length;
        console.log(`[Program KB] Loaded ${issues.length}/${total} issues`);
        if (issues.length < total) {
          await sleep(250);
        }
      } while (issues.length < total);

      setProgramProjectContext({
        projectName: selectedProgramProject,
        issues
      });

      const analytics = buildJiraAnalytics(issues);
      programAnalyticsState = {
        projectName: selectedProgramProject,
        totalIssues: issues.length,
        jql: finalJql,
        loadedAt: new Date().toISOString(),
        loadedAtMs: Date.now(),
        rawIssues: issues,
        analytics
      };

      return send(res, 200, {
        success: true,
        projectName: selectedProgramProject,
        totalIssues: issues.length,
        jql: finalJql,
        analytics
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/program-project/search'
    ) {
      const body = await readJson(req);
      const question = (body.question || '').trim();

      if (!question) {
        return send(res, 400, {
          error: 'Question is required.'
        });
      }

      const matches = searchProgramProjectChunks(question, 10);

      return send(res, 200, {
        question,
        matchCount: matches.length,
        matches
      });
    }

    // Zero-API In-Memory Filter for Loaded Program KB (by Domain & Application)
    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/program-project/analytics')
    ) {
      if (!programAnalyticsState || !Array.isArray(programAnalyticsState.rawIssues)) {
        return send(res, 400, {
          error: 'Please load Program Knowledge first.'
        });
      }

      const parsedUrl = new URL(req.url, 'http://localhost');
      const domainFilter = (parsedUrl.searchParams.get('domain') || '').trim();
      const appFilter = (parsedUrl.searchParams.get('application') || '').trim();

      const filtered = filterIssuesByDomainApp(
        programAnalyticsState.rawIssues,
        domainFilter,
        appFilter
      );

      const fullAnalytics = programAnalyticsState.analytics || buildJiraAnalytics(programAnalyticsState.rawIssues);
      const filteredAnalytics = (!domainFilter && !appFilter)
        ? fullAnalytics
        : buildJiraAnalytics(filtered);

      return send(res, 200, {
        projectName: programAnalyticsState.projectName,
        totalProgramIssues: programAnalyticsState.rawIssues.length,
        filteredIssues: filtered.length,
        domain: domainFilter,
        application: appFilter,
        analytics: filteredAnalytics,
        fullApplicationHealth: fullAnalytics.applicationHealth || [],
        availableDomains: fullAnalytics.domains || [],
        availableApplications: fullAnalytics.applications || []
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/program-project/chat'
    ) {
      const body = await readJson(req);
      const question = (body.question || '').trim();
      const domainFilter = (body.domain || '').trim();
      const appFilter = (body.application || '').trim();

      if (!question) {
        return send(res, 400, {
          error: 'Question is required.'
        });
      }

      const status = getProgramProjectStatus();

      if (!status.loaded) {
        return send(res, 400, {
          error: 'Please load Program Knowledge first.'
        });
      }

      let matches = [];
      let scopeNote = '';
      if ((domainFilter || appFilter) && Array.isArray(programAnalyticsState?.rawIssues)) {
        const scopedIssues = filterIssuesByDomainApp(
          programAnalyticsState.rawIssues,
          domainFilter,
          appFilter
        );
        scopeNote = `Active Scope Filter: ${[
          domainFilter ? `Domain = "${domainFilter}"` : '',
          appFilter ? `Application = "${appFilter}"` : ''
        ].filter(Boolean).join(' | ')} (${scopedIssues.length} matching issues)\n\n`;
        matches = searchFilteredIssuesAsChunks(scopedIssues, question, 20);
      } else {
        matches = searchProgramProjectChunks(question, 20);
      }

      if (!matches.length) {
        return send(res, 200, {
          answer: (domainFilter || appFilter)
            ? `No matching issues were found for the active filter (${[domainFilter, appFilter].filter(Boolean).join(' / ')}).`
            : 'The answer was not found in the loaded Program/Project knowledge.'
        });
      }

      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `
You are a Program Knowledge Assistant.

RULES:

1. Use ONLY the supplied Jira issue excerpts.
2. Do NOT use outside knowledge.
3. Do NOT invent Jira facts.
4. You may summarize, group and explain information present in the supplied issues.
5. If the answer is not present in the supplied issues, respond exactly:

"The answer was not found in the loaded Program/Project knowledge."
`
          },
          {
            role: 'user',
            content: `${scopeNote}Question:
${question}

Jira Issue Excerpts:

${matches.join('\n\n---\n\n')}`
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        answer: aiResponse.content,
        sources: matches.map((chunk, index) => ({
          sourceId: index + 1,
          preview:
            chunk.length > 200
              ? chunk.slice(0, 200) + '...'
              : chunk
        }))
      });
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/document/status'
    ) {
      return send(res, 200, getMultiDocumentStatus());
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/reset'
    ) {
      resetDocuments();
      if (typeof resetDocumentContext === 'function') {
        try { resetDocumentContext(); } catch {}
      }

      return send(res, 200, {
        success: true,
        status: getMultiDocumentStatus()
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/remove'
    ) {
      const body = await readJson(req);
      const docId = String(body?.id || '').trim();
      if (!docId) {
        return send(res, 400, { error: 'Document id is required.' });
      }
      const result = removeDocument(docId);
      return send(res, 200, {
        success: true,
        ...result
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/toggle'
    ) {
      const body = await readJson(req);
      const docId = String(body?.id || '').trim();
      if (!docId) {
        return send(res, 400, { error: 'Document id is required.' });
      }
      const result = toggleDocument(docId, body?.enabled !== false);
      if (!result.found) {
        return send(res, 404, { error: 'Document not found.' });
      }
      return send(res, 200, {
        success: true,
        ...result
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/upload'
    ) {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      let fileName = '';
      let buffer = null;

      if (contentType.includes('application/octet-stream')) {
        const rawHeaderName = req.headers['x-file-name'] || '';
        try {
          fileName = decodeURIComponent(String(rawHeaderName)).trim();
        } catch {
          fileName = String(rawHeaderName).trim();
        }
        buffer = await readRawBody(req, 100 * 1024 * 1024);
      } else {
        const body = await readJson(req, 100 * 1024 * 1024);
        fileName = String(body?.fileName || '').trim();
        if (body?.content) {
          buffer = Buffer.from(body.content, 'base64');
        }
      }

      if (!fileName || !buffer || buffer.length === 0) {
        return send(res, 400, {
          error: 'fileName and file content are required'
        });
      }

      const fnHeader = Function.prototype.toString.call(extractTextFromDocument).slice(0, 220);
      let extractedText;
      if (/^\s*(?:async\s+)?function[^(]*\(\s*\{/.test(fnHeader) || /^\s*(?:async\s+)?\(\s*\{/.test(fnHeader)) {
        extractedText = await extractTextFromDocument({
          fileName,
          fileBuffer: buffer,
          buffer
        });
      } else {
        const paramMatch = fnHeader.match(/\(([^)]*)\)/);
        const params = paramMatch ? paramMatch[1].split(',').map(p => p.trim()) : [];
        if (params.length >= 2 && params[0].toLowerCase().includes('buf')) {
          extractedText = await extractTextFromDocument(buffer, fileName);
        } else if (params.length >= 2) {
          extractedText = await extractTextFromDocument(fileName, buffer);
        } else {
          extractedText = await extractTextFromDocument({
            fileName,
            fileBuffer: buffer,
            buffer
          });
        }
      }

      const added = addDocument({
        fileName,
        rawText: extractedText
      });

      return send(res, 200, {
        success: true,
        fileName,
        characters: String(extractedText || '').length,
        replaced: added.replaced,
        document: added.document,
        status: added.status
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/search'
    ) {
      const body = await readJson(req);

      if (!body?.question) {
        return send(res, 400, {
          error: 'question is required'
        });
      }

      const chunks = searchMultiDocumentChunks(body.question, { maxResults: 10 });

      return send(res, 200, {
        question: body.question,
        matchedChunks: chunks
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/chat'
    ) {
      const body = await readJson(req);
      const question = body?.question?.trim();

      if (!question) {
        return send(res, 400, {
          error: 'Question is required.'
        });
      }

      const documentStatus = getMultiDocumentStatus();

      if (!documentStatus.loaded) {
        return send(res, 400, {
          error: 'Please upload at least one document first.'
        });
      }

      if (!documentStatus.hasActiveDocuments) {
        return send(res, 400, {
          error: 'All uploaded documents are currently unchecked. Enable at least one document in the library.'
        });
      }

      const chunks = searchMultiDocumentChunks(question, { maxResults: 10 });

      if (!chunks || chunks.length === 0) {
        return send(res, 200, {
          answer: 'The answer was not found in the uploaded documents.',
          sources: []
        });
      }

      const activeNames = documentStatus.documents
        .filter(d => d.enabled)
        .map(d => d.fileName);

      const formattedExcerpts = chunks
        .map((c, idx) => `[Source ${idx + 1} | Document: ${c.fileName} | Chunk #${c.chunkIndex}]\n${c.text}`)
        .join('\n\n---\n\n');

      const response = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `
You are a Multi-Document Knowledge Assistant.
RULES:
1. Use ONLY the supplied document excerpts.
2. Do NOT use outside knowledge and do NOT invent facts.
3. Multiple documents may be loaded. ALWAYS cite the exact document filename when stating facts, summarizing, or comparing across documents.
4. You MAY summarize, compare, cross-check, group, or explain information present in the supplied excerpts.
5. Only respond with:
   "The answer was not found in the uploaded documents."
   when the excerpts genuinely contain no information related to the question.
6. Keep answers clear, structured, and concise using markdown headings and bullet points.
`
          },
          {
            role: 'user',
            content: `Active Documents (${activeNames.length}):
${activeNames.map(n => `- ${n}`).join('\n')}

Question:
${question}

Document Excerpts:
${formattedExcerpts}`
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        answer: response.content,
        sources: chunks.map((chunk, index) => ({
          chunkId: index + 1,
          docId: chunk.docId,
          fileName: chunk.fileName,
          chunkIndex: chunk.chunkIndex,
          title: `${chunk.fileName} (Chunk #${chunk.chunkIndex})`,
          preview:
            chunk.text.length > 220
              ? chunk.text.slice(0, 220) + '...'
              : chunk.text
        }))
      });
    }

    if (
      req.method === 'POST' &&
      req.url === '/api/document/coverage-analysis'
    ) {
      const documentStatus = getMultiDocumentStatus();

      if (!documentStatus.loaded || !documentStatus.hasActiveDocuments) {
        return send(res, 400, {
          error: 'Please upload and enable at least one document first.'
        });
      }

      const chunks = getBalancedChunksAcrossDocs(12);
      const activeNames = documentStatus.documents
        .filter(d => d.enabled)
        .map(d => d.fileName);

      const response = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: `
You are a QA Documentation Analyst.

Analyze the supplied document excerpts (which may span multiple uploaded documents).

Return:

## Document Purpose

## Key Areas Covered

## Important Information Identified

## Cross-Document Observations & Alignment (if multiple documents)

## Potential Gaps or Missing Information

Cite exact document filenames where applicable. Only use information present in the supplied excerpts. Do not invent facts.
`
          },
          {
            role: 'user',
            content: `Active Documents (${activeNames.length}):\n${activeNames.map(n => `- ${n}`).join('\n')}\n\n` +
              chunks.map(c => `[Document: ${c.fileName} | Chunk #${c.chunkIndex}]\n${c.text}`).join('\n\n---\n\n')
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        analysis: response.content
      });
    }

    if (
      req.method === 'GET' &&
      req.url.startsWith('/api/document/debug')
    ) {
      const parsedUrl = new URL(req.url, 'http://localhost');
      const docId = (parsedUrl.searchParams.get('docId') || '').trim();
      return send(res, 200, getMultiDocumentDebug(docId));
    }

    // Domain/Application Metadata API.
    // Reads Domain (customfield_10130) and
    // Application (customfield_11002)
    // from Jira test cases and returns
    // distinct values for dropdowns.
    if (
      req.method === 'GET' &&
      req.url === '/api/metadata'
    ) {
      if (!session) {
        return send(res, 400, {
          error: 'Connect to Jira first.'
        });
      }

      const metadata = await getDomainApplicationMetadata(
        jiraFetch,
        session
      );

      return send(res, 200, metadata);
    }

    // ======================================================
    // One-Click Application Workspace Profiles APIs
    // ======================================================
    if (req.method === 'GET' && req.url === '/api/profiles') {
      return send(res, 200, {
        profiles: listProfiles()
      });
    }

    if (req.method === 'POST' && req.url === '/api/profiles') {
      const body = await readJson(req);
      let profilePayload = body;

      if (body?.fromCurrentState) {
        profilePayload = buildProfileFromCurrentState({
          name: body.name,
          description: body.description || '',
          domain: body.domain || '',
          application: body.application || '',
          jiraContextState,
          programAnalyticsState,
          bitbucketStatus: getBitbucketStatus(session),
          confluenceStatus: getConfluenceStatus(session)
        });
      }

      const result = saveProfile(profilePayload);
      return send(res, 200, {
        success: true,
        ...result
      });
    }

    if (req.method === 'POST' && req.url === '/api/profiles/delete') {
      const body = await readJson(req);
      const id = String(body?.id || '').trim();
      if (!id) {
        return send(res, 400, { error: 'Profile id is required.' });
      }
      const result = deleteProfile(id);
      return send(res, 200, {
        success: true,
        ...result
      });
    }

    if (req.method === 'POST' && req.url === '/api/profiles/load') {
      if (!session) {
        return send(res, 401, { error: 'Connect to Jira first before loading a Workspace Profile.' });
      }

      const body = await readJson(req);
      const id = String(body?.id || '').trim();
      const profile = getProfileById(id);
      if (!profile) {
        return send(res, 404, { error: 'Workspace profile not found.' });
      }

      const steps = [];

      // 1. Load Jira (Program KB or Jira Context)
      if (profile.jira?.enabled && (profile.jira.programProject || profile.jira.jql)) {
        try {
          const isProgramMode = profile.jira.mode === 'program' && Boolean(profile.jira.programProject);
          const proj = profile.jira.programProject;
          const projectClause = proj ? `"Program/Project" = "${proj}"` : '';
          const baseJql = (profile.jira.jql || '').trim();
          const finalJql = projectClause
            ? (baseJql ? `(${projectClause}) AND (${baseJql})` : projectClause)
            : (baseJql || 'issuetype = "Test Cases"');

          const loadAll = isProgramMode || String(profile.jira.maxResults || '').toLowerCase() === 'all';
          const targetMax = loadAll ? Infinity : Math.max(Number(profile.jira.maxResults) || 200, 1);
          const fields = [
            'summary', 'description', 'status', 'labels', 'components', 'priority', 'issuetype',
            'customfield_15309', 'customfield_10130', 'customfield_11002', 'customfield_10949',
            'customfield_18605', 'customfield_18606', 'customfield_18607', 'customfield_18608'
          ].join(',');

          const PAGE_SIZE = 500;
          let startAt = 0;
          let total = 0;
          const issues = [];
          do {
            const remaining = loadAll ? PAGE_SIZE : Math.min(PAGE_SIZE, targetMax - issues.length);
            const data = await jiraFetch(
              `/rest/api/latest/search?jql=${encodeURIComponent(finalJql)}&startAt=${startAt}&maxResults=${remaining}&fields=${fields}`
            );
            total = data.total || 0;
            const pageIssues = data.issues || [];
            if (pageIssues.length === 0) break;
            issues.push(...pageIssues);
            startAt += pageIssues.length;
            if (issues.length < total && issues.length < targetMax) await sleep(250);
          } while (issues.length < total && issues.length < targetMax);

          const analytics = buildJiraAnalytics(issues);
          if (isProgramMode) {
            setProgramProjectContext({ projectName: proj, issues });
            programAnalyticsState = {
              projectName: proj,
              totalIssues: issues.length,
              jql: finalJql,
              loadedAt: new Date().toISOString(),
              loadedAtMs: Date.now(),
              rawIssues: issues,
              analytics
            };
            steps.push({ source: 'jira', status: 'ok', summary: `Program KB loaded: ${issues.length} issues (${proj})` });
          } else {
            jiraContextState = {
              loaded: true,
              loadedAt: new Date().toISOString(),
              domain: profile.domain || '',
              application: profile.application || '',
              programProject: proj || '',
              jql: finalJql,
              count: issues.length,
              total,
              context: makeContext(profile.domain, profile.application, issues, finalJql),
              analytics,
              issues: issues.map(i => ({
                key: i.key,
                summary: i.fields?.summary || '',
                status: i.fields?.status?.name || 'Unknown',
                priority: i.fields?.priority?.name || '',
                issuetype: i.fields?.issuetype?.name || 'Unknown',
                testPhase: text(i.fields?.customfield_10949),
                scenario: text(i.fields?.customfield_18605),
                components: (i.fields?.components || []).map(c => c.name).filter(Boolean),
                labels: i.fields?.labels || []
              }))
            };
            steps.push({ source: 'jira', status: 'ok', summary: `Jira Context loaded: ${issues.length} issues` });
          }
        } catch (err) {
          steps.push({ source: 'jira', status: 'error', summary: err.message || 'Jira load failed' });
        }
      } else {
        steps.push({ source: 'jira', status: 'skipped', summary: 'Not configured in profile' });
      }

      // 2. Load Bitbucket Repository
      if (profile.bitbucket?.enabled && profile.bitbucket.projectKey && profile.bitbucket.repoSlug) {
        const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
        if (!bitbucketBaseUrl) {
          steps.push({ source: 'bitbucket', status: 'error', summary: 'BITBUCKET_BASE_URL not configured in .env' });
        } else {
          try {
            const { projectKey, repoSlug, branch: requestedBranch, maxFiles } = profile.bitbucket;
            const bbAuth = {
              baseUrl: bitbucketBaseUrl,
              session,
              token: process.env.BITBUCKET_TOKEN,
              buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
            };
            const [details, branches, detectedDefault] = await Promise.all([
              getRepositoryDetails({ ...bbAuth, projectKey, repoSlug }),
              listBranches({ ...bbAuth, projectKey, repoSlug, limit: 25 }).catch(() => []),
              requestedBranch ? Promise.resolve(requestedBranch) : getDefaultBranch({ ...bbAuth, projectKey, repoSlug })
            ]);
            const activeBranch = requestedBranch || detectedDefault || branches.find(b => b.isDefault)?.name || branches[0]?.name || '';
            const [commits, pullRequests, allPaths] = await Promise.all([
              listCommits({ ...bbAuth, projectKey, repoSlug, branchName: activeBranch, limit: 25 }).catch(() => []),
              listPullRequests({ ...bbAuth, projectKey, repoSlug, state: 'ALL', limit: 25 }).catch(() => []),
              listFiles({ ...bbAuth, projectKey, repoSlug, branchName: activeBranch, maxFiles: 500 }).catch(() => [])
            ]);
            const selectedPaths = selectFilesForIndexing(allPaths, Math.min(Math.max(Number(maxFiles) || 30, 1), 80));
            const loadedFiles = [];
            for (const fp of selectedPaths) {
              try {
                const raw = await getRawFile({ ...bbAuth, projectKey, repoSlug, filePath: fp, branchName: activeBranch });
                loadedFiles.push({ path: fp, content: raw.length > 40000 ? raw.slice(0, 40000) + '\n\n[FILE TRUNCATED]' : raw });
              } catch {}
            }
            resetDiagramCache();
            setBitbucketContext({
              projectKey,
              repoSlug,
              repository: `${projectKey}/${repoSlug}`,
              branch: activeBranch,
              details,
              branches,
              commits,
              pullRequests,
              files: loadedFiles
            });
            steps.push({ source: 'bitbucket', status: 'ok', summary: `Loaded ${projectKey}/${repoSlug} (${loadedFiles.length} files)` });
          } catch (err) {
            steps.push({ source: 'bitbucket', status: 'error', summary: err.message || 'Bitbucket load failed' });
          }
        }
      } else {
        steps.push({ source: 'bitbucket', status: 'skipped', summary: 'Not configured in profile' });
      }

      // 3. Load Confluence Page(s) / Space
      if (profile.confluence?.enabled && ((profile.confluence.pageInputs || []).length > 0 || profile.confluence.spaceKey)) {
        const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
        if (!confluenceBaseUrl) {
          steps.push({ source: 'confluence', status: 'error', summary: 'CONFLUENCE_BASE_URL not configured in .env' });
        } else {
          try {
            const confAuth = {
              baseUrl: confluenceBaseUrl,
              session,
              token: process.env.CONFLUENCE_TOKEN,
              buildHeadersFn: typeof buildHeaders === 'function' ? buildHeaders : undefined
            };
            const loadedPages = [];
            const loadedAttachments = [];
            const loadedComments = [];
            const pageInputs = profile.confluence.pageInputs || [];
            const explicitSpace = profile.confluence.spaceKey || '';
            const includeChildren = profile.confluence.includeChildren !== false;
            const includeComments = profile.confluence.includeComments !== false;
            const includeAttachments = profile.confluence.includeAttachments !== false;
            const maxPages = Math.min(Math.max(Number(profile.confluence.maxPages) || 10, 1), 30);

            if (pageInputs.length > 0) {
              for (const item of pageInputs) {
                try {
                  const parsed = parseConfluenceInput(item);
                  let targetId = parsed.pageId;
                  const itemSpace = explicitSpace || parsed.spaceKey;
                  if (!targetId && parsed.title) {
                    const matched = await findPageBySpaceAndTitle({ ...confAuth, spaceKey: itemSpace, title: parsed.title });
                    if (matched) targetId = matched.id;
                  }
                  if (!targetId) continue;
                  const pObj = await getPageById({ ...confAuth, pageId: targetId, includeBody: true });
                  pObj.labels = await getPageLabels({ ...confAuth, pageId: targetId }).catch(() => []);
                  loadedPages.push(pObj);
                  if (includeAttachments) {
                    const atts = await getPageAttachments({ ...confAuth, pageId: targetId, limit: 30 }).catch(() => []);
                    atts.forEach(a => loadedAttachments.push({ ...a, pageId: pObj.id, pageTitle: pObj.title }));
                  }
                  if (includeComments) {
                    const coms = await getPageComments({ ...confAuth, pageId: targetId, limit: 30 }).catch(() => []);
                    coms.forEach(c => loadedComments.push({ ...c, pageId: pObj.id, pageTitle: pObj.title }));
                  }
                  if (includeChildren) {
                    const children = await getChildPages({ ...confAuth, pageId: targetId, limit: 10 }).catch(() => []);
                    for (const ch of children) {
                      try {
                        const chPage = await getPageById({ ...confAuth, pageId: ch.id, includeBody: true });
                        loadedPages.push(chPage);
                      } catch {}
                    }
                  }
                } catch {}
              }
            } else if (explicitSpace) {
              const spacePages = await listSpacePages({ ...confAuth, spaceKey: explicitSpace, limit: maxPages });
              for (const sp of spacePages) {
                try {
                  const full = await getPageById({ ...confAuth, pageId: sp.id, includeBody: true });
                  loadedPages.push(full);
                } catch {}
              }
            }

            if (loadedPages.length > 0) {
              addConfluenceContext({
                mode: pageInputs.length ? 'page' : 'space',
                spaceKey: loadedPages[0]?.spaceKey || explicitSpace,
                spaceName: loadedPages[0]?.spaceName || explicitSpace,
                rootPageId: loadedPages[0]?.id || '',
                rootPageTitle: loadedPages[0]?.title || '',
                pages: loadedPages,
                attachments: loadedAttachments,
                comments: loadedComments,
                append: false
              });
              steps.push({ source: 'confluence', status: 'ok', summary: `Loaded ${loadedPages.length} Confluence page(s)` });
            } else {
              steps.push({ source: 'confluence', status: 'error', summary: 'No matching Confluence pages loaded' });
            }
          } catch (err) {
            steps.push({ source: 'confluence', status: 'error', summary: err.message || 'Confluence load failed' });
          }
        }
      } else {
        steps.push({ source: 'confluence', status: 'skipped', summary: 'Not configured in profile' });
      }

      return send(res, 200, {
        success: true,
        profile,
        steps
      });
    }

    // ======================================================
    // New Joiner Onboarding / KT Pack Generator APIs
    // ======================================================
    if (req.method === 'POST' && req.url === '/api/onboarding/generate') {
      const body = await readJson(req);
      const result = await generateOnboardingPack({
        role: body?.role || 'general',
        focus: body?.focus || '',
        callInternalLlm,
        jiraContextState,
        programStatus: getProgramProjectStatus(),
        programAnalyticsState,
        searchProgramProjectChunks,
        bitbucketStatus: getBitbucketStatus(session),
        searchBitbucketChunks,
        confluenceStatus: getConfluenceStatus(session),
        searchConfluenceChunks,
        documentStatus: getMultiDocumentStatus(),
        getBalancedChunksAcrossDocs
      });
      return send(res, 200, result);
    }

    if (req.method === 'POST' && req.url === '/api/onboarding/quiz') {
      const body = await readJson(req);
      const result = await generateOnboardingQuiz({
        role: body?.role || 'general',
        callInternalLlm,
        jiraContextState,
        programStatus: getProgramProjectStatus(),
        programAnalyticsState,
        searchProgramProjectChunks,
        bitbucketStatus: getBitbucketStatus(session),
        searchBitbucketChunks,
        confluenceStatus: getConfluenceStatus(session),
        searchConfluenceChunks,
        documentStatus: getMultiDocumentStatus(),
        getBalancedChunksAcrossDocs
      });
      return send(res, 200, result);
    }

    // ======================================================
    // Unified Cross-Source Chat API ("Ask All Sources" Mode)
    // ======================================================
    if (
      req.method === 'POST' &&
      req.url === '/api/unified/chat'
    ) {
      const body = await readJson(req);
      const question = String(body?.question || '').trim();
      const requestedSources = Array.isArray(body?.sources) ? body.sources : null;

      if (!question) {
        return send(res, 400, {
          error: 'Question is required.'
        });
      }

      const unified = buildUnifiedContext({
        question,
        requestedSources,
        jiraContextState,
        programStatus: getProgramProjectStatus(),
        programAnalyticsState,
        searchProgramProjectChunks,
        bitbucketStatus: getBitbucketStatus(session),
        searchBitbucketChunks,
        confluenceStatus: getConfluenceStatus(session),
        searchConfluenceChunks,
        documentStatus: getMultiDocumentStatus(),
        searchMultiDocumentChunks
      });

      if (unified.activeSources.length === 0 || unified.excerpts.length === 0) {
        return send(res, 400, {
          error: 'No active knowledge sources are loaded yet. Load at least one source (Jira Context, Program KB, Bitbucket, Confluence, or Documents) first.'
        });
      }

      const aiResponse = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: buildUnifiedSystemPrompt(unified.activeSources)
          },
          {
            role: 'user',
            content: `CURRENT USER: ${session?.displayName || session?.username || 'Local User'}

QUESTION:
${question}

COMBINED KNOWLEDGE EXCERPTS:
${unified.promptContext}`
          }
        ],
        temperature: 0
      });

      return send(res, 200, {
        answer: aiResponse.content,
        content: aiResponse.content,
        model: aiResponse.model,
        processingTimeMs: aiResponse.processingTimeMs,
        activeSources: unified.activeSources,
        sources: unified.sources
      });
    }

    // AI Chat API
    if (
      req.method === 'POST' &&
      req.url === '/api/ai/chat'
    ) {
      const body = await readJson(req);
      const prompt = body.prompt?.trim();
      if (!prompt) {
        return send(res, 400, { error: 'Prompt is required' });
      }

      const jiraContext = body.jiraContext || jiraContextState?.context || '';
      const MAX_CONTEXT_LENGTH = 25000;
      const safeJiraContext =
        jiraContext.length > MAX_CONTEXT_LENGTH
          ? jiraContext.substring(0, MAX_CONTEXT_LENGTH) + '\n\n[CONTEXT TRUNCATED]'
          : jiraContext;

      if (!safeJiraContext || safeJiraContext.trim().length === 0) {
        return send(res, 200, {
          applied: true,
          content: 'Please load Jira context first by selecting a Domain/Application and clicking "Get Context".'
        });
      }

      const question = prompt.toLowerCase();
      const context = safeJiraContext.toLowerCase();
      const allowedBusinessKeywords = [
        'jira',
        'test',
        'testing',
        'testcase',
        'test case',
        'scenario',
        'sub scenario',
        'program',
        'project',
        'application',
        'domain',
        'automation',
        'qa',
        'quality',
        'playwright',
        'selenium',
        'api',
        'rest',
        'performance',
        'regression',
        'uat',
        'sit',
        'defect',
        'bug',
        'release',
        'deployment',
        'devops',
        'ci',
        'cd'
      ];

      const obviouslyUnrelatedPatterns = [
        'elon musk',
        'tesla',
        'spacex',
        'weather',
        'world cup',
        'cricket score',
        'football score',
        'recipe',
        'movie',
        'netflix',
        'celebrity',
        'actor',
        'singer',
        'function*',
        'python',
        'java',
        'typescript',
        'react',
        'angular',
        'correct this code',
        'fix this code',
        'write code'
      ];

      const matchesKnownBadPattern = obviouslyUnrelatedPatterns.some(
        x => question.includes(x)
      );

      const matchesAllowedKeyword = allowedBusinessKeywords.some(
        x => question.includes(x)
      );

      const matchesContext = question
        .split(/\s+/)
        .filter(x => x.length > 3)
        .some(x => context.includes(x.toLowerCase()));

      const isClearlyOutsideScope =
        matchesKnownBadPattern ||
        (!matchesAllowedKeyword && !matchesContext);

      if (isClearlyOutsideScope) {
        return send(res, 200, {
          applied: true,
          content: 'This question is outside the scope of the loaded Jira context and application knowledge. Please ask questions related to the loaded application, domain, program/project, scenarios or Jira test cases.'
        });
      }

      const result = await callInternalLlm({
        messages: [
          {
            role: 'system',
            content: buildJiraAssistantPrompt({
              displayName: session?.displayName,
              username: session?.username
            })
          },
          {
            role: 'user',
            content: `
CURRENT USER NAME:
${session?.displayName || ''}

CURRENT LOGIN ID:
${session?.username || ''}

QUESTION:
${prompt}

JIRA CONTEXT:
${safeJiraContext}
`
          }
        ]
      });

      return send(res, 200, {
        applied: true,
        content: result.content,
        model: result.model,
        processingTimeMs: result.processingTimeMs
      });
    }

    // Reset in-memory Jira context summary
    if (req.method === 'POST' && req.url === '/api/context/reset') {
      jiraContextState = null;
      return send(res, 200, { success: true });
    }

    // Jira Knowledge Context API.
    // Executes the supplied JQL query against Jira (with pagination support, including "all").
    // When a Program/Project is selected without an explicit JQL filter, loads ALL Jira issue types.
    // Used by the "Get Context" button in the UI.
    if (req.method === 'POST' && req.url === '/api/context') {
      const b = await readJson(req);
      const loadAll = String(b.maxResults || '').trim().toLowerCase() === 'all';
      const targetMax = loadAll ? Infinity : Math.max(Number(b.maxResults) || 50, 1);
      const selectedProgramProject = (b.programProject || '').trim();

      let jql = (b.jql || '').trim();
      // Only default to "Test Cases" when no Program/Project is selected
      if (!jql && !selectedProgramProject) {
        jql = 'issuetype = "Test Cases"';
      }

      // Optional mapping convention: application/domain are added only when placeholders are used in JQL.
      jql = jql
        .replaceAll('{{DOMAIN}}', b.domain || '')
        .replaceAll('{{APPLICATION}}', b.application || '');

      if (selectedProgramProject) {
        const projectClause = `"Program/Project" = "${selectedProgramProject}"`;
        jql = jql.trim()
          ? `(${projectClause}) AND (${jql})`
          : projectClause;
      }

      const fields = [
        'summary',
        'description',
        'status',
        'labels',
        'components',
        'priority',
        'issuetype',
        'customfield_15309', // Program/Project
        'customfield_10130', // Domain
        'customfield_11002', // Application
        'customfield_10949', // Test Phase
        'customfield_18605', // Scenario
        'customfield_18606', // Scenario ID
        'customfield_18607', // Sub Scenario
        'customfield_18608'  // Sub Scenario ID
      ].join(',');

      // Reuse recently loaded Program KB issues if JQL matches (avoids duplicate Jira calls & rate limits)
      const CACHE_TTL_MS = 5 * 60 * 1000;
      const canReuseProgramCache =
        programAnalyticsState &&
        Array.isArray(programAnalyticsState.rawIssues) &&
        programAnalyticsState.jql === jql &&
        Date.now() - (programAnalyticsState.loadedAtMs || 0) < CACHE_TTL_MS;

      let total = 0;
      let issues = [];

      if (canReuseProgramCache) {
        total = programAnalyticsState.rawIssues.length;
        issues = loadAll
          ? programAnalyticsState.rawIssues.slice()
          : programAnalyticsState.rawIssues.slice(0, targetMax);
        console.log(`[Jira Context] Reused ${issues.length}/${total} cached Program KB issues (0 Jira API calls)`);
      } else {
        // Paginated Jira Search API — uses 500/page with a polite throttle to avoid Jira 429 rate limits.
        const PAGE_SIZE = 500;
        let startAt = 0;

        do {
          const remaining = loadAll ? PAGE_SIZE : Math.min(PAGE_SIZE, targetMax - issues.length);
          const data = await jiraFetch(
            `/rest/api/latest/search?jql=${encodeURIComponent(jql)}&startAt=${startAt}&maxResults=${remaining}&fields=${fields}`
          );
          total = data.total || 0;
          const pageIssues = data.issues || [];
          if (pageIssues.length === 0) break;

          issues.push(...pageIssues);
          startAt += pageIssues.length;
          console.log(`[Jira Context] Loaded ${issues.length}/${total} issues`);
          if (issues.length < total && issues.length < targetMax) {
            await sleep(250);
          }
        } while (issues.length < total && issues.length < targetMax);
      }

      const analytics = buildJiraAnalytics(issues);
      const contextText = makeContext(b.domain, b.application, issues, jql);

      const mappedIssues = issues.map(i => ({
        key: i.key,
        summary: i.fields?.summary || '',
        status: i.fields?.status?.name || 'Unknown',
        priority: i.fields?.priority?.name || '',
        issuetype: i.fields?.issuetype?.name || 'Unknown',
        testPhase: text(i.fields?.customfield_10949),
        scenario: text(i.fields?.customfield_18605),
        components: (i.fields?.components || []).map(c => c.name).filter(Boolean),
        labels: i.fields?.labels || []
      }));

      const payload = {
        loaded: true,
        loadedAt: new Date().toISOString(),
        domain: b.domain,
        application: b.application,
        programProject: selectedProgramProject,
        jql,
        count: issues.length,
        total,
        analytics,
        context: contextText,
        issues: mappedIssues
      };

      jiraContextState = payload;

      return send(res, 200, payload);
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/fields'
    ) {
      const data = await jiraFetch('/rest/api/latest/field');
      return send(res, 200, data);
    }

    if (
      req.method === 'GET' &&
      req.url === '/api/domain-options'
    ) {
      const data = await jiraFetch(
        '/rest/api/latest/customFields/10130/options' +
        '?maxResults=1000' +
        '&useAllContexts=true' +
        '&sortByOptionName=true'
      );
      return send(res, 200, data);
    }

    // Jira DNS Diagnostic API.
    // Verifies that the Jira hostname can be resolved
    // from the local machine.
    // Useful for troubleshooting network and VPN issues.
    if (req.method === 'GET' && req.url === '/api/testdns') {
      try {
        const host = new URL(session.baseUrl).hostname;
        const result = await dns.lookup(host);
        return send(res, 200, {
          host,
          address: result.address,
          family: result.family
        });
      } catch (e) {
        return send(res, 500, {
          error: e.message
        });
      }
    }

    // Jira Project API.
    // Retrieves Jira project information by project key.
    // Intended for future Project -> Version -> Cycle -> Folder navigation.
    if (req.method === 'GET' && req.url.startsWith('/api/project')) {
      const url = new URL(req.url, 'http://localhost');
      const projectKey = url.searchParams.get('key');
      const project = await jiraFetch(`/rest/api/latest/project/${projectKey}`);
      return send(res, 200, project);
    }

    // Health Check API.
    // Used by the UI or monitoring tools to verify
    // server availability and Jira connection status.
    if (req.method === 'GET' && req.url === '/api/health') {
      return send(res, 200, { ok: true, connected: !!session });
    }

    send(res, 404, { error: 'Not found' });
  } catch (e) {
    logError('HTTP-ERR', `[${requestId}] Unhandled error on ${req.method} ${req.url}`, {
      statusCode: e.statusCode || 500,
      error: e.message || 'Unexpected error'
    });
    send(res, e.statusCode || 500, { error: e.message || 'Unexpected error' });
  }
});

server.on('error', err => {
  logServerDown({ reason: 'server-error', error: err });
});

server.listen(PORT, 'localhost', () => {
  logServerUp({ port: PORT, host: 'localhost' });
});

function handleGracefulShutdown(signal) {
  logServerDown({ reason: 'signal', signal });
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGHUP', () => handleGracefulShutdown('SIGHUP'));

process.on('uncaughtException', err => {
  logServerDown({ reason: 'uncaughtException', error: err });
  process.exit(1);
});

process.on('unhandledRejection', reason => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  logError('PROCESS', 'Unhandled Promise Rejection', { error: err.stack || err.message });
});

process.on('exit', code => {
  logServerDown({ reason: `process-exit(${code})` });
});
