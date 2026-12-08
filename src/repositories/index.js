// One repository per entity (Lecture 08). Routes and services receive this object
// and never touch `db` directly — swapping SQLite for PostgreSQL/RDS would only
// change files in this folder.
module.exports = function createRepositories(db) {
  return {
    users: require('./users')(db),
    sessions: require('./sessions')(db),
    facilities: require('./facilities')(db),
    games: require('./games')(db),
    registrations: require('./registrations')(db),
    logs: require('./logs')(db),
    // Runs fn inside one SQLite transaction (all-or-nothing).
    transaction: (fn) => db.transaction(fn)(),
    close: () => db.close(),
  };
};
