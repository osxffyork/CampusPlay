// Errors carry an HTTP status and a machine-readable code, so the route layer
// can turn any thrown error into a meaningful status code + JSON body.
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

const badRequest = (code, msg, details) => new AppError(400, code, msg, details);
const unauthorized = (msg = 'Please log in first.') => new AppError(401, 'UNAUTHENTICATED', msg);
const forbidden = (code, msg) => new AppError(403, code, msg);
const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found.`);
const conflict = (code, msg, details) => new AppError(409, code, msg, details);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict };
