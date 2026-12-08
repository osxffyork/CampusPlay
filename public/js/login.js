// Login page.
'use strict';
(async () => {
  await renderHeader('');
  const app = document.getElementById('app');
  const err = h('p', { class: 'small', style: { color: 'var(--bad)', minHeight: '1.2em' }, role: 'alert' });
  const email = h('input', { id: 'email', type: 'email', autocomplete: 'username', required: true });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const btn = h('button', { type: 'submit', style: { width: '100%', justifyContent: 'center' } }, 'Log in');
  const fill = (who) => { email.value = `${who}@campusplay.test`; password.focus(); };

  app.append(h('div', { style: { maxWidth: '420px', margin: '2rem auto' } },
    h('h1', {}, 'Log in'),
    h('form', {
      class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true; err.textContent = '';
        try {
          await api('/api/auth/login', { method: 'POST', body: { email: email.value, password: password.value } });
          const next = qs('next');
          location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
        } catch (x) { err.textContent = x.message; btn.disabled = false; }
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'email' }, 'E-mail'), email),
    h('div', { class: 'field' }, h('label', { for: 'password' }, 'Password'), password),
    err, btn),
    h('div', { class: 'card small', style: { marginTop: '1rem' } },
      h('strong', {}, 'Demo accounts '), h('span', { class: 'muted' }, '(synthetic data; password from the README)'),
      h('div', { class: 'chips', style: { marginTop: '.5rem' } },
        ['student', 'organizer', 'admin', 'unverified'].map((w) => h('button', { type: 'button', class: 'chip', onclick: () => fill(w) }, w))))));
})();
