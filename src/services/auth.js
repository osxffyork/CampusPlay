// Authentication: bcrypt password check + server-side sessions.
// The cookie holds a random 256-bit token; the database holds only its SHA-256 hash.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { AppError } = require('../lib/errors');

const DUMMY_HASH = bcrypt.hashSync('timing-equaliser', 10);
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

module.exports = function createAuthService({ repos, clock, config }) {
  async function login(email, password) {
    const user = repos.users.findByEmailWithHash(email.trim());
    // Always run bcrypt, even for unknown e-mails, so response time does not reveal which accounts exist.
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) throw new AppError(401, 'BAD_CREDENTIALS', 'Incorrect e-mail or password.');
    const token = crypto.randomBytes(32).toString('base64url');
    const now = clock.now();
    repos.sessions.create({ tokenHash: hashToken(token), userId: user.id, now, expiresAt: now + config.sessionDays * 86400000 });
    return { token, user: repos.users.findById(user.id) };
  }

  function userForToken(token) {
    if (!token) return null;
    return repos.sessions.findUser(hashToken(token), clock.now()) || null;
  }

  function logout(token) {
    if (token) repos.sessions.delete(hashToken(token));
  }

  return { login, userForToken, logout };
};

module.exports.hashPassword = (pw, rounds = 10) => bcrypt.hashSync(pw, rounds);
