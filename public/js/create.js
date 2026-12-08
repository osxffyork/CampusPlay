// Organizer page: pick a free facility slot, then describe the game.
'use strict';
(async () => {
  const me = await renderHeader('create');
  const app = document.getElementById('app');
  if (!me || !['organizer', 'admin'].includes(me.role)) { app.append(h('div', { class: 'empty' }, 'Only organizers can create games.')); return; }

  const slotsBox = h('div', { class: 'stack' });
  const form = h('form', { class: 'card', hidden: true });
  const placeholder = h('div', { class: 'empty' }, h('b', {}, 'Choose a court time'), 'Then name the game and set the player limits.');
  let chosen = null;
  const day = h('input', { type: 'date', id: 'day', value: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(new Date()) });

  async function loadSlots() {
    try {
      const data = await api(`/api/slots?date=${day.value}&days=1&free=true`);
      slotsBox.replaceChildren(...(data.count ? [h('div', { class: 'slot-list' }, data.slots.map((s) => h('button', {
        type: 'button', class: 'slot', 'aria-pressed': String(chosen?.id === s.id),
        onclick: (e) => { slotsBox.querySelectorAll('.slot').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); pick(s); },
      }, `${fmtTime(s.starts_at)} to ${fmtTime(s.ends_at)}`, h('span', {}, `${s.facility_name}, up to ${s.capacity}`))))] : [h('div', { class: 'empty' }, h('b', {}, 'No free courts that day'), 'Pick another day, or ask an admin to add slots.')]));
    } catch (e) { showError(slotsBox, e); }
  }

  function pick(s) {
    chosen = s;
    form.hidden = false;
    placeholder.hidden = true;
    const sport = h('select', { id: 'sport', required: true }, s.sports.map((x) => h('option', { value: x }, SPORTS[x].name)));
    const title = h('input', { id: 'title', required: true, minlength: 3, maxlength: 80, placeholder: 'e.g. Thursday Night Volleyball' });
    const desc = h('textarea', { id: 'desc', rows: 2, maxlength: 500, placeholder: 'Anything players should know' });
    const skill = h('select', { id: 'skill' }, Object.entries(LEVELS).map(([x, l]) => h('option', { value: x }, l)));
    const min = h('input', { id: 'min', type: 'number', min: 2, max: s.capacity, value: 6, required: true });
    const max = h('input', { id: 'max', type: 'number', min: 2, max: s.capacity, value: Math.min(12, s.capacity), required: true });
    const dl = h('select', { id: 'dl' }, [[60, '1 hour before'], [120, '2 hours before'], [240, '4 hours before'], [1440, '1 day before']].map(([v, l]) => h('option', { value: v, selected: v === 120 }, l)));
    const publish = h('input', { type: 'checkbox', checked: true, style: { width: 'auto' } });
    const err = h('p', { role: 'alert', style: { color: 'var(--bad)' } });
    form.replaceChildren(
      h('h2', { style: { marginTop: 0 } }, `${s.facility_name}`),
      h('p', { class: 'muted' }, new Date(s.starts_at).toLocaleString('en-US', { timeZone: 'America/Toronto', dateStyle: 'full', timeStyle: 'short' })),
      h('div', { class: 'field' }, h('label', { for: 'title' }, 'Title'), title),
      h('div', { class: 'row' }, h('div', { class: 'field', style: { flex: 1 } }, h('label', { for: 'sport' }, 'Sport'), sport), h('div', { class: 'field', style: { flex: 1 } }, h('label', { for: 'skill' }, 'Level'), skill)),
      h('div', { class: 'row' }, h('div', { class: 'field', style: { flex: 1 } }, h('label', { for: 'min' }, 'Minimum players'), min), h('div', { class: 'field', style: { flex: 1 } }, h('label', { for: 'max' }, 'Maximum players'), max)),
      h('div', { class: 'field' }, h('label', { for: 'dl' }, 'Confirmation deadline'), dl, h('div', { class: 'hint' }, 'If the minimum is not reached by then, the game is cancelled and the slot is freed.')),
      h('div', { class: 'field' }, h('label', { for: 'desc' }, 'Notes'), desc),
      h('label', { class: 'row', style: { fontWeight: 500 } }, publish, 'Publish now (otherwise saved as a draft)'),
      err,
      h('button', { type: 'submit' }, 'Create game'));
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.textContent = '';
      try {
        const { game } = await api('/api/games', { method: 'POST', body: {
          slot_id: chosen.id, sport: sport.value, title: title.value, description: desc.value, skill_level: skill.value,
          min_players: Number(min.value), max_players: Number(max.value), deadline_minutes_before: Number(dl.value), publish: publish.checked,
        } });
        location.href = `/game?id=${game.id}`;
      } catch (x) { err.textContent = x.details ? `${x.message} ${x.details.map((d) => `${d.field}: ${d.problem}`).join('; ')}` : x.message; }
    };
    form.scrollIntoView({ behavior: 'smooth' });
  }

  day.addEventListener('change', loadSlots);
  app.append(h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Organize a game'), h('p', {}, 'Pick a free court time. The court is held for your game, so nobody else can book it.'))),
    h('div', { class: 'split' },
      h('div', { class: 'card stack' }, h('div', { class: 'field' }, h('label', { for: 'day' }, 'Day'), day), slotsBox),
      h('div', {}, placeholder, form)));
  loadSlots();
})();
