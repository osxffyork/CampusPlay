// Data layer for request latency logs and the AI audit log.
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

module.exports = (db) => ({
  logRequest({ method, route, status, ms, now }) {
    db.prepare('INSERT INTO request_log (method, route, status, ms, at) VALUES (?, ?, ?, ?, ?)').run(method, route, status, ms, now);
  },
  latencyByRoute({ since = 0 } = {}) {
    const rows = db.prepare('SELECT method, route, ms, status FROM request_log WHERE at >= ?').all(since);
    const groups = new Map();
    for (const r of rows) {
      const key = `${r.method} ${r.route}`;
      if (!groups.has(key)) groups.set(key, { route: key, ms: [], errors: 0 });
      const g = groups.get(key);
      g.ms.push(r.ms);
      if (r.status >= 500) g.errors += 1;
    }
    return [...groups.values()].map((g) => {
      const sorted = g.ms.sort((a, b) => a - b);
      const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
      return { route: g.route, requests: sorted.length, mean_ms: +mean.toFixed(2), p50_ms: +percentile(sorted, 50).toFixed(2), p95_ms: +percentile(sorted, 95).toFixed(2), server_errors: g.errors };
    }).sort((a, b) => b.requests - a.requests);
  },
  logAi(entry) {
    db.prepare(
      `INSERT INTO ai_log (user_id, provider, model, message, steps, trace, answer, pending, input_tokens, output_tokens, ms, error, at)
       VALUES (@userId, @provider, @model, @message, @steps, @trace, @answer, @pending, @inputTokens, @outputTokens, @ms, @error, @now)`
    ).run(entry);
  },
  aiSummary() {
    return db.prepare(
      `SELECT provider, model, COUNT(*) AS runs, AVG(ms) AS mean_ms, AVG(steps) AS mean_steps,
              AVG(input_tokens) AS mean_in, AVG(output_tokens) AS mean_out, SUM(error IS NOT NULL) AS errors
         FROM ai_log GROUP BY provider, model`
    ).all();
  },
  recentAi(limit = 20) {
    return db.prepare('SELECT id, user_id, provider, model, message, steps, answer, pending, ms, error, at FROM ai_log ORDER BY id DESC LIMIT ?').all(limit);
  },
});
