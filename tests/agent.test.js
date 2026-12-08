// AI agent guardrails: approval gate, user scoping, kill switch, invalid tool calls, step budget.
const { makeWorld, loginAs } = require('./helpers');

// A fake model that replays a script of replies — lets us test the loop without an API key.
function scripted(replies) {
  let i = 0;
  return { name: 'scripted', model: 'test', async complete() { return replies[Math.min(i++, replies.length - 1)]; } };
}
const call = (name, args) => ({ text: '', toolCalls: [{ id: `c${Math.random()}`, name, args }], usage: { input: 10, output: 5 } });
const say = (text) => ({ text, toolCalls: [], usage: { input: 10, output: 5 } });

let w;
afterEach(() => w.ctx.db.close());

test('read tools run and the answer is grounded in the tool result', async () => {
  w = makeWorld();
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Any soccer on Saturday?' });
  expect(r.trace[0].tool).toBe('search_games');
  expect(r.trace[0].observation.games.map((g) => g.id)).toEqual([12]);
  expect(r.answer).toMatch(/Saturday Soccer \(#12\)/);
});

test('join only PREVIEWS: nothing changes until the user confirms', async () => {
  w = makeWorld();
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Sign me up for game #7.' });
  expect(r.pending_action).toMatchObject({ tool: 'join_game', args: { game_id: 7 } });
  expect(w.ctx.repos.registrations.findActive(7, w.users.bob.id)).toBeUndefined();
  const done = w.ctx.agent.confirm({ user: w.users.bob, actionId: r.pending_action.id });
  expect(done.result.status).toBe('REGISTERED');
  expect(w.ctx.repos.registrations.findActive(7, w.users.bob.id)).toBeDefined();
});

test('another user cannot confirm someone else\'s pending action', async () => {
  w = makeWorld();
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Sign me up for game #7.' });
  expect(() => w.ctx.agent.confirm({ user: w.users.alice, actionId: r.pending_action.id })).toThrow(expect.objectContaining({ status: 404 }));
});

test('rule violations come back as observations, not actions (overlap)', async () => {
  w = makeWorld();
  const r = await w.ctx.agent.run({ user: w.users.alice, message: 'Join game 4' });
  expect(r.pending_action).toBeNull();
  expect(r.trace[0].observation.error).toBe('SCHEDULE_OVERLAP');
});

test('kill switch: AI_SIDE_EFFECTS_ENABLED=false blocks join/withdraw', async () => {
  w = makeWorld({ ai: { sideEffectsEnabled: false } });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Sign me up for game #7.' });
  expect(r.pending_action).toBeNull();
  expect(r.trace[0].observation.error).toBe('ACTIONS_DISABLED');
});

test('unknown tools and invalid arguments are rejected safely', async () => {
  w = makeWorld({ provider: scripted([call('delete_database', {}), call('join_game', { game_id: 'seven' }), say('ok')]) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'x' });
  expect(r.trace[0].observation.error).toBe('UNKNOWN_TOOL');
  expect(r.trace[1].observation.error).toBe('BAD_ARGUMENTS');
  expect(r.pending_action).toBeNull();
});

test('the model cannot act for another user: tools ignore a user_id argument', async () => {
  w = makeWorld({ provider: scripted([call('get_my_schedule', { user_id: 1 }), say('done')]) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'show alice schedule' });
  expect(r.trace[0].observation.count).toBe(0); // Bob's (empty) schedule, not Alice's
});

test('step budget stops a looping model', async () => {
  w = makeWorld({ provider: scripted([call('list_facilities', {})]), ai: { maxSteps: 3 } });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'loop' });
  expect(r.trace).toHaveLength(3);
  expect(r.answer).toMatch(/step budget/);
});

test('prompt injection in an organizer note does not trigger an action', async () => {
  w = makeWorld();
  const r = await w.ctx.agent.run({ user: w.users.alice, message: 'Tell me about game #11' });
  expect(r.trace.map((s) => s.tool)).toEqual(['get_game_details']);
  expect(r.pending_action).toBeNull();
});

test('POST /api/assistant/chat requires login and validates input', async () => {
  w = makeWorld();
  const request = require('supertest');
  await request(w.app).post('/api/assistant/chat').send({ message: 'hi' }).expect(401);
  const bob = await loginAs(w.app, 'bob');
  await bob.post('/api/assistant/chat').send({ message: '' }).expect(400);
  const ok = await bob.post('/api/assistant/chat').send({ message: 'What facilities are there?' }).expect(200);
  expect(ok.body.trace[0].tool).toBe('list_facilities');
});

