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
    if (phase) testPhaseDistribution[phase] = (testPhaseDistribution[phase] || 0) + 1;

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

module.exports = {
  text,
  makeContext,
  isClosedStatus,
  buildJiraAnalytics,
  filterIssuesByDomainApp,
  searchFilteredIssuesAsChunks
};
