// Games page: filter upcoming games; cards update live when anyone joins or leaves.
'use strict';
(async () => {
  const me = await renderHeader('games');
  const app = document.getElementById('app');
  const state = { sport: '', date: '', time_of_day: '', has_space: false };

  const days = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(Date.now() + i * 86400000);
    const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(d);
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', weekday: 'short', month: 'short', day: 'numeric' }).format(d);
    days.push([iso, label]);
  }

  const list = h('div', { class: 'grid', id: 'list' });
  const count = h('span', { class: 'muted small' });
  const chip = (key, value, label) => h('button', {
    class: 'chip', 'aria-pressed': String(state[key] === value),
    onclick: (e) => { state[key] = state[key] === value ? '' : value; e.currentTarget.parentElement.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', String(state[key] === value)); load(); },
  }, label);

  app.append(
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Drop-in games'), h('p', { class: 'muted', style: { margin: 0 } },
        'Join a game, and if it\'s full you go on the waitlist. Games confirm automatically when enough players sign up.')),
      me ? h('a', { class: 'btn secondary', href: '/assistant' }, '💬 Ask the assistant') : h('a', { class: 'btn', href: '/login' }, 'Log in to join')),
    h('div', { class: 'card stack', style: { marginBottom: '1.25rem' } },
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Sport' }, chip('sport', 'basketball', '🏀 Basketball'), chip('sport', 'volleyball', '🏐 Volleyball'), chip('sport', 'soccer', '⚽ Soccer')),
      h('div', { class: 'row' },
        h('div', { style: { minWidth: '180px' } }, h('label', { for: 'day' }, 'Day'),
          h('select', { id: 'day', onchange: (e) => { state.date = e.target.value; load(); } }, h('option', { value: '' }, 'Any day'), days.map(([v, l]) => h('option', { value: v }, l)))),
        h('div', { style: { minWidth: '180px' } }, h('label', { for: 'tod' }, 'Time'),
          h('select', { id: 'tod', onchange: (e) => { state.time_of_day = e.target.value; load(); } },
            h('option', { value: '' }, 'Any time'), h('option', { value: 'morning' }, 'Morning'), h('option', { value: 'afternoon' }, 'Afternoon'), h('option', { value: 'evening' }, 'Evening'))),
        h('label', { class: 'row', style: { marginTop: '1.4rem', fontWeight: 500 } },
          h('input', { type: 'checkbox', style: { width: 'auto' }, onchange: (e) => { state.has_space = e.target.checked; load(); } }), 'Only games with open spots'),
        h('div', { style: { marginLeft: 'auto', marginTop: '1.4rem' } }, count))),
    list);

  async function load() {
    const params = new URLSearchParams();
    Object.entries(state).forEach(([k, v]) => v && params.set(k, v));
    try {
      const data = await api(`/api/games?${params}`);
      count.textContent = `${data.count} game${data.count === 1 ? '' : 's'}`;
      list.replaceChildren(...(data.count ? data.games.map(gameCard) : [h('div', { class: 'empty', style: { gridColumn: '1/-1' } }, 'No games match these filters. Try another day or sport.')]));
    } catch (e) { showError(list, e); }
  }
  await load();

  // Live: replace a card in place when its game changes (counts, status).
  onGameEvents(({ game }) => {
    if (!game) return;
    const old = list.querySelector(`[data-id="${game.id}"]`);
    if (old) {
      if (['CANCELLED', 'COMPLETED'].includes(game.status)) { old.remove(); return; }
      const fresh = gameCard(game);
      fresh.classList.add('flash');
      old.replaceWith(fresh);
    } else if (game.status === 'OPEN') load();
  });
})();
