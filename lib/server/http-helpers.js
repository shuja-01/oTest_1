const { URL } = require('url');
const {
  logHttpRequest,
  logHttpResponse
} = require('../logger');

function send(res, status, body, type = 'application/json') {
  if (res.writableEnded || res.destroyed) return;
  res._logResponseBody = body;
  res._logContentType = type;
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(type.includes('json') ? JSON.stringify(body) : body);
}

function createRequestAbortSignal(req, res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClose);
  req.on('aborted', () => controller.abort());
  return controller.signal;
}

function readRawBody(req, maxBytes = 100 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let exceeded = false;

    req.on('data', chunk => {
      if (exceeded) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        exceeded = true;
        const err = new Error(`Upload too large. Maximum allowed size is ${Math.round(maxBytes / (1024 * 1024))} MB.`);
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!exceeded) {
        const buf = Buffer.concat(chunks);
        if (!req._isJsonRead && !req._reqLogged) {
          req._reqLogged = true;
          logHttpRequest({
            requestId: req._requestId || 'req',
            method: req.method,
            url: req.url,
            ip: req.socket?.remoteAddress,
            contentType: req.headers['content-type'],
            contentLength: buf.length,
            body: {
              binaryUpload: true,
              fileName: req.headers['x-file-name'] || 'unknown',
              bytes: buf.length
            }
          });
        }
        resolve(buf);
      }
    });

    req.on('error', err => {
      if (!exceeded) reject(err);
    });
  });
}

async function readJson(req, maxBytes = 25 * 1024 * 1024) {
  req._isJsonRead = true;
  const buf = await readRawBody(req, maxBytes);
  const textBody = buf.toString('utf8');
  const parsed = JSON.parse(textBody || '{}');
  if (!req._reqLogged) {
    req._reqLogged = true;
    logHttpRequest({
      requestId: req._requestId || 'req',
      method: req.method,
      url: req.url,
      ip: req.socket?.remoteAddress,
      contentType: req.headers['content-type'],
      contentLength: buf.length,
      body: parsed
    });
  }
  return parsed;
}

function buildHeaders(session, extra = {}) {
  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'ZephyrApiClient/1.0',
    ...extra
  };
  if (session.authType === 'bearer') {
    headers.Authorization = `Bearer ${session.secret}`;
  } else {
    headers.Authorization = `Basic ${Buffer.from(`${session.username}:${session.secret}`).toString('base64')}`;
  }
  return headers;
}

function cleanBase(url) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new Error('Only HTTP/HTTPS Jira URLs are allowed');
  }
  return u.toString().replace(/\/$/, '');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function attachRequestLogging(req, res, requestId, startTime) {
  req._requestId = requestId;
  req._startTime = startTime;
  req._reqLogged = false;

  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    req._reqLogged = true;
    logHttpRequest({
      requestId,
      method: req.method,
      url: req.url,
      ip: req.socket?.remoteAddress
    });
  }

  let capturedStatus = 200;
  let capturedType = '';
  const origWriteHead = res.writeHead.bind(res);
  res.writeHead = (statusCode, ...rest) => {
    capturedStatus = statusCode;
    const maybeHeaders = typeof rest[0] === 'object' ? rest[0] : rest[1];
    if (maybeHeaders && typeof maybeHeaders === 'object') {
      const ctKey = Object.keys(maybeHeaders).find(k => k.toLowerCase() === 'content-type');
      if (ctKey) capturedType = String(maybeHeaders[ctKey]);
    }
    return origWriteHead(statusCode, ...rest);
  };

  const origEnd = res.end.bind(res);
  res.end = (chunk, ...rest) => {
    if (!req._reqLogged) {
      req._reqLogged = true;
      logHttpRequest({
        requestId,
        method: req.method,
        url: req.url,
        ip: req.socket?.remoteAddress,
        contentType: req.headers['content-type'],
        contentLength: req.headers['content-length']
      });
    }

    const finalType = res._logContentType || capturedType || String(res.getHeader('content-type') || '');
    const finalBody = res._logResponseBody !== undefined
      ? res._logResponseBody
      : (typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8', 0, 500) : undefined);

    logHttpResponse({
      requestId,
      method: req.method,
      url: req.url,
      statusCode: res.statusCode || capturedStatus,
      durationMs: Date.now() - startTime,
      contentType: finalType,
      body: finalBody
    });

    return origEnd(chunk, ...rest);
  };
}

module.exports = {
  send,
  createRequestAbortSignal,
  readRawBody,
  readJson,
  buildHeaders,
  cleanBase,
  sleep,
  attachRequestLogging
};
