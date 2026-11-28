const { URL } = require('url');

function cleanBranchName(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    return decodeURIComponent(val).replace(/^refs\/heads\//i, '').trim();
  } catch {
    return val.replace(/^refs\/heads\//i, '').trim();
  }
}

function stripGitSuffix(slug) {
  return String(slug || '').trim().replace(/\.git$/i, '');
}

/**
 * Parses a Bitbucket Server / Data Center URL or shorthand into
 * { baseUrl, projectKey, repoSlug, branch, sourceUrl }.
 *
 * Supported formats:
 * - https://host[/ctx]/projects/PROJ/repos/my-repo[/browse[/path]][?at=refs/heads/dev]
 * - https://host[/ctx]/users/john.doe/repos/my-repo[/browse...]
 * - https://host[/ctx]/scm/proj/my-repo.git
 * - https://host[/ctx]/scm/~john.doe/my-repo.git
 * - Shorthand: PROJ/my-repo or PROJ/my-repo@develop
 */
function parseBitbucketRepoUrl(rawInput) {
  const input = String(rawInput || '').trim();
  if (!input) {
    return { error: 'Repository URL or identifier is empty.' };
  }

  // Shorthand format: PROJ/repo-slug or ~user/repo-slug[@branch]
  if (!/^https?:\/\//i.test(input) && /^~?[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:@[^\s]+)?$/.test(input)) {
    const [pair, branchPart = ''] = input.split('@');
    const [projectKey, rawSlug] = pair.split('/');
    const repoSlug = stripGitSuffix(rawSlug);
    if (!projectKey || !repoSlug) {
      return { error: `Could not parse repository shorthand "${input}".` };
    }
    return {
      baseUrl: '',
      projectKey: projectKey.trim(),
      repoSlug,
      branch: cleanBranchName(branchPart),
      sourceUrl: input
    };
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { error: `Invalid Bitbucket URL: "${input}"` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: `Unsupported URL protocol in "${input}". Use http:// or https://.` };
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');
  const branchFromQuery = cleanBranchName(
    parsed.searchParams.get('at') ||
    parsed.searchParams.get('until') ||
    parsed.searchParams.get('branch') ||
    ''
  );

  // Pattern 1: .../projects/<PROJECT>/repos/<SLUG>(/...)?
  const projectMatch = pathname.match(/^(.*)\/projects\/([^/]+)\/repos\/([^/]+)(?:\/.*)?$/i);
  if (projectMatch) {
    const ctxPath = projectMatch[1] || '';
    const projectKey = decodeURIComponent(projectMatch[2]).trim();
    const repoSlug = stripGitSuffix(decodeURIComponent(projectMatch[3]));
    return {
      baseUrl: `${parsed.origin}${ctxPath}`.replace(/\/+$/, ''),
      projectKey,
      repoSlug,
      branch: branchFromQuery,
      sourceUrl: input
    };
  }

  // Pattern 2: .../users/<USER>/repos/<SLUG>(/...)? -> projectKey = ~<USER>
  const userMatch = pathname.match(/^(.*)\/users\/([^/]+)\/repos\/([^/]+)(?:\/.*)?$/i);
  if (userMatch) {
    const ctxPath = userMatch[1] || '';
    const rawUser = decodeURIComponent(userMatch[2]).trim();
    const projectKey = rawUser.startsWith('~') ? rawUser : `~${rawUser}`;
    const repoSlug = stripGitSuffix(decodeURIComponent(userMatch[3]));
    return {
      baseUrl: `${parsed.origin}${ctxPath}`.replace(/\/+$/, ''),
      projectKey,
      repoSlug,
      branch: branchFromQuery,
      sourceUrl: input
    };
  }

  // Pattern 3: .../scm/<PROJECT_OR_~USER>/<SLUG>(.git)?
  const scmMatch = pathname.match(/^(.*)\/scm\/([^/]+)\/([^/]+)$/i);
  if (scmMatch) {
    const ctxPath = scmMatch[1] || '';
    const rawProj = decodeURIComponent(scmMatch[2]).trim();
    const projectKey = rawProj.startsWith('~') ? rawProj : rawProj.toUpperCase();
    const repoSlug = stripGitSuffix(decodeURIComponent(scmMatch[3]));
    return {
      baseUrl: `${parsed.origin}${ctxPath}`.replace(/\/+$/, ''),
      projectKey,
      repoSlug,
      branch: branchFromQuery,
      sourceUrl: input
    };
  }

  return {
    error: `Unrecognized Bitbucket repository URL format: "${input}". Expected /projects/<KEY>/repos/<SLUG>, /users/<USER>/repos/<SLUG>, or /scm/<KEY>/<SLUG>.git`
  };
}

function parseBitbucketRepoInputs(rawInputs) {
  const list = Array.isArray(rawInputs)
    ? rawInputs
    : String(rawInputs || '')
        .split(/[\r\n,]+/)
        .map(s => s.trim())
        .filter(Boolean);

  const repos = [];
  const errors = [];
  const seen = new Set();

  for (const item of list) {
    const result = parseBitbucketRepoUrl(item);
    if (result.error) {
      errors.push({ input: item, error: result.error });
      continue;
    }
    const key = `${result.projectKey.toLowerCase()}/${result.repoSlug.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    repos.push(result);
  }

  return { repos, errors };
}

module.exports = {
  parseBitbucketRepoUrl,
  parseBitbucketRepoInputs
};
