// Cross-cutting HTTP middleware: request timing, JSON-only writes, 404s and errors.
const { AppError } = require('../lib/errors');

// Records method, route pattern, status and duration for every API request.
function requestLogger({ repos, clock, enabled }) {
  return (req, res, next) => {
    if (!enabled || !req.path.startsWith('/api/') || req.path === '/api/stream') return next();
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const route = req.route ? `${req.baseUrl}${req.route.path}` : req.baseUrl || req.path;
      try { repos.logs.logRequest({ method: req.method, route, status: res.statusCode, ms, now: clock.now() }); } catch { /* never break a response for logging */ }
    });
    next();
  };
}

// State-changing API calls must send JSON. A cross-site HTML form cannot send
// application/json without a CORS preflight, which closes the classic CSRF hole.
function requireJson(req, _res, next) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.path.startsWith('/api/') && !req.is('application/json')) {
    return next(new AppError(415, 'JSON_REQUIRED', 'Send requests as application/json.'));
  }
  next();
}

function notFoundApi(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}.`));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (err.type === 'entity.parse.failed') err = new AppError(400, 'BAD_JSON', 'Request body is not valid JSON.');
  if (err.type === 'entity.too.large') err = new AppError(413, 'TOO_LARGE', 'Request body is too large.');
  const status = err instanceof AppError ? err.status : 500;
  if (status >= 500) console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, err);
  res.status(status).json({
    error: {
      code: err.code && status < 500 ? err.code : 'INTERNAL_ERROR',
      message: status < 500 ? err.message : 'Something went wrong on our side.',
      ...(err.details ? { details: err.details } : {}),
    },
  });
}

module.exports = { requestLogger, requireJson, notFoundApi, errorHandler };
