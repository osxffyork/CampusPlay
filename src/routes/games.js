// /api/games, /api/me, /api/facilities, /api/slots — the core REST API.
const express = require('express');
const { validate, idParam } = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/auth');
const { SPORTS } = require('../services/games');
const { dayRange, localDate } = require('../lib/time');

const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const SKILL = { type: 'string', enum: ['all', 'beginner', 'intermediate', 'advanced'] };

const listQuery = {
  type: 'object',
  properties: {
    sport: { type: 'string', enum: SPORTS },
    date: DATE,
    time_of_day: { type: 'string', enum: ['morning', 'afternoon', 'evening'] },
    has_space: { type: 'boolean' },
    skill_level: SKILL,
    status: { type: 'string', enum: ['DRAFT', 'OPEN', 'CONFIRMED', 'CANCELLED', 'COMPLETED'] },
    include_past: { type: 'boolean', default: false },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
  },
};

const createBody = {
  type: 'object',
  properties: {
    slot_id: { type: 'integer', minimum: 1 },
    sport: { type: 'string', enum: SPORTS },
    title: { type: 'string', minLength: 3, maxLength: 80 },
    description: { type: 'string', maxLength: 500, default: '' },
    skill_level: { ...SKILL, default: 'all' },
    min_players: { type: 'integer', minimum: 2, maximum: 30 },
    max_players: { type: 'integer', minimum: 2, maximum: 30 },
    deadline_minutes_before: { type: 'integer', minimum: 0, maximum: 10080, default: 120 },
    publish: { type: 'boolean', default: true },
  },
  required: ['slot_id', 'sport', 'title', 'min_players', 'max_players'],
};

const cancelBody = { type: 'object', properties: { reason: { type: 'string', maxLength: 200 } } };

const slotsQuery = {
  type: 'object',
  properties: {
    date: DATE,
    days: { type: 'integer', minimum: 1, maximum: 28, default: 7 },
    facility_id: { type: 'integer', minimum: 1 },
    free: { type: 'boolean', default: true },
  },
};

module.exports = ({ services, repos, clock }) => {
  const r = express.Router();
  const g = services.games;

  r.get('/games', validate({ query: listQuery }), (req, res) => {
    const q = req.valid.query;
    const games = g.listGames({
      sport: q.sport, date: q.date, timeOfDay: q.time_of_day, hasSpace: q.has_space,
      skillLevel: q.skill_level, status: q.status, includeAll: q.include_past, limit: q.limit,
    });
    res.json({ count: games.length, games });
  });

  r.get('/games/:id', validate({ params: idParam }), (req, res) => {
    res.json({ game: g.getGame(req.valid.params.id, req.user) });
  });

  r.post('/games', requireRole('organizer', 'admin'), validate({ body: createBody }), (req, res) => {
    const game = g.createGame(req.user, req.body);
    res.status(201).location(`/api/games/${game.id}`).json({ game });
  });

  r.post('/games/:id/publish', requireAuth, validate({ params: idParam }), (req, res) => {
    res.json({ game: g.publishGame(req.user, req.valid.params.id) });
  });

  r.post('/games/:id/cancel', requireAuth, validate({ params: idParam, body: cancelBody }), (req, res) => {
    res.json({ game: g.cancelGame(req.user, req.valid.params.id, req.body.reason) });
  });

  r.post('/games/:id/join', requireAuth, validate({ params: idParam }), (req, res) => {
    const result = g.joinGame(req.user, req.valid.params.id);
    res.status(201).json(result);
  });

  r.post('/games/:id/withdraw', requireAuth, validate({ params: idParam }), (req, res) => {
    res.json(g.withdraw(req.user, req.valid.params.id));
  });

  r.get('/me/registrations', requireAuth, (req, res) => {
    const games = g.mySchedule(req.user);
    res.json({ count: games.length, games });
  });

  r.get('/facilities', (_req, res) => {
    res.json({ facilities: repos.facilities.list().map((f) => ({ ...f, sports: f.sports.split(',') })) });
  });

  r.get('/slots', requireRole('organizer', 'admin'), validate({ query: slotsQuery }), (req, res) => {
    const q = req.valid.query;
    const start = q.date ? dayRange(q.date)[0] : clock.now();
    const from = Math.max(start, clock.now());
    const to = (q.date ? dayRange(q.date)[0] : dayRange(localDate(clock.now()))[0]) + q.days * 86400000;
    const slots = repos.facilities.listSlots({ from, to, facilityId: q.facility_id, freeOnly: q.free });
    res.json({ count: slots.length, slots: slots.map((s) => ({ ...s, sports: s.sports.split(',') })) });
  });

  return r;
};
