// Runs synchronously in <head> so the saved theme is applied before the first paint
// (no flash of the wrong colours). Must stay a classic script: the CSP forbids inline scripts.
// The site must never be used over plain http: sign-in tokens would travel unencrypted, and the
// http and https sites have separate storage (a sign-in started on http can not finish on https).
// localhost and IP addresses stay as they are, for local development.
(function () {
  var host = location.hostname;
  if (location.protocol === 'http:' && host !== 'localhost' && !/^[0-9.]+$/.test(host) && host.indexOf(':') < 0) {
    location.replace('https://' + location.host + location.pathname + location.search + location.hash);
  }
})();

// ?debug=1: counts Content-Security-Policy violations in a small corner badge (docs/space/ROADMAP.md, A9). Here so
// that the listener is in place before anything else loads.
(function () {
  if (!/[?&]debug=1(&|$)/.test(location.search)) return;
  var count = 0;
  var badge = document.createElement('div');
  badge.id = 'csp-count';
  badge.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:99999;padding:2px 6px;'
    + 'font:12px monospace;background:#000;color:#fff;pointer-events:none';
  function show() { badge.textContent = 'CSP: ' + count; }
  show();
  document.addEventListener('securitypolicyviolation', function () { count++; show(); });
  document.addEventListener('DOMContentLoaded', function () { document.body.appendChild(badge); });
})();

// Built-in themes only need data-theme. For a folder theme (web/themes/<id>/) the colours and the
// stylesheet are taken from the cache that web/js/theme.js writes; theme.js then loads the theme properly.
// Keep the keys, the id pattern and the built-in ids in sync with web/js/theme.js.
(function () {
  var colors = { classic: '#de5d5d', cards: '#ece6da', blue: '#e8f1f8' };
  var root = document.documentElement;
  var theme = 'classic';
  var color = colors.classic;
  try {
    var saved = localStorage.getItem('durak.theme');
    if (saved && colors.hasOwnProperty(saved)) {
      theme = saved;
      color = colors[saved];
    } else if (saved && /^[a-z0-9-]{1,32}$/.test(saved)) {
      theme = saved;
      var cache = JSON.parse(localStorage.getItem('durak.themeCache') || 'null');
      if (cache && cache.id === saved) {
        if (/^#[0-9a-fA-F]{3,8}$/.test(cache.color)) color = cache.color;
        var vars = cache.vars || {};
        for (var name in vars) {
          if (vars.hasOwnProperty(name) && /^--[a-z0-9-]{1,40}$/.test(name) && typeof vars[name] === 'string'
              && !/url\(|[;{}<>\\]/i.test(vars[name])) {
            root.style.setProperty(name, vars[name]);
          }
        }
        // the design's fonts (theme.json "preload"; pattern as in theme.js), fetched while the stylesheet loads
        var preload = Array.isArray(cache.preload) ? cache.preload.slice(0, 4) : [];
        for (var i = 0; i < preload.length; i++) {
          if (typeof preload[i] !== 'string' || !/^\/fonts\/[a-z0-9-]{1,60}\.woff2$/.test(preload[i])) continue;
          var font = document.createElement('link');
          font.rel = 'preload';
          font.as = 'font';
          font.type = 'font/woff2';
          font.crossOrigin = 'anonymous';
          font.className = 'theme-preload';
          font.href = preload[i];
          document.head.appendChild(font);
        }
        if (typeof cache.css === 'string' && cache.css.indexOf('/themes/' + saved + '/') === 0 && cache.css.indexOf('..') < 0) {
          var link = document.createElement('link');
          link.id = 'theme-css';
          link.rel = 'stylesheet';
          link.href = cache.css;
          document.head.appendChild(link);
        }
      }
    }
  } catch (e) { /* storage blocked or cache broken: theme.js sorts it out */ }
  root.setAttribute('data-theme', theme);
  // the card back: the one of the chosen deck (Settings → Cards, "<theme id>[:<card set>]"), otherwise the design's
  // own; a folder back brings a stylesheet
  var back = theme;
  try {
    var deck = localStorage.getItem('durak.deck');
    if (deck && /^[a-z0-9-]{1,32}(:[a-z0-9-]{1,32})?$/.test(deck)) back = deck.split(':')[0];
    var backCache = JSON.parse(localStorage.getItem('durak.cardBackCss') || 'null');
    // the id is the design's, or the deck's if it has a back of its own ("space:pioneers")
    if (backCache && /^[a-z0-9-]{1,32}(:[a-z0-9-]{1,32})?$/.test(backCache.id) && backCache.id.split(':')[0] === back
        && typeof backCache.css === 'string'
        && backCache.css.indexOf('/themes/' + back + '/') === 0 && backCache.css.indexOf('..') < 0) {
      back = backCache.id;
      var backLink = document.createElement('link');
      backLink.rel = 'stylesheet';
      backLink.className = 'back-css';
      backLink.href = backCache.css;
      var themeLink = document.getElementById('theme-css');
      if (themeLink) document.head.insertBefore(backLink, themeLink);
      else document.head.appendChild(backLink);
    }
  } catch (e) { /* theme.js sorts it out */ }
  root.setAttribute('data-back', back);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', color);
})();
