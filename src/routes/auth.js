// /api/auth — log in, log out, who am I.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { validate } = require('../middleware/validate');
const { COOKIE, cookieOptions, requireAuth } = require('../middleware/auth');

const loginSchema = {
  type: 'object',
  properties: {
    email: { type: 'string', format: 'email', maxLength: 200 },
    password: { type: 'string', minLength: 1, maxLength: 200 },
  },
  required: ['email', 'password'],
};

module.exports = ({ services, config }) => {
  const r = express.Router();
  // Brute-force protection: 10 login attempts per minute per IP.
  const loginLimiter = rateLimit({
    windowMs: 60_000, limit: config.env === 'test' ? 1000 : 10, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many login attempts. Try again in a minute.' } },
  });

  r.post('/login', loginLimiter, validate({ body: loginSchema }), async (req, res, next) => {
    try {
      const { token, user } = await services.auth.login(req.body.email, req.body.password);
      res.cookie(COOKIE, token, cookieOptions(config));
      res.json({ user });
    } catch (e) { next(e); }
  });

  r.post('/logout', (req, res) => {
    services.auth.logout(req.sessionToken);
    res.clearCookie(COOKIE, { ...cookieOptions(config), maxAge: undefined });
    res.status(204).end();
  });

  r.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

  return r;
};
