// GET /api/evaluation — feeds the in-app Evaluation page:
// saved agent-evaluation runs, the simulation, the test-suite summary,
// plus live latency measured from this server's own request log.
const fs = require('fs');
const path = require('path');
const express = require('express');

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

module.exports = ({ repos }) => {
  const r = express.Router();
  r.get('/evaluation', (_req, res) => {
    let files = [];
    try { files = fs.readdirSync(RESULTS_DIR); } catch { /* none yet */ }
    const agentRuns = files.filter((f) => /^agent-.*\.json$/.test(f))
      .map((f) => readJson(path.join(RESULTS_DIR, f)))
      .filter(Boolean)
      .map(({ cases, ...summary }) => ({ ...summary, examples: (cases || []).filter((c) => !c.success || c.hallucination).slice(0, 6) }))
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
