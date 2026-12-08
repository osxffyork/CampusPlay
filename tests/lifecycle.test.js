// Game lifecycle: Draft -> Open -> Confirmed/Cancelled -> Completed, the waitlist and the deadline job.
const { canTransition } = require('../src/services/games');
const { makeWorld, makeStudents, newSlot, clock, fromLocal } = require('./helpers');

let w;
beforeEach(() => { w = makeWorld(); });
afterEach(() => w.ctx.db.close());
const games = () => w.ctx.services.games;
const status = (id) => w.ctx.repos.games.findById(id).status;

describe('state machine', () => {
  test.each([
    ['DRAFT', 'OPEN'], ['DRAFT', 'CANCELLED'], ['OPEN', 'CONFIRMED'],
    ['OPEN', 'CANCELLED'], ['CONFIRMED', 'COMPLETED'], ['CONFIRMED', 'CANCELLED'],
  ])('allows %s -> %s', (from, to) => expect(canTransition(from, to)).toBe(true));

  test.each([
    ['DRAFT', 'CONFIRMED'], ['OPEN', 'COMPLETED'], ['CANCELLED', 'OPEN'],
    ['COMPLETED', 'OPEN'], ['CANCELLED', 'CONFIRMED'], ['DRAFT', 'COMPLETED'],
  ])('rejects %s -> %s', (from, to) => expect(canTransition(from, to)).toBe(false));

  test('cancelling a completed game is refused with 409', () => {
    clock.set(fromLocal('2026-12-08', '22:01'));
    games().runDeadlineCheck();
    expect(status(3)).toBe('COMPLETED');
    expect(() => games().cancelGame(w.users.dan, 3)).toThrow(expect.objectContaining({ status: 409, code: 'INVALID_TRANSITION' }));
  });
});

describe('joining and the waitlist', () => {
  test('a game confirms itself the moment the minimum is reached', () => {
    expect(status(16)).toBe('OPEN'); // min 6, has 5
    const r = games().joinGame(w.users.bob, 16);
    expect(r.status).toBe('REGISTERED');
    expect(r.game_confirmed).toBe(true);
    expect(status(16)).toBe('CONFIRMED');
  });

  test('joining below the minimum keeps the game OPEN', () => {
    games().joinGame(w.users.bob, 6); // min 6, now 3
    expect(status(6)).toBe('OPEN');
  });

  test('joining a full game puts the player on the waitlist with a position', () => {
    const r = games().joinGame(w.users.bob, 14); // 8/8
    expect(r.status).toBe('WAITLISTED');
    expect(r.waitlist_position).toBe(1);
    expect(w.ctx.repos.games.findById(14).registered_count).toBe(8);
  });

  test('waitlist is first-come first-served and the first in line is promoted automatically', () => {
    const [a, b] = [w.users.bob, w.users.priya];
    games().joinGame(a, 14);
    games().joinGame(b, 14);
    const regs = w.ctx.repos.registrations.roster(14).filter((r) => r.status === 'REGISTERED');
    const leaver = w.ctx.repos.users.findById(regs[0].user_id);
    const out = games().withdraw({ ...leaver, verified: 1 }, 14);
    expect(out.withdrawn_from).toBe('REGISTERED');
    expect(w.ctx.repos.registrations.findActive(14, a.id).status).toBe('REGISTERED');
    expect(w.ctx.repos.registrations.findActive(14, b.id).status).toBe('WAITLISTED');
    expect(games().getGame(14, b).my_waitlist_position).toBe(1);
  });

  test('leaving the waitlist does not promote anyone', () => {
    const before = w.ctx.repos.games.findById(5).registered_count;
    games().withdraw(w.users.alice, 5); // Alice is WAITLISTED in game 5
    expect(w.ctx.repos.games.findById(5).registered_count).toBe(before);
    expect(w.ctx.repos.games.findById(5).waitlist_count).toBe(2);
  });

  test('cannot join a cancelled game', () => {
    expect(() => games().joinGame(w.users.bob, 13)).toThrow(expect.objectContaining({ code: 'GAME_NOT_JOINABLE' }));
  });

  test('cannot join a game that has started', () => {
    clock.set(fromLocal('2026-12-07', '20:30'));
    expect(() => games().joinGame(w.users.bob, 1)).toThrow(expect.objectContaining({ code: 'GAME_STARTED' }));
  });
});

