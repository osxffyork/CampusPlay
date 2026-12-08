// /api/assistant — the AI agent's HTTP face.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');

const chatBody = {
  type: 'object',
  properties: {
    message: { type: 'string', minLength: 1, maxLength: 500 },
    history: {
      type: 'array', maxItems: 10, default: [],
      items: {
        type: 'object',
        properties: { role: { type: 'string', enum: ['user', 'assistant'] }, content: { type: 'string', maxLength: 2000 } },
        required: ['role', 'content'],
      },
    },
  },
  required: ['message'],
};
const actionBody = { type: 'object', properties: { action_id: { type: 'string', format: 'uuid' } }, required: ['action_id'] };

module.exports = ({ agent, config }) => {
  const r = express.Router();
  // Per-user budget so one account cannot burn the API quota (Lecture 10 guardrails).
  const limiter = rateLimit({
    windowMs: 60_000, limit: config.env === 'test' ? 1000 : 15, standardHeaders: 'draft-7', legacyHeaders: false,
    keyGenerator: (req) => `user:${req.user.id}`,
    message: { error: { code: 'AI_RATE_LIMITED', message: 'You are sending messages too quickly. Wait a minute and try again.' } },
  });

  r.get('/info', (_req, res) => {
    res.json({
      provider: agent.provider.name,
      model: agent.provider.model,
      configured_provider: config.ai.provider,
      using_fallback: agent.provider.name === 'baseline' && config.ai.provider !== 'baseline',
      side_effects_enabled: config.ai.sideEffectsEnabled,
    });
  });

  r.post('/chat', requireAuth, limiter, validate({ body: chatBody }), async (req, res, next) => {
    try {
      res.json(await agent.run({ user: req.user, message: req.body.message, history: req.body.history }));
    } catch (e) { next(e); }
  });

  r.post('/confirm', requireAuth, validate({ body: actionBody }), (req, res) => {
    res.json(agent.confirm({ user: req.user, actionId: req.body.action_id }));
  });

  r.post('/cancel', requireAuth, validate({ body: actionBody }), (req, res) => {
    agent.cancel({ user: req.user, actionId: req.body.action_id });
    res.status(204).end();
  });

  return r;
};
