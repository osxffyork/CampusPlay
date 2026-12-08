// Opens the SQLite database and applies the schema.
// better-sqlite3 is synchronous: each transaction runs to completion before the
// next request is handled, which is what makes "last spot" races impossible
// inside one Node process. The unique indexes in schema.sql are the second line
// of defence.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

function openDatabase(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  return db;
}

module.exports = { openDatabase };
