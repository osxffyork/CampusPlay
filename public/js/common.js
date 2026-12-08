// Shared browser code: API wrapper, an XSS-safe element builder (text is never
// parsed as HTML), the header with the logo, the game row + capacity meter,
// live updates over Server-Sent Events, and the floating assistant chat.
'use strict';

const TZ = 'America/Toronto';

/* ---------------- fetch wrapper ---------------- */
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
      body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw Object.assign(new Error('Can’t reach CampusPlay. Check your connection and try again.'), { status: 0 });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (HTTP ${res.status}).`);
    Object.assign(err, { status: res.status, code: data?.error?.code, details: data?.error?.details });
    throw err;
  }
  return data;
}

/* ---------------- DOM builders (text always inserted as text) ---------------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}
const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  setAttrs(el, attrs);
  append(el, children);
  return el;
}
function setAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('--')) el.style.setProperty(k, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/* ---------------- icons (stroke icons, 24-unit grid) ---------------- */
const ICONS = {
  chat: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17h0A2.5 2.5 0 0 1 4 14.5z',
  close: 'M6 6l12 12M18 6L6 18',
  send: 'M5 12h13M12 5l7 7-7 7',
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  pin: 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0',
  level: 'M5 19V13M12 19V8M19 19V4',
  back: 'M15 6l-6 6 6 6',
  check: 'M5 12.5l4.5 4.5L19 7',
  alert: 'M12 8v5M12 16.5v.5M10.3 3.9L2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  calendar: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  compose: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
};
function icon(name, size = 18, cls = '') {
  return s('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: cls },
    s('path', { d: ICONS[name] }));
}

/* ---------------- logo: a court seen from above ---------------- */
function logoMark(size = 30) {
  return s('svg', { width: size, height: size, viewBox: '0 0 32 32', 'aria-hidden': 'true' },
    s('rect', { x: 1, y: 1, width: 30, height: 30, rx: 9, fill: '#2b4cf0' }),
    s('rect', { x: 6, y: 8, width: 20, height: 16, rx: 2.5, fill: 'none', stroke: '#fff', 'stroke-width': 1.8 }),
    s('path', { d: 'M16 8v16', stroke: '#fff', 'stroke-width': 1.8 }),
    s('circle', { cx: 16, cy: 16, r: 3.6, fill: 'none', stroke: '#fff', 'stroke-width': 1.8 }),
    s('circle', { cx: 22.5, cy: 12, r: 2.1, fill: '#ffb347' }));
}

/* ---------------- small helpers ---------------- */
const SPORTS = {
  basketball: { name: 'Basketball', color: 'var(--basketball)' },
  volleyball: { name: 'Volleyball', color: 'var(--volleyball)' },
  soccer: { name: 'Soccer', color: 'var(--soccer)' },
};
const LEVELS = { all: 'All levels', beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };
const qs = (k) => new URLSearchParams(location.search).get(k);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
const dayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
function timeParts(ms) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).formatToParts(new Date(ms));
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { t: `${get('hour')}:${get('minute')}`, ampm: get('dayPeriod') };
}
const fmtTime = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
const fmtDay = (ms, opts = { weekday: 'long', month: 'long', day: 'numeric' }) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts }).format(new Date(ms));
function relativeDay(key) {
  const today = dayKey(Date.now());
  const tomorrow = dayKey(Date.now() + 86400000);
  return key === today ? 'Today' : key === tomorrow ? 'Tomorrow' : null;
}
const statusLabel = { OPEN: 'Open', CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled', COMPLETED: 'Played', DRAFT: 'Draft', REGISTERED: 'You’re in', WAITLISTED: 'Waitlist' };

function toast(message, type = '') {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast ${type}` }, message);
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}

let currentUser;
async function getMe() {
  if (currentUser !== undefined) return currentUser;
  try { currentUser = (await api('/api/auth/me')).user; } catch { currentUser = null; }
  return currentUser;
}

