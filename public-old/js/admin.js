// Admin page: stats, verify students, add facility slots, run the deadline job on demand.
'use strict';
(async () => {
  const me = await renderHeader('admin');
  const app = document.getElementById('app');
  if (!me || me.role !== 'admin') { app.append(h('div', { class: 'empty' }, 'Admins only.')); return; }

  const stats = h('div', { class: 'kpis' });
  const users = h('tbody');
  const search = h('input', { placeholder: 'Search name, e-mail or student id', type: 'search' });
  const onlyUnverified = h('input', { type: 'checkbox', checked: true, style: { width: 'auto' } });
  const tickOut = h('pre', { class: 'small', style: { whiteSpace: 'pre-wrap', margin: '.5rem 0 0' } });

  const kpi = (label, value) => h('div', { class: 'card kpi' }, h('div', { class: 'value' }, value ?? 0), h('div', { class: 'label' }, label));
  async function loadStats() {
    const s = await api('/api/admin/stats');
    stats.replaceChildren(kpi('Users', s.users.total), kpi('Verified', s.users.verified), kpi('Open games', s.games.OPEN), kpi('Confirmed games', s.games.CONFIRMED), kpi('Registered players', s.registrations.REGISTERED), kpi('Waitlisted', s.registrations.WAITLISTED));
  }
  async function loadUsers() {
    const p = new URLSearchParams({ limit: 25 });
    if (search.value) p.set('q', search.value);
    if (onlyUnverified.checked) p.set('verified', 'false');
    const { rows, total } = await api(`/api/admin/users?${p}`);
    users.replaceChildren(...rows.map((u) => h('tr', {},
      h('td', {}, u.name), h('td', { class: 'small' }, u.email), h('td', { class: 'small tabular' }, u.student_id), h('td', {}, u.role),
      h('td', {}, u.verified ? h('span', { class: 'pill CONFIRMED' }, 'verified') : h('span', { class: 'pill WAITLISTED' }, 'unverified')),
      h('td', {}, h('button', { class: u.verified ? 'secondary' : '', onclick: async () => {
        try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { verified: !u.verified } }); toast(`${u.name} ${u.verified ? 'unverified' : 'verified'}.`, 'ok'); loadUsers(); loadStats(); } catch (e) { toast(e.message, 'error'); }
      } }, u.verified ? 'Unverify' : 'Verify')))),
    h('tr', {}, h('td', { colspan: 6, class: 'muted small' }, `${total} matching user(s)${total > 25 ? ', showing 25' : ''}`)));
  }

  const facSel = h('select', { id: 'fac' });
  const slotDate = h('input', { type: 'date', id: 'sdate' });
  const slotTimes = h('input', { id: 'stimes', value: '18:00, 20:00' });
  const weeks = h('input', { type: 'number', id: 'weeks', min: 1, max: 12, value: 1 });
  const { facilities } = await api('/api/facilities');
  facSel.append(...facilities.map((f) => h('option', { value: f.id }, `${f.name} (${f.sports.join(', ')})`)));

  app.append(
    h('h1', {}, 'Admin'), stats,
    h('div', { class: 'split', style: { marginTop: '1.25rem' } },
      h('div', { class: 'card' },
        h('h2', { style: { marginTop: 0 } }, 'Student verification'),
        h('p', { class: 'muted small' }, 'Only verified students can join or organize games. (Real university sign-on is not available to students, so an admin verifies against the class list.)'),
        h('div', { class: 'row', style: { marginBottom: '.5rem' } }, h('div', { style: { flex: 1 } }, search), h('label', { class: 'row', style: { fontWeight: 500, margin: 0 } }, onlyUnverified, 'Unverified only')),
        h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'E-mail', 'Student id', 'Role', 'Status', ''].map((t) => h('th', {}, t)))), users))),
      h('div', { class: 'stack' },
        h('form', { class: 'card', onsubmit: async (e) => {
          e.preventDefault();
          try {
            const r = await api('/api/admin/slots', { method: 'POST', body: { facility_id: Number(facSel.value), date: slotDate.value, times: slotTimes.value.split(',').map((s) => s.trim()).filter(Boolean), weeks: Number(weeks.value) } });
            toast(`Created ${r.created} slot(s)${r.skipped ? `, ${r.skipped} already existed` : ''}.`, 'ok'); loadStats();
          } catch (x) { toast(x.details ? x.details.map((d) => `${d.field}: ${d.problem}`).join('; ') : x.message, 'error'); }
        } },
        h('h2', { style: { marginTop: 0 } }, 'Add court slots'),
        h('div', { class: 'field' }, h('label', { for: 'fac' }, 'Facility'), facSel),
        h('div', { class: 'field' }, h('label', { for: 'sdate' }, 'First date'), slotDate),
        h('div', { class: 'field' }, h('label', { for: 'stimes' }, 'Start times (HH:MM, comma separated)'), slotTimes, h('div', { class: 'hint' }, 'Each slot is 2 hours.')),
        h('div', { class: 'field' }, h('label', { for: 'weeks' }, 'Repeat weekly for'), weeks),
        h('button', { type: 'submit' }, 'Create slots')),
        h('div', { class: 'card' },
          h('h2', { style: { marginTop: 0 } }, 'Deadline job'),
          h('p', { class: 'muted small' }, 'Runs automatically every minute. Run it now to confirm, cancel or complete any game whose time has come.'),
          h('button', { class: 'secondary', onclick: async () => {
            const r = await api('/api/admin/tick', { method: 'POST' });
            tickOut.textContent = `Confirmed: ${r.confirmed.join(', ') || '—'}\nCancelled: ${r.cancelled.join(', ') || '—'}\nCompleted: ${r.completed.join(', ') || '—'}`;
            loadStats();
          } }, 'Run deadline check now'), tickOut))));

  search.addEventListener('input', () => { clearTimeout(search.t); search.t = setTimeout(loadUsers, 250); });
  onlyUnverified.addEventListener('change', loadUsers);
  await Promise.all([loadStats(), loadUsers()]);
})();
