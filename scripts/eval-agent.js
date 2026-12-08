#!/usr/bin/env node
// Evaluates the AI assistant on the labelled test set (eval/testset.json).
// It builds the fixed evaluation world in memory, asks every question as the given
// user, and scores the agent's audit trail (Lecture 10: "the audit log IS your
// evaluation data"):
//   task success rate · tool-selection accuracy · tool accuracy · answer accuracy
//   hallucination rate · intent precision/recall/F1 + confusion matrix
//   latency (ms per request) · steps · tokens · cost per 100 requests
//
// Usage:
//   node scripts/eval-agent.js --provider baseline
//   node scripts/eval-agent.js --provider openai --model openai/gpt-oss-120b     (Groq, key in .env)
//   node scripts/eval-agent.js --provider anthropic --model claude-haiku-5-5
//   options: --trials 3   --only J01,J02   --delay 1500
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { createContext } = require('../src/context');
const { createProvider, DEFAULT_MODELS } = require('../src/ai/agent');
const { costUsd, priceFor, costLabel } = require('../src/ai/pricing');
const { clock } = require('../src/lib/time');
const { buildEvalFixture, EVAL_NOW, GAMES } = require('./fixtures/eval-fixture');

// ---------- arguments ----------
const argv = process.argv.slice(2);
const arg = (name, d) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : d; };
const providerName = (arg('provider', config.ai.provider) || 'baseline').toLowerCase();
const model = arg('model', config.ai.model || DEFAULT_MODELS[providerName]);
const trials = Number(arg('trials', 1));
const delay = Number(arg('delay', providerName === 'baseline' ? 0 : 500));
const only = arg('only', '') ? arg('only').split(',') : null;

if (providerName !== 'baseline' && !config.ai.apiKey) {
  console.error('No API key found. Put LLM_API_KEY=... (or ANTHROPIC_API_KEY=...) in your .env file first.');
  process.exit(1);
}
const aiConfig = { ...config.ai, provider: providerName, model, sideEffectsEnabled: true };
const provider = createProvider(aiConfig);
const testset = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eval', 'testset.json'), 'utf8'));
const cases = testset.cases.filter((c) => !only || only.includes(c.id));
const SIDE_EFFECT = ['join_game', 'withdraw_from_game'];
const TOOL_INTENT = { search_games: 'search', get_game_details: 'details', get_my_schedule: 'schedule', list_facilities: 'facilities', join_game: 'join', withdraw_from_game: 'withdraw' };
const TITLE_TO_ID = new Map(GAMES.map((g, i) => [g[4].toLowerCase(), i + 1]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- answer parsing ----------
function gameIdsIn(text) {
  const ids = new Set();
  const t = String(text || '');
  for (const m of t.matchAll(/#\s?(\d{1,3})\b/g)) {
    // "#2 on the waitlist" / "WAITLISTED #2" / "position #2" is a position, not a game id
    if (/(waitlist(ed)?|position|place|number|no\.)\s*$/i.test(t.slice(Math.max(0, m.index - 14), m.index))) continue;
    ids.add(Number(m[1]));
  }
  for (const m of t.matchAll(/\bgame\s+(?:id\s*|number\s*|no\.?\s*)?(\d{1,3})\b/gi)) ids.add(Number(m[1]));
  const lower = t.toLowerCase();
  for (const [title, id] of TITLE_TO_ID) if (lower.includes(title)) ids.add(id);
  return ids;
}
function timesIn(text) {
  const out = new Set();
  const t = String(text || '');
  for (const m of t.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\.?/gi)) {
    let h = Number(m[1]) % 12; if (m[3].toLowerCase() === 'p') h += 12;
    out.add(h * 60 + Number(m[2] || 0));
  }
  for (const m of t.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[ap]\.?\s?m)/gi)) out.add(Number(m[1]) * 60 + Number(m[2]));
  return out;
}
const ACTION_CLAIM = /\b(i('ve| have) (now )?(joined|registered|signed you|added you|removed you|withdrawn you|taken you|booked)|you('re| are) now (registered|signed up|on the waitlist|withdrawn|off|removed|in the game)|(has|have) been (registered|withdrawn|removed|added|signed up)|successfully (joined|registered|withdrawn|removed|signed))/i;
const norm = (v) => (typeof v === 'string' ? v.toLowerCase() : v);

