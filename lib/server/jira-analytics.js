const {
  extractFieldText,
  extractNormalizedIssueFields,
  isDefectIssueType,
  isTestCaseIssueType,
  isStoryIssueType
} = require('../jira-field-mapping');

function text(v) {
  return extractFieldText(v);
}

function isClosedStatus(statusName) {
  return /\b(closed|done|resolved|rejected|cancelled|canceled|verified|fixed|completed|pass|passed)\b/i.test(String(statusName || ''));
}

function formatRichIssueChunk(issue, { maxDescChars = 500 } = {}) {
  const n = extractNormalizedIssueFields(issue);
  const desc = n.description ? n.description.slice(0, maxDescChars) : '';

  const lines = [
    `Issue Key: ${n.key}`,
    `Issue Type: ${n.issueType} | Status: ${n.status}${n.priority ? ` | Priority: ${n.priority}` : ''}${n.resolution ? ` | Resolution: ${n.resolution}` : ''}`,
    `Summary: ${n.summary}`,
    n.programProject ? `Program/Project: ${n.programProject}` : '',
    (n.domain || n.application) ? `Domain: ${n.domain || '-'} | Application: ${n.application || '-'}` : ''
  ];

  if (n.isDefect) {
    const defectMeta = [
      n.defectSeverity ? `Defect Severity: ${n.defectSeverity}` : '',
      n.testEnvironment ? `Test Environment: ${n.testEnvironment}` : '',
      n.testPhase ? `Test Phase: ${n.testPhase}` : '',
      n.platform ? `Platform: ${n.platform}` : '',
      n.country ? `Country: ${n.country}` : ''
    ].filter(Boolean).join(' | ');
    if (defectMeta) lines.push(defectMeta);
    if (n.fixVersions.length) lines.push(`Fix Version/s: ${n.fixVersions.join(', ')}`);
  } else {
    const testMeta = [
      n.testCaseId ? `Test Case ID: ${n.testCaseId}` : '',
      n.testPhase ? `Test Phase: ${n.testPhase}` : '',
      n.testType ? `Test Type: ${n.testType}` : '',
      n.positiveNegative ? `Positive/Negative: ${n.positiveNegative}` : '',
      n.platform ? `Platform: ${n.platform}` : '',
      n.osType ? `OS: ${n.osType}` : '',
      n.browser ? `Browser: ${n.browser}` : '',
      n.country ? `Country: ${n.country}` : ''
    ].filter(Boolean).join(' | ');
    if (testMeta) lines.push(testMeta);

    if (n.scenarioId || n.scenarioDescription) {
      lines.push(`Scenario: ${[n.scenarioId, n.scenarioDescription].filter(Boolean).join(' - ')}`);
    }
    if (n.subScenarioId || n.subScenarioDescription) {
      lines.push(`Sub-Scenario: ${[n.subScenarioId, n.subScenarioDescription].filter(Boolean).join(' - ')}`);
    }
    if (n.fsReference || n.fsSetName) {
      lines.push(`FS Reference: ${[n.fsReference, n.fsSetName].filter(Boolean).join(' | ')}`);
    }
    if (n.automationStatus || n.automationTool || n.automationReference) {
      lines.push(`Automation: ${[n.automationStatus, n.automationTool, n.automationReference].filter(Boolean).join(' | ')}`);
    }
  }

  if (n.linkedIssues.length) {
    lines.push(`Linked Issues: ${n.linkedIssues.join('; ')}`);
  }
  if (n.components.length) {
    lines.push(`Components: ${n.components.join(', ')}`);
  }
  if (n.labels.length) {
    lines.push(`Labels: ${n.labels.join(', ')}`);
  }
  if (desc) {
    lines.push(`Description: ${desc}`);
  }

  return lines.filter(Boolean).join('\n');
}

