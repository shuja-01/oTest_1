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
  '/': 'index.html',
  '/index.html': 'index.html',
  '/newUI.html': 'newUI.html',
  '/newui.html': 'newUI.html',
  '/newui': 'newUI.html',
  '/how-it-works.html': 'how-it-works.html',
  '/guide': 'how-it-works.html',
  '/help': 'how-it-works.html',
  '/document-hub.html': 'document-hub.html',
  '/bitbucket-hub.html': 'bitbucket-hub.html',
  '/bitbucket-diagram.html': 'bitbucket-diagram.html',
  '/confluence-hub.html': 'confluence-hub.html',
  '/onboarding-hub.html': 'onboarding-hub.html'
};

const ROOT_JS_ROUTES = {
  '/bitbucket-diagram.js': 'bitbucket-diagram.js',
  '/onboarding-hub.js': 'onboarding-hub.js'
};

function renderHtmlWithIncludes(filePath, depth = 0) {
  if (depth > 6) {
    throw new Error('Maximum HTML partial include depth exceeded');
  }
  const content = fs.readFileSync(filePath, 'utf8');
  return content.replace(/<!--\s*@include\s+([^\s]+)\s*-->/g, (_, relPath) => {
    const resolved = path.resolve(ROOT_DIR, relPath);
    if (!resolved.startsWith(ROOT_DIR + path.sep)) {
      throw new Error(`Invalid partial include path: ${relPath}`);
    }
    return renderHtmlWithIncludes(resolved, depth + 1);
  });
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
    const resolved = path.resolve(PUBLIC_DIR, rel);
    if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
      send(res, 403, { error: 'Forbidden' });
      return true;
    }
    try {
      const stat = await fs.promises.stat(resolved);
      if (!stat.isFile()) return false;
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
    } catch {
      console.warn(`[STATIC 404] Missing asset file: ${resolved}`);
      return false;
    }
  }

  return false;
}

module.exports = {
  handleStaticRoutes,
  renderHtmlWithIncludes
};
