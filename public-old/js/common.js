// Shared browser helpers: the fetch wrapper (Lecture 10's template), a tiny DOM
// builder that never uses innerHTML for data (XSS-safe), the header, toasts, and
// the live-update stream (Server-Sent Events, Lecture 09).
'use strict';

/** fetch wrapper: JSON in/out, checks res.ok, throws an Error carrying status + code. */
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : method !== 'GET' ? '{}' : undefined,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(45000),
    });
  } catch (e) {
    throw Object.assign(new Error('Network problem — check your connection.'), { status: 0 });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (HTTP ${res.status})`);
    err.status = res.status;
    err.code = data?.error?.code;
    err.details = data?.error?.details;
    throw err;
  }
  return data;
}

/** h('div', {class:'x', onclick: fn}, 'text', child) — text is always inserted as text, never HTML. */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function toast(message, type = '') {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: `toast ${type}` }, message);
  box.append(t);
  setTimeout(() => t.remove(), 4500);
}

const SPORT_ICON = { basketball: '🏀', volleyball: '🏐', soccer: '⚽' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const qs = (k) => new URLSearchParams(location.search).get(k);

let currentUser;
async function getMe() {
  if (currentUser !== undefined) return currentUser;
  try { currentUser = (await api('/api/auth/me')).user; } catch { currentUser = null; }
  return currentUser;
}

/** Renders the top bar. Pages call it first. */
async function renderHeader(active) {
  const me = await getMe();
  const links = [['/', 'Games', 'games'], ['/assistant', 'Assistant', 'assistant']];
  if (me) links.splice(1, 0, ['/schedule', 'My schedule', 'schedule']);
  if (me && ['organizer', 'admin'].includes(me.role)) links.push(['/create', 'Create game', 'create']);
  if (me && me.role === 'admin') links.push(['/admin', 'Admin', 'admin']);
  links.push(['/evaluation', 'Evaluation', 'evaluation']);
  const who = me
    ? h('div', { class: 'who' }, h('span', { class: 'live', id: 'live' }, 'live'), h('span', {}, `${me.name} · ${me.role}${me.verified ? '' : ' (unverified)'}`),
      h('button', { onclick: async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/'; } }, 'Log out'))
    : h('div', { class: 'who' }, h('span', { class: 'live', id: 'live' }, 'live'), h('a', { href: `/login?next=${encodeURIComponent(location.pathname + location.search)}`, class: 'btn', style: { padding: '.35rem .8rem' } }, 'Log in'));
  const header = h('header', { class: 'topbar' }, h('div', { class: 'inner' },
    h('a', { class: 'brand', href: '/' }, h('span', { class: 'dot' }), 'CampusPlay'),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, links.map(([href, label, key]) => h('a', { href, class: key === active ? 'active' : '' }, label))),
    who));
  document.body.prepend(header);
  return me;
}

/** Live updates: calls onGame({type, game}) whenever any game changes on the server. */
function onGameEvents(onGame) {
  const es = new EventSource('/api/stream');
  const live = () => document.getElementById('live');
  es.onopen = () => live()?.classList.add('on');
  es.onerror = () => live()?.classList.remove('on');
  es.addEventListener('game', (e) => { try { onGame(JSON.parse(e.data)); } catch { /* ignore bad event */ } });
  return es;
}

/** Player-count bar with a tick at the confirmation minimum. */
function capacityBar(g) {
  const pct = Math.min(100, (g.registered / g.max_players) * 100);
  const minPct = (g.min_players / g.max_players) * 100;
  return h('div', {},
    h('div', { class: 'capacity', role: 'img', 'aria-label': `${g.registered} of ${g.max_players} players, minimum ${g.min_players}` },
      h('div', { class: `fill ${g.registered >= g.max_players ? 'full' : ''}`, style: { width: `${pct}%` } }),
      h('div', { class: 'min', style: { left: `calc(${minPct}% - 1px)` }, title: `Minimum ${g.min_players}` })),
    h('div', { class: 'capacity-label' },
      h('span', { class: 'tabular' }, `${g.registered}/${g.max_players} players · min ${g.min_players}`),
      h('span', {}, g.waitlisted ? `${g.waitlisted} waitlisted` : g.spots_left ? `${g.spots_left} spot${g.spots_left === 1 ? '' : 's'} left` : 'Full')));
}

function gameCard(g) {
  return h('a', { class: 'card game', href: `/game?id=${g.id}`, 'data-id': g.id },
    h('div', { class: 'row', style: { justifyContent: 'space-between' } },
      h('span', { class: 'pill sport' }, `${SPORT_ICON[g.sport] || ''} ${g.sport}`),
      h('span', { class: `pill ${g.status}` }, g.status)),
    h('div', { class: 'title' }, `${g.title} `, h('span', { class: 'muted small' }, `#${g.id}`)),
    h('div', { class: 'meta' }, g.when),
    h('div', { class: 'meta' }, `${g.facility.name} · ${cap(g.skill_level)} level`),
    capacityBar(g),
    g.my_status ? h('div', {}, h('span', { class: `pill ${g.my_status}` }, g.my_status === 'WAITLISTED' ? `Waitlist #${g.my_waitlist_position}` : 'You are in')) : null);
}

function showError(where, err) {
  where.replaceChildren(h('div', { class: 'card', style: { borderColor: 'var(--bad)' } }, h('strong', {}, 'Something went wrong. '), err.message));
}
