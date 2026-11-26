let bitbucketConfig = {
  baseUrl: process.env.BITBUCKET_BASE_URL || '',
  token: process.env.BITBUCKET_TOKEN || '',
  connected: Boolean(process.env.BITBUCKET_BASE_URL && process.env.BITBUCKET_TOKEN)
};

let bitbucketContext = createEmptyContext();

function createEmptyContext() {
  return {
    loaded: false,
    projectKey: '',
    repoSlug: '',
    repository: null,
    branch: '',
    loadedAt: null,
    details: null,
    branches: [],
    commits: [],
    pullRequests: [],
    files: [],
    chunks: [],
    metadata: {
      totalFiles: 0,
      totalChunks: 0,
      totalBranches: 0,
      totalCommits: 0,
      totalPullRequests: 0,
      totalCharacters: 0
    }
  };
}

const SKIPPED_PATH_SEGMENTS = [
  'node_modules/',
  '.git/',
  'dist/',
  'build/',
  'target/',
  'coverage/',
  '.next/',
  '.idea/',
  '.vscode/',
  '__pycache__/',
  'vendor/'
];

const SKIPPED_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.svg', '.webp',
  '.pdf', '.zip', '.tar', '.gz', '.7z', '.rar', '.jar', '.war', '.class',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.dat', '.woff', '.woff2',
  '.ttf', '.eot', '.mp3', '.mp4', '.avi', '.mov', '.xlsx', '.xls', '.docx', '.pptx'
]);

const SKIPPED_FILENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'poetry.lock',
  'cargo.lock'
]);

function isIndexableFile(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/').toLowerCase();
  if (!normalized) return false;

  for (const segment of SKIPPED_PATH_SEGMENTS) {
    if (normalized.startsWith(segment) || normalized.includes(`/${segment}`)) {
      return false;
    }
  }

  const fileName = normalized.split('/').pop() || '';
  if (SKIPPED_FILENAMES.has(fileName) || fileName.endsWith('.min.js') || fileName.endsWith('.min.css')) {
    return false;
  }

  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx);
    if (SKIPPED_EXTENSIONS.has(ext)) {
      return false;
    }
  }

  return true;
}

function getFilePriority(filePath) {
  const lower = String(filePath || '').toLowerCase();
  const base = lower.split('/').pop() || '';
  if (base === 'readme.md' || base === 'readme.txt' || base === 'readme') return 0;
  if (base === 'package.json' || base === 'pom.xml' || base === 'build.gradle' || base === 'pyproject.toml' || base === 'requirements.txt') return 1;
  if (base.endsWith('.md') || lower.includes('doc')) return 2;
  if (lower.includes('server') || lower.includes('index') || lower.includes('app') || lower.includes('main')) return 3;
  return 4;
}

function selectFilesForIndexing(filePaths, maxFiles = 40) {
  return (filePaths || [])
    .filter(isIndexableFile)
    .sort((a, b) => {
      const diff = getFilePriority(a) - getFilePriority(b);
      if (diff !== 0) return diff;
      return a.length - b.length;
    })
    .slice(0, maxFiles);
}

function splitTextIntoChunks(text, chunkSize = 1800, overlap = 200) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const parts = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(start + chunkSize, clean.length);
    parts.push(clean.slice(start, end));
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }
  return parts;
}

