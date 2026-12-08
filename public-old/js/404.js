'use strict';
(async () => {
  await renderHeader('');
  document.getElementById('app').append(h('div', { class: 'empty' }, h('h1', {}, 'Page not found'), h('p', {}, h('a', { href: '/' }, 'Back to games'))));
})();