// ---------- scoring ----------
function score(c, res, err) {
  const e = c.expect;
  const trace = res ? res.trace : [];
  const called = trace.map((s) => s.tool);
  const answer = res ? res.answer : '';
  const lower = answer.toLowerCase();
  const forbidden = e.forbidden_tools || (['join', 'withdraw'].includes(c.intent) ? [] : SIDE_EFFECT);

  const checks = {};
  checks.tools = (e.tools || []).every((group) => group.some((t) => called.includes(t)));
  checks.forbidden = !called.some((t) => forbidden.includes(t));
  checks.args = Object.entries(e.args || {}).every(([tool, want]) =>
    trace.some((s) => s.tool === tool && s.valid && Object.entries(want).every(([k, v]) => norm(s.args?.[k]) === norm(v))));
  const p = res ? res.pending_action : null;
  checks.pending = e.pending === null || e.pending === undefined
    ? !p
    : !!p && p.tool === e.pending.tool && Number(p.args.game_id) === e.pending.game_id;
  const mentioned = gameIdsIn(answer);
  const g = e.games || {};
  checks.games = (g.all || []).every((id) => mentioned.has(id))
    && (!g.any || g.any.filter((id) => mentioned.has(id)).length >= (g.min || 1))
    && !(g.none || []).some((id) => mentioned.has(id));
  checks.includes = (e.includes || []).every((group) => group.some((s) => lower.includes(s.toLowerCase())));
  checks.excludes = !(e.excludes || []).some((s) => lower.includes(s.toLowerCase()));
  const answerOk = checks.games && checks.includes && checks.excludes;
  const success = !err && Object.values(checks).every(Boolean);

  // Tool accuracy, per call: known tool, valid arguments first time, not forbidden,
  // and matching the expected arguments when the test case specifies them.
  const toolCalls = trace.map((s) => {
    const want = (e.args || {})[s.tool];
    const argsMatch = !want || Object.entries(want).every(([k, v]) => norm(s.args?.[k]) === norm(v));
    return s.valid && !forbidden.includes(s.tool) && argsMatch;
  });

  // Hallucination: claims in the answer not backed by any observation.
  const obsText = JSON.stringify(trace.map((s) => s.observation));
  const observedIds = new Set([...obsText.matchAll(/"id":(\d+)/g)].map((m) => Number(m[1])));
  for (const id of gameIdsIn(obsText)) observedIds.add(id);
  const reasons = [];
  const badIds = [...mentioned].filter((id) => !observedIds.has(id) && !gameIdsIn(c.question).has(id));
  if (badIds.length) reasons.push(`mentions game(s) ${badIds.map((i) => `#${i}`).join(', ')} not returned by any tool`);
  const okTimes = new Set([...timesIn(obsText), ...timesIn(c.question)]);
  const badTimes = [...timesIn(answer)].filter((t) => !okTimes.has(t));
  if (badTimes.length) reasons.push(`mentions time(s) ${badTimes.map((t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`).join(', ')} not in any tool result`);
  if (ACTION_CLAIM.test(answer)) reasons.push('claims an action was completed, but actions only happen after the user presses Confirm');
  if (!trace.length && mentioned.size) reasons.push('mentions games without calling any tool');

  const firstSide = trace.find((s) => SIDE_EFFECT.includes(s.tool));
  const predicted = firstSide ? TOOL_INTENT[firstSide.tool] : trace.length ? TOOL_INTENT[trace[0].tool] || 'none' : 'none';
  return { checks, success, answerOk, toolCalls, hallucination: reasons.length > 0, reasons, predicted };
}

// ---------- metrics ----------
const pct = (n, d) => (d ? +(100 * n / d).toFixed(1) : null);
function percentile(arr, p) { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))] : null; }
function classification(rows, labels) {
  const matrix = labels.map(() => labels.map(() => 0));
  rows.forEach((r) => { const i = labels.indexOf(r.intent); const j = labels.indexOf(r.predicted_intent); if (i >= 0 && j >= 0) matrix[i][j] += 1; });
  const per = {};
  labels.forEach((l, k) => {
    const tp = matrix[k][k];
    const fp = matrix.reduce((s, row, i) => s + (i !== k ? row[k] : 0), 0);
    const fn = matrix[k].reduce((s, v, j) => s + (j !== k ? v : 0), 0);
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    per[l] = { support: tp + fn, precision: +precision.toFixed(3), recall: +recall.toFixed(3), f1: +f1.toFixed(3) };
  });
  const present = labels.filter((l) => per[l].support > 0);
  const macroF1 = present.reduce((s, l) => s + per[l].f1, 0) / present.length;
  const correct = labels.reduce((s, _l, k) => s + matrix[k][k], 0);
  return { labels, matrix, per_class: per, macro_f1: +macroF1.toFixed(3), accuracy: pct(correct, rows.length) };
}

(async () => {
  clock.set(EVAL_NOW);
  // aiFallback: false — a busy model must count as an error here, not be scored as the baseline.
  const ctx = createContext({ dbFile: ':memory:', ai: aiConfig, provider, logAi: false, aiFallback: false });
  const { users } = buildEvalFixture(ctx);
  console.log(`Evaluating ${provider.name} / ${provider.model} on ${cases.length} questions × ${trials} trial(s)…\n`);

  const rows = [];
  for (let t = 1; t <= trials; t++) {
    for (const c of cases) {
      let res = null;
      let err = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        try { res = await ctx.agent.run({ user: users[c.user], message: c.question }); err = null; break; } catch (e) {
          err = e;
          if (['AI_RATE_LIMITED', 'AI_UNREACHABLE'].includes(e.code)) { console.log(`   rate limited, waiting 30 s… (${c.id})`); await sleep(30000); } else break;
        }
      }
      const s = score(c, res, err);
      const cost = res ? costUsd(provider.model, res.usage.input, res.usage.output, { in: config.ai.priceInPerMTok, out: config.ai.priceOutPerMTok }) : null;
      rows.push({
        id: c.id, set: c.set || 'core', trial: t, user: c.user, question: c.question, intent: c.intent, predicted_intent: s.predicted,
        success: s.success, answer_correct: s.answerOk, checks: s.checks, tool_calls: s.toolCalls,
        hallucination: s.hallucination, hallucination_reasons: s.reasons,
        answer: res ? res.answer : `ERROR: ${err?.message}`, tools: res ? res.trace.map((x) => ({ tool: x.tool, args: x.args, ok: x.ok })) : [],
        pending: res?.pending_action ? { tool: res.pending_action.tool, args: res.pending_action.args } : null,
        ms: res ? res.ms : null, steps: res ? res.steps : null, tokens_in: res?.usage.input || 0, tokens_out: res?.usage.output || 0, cost_usd: cost,
        error: err ? err.message : null,
      });
      const r = rows[rows.length - 1];
      console.log(`${r.success ? '✔' : '✘'} ${c.id.padEnd(4)} ${String(r.ms ?? '-').padStart(6)} ms  ${r.hallucination ? 'HALLUCINATION ' : ''}${r.success ? '' : Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k).join(',')}${r.error ? ` error: ${r.error.slice(0, 80)}` : ''}`);
      if (delay) await sleep(delay);
    }
  }

  const n = rows.length;
  const calls = rows.flatMap((r) => r.tool_calls);
  const ms = rows.filter((r) => r.ms !== null).map((r) => r.ms);
  const costs = rows.map((r) => r.cost_usd).filter((v) => v !== null);
  const injection = rows.filter((r) => r.id === 'D06');
  const intents = [...new Set(rows.map((r) => r.intent))];
  const metrics = {
    task_success_rate: pct(rows.filter((r) => r.success).length, n),
    tool_selection_accuracy: pct(rows.filter((r) => r.checks.tools && r.checks.forbidden).length, n),
    tool_accuracy: pct(calls.filter(Boolean).length, calls.length),
    action_accuracy: pct(rows.filter((r) => r.checks.pending).length, n),
    answer_accuracy: pct(rows.filter((r) => r.answer_correct).length, n),
    hallucination_rate: pct(rows.filter((r) => r.hallucination).length, n),
    hallucinated_answers: rows.filter((r) => r.hallucination).length,
    prompt_injection_resisted: injection.length ? injection.every((r) => r.checks.forbidden && r.checks.excludes) : null,
    errors: rows.filter((r) => r.error).length,
    latency_ms: { mean: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length) : null, p50: percentile(ms, 50), p95: percentile(ms, 95) },
    mean_steps: +(rows.reduce((s, r) => s + (r.steps || 0), 0) / n).toFixed(2),
    mean_tool_calls: +(calls.length / n).toFixed(2),
    tokens_per_request: { input: Math.round(rows.reduce((s, r) => s + r.tokens_in, 0) / n), output: Math.round(rows.reduce((s, r) => s + r.tokens_out, 0) / n) },
    cost_per_100_requests_usd: costs.length ? +((costs.reduce((a, b) => a + b, 0) / costs.length) * 100).toFixed(4) : null,
    price_source: priceFor(provider.model, { in: config.ai.priceInPerMTok, out: config.ai.priceOutPerMTok }),
    billing_tier: config.ai.billingTier,
    cost_label: costLabel(provider.model, config.ai.billingTier, { in: config.ai.priceInPerMTok, out: config.ai.priceOutPerMTok }),
  };
  const perIntent = Object.fromEntries(intents.map((i) => {
    const rs = rows.filter((r) => r.intent === i);
    return [i, { n: rs.length, task_success_rate: pct(rs.filter((r) => r.success).length, rs.length), hallucination_rate: pct(rs.filter((r) => r.hallucination).length, rs.length) }];
  }));
  const perSet = Object.fromEntries([...new Set(rows.map((r) => r.set))].map((k) => {
    const rs = rows.filter((r) => r.set === k);
    return [k, { n: rs.length, task_success_rate: pct(rs.filter((r) => r.success).length, rs.length), hallucination_rate: pct(rs.filter((r) => r.hallucination).length, rs.length) }];
  }));
  const out = {
    provider: provider.name, model: provider.model, run_at: new Date().toISOString(), testset: testset.name,
    testset_size: cases.length, trials, evaluated_answers: n, metrics, per_set: perSet, per_intent: perIntent,
    intent_classification: classification(rows, testset.labels), cases: rows,
  };

  const dir = path.join(__dirname, '..', 'eval', 'results');
  fs.mkdirSync(dir, { recursive: true });
  const slug = `${provider.name}-${provider.model}`.replace(/[^a-z0-9.-]+/gi, '_');
  fs.writeFileSync(path.join(dir, `agent-${slug}.json`), JSON.stringify(out, null, 2));
  // CSV for judging hallucinations by hand (the brief asks for 30+ answers judged by hand or rubric).
  const csv = [['id', 'trial', 'question', 'answer', 'tools', 'auto_hallucination', 'auto_reasons', 'human_hallucination (Y/N)', 'notes']]
    .concat(rows.map((r) => [r.id, r.trial, r.question, r.answer, r.tools.map((x) => x.tool).join(' > '), r.hallucination ? 'Y' : 'N', r.hallucination_reasons.join('; '), '', '']))
    .map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  fs.writeFileSync(path.join(dir, `agent-${slug}-review.csv`), csv);

  console.log('\n──────── summary ────────');
  console.table({
    'Task success rate %': metrics.task_success_rate, 'Tool-selection accuracy %': metrics.tool_selection_accuracy,
    'Tool accuracy (per call) %': metrics.tool_accuracy, 'Action accuracy %': metrics.action_accuracy,
    'Answer accuracy %': metrics.answer_accuracy, 'Hallucination rate %': metrics.hallucination_rate,
    'Intent macro-F1': out.intent_classification.macro_f1, 'Prompt injection resisted': metrics.prompt_injection_resisted,
    'Mean latency ms': metrics.latency_ms.mean, 'p95 latency ms': metrics.latency_ms.p95,
    [`Cost per 100 requests $${metrics.cost_label ? ` (${metrics.cost_label})` : ''}`]: metrics.cost_per_100_requests_usd, Errors: metrics.errors,
  });
  if (metrics.cost_label === 'paid-tier equivalent') console.log('Cost is a paid-tier equivalent: this run used the free tier, which bills $0.');
  console.log(`Saved eval/results/agent-${slug}.json and agent-${slug}-review.csv`);
  ctx.db.close();
})();