/* ---------------- header ---------------- */
async function renderHeader(active) {
  const me = await getMe();
  const links = [['/', 'Games', 'games']];
  if (me) links.push(['/schedule', 'My games', 'schedule']);
  if (me && ['organizer', 'admin'].includes(me.role)) links.push(['/create', 'Organize', 'create']);
  if (me && me.role === 'admin') links.push(['/admin', 'Admin', 'admin']);
  links.push(['/evaluation', 'Evaluation', 'evaluation']);

  const account = me
    ? h('div', { class: 'account' },
      h('span', { class: 'live-dot', id: 'live', title: 'Live updates' }),
      h('div', { class: 'who' }, h('b', {}, me.name), h('span', {}, `${me.role[0].toUpperCase()}${me.role.slice(1)}${me.verified ? '' : ', not verified'}`)),
      h('div', { class: 'avatar', 'aria-hidden': 'true' }, initials(me.name)),
      h('button', { class: 'secondary small', onclick: async () => { await api('/api/auth/logout', { method: 'POST' }); try { sessionStorage.removeItem('cp-chat'); } catch { /* ignore */ } location.href = '/'; } }, 'Log out'))
    : h('div', { class: 'account' },
      h('span', { class: 'live-dot', id: 'live', title: 'Live updates' }),
      h('a', { class: 'btn small', href: `/login?next=${encodeURIComponent(location.pathname + location.search)}` }, 'Log in'));

  document.body.prepend(h('header', { class: 'topbar' }, h('div', { class: 'inner' },
    h('a', { class: 'brand', href: '/', 'aria-label': 'CampusPlay home' }, logoMark(30), h('span', { class: 'brand-word' }, 'Campus', h('span', {}, 'Play'))),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, links.map(([href, label, key]) => h('a', { href, class: key === active ? 'active' : '', 'aria-current': key === active ? 'page' : null }, label))),
    account)));

  initChat(me);
  return me;
}

/* ---------------- live updates (SSE) ---------------- */
function onGameEvents(onGame) {
  const es = new EventSource('/api/stream');
  const dot = () => document.getElementById('live');
  es.onopen = () => dot()?.classList.add('on');
  es.onerror = () => dot()?.classList.remove('on');
  es.addEventListener('game', (e) => { try { onGame(JSON.parse(e.data)); } catch { /* ignore */ } });
  return es;
}

/* ---------------- capacity meter + game row ---------------- */
function meter(g) {
  const pct = Math.min(100, (g.registered / g.max_players) * 100);
  const minPct = (g.min_players / g.max_players) * 100;
  const full = g.registered >= g.max_players;
  const right = full ? (g.waitlisted ? `${g.waitlisted} waiting` : 'Full') : g.needed_to_confirm ? `${g.needed_to_confirm} more to confirm` : `${plural(g.spots_left, 'spot')} left`;
  return h('div', { class: `meter ${full ? 'full' : g.registered >= g.min_players ? 'met' : ''}` },
    h('div', { class: 'track', role: 'img', 'aria-label': `${g.registered} of ${g.max_players} players; ${g.min_players} needed to confirm` },
      h('div', { class: 'fill', style: { width: `${pct}%` } }),
      h('div', { class: 'tick', style: { left: `calc(${minPct}% - 1px)` } })),
    h('div', { class: 'label' }, h('span', {}, h('b', {}, g.registered), ` of ${g.max_players}`), h('span', {}, right)));
}

function gameRow(g, { onJoin } = {}) {
  const { t, ampm } = timeParts(g.starts_at);
  const hours = Math.round((g.ends_at - g.starts_at) / 3600000 * 10) / 10;
  const closed = ['CANCELLED', 'COMPLETED'].includes(g.status);
  let action;
  if (g.my_status) action = h('span', { class: `pill ${g.my_status}` }, g.my_status === 'WAITLISTED' && g.my_waitlist_position ? `Waitlist #${g.my_waitlist_position}` : statusLabel[g.my_status]);
  else if (closed) action = h('span', { class: `pill ${g.status}` }, statusLabel[g.status]);
  else if (onJoin) {
    action = h('button', {
      class: `small ${g.spots_left ? '' : 'secondary'}`,
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); onJoin(g, e.currentTarget); },
    }, g.spots_left ? 'Join' : 'Join waitlist');
  } else action = h('span', { class: `pill ${g.status}` }, statusLabel[g.status]);

  return h('a', { class: `game-row ${closed ? 'is-closed' : ''}`, href: `/game?id=${g.id}`, 'data-id': g.id, '--sport': SPORTS[g.sport]?.color },
    h('div', { class: 'when' }, h('span', { class: 't' }, t, h('span', { class: 'ampm' }, ampm)), h('span', { class: 'dur' }, `${hours} h`)),
    h('div', { class: 'what' },
      h('p', { class: 'title' }, g.title, h('span', { class: 'gid' }, `#${g.id}`), g.status === 'CONFIRMED' && !g.my_status ? h('span', { class: 'pill CONFIRMED' }, 'Confirmed') : null),
      h('div', { class: 'meta' },
        h('span', {}, h('span', { class: 'sport-dot', style: { background: SPORTS[g.sport]?.color } }), SPORTS[g.sport]?.name),
        h('span', {}, icon('pin', 14), g.facility.name),
        h('span', {}, icon('level', 14), LEVELS[g.skill_level]))),
    meter(g),
    h('div', { class: 'act' }, action));
}

