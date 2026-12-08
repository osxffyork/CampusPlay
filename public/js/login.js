// Log in: brand panel with a court drawing on the left, the form on the right.
'use strict';
(async () => {
  document.body.classList.add('auth-page');
  await renderHeader('');
  const app = document.getElementById('app');
  const err = h('p', { class: 'small', style: { color: 'var(--bad)', minHeight: '1.3em', margin: '0 0 10px' }, role: 'alert' });
  const email = h('input', { id: 'email', type: 'email', autocomplete: 'username', required: true, placeholder: 'you@campusplay.test' });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { type: 'submit', style: { width: '100%', padding: '14px' } }, 'Log in');

  const court = s('svg', { class: 'court', viewBox: '0 0 600 340', fill: 'none', stroke: '#fff', 'stroke-width': 4, 'aria-hidden': 'true' },
    s('rect', { x: 10, y: 10, width: 580, height: 320, rx: 10 }),
    s('path', { d: 'M300 10v320' }),
    s('circle', { cx: 300, cy: 170, r: 52 }),
    s('path', { d: 'M10 110h110v120H10M590 110H480v120h110' }),
    s('path', { d: 'M120 130a40 40 0 0 1 0 80M480 130a40 40 0 0 0 0 80' }));

  const demo = ['student', 'organizer', 'admin'].map((w) => h('button', { type: 'button', class: 'chip', onclick: () => { email.value = `${w}@campusplay.test`; password.focus(); } }, w[0].toUpperCase() + w.slice(1)));

  app.append(h('div', { class: 'auth' },
    h('section', { class: 'auth-art' }, court,
      h('div', { class: 'row', style: { gap: '10px' } }, logoMark(36), h('span', { class: 'brand-word', style: { color: '#fff' } }, 'CampusPlay')),
      h('div', {}, h('h1', {}, 'Pickup games that fill themselves.'),
        h('p', {}, 'Join tonight’s game in two taps. If it’s full you’re on the waitlist, and you move up automatically when someone drops out.'))),
    h('section', { class: 'auth-form' },
      h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          btn.disabled = true; err.textContent = '';
          try {
            await api('/api/auth/login', { method: 'POST', body: { email: email.value, password: password.value } });
            const next = qs('next');
            location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
          } catch (x) { err.textContent = x.message; btn.disabled = false; }
        },
      },
      h('h2', { style: { marginTop: 0 } }, 'Log in'),
      h('p', { class: 'muted' }, 'Use your CampusPlay account.'),
      h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email'), email),
      h('div', { class: 'field' }, h('label', { for: 'password' }, 'Password'), password),
      err, btn,
      h('div', { class: 'demo' }, h('p', { class: 'small muted' }, 'Demo accounts (synthetic data). Pick one, then type the demo password.'), h('div', { class: 'chips' }, demo))))));
})();