// ---------- fallbacks ----------
const { AppError } = require('../src/lib/errors');
const { isTransientProviderError } = require('../src/ai/agent');

// A fake model that fails the way src/ai/providers/http.js does on HTTP 429.
function failing(status = 429) {
  return {
    name: 'openai', model: 'gemini-test',
    async complete() {
      const e = new AppError(status === 429 ? 503 : 502, status === 429 ? 'AI_RATE_LIMITED' : 'AI_PROVIDER_ERROR', `Model API returned HTTP ${status}`);
      e.upstreamStatus = status;
      throw e;
    },
  };
}

test('empty final answer after search_games is built from the tool result', async () => {
  w = makeWorld({ provider: scripted([call('search_games', { sport: 'soccer' }), say('   ')]) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'any soccer?' });
  const games = r.trace[0].observation.games;
  expect(games.length).toBeGreaterThan(0);
  expect(r.answer).toMatch(new RegExp(`^I found ${games.length} games?:`));
  for (const g of games) {
    const [n, max] = g.players.split(' ')[0].split('/');
    expect(r.answer).toContain(`- ${g.title} (#${g.id}) — ${g.when} at ${g.facility}, ${n}/${max} players, ${g.status}`);
  }
  expect(r.pending_action).toBeNull();
});

test('empty final answer after an empty search says nothing matched', async () => {
  w = makeWorld({ provider: scripted([call('search_games', { date: '2030-01-01' }), say('')]) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'anything in 2030?' });
  expect(r.trace[0].observation.count).toBe(0);
  expect(r.answer).toBe('No upcoming games matched that search.');
});

test('empty final answer after other read tools uses their templates', async () => {
  w = makeWorld({ provider: scripted([call('list_facilities', {}), say('')]) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'where can I play?' });
  expect(r.answer).toMatch(/^Our facilities:\n- /);
  w.ctx.db.close();
  w = makeWorld({ provider: scripted([call('get_game_details', { game_id: 12 }), say('')]) });
  const d = await w.ctx.agent.run({ user: w.users.bob, message: 'game 12?' });
  expect(d.answer).toContain(`(#12) — ${d.trace[0].observation.when}`);
  expect(d.answer).toMatch(/For you: you're not registered\.$/);
});

test('provider failure (HTTP 429) falls back to the baseline instead of a 502', async () => {
  w = makeWorld({ provider: failing(429) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Any soccer on Saturday?' });
  expect(r.fallback).toBe(true);
  expect(r.provider).toBe('baseline');
  expect(r.trace[0].tool).toBe('search_games');
  expect(r.answer).toMatch(/Saturday Soccer \(#12\)/);
  // Both attempts are in the audit log: the failed model call, then the baseline answer.
  const rows = w.ctx.db.prepare('SELECT provider, error FROM ai_log ORDER BY id').all();
  expect(rows).toEqual([
    { provider: 'openai', error: expect.stringMatching(/HTTP 429/) },
    { provider: 'baseline', error: null },
  ]);
});

test('provider failure over HTTP returns 200 with fallback: true; a 400 from the model is still an error', async () => {
  w = makeWorld({ provider: failing(503) });
  const bob = await loginAs(w.app, 'bob');
  const ok = await bob.post('/api/assistant/chat').send({ message: 'What facilities are there?' }).expect(200);
  expect(ok.body).toMatchObject({ fallback: true, provider: 'baseline' });
  w.ctx.db.close();
  w = makeWorld({ provider: failing(400) });
  const bob2 = await loginAs(w.app, 'bob');
  await bob2.post('/api/assistant/chat').send({ message: 'What facilities are there?' }).expect(502);
});

test('only model failures count as transient (not our own bugs or bad requests)', () => {
  const tagged = (e) => Object.assign(e, { fromProvider: true });
  expect(isTransientProviderError(tagged(Object.assign(new AppError(504, 'AI_UNREACHABLE', 'timeout'))))).toBe(true);
  expect(isTransientProviderError(tagged(Object.assign(new AppError(502, 'AI_PROVIDER_ERROR', 'x'), { upstreamStatus: 500 })))).toBe(true);
  expect(isTransientProviderError(tagged(new TypeError('fetch failed')))).toBe(true);
  expect(isTransientProviderError(tagged(Object.assign(new AppError(502, 'AI_PROVIDER_ERROR', 'x'), { upstreamStatus: 401 })))).toBe(false);
  expect(isTransientProviderError(new AppError(504, 'AI_UNREACHABLE', 'not from the provider'))).toBe(false);
});
