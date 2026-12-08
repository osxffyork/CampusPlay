// Assistant page: chat with the agent. Each answer shows which tools it called
// ("How I got this"), and any join/withdraw waits for the user's Confirm click.
'use strict';
(async () => {
  const me = await renderHeader('assistant');
  const app = document.getElementById('app');
  if (!me) { location.href = '/login?next=/assistant'; return; }
  const info = await api('/api/assistant/info').catch(() => null);
  const history = [];
  const log = h('div', { class: 'log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { placeholder: 'e.g. Any volleyball on Thursday evening? Sign me up.', maxlength: 500, 'aria-label': 'Message' });
  const send = h('button', { type: 'submit' }, 'Send');

  const SUGGESTIONS = ['What games are on tomorrow evening?', 'What am I signed up for?', 'Find me a beginner volleyball game', 'Which facilities host soccer?'];

  function traceView(trace) {
    if (!trace?.length) return null;
    return h('details', { class: 'trace' }, h('summary', {}, `How I got this: ${trace.map((t) => t.tool).join(' → ')}`),
      trace.map((t) => h('code', {}, `${t.tool}(${JSON.stringify(t.args)})\n→ ${JSON.stringify(t.observation).slice(0, 600)}`)));
  }

  function actionCard(p) {
    const card = h('div', { class: 'action-card' },
      h('div', {}, h('strong', {}, 'Waiting for your OK: '), p.summary),
      h('div', { class: 'row', style: { marginTop: '.5rem' } },
        h('button', { onclick: async (e) => {
          e.target.disabled = true;
          try {
            const r = await api('/api/assistant/confirm', { method: 'POST', body: { action_id: p.id } });
            const res = r.result;
            const text = r.tool === 'join_game'
              ? (res.status === 'WAITLISTED' ? `Done — you're #${res.waitlist_position} on the waitlist for ${res.game.title}.` : `Done — you're in ${res.game.title}!${res.game_confirmed ? ' That confirmed the game.' : ''}`)
              : `Done — you left ${res.game.title}.${res.promoted_user ? ` ${res.promoted_user} was promoted from the waitlist.` : ''}`;
            card.replaceWith(h('div', { class: 'callout', style: { marginTop: '.6rem' } }, '✅ ', text));
            history.push({ role: 'assistant', content: text });
          } catch (x) { card.replaceWith(h('div', { class: 'callout warn', style: { marginTop: '.6rem' } }, x.message)); }
        } }, 'Confirm'),
        h('button', { class: 'secondary', onclick: async () => {
          await api('/api/assistant/cancel', { method: 'POST', body: { action_id: p.id } }).catch(() => {});
          card.replaceWith(h('div', { class: 'muted small' }, 'Cancelled — nothing was changed.'));
        } }, 'Cancel')));
    return card;
  }

  function add(role, text, extra = []) {
    const el = h('div', { class: `msg ${role}` }, text, ...extra);
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  async function ask(message) {
    if (!message.trim()) return;
    add('user', message);
    input.value = '';
    send.disabled = true;
    const typing = h('div', { class: 'typing' }, 'Thinking…');
    log.append(typing);
    try {
      const r = await api('/api/assistant/chat', { method: 'POST', body: { message, history: history.slice(-8) } });
      typing.remove();
      add('bot', r.answer, [r.pending_action ? actionCard(r.pending_action) : null, traceView(r.trace),
        h('div', { class: 'muted', style: { fontSize: '.72rem', marginTop: '.35rem' } }, `${r.model} · ${r.ms} ms · ${r.steps} step(s)`)]);
      history.push({ role: 'user', content: message }, { role: 'assistant', content: r.answer });
    } catch (e) {
      typing.remove();
      add('bot error', e.message);
    } finally { send.disabled = false; input.focus(); }
  }

  app.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'CampusPlay assistant'),
        h('p', { class: 'muted', style: { margin: 0 } }, 'Ask in plain English. The assistant looks things up with the same API the website uses, and it never joins or withdraws without your Confirm.')),
      info ? h('span', { class: 'tag' }, `Model: ${info.model}${info.using_fallback ? ' (no API key — rule-based fallback)' : ''}`) : null),
    h('div', { class: 'split' },
      h('div', { class: 'card chat' }, log,
        h('form', { onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, send)),
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('h3', {}, 'Try asking'), h('div', { class: 'chips' }, SUGGESTIONS.map((s) => h('button', { class: 'chip', onclick: () => ask(s) }, s)))),
        h('div', { class: 'card small muted' },
          h('h3', { style: { color: 'var(--ink)' } }, 'How it works'),
          h('ol', { style: { paddingLeft: '1.1rem', margin: 0 } },
            h('li', {}, 'Your message goes to our server, never straight to the AI provider.'),
            h('li', {}, 'The model picks tools (search games, your schedule, join, withdraw…). The server runs them as you, with every normal rule applied.'),
            h('li', {}, 'Joining and withdrawing are only proposed. Nothing changes until you press Confirm.'),
            h('li', {}, 'Every run is logged for the evaluation.'))))));
  add('bot', `Hi ${me.name.split(' ')[0]}! I can find games, check your schedule, and sign you up or take you off a game.`);
  input.focus();
})();
