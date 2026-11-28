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
  const repoId = `${projectKey}/${repoSlug}`;
  const chunks = [];

  const overviewLines = [
    `Repository Overview: ${repoId}`,
    `Name: ${details?.name || repoSlug}`,
    `Project: ${details?.project?.name || projectKey} (${projectKey})`,
    `Branch: ${branch || 'default'}`,
    details?.description ? `Description: ${details.description}` : '',
    `Total Branches Loaded: ${branches.length}`,
    `Total Indexed Files: ${files.length}`,
    `File List:\n${files.map(f => `- ${f.path}`).join('\n')}`
  ].filter(Boolean);

  chunks.push({
    repository: repoId,
    sourceType: 'overview',
    title: `[${repoId}] Repository Overview & File Tree`,
    content: overviewLines.join('\n')
  });

  if (branches.length > 0) {
    chunks.push({
      repository: repoId,
      sourceType: 'branches',
      title: `[${repoId}] Repository Branches`,
      content:
        `Branches in ${repoId}:\n` +
        branches
          .map(b => `- ${b.name}${b.isDefault ? ' (default)' : ''} [latest commit: ${b.latestCommit?.slice(0, 11) || 'n/a'}]`)
          .join('\n')
    });
  }

  if (commits.length > 0) {
    chunks.push({
      repository: repoId,
      sourceType: 'commits',
      title: `[${repoId}] Recent Commits (${commits.length})`,
      content:
        `Recent Commits in ${repoId} on ${branch || 'default'}:\n` +
        commits
          .map(c => `- ${c.displayId} | ${c.authorTimestamp || ''} | ${c.author}: ${c.message.replace(/\s+/g, ' ').slice(0, 200)}`)
          .join('\n')
    });
  }

  if (pullRequests.length > 0) {
    chunks.push({
      repository: repoId,
      sourceType: 'pull-requests',
      title: `[${repoId}] Pull Requests (${pullRequests.length})`,
      content:
        `Pull Requests in ${repoId}:\n` +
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
        repository: repoId,
        sourceType: 'file',
        title: `[${repoId}] ${file.path}${partLabel}`,
        path: file.path,
        content: `Repository: ${repoId}\nFile: ${file.path}${partLabel}\n\n${part}`
      });
    });
  }

  return chunks;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when',
  'where', 'which', 'about', 'into', 'your', 'have', 'does', 'are', 'how',
  'can', 'show', 'list', 'give', 'tell', 'explain', 'repo', 'repository', 'repos'
]);

function searchInRepositories(pool, question, maxResults = 10) {
  if (!Array.isArray(pool) || !pool.length) return [];
  const allChunks = pool.flatMap(r => r.chunks || []);
  if (!allChunks.length) return [];

  const normalized = String(question || '')
    .toLowerCase()
    .replace(/[^\w\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const summaryPatterns = [
    'summary', 'summarize', 'summarise', 'overview', 'architecture',
    'compare', 'all repos', 'repositories', 'project structure', 'entry point', 'how does this work'
  ];
  const isOverviewQuery = summaryPatterns.some(p => normalized.includes(p));
  const tokens = normalized.split(/\s+/).filter(t => t.length > 2 && !STOP_WORDS.has(t));

  const scored = allChunks.map((chunk, idx) => {
    const titleLower = String(chunk.title || '').toLowerCase();
    const contentLower = String(chunk.content || '').toLowerCase();
    const repoLower = String(chunk.repository || '').toLowerCase();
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
    if (repoLower && normalized.includes(repoLower.split('/').pop())) {
      score += 8;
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

  if (matched.length > 0) return matched;
  return pool.map(r => r.chunks[0]).filter(Boolean).slice(0, maxResults);
}

module.exports = {
  isIndexableFile,
  getFilePriority,
  selectFilesForIndexing,
  splitTextIntoChunks,
  buildRepositoryChunks,
  searchInRepositories
};
