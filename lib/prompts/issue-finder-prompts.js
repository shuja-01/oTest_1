'use strict';

function buildQueryUnderstandingMessages(query, scope) {
  return [
    {
      role: 'system',
      content:
        'You are a Jira issue search analyst. Analyze the user description and return ONLY valid JSON with keys: ' +
        'interpretedQuery (1 short plain-English sentence), coreKeywords (array of 3-8 specific domain/technical search terms), ' +
        'synonyms (array of 3-8 alternate terms, acronyms, or error phrases Jira tickets might use for the same issue), ' +
        'phrases (array of 1-4 exact 2-3 word phrases). No markdown, no commentary.'
    },
    {
      role: 'user',
      content: JSON.stringify({
        query,
        programProject: scope?.programProject || 'ALL',
        issueType: scope?.issueType || 'ALL'
      })
    }
  ];
}

function buildSemanticBatchMessages(query, queryPlan, batch) {
  return [
    {
      role: 'system',
      content:
        'You compare a user issue description against candidate Jira tickets to find duplicates or closely related work. ' +
        'Return ONLY a valid JSON object: {"assessments":[{"key":"PROJ-1","aiRelevance":0-100,"confidence":"High"|"Medium"|"Low",' +
        '"explanation":"1-2 crisp sentences explaining why it matches or differs","sharedConcepts":["..."],"importantDifferences":["..."]}]}. ' +
        'Scoring guide: 85-100 likely duplicate / same bug or requirement; 65-84 strongly related / same flow or module; ' +
        '40-64 partial overlap; 0-39 weakly related or different area. Be honest and never inflate scores. No markdown.'
    },
    {
      role: 'user',
      content: JSON.stringify({
        userQuery: query,
        interpretedIntent: queryPlan.interpretedQuery,
        coreKeywords: queryPlan.coreKeywords,
        candidates: batch.map(item => ({
          key: item.key,
          issueType: item.issueType,
          status: item.status,
          resolution: item.resolution || 'Unresolved',
          priority: item.priority,
          programProject: item.programProject,
          summary: item.summary,
          description: item.descriptionExcerpt,
          components: item.components,
          labels: item.labels,
          recentComments: (item.comments || []).slice(0, 2).map(c => c.body)
        }))
      })
    }
  ];
}

module.exports = {
  buildQueryUnderstandingMessages,
  buildSemanticBatchMessages
};
