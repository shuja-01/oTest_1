/**
 * Centralized UOB Jira & Zephyr Custom Field Mapping + Extraction Helpers.
 *
 * Zephyr (for Test Cases) vs JIRA (for Defects) use distinct custom field IDs
 * for Application, Platform, Severity, and Environment:
 *
 * Zephyr (Test Cases):
 *   - customfield_18601 (fallback customfield_1861) -> Test Case ID
 *   - customfield_10949 -> Test Phase
 *   - customfield_10136 -> Country
 *   - customfield_15309 -> Program/Project
 *   - customfield_18612 -> FS Reference
 *   - customfield_18611 -> FS Set Name
 *   - customfield_18602 -> OS Type
 *   - customfield_18603 -> Test Platform
 *   - customfield_18604 -> Browser
 *   - customfield_18605 -> Scenario ID
 *   - customfield_18606 -> Scenario Description
 *   - customfield_18607 -> Sub-Scenario ID
 *   - customfield_18608 -> Sub-Scenario Description
 *   - customfield_18609 -> Positive/Negative Test
 *   - customfield_18610 -> Test Execution Type
 *   - customfield_10130 -> Domain
 *   - customfield_11002 -> Application (Test Cases)
 *   - customfield_18613 -> Automation Reference
 *   - customfield_18614 -> Automation Status
 *   - customfield_18615 -> Automation Tool
 *   - customfield_18616 -> Test Complexity
 *   - customfield_10948 -> Test Type
 *
 * JIRA (Defects):
 *   - customfield_10915 -> Defect Severity
 *   - customfield_11708 -> Application ("Applications" on Defect screen)
 *   - customfield_10136 -> Country
 *   - customfield_18930 -> Test Environment
 *   - customfield_10949 (+ any dynamically discovered "Test Phase" field) -> Test Phase
 *   - customfield_10931 -> Platform
 */

const ZEPHYR_TESTCASE_FIELDS = {
  testCaseId: ['customfield_18601', 'customfield_1861'],
  testPhase: ['customfield_10949'],
  country: ['customfield_10136'],
  programProject: ['customfield_15309'],
  fsReference: ['customfield_18612'],
  fsSetName: ['customfield_18611'],
  osType: ['customfield_18602'],
  testPlatform: ['customfield_18603'],
  browser: ['customfield_18604'],
  scenarioId: ['customfield_18605'],
  scenarioDescription: ['customfield_18606'],
  subScenarioId: ['customfield_18607'],
  subScenarioDescription: ['customfield_18608'],
  positiveNegative: ['customfield_18609'],
  testExecutionType: ['customfield_18610'],
  domain: ['customfield_10130'],
  application: ['customfield_11002'],
  automationReference: ['customfield_18613'],
  automationStatus: ['customfield_18614'],
  automationTool: ['customfield_18615'],
  testComplexity: ['customfield_18616'],
  testType: ['customfield_10948']
};

const JIRA_DEFECT_FIELDS = {
  defectSeverity: ['customfield_10915'],
  application: ['customfield_11708'],
  country: ['customfield_10136'],
  testEnvironment: ['customfield_18930'],
  testPhase: ['customfield_10949'],
  platform: ['customfield_10931']
};

const STANDARD_JIRA_FIELDS = [
  'summary',
  'description',
  'status',
  'issuetype',
  'priority',
  'resolution',
  'labels',
  'components',
  'fixVersions',
  'issuelinks'
];

// Optional runtime-discovered custom field IDs keyed by canonical slot name
// (e.g. if a Jira instance defines a second "Test Phase" customfield for Defects)
const dynamicFieldIds = {
  testPhase: new Set(),
  defectApplication: new Set(),
  testCaseApplication: new Set(),
  defectSeverity: new Set(),
  testEnvironment: new Set(),
  defectPlatform: new Set(),
  country: new Set(),
  domain: new Set(),
  programProject: new Set()
};

let dynamicFieldsLoadedForBaseUrl = '';

function registerDynamicJiraFields(jiraFieldsArray, baseUrl = '') {
  if (!Array.isArray(jiraFieldsArray)) return;

  for (const set of Object.values(dynamicFieldIds)) {
    set.clear();
  }

  for (const field of jiraFieldsArray) {
    const id = String(field?.id || '').trim();
    const name = String(field?.name || '').trim().toLowerCase().replace(/:$/, '').trim();
    if (!id.startsWith('customfield_') || !name) continue;

    if (name === 'test phase') {
      dynamicFieldIds.testPhase.add(id);
    } else if (name === 'applications') {
      dynamicFieldIds.defectApplication.add(id);
    } else if (name === 'application') {
      dynamicFieldIds.testCaseApplication.add(id);
    } else if (name === 'defect severity') {
      dynamicFieldIds.defectSeverity.add(id);
    } else if (name === 'test environment') {
      dynamicFieldIds.testEnvironment.add(id);
    } else if (name === 'platform') {
      dynamicFieldIds.defectPlatform.add(id);
    } else if (name === 'country') {
      dynamicFieldIds.country.add(id);
    } else if (name === 'domain') {
      dynamicFieldIds.domain.add(id);
    } else if (name === 'program/project' || name === 'program / project') {
      dynamicFieldIds.programProject.add(id);
    }
  }

  if (baseUrl) {
    dynamicFieldsLoadedForBaseUrl = baseUrl;
  }
}

