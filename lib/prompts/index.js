/**
 * Central Prompt Registry for Application Knowledge Hub.
 *
 * Edit the individual files in `lib/prompts/` to customize any AI prompt:
 * - jira-knowledge-assistant.js    -> Jira Context Q&A (/api/ai/chat)
 * - unified-knowledge-assistant.js -> Unified Multi-Source Chat (/api/unified/chat)
 * - program-knowledge-assistant.js -> Program/Project KB Chat (/api/program-project/chat)
 * - document-assistant.js          -> Document Chat & QA Coverage Analysis
 * - confluence-assistant.js        -> Confluence Hub Chat (/api/confluence/chat)
 * - bitbucket-assistant.js         -> Bitbucket Multi-Repo Chat (/api/bitbucket/chat)
 * - bitbucket-diagram-prompt.js    -> Flow Diagram Studio (/api/bitbucket/diagram)
 * - onboarding-assistant.js        -> New Joiner KT Pack & Quiz (/api/onboarding/*)
 */

module.exports = {
  ...require('./jira-knowledge-assistant'),
  ...require('./unified-knowledge-assistant'),
  ...require('./program-knowledge-assistant'),
  ...require('./document-assistant'),
  ...require('./confluence-assistant'),
  ...require('./bitbucket-assistant'),
  ...require('./bitbucket-diagram-prompt'),
  ...require('./onboarding-assistant')
};
