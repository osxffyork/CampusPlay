// Games board: pick a day, pick a sport, join straight from the list.
// Data is fetched once and filtered in the browser, so filters feel instant;
// Server-Sent Events keep every count live.
'use strict';
(async () => {
  const me = await renderHeader('games');
  const app = document.getElementById('app');
  const state = { day: 'all', sport: '', open: false };
  let games = [];
  let mine = new Map();

  const days = Array.from({ length: 7 }, (_, i) => dayKey(Date.now() + i * 86400000));
  const daysEl = h('div', { class: 'days', role: 'group', 'aria-label': 'Day' });
  const sportsEl = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Sport' });
  const count = h('span', { class: 'count', 'aria-live': 'polite' });
  const list = h('div', { id: 'list' });

  app.append(
    h('section', { class: 'board-head' },
      h('div', {},
        h('h1', {}, 'Find a game'),
        h('p', { class: 'lede' }, 'Drop-in basketball, volleyball and soccer on campus. Join a game; if it’s full you go on the waitlist, and a game confirms itself once enough players are in.')),
      daysEl,
      h('div', { class: 'toolbar' },
        sportsEl,
        h('div', { class: 'row' },
          h('label', { class: 'toggle' }, h('input', { type: 'checkbox', onchange: (e) => { state.open = e.target.checked; render(); } }), 'Open spots only'),
          count))),
    list);

  function renderFilters() {
    const perDay = (k) => games.filter((g) => dayKey(g.starts_at) === k && (!state.sport || g.sport === state.sport)).length;
    daysEl.replaceChildren(
      dayButton('all', 'This week', '', plural(games.filter((g) => !state.sport || g.sport === state.sport).length, 'game')),
      ...days.map((k) => {
        const ms = Date.parse(`${k}T12:00:00Z`);
        const n = perDay(k);
        return dayButton(k, relativeDay(k) || fmtDay(ms, { weekday: 'short', timeZone: 'UTC' }), fmtDay(ms, { day: 'numeric', timeZone: 'UTC' }), n ? plural(n, 'game') : 'No games', !n);
      }));
    // "This week" shows a week glyph rather than a date number
    daysEl.firstChild.querySelector('.dnum').replaceChildren(icon('calendar', 24));
    sportsEl.replaceChildren(
      sportButton('', 'All sports'),
      ...Object.entries(SPORTS).map(([key, sp]) => sportButton(key, sp.name, sp.color)));
  }
  function dayButton(key, name, num, sub, empty = false) {
    return h('button', { type: 'button', class: `day ${empty ? 'empty-day' : ''}`, 'aria-pressed': String(state.day === key), onclick: () => { state.day = key; renderFilters(); render(); } },
      h('span', { class: 'dname' }, name), h('span', { class: 'dnum' }, num), h('span', { class: 'dcount' }, sub));
  }
  function sportButton(key, label, color) {
    return h('button', { type: 'button', 'aria-pressed': String(state.sport === key), onclick: () => { state.sport = key; renderFilters(); render(); } },
      color ? h('span', { class: 'sport-dot', style: { background: color } }) : null, label);
  }

  function visible() {
    return games
      .filter((g) => state.day === 'all' || dayKey(g.starts_at) === state.day)
      .filter((g) => !state.sport || g.sport === state.sport)
      .filter((g) => !state.open || g.spots_left > 0)
      .map((g) => ({ ...g, my_status: mine.get(g.id)?.my_status, my_waitlist_position: mine.get(g.id)?.my_waitlist_position }));
  }

  function render(flashId) {
    const rows = visible();
    count.textContent = plural(rows.length, 'game');
    if (!rows.length) {
      list.replaceChildren(h('div', { class: 'empty' }, h('b', {}, 'No games match'), state.day !== 'all' ? 'Try another day, or switch to This week.' : 'Try another sport or turn off Open spots only.'));
      return;
    }
    const groups = new Map();
    for (const g of rows) { const k = dayKey(g.starts_at); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(g); }
    list.replaceChildren(...[...groups].map(([k, gs]) => {
      const ms = Date.parse(`${k}T12:00:00Z`);
      return h('section', { class: 'day-group', 'aria-label': fmtDay(ms, { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }) },
        h('div', { class: 'day-label' }, relativeDay(k) || fmtDay(ms, { timeZone: 'UTC', weekday: 'long' }), h('span', {}, fmtDay(ms, { timeZone: 'UTC', month: 'long', day: 'numeric' }))),
        h('div', { class: 'games' }, gs.map((g) => gameRow(g, { onJoin: me?.verified ? (game, btn) => quickJoin(game, btn, load) : me ? null : (game, btn) => quickJoin(game, btn) }))));
    }));
    if (flashId) list.querySelector(`[data-id="${flashId}"]`)?.classList.add('flash');
  }

  async function load(flashId) {
    try {
      const [all, my] = await Promise.all([api('/api/games?limit=100'), me ? api('/api/me/registrations') : Promise.resolve({ games: [] })]);
      games = all.games;
      mine = new Map(my.games.map((g) => [g.id, g]));
      renderFilters();
      render(flashId);
    } catch (e) { showError(list, e); }
  }
  await load();

  // Live: patch the one game that changed; re-render keeps filters as they are.
  onGameEvents(({ game }) => {
    if (!game) return;
    const i = games.findIndex((g) => g.id === game.id);
    if (i >= 0 && ['CANCELLED', 'COMPLETED'].includes(game.status)) games.splice(i, 1);
    else if (i >= 0) games[i] = game;
    else if (['OPEN', 'CONFIRMED'].includes(game.status)) { load(game.id); return; }
    if (me) api('/api/me/registrations').then((my) => { mine = new Map(my.games.map((g) => [g.id, g])); renderFilters(); render(game.id); }).catch(() => {});
    else { renderFilters(); render(game.id); }
  });
})();
