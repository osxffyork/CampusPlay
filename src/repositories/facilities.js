// Data layer for facilities and their bookable time slots.
const SLOT_SELECT = `
  SELECT s.id, s.facility_id, s.starts_at, s.ends_at, f.name AS facility_name, f.sports, f.capacity,
         (SELECT g.id FROM games g WHERE g.slot_id = s.id AND g.status IN ('DRAFT','OPEN','CONFIRMED')) AS active_game_id
    FROM slots s JOIN facilities f ON f.id = s.facility_id`;

module.exports = (db) => ({
  list() {
    return db.prepare('SELECT * FROM facilities ORDER BY name').all();
  },
  findById(id) {
    return db.prepare('SELECT * FROM facilities WHERE id = ?').get(id);
  },
  create({ name, location = '', sports, capacity }) {
    const info = db.prepare('INSERT INTO facilities (name, location, sports, capacity) VALUES (?, ?, ?, ?)')
      .run(name, location, sports, capacity);
    return this.findById(info.lastInsertRowid);
  },
  findSlot(id) {
    return db.prepare(`${SLOT_SELECT} WHERE s.id = ?`).get(id);
  },
  createSlot({ facilityId, startsAt, endsAt }) {
    const info = db.prepare('INSERT INTO slots (facility_id, starts_at, ends_at) VALUES (?, ?, ?)')
      .run(facilityId, startsAt, endsAt);
    return this.findSlot(info.lastInsertRowid);
  },
  // Free slots = no active game holds them.
  listSlots({ from, to, facilityId, freeOnly = false, limit = 200 }) {
    const where = ['s.starts_at >= ?', 's.starts_at < ?'];
    const args = [from, to];
    if (facilityId) { where.push('s.facility_id = ?'); args.push(facilityId); }
    let sql = `${SLOT_SELECT} WHERE ${where.join(' AND ')}`;
    if (freeOnly) sql = `SELECT * FROM (${sql}) WHERE active_game_id IS NULL`;
    return db.prepare(`${sql} ORDER BY starts_at, facility_id LIMIT ?`).all(...args, limit);
  },
  countSlots() {
    return db.prepare('SELECT COUNT(*) AS n FROM slots').get().n;
  },
});
