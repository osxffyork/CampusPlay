// REST API: validation, status codes, authentication, roles and security headers.
const { makeWorld, loginAs, newSlot, request, clock, fromLocal } = require('./helpers');

let w;
beforeEach(() => { w = makeWorld(); });
afterEach(() => w.ctx.db.close());

describe('authentication', () => {
  test('wrong password -> 401', async () => {
    const res = await request(w.app).post('/api/auth/login').send({ email: 'bob@campusplay.test', password: 'nope' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('BAD_CREDENTIALS');
  });

  test('login sets an HttpOnly, SameSite session cookie', async () => {
    const res = await request(w.app).post('/api/auth/login').send({ email: 'bob@campusplay.test', password: 'eval-password' });
    expect(res.status).toBe(200);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/cp_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(res.body.user.password_hash).toBeUndefined();
  });

  test('logged-out users cannot join (401)', async () => {
    const res = await request(w.app).post('/api/games/6/join').send({});
    expect(res.status).toBe(401);
  });

  test('logout ends the session', async () => {
    const bob = await loginAs(w.app, 'bob');
    await bob.post('/api/auth/logout').send({}).expect(204);
    await bob.get('/api/auth/me').expect(401);
  });
});

describe('roles and verification', () => {
  test('unverified students cannot register (403)', async () => {
    const carol = await loginAs(w.app, 'carol');
    const res = await carol.post('/api/games/6/join').send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_VERIFIED');
  });

  test('students cannot create games (403)', async () => {
    const bob = await loginAs(w.app, 'bob');
    const res = await bob.post('/api/games').send({ slot_id: 17, sport: 'soccer', title: 'Mine', min_players: 4, max_players: 8 });
    expect(res.status).toBe(403);
  });

  test('an organizer cannot cancel another organizer\'s game (403)', async () => {
    const dan = await loginAs(w.app, 'dan');
    const res = await dan.post('/api/games/4/cancel').send({}); // Priya's game
    expect(res.status).toBe(403);
  });

  test('an admin can cancel any game', async () => {
    const admin = await loginAs(w.app, 'admin');
    const res = await admin.post('/api/games/4/cancel').send({ reason: 'Facility maintenance' });
    expect(res.status).toBe(200);
    expect(res.body.game.status).toBe('CANCELLED');
  });

  test('admin routes reject non-admins (403)', async () => {
    const dan = await loginAs(w.app, 'dan');
    await dan.get('/api/admin/users').expect(403);
  });

  test('an admin can verify a student, who can then join', async () => {
    const admin = await loginAs(w.app, 'admin');
    await admin.patch(`/api/admin/users/${w.users.carol.id}`).send({ verified: true }).expect(200);
    const carol = await loginAs(w.app, 'carol');
    await carol.post('/api/games/6/join').send({}).expect(201);
  });

  test('draft games are hidden from students but visible to their organizer', async () => {
    const bob = await loginAs(w.app, 'bob');
    await bob.get('/api/games/15').expect(404);
    const dan = await loginAs(w.app, 'dan');
    await dan.get('/api/games/15').expect(200);
  });
});

describe('games API', () => {
  test('GET /api/games filters by sport and date', async () => {
    const res = await request(w.app).get('/api/games?sport=volleyball&date=2026-12-08').expect(200);
    expect(res.body.games.map((g) => g.id)).toEqual([4]);
  });

  test('cancelled and draft games are not listed', async () => {
    const res = await request(w.app).get('/api/games').expect(200);
    const ids = res.body.games.map((g) => g.id);
    expect(ids).not.toContain(13);
    expect(ids).not.toContain(15);
  });

  test('invalid query values -> 400 with details', async () => {
    const res = await request(w.app).get('/api/games?sport=chess').expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details[0].field).toBe('sport');
  });

  test('unknown game -> 404, non-numeric id -> 400', async () => {
    await request(w.app).get('/api/games/999').expect(404);
    await request(w.app).get('/api/games/abc').expect(400);
  });

  test('joining returns 201; joining twice returns 409', async () => {
    const bob = await loginAs(w.app, 'bob');
    await bob.post('/api/games/6/join').send({}).expect(201);
    const res = await bob.post('/api/games/6/join').send({}).expect(409);
    expect(res.body.error.code).toBe('ALREADY_REGISTERED');
  });

  test('withdrawing when not registered -> 409', async () => {
    const bob = await loginAs(w.app, 'bob');
    const res = await bob.post('/api/games/7/withdraw').send({}).expect(409);
    expect(res.body.error.code).toBe('NOT_REGISTERED');
  });

  test('state-changing requests must be JSON (415)', async () => {
    const bob = await loginAs(w.app, 'bob');
    await bob.post('/api/games/6/join').type('form').send('x=1').expect(415);
  });

  test('malformed JSON -> 400', async () => {
    const res = await request(w.app).post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_JSON');
  });

  test('an organizer creates a game: 201 + Location header', async () => {
    const dan = await loginAs(w.app, 'dan');
    const slot = newSlot(w.ctx, '2026-12-14', '12:00', 4);
    const res = await dan.post('/api/games').send({ slot_id: slot.id, sport: 'volleyball', title: 'Monday Lunch Volleyball', min_players: 6, max_players: 12 });
    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/games/${res.body.game.id}`);
    expect(res.body.game.status).toBe('OPEN');
  });

  test('a slot that already has a game -> 409 SLOT_TAKEN', async () => {
    const dan = await loginAs(w.app, 'dan');
    const slotId = w.ctx.repos.games.findById(1).slot_id;
    const res = await dan.post('/api/games').send({ slot_id: slotId, sport: 'basketball', title: 'Double booking', min_players: 4, max_players: 8 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SLOT_TAKEN');
  });

  test('min players above max -> 400; sport the facility does not host -> 400', async () => {
    const dan = await loginAs(w.app, 'dan');
    const slot = newSlot(w.ctx, '2026-12-14', '16:00', 3);
    let res = await dan.post('/api/games').send({ slot_id: slot.id, sport: 'soccer', title: 'Bad numbers', min_players: 12, max_players: 8 });
    expect(res.body.error.code).toBe('MIN_OVER_MAX');
    res = await dan.post('/api/games').send({ slot_id: slot.id, sport: 'volleyball', title: 'Wrong sport', min_players: 4, max_players: 8 });
    expect(res.body.error.code).toBe('SPORT_NOT_SUPPORTED');
  });

  test('a deadline already in the past -> 400', async () => {
    const dan = await loginAs(w.app, 'dan');
    const slot = newSlot(w.ctx, '2026-12-08', '16:00', 3);
    clock.set(fromLocal('2026-12-08', '15:00')); // deadline would be 14:00
    const res = await dan.post('/api/games').send({ slot_id: slot.id, sport: 'soccer', title: 'Too late', min_players: 4, max_players: 8, deadline_minutes_before: 120 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('DEADLINE_IN_PAST');
  });
});

describe('security headers', () => {
  test('CSP, nosniff and no X-Powered-By', async () => {
    const res = await request(w.app).get('/api/health');
    expect(res.headers['content-security-policy']).toMatch(/script-src 'self'/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