describe('deadline job', () => {
  test('cancels an OPEN game that missed its minimum by the deadline and frees the slot', () => {
    clock.set(fromLocal('2026-12-07', '18:00')); // game 1 deadline, 4/6 players
    const out = games().runDeadlineCheck();
    expect(out.cancelled).toContain(1);
    expect(status(1)).toBe('CANCELLED');
    const slotId = w.ctx.repos.games.findById(1).slot_id;
    expect(w.ctx.repos.facilities.findSlot(slotId).active_game_id).toBeNull();
  });

  test('cancels a DRAFT game that was never published', () => {
    clock.set(fromLocal('2026-12-13', '14:00'));
    games().runDeadlineCheck();
    expect(status(15)).toBe('CANCELLED');
  });

  test('completes confirmed games after they end', () => {
    clock.set(fromLocal('2026-12-08', '22:01'));
    const out = games().runDeadlineCheck();
    expect(out.completed).toEqual(expect.arrayContaining([3, 5]));
  });

  test('is idempotent: a second run changes nothing', () => {
    clock.set(fromLocal('2026-12-09', '00:00'));
    games().runDeadlineCheck();
    expect(games().runDeadlineCheck()).toEqual({ confirmed: [], cancelled: [], completed: [] });
  });

  test('a deadline one minute before the start is honoured', () => {
    const slot = newSlot(w.ctx, '2026-12-14', '10:00', 2);
    const g = games().createGame(w.users.dan, { slot_id: slot.id, sport: 'volleyball', title: 'Edge Case', min_players: 4, max_players: 8, deadline_minutes_before: 1, publish: true });
    clock.set(fromLocal('2026-12-14', '09:58'));
    expect(games().runDeadlineCheck().cancelled).not.toContain(g.id);
    clock.set(fromLocal('2026-12-14', '09:59'));
    expect(games().runDeadlineCheck().cancelled).toContain(g.id);
  });
});

describe('schedule overlap rule', () => {
  test('blocks joining a game that overlaps one you are registered for', () => {
    expect(() => games().joinGame(w.users.alice, 4)).toThrow(expect.objectContaining({ code: 'SCHEDULE_OVERLAP', status: 409 }));
  });

  test('back-to-back games (one ends 20:00, next starts 20:00) are allowed', () => {
    const slot = newSlot(w.ctx, '2026-12-08', '20:00', 4);
    const g = games().createGame(w.users.dan, { slot_id: slot.id, sport: 'soccer', title: 'Back to back', min_players: 4, max_players: 10, publish: true });
    w.ctx.services.games.withdraw(w.users.alice, 5); // leave the 20:00 waitlist first
    expect(games().joinGame(w.users.alice, g.id).status).toBe('REGISTERED');
  });

  test('a waitlist spot also counts as a commitment', () => {
    const slot = newSlot(w.ctx, '2026-12-08', '21:00', 4);
    const g = games().createGame(w.users.dan, { slot_id: slot.id, sport: 'soccer', title: 'Late soccer', min_players: 4, max_players: 10, publish: true });
    expect(() => games().joinGame(w.users.alice, g.id)).toThrow(expect.objectContaining({ code: 'SCHEDULE_OVERLAP' }));
  });

  test('after withdrawing, the overlapping game can be joined', () => {
    games().withdraw(w.users.alice, 3);
    expect(games().joinGame(w.users.alice, 4).status).toBe('REGISTERED');
  });
});