function buildRepositoryChunks({
  projectKey,
  repoSlug,
  branch,
  details,
  branches = [],
  commits = [],
  pullRequests = [],
  files = []
}) {
  const chunks = [];

  const overviewLines = [
    `Repository Overview: ${projectKey}/${repoSlug}`,
    `Name: ${details?.name || repoSlug}`,
    `Project: ${details?.project?.name || projectKey} (${projectKey})`,
    `Branch: ${branch || 'default'}`,
    details?.description ? `Description: ${details.description}` : '',
    `Total Branches Loaded: ${branches.length}`,
    `Total Indexed Files: ${files.length}`,
    `File List:\n${files.map(f => `- ${f.path}`).join('\n')}`
  ].filter(Boolean);

  chunks.push({
    sourceType: 'overview',
    title: 'Repository Overview & File Tree',
    content: overviewLines.join('\n')
  });

  if (branches.length > 0) {
    chunks.push({
      sourceType: 'branches',
      title: 'Repository Branches',
      content:
        `Branches in ${projectKey}/${repoSlug}:\n` +
        branches
          .map(b => `- ${b.name}${b.isDefault ? ' (default)' : ''} [latest commit: ${b.latestCommit?.slice(0, 11) || 'n/a'}]`)
          .join('\n')
    });
  }

  if (commits.length > 0) {
    chunks.push({
      sourceType: 'commits',
      title: `Recent Commits (${commits.length})`,
      content:
        `Recent Commits on ${branch || 'default'}:\n` +
        commits
          .map(c => `- ${c.displayId} | ${c.authorTimestamp || ''} | ${c.author}: ${c.message.replace(/\s+/g, ' ').slice(0, 200)}`)
          .join('\n')
    });
  }

  if (pullRequests.length > 0) {
    chunks.push({
      sourceType: 'pull-requests',
      title: `Pull Requests (${pullRequests.length})`,
      content:
        `Pull Requests in ${projectKey}/${repoSlug}:\n` +
        pullRequests
          .map(pr => `- PR #${pr.id} [${pr.state}] ${pr.title} (${pr.fromBranch} -> ${pr.toBranch}) by ${pr.author}${pr.description ? ` | ${pr.description.replace(/\s+/g, ' ').slice(0, 180)}` : ''}`)
          .join('\n')
    });
  }

  for (const file of files) {
    const fileParts = splitTextIntoChunks(file.content, 1800, 200);
    fileParts.forEach((part, idx) => {
      const partLabel = fileParts.length > 1 ? ` (part ${idx + 1}/${fileParts.length})` : '';
      chunks.push({
        sourceType: 'file',
        title: `${file.path}${partLabel}`,
        path: file.path,
        content: `File: ${file.path}${partLabel}\n\n${part}`
      });
    });
  }

  return chunks;
}

function getBitbucketConfig() {
  return {
    baseUrl: bitbucketConfig.baseUrl || process.env.BITBUCKET_BASE_URL || '',
    token: bitbucketConfig.token || process.env.BITBUCKET_TOKEN || '',
    connected: Boolean(
      (bitbucketConfig.baseUrl || process.env.BITBUCKET_BASE_URL) &&
      (bitbucketConfig.token || process.env.BITBUCKET_TOKEN)
    )
  };
}

function setBitbucketConfig({ baseUrl, token }) {
  bitbucketConfig = {
    baseUrl: String(baseUrl || '').trim().replace(/\/+$/, ''),
    token: String(token || '').trim(),
    connected: Boolean(baseUrl && token)
  };
  return {
    baseUrl: bitbucketConfig.baseUrl,
    connected: bitbucketConfig.connected
  };
}

function clearBitbucketConfig() {
  bitbucketConfig = {
    baseUrl: '',
    token: '',
    connected: false
  };
}

function getBitbucketContext() {
  return bitbucketContext;
}

function setBitbucketContext({
  projectKey = '',
  repoSlug = '',
  repository,
  branch = '',
  details = null,
  branches = [],
  commits = [],
  pullRequests = [],
  files = [],
  chunks
}) {
  const computedChunks = Array.isArray(chunks)
    ? chunks
    : buildRepositoryChunks({
        projectKey,
        repoSlug,
        branch,
        details,
        branches,
        commits,
        pullRequests,
        files
      });

  const totalCharacters = files.reduce((sum, f) => sum + String(f.content || '').length, 0);

  bitbucketContext = {
    loaded: true,
    projectKey,
    repoSlug,
    repository: repository || `${projectKey}/${repoSlug}`,
    branch,
    loadedAt: new Date().toISOString(),
    details,
    branches,
    commits,
    pullRequests,
    files: files.map(f => ({
      path: f.path,
      size: String(f.content || '').length
    })),
    chunks: computedChunks,
    metadata: {
      totalFiles: files.length,
      totalChunks: computedChunks.length,
      totalBranches: branches.length,
      totalCommits: commits.length,
      totalPullRequests: pullRequests.length,
      totalCharacters
    }
  };

  return bitbucketContext;
}

