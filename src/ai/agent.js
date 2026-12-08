// The agent loop (Lecture 10): THINK (model) -> ACT (tool) -> OBSERVE, until the model
// answers without a tool call or the step budget runs out.
// Guardrails built in:
//   * arguments are schema-validated before any tool runs (never trust model output)
//   * unknown tools come back as an error observation
//   * side-effect tools (join/withdraw) only PREVIEW; a human must press Confirm
//   * maxSteps budget + audit log of every step
//   * kill switch: AI_SIDE_EFFECTS_ENABLED=false
const crypto = require('crypto');
const Ajv = require('ajv');
const { createTools } = require('./tools');
const { buildSystemPrompt, dateContext } = require('./prompt');
const { AppError } = require('../lib/errors');
const openaiProvider = require('./providers/openai');
const anthropicProvider = require('./providers/anthropic');
const baselineProvider = require('./providers/baseline');

const ajv = new Ajv({ allErrors: true, coerceTypes: true, removeAdditional: 'all' });
const validators = new Map();
function validateArgs(tool, args) {
  if (!validators.has(tool.name)) validators.set(tool.name, ajv.compile(tool.parameters));
  const check = validators.get(tool.name);
  const copy = JSON.parse(JSON.stringify(args ?? {}));
  return check(copy) ? { ok: true, args: copy } : { ok: false, error: check.errors.map((e) => `${e.instancePath || 'args'} ${e.message}`).join('; ') };
}

const DEFAULT_MODELS = { openai: 'openai/gpt-oss-120b', anthropic: 'claude-haiku-5-5', baseline: 'baseline-rules' };

function createProvider(ai) {
  const model = ai.model || DEFAULT_MODELS[ai.provider] || '';
  if (ai.provider === 'baseline' || !ai.apiKey) return baselineProvider();
  if (ai.provider === 'anthropic') return anthropicProvider({ apiKey: ai.apiKey, model, timeoutMs: ai.timeoutMs, baseUrl: ai.anthropicBaseUrl });
  if (ai.provider === 'openai') return openaiProvider({ baseUrl: ai.baseUrl, apiKey: ai.apiKey, model, timeoutMs: ai.timeoutMs });
  throw new Error(`Unknown AI_PROVIDER "${ai.provider}" (use openai, anthropic or baseline).`);
}

function createAgent({ services, repos, clock, provider, aiConfig, log = true }) {
  const pending = new Map(); // actionId -> { userId, tool, args, summary, expiresAt }
  const PENDING_TTL = 10 * 60 * 1000;

  async function run({ user, message, history = [] }) {
    const started = Date.now();
    const now = clock.now();
    const tools = createTools({ services: { ...services, repos }, user });
    const system = buildSystemPrompt({ user, now });
    const messages = [...history.slice(-10).map((h) => ({ role: h.role, content: h.content })), { role: 'user', content: message }];
    const trace = [];
    const usage = { input: 0, output: 0 };
    let answer = '';
    let pendingAction = null;
    let steps = 0;
    let error = null;

    try {
      for (steps = 1; steps <= aiConfig.maxSteps; steps++) {
        const reply = await provider.complete({ system, messages, tools, context: { today: dateContext(now).today } });
        usage.input += reply.usage.input;
        usage.output += reply.usage.output;
        if (!reply.toolCalls.length) { answer = reply.text; break; }

        messages.push({ role: 'assistant', content: reply.text, toolCalls: reply.toolCalls });
        for (const call of reply.toolCalls) {
          const t0 = Date.now();
          const tool = tools.find((t) => t.name === call.name);
          const step = { step: steps, tool: call.name, args: call.args, valid: false };
          let obs;
          if (!tool) obs = { error: 'UNKNOWN_TOOL', message: `There is no tool called ${call.name}.` };
          else if (call.parseError || call.args === null) obs = { error: 'BAD_ARGUMENTS', message: `Arguments were not valid JSON: ${call.parseError}` };
          else {
            const v = validateArgs(tool, call.args);
            if (!v.ok) obs = { error: 'BAD_ARGUMENTS', message: v.error };
            else {
              step.valid = true;
              step.args = v.args;
              if (tool.sideEffect) {
                if (!aiConfig.sideEffectsEnabled) obs = { error: 'ACTIONS_DISABLED', message: 'Joining and withdrawing through the assistant is switched off right now. Use the game page instead.' };
                else if (pendingAction) obs = { error: 'ONE_ACTION_AT_A_TIME', message: 'An action is already waiting for confirmation. Ask the user to confirm it first.' };
                else {
                  try {
                    const preview = tool.preview(v.args);
                    const id = crypto.randomUUID();
                    pendingAction = { id, tool: tool.name, args: v.args, summary: preview.summary, would_be: preview.would_be || null };
                    pending.set(id, { ...pendingAction, userId: user.id, expiresAt: Date.now() + PENDING_TTL });
                    obs = { pending: true, needs_user_confirmation: true, summary: preview.summary, would_be: preview.would_be, note: 'Not done yet. The user must press Confirm.' };
                  } catch (e) { obs = { error: e.code || 'ERROR', message: e.message }; }
                }
              } else {
                obs = tool.run(v.args);
              }
            }
          }
          step.ms = Date.now() - t0;
          step.observation = obs;
          step.ok = !obs.error;
          trace.push(step);
          messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: JSON.stringify(obs) });
        }
      }
      if (!answer) answer = pendingAction ? `${pendingAction.summary}. Press Confirm to go ahead.` : 'Sorry, I could not finish that request within my step budget. Please try rephrasing.';
    } catch (e) {
      error = e;
    }

    const result = {
      answer,
      trace,
      pending_action: pendingAction,
      steps: Math.min(steps, aiConfig.maxSteps),
      usage,
      ms: Date.now() - started,
      provider: provider.name,
      model: provider.model,
    };
    if (log) {
      try {
        repos.logs.logAi({
          userId: user.id, provider: provider.name, model: provider.model, message, steps: result.steps,
          trace: JSON.stringify(trace), answer, pending: pendingAction ? JSON.stringify(pendingAction) : null,
          inputTokens: usage.input, outputTokens: usage.output, ms: result.ms, error: error ? error.message : null, now,
        });
      } catch { /* logging must never break the request */ }
    }
    if (error) throw error instanceof AppError ? error : new AppError(502, 'AI_ERROR', error.message);
    return result;
  }

  // The human-in-the-loop step: only the user who received the proposal can approve it.
  function confirm({ user, actionId }) {
    const p = pending.get(actionId);
    if (!p || p.userId !== user.id) throw new AppError(404, 'ACTION_NOT_FOUND', 'That action has expired or does not exist. Ask the assistant again.');
    pending.delete(actionId);
    if (p.expiresAt < Date.now()) throw new AppError(410, 'ACTION_EXPIRED', 'That action expired. Ask the assistant again.');
    if (!aiConfig.sideEffectsEnabled) throw new AppError(403, 'ACTIONS_DISABLED', 'Assistant actions are switched off.');
    const tool = createTools({ services: { ...services, repos }, user }).find((t) => t.name === p.tool);
    const result = tool.run(p.args); // runs every rule again: things may have changed since the preview
    return { tool: p.tool, args: p.args, result };
  }

  function cancel({ user, actionId }) {
    const p = pending.get(actionId);
    if (p && p.userId === user.id) pending.delete(actionId);
  }

  return { run, confirm, cancel, provider };
}

module.exports = { createAgent, createProvider, DEFAULT_MODELS, validateArgs };
