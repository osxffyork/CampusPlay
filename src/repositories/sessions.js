// Data layer for login sessions. Only a SHA-256 hash of the session token is stored,
// so a leaked database dump cannot be replayed as a cookie.
module.exports = (db) => ({
  create({ tokenHash, userId, now, expiresAt }) {
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, now, expiresAt);
  },
  findUser(tokenHash, now) {
    return db.prepare(
      `SELECT u.id, u.student_id, u.name, u.email, u.role, u.verified
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ?`
    ).get(tokenHash, now);
  },
  delete(tokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  },
  deleteExpired(now) {
    return db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
  },
});
