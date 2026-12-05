const fs = require('fs');
const path = require('path');

const SENSITIVE_KEY_PATTERN = /^(password|secret|token|apikey|api_key|authorization|cookie|set-cookie|access_token|refresh_token|bearer)$/i;
const DATE_FILE_REGEX = /^app-(\d{4}-\d{2}-\d{2})\.log$/;

let lastCleanupDate = '';
let shutdownLogged = false;

function getLogDir() {
  const configured = (process.env.LOG_DIR || 'logs').trim();
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
}

function getRetentionDays() {
  const parsed = Number(process.env.LOG_RETENTION_DAYS);
  if (!Number.isFinite(parsed) || parsed < 1) return 5;
  return Math.floor(parsed);
}

function getMaxBodyChars() {
  const parsed = Number(process.env.LOG_MAX_BODY_CHARS);
  if (!Number.isFinite(parsed) || parsed < 200) return 2000;
  return Math.floor(parsed);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad3(n) {
  return String(n).padStart(3, '0');
}

function getLocalDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function getLocalTimestamp(date = new Date()) {
  return (
    `${getLocalDateKey(date)} ` +
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.${pad3(date.getMilliseconds())}`
  );
}

function ensureLogDir() {
  const dir = getLogDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getLogFilePath(date = new Date()) {
  const dir = ensureLogDir();
  return path.join(dir, `app-${getLocalDateKey(date)}.log`);
}

function sanitizeValue(value, depth = 0) {
  if (value == null) return value;
  if (depth > 5) return '[MAX_DEPTH]';

  if (typeof value === 'string') {
    if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(value)) {
      return `[IMAGE_DATA_URL ${value.length} chars]`;
    }
    const maxChars = getMaxBodyChars();
    if (value.length > maxChars) {
      return `${value.slice(0, maxChars)}... [truncated ${value.length} chars]`;
    }
    return value;
  }

  if (Buffer.isBuffer(value)) {
    return `[Buffer ${value.length} bytes]`;
  }

  if (Array.isArray(value)) {
    const sliced = value.slice(0, 20).map(item => sanitizeValue(item, depth + 1));
    if (value.length > 20) {
      sliced.push(`... [+${value.length - 20} more items]`);
    }
    return sliced;
  }

  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else if (key === 'content' && typeof val === 'string' && val.length > 3000) {
        out[key] = `[BASE64/CONTENT ${val.length} chars]`;
      } else {
        out[key] = sanitizeValue(val, depth + 1);
      }
    }
    return out;
  }

  return value;
}

function formatMeta(meta) {
  if (meta === undefined || meta === null || meta === '') return '';
  try {
    const safe = sanitizeValue(meta);
    const str = typeof safe === 'string' ? safe : JSON.stringify(safe);
    const maxChars = getMaxBodyChars();
    return str.length > maxChars
      ? `${str.slice(0, maxChars)}... [truncated ${str.length} chars]`
      : str;
  } catch {
    return String(meta).slice(0, 500);
  }
}

function cleanupOldLogs(force = false) {
  const todayKey = getLocalDateKey();
  if (!force && lastCleanupDate === todayKey) return [];
  lastCleanupDate = todayKey;

  const retentionDays = getRetentionDays();
  const dir = ensureLogDir();

  // Compute earliest date key to retain (inclusive of today: e.g. 5 days = today + previous 4 days)
  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - (retentionDays - 1));
  const cutoffKey = getLocalDateKey(cutoff);

  const deleted = [];
  try {
    const entries = fs.readdirSync(dir);
    for (const name of entries) {
      const match = name.match(DATE_FILE_REGEX);
      if (!match) continue;
      const fileDateKey = match[1];
      if (fileDateKey < cutoffKey) {
        try {
          fs.unlinkSync(path.join(dir, name));
          deleted.push(name);
        } catch {
          // Ignore individual unlink failures
        }
      }
    }
  } catch {
    // Ignore directory read errors
  }

  return deleted;
}

function writeEntry(level, tag, message, meta) {
  const now = new Date();
  const deletedFiles = cleanupOldLogs(false);

  const metaStr = formatMeta(meta);
  const line = `[${getLocalTimestamp(now)}] [${level}] [${tag}] ${message}${metaStr ? ` | ${metaStr}` : ''}`;

  // 1. Always write to CMD / terminal
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }

  // 2. Always append to date-wise log file
  try {
    const filePath = getLogFilePath(now);
    const extraLines = deletedFiles.length
      ? deletedFiles
          .map(f => `[${getLocalTimestamp(now)}] [INFO] [LOG-ROTATE] Deleted expired log file (older than ${getRetentionDays()} days): ${f}`)
          .join('\n') + '\n'
      : '';
    fs.appendFileSync(filePath, `${extraLines}${line}\n`, 'utf8');
    if (deletedFiles.length) {
      deletedFiles.forEach(f =>
        console.log(`[${getLocalTimestamp(now)}] [INFO] [LOG-ROTATE] Deleted expired log file (older than ${getRetentionDays()} days): ${f}`)
      );
    }
  } catch (err) {
    console.error(`[${getLocalTimestamp(now)}] [ERROR] [LOGGER] Failed writing log file: ${err.message}`);
  }
}

function logInfo(tag, message, meta) {
  writeEntry('INFO', tag, message, meta);
}

function logWarn(tag, message, meta) {
  writeEntry('WARN', tag, message, meta);
}

function logError(tag, message, meta) {
  writeEntry('ERROR', tag, message, meta);
}

function logHttpRequest({ requestId, method, url, ip, contentType, contentLength, body }) {
  const meta = {
    ip: ip || 'local',
    ...(contentType ? { contentType } : {}),
    ...(contentLength ? { contentLength } : {}),
    ...(body !== undefined ? { body } : {})
  };
  writeEntry('INFO', 'HTTP-REQ', `[${requestId}] --> ${method} ${url}`, meta);
}

function logHttpResponse({ requestId, method, url, statusCode, durationMs, contentType, body }) {
  const level = statusCode >= 500 ? 'ERROR' : statusCode >= 400 ? 'WARN' : 'INFO';
  const isHtmlOrJs =
    String(contentType || '').includes('text/html') ||
    String(contentType || '').includes('application/javascript');

  const meta = {
    status: statusCode,
    durationMs,
    ...(contentType ? { contentType } : {}),
    ...(isHtmlOrJs
      ? { body: `[Static asset ${typeof body === 'string' ? body.length : 0} bytes]` }
      : body !== undefined
        ? { response: body }
        : {})
  };
  writeEntry(level, 'HTTP-RES', `[${requestId}] <-- ${method} ${url} ${statusCode} (${durationMs}ms)`, meta);
}

function logExternalRequest({ service, method = 'GET', url, body }) {
  writeEntry(
    'INFO',
    `${String(service || 'EXT').toUpperCase()}-REQ`,
    `--> ${method} ${url}`,
    body !== undefined ? { body } : undefined
  );
}

function logExternalResponse({ service, method = 'GET', url, statusCode, durationMs, body, error }) {
  const level = error || statusCode >= 500 ? 'ERROR' : statusCode >= 400 ? 'WARN' : 'INFO';
  writeEntry(
    level,
    `${String(service || 'EXT').toUpperCase()}-RES`,
    `<-- ${method} ${url} ${statusCode || 'ERR'} (${durationMs}ms)`,
    error ? { error } : body !== undefined ? { response: body } : undefined
  );
}

function logServerUp({ port, host = 'localhost' }) {
  shutdownLogged = false;
  const deleted = cleanupOldLogs(true);
  const logDir = getLogDir();
  const retentionDays = getRetentionDays();
  const todayFile = getLogFilePath();

  writeEntry('INFO', 'SERVER-UP', `Knowledge Hub server STARTED at http://${host}:${port}`, {
    pid: process.pid,
    nodeVersion: process.version,
    logDir,
    todayLogFile: path.basename(todayFile),
    retentionDays,
    prunedOnStartup: deleted.length
  });

  // Periodic daily cleanup check (every 6 hours, unref'd so it never blocks graceful exit)
  const timer = setInterval(() => {
    cleanupOldLogs(false);
  }, 6 * 60 * 60 * 1000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
}

function logServerDown({ reason = 'shutdown', signal = '', error = null } = {}) {
  if (shutdownLogged) return;
  shutdownLogged = true;
  const level = error ? 'ERROR' : 'INFO';
  writeEntry(level, 'SERVER-DOWN', `Knowledge Hub server STOPPED (${reason}${signal ? ` / ${signal}` : ''})`, {
    pid: process.pid,
    uptimeSec: Math.round(process.uptime()),
    ...(error ? { error: error.stack || error.message || String(error) } : {})
  });
}

module.exports = {
  getLogDir,
  getRetentionDays,
  getLogFilePath,
  cleanupOldLogs,
  sanitizeValue,
  logInfo,
  logWarn,
  logError,
  logHttpRequest,
  logHttpResponse,
  logExternalRequest,
  logExternalResponse,
  logServerUp,
  logServerDown
};
