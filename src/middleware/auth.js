// Session middleware. The user's identity ALWAYS comes from the session cookie,
// never from the request body — including for the AI agent's tools.
const { unauthorized, forbidden } = require('../lib/errors');

const COOKIE = 'cp_session';

function loadUser(auth) {
  return (req, _res, next) => {
    req.sessionToken = req.cookies?.[COOKIE];
    req.user = auth.userForToken(req.sessionToken);
    next();
  };
}

const requireAuth = (req, _res, next) => (req.user ? next() : next(unauthorized()));

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden('FORBIDDEN_ROLE', `This action requires role: ${roles.join(' or ')}.`));
  next();
};

function cookieOptions(config) {
  return {
    httpOnly: true,          // JavaScript cannot read it (limits XSS damage)
    sameSite: 'lax',         // not sent on cross-site POSTs (CSRF defence)
    secure: config.cookieSecure, // HTTPS-only when deployed behind TLS
    maxAge: config.sessionDays * 86400000,
    path: '/',
  };
}

module.exports = { COOKIE, loadUser, requireAuth, requireRole, cookieOptions };
