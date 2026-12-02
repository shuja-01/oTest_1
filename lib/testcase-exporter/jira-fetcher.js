const { jiraFetch } = require('../server/state');
const {
  getJiraSearchFields,
  extractNormalizedIssueFields
} = require('../jira-field-mapping');

function stripTrailingOrderBy(jql) {
  return String(jql || '').replace(/\s+order\s+by\s+[\s\S]*$/i, '').trim();
}

function buildSearchFieldsList() {
  const extra = ['project', 'assignee', 'reporter', 'created', 'updated'];
  return Array.from(new Set([...getJiraSearchFields(), ...extra]));
}

async function runJiraSearchPage({ jql, startAt, maxResults, fields }) {
  try {
    return await jiraFetch('/rest/api/latest/search', {
      method: 'POST',
      silent: true,
      body: JSON.stringify({ jql, startAt, maxResults, fields })
    });
  } catch (err) {
    if (err.statusCode === 429) throw err;
    const qs = new URLSearchParams({
      jql,
      startAt: String(startAt),
      maxResults: String(maxResults),
      fields: fields.join(',')
    });
    return await jiraFetch(`/rest/api/latest/search?${qs.toString()}`, { silent: true });
  }
}

function mapRawIssueToRecord(issue) {
  const f = issue?.fields || {};
  const n = extractNormalizedIssueFields(issue);
  const fixVersionIds = (f.fixVersions || [])
    .map(v => (v && v.id ? String(v.id) : ''))
    .filter(Boolean);

  return {
    issueId: String(issue?.id || ''),
    key: n.key,
    projectId: String(f.project?.id || ''),
    projectKey: String(f.project?.key || ''),
    projectName: String(f.project?.name || ''),
    issueType: n.issueType,
    status: n.status,
    priority: n.priority,
    resolution: n.resolution,
    summary: n.summary,
    description: n.description,
    assignee: f.assignee?.displayName || f.assignee?.name || '',
    reporter: f.reporter?.displayName || f.reporter?.name || '',
    created: f.created || '',
    updated: f.updated || '',
    programProject: n.programProject,
    domain: n.domain,
    application: n.application,
    country: n.country,
    testPhase: n.testPhase,
    platform: n.platform,
    testCaseId: n.testCaseId,
    scenarioId: n.scenarioId,
    scenarioDescription: n.scenarioDescription,
    subScenarioId: n.subScenarioId,
    subScenarioDescription: n.subScenarioDescription,
    fsSetName: n.fsSetName,
    fsReference: n.fsReference,
    osType: n.osType,
    browser: n.browser,
    positiveNegative: n.positiveNegative,
    testExecutionType: n.testExecutionType,
    automationReference: n.automationReference,
    automationStatus: n.automationStatus,
    automationTool: n.automationTool,
    testComplexity: n.testComplexity,
    testType: n.testType,
    components: n.components,
    labels: n.labels,
    fixVersions: n.fixVersions,
    fixVersionIds,
    linkedIssues: n.linkedIssues,
    cycleName: '',
    executionStatus: '',
    stepSource: 'pending',
    steps: []
  };
}

module.exports = {
  stripTrailingOrderBy,
  buildSearchFieldsList,
  runJiraSearchPage,
  mapRawIssueToRecord
};
