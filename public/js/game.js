// Game detail page: join / withdraw, waitlist position, organizer controls,
// lifecycle history. Updates live over SSE when anyone else joins or leaves.
'use strict';
(async () => {
  const me = await renderHeader('games');
  const app = document.getElementById('app');
  const id = Number(qs('id'));
  if (!id) { app.append(h('div', { class: 'empty' }, 'No game selected.')); return; }

  async function act(path, okMsg, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      const r = await api(`/api/games/${id}/${path}`, { method: 'POST' });
      toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
      await load();
    } catch (e) { toast(e.message, 'error'); }
  }

  function actions(g) {
    if (!me) return h('a', { class: 'btn', href: `/login?next=/game?id=${id}` }, 'Log in to join');
    const out = [];
    if (['OPEN', 'CONFIRMED'].includes(g.status) && g.starts_at > Date.now()) {
      if (g.my_status) out.push(h('button', { class: 'secondary', onclick: () => act('withdraw', (r) => `You left the ${r.withdrawn_from === 'WAITLISTED' ? 'waitlist' : 'game'}.${r.promoted_user ? ` ${r.promoted_user} was promoted from the waitlist.` : ''}`, 'Withdraw from this game?') }, g.my_status === 'WAITLISTED' ? 'Leave waitlist' : 'Withdraw'));
      else if (!me.verified) out.push(h('span', { class: 'muted' }, 'Your account must be verified by an admin before you can join.'));
      else out.push(h('button', { onclick: () => act('join', (r) => r.status === 'WAITLISTED' ? `The game is full — you are #${r.waitlist_position} on the waitlist.` : r.game_confirmed ? 'You\'re in, and that confirmed the game! 🎉' : 'You\'re in!') }, g.spots_left ? 'Join game' : 'Join waitlist'));
    }
    if (g.can_manage) {
      if (g.status === 'DRAFT') out.push(h('button', { class: 'secondary', onclick: () => act('publish', 'Published.') }, 'Publish'));
      if (['DRAFT', 'OPEN', 'CONFIRMED'].includes(g.status)) out.push(h('button', { class: 'danger', onclick: () => act('cancel', 'Game cancelled.', 'Cancel this game for everyone?') }, 'Cancel game'));
    }
    return out;
  }

  async function load() {
    let g;
    try { g = (await api(`/api/games/${id}`)).game; } catch (e) { showError(app, e); return; }
    document.title = `${g.title} · CampusPlay`;
    const myLine = g.my_status
      ? h('p', {}, h('span', { class: `pill ${g.my_status}` }, g.my_status === 'WAITLISTED' ? `Waitlist position ${g.my_waitlist_position}` : 'You are registered'))
      : null;
    app.replaceChildren(
      h('p', {}, h('a', { href: '/' }, '← All games')),
      h('div', { class: 'split' },
        h('div', { class: 'stack' },
          h('div', { class: 'card stack' },
            h('div', { class: 'row' }, h('span', { class: 'pill sport' }, `${SPORT_ICON[g.sport]} ${g.sport}`), h('span', { class: `pill ${g.status}` }, g.status), h('span', { class: 'tag' }, `#${g.id}`)),
            h('h1', {}, g.title),
            h('div', {}, h('strong', {}, g.when)),
            h('div', { class: 'muted' }, `${g.facility.name} — ${g.facility.location}`),
            h('div', { class: 'muted' }, `Organized by ${g.organizer.name} · ${cap(g.skill_level)} level`),
            g.description ? h('p', { style: { margin: '.25rem 0' } }, g.description) : null,
            capacityBar(g),
            g.status === 'OPEN' ? h('div', { class: 'callout' }, g.needed_to_confirm
              ? `Needs ${g.needed_to_confirm} more player${g.needed_to_confirm === 1 ? '' : 's'} by ${g.deadline_local} or it is cancelled automatically.`
              : 'Minimum reached.') : null,
            g.status === 'CANCELLED' ? h('div', { class: 'callout warn' }, `Cancelled: ${g.cancel_reason || 'no reason given'}`) : null,
            myLine,
            h('div', { class: 'row' }, actions(g))),
          h('div', { class: 'card' },
            h('h3', {}, 'History'),
            h('table', {}, h('tbody', {}, g.events.map((e) => h('tr', {},
              h('td', { class: 'muted small', style: { whiteSpace: 'nowrap' } }, new Date(e.at).toLocaleString('en-US', { timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short' })),
              h('td', {}, e.from_status ? `${e.from_status} → ` : '', h('span', { class: `pill ${e.to_status}` }, e.to_status)),
              h('td', { class: 'muted small' }, e.reason || '')))))) ),
        h('div', { class: 'card' },
          h('h3', {}, `Players (${g.registered})`),
          g.players.length ? h('ol', { style: { paddingLeft: '1.2rem', margin: 0 } }, g.players.map((p) => h('li', {}, p))) : h('p', { class: 'muted' }, 'Nobody yet — be the first!'),
          g.waitlisted ? h('p', { class: 'muted small' }, `+ ${g.waitlisted} on the waitlist (promoted automatically, first come first served).`) : null)));
  }
  await load();
  onGameEvents(({ game }) => { if (game && game.id === id) load(); });
})();
