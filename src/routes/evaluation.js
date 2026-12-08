// GET /api/evaluation — feeds the in-app Evaluation page:
// saved agent-evaluation runs, the simulation, the test-suite summary,
// plus live latency measured from this server's own request log.
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { costUsd, costLabel } = require('../ai/pricing');

const RESULTS_DIR = path.join(__dirname, '..', '..', 'eval', 'results');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Turns Jest's --json output into a small summary for the page.
function summarizeJest(j) {
  if (!j) return null;
  return {
    run_at: new Date(j.startTime).toISOString(),
    total: j.numTotalTests, passed: j.numPassedTests, failed: j.numFailedTests,
    files: j.testResults.map((f) => ({
      file: path.basename(f.name),
      passed: f.assertionResults.filter((a) => a.status === 'passed').length,
      total: f.assertionResults.length,
      tests: f.assertionResults.map((a) => ({ name: [...a.ancestorTitles, a.title].join(' › '), status: a.status })),
    })),
  };
}

// Older result files have no cost (the model had no price yet) and no label.
// Fill both in from the token counts and the pricing table, so the page always says
// whether a cost is a paid-tier equivalent of a free-tier run.
function withCost(run) {
  const m = run.metrics;
  if (!m || run.provider === 'baseline') return run;
  const override = { in: config.ai.priceInPerMTok, out: config.ai.priceOutPerMTok };
  if (m.cost_per_100_requests_usd === null || m.cost_per_100_requests_usd === undefined) {
    const t = m.tokens_per_request;
    const c = t ? costUsd(run.model, t.input, t.output, override) : null;
    m.cost_per_100_requests_usd = c === null ? null : +(c * 100).toFixed(4);
  }
  if (m.cost_label === undefined) m.cost_label = costLabel(run.model, m.billing_tier || config.ai.billingTier, override);
  return run;
}

module.exports = ({ repos }) => {
  const r = express.Router();
  r.get('/evaluation', (_req, res) => {
    let files = [];
    try { files = fs.readdirSync(RESULTS_DIR); } catch { /* none yet */ }
    const agentRuns = files.filter((f) => /^agent-.*\.json$/.test(f))
      .map((f) => readJson(path.join(RESULTS_DIR, f)))
      .filter(Boolean)
      .map(({ cases, ...summary }) => withCost({ ...summary, examples: (cases || []).filter((c) => !c.success || c.hallucination).slice(0, 6) }))
      .sort((a, b) => (a.provider === 'baseline') - (b.provider === 'baseline') || String(a.model).localeCompare(String(b.model)));
    res.json({
      agent_runs: agentRuns,
      simulation: readJson(path.join(RESULTS_DIR, 'simulation.json')),
      tests: summarizeJest(readJson(path.join(RESULTS_DIR, 'jest.json'))),
      live: { latency: repos.logs.latencyByRoute().slice(0, 12), ai: repos.logs.aiSummary() },
    });
  });
  return r;
};
