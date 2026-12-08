// My schedule: the games I'm registered or waitlisted for.
'use strict';
(async () => {
  const me = await renderHeader('schedule');
  const app = document.getElementById('app');
  if (!me) { location.href = '/login?next=/schedule'; return; }
  const list = h('div', { class: 'grid' });
  app.append(h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'My schedule'), h('p', { class: 'muted', style: { margin: 0 } }, 'Upcoming games you are playing in or waiting for.'))), list);
  async function load() {
    try {
      const data = await api('/api/me/registrations');
      list.replaceChildren(...(data.count ? data.games.map(gameCard) : [h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, 'You have no upcoming games. ', h('a', { href: '/' }, 'Find one'), '.')]));
    } catch (e) { showError(list, e); }
  }
  await load();
  onGameEvents(({ game }) => { if (game && list.querySelector(`[data-id="${game.id}"]`)) load(); });
})();
