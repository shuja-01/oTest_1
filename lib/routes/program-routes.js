const { URL } = require('url');
const { send, readJson, sleep, createRequestAbortSignal } = require('../server/http-helpers');
const {
  getSession,
  getProgramAnalyticsState,
  setProgramAnalyticsState,
  jiraFetch
} = require('../server/state');
const {
  buildJiraAnalytics,
  formatAnalyticsSummaryText,
  filterIssuesByDomainApp,
  searchFilteredIssuesAsChunks
} = require('../server/jira-analytics');
const {
  ensureDynamicJiraFieldsLoaded,
  getJiraSearchFields
} = require('../jira-field-mapping');
const { callInternalLlm } = require('../ai-client');
const {
  buildProgramSystemPrompt,
  buildProgramUserPrompt
} = require('../prompts/program-knowledge-assistant');
const {
  setProgramProjectContext,
  getProgramProjectStatus,
  searchProgramProjectChunks
} = require('../program-project-service');

async function handleProgramRoutes(req, res) {
  if (req.method === 'GET' && req.url === '/api/program-project/status') {
    send(res, 200, getProgramProjectStatus());
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/program-project/load') {
    const b = await readJson(req);
    const selectedProgramProject = (b.programProject || '').trim();

    if (!selectedProgramProject) {
      send(res, 400, { error: 'Program/Project is required.' });
      return true;
    }

    const projectClause = `"Program/Project" = "${selectedProgramProject}"`;
    const finalJql = b.jql?.trim()
      ? `(${projectClause}) AND (${b.jql.trim()})`
      : projectClause;

    await ensureDynamicJiraFieldsLoaded(jiraFetch, getSession());
    const searchFields = getJiraSearchFields().join(',');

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
          fields: searchFields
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
    setProgramAnalyticsState({
      projectName: selectedProgramProject,
      totalIssues: issues.length,
      jql: finalJql,
      loadedAt: new Date().toISOString(),
      loadedAtMs: Date.now(),
      rawIssues: issues,
      analytics
    });

    send(res, 200, {
      success: true,
      projectName: selectedProgramProject,
      totalIssues: issues.length,
      jql: finalJql,
      analytics
    });
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/program-project/search') {
    const body = await readJson(req);
    const question = (body.question || '').trim();

    if (!question) {
      send(res, 400, { error: 'Question is required.' });
      return true;
    }

    const matches = searchProgramProjectChunks(question, 10);
    send(res, 200, {
      question,
      matchCount: matches.length,
      matches
    });
    return true;
  }

  if (req.method === 'GET' && req.url.startsWith('/api/program-project/analytics')) {
    const programAnalyticsState = getProgramAnalyticsState();
    if (!programAnalyticsState || !Array.isArray(programAnalyticsState.rawIssues)) {
      send(res, 400, { error: 'Please load Program Knowledge first.' });
      return true;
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

    send(res, 200, {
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
    return true;
  }

  if (req.method === 'POST' && req.url === '/api/program-project/chat') {
    const body = await readJson(req);
    const question = (body.question || '').trim();
    const domainFilter = (body.domain || '').trim();
    const appFilter = (body.application || '').trim();

    if (!question) {
      send(res, 400, { error: 'Question is required.' });
      return true;
    }

    const status = getProgramProjectStatus();
    if (!status.loaded) {
      send(res, 400, { error: 'Please load Program Knowledge first.' });
      return true;
    }

    const programAnalyticsState = getProgramAnalyticsState();
    let matches = [];
    let scopeNote = '';
    if ((domainFilter || appFilter) && Array.isArray(programAnalyticsState?.rawIssues)) {
      const scopedIssues = filterIssuesByDomainApp(
        programAnalyticsState.rawIssues,
        domainFilter,
        appFilter
      );
      const scopedAnalytics = buildJiraAnalytics(scopedIssues);
      const summaryText = formatAnalyticsSummaryText(scopedAnalytics, { totalIssues: scopedIssues.length });
      scopeNote = `Active Scope Filter: ${[
        domainFilter ? `Domain = "${domainFilter}"` : '',
        appFilter ? `Application = "${appFilter}"` : ''
      ].filter(Boolean).join(' | ')} (${scopedIssues.length} matching issues)\n\nProgram/Application Aggregate Analytics:\n${summaryText}\n\n`;
      matches = searchFilteredIssuesAsChunks(scopedIssues, question, 20);
    } else {
      const fullAnalytics = programAnalyticsState?.analytics;
      if (fullAnalytics) {
        const summaryText = formatAnalyticsSummaryText(fullAnalytics, {
          totalIssues: programAnalyticsState.totalIssues || status.totalIssues
        });
        scopeNote = `Program/Project: ${status.projectName}\nProgram Aggregate Analytics:\n${summaryText}\n\n`;
      }
      matches = searchProgramProjectChunks(question, 20);
    }

    if (!matches.length) {
      send(res, 200, {
        answer: (domainFilter || appFilter)
          ? `No matching issues were found for the active filter (${[domainFilter, appFilter].filter(Boolean).join(' / ')}).`
          : 'The answer was not found in the loaded Program/Project knowledge.'
      });
      return true;
    }

    const signal = createRequestAbortSignal(req, res);
    const aiResponse = await callInternalLlm({
      messages: [
        {
          role: 'system',
          content: buildProgramSystemPrompt()
        },
        {
          role: 'user',
          content: buildProgramUserPrompt({ scopeNote, question, matches })
        }
      ],
      temperature: 0,
      signal
    });

    send(res, 200, {
      answer: aiResponse.content,
      sources: matches.map((chunk, index) => ({
        sourceId: index + 1,
        preview: chunk.length > 200 ? chunk.slice(0, 200) + '...' : chunk
      }))
    });
    return true;
  }

  return false;
}

module.exports = {
  handleProgramRoutes
};