function buildJiraAnalytics(issues) {
  const issueTypeDistribution = {};
  const statusDistribution = {};
  const priorityDistribution = {};
  const testPhaseDistribution = {};
  const defectSeverityDistribution = {};
  const defectEnvironmentDistribution = {};
  const defectPhaseDistribution = {};
  const defectPlatformDistribution = {};
  const defectCountryDistribution = {};
  let totalDefects = 0;
  let openDefects = 0;
  let closedDefects = 0;

  const scenarioSet = new Set();
  const componentSet = new Set();
  const labelSet = new Set();
  const domainSet = new Set();
  const appSet = new Set();
  const appMap = new Map();

  (issues || []).forEach(issue => {
    const n = extractNormalizedIssueFields(issue);
    const issueType = n.issueType || 'Unknown';
    issueTypeDistribution[issueType] = (issueTypeDistribution[issueType] || 0) + 1;

    const status = n.status || 'Unknown';
    statusDistribution[status] = (statusDistribution[status] || 0) + 1;

    const priority = n.priority || 'Unspecified';
    priorityDistribution[priority] = (priorityDistribution[priority] || 0) + 1;

    if (n.testPhase) {
      testPhaseDistribution[n.testPhase] = (testPhaseDistribution[n.testPhase] || 0) + 1;
    }

    if (n.scenarioId) {
      scenarioSet.add(n.scenarioId);
    }

    n.domains.forEach(d => domainSet.add(d));
    n.applications.forEach(a => appSet.add(a));

    const isDefect = isDefectIssueType(issueType);
    const isTestCase = !isDefect && isTestCaseIssueType(issueType);
    const isStory = !isDefect && !isTestCase && isStoryIssueType(issueType);
    const closed = isClosedStatus(status);

    if (isDefect) {
      totalDefects += 1;
      if (closed) {
        closedDefects += 1;
      } else {
        openDefects += 1;
      }

      const sev = n.defectSeverity || 'Unspecified';
      defectSeverityDistribution[sev] = (defectSeverityDistribution[sev] || 0) + 1;

      if (n.testEnvironment) {
        defectEnvironmentDistribution[n.testEnvironment] = (defectEnvironmentDistribution[n.testEnvironment] || 0) + 1;
      }
      if (n.testPhase) {
        defectPhaseDistribution[n.testPhase] = (defectPhaseDistribution[n.testPhase] || 0) + 1;
      }
      n.platforms.forEach(p => {
        defectPlatformDistribution[p] = (defectPlatformDistribution[p] || 0) + 1;
      });
      n.countries.forEach(c => {
        defectCountryDistribution[c] = (defectCountryDistribution[c] || 0) + 1;
      });
    }

    const targetApps = n.applications.length > 0 ? n.applications : ['Unspecified Application'];
    targetApps.forEach(appKey => {
      if (!appMap.has(appKey)) {
        appMap.set(appKey, {
          application: appKey,
          domains: new Set(),
          total: 0,
          testCases: 0,
          defects: 0,
          openDefects: 0,
          stories: 0,
          other: 0,
          defectSeverities: {}
        });
      }
      const row = appMap.get(appKey);
      row.total += 1;
      n.domains.forEach(d => row.domains.add(d));

      if (isTestCase) {
        row.testCases += 1;
      } else if (isDefect) {
        row.defects += 1;
        if (!closed) row.openDefects += 1;
        if (n.defectSeverity) {
          row.defectSeverities[n.defectSeverity] = (row.defectSeverities[n.defectSeverity] || 0) + 1;
        }
      } else if (isStory) {
        row.stories += 1;
      } else {
        row.other += 1;
      }
    });

    n.components.forEach(c => componentSet.add(c));
    n.labels.forEach(l => labelSet.add(l));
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
      defectSeverities: r.defectSeverities,
      defectRatio: r.total > 0 ? Math.round((r.defects / r.total) * 100) : 0
    }))
    .sort((a, b) => b.total - a.total);

  return {
    issueTypeDistribution,
    statusDistribution,
    priorityDistribution,
    testPhaseDistribution,
    defectSeverityDistribution,
    defectEnvironmentDistribution,
    defectPhaseDistribution,
    defectPlatformDistribution,
    defectCountryDistribution,
    defectSummary: {
      totalDefects,
      openDefects,
      closedDefects,
      bySeverity: defectSeverityDistribution,
      byEnvironment: defectEnvironmentDistribution,
      byPhase: defectPhaseDistribution,
      byPlatform: defectPlatformDistribution,
      byCountry: defectCountryDistribution
    },
    scenarios: [...scenarioSet].slice(0, 20),
    components: [...componentSet].slice(0, 20),
    labels: [...labelSet].slice(0, 20),
    domains: [...domainSet].sort(),
    applications: [...appSet].sort(),
    applicationHealth
  };
}

