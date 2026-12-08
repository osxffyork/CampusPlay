#!/usr/bin/env node
// Creates the demo database: ~500 fake students (≈10% unverified), 4 facilities,
// two weeks of time slots and ~40 games with registrations — all synthetic and
// reproducible (fixed random seed). Usage:  npm run seed   (add --force to wipe)
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { createContext } = require('../src/context');
const { hashPassword } = require('../src/services/auth');
const { fromLocal, localDate, addDays, clock } = require('../src/lib/time');
const { mulberry32, fakePerson, FACILITIES } = require('./fixtures/common');

const force = process.argv.includes('--force');
const dbFile = process.env.DB_FILE || config.dbFile;
const N_STUDENTS = Number(process.env.SEED_STUDENTS || 500);
const DEMO_PASSWORD = process.env.SEED_PASSWORD || 'campusplay123';

if (fs.existsSync(dbFile)) {
  if (!force) { console.error(`${dbFile} already exists. Use "npm run seed -- --force" to recreate it.`); process.exit(1); }
  for (const ext of ['', '-wal', '-shm']) fs.rmSync(dbFile + ext, { force: true });
}

const ctx = createContext({ dbFile, ai: { ...config.ai, provider: 'baseline' } });
const { repos, services } = ctx;
const rand = mulberry32(2026);
const now = Date.now();
const t0 = Date.now();

// One bcrypt hash reused for every synthetic account (same demo password) keeps seeding fast;
// passwords are still never stored in plain text.
const hash = hashPassword(DEMO_PASSWORD, 10);

const demo = {
  student: repos.users.create({ studentId: '100000001', name: 'Sam Student', email: 'student@campusplay.test', passwordHash: hash, role: 'student', verified: 1, now }),
  unverified: repos.users.create({ studentId: '100000002', name: 'Uma Unverified', email: 'unverified@campusplay.test', passwordHash: hash, role: 'student', verified: 0, now }),
  organizer: repos.users.create({ studentId: '100000003', name: 'Olivia Organizer', email: 'organizer@campusplay.test', passwordHash: hash, role: 'organizer', verified: 1, now }),
  admin: repos.users.create({ studentId: '100000004', name: 'Adam Admin', email: 'admin@campusplay.test', passwordHash: hash, role: 'admin', verified: 1, now }),
};
const organizers = [demo.organizer];
for (let i = 0; i < 5; i++) {
  const p = fakePerson(10000 + i, rand);
  organizers.push(repos.users.create({ studentId: p.studentId, name: p.name, email: `organizer${i + 1}@campusplay.test`, passwordHash: hash, role: 'organizer', verified: 1, now }));
}
const students = [];
repos.transaction(() => {
  for (let i = 0; i < N_STUDENTS; i++) {
    const p = fakePerson(i, rand);
    students.push(repos.users.create({ studentId: p.studentId, name: p.name, email: p.email, passwordHash: hash, role: 'student', verified: rand() < 0.9 ? 1 : 0, now }));
  }
});

const facilities = FACILITIES.map((f) => repos.facilities.create(f));
const TIMES = ['08:00', '12:00', '16:00', '18:00', '20:00'];
const today = localDate(now);
const slots = [];
repos.transaction(() => {
  for (let d = 0; d < 14; d++) {
    const day = addDays(today, d);
    for (const f of facilities) for (const t of TIMES) {
      const startsAt = fromLocal(day, t);
      if (startsAt > now + 3 * 3600000) slots.push(repos.facilities.createSlot({ facilityId: f.id, startsAt, endsAt: startsAt + 2 * 3600000 }));
    }
  }
});

const TITLES = {
  basketball: ['Pickup Basketball', '5v5 Run', 'Shootaround', '3v3 Half-court', 'Hoops'],
  volleyball: ['Volleyball Social', 'Competitive Volleyball', 'Rec Volleyball', 'Volleyball Fours', 'Volleyball'],
  soccer: ['7-a-side Soccer', 'Futsal', 'Small-sided Soccer', 'Kickabout', 'Pickup Soccer'],
};
const PERIOD = { 8: 'Morning', 12: 'Lunchtime', 16: 'Afternoon', 18: 'Evening', 20: 'Night' };
const NOTES = {
  all: 'Everyone welcome. Synthetic demo game.',
  beginner: 'Beginner friendly: we explain the rules. Synthetic demo game.',
  intermediate: 'Intermediate pace, friendly games. Synthetic demo game.',
  advanced: 'Fast, competitive play. Synthetic demo game.',
};
const hourOf = (ms) => Number(new Intl.DateTimeFormat('en-US', { timeZone: config.timezone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)));
const SKILLS = ['all', 'all', 'beginner', 'intermediate', 'advanced'];
const weekdayName = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: config.timezone, weekday: 'long' }).format(new Date(ms));

// Games are created through the real service layer, so every rule applies.
const shuffled = slots.slice().sort(() => rand() - 0.5).slice(0, 40).sort((a, b) => a.starts_at - b.starts_at);
let gamesCreated = 0;
let joins = 0;
for (const slot of shuffled) {
  const sports = slot.sports.split(',');
  const sport = sports[Math.floor(rand() * sports.length)];
  const max = sport === 'soccer' ? 14 + Math.floor(rand() * 8) : 8 + Math.floor(rand() * 5);
  const min = Math.max(4, Math.round(max * (0.5 + rand() * 0.2)));
  const organizer = organizers[Math.floor(rand() * organizers.length)];
  const base = TITLES[sport][Math.floor(rand() * 5)];
  const skill = SKILLS[Math.floor(rand() * SKILLS.length)];
  const game = services.games.createGame(organizer, {
    slot_id: slot.id, sport, title: `${weekdayName(slot.starts_at)} ${PERIOD[hourOf(slot.starts_at)] || ''} ${base}`.replace(/\s+/g, ' '),
    description: NOTES[skill], skill_level: skill, min_players: min, max_players: max,
    deadline_minutes_before: 120, publish: rand() > 0.05,
  });
  gamesCreated += 1;
  if (game.status === 'DRAFT') continue;
  // Demand: some games fill and get a waitlist, some stay under the minimum.
  const demand = Math.floor(max * (0.2 + rand() * 1.1));
  for (let i = 0; i < demand; i++) {
    const s = students[Math.floor(rand() * students.length)];
    try { services.games.joinGame(s, game.id); joins += 1; } catch { /* unverified / overlap / duplicate: skipped, like in real life */ }
  }
}
// The demo student is in two games so "My schedule" and the assistant have something to show.
for (const g of services.games.listGames({ hasSpace: true, limit: 10 }).slice(0, 2)) {
  try { services.games.joinGame(demo.student, g.id); } catch { /* ignore */ }
}

const stats = services.admin.stats();
console.log(`Seeded ${path.resolve(dbFile)} in ${Date.now() - t0} ms`);
console.log(`  users: ${stats.users.total} (${stats.users.verified} verified), facilities: ${facilities.length}, slots: ${stats.slots}`);
console.log(`  games: ${gamesCreated} ${JSON.stringify(stats.games)}, successful joins: ${joins}`);
console.log(`  demo logins (password "${DEMO_PASSWORD}"): student@ / unverified@ / organizer@ / admin@campusplay.test`);
clock.reset();
ctx.db.close();
