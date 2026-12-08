// Data layer for games. The service layer decides WHAT is allowed;
// this module only knows HOW to read and write rows.
const GAME_SELECT = `
  SELECT g.*, s.starts_at, s.ends_at, s.facility_id,
         f.name AS facility_name, f.location AS facility_location,
         u.name AS organizer_name,
         (SELECT COUNT(*) FROM registrations r WHERE r.game_id = g.id AND r.status = 'REGISTERED') AS registered_count,
         (SELECT COUNT(*) FROM registrations r WHERE r.game_id = g.id AND r.status = 'WAITLISTED') AS waitlist_count
    FROM games g
    JOIN slots s      ON s.id = g.slot_id
    JOIN facilities f ON f.id = s.facility_id
    JOIN users u      ON u.id = g.organizer_id`;

module.exports = (db) => ({
  findById(id) {
    return db.prepare(`${GAME_SELECT} WHERE g.id = ?`).get(id);
  },
  list({ sport, statuses, from, to, facilityId, organizerId, limit = 100, offset = 0 } = {}) {
    const where = [];
    const args = [];
    if (sport) { where.push('g.sport = ?'); args.push(sport); }
    if (statuses && statuses.length) { where.push(`g.status IN (${statuses.map(() => '?').join(',')})`); args.push(...statuses); }
    if (from !== undefined) { where.push('s.starts_at >= ?'); args.push(from); }
    if (to !== undefined) { where.push('s.starts_at < ?'); args.push(to); }
    if (facilityId) { where.push('s.facility_id = ?'); args.push(facilityId); }
    if (organizerId) { where.push('g.organizer_id = ?'); args.push(organizerId); }
    const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return db.prepare(`${GAME_SELECT} ${sqlWhere} ORDER BY s.starts_at, g.id LIMIT ? OFFSET ?`).all(...args, limit, offset);
  },
  create({ slotId, organizerId, sport, title, description, skillLevel, minPlayers, maxPlayers, confirmDeadline, status, now }) {
    const info = db.prepare(
      `INSERT INTO games (slot_id, organizer_id, sport, title, description, skill_level, min_players, max_players,
                          confirm_deadline, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(slotId, organizerId, sport, title, description, skillLevel, minPlayers, maxPlayers, confirmDeadline, status, now, now);
    return info.lastInsertRowid;
  },
  setStatus(id, status, reason, now) {
    db.prepare('UPDATE games SET status = ?, cancel_reason = COALESCE(?, cancel_reason), updated_at = ? WHERE id = ?')
      .run(status, reason || null, now, id);
  },
  addEvent({ gameId, from, to, reason, now }) {
    db.prepare('INSERT INTO game_events (game_id, from_status, to_status, reason, at) VALUES (?, ?, ?, ?, ?)')
      .run(gameId, from, to, reason || null, now);
  },
  events(gameId) {
    return db.prepare('SELECT from_status, to_status, reason, at FROM game_events WHERE game_id = ? ORDER BY id').all(gameId);
  },
  // Games whose confirmation deadline has passed but which are not confirmed yet.
  dueForDeadline(now) {
    return db.prepare(`${GAME_SELECT} WHERE g.status IN ('DRAFT','OPEN') AND g.confirm_deadline <= ?`).all(now);
  },
  // Confirmed games that have finished.
  dueForCompletion(now) {
    return db.prepare(`${GAME_SELECT} WHERE g.status = 'CONFIRMED' AND s.ends_at <= ?`).all(now);
  },
  statusCounts() {
    return db.prepare('SELECT status, COUNT(*) AS n FROM games GROUP BY status').all();
  },
});
