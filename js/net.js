/* Two-phone play on the same Wi-Fi. Wraps window.AndroidNet (NetBridge.java) and draws the
   shared "Find my partner" screen used by Quiz Night (and any later two-phone games).

   Both phones announce themselves and look for each other at the same time. The phone with the
   smaller id connects straight away; the other waits a few seconds first, so they don't both dial
   at once. If the router blocks the announcements, a short game code (the end of the phone's Wi-Fi
   address) can be typed in instead. Messages are JSON objects. */
(function () {
  'use strict';
  var S = App.Store, esc = App.esc;
  var AN = window.AndroidNet || null;
  var me = { id: S.get('net.id', ''), name: S.get('net.name', '') };
  if (!me.id) { me.id = Math.random().toString(16).slice(2, 10); S.set('net.id', me.id); }

  var cur = null;   // { game, title, el, h, state: idle|search|link|paired, peer, found, ip, timers, note }

  function clearTimers() { if (cur) { cur.timers.forEach(clearTimeout); cur.timers = []; } }
  function later(fn, ms) { if (cur) cur.timers.push(setTimeout(fn, ms)); }
  function svcName(game) { return me.name.replace(/[~\s]+/g, ' ').trim().slice(0, 20) + '~' + game + '~' + me.id; }
  function parseSvc(n) {
    var p = String(n).split('~');
    return p.length < 3 ? null : { name: p[0], game: p[1], id: p[2].slice(0, 8), svc: n };
  }

  window.__netEvent = function (json) {
    var e; try { e = JSON.parse(json); } catch (x) { return; }
    if (!cur) return;
    switch (e.e) {
      case 'hosting': cur.ip = e.ip || cur.ip; render(); break;
      case 'found': {
        var f = parseSvc(e.name);
        if (!f || f.game !== cur.game || f.id === me.id) return;
        cur.found[f.id] = f; render();
        if (cur.state === 'search') {
          if (me.id < f.id) AN.join(f.svc);
          else later(function () { if (cur && cur.state === 'search' && cur.found[f.id]) AN.join(f.svc); }, 4500);
        }
        break;
      }
      case 'lost': { var g = parseSvc(e.name); if (g && cur.found[g.id]) { delete cur.found[g.id]; render(); } break; }
      case 'connected':
        if (cur.state === 'paired') return;
        cur.state = 'link'; clearTimers(); render();
        sayHello();
        later(function () { if (cur && cur.state === 'link') { AN.close(); retry('That phone didn\'t answer. Trying again…'); } }, 7000);
        break;
      case 'msg': {
        var m; try { m = JSON.parse(e.data); } catch (x) { return; }
        if (m.t === 'hello') {
          if (m.game !== cur.game) {
            send({ t: 'bye', why: 'game' }); AN.close();
            retry(esc(m.name || 'Your partner') + ' opened a different game. Ask your partner to open <b>' + esc(cur.title) + '</b>.');
            return;
          }
          if (cur.state === 'paired') return;
          sayHello();   // their hello can arrive before our own 'connected' event
          cur.state = 'paired'; clearTimers();
          cur.peer = { id: String(m.id), name: String(m.name || 'Partner').slice(0, 20) };
          AN.settle();
          var fr = S.get('net.friends', {}); fr[cur.peer.id] = cur.peer.name; S.set('net.friends', fr);
          App.vibrate(40);
          cur.h.onPeer(cur.peer);
        } else if (m.t === 'bye') {
          if (cur.state === 'paired') { var p = cur.peer; cur.state = 'idle'; AN.close(); cur.h.onClosed('left', p); }
        } else if (cur.state === 'paired') {
          cur.h.onMessage(m);
        }
        break;
      }
      case 'joinfail':
        if (cur.state === 'search') { cur.note = 'Couldn\'t reach that phone yet — still looking…'; render(); }
        break;
      case 'closed':
        if (cur.state === 'paired') { var pp = cur.peer; cur.state = 'idle'; AN.close(); cur.h.onClosed(e.reason, pp); }
        else if (cur.state === 'link') retry('Lost the connection. Trying again…');
        break;
      case 'error':
        if (cur.state === 'search') { cur.note = 'Wi-Fi problem: ' + esc(e.msg || ''); render(); }
        break;
    }
  };

  function sayHello() { if (cur.hello) return; cur.hello = true; send({ t: 'hello', v: 1, game: cur.game, id: me.id, name: me.name }); }
  function send(obj) { return AN ? AN.send(JSON.stringify(obj)) : false; }

  function search() {
    clearTimers();
    cur.state = 'search'; cur.found = {}; cur.peer = null; cur.hello = false;
    AN.close();
    cur.ip = AN.myIp() || '';
    AN.host(svcName(cur.game));
    AN.discover();
    render();
  }
  function retry(note) { if (!cur) return; cur.note = note; search(); }

  function codeOf(ip) { var p = String(ip).split('.'); return p.length === 4 ? p[3] : ''; }
  function joinCode(code) {
    code = String(code).trim();
    var ip = code;
    if (/^\d{1,3}$/.test(code)) {
      var mine = String(cur.ip || AN.myIp() || '').split('.');
      if (mine.length !== 4) { cur.note = 'This phone isn\'t on Wi-Fi.'; render(); return; }
      ip = mine.slice(0, 3).join('.') + '.' + code;
    } else if (!/^\d+\.\d+\.\d+\.\d+$/.test(code)) { cur.note = 'Type the number your friend\'s phone shows.'; render(); return; }
    if (codeOf(ip) === codeOf(cur.ip) && ip === cur.ip) { cur.note = 'That\'s this phone\'s own code!'; render(); return; }
    cur.note = 'Connecting to code ' + esc(code) + '…'; render();
    AN.joinIp(ip);
  }

  // ---------- the "Find my partner" screen ----------
  function render() {
    if (!cur || cur.state === 'paired') return;
    var el = cur.el, h = '<div class="q-card net-card">';
    if (!AN) {
      el.innerHTML = h + '<div class="big-emoji">&#x1F4F1;&#x1F4F6;&#x1F4F1;</div><h2>Two-phone game</h2>' +
        '<p class="q-intro">Install Game Night on two Android phones on the same Wi-Fi to play this together.</p></div>';
      return;
    }
    if (cur.state === 'idle') {
      h += '<div class="big-emoji">&#x1F4F1;&#x1F91D;&#x1F4F1;</div><h2>' + esc(cur.title) + '</h2>' +
        '<p class="q-intro">' + cur.intro + '</p>' +
        '<h3>Your name</h3><input class="net-name" maxlength="20" placeholder="Type your name" value="' + esc(me.name) + '">' +
        '<div class="btn-row"><button class="btn net-go">&#x1F50D; Find my partner</button></div>' +
        '<p class="net-tip">Both phones must be on the same Wi-Fi, with ' + esc(cur.title) + ' open.</p>';
    } else {
      var names = Object.keys(cur.found).map(function (k) { return cur.found[k]; });
      h += '<div class="net-radar"><i></i><i></i><span>&#x1F4F1;</span></div>' +
        (cur.state === 'link' ? '<h2>Connecting…</h2>' :
          '<h2>Looking for your partner…</h2><p class="q-intro">Ask your partner to open <b>' + esc(cur.title) + '</b> and tap <b>Find my partner</b> too.</p>') +
        (names.length ? '<div class="net-found">' + names.map(function (f) {
          return '<button class="seg net-join" data-svc="' + esc(f.svc) + '">Play with ' + esc(f.name) + '</button>'; }).join('') + '</div>' : '') +
        (cur.note ? '<p class="net-note">' + cur.note + '</p>' : '') +
        '<details class="net-code"><summary>Can\'t find each other?</summary>' +
        '<p>Your game code is <b class="net-mycode">' + esc(codeOf(cur.ip) || '?') + '</b>. Or type your friend\'s code:</p>' +
        '<div class="net-coderow"><input class="net-codein" inputmode="numeric" maxlength="15" placeholder="Code"><button class="btn net-codego">Join</button></div></details>' +
        '<div class="btn-row"><button class="btn alt net-cancel">Cancel</button></div>';
    }
    var open = el.querySelector('details.net-code') && el.querySelector('details.net-code').open;
    var typed = el.querySelector('.net-codein') ? el.querySelector('.net-codein').value : '';
    el.innerHTML = h + '</div>';
    if (open) { el.querySelector('details.net-code').open = true; el.querySelector('.net-codein').value = typed; }
  }

  function onClick(e) {
    if (!cur || cur.state === 'paired') return;
    var b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('net-go')) {
      var n = cur.el.querySelector('.net-name').value.trim();
      if (!n) { cur.el.querySelector('.net-name').focus(); cur.el.querySelector('.net-name').classList.add('shake'); return; }
      me.name = n.slice(0, 20); S.set('net.name', me.name); cur.note = '';
      search();
    } else if (b.classList.contains('net-cancel')) {
      clearTimers(); AN.close(); cur.state = 'idle'; cur.note = ''; render();
    } else if (b.classList.contains('net-join')) {
      cur.note = ''; AN.join(b.getAttribute('data-svc'));
    } else if (b.classList.contains('net-codego')) {
      joinCode(cur.el.querySelector('.net-codein').value);
    }
  }

  App.Net = {
    available: !!AN,
    me: me,
    /* Show the Find-my-friend screen in el. h = { onPeer(peer), onMessage(msg), onClosed(reason, peer) } */
    lobby: function (el, game, title, intro, h, autostart) {
      if (cur && cur.el !== el) App.Net.leave();
      if (!cur) {
        cur = { game: game, title: title, intro: intro, el: el, h: h, state: 'idle', peer: null, found: {}, ip: '', timers: [], note: '' };
        el.addEventListener('click', onClick);
      } else { cur.h = h; if (cur.state === 'paired' && AN) AN.close(); }
      if (autostart && AN && me.name) { cur.note = ''; search(); } else { cur.state = 'idle'; render(); }
    },
    send: send,
    peer: function () { return cur && cur.state === 'paired' ? cur.peer : null; },
    /* The phone with the smaller id leads when a game needs one phone to decide something. */
    leader: function () { return !!(cur && cur.peer && me.id < cur.peer.id); },
    leave: function () {
      if (!cur) return;
      clearTimers();
      if (cur.state === 'paired') send({ t: 'bye' });
      if (AN) AN.close();
      cur.el.removeEventListener('click', onClick);
      cur = null;
    }
  };
})();
