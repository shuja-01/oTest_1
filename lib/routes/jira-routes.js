const dns = require('dns').promises;
const { URL } = require('url');
const { send, readJson, cleanBase, sleep } = require('../server/http-helpers');
const {
  getSession,
  setSession,
  getMetadataCache,
  setMetadataCache,
  getJiraContextState,
  setJiraContextState,
  getProgramAnalyticsState,
  jiraFetch
} = require('../server/state');
const {
  text,
  makeContext,
  buildJiraAnalytics
} = require('../server/jira-analytics');
const { getDomainApplicationMetadata } = require('../metadata-service');
const { getProgramProjectStatus } = require('../program-project-service');
const { getBitbucketStatus } = require('../bitbucket-service');
const { getConfluenceStatus } = require('../confluence-service');
const { getMultiDocumentStatus } = require('../multi-document-store');

const JIRA_CONTEXT_FIELDS = [
  'summary',
  'description',
  'status',
  'labels',
  'components',
  'priority',
  'issuetype',
  'customfield_15309',
  'customfield_10130',
  'customfield_11002',
  'customfield_10949',
  'customfield_18605',
  'customfield_18606',
  'customfield_18607',
  'customfield_18608'
].join(',');

function mapJiraIssue(i) {
  return {
    key: i.key,
    summary: i.fields?.summary || '',
    status: i.fields?.status?.name || 'Unknown',
    priority: i.fields?.priority?.name || '',
    issuetype: i.fields?.issuetype?.name || 'Unknown',
    testPhase: text(i.fields?.customfield_10949),
    scenario: text(i.fields?.customfield_18605),
    components: (i.fields?.components || []).map(c => c.name).filter(Boolean),
    labels: i.fields?.labels || []
  };
}

async function handleJiraRoutes(req, res) {
  const session = getSession();

  if (req.method === 'GET' && req.url === '/api/dashboard/summary') {
    const programAnalyticsState = getProgramAnalyticsState();
    send(res, 200, {
      connected: Boolean(session),
      defaultJiraUrl: (process.env.JIRA_BASE_URL || '').trim(),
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
      jira: getJiraContextState(),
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
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/connect') {
    const b = await readJson(req);
    if (!b.baseUrl || !b.username || !b.secret) {
      send(res, 400, { error: 'Jira URL, login ID, and password/token are required' });
      return true;
    }
    const candidate = {
      baseUrl: cleanBase(b.baseUrl),
      username: b.username,
      secret: b.secret,
      authType: b.authType || 'basic'
    };
    setSession(candidate);

    console.log('==================================');
    console.log('Jira URL:', candidate.baseUrl);
    console.log('Username:', candidate.username);
    console.log('Auth Type:', candidate.authType);
    console.log('==================================');

    try {
      let me;
      try {
        me = await jiraFetch('/rest/api/latest/myself');
      } catch {
        me = await jiraFetch('/rest/api/3/myself');
      }
      candidate.username = me.name || me.emailAddress || candidate.username;
      candidate.displayName = me.displayName || candidate.username;

      send(res, 200, {
        connected: true,
        username: candidate.username,
        displayName: candidate.displayName
      });
      return true;
    } catch (e) {
      setSession(null);
      throw e;
    }
  }

  if (req.method === 'GET' && req.url.startsWith('/api/metadata')) {
    if (!session) {
      send(res, 400, { error: 'Connect to Jira first.' });
      return true;
    }
    const forceRefresh = req.url.includes('refresh=1');
    const cached = getMetadataCache();
    if (!forceRefresh && cached) {
      send(res, 200, cached);
      return true;
    }
    const metadata = await getDomainApplicationMetadata(jiraFetch, session);
    setMetadataCache(metadata);
    send(res, 200, metadata);
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/context/reset') {
    setJiraContextState(null);
    send(res, 200, { success: true });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/context') {
    const b = await readJson(req);
    const loadAll = String(b.maxResults || '').trim().toLowerCase() === 'all';
    const targetMax = loadAll ? Infinity : Math.max(Number(b.maxResults) || 50, 1);
    const selectedProgramProject = (b.programProject || '').trim();

    let jql = (b.jql || '').trim();
    if (!jql && !selectedProgramProject) {
      jql = 'issuetype = "Test Cases"';
    }

    jql = jql
      .replaceAll('{{DOMAIN}}', b.domain || '')
      .replaceAll('{{APPLICATION}}', b.application || '');

    if (selectedProgramProject) {
      const projectClause = `"Program/Project" = "${selectedProgramProject}"`;
      jql = jql.trim()
        ? `(${projectClause}) AND (${jql})`
        : projectClause;
    }

    const programAnalyticsState = getProgramAnalyticsState();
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
      const PAGE_SIZE = 500;
      let startAt = 0;

      do {
        const remaining = loadAll ? PAGE_SIZE : Math.min(PAGE_SIZE, targetMax - issues.length);
        const data = await jiraFetch(
          `/rest/api/latest/search?jql=${encodeURIComponent(jql)}&startAt=${startAt}&maxResults=${remaining}&fields=${JIRA_CONTEXT_FIELDS}`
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
    const detectedDomains = (analytics.domains || []).filter(Boolean);
    const loadedApps = (analytics.applicationHealth || []).filter(
      r => r.application && r.application !== 'Unspecified Application'
    );
    const resolvedDomain = detectedDomains[0] || b.domain || '';
    const resolvedApplication = loadedApps.length === 1
      ? loadedApps[0].application
      : (loadedApps.length > 1 ? '' : (b.application || ''));

    const contextText = makeContext(resolvedDomain, resolvedApplication, issues, jql);

    const payload = {
      loaded: true,
      loadedAt: new Date().toISOString(),
      domain: resolvedDomain,
      application: resolvedApplication,
      programProject: selectedProgramProject,
      jql,
      count: issues.length,
      total,
      analytics,
      context: contextText,
      issues: issues.map(mapJiraIssue)
    };

    setJiraContextState(payload);
    send(res, 200, payload);
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/fields') {
    const data = await jiraFetch('/rest/api/latest/field');
    send(res, 200, data);
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/domain-options') {
    const data = await jiraFetch(
      '/rest/api/latest/customFields/10130/options' +
      '?maxResults=1000' +
      '&useAllContexts=true' +
      '&sortByOptionName=true'
    );
    send(res, 200, data);
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/testdns') {
    try {
      const host = new URL(session.baseUrl).hostname;
      const result = await dns.lookup(host);
      send(res, 200, {
        host,
        address: result.address,
        family: result.family
      });
    } catch (e) {
      send(res, 500, { error: e.message });
    }
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/project')) {
    const url = new URL(req.url, 'http://localhost');
    const projectKey = url.searchParams.get('key');
    const project = await jiraFetch(`/rest/api/latest/project/${projectKey}`);
    send(res, 200, project);
    return true;
  }

  if (req.method === 'GET' && req.url === '/api/health') {
    send(res, 200, { ok: true, connected: !!session });
    return true;
  }

  return false;
}

module.exports = {
  handleJiraRoutes,
  JIRA_CONTEXT_FIELDS,
  mapJiraIssue
};
