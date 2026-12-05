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

function buildImageAnalysisMessages(imageDataUrl, userHint, scope) {
  const hintLine = userHint
    ? `Additional user note: "${userHint}"\n`
    : '';
  const scopeLine = `Jira scope: Program/Project=${scope?.programProject || 'ALL'}, IssueType=${scope?.issueType || 'ALL'}.`;

  return [
    {
      role: 'system',
      content:
        'You are a QA and Jira defect triage analyst inspecting a screenshot or photo of a software issue. ' +
        'Read all visible text, error banners, HTTP codes, stack traces, Jira keys, field labels, and UI states. ' +
        'Return ONLY valid JSON with keys: ' +
        'issueSummary (1-2 clear sentences describing the bug/problem shown so it can be matched against Jira tickets), ' +
        'extractedText (concise exact error messages, codes, or key labels visible in the image, max 400 chars), ' +
        'screenOrModule (name of the screen, feature, or application visible, or empty string), ' +
        'coreKeywords (array of 4-8 specific technical/domain search terms), ' +
        'synonyms (array of 3-6 alternate Jira search terms), ' +
        'phrases (array of 1-4 exact 2-3 word phrases from the error/UI). No markdown, no commentary.'
    },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `${hintLine}${scopeLine}\nAnalyze this screenshot/photo and extract searchable Jira issue details as JSON.`
        },
        {
          type: 'image_url',
          image_url: { url: imageDataUrl }
        }
      ]
    }
  ];
}

module.exports = {
  buildQueryUnderstandingMessages,
  buildSemanticBatchMessages,
  buildImageAnalysisMessages
};
