// Concurrency: many requests hitting the same slot or the same last spot at once.
// Exactly one may win; nothing may be double-booked or overfilled.
const { makeWorld, loginAs, makeStudents, newSlot, request } = require('./helpers');
const { PASSWORD } = require('../scripts/fixtures/eval-fixture');

let w;
beforeEach(() => { w = makeWorld(); });
afterEach(() => w.ctx.db.close());

async function agentsFor(users) {
  return Promise.all(users.map(async (u) => {
    const a = request.agent(w.app);
    await a.post('/api/auth/login').send({ email: u.email, password: u.email.startsWith('extra') ? 'x' : PASSWORD });
    return a;
  }));
}

test('50 students race for the last spot: exactly 1 gets it, 49 are waitlisted, never overfilled', async () => {
  // Game 9: 9/12 registered. Fill it to 11/12 so one spot remains.
  const fillers = makeStudents(w.ctx, 2, 'fill');
  fillers.forEach((u) => w.ctx.services.games.joinGame(u, 9));
  const racers = makeStudents(w.ctx, 50, 'extra');
  const agents = await agentsFor(racers);
  const results = await Promise.all(agents.map((a) => a.post('/api/games/9/join').send({})));
  const statuses = results.map((r) => r.body.status);
  expect(statuses.filter((s) => s === 'REGISTERED')).toHaveLength(1);
  expect(statuses.filter((s) => s === 'WAITLISTED')).toHaveLength(49);
  const g = w.ctx.repos.games.findById(9);
  expect(g.registered_count).toBe(12);
  expect(g.waitlist_count).toBe(49);
});

test('50 simultaneous create requests for one slot, repeated 10 times: exactly one game per slot', async () => {
  const dan = await loginAs(w.app, 'dan');
  for (let round = 0; round < 10; round++) {
    const slot = newSlot(w.ctx, `2026-12-${String(16 + round).padStart(2, '0')}`, '18:00', 3);
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) =>
      dan.post('/api/games').send({ slot_id: slot.id, sport: 'soccer', title: `Race ${round}-${i}`, min_players: 4, max_players: 10 })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(49);
  }
});

test('one user double-clicking Join 50 times gets exactly one registration', async () => {
  const bob = await loginAs(w.app, 'bob');
  const results = await Promise.all(Array.from({ length: 50 }, () => bob.post('/api/games/6/join').send({})));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409)).toHaveLength(49);
  expect(w.ctx.repos.games.findById(6).registered_count).toBe(3);
});

test('the database itself refuses a second active game on a slot', () => {
  const slotId = w.ctx.repos.games.findById(1).slot_id;
  expect(() => w.ctx.repos.games.create({ slotId, organizerId: w.users.dan.id, sport: 'basketball', title: 'x', description: '', skillLevel: 'all', minPlayers: 2, maxPlayers: 4, confirmDeadline: 0, status: 'OPEN', now: 0 }))
    .toThrow(/UNIQUE constraint failed/);
});
