// Data layer for registrations (players and waitlists).
module.exports = (db) => ({
  findActive(gameId, userId) {
    return db.prepare(
      `SELECT * FROM registrations WHERE game_id = ? AND user_id = ? AND status IN ('REGISTERED','WAITLISTED')`
    ).get(gameId, userId);
  },
  countRegistered(gameId) {
    return db.prepare(`SELECT COUNT(*) AS n FROM registrations WHERE game_id = ? AND status = 'REGISTERED'`).get(gameId).n;
  },
  create({ gameId, userId, status, now }) {
    const info = db.prepare(
      'INSERT INTO registrations (game_id, user_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(gameId, userId, status, now, now);
    return db.prepare('SELECT * FROM registrations WHERE id = ?').get(info.lastInsertRowid);
  },
  setStatus(id, status, now) {
    db.prepare('UPDATE registrations SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
  },
  // First person in line = lowest id among WAITLISTED rows.
  nextWaitlisted(gameId) {
    return db.prepare(
      `SELECT * FROM registrations WHERE game_id = ? AND status = 'WAITLISTED' ORDER BY id LIMIT 1`
    ).get(gameId);
  },
  waitlistPosition(gameId, registrationId) {
    return db.prepare(
      `SELECT COUNT(*) AS n FROM registrations WHERE game_id = ? AND status = 'WAITLISTED' AND id <= ?`
    ).get(gameId, registrationId).n;
  },
  roster(gameId) {
    return db.prepare(
      `SELECT r.id, r.user_id, r.status, r.created_at, u.name
         FROM registrations r JOIN users u ON u.id = r.user_id
        WHERE r.game_id = ? AND r.status IN ('REGISTERED','WAITLISTED')
        ORDER BY r.status = 'WAITLISTED', r.id`
    ).all(gameId);
  },
  // Active registrations of a user whose game overlaps [start, end).
  // Half-open intervals: a game ending at 18:00 does not clash with one starting at 18:00.
  findOverlapping(userId, start, end, excludeGameId = 0) {
    return db.prepare(
      `SELECT r.id, r.status, g.id AS game_id, g.title, s.starts_at, s.ends_at
         FROM registrations r
         JOIN games g ON g.id = r.game_id
         JOIN slots s ON s.id = g.slot_id
        WHERE r.user_id = ? AND r.status IN ('REGISTERED','WAITLISTED')
          AND g.status IN ('DRAFT','OPEN','CONFIRMED')
          AND g.id <> ?
          AND s.starts_at < ? AND s.ends_at > ?`
    ).all(userId, excludeGameId, end, start);
  },
  listForUser(userId, { from } = {}) {
    return db.prepare(
      `SELECT r.id AS registration_id, r.status AS registration_status, r.created_at AS registered_at, g.id AS game_id
         FROM registrations r JOIN games g ON g.id = r.game_id JOIN slots s ON s.id = g.slot_id
        WHERE r.user_id = ? AND r.status IN ('REGISTERED','WAITLISTED') AND s.ends_at > ?
        ORDER BY s.starts_at`
    ).all(userId, from ?? 0);
  },
  countActive() {
    return db.prepare(`SELECT status, COUNT(*) AS n FROM registrations WHERE status <> 'WITHDRAWN' GROUP BY status`).all();
  },
  setAttended(id, attended) {
    db.prepare('UPDATE registrations SET attended = ? WHERE id = ?').run(attended ? 1 : 0, id);
  },
});
