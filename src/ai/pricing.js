// List prices in USD per million tokens, used to report "cost per 100 requests".
// Checked December 2026 (Groq and Anthropic pricing pages). Prices change —
// override with AI_PRICE_IN_PER_MTOK / AI_PRICE_OUT_PER_MTOK if they differ.
// Note: on Groq's FREE tier the actual bill is $0; these are on-demand list prices.
const TABLE = [
  { match: 'gpt-oss-120b', in: 0.15, out: 0.60 },
  { match: 'gpt-oss-20b', in: 0.075, out: 0.30 },
  { match: 'llama-3.3-70b', in: 0.59, out: 0.79 },
  { match: 'llama-3.1-8b', in: 0.05, out: 0.08 },
  { match: 'qwen3-32b', in: 0.29, out: 0.59 },
  { match: 'claude-haiku-5-5', in: 0.10, out: 0.50 },
  { match: 'claude-sonnet-5-5', in: 2.0, out: 10.0 },
  { match: 'claude-opus-5-5', in: 4.0, out: 20.0 },
  { match: 'baseline', in: 0, out: 0 },
];

function priceFor(model, override = {}) {
  if (override.in !== undefined && override.in !== '' && override.out !== undefined && override.out !== '') {
    return { in: Number(override.in), out: Number(override.out), source: 'env override' };
  }
  const hit = TABLE.find((p) => String(model).toLowerCase().includes(p.match));
  return hit ? { in: hit.in, out: hit.out, source: 'pricing table' } : { in: null, out: null, source: 'unknown model — set AI_PRICE_*' };
}

function costUsd(model, inputTokens, outputTokens, override) {
  const p = priceFor(model, override);
  if (p.in === null) return null;
  return (inputTokens * p.in + outputTokens * p.out) / 1e6;
}

module.exports = { priceFor, costUsd, TABLE };
