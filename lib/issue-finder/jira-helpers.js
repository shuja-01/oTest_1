'use strict';

const { logWarn } = require('../logger');

const DEFAULT_PROGRAM_FIELD_ID = '15309';

function getProgramFieldConfig() {
  const fieldId = String(
    process.env.JIRA_PROGRAM_PROJECT_FIELD_ID || DEFAULT_PROGRAM_FIELD_ID
  ).trim();
  const fieldName = String(
    process.env.JIRA_PROGRAM_PROJECT_FIELD_NAME || 'Program/Project'
  ).trim();
  return {
    fieldId,
    customFieldKey: fieldId.startsWith('customfield_') ? fieldId : `customfield_${fieldId}`,
    numericId: fieldId.replace(/^customfield_/, ''),
    fieldName
  };
}

function getSearchFields() {
  const { customFieldKey } = getProgramFieldConfig();
  return [
    'summary',
    'description',
    'status',
    'resolution',
    'issuetype',
    'priority',
    'components',
    'labels',
    'updated',
    'created',
    'assignee',
    'reporter',
    'comment',
    'issuelinks',
    customFieldKey
  ];
}

function escapeJqlValue(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim();
}

function sanitizeJqlText(text) {
  return String(text || '')
    .replace(/["'\\{}[\]()^~*?:/!+&|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPlainText(value) {
  if (!value) return '';
  if (typeof value === 'string') {
    return value
      .replace(/\{code[^}]*\}[\s\S]*?\{code\}/gi, ' ')
      .replace(/\{noformat\}[\s\S]*?\{noformat\}/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (Array.isArray(value)) {
    return value.map(extractPlainText).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text;
    if (Array.isArray(value.content)) return extractPlainText(value.content);
    if (typeof value.value === 'string') return value.value;
    if (typeof value.name === 'string') return value.name;
  }
  return '';
}

function extractProgramProjectValue(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw)) {
    return raw.map(extractProgramProjectValue).filter(Boolean).join(', ');
  }
  if (typeof raw === 'object') {
    return String(raw.value || raw.name || raw.label || '').trim();
  }
  return '';
}

function normalizeIssue(issue, baseUrl) {
  const fields = issue?.fields || {};
  const { customFieldKey } = getProgramFieldConfig();
  const description = extractPlainText(fields.description);

  const rawComments = Array.isArray(fields.comment?.comments) ? fields.comment.comments : [];
  const comments = rawComments
    .slice(-4)
    .reverse()
    .map(c => ({
      author: c.author?.displayName || c.author?.name || 'Unknown',
      created: c.created || '',
      body: extractPlainText(c.body).slice(0, 320)
    }))
    .filter(c => c.body);

  const rawLinks = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const linkedIssues = rawLinks
    .map(link => {
      const target = link.outwardIssue || link.inwardIssue;
      if (!target?.key) return null;
      return {
        relation: link.outwardIssue ? (link.type?.outward || 'relates to') : (link.type?.inward || 'relates to'),
        key: target.key,
        summary: target.fields?.summary || '',
        status: target.fields?.status?.name || ''
      };
    })
    .filter(Boolean)
    .slice(0, 8);

  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  return {
    key: issue.key,
    url: cleanBase ? `${cleanBase}/browse/${encodeURIComponent(issue.key)}` : '',
    summary: String(fields.summary || '').trim(),
    description: description.slice(0, 2600),
    descriptionExcerpt: description.slice(0, 650),
    issueType: fields.issuetype?.name || 'Unknown',
    status: fields.status?.name || 'Unknown',
    statusCategory: fields.status?.statusCategory?.key || '',
    resolution: fields.resolution?.name || '',
    priority: fields.priority?.name || '',
    programProject: extractProgramProjectValue(fields[customFieldKey]),
    components: (fields.components || []).map(c => c.name).filter(Boolean),
    labels: (fields.labels || []).filter(Boolean),
    assignee: fields.assignee?.displayName || fields.assignee?.name || 'Unassigned',
    reporter: fields.reporter?.displayName || fields.reporter?.name || 'Unknown',
    created: fields.created || '',
    updated: fields.updated || '',
    commentCount: fields.comment?.total || rawComments.length,
    comments,
    linkedIssues
  };
}

async function fetchProgramProjectOptions(jiraFetch, cachedProgramProjects = []) {
  const { numericId } = getProgramFieldConfig();
  const collected = [];
  let startAt = 0;
  const maxResults = 1000;

  try {
    for (let page = 0; page < 5; page++) {
      const qs = `?maxResults=${maxResults}&startAt=${startAt}&useAllContexts=true&sortByOptionName=true`;
      const data = await jiraFetch(`/rest/api/latest/customFields/${numericId}/options${qs}`);
      const options = Array.isArray(data?.options) ? data.options : [];
      for (const opt of options) {
        if (opt?.value && !opt.disabled) {
          collected.push(String(opt.value).trim());
        }
      }
      if (data?.isLast !== false || options.length < maxResults) break;
      startAt += options.length;
    }
  } catch (err) {
    logWarn('ISSUE-FINDER', `Could not fetch customfield_${numericId} options directly: ${err.message}`);
    if (Array.isArray(cachedProgramProjects) && cachedProgramProjects.length > 0) {
      collected.push(...cachedProgramProjects);
    }
  }

  return [...new Set(collected)].sort((a, b) => a.localeCompare(b));
}

async function fetchIssueTypes(jiraFetch) {
  try {
    const data = await jiraFetch('/rest/api/latest/issuetype');
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    const types = [];
    for (const item of data) {
      const name = String(item?.name || '').trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      types.push(name);
    }
    return types.sort((a, b) => a.localeCompare(b));
  } catch (err) {
    logWarn('ISSUE-FINDER', `Could not fetch Jira issue types: ${err.message}`);
    return ['Bug', 'Defect', 'Story', 'Task', 'Sub-task', 'Test Cases', 'Epic'];
  }
}

async function fetchIssueByKey(jiraFetch, baseUrl, key) {
  try {
    const fields = encodeURIComponent(getSearchFields().join(','));
    const data = await jiraFetch(
      `/rest/api/latest/issue/${encodeURIComponent(key)}?fields=${fields}`,
      { silent: true }
    );
    return data?.key ? normalizeIssue(data, baseUrl) : null;
  } catch {
    return null;
  }
}

async function searchJiraIssues(jiraFetch, baseUrl, jql, maxResults = 40) {
  const fields = getSearchFields();
  const capped = Math.min(Math.max(1, Number(maxResults) || 40), 100);
  let data;

  if (jql.length > 1400) {
    data = await jiraFetch('/rest/api/latest/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, startAt: 0, maxResults: capped, fields })
    });
  } else {
    const params = new URLSearchParams({
      jql,
      startAt: '0',
      maxResults: String(capped),
      fields: fields.join(',')
    });
    data = await jiraFetch(`/rest/api/latest/search?${params.toString()}`);
  }

  return {
    total: Number(data?.total || 0),
    issues: (data?.issues || []).map(issue => normalizeIssue(issue, baseUrl))
  };
}

module.exports = {
  getProgramFieldConfig,
  getSearchFields,
  escapeJqlValue,
  sanitizeJqlText,
  extractPlainText,
  normalizeIssue,
  fetchProgramProjectOptions,
  fetchIssueTypes,
  fetchIssueByKey,
  searchJiraIssues
};
