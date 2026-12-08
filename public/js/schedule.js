// My games: everything I'm playing in or waiting for, by day.
'use strict';
(async () => {
  const me = await renderHeader('schedule');
  const app = document.getElementById('app');
  if (!me) { location.href = '/login?next=/schedule'; return; }
  const list = h('div');
  app.append(h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'My games'), h('p', {}, 'Games you’re playing in or waiting for. Tap one to see who else is coming.'))), list);

  async function load() {
    try {
      const data = await api('/api/me/registrations');
      if (!data.count) { list.replaceChildren(h('div', { class: 'empty' }, h('b', {}, 'Nothing booked yet'), 'Find a game on the ', h('a', { href: '/' }, 'games board'), ' or ask the assistant.')); return; }
      const groups = new Map();
      for (const g of data.games) { const k = dayKey(g.starts_at); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(g); }
      list.replaceChildren(...[...groups].map(([k, gs]) => {
        const ms = Date.parse(`${k}T12:00:00Z`);
        return h('section', { class: 'day-group' },
          h('div', { class: 'day-label' }, relativeDay(k) || fmtDay(ms, { timeZone: 'UTC', weekday: 'long' }), h('span', {}, fmtDay(ms, { timeZone: 'UTC', month: 'long', day: 'numeric' }))),
          h('div', { class: 'games' }, gs.map((g) => gameRow(g))));
      }));
    } catch (e) { showError(list, e); }
  }
  await load();
  onGameEvents(({ game }) => { if (game && list.querySelector(`[data-id="${game.id}"]`)) load(); });
})();
