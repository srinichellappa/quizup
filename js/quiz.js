/* Quiz Night: two players, same questions, on two phones on the same Wi-Fi (QuizUp-style).
   - Live: both play at the same time, question by question, and see each other's answers.
   - Challenge: play a round now; next time the phones meet on the Wi-Fi it is sent, the other
     person plays the same questions whenever they like, and the winner is shown on both phones.
   - Practice: a solo round, nothing sent.
   10 questions a round, 20 seconds each. A right answer scores 10 points plus up to 10 for speed;
   the last question counts double. */
(function () {
  'use strict';
  var S = App.Store, esc = App.esc, Q_TIME = 20, PER_ROUND = 10;
  var root = document.getElementById('quiz-body'), tag = document.getElementById('quiz-tag');
  root.innerHTML = '<div id="qn-net"></div><div id="qn-home"></div><div id="qn-play" style="display:none"></div>' +
    '<div id="qn-pause" class="pause hidden"><div class="pause-in"><div class="pause-ic">&#x23F8;</div><h2>Paused</h2><p id="qn-pause-by"></p>' +
    '<div class="btn-row"><button class="btn big qn-resume">&#x25B6; Resume</button></div><div class="btn-row tight"><button class="link qn-quit">End this game</button></div></div></div>';
  var screenEl = document.getElementById('screen-quiz'), pauseEl = document.getElementById('qn-pause');
  var netEl = document.getElementById('qn-net'), homeEl = document.getElementById('qn-home'), playEl = document.getElementById('qn-play');
  var peer = null, invite = null, play = null;
  // On the web (no Android bridge) there is no live play; challenges travel as links instead.
  var WEB = App.web, NOTAG = WEB ? 'Challenge by link' : 'Two phones';

  // ---------------------------------------------------------------- categories
  var CATS = [
    { id: 'friends', name: 'FRIENDS', icon: '&#x2615;', c1: '#f6c453', c2: '#d9822b' },
    { id: 'lotr', name: 'Lord of the Rings', icon: '&#x1F48D;', c1: '#d8b35a', c2: '#6b5320' },
    { id: 'starwars', name: 'Star Wars', icon: '&#x2728;', c1: '#5b8cff', c2: '#1b2a6b' },
    { id: 'hp', name: 'Harry Potter', icon: '&#x26A1;', c1: '#b5384b', c2: '#5a1622' },
    { id: 'gk', name: 'General Knowledge', icon: '&#x1F9E0;', c1: '#38c4a7', c2: '#14665a' },
    { id: 'science', name: 'Science', icon: '&#x1F52C;', c1: '#7bd389', c2: '#2c7a43' },
    { id: 'space', name: 'Space', icon: '&#x1FA90;', c1: '#9a7bff', c2: '#3a2580' },
    { id: 'tbbt', name: 'The Big Bang Theory', icon: '&#x269B;&#xFE0F;', c1: '#ff8a5c', c2: '#a8392a' },
    { id: 'ps', name: 'Ponniyin Selvan', icon: '&#x1F405;', c1: '#d08a3a', c2: '#5c1d12' },
    { id: 'psx', name: 'Ponniyin Selvan: Expert', icon: '&#x2694;&#xFE0F;', c1: '#8a1c2b', c2: '#2a0a10' },
    { id: 'velpari', name: 'Velpari: Expert', icon: '&#x1F3F9;', c1: '#3f8a4e', c2: '#10301a' },
    { id: 'mixed', name: 'Mixed', icon: '&#x1F3B2;', c1: '#ff6f91', c2: '#7a2b5c' }
  ];
  function catById(id) { for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i]; return CATS[CATS.length - 1]; }
  function bank(id) { return (window.QN && window.QN[id]) || []; }
  function catStyle(c) { return 'style="--c1:' + c.c1 + ';--c2:' + c.c2 + '"'; }

  // A question is { k, cat, q, opts[4], a } — options shuffled once when the round is built,
  // so both phones see exactly the same thing.
  function makeQ(cat, row) {
    var opts = App.shuffle(row.slice(1, 5));
    return { k: cat + '|' + row[0], cat: cat, q: row[0], opts: opts, a: opts.indexOf(row[1]) };
  }
  function seenMap() { return S.get('quiz.seen', {}); }
  function markSeen(qs) {
    var m = seenMap(), t = Date.now();
    qs.forEach(function (q, i) { if (q.k) m[q.k] = t + i; });
    S.set('quiz.seen', m);
  }
  // never-seen questions first (random order), then the ones seen longest ago
  function pick(rows, cat, n, m) {
    var fresh = App.shuffle(rows.filter(function (r) { return !m[cat + '|' + r[0]]; }));
    var old = rows.filter(function (r) { return m[cat + '|' + r[0]]; }).sort(function (a, b) { return m[cat + '|' + a[0]] - m[cat + '|' + b[0]]; });
    return fresh.concat(old).slice(0, n).map(function (r) { return makeQ(cat, r); });
  }
  function buildRound(catId) {
    var m = seenMap(), qs;
    if (catId === 'mixed') {
      // a spread across all eight categories: a few from each, then shuffled
      var ids = App.shuffle(CATS.filter(function (c) { return c.id !== 'mixed'; }).map(function (c) { return c.id; }));
      qs = [];
      ids.forEach(function (id, i) { qs = qs.concat(pick(bank(id), id, i < PER_ROUND % ids.length ? 2 : 1, m)); });
      qs = App.shuffle(qs).slice(0, PER_ROUND);
    } else qs = pick(bank(catId), catId, PER_ROUND, m);
    return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), cat: catId, qs: qs };
  }
  function points(ok, msLeft, i, n) {
    if (!ok) return 0;
    var p = 10 + Math.round(10 * Math.max(0, msLeft) / (Q_TIME * 1000));
    return i === n - 1 ? p * 2 : p;
  }
  function sum(a) { return a.reduce(function (s, x) { return s + (x || 0); }, 0); }
  function myName() { return App.Net.me.name || App.whoami() || 'You'; }

  // ---------------------------------------------------------------- saved games
  // { id, cat, qs, live, from:{id,name}, to:{id,name}|null, res:{ [playerId]: {name, pts, ans, p, at} }, at, seen }
  function all() { return S.get('quiz.list', []); }
  function save(list) { S.set('quiz.list', list.slice(0, 200)); }
  function upsert(d) { var l = all().filter(function (x) { return x.id !== d.id; }); l.unshift(d); save(l); }
  function other(d) { var me = App.Net.me.id; return d.from.id === me ? d.to : d.from; }
  function done(d) { return d.to && d.res[d.from.id] && d.res[d.to.id]; }
  function verdict(d) {
    var me = App.Net.me.id, o = other(d), a = d.res[me].pts, b = d.res[o.id].pts;
    return { me: a, them: b, who: a > b ? 'me' : b > a ? 'them' : 'draw', name: o.name, score: Math.max(a, b) + '–' + Math.min(a, b) };
  }

  // Head-to-head record from every finished game (live and challenge).
  function record() {
    var r = { me: 0, them: 0, draw: 0, name: '', cats: {}, games: 0 };
    all().forEach(function (d) {
      if (d.practice || !done(d)) return;
      var v = verdict(d); r.name = r.name || v.name; r.games++;
      r[v.who]++;
      var c = r.cats[d.cat] || (r.cats[d.cat] = { me: 0, them: 0, draw: 0 }); c[v.who]++;
    });
    return r;
  }
  function rivalryHtml() {
    var r = record(), me = myName();
    if (!r.games) return '<div class="rival empty">Your head-to-head record will show here after your first quiz.</div>';
    if (WEB) return '<div class="rival"><div class="rv-side">' + App.avatar(me) + '<b>' + r.me + '</b></div>' +
      '<div class="rv-mid"><small>Your challenges</small><span>' + r.me + ' won · ' + r.them + ' lost</span>' + (r.draw ? '<small>' + r.draw + ' drawn</small>' : '') + '</div>' +
      '<div class="rv-side"><b>' + r.games + '</b><small class="muted">played</small></div></div>';
    var lead = r.me > r.them ? esc(me) + ' leads' : r.them > r.me ? esc(r.name) + ' leads' : 'All square';
    return '<div class="rival"><div class="rv-side">' + App.avatar(me) + '<b>' + r.me + '</b></div>' +
      '<div class="rv-mid"><small>Head to head</small><span>' + lead + '</span>' + (r.draw ? '<small>' + r.draw + ' draw' + (r.draw > 1 ? 's' : '') + '</small>' : '') + '</div>' +
      '<div class="rv-side"><b>' + r.them + '</b>' + App.avatar(r.name) + '</div></div>';
  }

  // ---------------------------------------------------------------- syncing with the partner's phone
  function syncOut() {
    if (!peer) return;
    var l = all(), me = App.Net.me.id, changed = false;
    l.forEach(function (d) {
      if (!d.live && !d.practice && d.from.id === me && !d.to) { d.to = { id: peer.id, name: peer.name }; changed = true; }
    });
    if (changed) save(l);
    var mine = l.filter(function (d) { return !d.practice && d.to && (d.to.id === peer.id || d.from.id === peer.id); });
    App.Net.send({ t: 'sync', list: mine });
  }
  function syncIn(list) {
    var l = all(), me = App.Net.me.id, news = [], results = [], changed = false;
    (list || []).forEach(function (d) {
      if (!d || !d.id || !d.from || !d.to || (d.to.id !== me && d.from.id !== me)) return;
      var mine = null; l.forEach(function (x) { if (x.id === d.id) mine = x; });
      if (!mine) {
        d.seen = false; l.unshift(d); changed = true;
        if (!d.res[me]) news.push(d); else if (done(d)) results.push(d);
        return;
      }
      var before = done(mine);
      Object.keys(d.res || {}).forEach(function (pid) { if (!mine.res[pid]) { mine.res[pid] = d.res[pid]; changed = true; } });
      if (!mine.to) { mine.to = d.to; changed = true; }
      if (!before && done(mine)) { mine.seen = false; results.push(mine); }
    });
    if (changed) save(l);
    if (news.length || results.length) {
      var h = '';
      news.forEach(function (d) { h += '<p>&#x1F3AF; <b>' + esc(d.from.name) + '</b> challenged you to <b>' + catById(d.cat).name + '</b>.</p>'; });
      results.forEach(function (d) {
        var v = verdict(d);
        h += '<p>&#x1F3C1; <b>' + catById(d.cat).name + '</b>: ' + (v.who === 'me' ? 'you won' : v.who === 'them' ? esc(v.name) + ' won' : 'a draw') + ' ' + v.score + '.</p>';
      });
      if (!play) App.modal('<h2>Quiz Night news</h2>' + h);
      App.vibrate(60);
    }
    if (!play) renderHome();
  }

  // ---------------------------------------------------------------- connection
  function connect(auto) {
    peer = null; invite = null;
    if (WEB) {
      netEl.innerHTML = '<div class="card net-card"><div class="big-emoji">&#x1F517;</div><h2>Challenge a friend</h2>' +
        '<p class="q-intro">Play a round, then send the link. Your friend plays the same 10 questions and sends their result back. Open it and the winner shows here.</p></div>';
      return;
    }
    App.Net.lobby(netEl, 'quiz', 'Quiz Night',
      'Connect to your partner\'s phone to play live, or to swap challenges you each play in your own time.',
      { onPeer: onPeer, onMessage: onMessage, onClosed: onClosed }, auto);
  }
  function onPeer(p) { peer = p; tag.textContent = 'Connected'; renderNet(); syncOut(); }
  function onClosed(reason, p) {
    var who = esc((p && p.name) || 'Your partner');
    peer = null; invite = null; tag.textContent = NOTAG;
    if (play && play.live) { stopTimers(); play = null; backHome(); App.modal('<h2>Quiz stopped</h2><p class="center">The connection was lost, so the live quiz ended.</p>'); }
    connect(false);
    netEl.insertAdjacentHTML('afterbegin', '<div class="qn-banner">' + (reason === 'left' ? who + ' disconnected.' : 'Lost the connection to ' + who + '.') + '</div>');
  }
  function renderNet() {
    if (!peer) return;
    var h = '<div class="card qn-paired"><div class="qn-peer">' + App.avatar(myName()) + '<span class="qn-link"><i></i><i></i><i></i></span>' + App.avatar(peer.name) +
      '</div><p class="qn-pt">Connected to <b>' + esc(peer.name) + '</b></p>';
    if (invite && invite.dir === 'out') {
      h += '<p class="muted center">Waiting for ' + esc(peer.name) + ' to accept <b>' + catById(invite.round.cat).name + '</b>&hellip;</p>' +
        '<div class="btn-row"><button class="btn alt qn-cancel">Cancel</button></div>';
    } else if (invite && invite.dir === 'in') {
      var c = catById(invite.round.cat);
      h += '<div class="qn-invite" ' + catStyle(c) + '><div class="qn-inv-ic">' + c.icon + '</div><div><b>' + esc(peer.name) + '</b> wants to play<br><span>' + c.name + '</span></div></div>' +
        '<div class="btn-row"><button class="btn qn-accept">Let\'s play</button><button class="btn alt qn-decline">Not now</button></div>';
    } else {
      h += '<div class="btn-row"><button class="btn big qn-live">&#x26A1; Play live</button></div><div class="btn-row tight"><button class="link qn-disc">Disconnect</button></div>';
    }
    netEl.innerHTML = h + '</div>';
  }

  function onMessage(m) {
    if (m.t === 'sync') { syncIn(m.list); return; }
    if (m.t === 'invite') {
      if (play) { App.Net.send({ t: 'decline', id: m.round.id, busy: true }); return; }
      if (invite && invite.dir === 'out') { if (App.Net.leader()) return; invite = null; }   // both asked at once: leader wins
      invite = { dir: 'in', round: m.round }; App.vibrate([40, 60, 40]);
      backHome(); return;
    }
    if (m.t === 'cancel') { if (invite && invite.dir === 'in' && invite.round.id === m.id) { invite = null; renderNet(); } return; }
    if (m.t === 'decline') {
      if (invite && invite.dir === 'out' && invite.round.id === m.id) {
        invite = null; renderNet();
        App.modal('<h2>Maybe later</h2><p class="center">' + esc(peer.name) + (m.busy ? ' is in the middle of a game.' : ' said not now.') + '</p>');
      }
      return;
    }
    if (m.t === 'accept') { if (invite && invite.dir === 'out' && invite.round.id === m.id) { var r = invite.round; invite = null; startRound(r, 'live', true); } return; }
    if (!play || play.mode !== 'live') return;
    if (m.t === 'lq') { if (!play.driver) showQuestion(m.i | 0); }
    else if (m.t === 'la') { peerAnswer(m.i | 0, m.c | 0, m.p | 0); }
    else if (m.t === 'lend') { if (!play.driver) { play.paused = null; finishLive(); } }
    else if (m.t === 'lpause') pause(peer ? peer.name : 'Your partner', true);
    else if (m.t === 'lresume') resume(true);
    else if (m.t === 'lquit') quitGame(true);
  }

  // ---------------------------------------------------------------- category picker
  function pickCategory(title, cb) {
    var m = seenMap();
    var body = App.modal('<h2>' + title + '</h2><div class="cat-grid">' + CATS.map(function (c) {
      var rows = c.id === 'mixed' ? null : bank(c.id), left = rows ? rows.filter(function (r) { return !m[c.id + '|' + r[0]]; }).length : 0;
      return '<button class="cat" data-cat="' + c.id + '" ' + catStyle(c) + '><span class="cat-ic">' + c.icon + '</span><b>' + c.name + '</b>' +
        '<small>' + (rows ? left + ' new of ' + rows.length : 'A bit of everything') + '</small></button>';
    }).join('') + '</div><p class="muted center small">' + PER_ROUND + ' questions · ' + Q_TIME + ' seconds each · faster scores more · last question counts double</p>');
    body.querySelectorAll('[data-cat]').forEach(function (b) {
      b.addEventListener('click', function () { App.closeModal(); cb(b.getAttribute('data-cat')); });
    });
  }

  // ---------------------------------------------------------------- playing a round
  // mode: 'live' | 'challenge-new' | 'challenge-answer' | 'practice'
  function startRound(round, mode, driver, d) {
    markSeen(round.qs);
    screenEl.classList.add('playing');
    play = { round: round, mode: mode, driver: !!driver, d: d || null, i: -1, mine: [], minePts: [], theirs: [], theirsPts: [], answered: false };
    netEl.style.display = 'none'; homeEl.style.display = 'none'; playEl.style.display = '';
    tag.textContent = catById(round.cat).name;
    if (mode !== 'live' || driver) countdown(function () { showQuestion(0); });
    else playEl.innerHTML = '<div class="card center"><div class="spin"></div><h2>Get ready&hellip;</h2></div>';
  }
  function stopTimers() { if (play) { clearTimeout(play.timer); clearInterval(play.tick); play.pend = null; } }
  // One pending step (next question, reveal, countdown tick). Frozen while the game is paused.
  function later(fn, ms) {
    clearTimeout(play.timer);
    if (play.paused) { play.pend = { fn: fn, left: ms }; return; }
    var me = play;
    play.pend = { fn: fn, due: Date.now() + ms };
    play.timer = setTimeout(function () { if (play !== me) return; play.pend = null; fn(); }, ms);
  }
  function cancel() { if (play) { clearTimeout(play.timer); play.pend = null; } }

  // ---------------------------------------------------------------- pause (blanks the screen; in a live game it pauses both phones)
  function pause(byName, fromPeer) {
    if (!play || play.paused) return;
    play.paused = { at: Date.now(), by: byName };
    if (play.pend && play.pend.due) { clearTimeout(play.timer); play.pend.left = Math.max(0, play.pend.due - Date.now()); delete play.pend.due; }
    if (play.mode === 'live' && !fromPeer) App.Net.send({ t: 'lpause' });
    document.getElementById('qn-pause-by').innerHTML = byName === myName() ? 'Nothing is showing until you resume. The clock has stopped.'
      : '<b>' + esc(byName) + '</b> paused the game.';
    pauseEl.querySelector('.qn-quit').textContent = play.mode === 'challenge-answer' ? 'End now (your answers so far count)'
      : play.mode === 'live' ? 'End the game for both of us' : 'End this game';
    pauseEl.classList.remove('hidden');
  }
  function resume(fromPeer) {
    if (!play || !play.paused) return;
    var dur = Date.now() - play.paused.at;
    play.paused = null;
    if (play.t0) play.t0 += dur;
    if (play.mode === 'live' && !fromPeer) App.Net.send({ t: 'lresume' });
    pauseEl.classList.add('hidden');
    if (play.pend) { var p = play.pend; play.pend = null; later(p.fn, p.left); }
  }
  function quitGame(fromPeer) {
    if (!play) return;
    var p = play;
    pauseEl.classList.add('hidden');
    if (p.mode === 'live') {
      if (!fromPeer) App.Net.send({ t: 'lquit' });
      stopTimers(); play = null; backHome();
      if (fromPeer) App.modal('<h2>Game ended</h2><p class="center">' + esc(peer ? peer.name : 'Your partner') + ' ended the live game. It won\'t count.</p>');
    } else if (p.mode === 'challenge-answer') {
      p.paused = null; finishSolo();   // a challenge you've started counts with the answers given so far
    } else { stopTimers(); play = null; backHome(); }
  }
  window.appPaused = function () { if (play && App.screens.quiz.visible) pause(myName()); };
  document.addEventListener('visibilitychange', function () { if (document.hidden) window.appPaused(); });
  function countdown(next) {
    var n = 3, c = catById(play.round.cat);
    (function tick() {
      if (!play) return;
      playEl.innerHTML = '<div class="count" ' + catStyle(c) + '><div class="count-ic">' + c.icon + '</div><div class="count-cat">' + c.name + '</div>' +
        (play.mode === 'live' ? '<div class="count-vs">' + App.avatar(myName()) + '<span>vs</span>' + App.avatar(peer ? peer.name : '') + '</div>' : '') +
        '<div class="count-n" key="' + n + '">' + n + '</div></div>';
      later(n-- > 1 ? tick : next, 850);
    })();
  }
  function scoreBar() {
    var n = play.round.qs.length, live = play.mode === 'live';
    var pips = ''; for (var k = 0; k < n; k++) {
      var cls = k === play.i ? 'now' : play.mine[k] === undefined ? '' : play.mine[k] === play.round.qs[k].a ? 'ok' : 'no';
      pips += '<i class="' + cls + (k === n - 1 ? ' x2' : '') + '"></i>';
    }
    return '<div class="sb"><div class="sb-p">' + App.avatar(myName()) + '<div><small>' + esc(myName()) + '</small><b id="sb-me">' + sum(play.minePts) + '</b></div></div>' +
      '<div class="sb-mid"><small>Question</small><b>' + (play.i + 1) + '<span>/' + n + '</span></b></div>' +
      (live ? '<div class="sb-p r"><div><small>' + esc(peer ? peer.name : '') + '</small><b id="sb-them">' + sum(play.theirsPts) + '</b></div>' + App.avatar(peer ? peer.name : '') + '</div>'
            : '<div class="sb-p r"><div><small>' + (play.mode === 'practice' ? 'Practice' : 'Challenge') + '</small><b>&nbsp;</b></div></div>') +
      '</div><div class="pips">' + pips + '</div>';
  }
  function showQuestion(i) {
    if (!play) return;
    stopTimers();
    var q = play.round.qs[i]; if (!q) return;
    var n = play.round.qs.length, last = i === n - 1, qc = catById(q.cat);
    play.i = i; play.answered = false; play.revealed = false; play.t0 = play.paused ? play.paused.at : Date.now();
    if (play.mode === 'live' && play.driver) App.Net.send({ t: 'lq', i: i });
    playEl.innerHTML = scoreBar() +
      '<div class="qcard" ' + catStyle(qc) + '>' +
        '<div class="qc-top"><span class="qc-cat">' + qc.icon + ' ' + qc.name + '</span>' + (last ? '<span class="qc-x2">Double points</span>' : '') + '</div>' +
        '<div class="qc-q">' + esc(q.q) + '</div>' +
        '<div class="timer"><i id="qn-bar"></i></div>' +
      '</div>' +
      '<div class="opts">' + q.opts.map(function (o, k) {
        return '<button class="opt" data-o="' + k + '"><span class="opt-l">' + 'ABCD'.charAt(k) + '</span><span class="opt-t">' + esc(o) + '</span><span class="opt-b"></span></button>'; }).join('') + '</div>' +
      '<div class="after" id="qn-after"></div>';
    var bar = document.getElementById('qn-bar'), me = play;
    play.tick = setInterval(function () {
      if (play !== me || me.i !== i) { clearInterval(me.tick); return; }
      if (play.paused) return;
      var left = Q_TIME * 1000 - (Date.now() - play.t0);
      bar.style.width = Math.max(0, 100 * left / (Q_TIME * 1000)) + '%';
      if (left < 5000) bar.classList.add('low');
      if (left <= 0) { clearInterval(play.tick); if (!play.answered) answer(-1); }
    }, 100);
  }
  function answer(k) {
    if (!play || play.answered || play.paused) return;
    play.answered = true;
    var n = play.round.qs.length, q = play.round.qs[play.i], ok = k === q.a, pts = points(ok, Q_TIME * 1000 - (Date.now() - play.t0), play.i, n);
    play.mine[play.i] = k; play.minePts[play.i] = pts;
    App.vibrate(ok ? 25 : [60, 40, 60]);
    if (play.mode === 'live') App.Net.send({ t: 'la', i: play.i, c: k, p: pts });
    markOptions();
    var meEl = document.getElementById('sb-me'); if (meEl) meEl.textContent = sum(play.minePts);
    document.getElementById('qn-after').innerHTML = '<div class="verdict ' + (ok ? 'ok' : 'no') + '">' + (ok ? 'Correct · +' + pts : k < 0 ? 'Time\'s up' : 'Not quite') + '</div>' +
      (play.mode === 'live' ? '<p class="muted center" id="qn-wait">' + (play.theirs[play.i] === undefined ? 'Waiting for ' + esc(peer ? peer.name : '') + '&hellip;' : '') + '</p>' : '');
    if (play.mode === 'live') maybeReveal();
    else { clearInterval(play.tick); later(nextSolo, ok ? 1300 : 2100); }
  }
  function markOptions() {
    var q = play.round.qs[play.i], mine = play.mine[play.i], theirs = play.theirs[play.i];
    var showThem = play.mode === 'live' && theirs !== undefined && play.answered;
    playEl.querySelectorAll('.opt').forEach(function (b) {
      var k = +b.getAttribute('data-o');
      b.disabled = true;
      b.classList.toggle('right', k === q.a);
      b.classList.toggle('wrong', k === mine && k !== q.a);
      b.classList.toggle('dim', k !== q.a && k !== mine && !(showThem && k === theirs));
      b.querySelector('.opt-b').innerHTML = (k === mine ? App.avatar(myName(), 'sm') : '') + (showThem && k === theirs ? App.avatar(peer ? peer.name : '', 'sm') : '');
    });
  }
  function nextSolo() { if (play.i < play.round.qs.length - 1) showQuestion(play.i + 1); else finishSolo(); }

  // live
  function peerAnswer(i, c, p) {
    if (!play || play.mode !== 'live') return;
    play.theirs[i] = c; play.theirsPts[i] = p;
    if (i === play.i) { var w = document.getElementById('qn-wait'); if (w) w.innerHTML = ''; if (play.answered) markOptions(); maybeReveal(); }
  }
  function maybeReveal() {
    if (!play.answered || play.revealed) return;
    if (play.theirs[play.i] === undefined) {
      // don't wait forever if their answer never comes
      later(function () { if (play && !play.revealed) reveal(); }, Math.max(1500, Q_TIME * 1000 - ((play.paused ? play.paused.at : Date.now()) - play.t0) + 3000));
      return;
    }
    reveal();
  }
  function reveal() {
    play.revealed = true; clearInterval(play.tick); cancel();
    markOptions();
    var th = play.theirs[play.i], q = play.round.qs[play.i], nm = esc(peer ? peer.name : 'Partner');
    var w = document.getElementById('qn-wait');
    var iGotIt = play.mine[play.i] === q.a;
    if (w) w.innerHTML = th === undefined ? nm + ' didn\'t answer'
      : th === q.a ? nm + (iGotIt ? ' got it too' : ' got it right') + ' · +' + play.theirsPts[play.i]
      : nm + (th < 0 ? ' ran out of time' : iGotIt ? ' got it wrong' : ' got it wrong too');
    var t = document.getElementById('sb-them'); if (t) t.textContent = sum(play.theirsPts);
    if (play.driver) later(function () {
      if (!play) return;
      if (play.i < play.round.qs.length - 1) showQuestion(play.i + 1);
      else { App.Net.send({ t: 'lend' }); finishLive(); }
    }, 2800);
  }
  function fill(a) { var o = []; for (var i = 0; i < play.round.qs.length; i++) o.push(a[i] === undefined ? -1 : a[i]); return o; }
  function finishLive() {
    stopTimers();
    var me = App.Net.me, r = play.round;
    var d = { id: r.id, cat: r.cat, qs: r.qs, live: true, at: Date.now(), seen: true,
      from: { id: me.id, name: myName() }, to: { id: peer.id, name: peer.name }, res: {} };
    d.res[me.id] = { name: myName(), pts: sum(play.minePts), ans: fill(play.mine), p: fill(play.minePts), at: Date.now() };
    d.res[peer.id] = { name: peer.name, pts: sum(play.theirsPts), ans: fill(play.theirs), p: fill(play.theirsPts), at: Date.now() };
    upsert(d); play = null;
    showResult(d, true);
  }

  // challenges and practice
  function finishSolo() {
    stopTimers();
    var me = App.Net.me, r = play.round, mode = play.mode;
    var res = { name: myName(), pts: sum(play.minePts), ans: fill(play.mine), p: fill(play.minePts), at: Date.now() }, d;
    if (mode === 'challenge-answer') {
      all().forEach(function (x) { if (x.id === r.id) d = x; });
      d.res[me.id] = res; d.seen = true; upsert(d);
    } else {
      d = { id: r.id, cat: r.cat, qs: r.qs, live: false, practice: mode === 'practice', at: Date.now(), seen: true,
        from: { id: me.id, name: myName() }, to: null, res: {} };
      d.res[me.id] = res;
      if (mode === 'challenge-new' && peer) d.to = { id: peer.id, name: peer.name };
      upsert(d);
    }
    play = null;
    if (peer && mode !== 'practice') { syncOut(); all().forEach(function (x) { if (x.id === d.id) d = x; }); }
    showResult(d, true);
  }

  // ---------------------------------------------------------------- results
  function showResult(d, fresh) {
    screenEl.classList.remove('playing'); pauseEl.classList.add('hidden');
    netEl.style.display = 'none'; homeEl.style.display = 'none'; playEl.style.display = '';
    var me = App.Net.me.id, c = catById(d.cat), h = '';
    tag.textContent = 'Results';
    var o = d.to ? (d.from.id === me ? d.to : d.from) : null;
    if (done(d)) {
      var v = verdict(d);
      h += '<div class="res" ' + catStyle(c) + '><div class="res-crown">' + (v.who === 'draw' ? '&#x1F91D;' : '&#x1F451;') + '</div><h2>' +
        (v.who === 'me' ? 'You win!' : v.who === 'them' ? esc(v.name) + ' wins!' : 'It\'s a draw!') + '</h2>' +
        '<div class="res-vs"><div class="' + (v.who === 'me' ? 'win' : '') + '">' + App.avatar(myName(), 'lg') + '<b>' + v.me + '</b><small>' + esc(myName()) + '</small></div>' +
        '<span>vs</span><div class="' + (v.who === 'them' ? 'win' : '') + '">' + App.avatar(v.name, 'lg') + '<b>' + v.them + '</b><small>' + esc(v.name) + '</small></div></div>';
    } else {
      var mine = d.res[me], right = mine ? mine.ans.filter(function (a, i) { return a === d.qs[i].a; }).length : 0;
      h += '<div class="res" ' + catStyle(c) + '><div class="res-crown">' + c.icon + '</div><h2>' + (mine ? mine.pts : 0) + ' points</h2>' +
        '<p class="res-sub">' + right + ' of ' + d.qs.length + ' right</p><p class="res-note">' +
        (d.practice ? 'Practice round — not sent to anyone.' : d.to ? 'Sent to <b>' + esc(d.to.name) + '</b>. The winner shows here once they\'ve played it.'
          : WEB ? 'Now send the link. Your friend plays the same questions, then sends their result back to you.'
          : 'Challenge saved. Next time you\'re both on the Wi-Fi with Quiz Night open, it\'s sent automatically.') + '</p>';
    }
    var share = '';
    if (WEB && !d.practice && !d.live && d.res[me]) {
      if (d.from.id === me) share = '<button class="btn qn-share" data-share="' + d.id + '">&#x1F517; ' + (done(d) ? 'Challenge someone else' : 'Share challenge link') + '</button>';
      else share = '<button class="btn qn-share" data-reply="' + d.id + '">&#x1F517; Send my result to ' + esc(d.from.name) + '</button>';
    }
    h += '<div class="btn-row">' + share + '<button class="btn' + (share ? ' alt' : '') + ' qn-done">Done</button>' + (d.live && peer ? '<button class="btn alt qn-live">Rematch</button>' : '') + '</div></div>';
    h += '<h3 class="rev-h">The questions</h3><div class="rev">';
    d.qs.forEach(function (q, i) {
      function cell(r, nm) {
        if (!r) return '<span class="rv na">' + App.avatar(nm, 'sm') + '&ndash;</span>';
        var k = r.ans[i], ok = k === q.a;
        return '<span class="rv ' + (ok ? 'ok' : 'no') + '">' + App.avatar(nm, 'sm') + (ok ? '+' + r.p[i] : k < 0 ? '&#x23F1;' : esc(q.opts[k] || '')) + '</span>';
      }
      var qc = catById(q.cat);
      h += '<div class="rev-i"><div class="rev-q"><span class="rev-n">' + (i + 1) + '</span>' + (d.cat === 'mixed' ? qc.icon + ' ' : '') + esc(q.q) + '</div>' +
        '<div class="rev-a">&#x2714; ' + esc(q.opts[q.a]) + '</div><div class="rev-who">' + cell(d.res[me], myName()) + (o ? cell(d.res[o.id], o.name) : '') + '</div></div>';
    });
    playEl.innerHTML = h + '</div>';
    playEl.parentNode.parentNode.scrollTop = 0;
    if (fresh && done(d)) App.vibrate(verdict(d).who === 'me' ? [60, 40, 140] : 80);
    if (!d.seen) { d.seen = true; upsert(d); }
  }

  // ---------------------------------------------------------------- quiz home
  function backHome() {
    screenEl.classList.remove('playing'); pauseEl.classList.add('hidden');
    stopTimers(); play = null; playEl.style.display = 'none'; netEl.style.display = ''; homeEl.style.display = '';
    tag.textContent = peer ? 'Connected' : NOTAG;
    if (peer) renderNet();
    renderHome();
  }
  function renderHome() {
    var me = App.Net.me.id, l = all(), r = record();
    var h = '<div class="card"><div class="row-h"><h3>&#x1F3AF; Challenges</h3><button class="btn sm qn-new">+ New</button></div>' +
      '<p class="muted small">' + (WEB ? 'Play a round, then share the link. Friends play the same questions and send their result back.'
        : 'Play a round now; your partner plays the same questions later. You don\'t need to be online together.') + '</p>';
    var shown = l.filter(function (d) { return !d.practice; }).slice(0, 30);
    if (shown.length) h += '<div class="list">' + shown.map(function (d) {
      var c = catById(d.cat), o = d.to ? (d.from.id === me ? d.to : d.from) : null, line, act = 'view', cls = '';
      if (done(d)) {
        var v = verdict(d);
        line = (v.who === 'me' ? 'You won ' : v.who === 'them' ? esc(v.name) + ' won ' : 'Draw ') + v.score + (d.live ? ' · live' : '');
        cls = v.who === 'me' ? 'win' : v.who === 'them' ? 'loss' : '';
        if (!d.seen) cls += ' new';
      } else if (!d.res[me]) { line = '<b>' + esc(d.from.name) + ' challenged you</b>'; act = 'play'; cls = 'turn'; }
      else if (!d.to) line = WEB ? 'Tap to share the link' : 'Not sent yet — connect to send';
      else line = 'Waiting for ' + esc(o.name) + ' to play';
      return '<button class="item ' + cls + '" data-' + act + '="' + d.id + '" ' + catStyle(c) + '><span class="item-ic">' + c.icon + '</span><span class="item-t"><b>' + c.name + '</b>' +
        '<small>' + line + '</small></span>' + (act === 'play' ? '<span class="item-go">Play</span>' : '<span class="item-ch">&#x203A;</span>') + '</button>';
    }).join('') + '</div>';
    else h += '<p class="empty-l">No challenges yet.</p>';
    h += '</div>';

    h += '<div class="card"><div class="row-h"><h3>&#x1F3CB;&#xFE0F; Practice</h3><button class="btn sm alt qn-prac">Play solo</button></div>' +
      '<p class="muted small">A round on your own. Nothing is sent, and it doesn\'t count towards the record.</p></div>';

    if (r.games) {
      h += '<div class="card"><h3>&#x1F3C6; Record by category</h3><div class="bycat">' + CATS.map(function (c) {
        var s = r.cats[c.id]; if (!s) return '';
        var t = s.me + s.them + s.draw;
        return '<div class="bc" ' + catStyle(c) + '><span class="bc-ic">' + c.icon + '</span><span class="bc-n">' + c.name + '</span>' +
          '<span class="bc-bar"><i style="width:' + (100 * s.me / t) + '%"></i><em style="width:' + (100 * s.them / t) + '%"></em></span><span class="bc-s">' + s.me + '–' + s.them + '</span></div>';
      }).join('') + '</div><p class="muted small center">' + App.avatar(myName(), 'sm') + ' ' + esc(myName()) + ' &nbsp;vs&nbsp; ' + (WEB ? 'friends' : App.avatar(r.name, 'sm') + ' ' + esc(r.name)) + '</p></div>';
    }
    homeEl.innerHTML = h;
  }

  // ---------------------------------------------------------------- taps
  root.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.hasAttribute('data-o')) return answer(+b.getAttribute('data-o'));
    if (b.classList.contains('qn-resume')) return resume();
    if (b.classList.contains('qn-quit')) return quitGame();
    if (b.classList.contains('qn-new')) return pickCategory('New challenge', function (cat) { startRound(buildRound(cat), 'challenge-new'); });
    if (b.classList.contains('qn-prac')) return pickCategory('Practice round', function (cat) { startRound(buildRound(cat), 'practice'); });
    if (b.hasAttribute('data-play')) {
      var id = b.getAttribute('data-play'), d = null; all().forEach(function (x) { if (x.id === id) d = x; });
      if (d) startRound({ id: d.id, cat: d.cat, qs: d.qs }, 'challenge-answer', false, d);
      return;
    }
    if (b.hasAttribute('data-view')) { var vid = b.getAttribute('data-view'); all().forEach(function (x) { if (x.id === vid) showResult(x, false); }); return; }
    if (b.classList.contains('qn-done')) return backHome();
    if (b.hasAttribute('data-share') || b.hasAttribute('data-reply')) {
      var sid = b.getAttribute('data-share') || b.getAttribute('data-reply'), sd = null; all().forEach(function (x) { if (x.id === sid) sd = x; });
      if (sd) shareLink(sd, b.hasAttribute('data-reply'));
      return;
    }
    if (b.classList.contains('qn-disc')) { App.Net.leave(); tag.textContent = NOTAG; return connect(false); }
    if (b.classList.contains('qn-live')) {
      if (!peer) return;
      return pickCategory('Play live', function (cat) {
        if (!peer) return;
        var r = buildRound(cat);
        invite = { dir: 'out', round: r };
        App.Net.send({ t: 'invite', round: r });
        backHome();
      });
    }
    if (b.classList.contains('qn-cancel')) { if (invite) App.Net.send({ t: 'cancel', id: invite.round.id }); invite = null; return renderNet(); }
    if (b.classList.contains('qn-decline')) { if (invite) App.Net.send({ t: 'decline', id: invite.round.id }); invite = null; return renderNet(); }
    if (b.classList.contains('qn-accept')) {
      if (!invite) return;
      var rr = invite.round; invite = null;
      App.Net.send({ t: 'accept', id: rr.id });
      return startRound(rr, 'live', false);
    }
  });
  document.getElementById('quiz-pause').addEventListener('click', function () { if (play) pause(myName()); });
  // the ‹ back arrow pauses a game in progress rather than abandoning it
  screenEl.querySelector('[data-back]').addEventListener('click', function (e) {
    if (play) { e.stopImmediatePropagation(); if (!play.paused) pause(myName()); }
  }, true);
  document.getElementById('quiz-help').addEventListener('click', function () {
    App.modal('<h2>How Quiz Night works</h2>' +
      '<p>Both of you answer the <b>same 10 questions</b>, 20 seconds each. A right answer scores 10 points plus up to 10 more for speed. <b>The last question counts double.</b></p>' +
      (WEB ? '<p><b>Challenges:</b> tap <b>+ New</b> and play a round, then <b>Share challenge link</b>. Your friend opens it, plays the same questions, and taps <b>Send my result</b>. Open the link they send back and the winner shows on both sides. Send the same link to as many friends as you like.</p>' +
        '<p class="muted small">Playing live against someone needs the Android app on two phones on the same Wi-Fi.</p>' : '') +
      (WEB ? '' : '<p><b>Play live:</b> both phones on the same Wi-Fi, both open Quiz Night — they find each other automatically. Tap <b>Play live</b>, pick a category, and your partner gets the invite. You see each other\'s answers after every question.</p>' +
      '<p><b>Challenges:</b> tap <b>+ New</b> and play a round whenever you like. Next time your phones connect, your partner gets the same questions to play in their own time; the winner shows on both phones.</p>') +
      '<p><b>Pause</b> with &#x23F8; (or the back button). The screen goes blank and the clock stops — in a live game it pauses both phones. Leaving the app mid-game pauses it too.</p>' +
      '<p><b>Practice</b> is just for you. Each phone remembers which questions it has seen and asks new ones first.</p>' +
      '<p class="muted small">' + CATS.filter(function (c) { return c.id !== 'mixed'; }).map(function (c) { return c.name + ' ' + bank(c.id).length; }).join(' · ') + '</p>');
  });


  // ---------------------------------------------------------------- challenge links (web)
  // The whole challenge travels in the link after #c=, so nothing is stored on a server.
  // Questions are sent as [category, index in its bank, a short check of the wording, option order].
  function qhash(t) { var h = 0; for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36).slice(-5); }
  function packQ(q) {
    var rows = bank(q.cat), i = -1;
    for (var j = 0; j < rows.length; j++) if (rows[j][0] === q.q) { i = j; break; }
    var row = rows[i] || [q.q, q.opts[q.a]];
    return [q.cat, i, qhash(q.q), q.opts.map(function (o) { return row.indexOf(o); }).join('')];
  }
  function unpackQ(p) {
    var rows = bank(p[0]), row = rows[p[1]];
    if (!row || qhash(row[0]) !== p[2]) { row = null; rows.forEach(function (r) { if (!row && qhash(r[0]) === p[2]) row = r; }); }
    if (!row) return null;
    var opts = String(p[3]).split('').map(function (n) { return row[+n]; });
    if (opts.length !== 4 || opts.some(function (o) { return !o; })) return null;
    return { k: p[0] + '|' + row[0], cat: p[0], q: row[0], opts: opts, a: opts.indexOf(row[1]) };
  }
  function packRes(r) { return [r.name, r.pts, r.ans.join(','), r.p.join(','), r.at]; }
  function unpackRes(a) {
    function nums(s) { return String(s).split(',').map(function (x) { return +x; }); }
    return { name: String(a[0]).slice(0, 20), pts: +a[1] || 0, ans: nums(a[2]), p: nums(a[3]), at: +a[4] || Date.now() };
  }
  function b64e(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function b64d(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return decodeURIComponent(escape(atob(s))); }
  function encodeLink(d, reply) {
    var res = {}, ids = reply ? Object.keys(d.res) : [d.from.id];
    ids.forEach(function (id) { if (d.res[id]) res[id] = packRes(d.res[id]); });
    var o = { v: 1, i: d.id.split('.')[0], c: d.cat, f: [d.from.id, d.from.name], t: reply && d.to ? [d.to.id, d.to.name] : 0, q: d.qs.map(packQ), r: res };
    return location.href.split('#')[0] + '#c=' + b64e(JSON.stringify(o));
  }
  function decodeLink(code) {
    try {
      var o = JSON.parse(b64d(code)), qs = o.q.map(unpackQ);
      if (o.v !== 1 || qs.some(function (q) { return !q; })) return null;
      var d = { id: String(o.i), cat: catById(o.c).id, qs: qs, live: false, practice: false, at: Date.now(),
        from: { id: String(o.f[0]), name: String(o.f[1]).slice(0, 20) }, to: o.t ? { id: String(o.t[0]), name: String(o.t[1]).slice(0, 20) } : null, res: {} };
      Object.keys(o.r || {}).forEach(function (id) { d.res[id] = unpackRes(o.r[id]); });
      return d.res[d.from.id] ? d : null;
    } catch (e) { return null; }
  }
  function shareLink(d, reply) {
    var url = encodeLink(d, reply), c = catById(d.cat), mine = d.res[App.Net.me.id];
    var text = reply ? 'I played your ' + c.name + ' challenge on Game Night and scored ' + mine.pts + '. Open this to see who won:'
      : myName() + ' challenged you to ' + c.name + ' on Game Night: 10 questions, 20 seconds each. Can you beat ' + mine.pts + '?';
    function fallback() {
      var body = App.modal('<h2>' + (reply ? 'Send your result' : 'Share the challenge') + '</h2><p class="center muted">Copy the link and send it' +
        (reply ? ' back to <b>' + esc(d.from.name) + '</b>' : ' to a friend') + ' on WhatsApp, Messages or email.</p>' +
        '<div class="who-row"><input class="who-in qn-url" readonly value="' + esc(url) + '"><button class="btn qn-copy">Copy</button></div>');
      var inp = body.querySelector('.qn-url');
      body.querySelector('.qn-copy').addEventListener('click', function () {
        var btn = this; inp.select();
        function ok() { btn.textContent = 'Copied'; }
        try { navigator.clipboard.writeText(text + ' ' + url).then(ok, function () { document.execCommand('copy'); ok(); }); }
        catch (e) { try { document.execCommand('copy'); ok(); } catch (e2) {} }
      });
    }
    if (navigator.share) navigator.share({ title: 'Game Night', text: text, url: url }).catch(function (e) { if (!e || e.name !== 'AbortError') fallback(); });
    else fallback();
  }
  function importLink(d) {
    var me = App.Net.me.id, l = all(), mine = null;
    if (d.from.id === me) {
      // a friend's result coming back; a second friend's result on the same challenge gets its own entry
      l.forEach(function (x) { if (x.id === d.id) mine = x; });
      if (!d.to) return App.modal('<h2>That\'s your own challenge</h2><p class="center">Send it to a friend. When they play it, they send you a link back.</p>');
      if (mine && mine.to && mine.to.id !== d.to.id) d.id = d.id + '.' + d.to.id;
    } else if (!d.to || d.to.id !== me) {
      // a fresh challenge (or someone else's result, forwarded): it becomes my challenge to play
      if (d.to) { var keep = {}; keep[d.from.id] = d.res[d.from.id]; d.res = keep; d.id = d.id + '.' + me; }
      d.to = { id: me, name: myName() };
    }
    syncIn([d]);
    // show the finished challenge (or the list with the new one) behind the news card
    var got = null; all().forEach(function (x) { if (x.id === d.id) got = x; });
    if (got && done(got)) showResult(got, false); else backHome();
  }
  function checkHash() {
    var m = /#c=([\w-]+)/.exec(location.hash);
    if (!m) return;
    try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { location.hash = ''; }
    var d = decodeLink(m[1]);
    function go() {
      App.Net.me.name = App.whoami();
      if (!App.screens.quiz.visible) App.show('quiz');
      if (play) return;
      if (!d) return App.modal('<h2>That link didn\'t work</h2><p class="center">It may have been cut short when it was copied. Ask for it again.</p>');
      importLink(d);
    }
    if (!App.whoami()) App.askWho(go); else go();
  }
  if (WEB) { window.addEventListener('hashchange', checkHash); setTimeout(checkHash, 30); }

  App.screens.quiz = {
    visible: false,
    onShow: function () { App.screens.quiz.visible = true; if (!play) { if (!App.Net.peer()) connect(!!App.whoami()); backHome(); } },
    onHide: function () {
      App.screens.quiz.visible = false;
      stopTimers(); play = null; screenEl.classList.remove('playing'); pauseEl.classList.add('hidden');
      App.Net.leave(); peer = null; invite = null;
      playEl.style.display = 'none'; netEl.style.display = ''; homeEl.style.display = '';
    },
    onBack: function () {
      if (play) { if (!play.paused) pause(myName()); return true; }   // back button pauses instead of quitting
      if (playEl.style.display !== 'none' && !play) { backHome(); return true; }
      return false;
    },
    homeSub: function () {
      var me = App.Net.me.id, n = all().filter(function (d) { return d.to && !d.res[me]; }).length;
      return n ? n + ' challenge' + (n > 1 ? 's' : '') + ' waiting for you' : '';
    },
    rivalryHtml: rivalryHtml
  };
  window.QUIZ_CATS = CATS;
  App.quizTest = { buildRound: buildRound, CATS: CATS };
})();
