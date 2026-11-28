const { send, readJson, sleep } = require('../server/http-helpers');
const {
  getSession,
  getJiraContextState,
  setJiraContextState,
  getProgramAnalyticsState,
  setProgramAnalyticsState,
  jiraFetch
} = require('../server/state');
const { makeContext, buildJiraAnalytics } = require('../server/jira-analytics');
const { setProgramProjectContext } = require('../program-project-service');
const { getBitbucketStatus } = require('../bitbucket-service');
const { getConfluenceStatus } = require('../confluence-service');
const { loadMultipleBitbucketRepositories } = require('../bitbucket/loader');
const { loadConfluenceSources } = require('../confluence/loader');
const { JIRA_CONTEXT_FIELDS, mapJiraIssue } = require('./jira-routes');
const {
  listProfiles,
  getProfileById,
  saveProfile,
  deleteProfile,
  buildProfileFromCurrentState
} = require('../workspace-profile-service');

async function loadJiraFromProfile(profile) {
  const isProgramMode = profile.jira.mode === 'program' && Boolean(profile.jira.programProject);
  const proj = profile.jira.programProject;
  const projectClause = proj ? `"Program/Project" = "${proj}"` : '';
  const baseJql = (profile.jira.jql || '').trim();
  const finalJql = projectClause
    ? (baseJql ? `(${projectClause}) AND (${baseJql})` : projectClause)
    : (baseJql || 'issuetype = "Test Cases"');

  const loadAll = isProgramMode || String(profile.jira.maxResults || '').toLowerCase() === 'all';
  const targetMax = loadAll ? Infinity : Math.max(Number(profile.jira.maxResults) || 200, 1);

  const PAGE_SIZE = 500;
  let startAt = 0;
  let total = 0;
  const issues = [];
  do {
    const remaining = loadAll ? PAGE_SIZE : Math.min(PAGE_SIZE, targetMax - issues.length);
    const data = await jiraFetch(
      `/rest/api/latest/search?jql=${encodeURIComponent(finalJql)}&startAt=${startAt}&maxResults=${remaining}&fields=${JIRA_CONTEXT_FIELDS}`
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
    setProgramAnalyticsState({
      projectName: proj,
      totalIssues: issues.length,
      jql: finalJql,
      loadedAt: new Date().toISOString(),
      loadedAtMs: Date.now(),
      rawIssues: issues,
      analytics
    });
    return { source: 'jira', status: 'ok', summary: `Program KB loaded: ${issues.length} issues (${proj})` };
  }

  setJiraContextState({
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
    issues: issues.map(mapJiraIssue)
  });
  return { source: 'jira', status: 'ok', summary: `Jira Context loaded: ${issues.length} issues` };
}

async function handleProfileRoutes(req, res) {
  const session = getSession();

  if (req.method === 'GET' && req.url === '/api/profiles') {
    send(res, 200, { profiles: listProfiles() });
    return true;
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
        jiraContextState: getJiraContextState(),
        programAnalyticsState: getProgramAnalyticsState(),
        bitbucketStatus: getBitbucketStatus(session),
        confluenceStatus: getConfluenceStatus(session)
      });
    }

    const result = saveProfile(profilePayload);
    send(res, 200, { success: true, ...result });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/profiles/delete') {
    const body = await readJson(req);
    const id = String(body?.id || '').trim();
    if (!id) {
      send(res, 400, { error: 'Profile id is required.' });
      return true;
    }
    const result = deleteProfile(id);
    send(res, 200, { success: true, ...result });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/profiles/load') {
    if (!session) {
      send(res, 401, { error: 'Connect to Jira first before loading a Workspace Profile.' });
      return true;
    }

    const body = await readJson(req);
    const id = String(body?.id || '').trim();
    const profile = getProfileById(id);
    if (!profile) {
      send(res, 404, { error: 'Workspace profile not found.' });
      return true;
    }

    const steps = [];

    if (profile.jira?.enabled && (profile.jira.programProject || profile.jira.jql)) {
      try {
        steps.push(await loadJiraFromProfile(profile));
      } catch (err) {
        steps.push({ source: 'jira', status: 'error', summary: err.message || 'Jira load failed' });
      }
    } else {
      steps.push({ source: 'jira', status: 'skipped', summary: 'Not configured in profile' });
    }

    const profileRepos = Array.isArray(profile.bitbucket?.repositories) && profile.bitbucket.repositories.length > 0
      ? profile.bitbucket.repositories
      : (profile.bitbucket?.projectKey && profile.bitbucket?.repoSlug ? [profile.bitbucket] : []);

    if (profile.bitbucket?.enabled && profileRepos.length > 0) {
      const bitbucketBaseUrl = (process.env.BITBUCKET_BASE_URL || '').trim();
      if (!bitbucketBaseUrl) {
        steps.push({ source: 'bitbucket', status: 'error', summary: 'BITBUCKET_BASE_URL not configured in .env' });
      } else {
        try {
          const { loaded, errors } = await loadMultipleBitbucketRepositories({
            session,
            defaultBaseUrl: bitbucketBaseUrl,
            repos: profileRepos,
            maxFiles: profile.bitbucket.maxFiles || 30,
            append: false
          });
          if (loaded.length > 0) {
            const totalFiles = loaded.reduce((s, r) => s + r.totalFiles, 0);
            const names = loaded.map(r => r.repository).join(', ');
            steps.push({ source: 'bitbucket', status: 'ok', summary: `Loaded ${loaded.length} repo(s): ${names} (${totalFiles} files)` });
          } else {
            steps.push({ source: 'bitbucket', status: 'error', summary: errors[0]?.error || 'Bitbucket load failed' });
          }
        } catch (err) {
          steps.push({ source: 'bitbucket', status: 'error', summary: err.message || 'Bitbucket load failed' });
        }
      }
    } else {
      steps.push({ source: 'bitbucket', status: 'skipped', summary: 'Not configured in profile' });
    }

    if (profile.confluence?.enabled && ((profile.confluence.pageInputs || []).length > 0 || profile.confluence.spaceKey)) {
      const confluenceBaseUrl = (process.env.CONFLUENCE_BASE_URL || '').trim();
      if (!confluenceBaseUrl) {
        steps.push({ source: 'confluence', status: 'error', summary: 'CONFLUENCE_BASE_URL not configured in .env' });
      } else {
        try {
          const { loadedPages } = await loadConfluenceSources({
            session,
            confluenceBaseUrl,
            rawInputs: profile.confluence.pageInputs || [],
            explicitSpaceKey: profile.confluence.spaceKey || '',
            includeChildren: profile.confluence.includeChildren !== false,
            includeComments: profile.confluence.includeComments !== false,
            includeAttachments: profile.confluence.includeAttachments !== false,
            maxPages: Math.min(Math.max(Number(profile.confluence.maxPages) || 10, 1), 30),
            childLimit: 10,
            extraLimit: 30,
            append: false
          });
          if (loadedPages.length > 0) {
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

    send(res, 200, { success: true, profile, steps });
    return true;
  }

  return false;
}

module.exports = {
  handleProfileRoutes
};
