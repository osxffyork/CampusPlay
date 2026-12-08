// Shared HTTP helper for model APIs: timeout, one retry on rate limits / 5xx,
// and an automatic retry without `temperature` for models that reject it.
const { AppError } = require('../../lib/errors');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postJson(url, headers, body, { timeoutMs = 30000, retries = 2 } = {}) {
  let attempt = 0;
  let payload = body;
  for (;;) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if (attempt < retries) { attempt += 1; await sleep(1000 * attempt); continue; }
      throw new AppError(504, 'AI_UNREACHABLE', `Could not reach the model API (${e.name === 'TimeoutError' ? 'timeout' : e.message}).`);
    }
    if (res.ok) return res.json();
    const text = await res.text().catch(() => '');
    if (res.status === 400 && 'temperature' in payload && /temperature/i.test(text)) {
      payload = { ...payload };
      delete payload.temperature;
      continue;
    }
    if ((res.status === 429 || res.status >= 500 || /tool_use_failed/.test(text)) && attempt < retries) {
      attempt += 1;
      const wait = Number(res.headers.get('retry-after')) * 1000 || 2000 * attempt;
      await sleep(Math.min(wait, 20000));
      continue;
    }
    const status = res.status === 401 || res.status === 403 ? 502 : res.status === 429 ? 503 : 502;
    const err = new AppError(status, res.status === 429 ? 'AI_RATE_LIMITED' : 'AI_PROVIDER_ERROR', `Model API returned HTTP ${res.status}: ${text.slice(0, 300)}`);
    err.upstreamStatus = res.status; // lets the agent tell 429/5xx (retry with the baseline) from 400/401 (a real error)
    throw err;
  }
}

module.exports = { postJson, sleep };