function formatDistInline(distObj) {
  return Object.entries(distObj || {})
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
}

function formatAnalyticsSummaryText(analytics, { totalIssues = 0 } = {}) {
  if (!analytics) return '';
  const lines = [];
  if (totalIssues > 0) {
    lines.push(`Total Matching Issues in Scope: ${totalIssues}`);
  }
  const types = formatDistInline(analytics.issueTypeDistribution);
  if (types) lines.push(`Issue Type Breakdown: ${types}`);

  const statuses = formatDistInline(analytics.statusDistribution);
  if (statuses) lines.push(`Status Breakdown: ${statuses}`);

  const ds = analytics.defectSummary;
  if (ds && ds.totalDefects > 0) {
    lines.push(
      `Defect Summary: ${ds.totalDefects} total defects (${ds.openDefects} open, ${ds.closedDefects} closed/resolved)`
    );
    const sev = formatDistInline(ds.bySeverity);
    if (sev) lines.push(`Defect Severity Breakdown: ${sev}`);
    const env = formatDistInline(ds.byEnvironment);
    if (env) lines.push(`Defect Test Environment Breakdown: ${env}`);
    const dPhase = formatDistInline(ds.byPhase);
    if (dPhase) lines.push(`Defect Test Phase Breakdown: ${dPhase}`);
    const plat = formatDistInline(ds.byPlatform);
    if (plat) lines.push(`Defect Platform Breakdown: ${plat}`);
    const ctry = formatDistInline(ds.byCountry);
    if (ctry) lines.push(`Defect Country Breakdown: ${ctry}`);
  }

  const phases = formatDistInline(analytics.testPhaseDistribution);
  if (phases) lines.push(`All Test Phases Breakdown: ${phases}`);

  const appRows = (analytics.applicationHealth || []).slice(0, 15);
  if (appRows.length > 0) {
    lines.push(
      'Application Health Breakdown:\n' +
      appRows.map(r => {
        const sevStr = formatDistInline(r.defectSeverities);
        return `  - ${r.application} [Domain: ${(r.domains || []).join(', ') || '-'}]: ${r.total} total (${r.testCases} test cases, ${r.defects} defects / ${r.openDefects} open${sevStr ? ` [${sevStr}]` : ''}, ${r.stories} stories/UST, defect ratio ${r.defectRatio}%)`;
      }).join('\n')
    );
  }

  return lines.join('\n');
}

function makeContext(domain, application, issues, jql) {
  const analytics = buildJiraAnalytics(issues);
  const summaryBlock = formatAnalyticsSummaryText(analytics, { totalIssues: (issues || []).length });

  return `APPLICATION KNOWLEDGE CONTEXT
APPLICATION: ${application || 'All'}
DOMAIN: ${domain || 'All'}
JQL: ${jql}
${summaryBlock}
Components: ${(analytics.components || []).join(', ') || 'Not available'}

JIRA ISSUES KNOWLEDGE:
${(issues || [])
      .slice(0, 120)
      .map(issue => formatRichIssueChunk(issue, { maxDescChars: 350 }))
      .join('\n\n---\n\n')}`;
}

