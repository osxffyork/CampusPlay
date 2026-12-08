// Game page: what, when, where on the left; a join panel that stays in view on the right.
'use strict';
(async () => {
  const me = await renderHeader('games');
  const app = document.getElementById('app');
  const id = Number(qs('id'));
  if (!id) { app.append(h('div', { class: 'empty' }, h('b', {}, 'No game selected'), h('a', { href: '/' }, 'Back to games'))); return; }

  async function act(path, okMsg, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      const r = await api(`/api/games/${id}/${path}`, { method: 'POST' });
      toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok');
      await load();
    } catch (e) { toast(e.message, 'error'); }
  }

  function joinPanel(g) {
    const actions = [];
    const upcoming = ['OPEN', 'CONFIRMED'].includes(g.status) && g.starts_at > Date.now();
    let status;
    if (g.my_status === 'REGISTERED') status = h('div', { class: 'callout ok' }, 'You’re playing in this game.');
    else if (g.my_status === 'WAITLISTED') status = h('div', { class: 'callout warn' }, `You’re #${g.my_waitlist_position} on the waitlist. You move up automatically if someone leaves.`);
    else if (g.status === 'CANCELLED') status = h('div', { class: 'callout bad' }, `Cancelled: ${g.cancel_reason || 'no reason given'}.`);
    else if (g.status === 'OPEN') status = h('div', { class: 'callout' }, g.needed_to_confirm ? `Needs ${plural(g.needed_to_confirm, 'more player')} by ${g.deadline_local}, or it’s cancelled and the court is freed.` : 'Minimum reached.');
    else if (g.status === 'CONFIRMED') status = h('div', { class: 'callout ok' }, 'Confirmed. This game is happening.');

    if (!me) actions.push(h('a', { class: 'btn', href: `/login?next=${encodeURIComponent(`/game?id=${id}`)}` }, 'Log in to join'));
    else if (upcoming) {
      if (g.my_status) actions.push(h('button', { class: 'secondary', onclick: () => act('withdraw', (r) => `You left the ${r.withdrawn_from === 'WAITLISTED' ? 'waitlist' : 'game'}.${r.promoted_user ? ` ${r.promoted_user} moved up from the waitlist.` : ''}`, 'Leave this game?') }, g.my_status === 'WAITLISTED' ? 'Leave waitlist' : 'Leave game'));
      else if (!me.verified) actions.push(h('div', { class: 'callout warn' }, 'An admin needs to verify your student account before you can join.'));
      else actions.push(h('button', { onclick: () => act('join', (r) => (r.status === 'WAITLISTED' ? `You’re #${r.waitlist_position} on the waitlist.` : r.game_confirmed ? 'You’re in, and that confirmed the game.' : 'You’re in.')) }, g.spots_left ? 'Join game' : 'Join waitlist'));
    }
    if (g.can_manage) {
      if (g.status === 'DRAFT') actions.push(h('button', { class: 'secondary', onclick: () => act('publish', 'Published.') }, 'Publish'));
      if (['DRAFT', 'OPEN', 'CONFIRMED'].includes(g.status)) actions.push(h('button', { class: 'danger', onclick: () => act('cancel', 'Game cancelled.', 'Cancel this game for everyone?') }, 'Cancel game'));
    }
    return h('aside', { class: 'card join-panel' },
      h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '14px' } }, h('span', { class: `pill ${g.status}` }, statusLabel[g.status]), h('span', { class: 'small muted' }, `Game #${g.id}`)),
      h('div', { class: 'big' }, g.registered, h('span', {}, ` of ${g.max_players} players`)),
      h('div', { style: { margin: '14px 0' } }, meter(g)),
      status,
      h('div', { class: 'actions' }, actions));
  }

  async function load() {
    let g;
    try { g = (await api(`/api/games/${id}`)).game; } catch (e) { showError(app, e); return; }
    document.title = `${g.title} · CampusPlay`;
    const sport = SPORTS[g.sport];
    app.replaceChildren(
      h('a', { class: 'back', href: '/' }, icon('back', 16), 'All games'),
      h('div', { class: 'detail' },
        h('div', { class: 'stack' },
          h('article', { class: 'card detail-hero', '--sport': sport.color },
            h('span', { class: 'sport-tag' }, h('span', { class: 'sport-dot', style: { background: sport.color } }), sport.name),
            h('h1', {}, g.title),
            h('div', { class: 'facts' },
              h('div', { class: 'fact' }, icon('clock'), h('div', {}, h('b', {}, fmtDay(g.starts_at)), h('br'), `${fmtTime(g.starts_at)} to ${fmtTime(g.ends_at)}`)),
              h('div', { class: 'fact' }, icon('pin'), h('div', {}, h('b', {}, g.facility.name), h('br'), g.facility.location)),
              h('div', { class: 'fact' }, icon('level'), h('div', {}, h('b', {}, LEVELS[g.skill_level]))),
              h('div', { class: 'fact' }, icon('user'), h('div', {}, 'Organized by ', h('b', {}, g.organizer.name)))),
            g.description ? h('p', { class: 'note' }, g.description) : null),
          h('section', { class: 'card' },
            h('h3', {}, `Who’s playing (${g.registered})`),
            g.players.length
              ? h('div', { class: 'people' }, g.players.map((p) => h('span', { class: 'person' }, h('span', { class: 'avatar' }, initials(p)), p)))
              : h('p', { class: 'muted', style: { margin: 0 } }, 'Nobody yet. Be the first to join.'),
            g.waitlisted ? h('p', { class: 'small muted', style: { margin: '12px 0 0' } }, `${plural(g.waitlisted, 'person', 'people')} on the waitlist, first come first served.`) : null),
          h('section', { class: 'card' },
            h('h3', {}, 'History'),
            h('ol', { class: 'timeline' }, g.events.map((e) => h('li', {}, h('div', {},
              h('b', {}, statusLabel[e.to_status] || e.to_status), e.reason ? `: ${e.reason}` : '', h('br'),
              h('span', { class: 'small' }, new Date(e.at).toLocaleString('en-US', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' })))))))),
        joinPanel(g)));
  }
  await load();
  onGameEvents(({ game }) => { if (game && game.id === id) load(); });
})();
