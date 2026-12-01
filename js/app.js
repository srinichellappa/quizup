/* Shared helpers: storage, screens, modal, Android back button, who's-on-this-phone. */
(function () {
  'use strict';
  var Store = {
    get: function (k, def) {
      try { var v = localStorage.getItem('gn.' + k); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
    },
    set: function (k, v) { try { localStorage.setItem('gn.' + k, JSON.stringify(v)); } catch (e) {} }
  };

  var screens = {};
  var current = 'home';
  function show(name) {
    document.querySelectorAll('.screen').forEach(function (s) { s.classList.remove('active'); });
    document.getElementById('screen-' + name).classList.add('active');
    var prev = current; current = name;
    if (screens[prev] && screens[prev].onHide) screens[prev].onHide();
    if (screens[name] && screens[name].onShow) screens[name].onShow();
    if (name === 'home') refreshHome();
  }

  var modalOnClose = null;
  function modal(html, onClose) {
    document.getElementById('modal-body').innerHTML = html;
    document.getElementById('modal').classList.remove('hidden');
    modalOnClose = onClose || null;
    return document.getElementById('modal-body');
  }
  function closeModal() {
    var m = document.getElementById('modal');
    if (m.classList.contains('hidden')) return false;
    m.classList.add('hidden');
    var cb = modalOnClose; modalOnClose = null;
    if (cb) cb();
    return true;
  }
  document.getElementById('modal-x').addEventListener('click', closeModal);
  document.getElementById('modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(); });

  // Called by the Android activity when the system back button is pressed.
  window.appBack = function () {
    if (closeModal()) return true;
    if (screens[current] && screens[current].onBack && screens[current].onBack()) return true;
    if (current !== 'home') { show('home'); return true; }
    return false;
  };

  document.querySelectorAll('[data-go]').forEach(function (b) {
    b.addEventListener('click', function () { if (!App.whoami()) return askWho(function () { show(b.getAttribute('data-go')); }); show(b.getAttribute('data-go')); });
  });
  document.querySelectorAll('[data-back]').forEach(function (b) {
    b.addEventListener('click', function () { show('home'); });
  });

  // ---- who's playing. The Android app is AJ & Dhaya's; the web version (no Android bridge) is for anyone. ----
  var WEB = !window.AndroidNet;
  if (WEB) {
    document.querySelector('.home-couple').style.display = 'none';
    document.querySelector('.home-sub').textContent = 'Trivia with friends';
    document.getElementById('home-foot').firstChild.textContent = 'Playing as ';
  }
  function whoami() { return Store.get('net.name', ''); }
  function setWho(n) { Store.set('net.name', n); if (App.Net) App.Net.me.name = n; refreshHome(); }
  function askWho(then) {
    var body = WEB
      ? modal('<h2>What\'s your name?</h2><p class="center muted">Friends see it on the challenges you send them.</p>' +
          '<div class="who-row"><input class="who-in" maxlength="20" placeholder="Your name" value="' + esc(whoami()) + '"><button class="btn who-ok">OK</button></div>')
      : modal('<h2>Who\'s on this phone?</h2><p class="center muted">Your name shows on your partner\'s phone during a quiz.</p>' +
          '<div class="who-pick"><button class="who-b who-a" data-n="AJ"><span class="av av-a">A</span>AJ</button>' +
          '<button class="who-b who-d" data-n="Dhaya"><span class="av av-d">D</span>Dhaya</button></div>' +
          '<p class="center muted small">Someone else? Type a name:</p><div class="who-row"><input class="who-in" maxlength="20" placeholder="Name"><button class="btn who-ok">OK</button></div>');
    function done(n) { n = String(n || '').trim().slice(0, 20); if (!n) return; setWho(n); closeModal(); if (then) then(); }
    body.querySelectorAll('[data-n]').forEach(function (b) { b.addEventListener('click', function () { done(b.getAttribute('data-n')); }); });
    body.querySelector('.who-ok').addEventListener('click', function () { done(body.querySelector('.who-in').value); });
    body.querySelector('.who-in').addEventListener('keydown', function (e) { if (e.key === 'Enter') done(this.value); });
  }
  document.getElementById('who-btn').addEventListener('click', function () { askWho(); });

  function initial(n) { return String(n || '?').trim().charAt(0).toUpperCase() || '?'; }
  /* App: gold for AJ, rose for Dhaya. Web: gold for you, violet for everyone else. */
  function avClass(n) {
    n = String(n || '').toLowerCase();
    if (WEB) return n && n === whoami().toLowerCase() ? 'av-a' : 'av-x';
    return n.indexOf('dhaya') === 0 ? 'av-d' : n === 'aj' ? 'av-a' : 'av-x';
  }
  function avatar(n, extra) { return '<span class="av ' + avClass(n) + (extra ? ' ' + extra : '') + '">' + esc(initial(n)) + '</span>'; }

  function refreshHome() {
    var h = new Date().getHours(), who = whoami();
    document.getElementById('home-hello').textContent =
      (h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + (who ? ', ' + who : '');
    document.getElementById('who-btn').textContent = who || 'Tap to choose';
    Object.keys(screens).forEach(function (k) { if (screens[k].homeSub) {
      var t = screens[k].homeSub(); var el = document.getElementById('home-' + k + '-sub'); if (t && el) el.textContent = t; } });
    if (screens.quiz && screens.quiz.rivalryHtml) document.getElementById('home-rivalry').innerHTML = screens.quiz.rivalryHtml();
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function vibrate(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }

  window.App = { web: WEB, Store: Store, show: show, modal: modal, closeModal: closeModal, screens: screens, esc: esc, vibrate: vibrate,
    shuffle: shuffle, refreshHome: refreshHome, whoami: whoami, askWho: askWho, avatar: avatar, avClass: avClass, initial: initial };
  setTimeout(function () { refreshHome(); if (!whoami()) askWho(); }, 0);
})();