/* join straight from a row, with optimistic feedback */
async function quickJoin(g, btn, after) {
  const me = await getMe();
  if (!me) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
  btn.disabled = true;
  try {
    const r = await api(`/api/games/${g.id}/join`, { method: 'POST' });
    toast(r.status === 'WAITLISTED' ? `You’re #${r.waitlist_position} on the waitlist for ${g.title}.` : r.game_confirmed ? `You’re in, and ${g.title} is now confirmed.` : `You’re in: ${g.title}.`, 'ok');
    after?.();
  } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
}

function showError(where, err) {
  where.replaceChildren(h('div', { class: 'callout bad' }, err.message));
}

/* ==========================================================================
   Assistant chat: a bubble in the corner of every page
   ========================================================================== */
const CHAT_KEY = 'cp-chat';
const SUGGESTIONS = ['What’s on tomorrow evening?', 'What am I signed up for?', 'Find a beginner volleyball game', 'Where can I play soccer?'];

// Minimal, safe Markdown: paragraphs, bullet lists, **bold**, *italic*, and
// game references like "#12" turned into links. Built as DOM, never innerHTML.
function rich(text) {
  const frag = document.createDocumentFragment();
  const inline = (line) => {
    const out = [];
    const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|#\d{1,4}\b)/g;
    let last = 0; let m;
    while ((m = re.exec(line))) {
      if (m.index > last) out.push(line.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith('**')) out.push(h('strong', {}, ...inline(tok.slice(2, -2))));
      else if (tok.startsWith('#')) out.push(h('a', { class: 'gref', href: `/game?id=${tok.slice(1)}` }, tok));
      else out.push(h('em', {}, tok.slice(1, -1)));
      last = m.index + tok.length;
    }
    if (last < line.length) out.push(line.slice(last));
    return out;
  };
  let list = null; let para = [];
  const flush = () => { if (para.length) { frag.append(h('p', {}, ...para.flatMap((l, i) => (i ? [h('br'), ...inline(l)] : inline(l))))); para = []; } };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*(?:[*\-•]|\d+[.)])\s+(.*)$/);
    if (bullet) { flush(); if (!list) { list = h('ul'); frag.append(list); } list.append(h('li', {}, ...inline(bullet[1]))); continue; }
    list = null;
    if (!line.trim()) { flush(); continue; }
    para.push(line.replace(/^#{1,6}\s+/, ''));
  }
  flush();
  return frag;
}

