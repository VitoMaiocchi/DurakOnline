// Runs synchronously in <head> so the saved theme is applied before the first paint
// (no flash of the wrong colours). Must stay a classic script: the CSP forbids inline scripts.
// Keep the key and ids in sync with web/js/theme.js.
// The site must never be used over plain http: sign-in tokens would travel unencrypted, and the
// http and https sites have separate storage (a sign-in started on http can not finish on https).
// localhost and IP addresses stay as they are, for local development.
(function () {
  var host = location.hostname;
  if (location.protocol === 'http:' && host !== 'localhost' && !/^[0-9.]+$/.test(host) && host.indexOf(':') < 0) {
    location.replace('https://' + location.host + location.pathname + location.search + location.hash);
  }
})();

(function () {
  var ids = ['classic', 'cards', 'blue'];
  var colors = { classic: '#de5d5d', cards: '#ece6da', blue: '#e8f1f8' };
  var theme = 'classic';
  try {
    var saved = localStorage.getItem('durak.theme');
    if (ids.indexOf(saved) >= 0) theme = saved;
  } catch (e) { /* storage blocked */ }
  document.documentElement.setAttribute('data-theme', theme);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', colors[theme]);
})();
