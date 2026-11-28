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

module.exports = {
  isIndexableFile,
  getFilePriority,
  selectFilesForIndexing,
  splitTextIntoChunks,
  buildRepositoryChunks
};
