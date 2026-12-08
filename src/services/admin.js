// Admin-only business logic: verifying students and managing facility slots.
const { badRequest, notFound, conflict } = require('../lib/errors');
const { fromLocal, addDays } = require('../lib/time');

module.exports = function createAdminService({ repos, clock }) {
  function setVerified(userId, verified) {
    const u = repos.users.findById(userId);
    if (!u) throw notFound('User');
    return repos.users.setVerified(userId, verified);
  }

  // Create one slot per (time × week). Duplicate slots are skipped, not errors.
  function createSlots({ facility_id, date, times, duration_minutes = 120, weeks = 1 }) {
    const f = repos.facilities.findById(facility_id);
    if (!f) throw notFound('Facility');
    const now = clock.now();
    const created = [];
    let skipped = 0;
    repos.transaction(() => {
      for (let w = 0; w < weeks; w++) {
        const day = addDays(date, 7 * w);
        for (const t of times) {
          const startsAt = fromLocal(day, t);
          if (startsAt <= now) throw badRequest('SLOT_IN_PAST', `${day} ${t} is in the past.`);
          try {
            created.push(repos.facilities.createSlot({ facilityId: facility_id, startsAt, endsAt: startsAt + duration_minutes * 60000 }));
          } catch (e) {
            if (String(e.code).startsWith('SQLITE_CONSTRAINT')) skipped += 1; else throw e;
          }
        }
      }
    });
    if (!created.length && skipped) throw conflict('SLOTS_EXIST', 'All of those slots already exist.');
    return { created: created.length, skipped, slots: created };
  }

  function stats() {
    const games = Object.fromEntries(repos.games.statusCounts().map((r) => [r.status, r.n]));
    const regs = Object.fromEntries(repos.registrations.countActive().map((r) => [r.status, r.n]));
    return { users: repos.users.counts(), games, registrations: regs, slots: repos.facilities.countSlots() };
  }

  return { setVerified, createSlots, stats };
};