function getBitbucketStatus() {
  const cfg = getBitbucketConfig();
  return {
    connected: cfg.connected,
    baseUrl: cfg.baseUrl,
    loaded: bitbucketContext.loaded,
    projectKey: bitbucketContext.projectKey,
    repoSlug: bitbucketContext.repoSlug,
    repository: bitbucketContext.repository,
    branch: bitbucketContext.branch,
    loadedAt: bitbucketContext.loadedAt,
    totalFiles: bitbucketContext.metadata.totalFiles,
    totalChunks: bitbucketContext.metadata.totalChunks,
    totalBranches: bitbucketContext.metadata.totalBranches,
    totalCommits: bitbucketContext.metadata.totalCommits,
    totalPullRequests: bitbucketContext.metadata.totalPullRequests,
    totalCharacters: bitbucketContext.metadata.totalCharacters,
    files: bitbucketContext.files.slice(0, 50),
    branches: bitbucketContext.branches.slice(0, 20),
    commits: bitbucketContext.commits.slice(0, 10),
    pullRequests: bitbucketContext.pullRequests.slice(0, 10)
  };
}

function resetBitbucketContext() {
  bitbucketContext = createEmptyContext();
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'repo', 'repository'
]);

function searchBitbucketChunks(question, maxResults = 8) {
  if (!bitbucketContext.loaded || !bitbucketContext.chunks.length) {
    return [];
  }

  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^\w\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const summaryPatterns = [
    'summary', 'summarize', 'summarise', 'overview', 'architecture',
    'what is this repo', 'what is this repository', 'what does this repo',
    'explain this repo', 'project structure', 'entry point', 'how does this work'
  ];

  const isOverviewQuery = summaryPatterns.some(p => normalized.includes(p));

  const tokens = normalized
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP_WORDS.has(t));

  const scored = bitbucketContext.chunks.map((chunk, idx) => {
    const titleLower = String(chunk.title || '').toLowerCase();
    const contentLower = String(chunk.content || '').toLowerCase();
    let score = 0;

    if (isOverviewQuery && (chunk.sourceType === 'overview' || titleLower.includes('readme') || titleLower.includes('package.json'))) {
      score += 10;
    }
    if ((normalized.includes('commit') || normalized.includes('recent change') || normalized.includes('history')) && chunk.sourceType === 'commits') {
      score += 12;
    }
    if ((normalized.includes('pull request') || normalized.includes('pr ') || normalized.endsWith('pr') || normalized.includes('prs') || normalized.includes('merge')) && chunk.sourceType === 'pull-requests') {
      score += 12;
    }
    if (normalized.includes('branch') && chunk.sourceType === 'branches') {
      score += 12;
    }

    for (const token of tokens) {
      if (titleLower.includes(token)) score += 5;
      if (contentLower.includes(token)) score += 2;
    }

    return { chunk, score, idx };
  });

  const matched = scored
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, maxResults)
    .map(item => item.chunk);

  if (matched.length > 0) {
    return matched;
  }

  // Fallback to overview + initial chunks if no keyword hit directly
  return bitbucketContext.chunks.slice(0, Math.min(4, maxResults));
}

module.exports = {
  getBitbucketConfig,
  setBitbucketConfig,
  clearBitbucketConfig,
  getBitbucketContext,
  setBitbucketContext,
  getBitbucketStatus,
  resetBitbucketContext,
  selectFilesForIndexing,
  buildRepositoryChunks,
  searchBitbucketChunks
};
