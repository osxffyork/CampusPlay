// Central configuration. Every secret comes from environment variables (.env locally,
// /etc/campusplay.env on EC2). Nothing secret is ever hard-coded or committed.
require('dotenv').config({ quiet: true });

const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));
const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

const config = {
  env: process.env.NODE_ENV || 'development',
  port: num(process.env.PORT, 3000),
  dbFile: process.env.DB_FILE || './data/campusplay.db',
  timezone: process.env.APP_TZ || 'America/Toronto',

  // Sessions / cookies
  sessionDays: num(process.env.SESSION_DAYS, 7),
  // Set COOKIE_SECURE=true only when the site is served over HTTPS.
  cookieSecure: bool(process.env.COOKIE_SECURE, false),
  trustProxy: bool(process.env.TRUST_PROXY, false),

  // Background deadline job (node-cron). Disabled automatically in tests.
  schedulerEnabled: bool(process.env.SCHEDULER_ENABLED, true),
  logRequests: bool(process.env.LOG_REQUESTS, true),

  // AI assistant
  ai: {
    // 'openai'   = any OpenAI-compatible API (Groq, OpenAI, OpenRouter, Ollama, Mistral...)
    // 'anthropic'= Claude API
    // 'baseline' = rule-based stand-in, no API key needed
    provider: (process.env.AI_PROVIDER || 'baseline').toLowerCase(),
    model: process.env.AI_MODEL || '',
    baseUrl: process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com',
    apiKey: process.env.LLM_API_KEY || process.env.ANTHROPIC_API_KEY || '',
    maxSteps: num(process.env.AI_MAX_STEPS, 6),
    timeoutMs: num(process.env.AI_TIMEOUT_MS, 30000),
    // Kill switch (Lecture 10 guardrails): false disables every tool with side effects.
    sideEffectsEnabled: bool(process.env.AI_SIDE_EFFECTS_ENABLED, true),
    // Optional price override in USD per million tokens (otherwise src/ai/pricing.js).
    priceInPerMTok: process.env.AI_PRICE_IN_PER_MTOK,
    priceOutPerMTok: process.env.AI_PRICE_OUT_PER_MTOK,
    // 'free' = the API key is on a free tier, so the reported cost is a paid-tier equivalent.
    billingTier: (process.env.AI_BILLING_TIER || 'free').toLowerCase(),
  },
};

module.exports = config;
