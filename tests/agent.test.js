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