async function ensureDynamicJiraFieldsLoaded(jiraFetch, session) {
  const baseUrl = String(session?.baseUrl || '').trim();
  if (!jiraFetch || (baseUrl && dynamicFieldsLoadedForBaseUrl === baseUrl)) {
    return;
  }
  try {
    const fields = await jiraFetch('/rest/api/latest/field');
    registerDynamicJiraFields(fields, baseUrl || 'loaded');
  } catch {
    // Non-fatal: static UOB customfield_* IDs remain active
  }
}

function getJiraSearchFields() {
  const all = new Set([
    ...STANDARD_JIRA_FIELDS,
    ...Object.values(ZEPHYR_TESTCASE_FIELDS).flat(),
    ...Object.values(JIRA_DEFECT_FIELDS).flat(),
    ...Array.from(dynamicFieldIds.testPhase),
    ...Array.from(dynamicFieldIds.defectApplication),
    ...Array.from(dynamicFieldIds.testCaseApplication),
    ...Array.from(dynamicFieldIds.defectSeverity),
    ...Array.from(dynamicFieldIds.testEnvironment),
    ...Array.from(dynamicFieldIds.defectPlatform),
    ...Array.from(dynamicFieldIds.country),
    ...Array.from(dynamicFieldIds.domain),
    ...Array.from(dynamicFieldIds.programProject)
  ]);
  return Array.from(all);
}

function isDefectIssueType(issueTypeName) {
  const lower = String(issueTypeName || '').toLowerCase();
  return lower.includes('defect') || lower.includes('bug') || lower.includes('incident');
}

function isTestCaseIssueType(issueTypeName) {
  const lower = String(issueTypeName || '').toLowerCase();
  return lower.includes('test');
}

function isStoryIssueType(issueTypeName) {
  const lower = String(issueTypeName || '').toLowerCase();
  return (
    lower.includes('story') ||
    lower.includes('ust') ||
    lower.includes('requirement') ||
    lower.includes('feature') ||
    lower.includes('epic')
  );
}

function extractFieldText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    return v.map(extractFieldText).map(s => s.trim()).filter(Boolean).join(', ');
  }
  if (typeof v === 'object') {
    if (v.value != null) return extractFieldText(v.value);
    if (v.name != null) return extractFieldText(v.name);
    if (typeof v.text === 'string') return v.text;
    if (Array.isArray(v.content)) {
      return v.content.map(extractFieldText).filter(Boolean).join(' ');
    }
    if (v.content != null) return extractFieldText(v.content);
    return Object.values(v).map(extractFieldText).filter(Boolean).join(' ');
  }
  return String(v);
}

function extractFieldList(v) {
  if (v == null) return [];
  if (Array.isArray(v)) {
    const out = [];
    const seen = new Set();
    for (const item of v) {
      const val = extractFieldText(item).trim();
      if (val && !seen.has(val)) {
        seen.add(val);
        out.push(val);
      }
    }
    return out;
  }
  const single = extractFieldText(v).trim();
  return single ? [single] : [];
}

function readFirstNonEmptyText(fieldsObj, candidateIds) {
  if (!fieldsObj) return '';
  for (const id of candidateIds) {
    const val = extractFieldText(fieldsObj[id]).trim();
    if (val) return val;
  }
  return '';
}

function readMergedFieldList(fieldsObj, primaryIds, fallbackIds = []) {
  if (!fieldsObj) return [];
  const primary = [];
  const seen = new Set();
  for (const id of primaryIds) {
    for (const val of extractFieldList(fieldsObj[id])) {
      if (!seen.has(val)) {
        seen.add(val);
        primary.push(val);
      }
    }
  }
  if (primary.length > 0) return primary;

  for (const id of fallbackIds) {
    for (const val of extractFieldList(fieldsObj[id])) {
      if (!seen.has(val)) {
        seen.add(val);
        primary.push(val);
      }
    }
  }
  return primary;
}

function extractLinkedIssues(fieldsObj) {
  const links = Array.isArray(fieldsObj?.issuelinks) ? fieldsObj.issuelinks : [];
  const formatted = [];
  const seen = new Set();

  for (const link of links) {
    const target = link?.outwardIssue || link?.inwardIssue;
    const relation = link?.outwardIssue
      ? (link?.type?.outward || 'relates to')
      : (link?.type?.inward || 'relates to');
    const key = target?.key;
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const tType = target?.fields?.issuetype?.name || '';
    const tStatus = target?.fields?.status?.name || '';
    const meta = [tType, tStatus].filter(Boolean).join(', ');
    formatted.push(`${key}${meta ? ` (${meta})` : ''} [${relation}]`);
  }

  return formatted;
}

