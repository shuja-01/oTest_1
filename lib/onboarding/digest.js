const ROLE_GUIDANCE = {
  general: 'New Joiner (General Full KT) — explain business purpose, architecture, key user journeys, test coverage, open risks, and Day 1–5 ramp-up steps clearly without assuming tribal knowledge.',
  qa: 'QA / Test Engineer — emphasize test phases, critical user journeys, defect hotspots, validation rules, regression priorities, and test coverage gaps.',
  developer: 'Software Developer — emphasize architecture layers, entry points, key modules/APIs, service dependencies, recent commits/PRs, and technical debt or open defects.',
  ba: 'Business Analyst / Product Owner — emphasize business purpose, functional scope, requirements alignment across docs/Confluence/Jira, open risks, and stakeholder decisions.'
};

function parseJsonLoose(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function extractSmeDirectory({ bitbucketStatus, confluenceStatus }) {
  const people = new Map();

  const record = (name, roleTag, artifact) => {
    const clean = String(name || '').trim();
    if (!clean || clean.toLowerCase() === 'unknown') return;
    if (!people.has(clean)) {
      people.set(clean, {
        name: clean,
        contributions: 0,
        sources: new Set(),
        highlights: []
      });
    }
    const entry = people.get(clean);
    entry.contributions += 1;
    entry.sources.add(roleTag);
    if (artifact && entry.highlights.length < 4 && !entry.highlights.includes(artifact)) {
      entry.highlights.push(artifact);
    }
  };

  if (bitbucketStatus?.loaded) {
    (bitbucketStatus.commits || []).forEach(c => {
      record(c.author, 'Bitbucket Commits', (c.message || '').split('\n')[0].slice(0, 75));
    });
    (bitbucketStatus.pullRequests || []).forEach(pr => {
      record(pr.author, 'Bitbucket PRs', `PR #${pr.id}: ${(pr.title || '').slice(0, 65)}`);
    });
  }

  if (confluenceStatus?.loaded) {
    (confluenceStatus.pages || []).forEach(p => {
      record(p.lastUpdatedBy, 'Confluence Author', `Page: ${p.title}`);
    });
    (confluenceStatus.comments || []).forEach(c => {
      record(c.author, 'Confluence Comments', `Commented on: ${c.pageTitle || 'Page'}`);
    });
  }

  return Array.from(people.values())
    .map(p => ({
      name: p.name,
      contributions: p.contributions,
      sources: [...p.sources],
      highlights: p.highlights
    }))
    .sort((a, b) => b.contributions - a.contributions)
    .slice(0, 15);
}

function collectOnboardingDigest({
  jiraContextState,
  programStatus,
  programAnalyticsState,
  searchProgramProjectChunks,
  bitbucketStatus,
  searchBitbucketChunks,
  confluenceStatus,
  searchConfluenceChunks,
  documentStatus,
  getBalancedChunksAcrossDocs
}) {
  const sections = [];
  const activeSources = [];

  if (jiraContextState?.loaded && jiraContextState.count > 0) {
    const a = jiraContextState.analytics || {};
    const types = Object.entries(a.issueTypeDistribution || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    const statuses = Object.entries(a.statusDistribution || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    const phases = Object.entries(a.testPhaseDistribution || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    const sampleIssues = (jiraContextState.issues || [])
      .slice(0, 20)
      .map(i => `- ${i.key} [${i.issuetype} | ${i.status}] ${i.summary}`)
      .join('\n');

    activeSources.push({ key: 'jira', label: 'Jira Context', detail: `${jiraContextState.count} issues` });
    sections.push(
      `=== JIRA CONTEXT ===\n` +
      `Domain: ${jiraContextState.domain || 'All'} | Application: ${jiraContextState.application || 'All'}\n` +
      `Issues Loaded: ${jiraContextState.count}\n` +
      `Issue Types: ${types}\nStatuses: ${statuses}\n` +
      (phases ? `Test Phases: ${phases}\n` : '') +
      (a.scenarios?.length ? `Key Scenarios: ${a.scenarios.slice(0, 12).join(', ')}\n` : '') +
      `Sample Issues:\n${sampleIssues}`
    );
  }

  if (programStatus?.loaded) {
    const a = programAnalyticsState?.analytics || {};
    const types = Object.entries(a.issueTypeDistribution || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
    const appHealth = (a.applicationHealth || [])
      .slice(0, 8)
      .map(r => `- ${r.application}: ${r.total} issues (${r.testCases} tests, ${r.defects} defects / ${r.openDefects} open, ${r.stories} stories)`)
      .join('\n');
    const sampleProg = typeof searchProgramProjectChunks === 'function'
      ? (searchProgramProjectChunks('overview summary critical defect requirement', 5) || []).map(c => String(c).slice(0, 650)).join('\n---\n')
      : '';

    activeSources.push({ key: 'program', label: 'Program KB', detail: `${programStatus.projectName} (${programStatus.totalIssues} issues)` });
    sections.push(
      `=== PROGRAM KNOWLEDGE BASE ===\n` +
      `Program/Project: ${programStatus.projectName} (${programStatus.totalIssues} total issues)\n` +
      (types ? `Issue Types: ${types}\n` : '') +
      (appHealth ? `Application Health:\n${appHealth}\n` : '') +
      (sampleProg ? `Sample Excerpts:\n${sampleProg}` : '')
    );
  }

  if (bitbucketStatus?.loaded) {
    const bbChunks = typeof searchBitbucketChunks === 'function'
      ? (searchBitbucketChunks('architecture overview readme entry points modules commits pull requests', 5) || [])
      : [];
    activeSources.push({ key: 'bitbucket', label: 'Bitbucket', detail: `${bitbucketStatus.repository} (${bitbucketStatus.totalFiles} files)` });
    sections.push(
      `=== BITBUCKET REPOSITORY ===\n` +
      `Repository: ${bitbucketStatus.repository} (branch: ${bitbucketStatus.branch || 'default'})\n` +
      `Indexed Files (${bitbucketStatus.totalFiles}): ${(bitbucketStatus.files || []).slice(0, 25).map(f => f.path).join(', ')}\n` +
      bbChunks.map(c => `[${c.title}]\n${String(c.content || '').slice(0, 1100)}`).join('\n---\n')
    );
  }

  if (confluenceStatus?.loaded && confluenceStatus.hasActivePages !== false) {
    const confChunks = typeof searchConfluenceChunks === 'function'
      ? (searchConfluenceChunks('summary overview architecture decisions requirements', 5) || [])
      : [];
    activeSources.push({ key: 'confluence', label: 'Confluence', detail: `${confluenceStatus.activePages ?? confluenceStatus.totalPages} page(s)` });
    sections.push(
      `=== CONFLUENCE DOCUMENTATION ===\n` +
      `Spaces: ${confluenceStatus.spaceName || confluenceStatus.spaceKey || 'N/A'}\n` +
      confChunks.map(c => `[${c.title}]\n${String(c.content || '').slice(0, 1200)}`).join('\n---\n')
    );
  }

  if (documentStatus?.loaded && documentStatus.hasActiveDocuments !== false) {
    const docChunks = typeof getBalancedChunksAcrossDocs === 'function'
      ? (getBalancedChunksAcrossDocs(6) || [])
      : [];
    const docCount = documentStatus.activeDocuments || documentStatus.totalDocuments || 1;
    activeSources.push({ key: 'document', label: 'Documents', detail: `${docCount} doc(s)` });
    sections.push(
      `=== UPLOADED DOCUMENTS ===\n` +
      docChunks.map(c => `[${c.fileName} | Chunk #${c.chunkIndex}]\n${String(c.text || '').slice(0, 1100)}`).join('\n---\n')
    );
  }

  let combined = sections.join('\n\n====================================\n\n');
  if (combined.length > 26000) {
    combined = combined.slice(0, 26000) + '\n\n[DIGEST TRUNCATED]';
  }

  return {
    activeSources,
    digest: combined
  };
}

module.exports = {
  ROLE_GUIDANCE,
  parseJsonLoose,
  extractSmeDirectory,
  collectOnboardingDigest
};
