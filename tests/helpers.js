// Test helpers: every test file gets a fresh in-memory database filled with the
// same fixed world the AI evaluation uses, and a frozen clock.
const request = require('supertest');
const { createContext } = require('../src/context');
const { createApp } = require('../src/app');
const { clock, fromLocal } = require('../src/lib/time');
const { hashPassword } = require('../src/services/auth');
const { buildEvalFixture, EVAL_NOW, PASSWORD } = require('../scripts/fixtures/eval-fixture');

function makeWorld({ provider, ai } = {}) {
  clock.set(EVAL_NOW);
  const ctx = createContext({ dbFile: ':memory:', provider, ai: { ...require('../src/config').ai, provider: 'baseline', ...(ai || {}) } });
  const fixture = buildEvalFixture(ctx);
  const app = createApp(ctx);
  return { ctx, app, ...fixture };
}

async function loginAs(app, who) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: `${who}@campusplay.test`, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${who}: ${res.status}`);
  return agent;
}

// Creates n extra verified students (for concurrency tests).
function makeStudents(ctx, n, prefix = 'extra') {
  const hash = hashPassword('x', 4);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(ctx.repos.users.create({ studentId: `${prefix}${i}`, name: `Extra Student${i}`, email: `${prefix}${i}@campusplay.test`, passwordHash: hash, role: 'student', verified: 1, now: EVAL_NOW }));
  }
  return out;
}

function newSlot(ctx, day, time, facilityId = 1) {
  const startsAt = fromLocal(day, time);
  return ctx.repos.facilities.createSlot({ facilityId, startsAt, endsAt: startsAt + 2 * 3600000 });
}

module.exports = { makeWorld, loginAs, makeStudents, newSlot, clock, fromLocal, EVAL_NOW, request };
