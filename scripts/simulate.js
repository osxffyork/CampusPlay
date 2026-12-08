#!/usr/bin/env node
// Simulation: 500 synthetic students over 4 simulated weeks.
// The SAME random event stream (organizers picking courts, students joining,
// withdrawing and not showing up) is replayed twice:
//   (A) CampusPlay — through the real service layer on an in-memory database
//       (slot holds, waitlist, overlap rule, deadline job all active)
//   (B) a naive shared sign-up sheet — no slot holds, no waitlist, no deadline,
//       no overlap check (what a group chat + spreadsheet does)
// Repeated for several no-show rates to show how sensitive the numbers are.
// This is a MODEL with stated assumptions, not a prediction of real behaviour.
const fs = require('fs');
const path = require('path');
const { createContext } = require('../src/context');
const { hashPassword } = require('../src/services/auth');
const { clock, fromLocal, addDays } = require('../src/lib/time');
const { mulberry32, FACILITIES } = require('./fixtures/common');

const A = {
  students: 500, weeks: 4, seed: 7, gamesPerWeek: 60, unverifiedShare: 0.10,
  withdrawProb: 0.15, overfillProb: 0.10, refillProb: 0.25, noShowRates: [0.1, 0.2, 0.3],
  demandRange: [0.5, 1.5], // interested players = max_players × U(0.5, 1.5)
  times: ['08:00', '12:00', '16:00', '18:00', '20:00'], timeWeights: [0.5, 1, 1, 2.5, 2],
  startMonday: '2027-01-04',
};
const SPORTS = ['basketball', 'volleyball', 'soccer'];

function weighted(rand, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return i; }
  return weights.length - 1;
}

// ---------- 1. generate one event stream ----------
function generate(noShow) {
  const rand = mulberry32(A.seed);
  const students = Array.from({ length: A.students }, (_, i) => ({
    i, verified: rand() > A.unverifiedShare, sports: SPORTS.filter(() => rand() < 0.5).concat(SPORTS[i % 3]),
  }));
  const weeks = [];
  for (let w = 0; w < A.weeks; w++) {
    const attempts = [];
    for (let k = 0; k < A.gamesPerWeek; k++) {
      const day = Math.floor(rand() * 7);
      const time = A.times[weighted(rand, A.timeWeights)];
      const facility = Math.floor(rand() * FACILITIES.length);
      const fsports = FACILITIES[facility].sports.split(',');
      const sport = fsports[Math.floor(rand() * fsports.length)];
      const max = sport === 'soccer' ? 12 + Math.floor(rand() * 8) : 8 + Math.floor(rand() * 5);
      const min = Math.round(max * (0.55 + rand() * 0.15));
      const pool = students.filter((s) => s.sports.includes(sport));
      const n = Math.round(max * (A.demandRange[0] + rand() * (A.demandRange[1] - A.demandRange[0])));
      const arrivals = [];
      for (let j = 0; j < n; j++) {
        arrivals.push({ s: pool[Math.floor(rand() * pool.length)].i, withdraw: rand() < A.withdrawProb, noShow: rand() < noShow, overfill: rand() < A.overfillProb, refill: rand() < A.refillProb });
      }
      attempts.push({ day, time, facility, sport, min, max, arrivals });
    }
    weeks.push(attempts);
  }
  return { students, weeks };
}

const overlap = (a, b) => a.start < b.end && b.start < a.end;