function initChat(me) {
  if (document.querySelector('.chat-fab')) return;
  let state = { open: false, history: [] };
  try { state = { ...state, ...JSON.parse(sessionStorage.getItem(CHAT_KEY) || '{}') }; } catch { /* storage unavailable */ }
  const save = () => { try { sessionStorage.setItem(CHAT_KEY, JSON.stringify({ open: state.open, history: state.history.slice(-30) })); } catch { /* ignore */ } };

  const log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { type: 'text', placeholder: 'Ask about games…', maxlength: 500, 'aria-label': 'Message the assistant', autocomplete: 'off' });
  const sendBtn = h('button', { type: 'submit', 'aria-label': 'Send' }, icon('send', 18));
  const suggest = h('div', { class: 'chat-suggest' });
  const modelLine = h('span', {}, h('span', { class: 'live-dot on' }), 'Live game data. Joins need your OK.');

  const panel = h('section', { class: 'chat-panel', role: 'dialog', 'aria-label': 'CampusPlay assistant', 'aria-modal': 'false' },
    h('div', { class: 'chat-head' }, logoMark(32),
      h('div', { class: 't' }, h('b', {}, 'Ask CampusPlay'), modelLine),
      h('button', { class: 'icon-btn', 'aria-label': 'Start a new conversation', title: 'New conversation', onclick: () => { state.history = []; save(); renderAll(); input.focus(); } }, icon('compose', 18)),
      h('button', { class: 'icon-btn', 'aria-label': 'Close assistant', onclick: () => setOpen(false) }, icon('close', 18))),
    log, suggest,
    me ? h('form', { class: 'chat-form', onsubmit: (e) => { e.preventDefault(); ask(input.value); } }, input, sendBtn) : null);

  const fab = h('button', { class: 'chat-fab', 'aria-label': 'Open the CampusPlay assistant', 'aria-expanded': 'false', onclick: () => setOpen(!state.open) },
    icon('chat', 26, 'i-chat'), icon('close', 24, 'i-close'));
  document.body.append(panel, fab);

  function setOpen(open) {
    state.open = open; save();
    document.body.classList.toggle('chat-open', open);
    fab.setAttribute('aria-expanded', String(open));
    fab.setAttribute('aria-label', open ? 'Close the assistant' : 'Open the CampusPlay assistant');
    if (open) { setTimeout(() => (me ? input : panel.querySelector('a'))?.focus(), 60); log.scrollTop = log.scrollHeight; }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.open) { setOpen(false); fab.focus(); } });

  function botMessage(text, extra = []) {
    return h('div', { class: 'msg bot' }, h('div', { class: 'bubble' }, rich(text)), ...extra);
  }
  function renderAll() {
    log.replaceChildren();
    if (!me) {
      log.append(h('div', { class: 'chat-gate' }, h('p', {}, 'Log in to ask about games, check your schedule and join with one message.'), h('a', { class: 'btn', href: `/login?next=${encodeURIComponent(location.pathname + location.search)}` }, 'Log in')));
      suggest.replaceChildren();
      return;
    }
    log.append(botMessage(`Hi ${me.name.split(' ')[0]}. I can find games, check your schedule, and sign you up or take you off a game.`));
    for (const m of state.history) log.append(m.role === 'user' ? h('div', { class: 'msg user' }, m.content) : botMessage(m.content));
    suggest.replaceChildren(...(state.history.length ? [] : SUGGESTIONS.map((q) => h('button', { type: 'button', onclick: () => ask(q) }, q))));
    log.scrollTop = log.scrollHeight;
  }

  function confirmCard(p, holder) {
    const isJoin = p.tool === 'join_game';
    const title = isJoin ? (p.would_be === 'WAITLISTED' ? 'Join the waitlist?' : 'Join this game?') : 'Leave this game?';
    const card = h('div', { class: 'confirm-card' },
      h('div', { class: 'ct' }, title),
      h('div', { class: 'cs' }, p.summary),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            const r = await api('/api/assistant/confirm', { method: 'POST', body: { action_id: p.id } });
            const res = r.result;
            const text = r.tool === 'join_game'
              ? (res.status === 'WAITLISTED' ? `You’re #${res.waitlist_position} on the waitlist for ${res.game.title}.` : `You’re in: ${res.game.title}.${res.game_confirmed ? ' That confirmed the game.' : ''}`)
              : `You left ${res.game.title}.${res.promoted_user ? ` ${res.promoted_user} moved up from the waitlist.` : ''}`;
            card.replaceWith(h('div', { class: 'done-card' }, icon('check', 18), text));
            state.history.push({ role: 'assistant', content: text }); save();
          } catch (x) { card.replaceWith(h('div', { class: 'done-card warn' }, icon('alert', 18), x.message)); }
        } }, isJoin ? 'Confirm' : 'Leave game'),
        h('button', { class: 'secondary small', onclick: async () => {
          await api('/api/assistant/cancel', { method: 'POST', body: { action_id: p.id } }).catch(() => {});
          card.replaceWith(h('div', { class: 'msg-meta' }, 'Cancelled. Nothing changed.'));
        } }, 'Not now')));
    holder.append(card);
  }

  async function ask(text) {
    const message = text.trim();
    if (!message || !me) return;
    suggest.replaceChildren();
    input.value = '';
    log.append(h('div', { class: 'msg user' }, message));
    const typing = h('div', { class: 'typing', 'aria-label': 'Assistant is typing' }, h('i'), h('i'), h('i'));
    log.append(typing);
    log.scrollTop = log.scrollHeight;
    sendBtn.disabled = true;
    const history = state.history.slice(-8);
    state.history.push({ role: 'user', content: message }); save();
    try {
      const r = await api('/api/assistant/chat', { method: 'POST', body: { message, history } });
      typing.remove();
      const steps = r.trace?.length
        ? h('div', { class: 'steps', hidden: true }, r.trace.map((t) => h('div', {}, h('code', {}, t.tool), ' ', t.ok ? 'done' : (t.observation?.message || 'refused'))))
        : null;
      const meta = h('div', { class: 'msg-meta' }, `${(r.ms / 1000).toFixed(1)} s`,
        steps ? h('button', { type: 'button', onclick: () => { steps.hidden = !steps.hidden; } }, 'How I found this') : null);
      // The server re-ran the request with the rule-based baseline because the AI model failed.
      const note = r.fallback ? h('div', { class: 'fallback-note' }, 'Answered by the backup rules (the AI model is busy)') : null;
      const msg = botMessage(r.answer || 'I couldn’t put an answer together. Try asking another way.', [note, steps, meta]);
      log.append(msg);
      if (r.pending_action) confirmCard(r.pending_action, msg);
      state.history.push({ role: 'assistant', content: r.answer }); save();
    } catch (e) {
      typing.remove();
      log.append(h('div', { class: 'msg bot error' }, h('div', { class: 'bubble' }, e.status === 503 || e.code === 'AI_RATE_LIMITED' ? 'The assistant is busy right now. Wait a minute and try again.' : e.message)));
    } finally {
      sendBtn.disabled = false;
      log.scrollTop = log.scrollHeight;
      input.focus();
    }
  }

  renderAll();
  if (state.open || qs('chat') === '1' || location.hash === '#chat') setOpen(true);
}
