// /api/admin — verify students, manage slots, run the deadline job on demand.
const express = require('express');
const { validate, idParam } = require('../middleware/validate');
const { requireRole } = require('../middleware/auth');

const usersQuery = {
  type: 'object',
  properties: {
    verified: { type: 'boolean' },
    q: { type: 'string', maxLength: 80 },
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
  },
};
const verifyBody = { type: 'object', properties: { verified: { type: 'boolean' } }, required: ['verified'] };
const slotsBody = {
  type: 'object',
  properties: {
    facility_id: { type: 'integer', minimum: 1 },
    date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
    times: { type: 'array', minItems: 1, maxItems: 12, uniqueItems: true, items: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' } },
    duration_minutes: { type: 'integer', minimum: 30, maximum: 240, default: 120 },
    weeks: { type: 'integer', minimum: 1, maximum: 12, default: 1 },
  },
  required: ['facility_id', 'date', 'times'],
};

module.exports = ({ services, repos }) => {
  const r = express.Router();
  r.use(requireRole('admin'));

  r.get('/users', validate({ query: usersQuery }), (req, res) => {
    res.json(repos.users.list(req.valid.query));
  });

  r.patch('/users/:id', validate({ params: idParam, body: verifyBody }), (req, res) => {
    res.json({ user: services.admin.setVerified(req.valid.params.id, req.body.verified) });
  });

  r.post('/slots', validate({ body: slotsBody }), (req, res) => {
    res.status(201).json(services.admin.createSlots(req.body));
  });

  r.post('/tick', (_req, res) => {
    res.json({ ran_at: new Date().toISOString(), ...services.games.runDeadlineCheck() });
  });

  r.get('/stats', (_req, res) => res.json(services.admin.stats()));

  return r;
};