// ---------- 2a. replay on a naive sign-up sheet ----------
function runNaive({ students, weeks }) {
  const m = { game_requests: 0, games_opened: 0, reached_min: 0, played_ok: 0, double_bookings: 0, overfilled: 0, turned_away: 0, wasted_trips: 0, promoted_from_waitlist: 0, overlap_double_commitments: 0, cancelled_early: 0, unverified_admitted: 0 };
  weeks.forEach((attempts, w) => {
    const taken = new Map();
    const commitments = new Map(); // student -> [{start,end}]
    for (const at of attempts) {
      const date = addDays(A.startMonday, 7 * w + at.day);
      const start = fromLocal(date, at.time); const end = start + 2 * 3600000;
      const key = `${at.facility}|${start}`;
      m.game_requests += 1;
      m.games_opened += 1;
      const courtLost = taken.has(key); // a second group turns up for the same court
      if (courtLost) m.double_bookings += 1; else taken.set(key, true);
      let players = [];
      const turnedAway = [];
      for (const a of at.arrivals) {
        if (players.some((p) => p.s === a.s)) continue;
        if (players.length < at.max || a.overfill) players.push(a); else turnedAway.push(a);
      }
      if (players.length > at.max) m.overfilled += 1;
      m.turned_away += turnedAway.length;
      players = players.filter((p) => !p.withdraw); // holes stay open…
      for (const t of turnedAway) if (players.length < at.max && t.refill && !t.withdraw) players.push(t); // …unless someone re-checks the sheet
      if (players.length >= at.min) m.reached_min += 1;
      m.unverified_admitted += players.filter((p) => !students[p.s].verified).length; // a sheet cannot check who is a student
      let attending = 0;
      for (const p of players) {
        const mine = commitments.get(p.s) || [];
        const clash = mine.some((c) => overlap(c, { start, end }));
        if (clash) m.overlap_double_commitments += 1;
        else mine.push({ start, end });
        commitments.set(p.s, mine);
        if (!p.noShow && !clash) attending += 1;
      }
      if (attending >= at.min && !courtLost) m.played_ok += 1; else m.wasted_trips += attending;
    }
  });
  return m;
}

// ---------- 2b. replay through the real CampusPlay services ----------
function runCampusPlay({ students, weeks }) {
  clock.set(fromLocal(A.startMonday, '00:00') - 86400000);
  const ctx = createContext({ dbFile: ':memory:', logAi: false });
  const { repos, services } = ctx;
  const hash = hashPassword('sim', 4);
  const now0 = clock.now();
  const users = students.map((s) => repos.users.create({ studentId: `S${s.i}`, name: `Sim Student${s.i}`, email: `s${s.i}@sim.test`, passwordHash: hash, verified: s.verified ? 1 : 0, now: now0 }));
  const organizer = repos.users.create({ studentId: 'ORG', name: 'Sim Organizer', email: 'org@sim.test', passwordHash: hash, role: 'organizer', verified: 1, now: now0 });
  const facs = FACILITIES.map((f) => repos.facilities.create(f));
  const m = { game_requests: 0, games_opened: 0, reached_min: 0, played_ok: 0, double_bookings: 0, overfilled: 0, turned_away: 0, wasted_trips: 0, promoted_from_waitlist: 0, overlap_double_commitments: 0, cancelled_early: 0, unverified_admitted: 0, no_free_court: 0, moved_to_other_court: 0, blocked_unverified: 0, blocked_overlap: 0 };

  weeks.forEach((attempts, w) => {
    clock.set(fromLocal(addDays(A.startMonday, 7 * w), '00:00') - 86400000); // Sunday before the week
    for (let d = 0; d < 7; d++) for (const f of facs) for (const t of A.times) {
      const s = fromLocal(addDays(A.startMonday, 7 * w + d), t);
      repos.facilities.createSlot({ facilityId: f.id, startsAt: s, endsAt: s + 7200000 });
    }
    const created = [];
    for (const at of attempts) {
      const start = fromLocal(addDays(A.startMonday, 7 * w + at.day), at.time);
      // The organizer asks for a court; if it is held, CampusPlay shows the free alternatives at the same time.
      const options = repos.facilities.listSlots({ from: start, to: start + 1, freeOnly: false })
        .sort((a, b) => (a.facility_id === facs[at.facility].id ? -1 : 0) - (b.facility_id === facs[at.facility].id ? -1 : 0));
      let game = null;
      for (const slot of options) {
        if (!slot.sports.split(',').includes(at.sport) || at.max > slot.capacity) continue;
        try {
          game = services.games.createGame(organizer, { slot_id: slot.id, sport: at.sport, title: `Sim ${at.sport}`, min_players: at.min, max_players: at.max, deadline_minutes_before: 120, publish: true });
          if (slot.facility_id !== facs[at.facility].id) m.moved_to_other_court += 1;
          break;
        } catch (e) { if (e.code !== 'SLOT_TAKEN') throw e; }
      }
      m.game_requests += 1;
      if (!game) { m.no_free_court += 1; continue; } // no court free at that time: no game, nobody shows up to a taken court
      m.games_opened += 1;
      created.push({ id: game.id, at });
      for (const a of at.arrivals) {
        try {
          const r = services.games.joinGame(users[a.s], game.id);
          if (r.status === 'WAITLISTED') m.turned_away += 0; // waitlisted, not lost
        } catch (e) {
          if (e.code === 'NOT_VERIFIED') m.blocked_unverified += 1;
          else if (e.code === 'SCHEDULE_OVERLAP') m.blocked_overlap += 1;
        }
      }
    }
    // Withdrawals happen before the deadline; the waitlist refills the holes.
    for (const { id, at } of created) {
      for (const a of at.arrivals.filter((x) => x.withdraw)) {
        try {
          const r = services.games.withdraw(users[a.s], id);
          if (r.promoted_user) m.promoted_from_waitlist += 1;
        } catch { /* not registered (was blocked earlier) */ }
      }
    }
    // Move the clock to the end of the week: the deadline job confirms / cancels / completes.
    clock.set(fromLocal(addDays(A.startMonday, 7 * w + 7), '00:00'));
    services.games.runDeadlineCheck();
    for (const { id, at } of created) {
      const g = repos.games.findById(id);
      const regs = repos.registrations.roster(id).filter((r) => r.status === 'REGISTERED');
      if (regs.length > at.max) m.overfilled += 1;
      if (g.status === 'CANCELLED') { m.cancelled_early += 1; continue; } // everyone notified before the deadline: no wasted trip
      if (regs.length >= at.min) m.reached_min += 1;
      const noShows = new Set(at.arrivals.filter((x) => x.noShow).map((x) => users[x.s].id));
      const attending = regs.filter((r) => !noShows.has(r.user_id)).length;
      if (attending >= at.min) m.played_ok += 1; else m.wasted_trips += attending;
    }
  });
  ctx.db.close();
  clock.reset();
  return m;
}

