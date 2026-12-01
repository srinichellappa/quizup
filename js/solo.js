/* Solo Quiz: just you, no duel.
   Pick a category, how many questions and an optional timer. New questions come first (shared with Quiz Night,
   so a question you met in a duel waits its turn). Ends on a results card with every miss and a
   "practise the ones I missed" round. Each player gets a record per category: best score, answered, mastered. */
(function () {
  'use strict';
  var S = App.Store, esc = App.esc;
  var COUNTS = [10, 20, 30, 0];          // 0 = all
  var TIMERS = [0, 10, 15, 20, 30];      // 0 = off
  var screenEl = document.getElementById('screen-solo'), body = document.getElementById('solo-body');
  var play = null;

  function cats() { return window.QUIZ_CATS || []; }
  function catById(id) { var l = cats(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return l[l.length - 1]; }
  function bank(id) { return (window.QN && window.QN[id]) || []; }
  function realCats() { return cats().filter(function (c) { return c.id !== 'mixed'; }); }
  function bankSize(id) { return id === 'mixed' ? realCats().reduce(function (s, c) { return s + bank(c.id).length; }, 0) : bank(id).length; }
  function style(c) { return 'style="--c1:' + c.c1 + ';--c2:' + c.c2 + '"'; }
  function opts() { return S.get('solo.opts', { cat: 'mixed', n: 10, t: 15 }); }
  function player() { return App.whoami() || 'You'; }

  // ---- records: { player: { cat: { best, rounds, answered, right, got: {questionKey: 1} } } } ----
  function allRecs() { return S.get('solo.rec', {}); }
  function recs() { return allRecs()[player()] || {}; }
  function rec(cat) { return recs()[cat] || { best: null, rounds: 0, answered: 0, right: 0, got: {} }; }
  function mastered(cat) {
    if (cat !== 'mixed') return Object.keys(rec(cat).got).length;
    return realCats().reduce(function (s, c) { return s + Object.keys(rec(c.id).got).length; }, 0);
  }
  function saveRound(r) {
    var all = allRecs(), mine = all[player()] || (all[player()] = {});
    function bump(cat) { return mine[cat] || (mine[cat] = { best: null, rounds: 0, answered: 0, right: 0, got: {} }); }
    r.qs.forEach(function (q, i) {
      var c = bump(q.cat); if (r.ans[i] === undefined) return;
      c.answered++; if (r.ans[i] === q.a) { c.right++; c.got[q.k] = 1; }
    });
    var answered = r.ans.filter(function (a) { return a !== undefined; }).length;
    if (!r.retry && answered >= 10) {
      var c = bump(r.cat), pct = Math.round(100 * r.right / answered);
      c.rounds++; if (c.best === null || pct > c.best) { c.best = pct; r.newBest = true; }
    }
    S.set('solo.rec', all);
  }

  // ---- questions: new first, then the ones seen longest ago (same "seen" list as Quiz Night) ----
  function makeQ(cat, row) { var o = App.shuffle(row.slice(1, 5)); return { k: cat + '|' + row[0], cat: cat, q: row[0], opts: o, a: o.indexOf(row[1]), right: row[1] }; }
  function pick(cat, n, m) {
    var rows = bank(cat);
    var fresh = App.shuffle(rows.filter(function (r) { return !m[cat + '|' + r[0]]; }));
    var old = rows.filter(function (r) { return m[cat + '|' + r[0]]; }).sort(function (a, b) { return m[cat + '|' + a[0]] - m[cat + '|' + b[0]]; });
    return fresh.concat(old).slice(0, n).map(function (r) { return makeQ(cat, r); });
  }
  function buildQs(cat, n) {
    var m = S.get('quiz.seen', {});
    if (cat !== 'mixed') return pick(cat, n || bank(cat).length, m);
    if (!n) { var every = []; realCats().forEach(function (c) { every = every.concat(pick(c.id, bank(c.id).length, m)); }); return App.shuffle(every); }
    var ids = App.shuffle(realCats().map(function (c) { return c.id; })), qs = [];
    ids.forEach(function (id, i) { qs = qs.concat(pick(id, Math.floor(n / ids.length) + (i < n % ids.length ? 1 : 0), m)); });
    return App.shuffle(qs);
  }
  function markSeen(q) { var m = S.get('quiz.seen', {}); m[q.k] = Date.now(); S.set('quiz.seen', m); }
  function newLeft(cat) {
    var m = S.get('quiz.seen', {}), ids = cat === 'mixed' ? realCats().map(function (c) { return c.id; }) : [cat];
    return ids.reduce(function (s, id) { return s + bank(id).filter(function (r) { return !m[id + '|' + r[0]]; }).length; }, 0);
  }

  // ---- setup ----
  function renderSetup() {
    stop(); play = null; screenEl.classList.remove('playing');
    var o = opts();
    var h = '<div class="card so-card"><h3>Category</h3><div class="cat-grid so-cats">' + cats().map(function (c) {
      var r = rec(c.id), size = bankSize(c.id), left = newLeft(c.id);
      return '<button class="cat' + (c.id === o.cat ? ' sel' : '') + (/^(psx|velpari)$/.test(c.id) ? ' hard' : '') + '" data-cat="' + c.id + '" ' + style(c) + '>' +
        '<span class="cat-ic">' + c.icon + '</span><b>' + c.name + '</b>' +
        '<small>' + (/^(psx|velpari)$/.test(c.id) ? 'Tough quizmaster · ' : '') + size + ' questions' + (left && left < size ? ' · ' + left + ' new' : '') + '</small>' +
        (r.best !== null ? '<small class="so-best">Best ' + r.best + '%</small>' : '') + '</button>';
    }).join('') + '</div></div>';
    h += '<div class="card so-card"><h3>How many questions?</h3><div class="so-seg" data-k="n">' + COUNTS.map(function (n) {
      return '<button class="' + (n === o.n ? 'on' : '') + '" data-v="' + n + '">' + (n || 'All ' + bankSize(o.cat)) + '</button>'; }).join('') + '</div>' +
      '<h3 class="so-h2">Timer per question</h3><div class="so-seg" data-k="t">' + TIMERS.map(function (t) {
      return '<button class="' + (t === o.t ? 'on' : '') + '" data-v="' + t + '">' + (t ? t + 's' : 'Off') + '</button>'; }).join('') + '</div></div>';
    var c = catById(o.cat);
    h += '<button class="so-start" ' + style(c) + ' id="so-start"><span>' + c.icon + '</span><b>Start</b><small>' +
      (o.n ? Math.min(o.n, bankSize(o.cat)) : bankSize(o.cat)) + ' × ' + c.name + (o.t ? ' · ' + o.t + 's each' : ' · no timer') + '</small></button>';
    h += recordsHtml();
    body.innerHTML = h;
    body.scrollTop = 0;
  }
  function recordsHtml() {
    var rows = realCats().filter(function (c) { return rec(c.id).answered; });
    if (!rows.length) return '<p class="empty-l">Your records by category show up here once you\'ve played.</p>';
    return '<div class="card so-card"><div class="row-h"><h3>' + App.avatar(player(), 'sm') + ' ' + esc(player()) + '\'s records</h3></div>' +
      '<div class="so-recs">' + rows.map(function (c) {
        var r = rec(c.id), got = Object.keys(r.got).length, size = bank(c.id).length;
        return '<div class="so-rec"><span class="bc-ic">' + c.icon + '</span><div class="so-rec-t"><b>' + c.name + '</b>' +
          '<small>' + r.answered + ' answered · ' + Math.round(100 * r.right / r.answered) + '% right' + (r.best !== null ? ' · best round ' + r.best + '%' : '') + '</small>' +
          '<div class="so-bar"><i style="width:' + (100 * got / size).toFixed(1) + '%"></i></div></div>' +
          '<span class="so-rec-n">' + got + '<small>/' + size + '</small></span></div>';
      }).join('') + '</div><p class="muted small">The bar shows questions mastered: answered right at least once.</p></div>';
  }

  // ---- play ----
  function start(qs, cat, retry) {
    var o = opts();
    if (!qs.length) return;
    play = { qs: qs, cat: cat, t: o.t, i: 0, ans: [], right: 0, streak: 0, bestStreak: 0, started: Date.now(), retry: !!retry };
    show(0);
  }
  function stop() { if (play) { clearInterval(play.tick); clearTimeout(play.next); } }
  function show(i) {
    stop();
    var q = play.qs[i], c = catById(q.cat), n = play.qs.length;
    screenEl.classList.add('playing');
    play.i = i; play.done = false; play.left = play.t * 1000; play.last = Date.now();
    body.innerHTML =
      '<div class="so-top"><div class="so-score"><b>' + play.right + '</b><small>right</small></div>' +
        '<div class="so-prog"><small>Question ' + (i + 1) + ' of ' + n + '</small><div class="so-bar"><i style="width:' + (100 * i / n) + '%"></i></div></div>' +
        '<div class="so-streak' + (play.streak >= 3 ? ' hot' : '') + '"><b>' + play.streak + '</b><small>&#x1F525; streak</small></div></div>' +
      '<div class="qcard" ' + style(c) + '>' +
        '<div class="qc-top"><span class="qc-cat">' + c.icon + ' ' + c.name + '</span>' + (play.retry ? '<span class="qc-x2">Practice</span>' : '') + '</div>' +
        '<div class="qc-q">' + esc(q.q) + '</div>' +
        (play.t ? '<div class="timer"><i id="so-bar"></i></div>' : '') +
      '</div>' +
      '<div class="opts">' + q.opts.map(function (o, k) {
        return '<button class="opt" data-o="' + k + '"><span class="opt-l">' + 'ABCD'.charAt(k) + '</span><span class="opt-t">' + esc(o) + '</span><span class="opt-b"></span></button>'; }).join('') + '</div>' +
      '<div class="after" id="so-after"></div>';
    if (play.t) play.tick = setInterval(tick, 100);
  }
  function tick() {
    if (!play || play.done || play.paused) return;
    var now = Date.now(); play.left -= now - play.last; play.last = now;
    var bar = document.getElementById('so-bar'); if (!bar) return;
    bar.style.width = Math.max(0, 100 * play.left / (play.t * 1000)) + '%';
    if (play.left < 4000) bar.classList.add('low');
    if (play.left <= 0) answer(-1);
  }
  function answer(k) {
    if (!play || play.done || play.paused) return;
    play.done = true; clearInterval(play.tick);
    var q = play.qs[play.i], ok = k === q.a;
    play.ans[play.i] = k; markSeen(q);
    if (ok) { play.right++; play.streak++; play.bestStreak = Math.max(play.bestStreak, play.streak); } else play.streak = 0;
    App.vibrate(ok ? 25 : [60, 40, 60]);
    body.querySelectorAll('.opt').forEach(function (b) {
      var o = +b.getAttribute('data-o'); b.disabled = true;
      b.classList.toggle('right', o === q.a); b.classList.toggle('wrong', o === k && !ok); b.classList.toggle('dim', o !== q.a && o !== k);
    });
    var sc = body.querySelector('.so-score b'); if (sc) sc.textContent = play.right;
    var st = body.querySelector('.so-streak'); if (st) { st.querySelector('b').textContent = play.streak; st.classList.toggle('hot', play.streak >= 3); }
    var last = play.i === play.qs.length - 1;
    document.getElementById('so-after').innerHTML = '<div class="verdict ' + (ok ? 'ok' : 'no') + '">' +
      (ok ? (play.streak >= 3 ? play.streak + ' in a row!' : 'Correct') : (k < 0 ? 'Time\'s up' : 'Not quite') + ' · the answer is <b>' + esc(q.right) + '</b>') + '</div>' +
      (ok ? '' : '<div class="btn-row tight"><button class="btn so-next">' + (last ? 'See results' : 'Next') + ' &#x203A;</button></div>');
    if (ok) play.next = setTimeout(next, 1100);
  }
  function next() { if (!play) return; clearTimeout(play.next); if (play.i < play.qs.length - 1) show(play.i + 1); else finish(); }
  function pause() {
    if (!play || play.paused || play.result) return;
    play.paused = true;
    App.modal('<h2>Paused</h2><p class="center muted">' + play.right + ' right out of ' + play.ans.filter(function (a) { return a !== undefined; }).length + ' so far.</p>' +
      '<div class="btn-row"><button class="btn" id="so-resume">Keep going</button><button class="btn alt" id="so-end">Finish now</button></div>', resume);
    document.getElementById('so-resume').onclick = function () { App.closeModal(); };
    document.getElementById('so-end').onclick = function () { play.quit = true; App.closeModal(); };
  }
  function resume() {
    if (!play) return;
    play.paused = false; play.last = Date.now();
    if (play.quit) { stop(); finish(); }
  }

  // ---- results ----
  function finish() {
    stop();
    var r = play; r.result = true; screenEl.classList.remove('playing');
    var answered = r.ans.filter(function (a) { return a !== undefined; }).length;
    if (!answered) return renderSetup();
    saveRound(r);
    var pct = Math.round(100 * r.right / answered), c = catById(r.cat);
    var missed = r.qs.filter(function (q, i) { return r.ans[i] !== undefined && r.ans[i] !== q.a; });
    r.missed = missed;
    var line = pct === 100 ? 'Flawless. The quizmaster bows.' : pct >= 80 ? 'Superb, a true scholar.' : pct >= 60 ? 'Solid. A few slipped past.' : pct >= 40 ? 'Getting there. Practise the misses.' : 'Tough round. Go again!';
    var secs = Math.round((Date.now() - r.started) / 1000);
    var h = '<div class="so-res" ' + style(c) + '><div class="so-res-ic">' + c.icon + '</div>' +
      '<div class="so-res-cat">' + c.name + (r.retry ? ' · practice' : '') + '</div>' +
      '<div class="so-res-pct">' + pct + '<span>%</span></div><div class="so-res-line">' + line + '</div>' +
      (r.newBest ? '<div class="so-res-best">&#x1F3C6; New personal best</div>' : '') +
      '<div class="so-res-stats"><div><b>' + r.right + '/' + answered + '</b><small>right</small></div><div><b>' + r.bestStreak + '</b><small>best streak</small></div>' +
      '<div><b>' + App.fmtTime(secs) + '</b><small>time</small></div></div></div>';
    h += '<div class="btn-row">' + (missed.length ? '<button class="btn" id="so-retry">Practise the ' + missed.length + ' I missed</button>' : '') +
      '<button class="btn' + (missed.length ? ' alt' : '') + '" id="so-again">Play again</button><button class="btn alt" id="so-setup">Change settings</button></div>';
    if (missed.length) h += '<div class="card so-card"><h3>Missed (' + missed.length + ')</h3><div class="so-miss">' + missed.map(function (q) {
      var i = r.qs.indexOf(q), yours = r.ans[i];
      return '<div class="so-m"><p>' + esc(q.q) + '</p><div class="so-m-a"><span class="ok">&#x2713; ' + esc(q.right) + '</span>' +
        '<span class="no">' + (yours < 0 ? '&#x23F1; no answer' : '&#x2717; ' + esc(q.opts[yours])) + '</span></div></div>';
    }).join('') + '</div></div>';
    body.innerHTML = h; body.scrollTop = 0;
  }

  function fmtTime(s) { var m = Math.floor(s / 60); s = s % 60; return m + ':' + (s < 10 ? '0' : '') + s; }
  if (!App.fmtTime) App.fmtTime = fmtTime;

  body.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('opt')) return answer(+b.getAttribute('data-o'));
    if (b.classList.contains('so-next')) return next();
    var o = opts();
    if (b.hasAttribute('data-cat')) { o.cat = b.getAttribute('data-cat'); S.set('solo.opts', o); return keepScroll(renderSetup); }
    var seg = b.parentNode && b.parentNode.getAttribute && b.parentNode.getAttribute('data-k');
    if (seg) { o[seg] = +b.getAttribute('data-v'); S.set('solo.opts', o); return keepScroll(renderSetup); }
    if (b.id === 'so-start' || b.id === 'so-again') { if (b.id === 'so-again' && play) o.cat = play.cat; return start(buildQs(o.cat, o.n), o.cat); }
    if (b.id === 'so-retry') { var p = play; return start(App.shuffle(p.missed.map(function (q) { return makeQ(q.cat, [q.q, q.right].concat(q.opts.filter(function (x) { return x !== q.right; }))); })), p.cat, true); }
    if (b.id === 'so-setup') return renderSetup();
  });
  function keepScroll(fn) { var y = screenEl.scrollTop; fn(); screenEl.scrollTop = y; }

  // the ‹ back arrow pauses a round in progress rather than abandoning it
  screenEl.querySelector('[data-back]').addEventListener('click', function (e) {
    if (play && !play.result) { e.stopImmediatePropagation(); pause(); }
  }, true);
  document.getElementById('solo-pause').addEventListener('click', function () { if (play && !play.result) pause(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && App.screens.solo.visible && play && !play.result) pause(); });
  document.getElementById('solo-help').addEventListener('click', function () {
    App.modal('<h2>Solo Quiz</h2><p>Just you, no duel. Pick a category, how many questions, and a timer (or none).</p>' +
      '<p>New questions come first. Quiz Night and Solo share the same list of questions this phone has seen.</p>' +
      '<p>Get one wrong and the right answer stays on screen until you tap <b>Next</b>. At the end, <b>Practise the ones I missed</b> replays only your misses.</p>' +
      '<p><b>Records</b> are kept per player and per category: best round (10+ questions), answered, and how many you\'ve mastered.</p>' +
      '<p><b>&#x2694;&#xFE0F; Ponniyin Selvan: Expert</b> and <b>&#x1F3F9; Velpari: Expert</b> are the tough ones: fine detail from Kalki\'s novel and from Su. Venkatesan\'s Veerayuga Nayagan Velpari.</p>');
  });

  App.screens.solo = {
    onShow: function () { App.screens.solo.visible = true; renderSetup(); },
    onHide: function () { App.screens.solo.visible = false; stop(); play = null; },
    onBack: function () { if (play && !play.result) { pause(); return true; } return false; },
    homeSub: function () {
      var r = recs(), best = null;
      Object.keys(r).forEach(function (k) { if (r[k].best !== null && (!best || r[k].best > best.v)) best = { v: r[k].best, k: k }; });
      return best ? 'Your best: ' + best.v + '% in ' + catById(best.k).name : 'Just you · every category · optional timer';
    }
  };
  App.soloTest = { buildQs: buildQs, start: start, finish: function () { finish(); }, state: function () { return play; } };
})();
