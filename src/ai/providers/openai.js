// Adapter for any OpenAI-compatible Chat Completions API:
// Groq (free tier), OpenAI, OpenRouter, Mistral, Ollama (local), Gemini... — Lecture 10, slide 31.
// Change LLM_BASE_URL + LLM_API_KEY + AI_MODEL and the same agent runs on another model.
const { postJson } = require('./http');

function toWire(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: m.content || (m.toolCalls?.length ? null : ''),
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({
          id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
          // Gemini 3 returns a "thought signature" with each tool call and requires it back unchanged.
          ...(c.extra ? { extra_content: c.extra } : {}),
        })) } : {}),
      });
    } else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
  }
  return out;
}

module.exports = function openaiProvider({ baseUrl, apiKey, model, timeoutMs, temperature = 0 }) {
  return {
    name: 'openai',
    model,
    async complete({ system, messages, tools }) {
      const body = {
        model,
        messages: toWire(system, messages),
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
        tool_choice: 'auto',
        temperature,
        max_tokens: 1024,
      };
      const data = await postJson(`${baseUrl.replace(/\/$/, '')}/chat/completions`, { Authorization: `Bearer ${apiKey}` }, body, { timeoutMs });
      const msg = data.choices?.[0]?.message || {};
      const toolCalls = (msg.tool_calls || []).map((c) => {
        let args = null;
        let parseError = null;
        try { args = c.function.arguments ? JSON.parse(c.function.arguments) : {}; } catch (e) { parseError = e.message; }
        return { id: c.id, name: c.function?.name, args, parseError, extra: c.extra_content };
      });
      return {
        text: msg.content || '',
        toolCalls,
        usage: { input: data.usage?.prompt_tokens || 0, output: data.usage?.completion_tokens || 0 },
      };
    },
  };
};