require('dotenv').config();

const http = require('http');
const {
  logError,
  logServerUp,
  logServerDown
} = require('./lib/logger');
const {
  send,
  attachRequestLogging
} = require('./lib/server/http-helpers');
const { handleStaticRoutes } = require('./lib/server/static-routes');
const { handleJiraRoutes } = require('./lib/routes/jira-routes');
const { handleBitbucketRoutes } = require('./lib/routes/bitbucket-routes');
const { handleConfluenceRoutes } = require('./lib/routes/confluence-routes');
const { handleProgramRoutes } = require('./lib/routes/program-routes');
const { handleDocumentRoutes } = require('./lib/routes/document-routes');
const { handleProfileRoutes } = require('./lib/routes/profile-routes');
const { handleTestcaseExportRoutes } = require('./lib/routes/testcase-export-routes');
const { handleIssueFinderRoutes } = require('./lib/routes/issue-finder-routes');
const { handleAiRoutes } = require('./lib/routes/ai-routes');

// Internal Jira may use enterprise SSL certificates that are not
// trusted by the local Node runtime. Disable certificate validation
// for local POC development only if needed.
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const PORT = process.env.PORT || 8080;
let requestCounter = 0;

const ROUTE_HANDLERS = [
  handleStaticRoutes,
  handleJiraRoutes,
  handleBitbucketRoutes,
  handleConfluenceRoutes,
  handleProgramRoutes,
  handleDocumentRoutes,
  handleProfileRoutes,
  handleTestcaseExportRoutes,
  handleIssueFinderRoutes,
  handleAiRoutes
];

const server = http.createServer(async (req, res) => {
  const requestId = `req-${++requestCounter}`;
  const startTime = Date.now();
  attachRequestLogging(req, res, requestId, startTime);

  try {
    for (const handler of ROUTE_HANDLERS) {
      const handled = await handler(req, res);
      if (handled) return;
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e.name === 'ClientAbortError' || res.writableEnded || res.destroyed) return;
    logError('HTTP-ERR', `[${requestId}] Unhandled error on ${req.method} ${req.url}`, {
      statusCode: e.statusCode || 500,
      error: e.message || 'Unexpected error'
    });
    send(res, e.statusCode || 500, { error: e.message || 'Unexpected error' });
  }
});

server.on('error', err => {
  logServerDown({ reason: 'server-error', error: err });
});

server.listen(PORT, 'localhost', () => {
  logServerUp({ port: PORT, host: 'localhost' });
});

function handleGracefulShutdown(signal) {
  logServerDown({ reason: 'signal', signal });
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', () => handleGracefulShutdown('SIGINT'));
process.on('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
process.on('SIGHUP', () => handleGracefulShutdown('SIGHUP'));

process.on('uncaughtException', err => {
  logServerDown({ reason: 'uncaughtException', error: err });
  process.exit(1);
});

process.on('unhandledRejection', reason => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  logError('PROCESS', 'Unhandled Promise Rejection', { error: err.stack || err.message });
});

process.on('exit', code => {
  logServerDown({ reason: `process-exit(${code})` });
});
