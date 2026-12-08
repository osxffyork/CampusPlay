// Data layer: the ONLY module that runs SQL against the users table.
// Every query is parameterized (? placeholders) — never string-concatenated.
const PUBLIC_COLS = 'id, student_id, name, email, role, verified, created_at';

module.exports = (db) => ({
  findById(id) {
    return db.prepare(`SELECT ${PUBLIC_COLS} FROM users WHERE id = ?`).get(id);
  },
  findByEmailWithHash(email) {
    return db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  },
  create({ studentId, name, email, passwordHash, role = 'student', verified = 0, now }) {
    const info = db.prepare(
      `INSERT INTO users (student_id, name, email, password_hash, role, verified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(studentId, name, email, passwordHash, role, verified ? 1 : 0, now);
    return this.findById(info.lastInsertRowid);
  },
  list({ verified, q, limit = 50, offset = 0 } = {}) {
    const where = [];
    const args = [];
    if (verified !== undefined) { where.push('verified = ?'); args.push(verified ? 1 : 0); }
    if (q) { where.push('(name LIKE ? OR email LIKE ? OR student_id LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db.prepare(`SELECT ${PUBLIC_COLS} FROM users ${sqlWhere} ORDER BY name LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const { total } = db.prepare(`SELECT COUNT(*) AS total FROM users ${sqlWhere}`).get(...args);
    return { rows, total };
  },
  setVerified(id, verified) {
    db.prepare('UPDATE users SET verified = ? WHERE id = ?').run(verified ? 1 : 0, id);
    return this.findById(id);
  },
  counts() {
    return db.prepare(
      `SELECT COUNT(*) AS total, SUM(verified) AS verified,
              SUM(role = 'organizer') AS organizers, SUM(role = 'admin') AS admins FROM users`
    ).get();
  },
});