function rates(m) {
  return {
    ...m,
    reached_min_pct: +(100 * m.reached_min / m.games_opened).toFixed(1),
    played_ok_pct: +(100 * m.played_ok / m.games_opened).toFixed(1),
    played_ok_per_request_pct: +(100 * m.played_ok / m.game_requests).toFixed(1),
  };
}

const t0 = Date.now();
const runs = A.noShowRates.map((ns) => {
  const stream = generate(ns);
  return { no_show_rate: ns, campusplay: rates(runCampusPlay(stream)), naive_sheet: rates(runNaive(stream)) };
});
const out = { run_at: new Date().toISOString(), assumptions: A, runs, note: 'Synthetic model with stated assumptions — not real campus data.' };
fs.mkdirSync(path.join(__dirname, '..', 'eval', 'results'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'eval', 'results', 'simulation.json'), JSON.stringify(out, null, 2));

console.log(`Simulation finished in ${Date.now() - t0} ms (${A.students} students, ${A.weeks} weeks, ${A.gamesPerWeek} game requests/week)\n`);
for (const r of runs) {
  console.log(`No-show rate ${r.no_show_rate * 100}%`);
  console.table(Object.fromEntries(['game_requests', 'games_opened', 'reached_min_pct', 'played_ok', 'played_ok_pct', 'played_ok_per_request_pct', 'unverified_admitted', 'no_free_court', 'moved_to_other_court', 'double_bookings', 'overfilled', 'turned_away', 'promoted_from_waitlist', 'wasted_trips', 'cancelled_early', 'overlap_double_commitments', 'blocked_overlap', 'blocked_unverified']
    .map((k) => [k, { CampusPlay: r.campusplay[k] ?? '-', 'Naive sheet': r.naive_sheet[k] ?? '-' }])));
}
console.log('Saved eval/results/simulation.json');
