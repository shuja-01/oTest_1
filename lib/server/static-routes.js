const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { send } = require('./http-helpers');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const HTML_ROUTES = {
  '/': 'login.html',
  '/login': 'login.html',
  '/login.html': 'login.html',
  '/home': 'home.html',
  '/home.html': 'home.html',
  '/ai-chat': 'ai-chat.html',
  '/ai-chat.html': 'ai-chat.html',
  '/unified-chat': 'ai-chat.html',
  '/jira-workspace.html': 'jira-workspace.html',
  '/workspace': 'jira-workspace.html',
  '/index.html': 'jira-workspace.html',
  '/newUI.html': 'jira-workspace.html',
  '/newui.html': 'jira-workspace.html',
  '/newui': 'jira-workspace.html',
  '/how-it-works.html': 'how-it-works.html',
  '/guide': 'how-it-works.html',
  '/help': 'how-it-works.html',
  '/tool-overview.html': 'tool-overview.html',
  '/overview': 'tool-overview.html',
  '/about': 'tool-overview.html',
  '/pages-guide.html': 'pages-guide.html',
  '/pages': 'pages-guide.html',
  '/pages-guide': 'pages-guide.html',
  '/document-hub.html': 'document-hub.html',
  '/bitbucket-hub.html': 'bitbucket-hub.html',
  '/bitbucket-diagram.html': 'bitbucket-diagram.html',
  '/confluence-hub.html': 'confluence-hub.html',
  '/onboarding-hub.html': 'onboarding-hub.html',
  '/testcase-exporter.html': 'testcase-exporter.html',
  '/testcase-exporter': 'testcase-exporter.html',
  '/test-exporter': 'testcase-exporter.html',
  '/issue-finder.html': 'issue-finder.html',
  '/issue-finder': 'issue-finder.html',
  '/duplicate-finder': 'issue-finder.html'
};

const ROOT_JS_ROUTES = {
  '/bitbucket-diagram.js': 'bitbucket-diagram.js',
  '/onboarding-hub.js': 'onboarding-hub.js'
};

const ASSET_ALIASES = {
  'css/newui/charts.css': 'css/newui/analytics.css',
  'css/newui/analytics.css': 'css/newui/charts.css',
  'js/newui/dropdowns-health.js': 'js/newui/dropdowns-analytics.js',
  'js/newui/dropdowns-analytics.js': 'js/newui/dropdowns-health.js',
  'js/newui/charts-sources.js': 'js/newui/analytics-sources.js',
  'js/newui/analytics-sources.js': 'js/newui/charts-sources.js'
};

function resolvePublicAssetPath(relPath) {
  const cleanRel = String(relPath || '').replace(/^\/+/, '').replace(/\\/g, '/');
  const candidates = [cleanRel];
  if (ASSET_ALIASES[cleanRel]) {
    candidates.push(ASSET_ALIASES[cleanRel]);
  }

  for (const cand of candidates) {
    const resolved = path.resolve(PUBLIC_DIR, cand);
    if (!resolved.startsWith(PUBLIC_DIR + path.sep)) continue;
    try {
      if (fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function inlineLocalAssets(html) {
  let out = html.replace(
    /<link\s+rel="stylesheet"\s+href="\/public\/([^"]+)"\s*\/?>/gi,
    (match, rel) => {
      const assetPath = resolvePublicAssetPath(rel);
      if (!assetPath) {
        console.warn(`[STATIC 404] Missing CSS asset for inline: /public/${rel}`);
        return match;
      }
      const css = fs.readFileSync(assetPath, 'utf8');
      return `<style data-src="/public/${rel}">\n${css}\n</style>`;
    }
  );

  out = out.replace(
    /<script\s+src="\/public\/([^"]+)"\s*><\/script>/gi,
    (match, rel) => {
      const assetPath = resolvePublicAssetPath(rel);
      if (!assetPath) {
        console.warn(`[STATIC 404] Missing JS asset for inline: /public/${rel}`);
        return match;
      }
      const js = fs.readFileSync(assetPath, 'utf8');
      return `<script data-src="/public/${rel}">\n${js}\n</script>`;
    }
  );

  return out;
}

function renderHtmlWithIncludes(filePath, depth = 0) {
  if (depth > 6) {
    throw new Error('Maximum HTML partial include depth exceeded');
  }
  const content = fs.readFileSync(filePath, 'utf8');
  const expanded = content.replace(/<!--\s*@include\s+([^\s]+)\s*-->/g, (_, relPath) => {
    const resolved = path.resolve(ROOT_DIR, relPath);
    if (!resolved.startsWith(ROOT_DIR + path.sep)) {
      throw new Error(`Invalid partial include path: ${relPath}`);
    }
    return renderHtmlWithIncludes(resolved, depth + 1);
  });

  return depth === 0 ? inlineLocalAssets(expanded) : expanded;
}

async function handleStaticRoutes(req, res) {
  if (req.method !== 'GET') return false;

  const pathname = new URL(req.url, 'http://localhost').pathname;

  if (HTML_ROUTES[pathname]) {
    const filePath = path.join(ROOT_DIR, HTML_ROUTES[pathname]);
    const html = renderHtmlWithIncludes(filePath);
    send(res, 200, html, 'text/html; charset=utf-8');
    return true;
  }

  if (ROOT_JS_ROUTES[pathname]) {
    const js = await fs.promises.readFile(path.join(ROOT_DIR, ROOT_JS_ROUTES[pathname]), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(js);
    return true;
  }

  if (pathname.startsWith('/public/')) {
    const rel = pathname.slice('/public/'.length);
    const resolved = resolvePublicAssetPath(rel);
    if (!resolved) {
      console.warn(`[STATIC 404] Missing asset file: /public/${rel}`);
      return false;
    }
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const data = await fs.promises.readFile(resolved);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
    return true;
  }

  return false;
}

module.exports = {
  handleStaticRoutes,
  renderHtmlWithIncludes
};
