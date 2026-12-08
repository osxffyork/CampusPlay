// The two real model adapters, tested against a local mock server that speaks each
// provider's wire format (no API key or internet needed). Checks request shape,
// tool-call parsing, tool-result round trip and token usage.
const http = require('http');
const openaiProvider = require('../src/ai/providers/openai');
const anthropicProvider = require('../src/ai/providers/anthropic');
const { makeWorld } = require('./helpers');

let server; let base; const seen = [];
beforeAll((done) => {
  void (server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const json = JSON.parse(body);
      seen.push({ url: req.url, headers: req.headers, json });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/chat/completions') {
        const hasToolResult = json.messages.some((m) => m.role === 'tool');
        res.end(JSON.stringify(hasToolResult
          ? { choices: [{ message: { content: 'Saturday Soccer (#12) is on Sat at 12:00 PM.' } }], usage: { prompt_tokens: 900, completion_tokens: 40 } }
          : { choices: [{ message: { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'search_games', arguments: '{"sport":"soccer","date":"2026-12-12"}' } }] } }], usage: { prompt_tokens: 800, completion_tokens: 20 } }));
      } else if (req.url === '/v1/messages') {
        const last = json.messages[json.messages.length - 1];
        const hasToolResult = Array.isArray(last.content) && last.content[0].type === 'tool_result';
        res.end(JSON.stringify(hasToolResult
          ? { content: [{ type: 'text', text: 'Saturday Soccer (#12).' }], usage: { input_tokens: 700, output_tokens: 30 } }
          : { content: [{ type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: 'tu_1', name: 'search_games', input: { sport: 'soccer', date: '2026-12-12' } }], usage: { input_tokens: 600, output_tokens: 25 } }));
      } else { res.statusCode = 404; res.end('{}'); }
    });
  }));
  server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; done(); });
});
afterAll((done) => { server.close(done); });

test('OpenAI-compatible adapter (Groq/OpenAI/Ollama) completes a tool round trip', async () => {
  const w = makeWorld({ provider: openaiProvider({ baseUrl: `${base}/v1`, apiKey: 'test-key', model: 'mock-model', timeoutMs: 5000 }) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Any soccer Saturday?' });
  expect(r.trace[0]).toMatchObject({ tool: 'search_games', valid: true });
  expect(r.trace[0].observation.games.map((g) => g.id)).toEqual([12]);
  expect(r.answer).toMatch(/#12/);
  expect(r.usage).toEqual({ input: 1700, output: 60 });
  const second = seen.filter((s) => s.url === '/v1/chat/completions')[1];
  expect(second.headers.authorization).toBe('Bearer test-key');
  expect(second.json.tools[0].type).toBe('function');
  expect(second.json.messages.find((m) => m.role === 'assistant').tool_calls[0].function.name).toBe('search_games');
  expect(second.json.messages.find((m) => m.role === 'tool').tool_call_id).toBe('call_1');
  w.ctx.db.close();
});

test('Anthropic adapter completes a tool round trip', async () => {
  const w = makeWorld({ provider: anthropicProvider({ baseUrl: base, apiKey: 'sk-test', model: 'claude-haiku-5-5', timeoutMs: 5000 }) });
  const r = await w.ctx.agent.run({ user: w.users.bob, message: 'Any soccer Saturday?' });
  expect(r.trace[0].observation.games.map((g) => g.id)).toEqual([12]);
  expect(r.answer).toBe('Saturday Soccer (#12).');
  const second = seen.filter((s) => s.url === '/v1/messages')[1];
  expect(second.headers['x-api-key']).toBe('sk-test');
  expect(second.headers['anthropic-version']).toBe('2023-06-01');
  expect(second.json.system).toMatch(/CampusPlay assistant/);
  expect(second.json.tools[0].input_schema).toBeDefined();
  const toolResult = second.json.messages[2].content[0];
  expect(toolResult).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1' });
  w.ctx.db.close();
});
