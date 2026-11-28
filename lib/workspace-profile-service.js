const fs = require('fs');
const path = require('path');

const PROFILES_FILE = path.join(process.cwd(), 'workspace-profiles.json');

function slugifyId(raw) {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || `profile-${Date.now()}`;
}

function normalizeProfile(input = {}) {
  const name = String(input.name || '').trim();
  if (!name) {
    throw new Error('Profile name is required.');
  }

  const jiraIn = input.jira || {};
  const bbIn = input.bitbucket || {};
  const confIn = input.confluence || {};

  const rawPageInputs = Array.isArray(confIn.pageInputs)
    ? confIn.pageInputs
    : String(confIn.pageInput || '')
        .split(/[\r\n]+/)
        .map(s => s.trim())
        .filter(Boolean);

  return {
    id: slugifyId(input.id || name),
    name,
    domain: String(input.domain || '').trim(),
    application: String(input.application || '').trim(),
    description: String(input.description || '').trim(),
    jira: {
      enabled: jiraIn.enabled !== false && Boolean(jiraIn.programProject || jiraIn.jql),
      mode: jiraIn.mode === 'context' ? 'context' : 'program',
      programProject: String(jiraIn.programProject || '').trim(),
      jql: String(jiraIn.jql || '').trim(),
      maxResults: jiraIn.maxResults === 'all' ? 'all' : Math.max(Number(jiraIn.maxResults) || 200, 1)
    },
    bitbucket: (() => {
      const reposArr = Array.isArray(bbIn.repositories)
        ? bbIn.repositories
            .filter(r => r && r.projectKey && r.repoSlug)
            .map(r => ({
              projectKey: String(r.projectKey).trim(),
              repoSlug: String(r.repoSlug).trim(),
              branch: String(r.branch || '').trim(),
              sourceUrl: String(r.sourceUrl || '').trim(),
              maxFiles: Math.min(Math.max(Number(r.maxFiles) || 30, 1), 80)
            }))
        : [];
      const primaryProj = String(bbIn.projectKey || reposArr[0]?.projectKey || '').trim();
      const primarySlug = String(bbIn.repoSlug || reposArr[0]?.repoSlug || '').trim();
      const hasAny = reposArr.length > 0 || Boolean(primaryProj && primarySlug);
      return {
        enabled: bbIn.enabled !== false && hasAny,
        projectKey: primaryProj,
        repoSlug: primarySlug,
        branch: String(bbIn.branch || reposArr[0]?.branch || '').trim(),
        maxFiles: Math.min(Math.max(Number(bbIn.maxFiles) || 30, 1), 80),
        repositories: reposArr
      };
    })(),
    confluence: {
      enabled: confIn.enabled !== false && Boolean(rawPageInputs.length > 0 || confIn.spaceKey),
      pageInputs: rawPageInputs.map(s => String(s || '').trim()).filter(Boolean),
      spaceKey: String(confIn.spaceKey || '').trim(),
      includeChildren: confIn.includeChildren !== false,
      includeComments: confIn.includeComments !== false,
      includeAttachments: confIn.includeAttachments !== false,
      maxPages: Math.min(Math.max(Number(confIn.maxPages) || 10, 1), 30)
    },
    updatedAt: new Date().toISOString()
  };
}

function readProfilesFile() {
  try {
    if (!fs.existsSync(PROFILES_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(PROFILES_FILE, 'utf8');
    const parsed = JSON.parse(raw || '[]');
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.profiles) ? parsed.profiles : []);
    return list.filter(p => p && p.id && p.name);
  } catch {
    return [];
  }
}

function writeProfilesFile(profiles) {
  const payload = {
    profiles
  };
  fs.writeFileSync(PROFILES_FILE, JSON.stringify(payload, null, 2), 'utf8');
}

function listProfiles() {
  return readProfilesFile().sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

function getProfileById(id) {
  const cleanId = String(id || '').trim();
  return readProfilesFile().find(p => p.id === cleanId) || null;
}

function saveProfile(input) {
  const normalized = normalizeProfile(input);
  const profiles = readProfilesFile();
  const idx = profiles.findIndex(p => p.id === normalized.id);
  if (idx !== -1) {
    profiles[idx] = normalized;
  } else {
    profiles.push(normalized);
  }
  writeProfilesFile(profiles);
  return {
    saved: normalized,
    profiles: listProfiles()
  };
}

function deleteProfile(id) {
  const cleanId = String(id || '').trim();
  const profiles = readProfilesFile();
  const filtered = profiles.filter(p => p.id !== cleanId);
  const removed = filtered.length < profiles.length;
  if (removed) {
    writeProfilesFile(filtered);
  }
  return {
    removed,
    profiles: listProfiles()
  };
}

function buildProfileFromCurrentState({
  name,
  description = '',
  domain = '',
  application = '',
  jiraContextState = null,
  programAnalyticsState = null,
  bitbucketStatus = null,
  confluenceStatus = null
}) {
  const hasProgram = Boolean(programAnalyticsState?.projectName);
  const hasJiraCtx = Boolean(jiraContextState?.loaded && jiraContextState?.count > 0);
  const hasBB = Boolean(bitbucketStatus?.loaded && bitbucketStatus?.projectKey && bitbucketStatus?.repoSlug);
  const confPages = Array.isArray(confluenceStatus?.pages) ? confluenceStatus.pages : [];
  const enabledConfIds = confPages
    .filter(p => p.enabled !== false && p.id)
    .map(p => String(p.id));

  return normalizeProfile({
    name,
    description,
    domain: domain || jiraContextState?.domain || '',
    application: application || jiraContextState?.application || '',
    jira: hasProgram
      ? {
          enabled: true,
          mode: 'program',
          programProject: programAnalyticsState.projectName,
          jql: '',
          maxResults: 'all'
        }
      : hasJiraCtx
        ? {
            enabled: true,
            mode: 'context',
            programProject: jiraContextState.programProject || '',
            jql: jiraContextState.jql || '',
            maxResults: jiraContextState.count || 200
          }
        : { enabled: false },
    bitbucket: hasBB
      ? {
          enabled: true,
          projectKey: bitbucketStatus.projectKey,
          repoSlug: bitbucketStatus.repoSlug,
          branch: bitbucketStatus.branch || '',
          maxFiles: Math.min(Math.max(bitbucketStatus.totalFiles || 30, 10), 80),
          repositories: (bitbucketStatus.repositories || [])
            .filter(r => r.enabled !== false && r.projectKey && r.repoSlug)
            .map(r => ({
              projectKey: r.projectKey,
              repoSlug: r.repoSlug,
              branch: r.branch || '',
              sourceUrl: r.sourceUrl || '',
              maxFiles: Math.min(Math.max(r.totalFiles || 30, 10), 80)
            }))
        }
      : { enabled: false },
    confluence: enabledConfIds.length > 0
      ? {
          enabled: true,
          pageInputs: enabledConfIds.slice(0, 20),
          spaceKey: '',
          includeChildren: false,
          includeComments: true,
          includeAttachments: true,
          maxPages: 10
        }
      : { enabled: false }
  });
}

module.exports = {
  listProfiles,
  getProfileById,
  saveProfile,
  deleteProfile,
  buildProfileFromCurrentState
};