function extractNormalizedIssueFields(issue) {
  const f = issue?.fields || {};
  const issueType = f.issuetype?.name || issue?.issuetype || 'Unknown';
  const status = f.status?.name || issue?.status || 'Unknown';
  const priority = f.priority?.name || issue?.priority || '';
  const resolution = f.resolution?.name || '';
  const summary = f.summary || issue?.summary || '';
  const isDefect = isDefectIssueType(issueType);

  const defectAppIds = [...JIRA_DEFECT_FIELDS.application, ...dynamicFieldIds.defectApplication];
  const testCaseAppIds = [...ZEPHYR_TESTCASE_FIELDS.application, ...dynamicFieldIds.testCaseApplication];

  // Defects use customfield_11708 ("Applications"); Test Cases use customfield_11002 ("Application").
  // Fall back across both so Stories/USTs or hybrid screens also resolve their Application cleanly.
  const applications = isDefect
    ? readMergedFieldList(f, defectAppIds, testCaseAppIds)
    : readMergedFieldList(f, testCaseAppIds, defectAppIds);

  const domainIds = [...ZEPHYR_TESTCASE_FIELDS.domain, ...dynamicFieldIds.domain];
  const domains = readMergedFieldList(f, domainIds);

  const programIds = [...ZEPHYR_TESTCASE_FIELDS.programProject, ...dynamicFieldIds.programProject];
  const programProject = readFirstNonEmptyText(f, programIds);

  const testPhaseIds = [
    ...ZEPHYR_TESTCASE_FIELDS.testPhase,
    ...JIRA_DEFECT_FIELDS.testPhase,
    ...dynamicFieldIds.testPhase
  ];
  const testPhase = readFirstNonEmptyText(f, testPhaseIds);

  const severityIds = [...JIRA_DEFECT_FIELDS.defectSeverity, ...dynamicFieldIds.defectSeverity];
  const defectSeverity = readFirstNonEmptyText(f, severityIds);

  const envIds = [...JIRA_DEFECT_FIELDS.testEnvironment, ...dynamicFieldIds.testEnvironment];
  const testEnvironment = readFirstNonEmptyText(f, envIds);

  const countryIds = [...JIRA_DEFECT_FIELDS.country, ...dynamicFieldIds.country];
  const countries = readMergedFieldList(f, countryIds);

  const defectPlatformIds = [...JIRA_DEFECT_FIELDS.platform, ...dynamicFieldIds.defectPlatform];
  const testPlatformIds = [...ZEPHYR_TESTCASE_FIELDS.testPlatform];
  const platforms = isDefect
    ? readMergedFieldList(f, defectPlatformIds, testPlatformIds)
    : readMergedFieldList(f, testPlatformIds, defectPlatformIds);

  const testCaseId = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.testCaseId);
  const scenarioId = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.scenarioId);
  const scenarioDescription = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.scenarioDescription);
  const subScenarioId = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.subScenarioId);
  const subScenarioDescription = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.subScenarioDescription);
  const fsSetName = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.fsSetName);
  const fsReference = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.fsReference);
  const osType = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.osType);
  const browser = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.browser);
  const positiveNegative = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.positiveNegative);
  const testExecutionType = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.testExecutionType);
  const automationReference = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.automationReference);
  const automationStatus = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.automationStatus);
  const automationTool = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.automationTool);
  const testComplexity = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.testComplexity);
  const testType = readFirstNonEmptyText(f, ZEPHYR_TESTCASE_FIELDS.testType);

  const components = (f.components || []).map(c => c?.name || c).filter(Boolean);
  const labels = (f.labels || []).filter(Boolean);
  const fixVersions = (f.fixVersions || []).map(v => v?.name || v).filter(Boolean);
  const linkedIssues = extractLinkedIssues(f);
  const description = extractFieldText(f.description).replace(/\s+/g, ' ').trim();

  return {
    key: issue?.key || 'UNKNOWN',
    isDefect,
    issueType,
    status,
    priority,
    resolution,
    summary,
    description,
    programProject,
    domains,
    domain: domains.join(', '),
    applications,
    application: applications.join(', '),
    defectSeverity,
    countries,
    country: countries.join(', '),
    testEnvironment,
    testPhase,
    platforms,
    platform: platforms.join(', '),
    testCaseId,
    scenarioId,
    scenarioDescription,
    subScenarioId,
    subScenarioDescription,
    fsSetName,
    fsReference,
    osType,
    browser,
    positiveNegative,
    testExecutionType,
    automationReference,
    automationStatus,
    automationTool,
    testComplexity,
    testType,
    components,
    labels,
    fixVersions,
    linkedIssues
  };
}

module.exports = {
  ZEPHYR_TESTCASE_FIELDS,
  JIRA_DEFECT_FIELDS,
  STANDARD_JIRA_FIELDS,
  registerDynamicJiraFields,
  ensureDynamicJiraFieldsLoaded,
  getJiraSearchFields,
  isDefectIssueType,
  isTestCaseIssueType,
  isStoryIssueType,
  extractFieldText,
  extractFieldList,
  extractNormalizedIssueFields
};
