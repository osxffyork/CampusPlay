// Adapter for the Anthropic Claude Messages API (its own request/response shape).
const { postJson } = require('./http');

function toWire(messages) {
  const out = [];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      const content = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls || []) content.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args ?? {} });
      out.push({ role: 'assistant', content });
    } else if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const last = out[out.length - 1];
      // Consecutive tool results go into ONE user message.
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content[0]?.type === 'tool_result') last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    }
  }
  return out;
}

module.exports = function anthropicProvider({ apiKey, model, timeoutMs, temperature = 0, baseUrl = 'https://api.anthropic.com' }) {
  return {
    name: 'anthropic',
    model,
    async complete({ system, messages, tools }) {
      const body = {
        model,
        max_tokens: 1024,
        system,
        temperature,
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        messages: toWire(messages),
      };
      const data = await postJson(`${baseUrl.replace(/\/$/, '')}/v1/messages`, { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, body, { timeoutMs });
      const blocks = data.content || [];
      return {
        text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(),
        toolCalls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })),
        usage: { input: data.usage?.input_tokens || 0, output: data.usage?.output_tokens || 0 },
      };
    },
  };
};