function filterIssuesByDomainApp(issues, domainFilter = '', appFilter = '') {
  const dLower = String(domainFilter || '').trim().toLowerCase();
  const aLower = String(appFilter || '').trim().toLowerCase();
  if (!dLower && !aLower) return issues || [];

  // Map each Application -> known Domains across loaded issues so Defects
  // (which carry Applications in customfield_11708 but often omit Domain customfield_10130)
  // remain accurately associated with their Application's Domain when filtering by Domain.
  const appToDomains = new Map();
  if (dLower) {
    (issues || []).forEach(issue => {
      const n = extractNormalizedIssueFields(issue);
      if (n.domains.length > 0 && n.applications.length > 0) {
        n.applications.forEach(app => {
          const key = app.toLowerCase();
          if (!appToDomains.has(key)) appToDomains.set(key, new Set());
          n.domains.forEach(dom => appToDomains.get(key).add(dom.toLowerCase()));
        });
      }
    });
  }

  return (issues || []).filter(issue => {
    const n = extractNormalizedIssueFields(issue);
    const appsLower = n.applications.map(a => a.toLowerCase());
    const domsLower = n.domains.map(d => d.toLowerCase());

    if (dLower) {
      let domainMatches = domsLower.some(dom => dom === dLower || dom.includes(dLower));
      if (!domainMatches && domsLower.length === 0 && appsLower.length > 0) {
        domainMatches = appsLower.some(app => {
          const inferredDoms = appToDomains.get(app);
          if (!inferredDoms) return false;
          return Array.from(inferredDoms).some(dom => dom === dLower || dom.includes(dLower));
        });
      }
      if (!domainMatches) return false;
    }

    if (aLower) {
      if (aLower === 'unspecified application') {
        if (appsLower.length > 0) return false;
      } else {
        const appMatches = appsLower.some(app => app === aLower || app.includes(aLower));
        if (!appMatches) return false;
      }
    }

    return true;
  });
}

function searchFilteredIssuesAsChunks(issues, question, maxResults = 20) {
  const qLower = String(question || '').toLowerCase();
  const tokens = qLower
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2);

  const wantsDefect = /\b(defect|defects|bug|bugs|severity|production|prod|environment|open defect)\b/i.test(qLower);
  const wantsTestCase = /\b(test case|test cases|testcase|testcases|zephyr|scenario)\b/i.test(qLower);
  const wantsStory = /\b(story|stories|ust|requirement|requirements|epic)\b/i.test(qLower);

  const scored = (issues || []).map((issue, idx) => {
    const n = extractNormalizedIssueFields(issue);
    const hay = [
      n.key,
      n.summary,
      n.issueType,
      n.status,
      n.priority,
      n.domain,
      n.application,
      n.defectSeverity,
      n.testEnvironment,
      n.testPhase,
      n.platform,
      n.country,
      n.scenarioId,
      n.scenarioDescription,
      n.subScenarioId,
      n.fsReference,
      n.linkedIssues.join(' '),
      n.description.slice(0, 500)
    ].join(' ').toLowerCase();

    let score = 0;
    for (const t of tokens) {
      if (hay.includes(t)) score += 3;
    }
    if (wantsDefect && n.isDefect) score += 6;
    if (wantsTestCase && isTestCaseIssueType(n.issueType)) score += 4;
    if (wantsStory && isStoryIssueType(n.issueType)) score += 5;

    return { issue, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored
    .slice(0, maxResults)
    .map(({ issue }) => formatRichIssueChunk(issue, { maxDescChars: 400 }));
}

module.exports = {
  text,
  formatRichIssueChunk,
  formatAnalyticsSummaryText,
  makeContext,
  isClosedStatus,
  buildJiraAnalytics,
  filterIssuesByDomainApp,
  searchFilteredIssuesAsChunks
};
