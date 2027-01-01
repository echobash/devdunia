/* System Design Lab — UI wiring: levels, palette, inspector, results, save/load, undo. */
(function () {
  'use strict';
  var SDL = window.SDL, C = SDL.COMPONENTS, LEVELS = SDL.LEVELS;
  var KEY = 'devdunia.systemDesignLab.v1';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  var state = { level: 0, passed: [], live: false };
  var history = [], future = [], lastResult = null, evalTimer = null;

  /* ---------- persistence ---------- */
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ level: state.level, passed: state.passed, design: canvas.design }));
    } catch (e) { /* private mode or full: ignore */ }
  }
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }

  // Keep only known components and legal arrows; report what was dropped.
  function sanitize(d) {
    var out = { nodes: [], edges: [] }, dropped = 0, ids = {};
    (d && d.nodes || []).forEach(function (n) {
      if (!n || !C[n.type] || !n.id || ids[n.id]) { dropped++; return; }
      ids[n.id] = n;
      var node = {
        id: String(n.id), type: n.type, x: +n.x || 0, y: +n.y || 0,
        label: String(n.label || C[n.type].short).slice(0, 40),
        count: C[n.type].scalable ? Math.max(1, Math.min(5000, parseInt(n.count, 10) || 1)) : 1
      };
      if (n.type === 'shard') node.shardKey = n.shardKey == null ? 'user_id' : String(n.shardKey).slice(0, 40);
      out.nodes.push(node);
    });
    (d && d.edges || []).forEach(function (e, i) {
      var a = e && ids[e.from], b = e && ids[e.to];
      if (!a || !b || a === b || !SDL.canLink(a.type, b.type).ok ||
          out.edges.some(function (x) { return x.from === e.from && x.to === e.to; })) { dropped++; return; }
      out.edges.push({ id: String(e.id || 'e' + (i + 1)), from: String(e.from), to: String(e.to) });
    });
    return { design: out, dropped: dropped };
  }

  /* ---------- canvas ---------- */
  var canvas = SDL.Canvas($('sdlCanvas'), {
    onCommit: function (before) {
      history.push(before);
      if (history.length > 100) history.shift();
      future = [];
      afterChange();
    },
    onSelect: renderInspector
  });

  function afterChange() {
    save();
    updateUndo();
    if (state.live) { clearTimeout(evalTimer); evalTimer = setTimeout(run, 120); }
    else if (lastResult) { lastResult = null; canvas.setResult(null); renderResult(null); }
  }
  function updateUndo() {
    $('bUndo').disabled = !history.length;
    $('bRedo').disabled = !future.length;
  }
  function undo() {
    if (!history.length) return;
    future.push(clone(canvas.design));
    canvas.setDesign(history.pop(), true);
    afterChange();
  }
  function redo() {
    if (!future.length) return;
    history.push(clone(canvas.design));
    canvas.setDesign(future.pop(), true);
    afterChange();
  }
  function replaceDesign(d, msg) {
    history.push(clone(canvas.design));
    future = [];
    canvas.setDesign(d);
    afterChange();
    if (msg) canvas.toast(msg);
  }

  /* ---------- levels ---------- */
  function renderLevels() {
    $('sdlLevels').innerHTML = LEVELS.map(function (L, i) {
      var done = state.passed.indexOf(i) !== -1;
      return '<button type="button" class="lvl' + (done ? ' done' : '') + '" data-i="' + i + '" aria-pressed="' + (i === state.level) + '">' +
        '<b>' + L.tag + '</b><span>RPS</span>' + (done ? '<i aria-label="cleared">✓</i>' : '') + '</button>';
    }).join('');
    var L = LEVELS[state.level], mix = SDL.levelMix(L), f = SDL.fmt;
    $('sdlBrief').innerHTML =
      '<div class="brief-cap">LEVEL ' + (state.level + 1) + ' · ' + f(L.rps) + ' REQUESTS / SEC</div>' +
      '<h3>' + esc(L.title) + '</h3>' +
      '<p>' + esc(L.story) + '</p>' +
      '<div class="brief-mix">' +
        '<span class="mx mx-s">🖼 ' + f(mix.s) + ' static/s</span>' +
        '<span class="mx mx-r">📖 ' + f(mix.r) + ' reads/s</span>' +
        '<span class="mx mx-w">✍️ ' + f(mix.w) + ' writes/s</span>' +
        '<span class="mx ' + (L.avail ? 'mx-a' : 'mx-n') + '">' + (L.avail ? '🛡 Must survive any one server dying' : '🛡 Availability: not required yet') + '</span>' +
      '</div>' +
      '<details class="brief-hint"><summary>💡 Hint</summary><p>' + esc(L.hint) + '</p></details>';
    var cleared = state.passed.length;
    $('sdlProgress').innerHTML = '<span>Levels cleared</span><div class="prog"><i style="width:' + (cleared / LEVELS.length * 100) + '%"></i></div><b>' + cleared + ' / ' + LEVELS.length + '</b>';
  }
  function setLevel(i) {
    state.level = i;
    renderLevels();
    save();
    if (state.live) run(); else renderResult(null);
  }
  $('sdlLevels').addEventListener('click', function (e) {
    var b = e.target.closest('.lvl');
    if (b) setLevel(+b.dataset.i);
  });

  /* ---------- palette ---------- */
  var ORDER = ['client', 'dns', 'cdn', 'gateway', 'lb', 'app_s', 'app_l', 'cache', 'queue', 'worker', 'db', 'replica', 'shard', 'storage'];
  $('sdlPalette').innerHTML = ORDER.map(function (t) {
    var d = C[t];
    return '<button type="button" class="pal" data-type="' + t + '" style="--c:' + d.color + '" title="' + esc(d.help) + '">' +
      '<span class="pal-ico">' + d.icon + '</span><span class="pal-txt"><b>' + esc(d.name) + '</b><small>' + esc(d.capText) + '</small></span></button>';
  }).join('');
  $('sdlPalette').addEventListener('pointerdown', function (e) {
    var b = e.target.closest('.pal');
    if (!b || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    canvas.paletteDrag(b.dataset.type, e);
  });
  $('sdlPalette').addEventListener('keydown', function (e) {
    var b = e.target.closest('.pal');
    if (b && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); canvas.addNode(b.dataset.type); }
  });

  /* ---------- inspector ---------- */
  function renderInspector(n) {
    var box = $('sdlInspector');
    if (!n) {
      box.innerHTML = '<p class="ins-empty"><b>Tip:</b> tap a box to edit its name and ×count. Drag from a box\'s right dot <span class="dot-demo"></span> to another box to connect them. ' +
        '<span class="keys">Delete removes the selection · ⌘/Ctrl+Z undoes · Esc cancels · ⌘/Ctrl + scroll zooms</span></p>';
      return;
    }
    var d = C[n.type], cnt = n.count || 1;
    var capLine = d.cap ? SDL.fmt(d.cap * cnt) + ' RPS total' :
      (d.readCap ? SDL.fmt(d.readCap * cnt) + ' reads/s' + (d.writeCap ? ' + ' + SDL.fmt(d.writeCap * cnt) + ' writes/s' : '') + ' total' : d.capText);
    box.innerHTML =
      '<div class="ins-row">' +
        '<span class="ins-ico" style="--c:' + d.color + '">' + d.icon + '</span>' +
        '<label class="ins-field"><span>Name</span><input id="insLabel" maxlength="40" value="' + esc(n.label) + '"></label>' +
        (d.scalable ? '<div class="ins-field"><span>×count</span><div class="stepper">' +
          '<button type="button" id="insMinus" aria-label="Fewer">−</button>' +
          '<input id="insCount" type="number" min="1" max="5000" inputmode="numeric" value="' + cnt + '" aria-label="Count">' +
          '<button type="button" id="insPlus" aria-label="More">+</button></div></div>' : '') +
        (n.type === 'shard' ? '<label class="ins-field"><span>Shard key</span><input id="insKey" maxlength="40" placeholder="user_id" value="' + esc(n.shardKey || '') + '"></label>' : '') +
        '<div class="ins-field ins-stat"><span>' + esc(d.name) + '</span><b>' + capLine + '</b><small>' + SDL.rupees(d.cost * cnt) + '/month</small></div>' +
        '<button type="button" class="btn-del" id="insDelete">🗑 Delete</button>' +
      '</div>' +
      '<p class="ins-help">' + esc(d.help) + '</p>';
    $('insLabel').addEventListener('change', function () {
      var v = this.value.trim(); if (v) canvas.setProp(n.id, 'label', v.slice(0, 40));
    });
    $('insDelete').addEventListener('click', function () { canvas.removeNode(n.id); });
    if (d.scalable) {
      var setCount = function (v) { v = Math.max(1, Math.min(5000, parseInt(v, 10) || 1)); canvas.setProp(n.id, 'count', v); };
      $('insCount').addEventListener('change', function () { setCount(this.value); });
      $('insMinus').addEventListener('click', function () { setCount(cnt - 1); });
      $('insPlus').addEventListener('click', function () { setCount(cnt + 1); });
    }
    if (n.type === 'shard') $('insKey').addEventListener('change', function () { canvas.setProp(n.id, 'shardKey', this.value.trim()); });
  }

  /* ---------- run and results ---------- */
  function run() {
    var r = SDL.evaluate(canvas.design, state.level);
    lastResult = r;
    state.live = true;
    if (r.verdict !== 'fail' && state.passed.indexOf(state.level) === -1) {
      state.passed.push(state.level);
      renderLevels();
      save();
    }
    canvas.setResult(r);
    renderResult(r);
  }

  var SFX = { fail: 'KABOOM!', warn: 'HMM…', pass: 'POW!' };
  var VERDICT = { fail: 'FAIL', warn: 'PASS WITH WARNINGS', pass: 'PASS' };

  function narrator(r) {
    var first = function (sev) { return r.rules.filter(function (x) { return x.severity === sev; })[0]; };
    if (r.verdict === 'fail') {
      var f = first('fail');
      return 'Your design breaks at ' + SDL.fmt(r.level.rps) + ' RPS. Start with the first red item: <b>' + esc(f.title) + '</b>. The red boxes on the canvas are where requests die.';
    }
    if (r.verdict === 'warn') {
      return 'It holds up, so this level counts as cleared. But look at <b>' + esc(first('warn').title) + '</b> before you move on.';
    }
    return state.level < LEVELS.length - 1 ?
      'Clean design: everything served, headroom everywhere, no wasted money. Ready for ' + SDL.fmt(LEVELS[state.level + 1].rps) + ' RPS?' :
      'You just served a million requests a second. That is the whole course. Take a bow, architect. 🎉';
  }

  function renderResult(r) {
    var box = $('sdlResult');
    if (!r) {
      box.innerHTML = '<div class="r-idle"><div class="r-sfx">READY?</div><p>Build a design for <b>' + SDL.fmt(LEVELS[state.level].rps) +
        ' RPS</b>, then press <b>Run ▶</b>. After the first run, results update live as you edit.</p></div>';
      return;
    }
    var groups = [['fail', '✖ Breaks'], ['warn', '⚠ Warnings'], ['ok', '✔ Good']];
    var html =
      '<div class="r-top v-' + r.verdict + '"><span class="r-sfx">' + SFX[r.verdict] + '</span><div class="r-verdict">' + VERDICT[r.verdict] + '</div></div>' +
      '<div class="r-bubble"><span class="r-who" aria-hidden="true">🦉</span><p>' + narrator(r) + '</p></div>' +
      '<div class="r-stats">' +
        '<div><b>' + r.score + '</b><span>score / 100</span></div>' +
        '<div><b>' + Math.round(r.served * 1000) / 10 + '%</b><span>requests served</span></div>' +
        '<div><b>' + SDL.pct(r.peak) + '</b><span>busiest box</span></div>' +
        '<div><b>' + SDL.rupees(r.cost) + '</b><span>per month (ref ' + SDL.rupees(r.refCost) + ')</span></div>' +
      '</div>' +
      '<div class="r-parts">Correctness ' + r.parts.correctness + '/60 · Headroom ' + r.parts.headroom + '/20 · Cost ' + r.parts.cost + '/20</div>';
    groups.forEach(function (g) {
      var items = r.rules.filter(function (x) { return x.severity === g[0]; });
      if (!items.length) return;
      html += '<div class="r-group g-' + g[0] + '"><h4>' + g[1] + ' (' + items.length + ')</h4>' + items.map(function (x) {
        return '<div class="r-rule">' +
          '<button type="button" class="r-title"' + (x.nodeId ? ' data-node="' + esc(x.nodeId) + '"' : '') + '>' + esc(x.title) +
          (x.nodeId ? ' <span class="r-loc" aria-hidden="true">⌖</span>' : '') + '</button>' +
          '<details' + (g[0] === 'fail' && items.indexOf(x) === 0 ? ' open' : '') + '><summary>Why?</summary><p>' + esc(x.why) + '</p>' +
          (x.fix ? '<p class="r-fix"><b>Fix:</b> ' + esc(x.fix) + '</p>' : '') + '</details></div>';
      }).join('') + '</div>';
    });
    var hasNext = state.level < LEVELS.length - 1;
    html += '<button type="button" class="r-next" id="bNext"' + (r.verdict === 'fail' || !hasNext ? ' disabled' : '') + '>' +
      (hasNext ? 'Next level → ' + SDL.fmt(LEVELS[state.level + 1].rps) + ' RPS' : 'All levels done 🏆') + '</button>' +
      (r.verdict === 'fail' && hasNext ? '<p class="r-lock">🔒 Clear this level to unlock the next one.</p>' : '');
    box.innerHTML = html;
    var next = $('bNext');
    if (next) next.addEventListener('click', function () { setLevel(state.level + 1); });
  }
  $('sdlResult').addEventListener('click', function (e) {
    var b = e.target.closest('.r-title[data-node]');
    if (b) canvas.focusNode(b.dataset.node);
  });

  /* ---------- toolbar ---------- */
  var connectOn = false;
  $('bRun').addEventListener('click', run);
  $('bConnect').addEventListener('click', function () {
    connectOn = !connectOn;
    this.setAttribute('aria-pressed', connectOn);
    canvas.setConnectMode(connectOn);
  });
  $('bUndo').addEventListener('click', undo);
  $('bRedo').addEventListener('click', redo);
  $('bArrange').addEventListener('click', function () { canvas.autoArrange(); });
  $('bClear').addEventListener('click', function () {
    if (!canvas.design.nodes.length) return;
    replaceDesign({ nodes: [], edges: [] }, 'Canvas cleared. Undo brings it back.');
  });
  $('bSolution').addEventListener('click', function () {
    var L = LEVELS[state.level];
    replaceDesign(SDL.layout(L.ref()), 'Loaded a reference design for ' + SDL.fmt(L.rps) + ' RPS. Undo restores yours.');
    run();
  });
  $('bZoomIn').addEventListener('click', function () { canvas.zoom(1.2); });
  $('bZoomOut').addEventListener('click', function () { canvas.zoom(1 / 1.2); });
  $('bFit').addEventListener('click', function () { canvas.fit(); });

  // Full screen: the real Fullscreen API where available, otherwise a fixed overlay (e.g. iPhone Safari).
  var lab = $('sdlLab');
  function setFull(on) {
    lab.classList.toggle('full', on);
    document.body.classList.toggle('sdl-noscroll', on);
    $('bFull').setAttribute('aria-pressed', on);
    $('bFull').textContent = on ? '✕ Exit full screen' : '⛶ Full screen';
    setTimeout(function () { canvas.fit(); }, 60);
  }
  $('bFull').addEventListener('click', function () {
    var on = !lab.classList.contains('full');
    if (on && lab.requestFullscreen) lab.requestFullscreen().catch(function () { /* overlay still works */ });
    if (!on && document.fullscreenElement) document.exitFullscreen();
    setFull(on);
  });
  document.addEventListener('fullscreenchange', function () {
    if (!document.fullscreenElement && lab.classList.contains('full')) setFull(false);
  });
  $('bExport').addEventListener('click', function () {
    var data = { app: 'devdunia-system-design-lab', version: 1, level: LEVELS[state.level].rps, design: canvas.design };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'system-design-' + LEVELS[state.level].tag + '-rps.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });
  $('bImport').addEventListener('click', function () { $('fImport').click(); });
  $('fImport').addEventListener('change', function () {
    var file = this.files && this.files[0];
    this.value = '';
    if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      var data;
      try { data = JSON.parse(rd.result); } catch (e) { canvas.toast('That file is not valid JSON.'); return; }
      var d = data && data.design ? data.design : data;
      if (!d || !Array.isArray(d.nodes) || !Array.isArray(d.edges)) { canvas.toast('No design found in that file (expected "nodes" and "edges").'); return; }
      var s = sanitize(d);
      if (data.level) {
        var li = LEVELS.map(function (L) { return L.rps; }).indexOf(+data.level);
        if (li !== -1) { state.level = li; renderLevels(); }
      }
      replaceDesign(s.design, 'Imported ' + s.design.nodes.length + ' components' + (s.dropped ? ', skipped ' + s.dropped + ' invalid item(s).' : '.'));
      if (state.live) run(); else renderResult(null);
    };
    rd.readAsText(file);
  });

  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && canvas.deleteSelected()) { e.preventDefault(); return; }
    if (e.key === 'Escape') {
      if (lab.classList.contains('full') && !document.fullscreenElement) setFull(false);
      if (connectOn) { connectOn = false; $('bConnect').setAttribute('aria-pressed', 'false'); canvas.setConnectMode(false); }
      canvas.cancel();
    }
  });

  /* ---------- cheat sheet ---------- */
  var cheat = $('sdlCheat');
  if (cheat) {
    cheat.innerHTML = ORDER.map(function (t) {
      var d = C[t];
      return '<tr><td class="ch-ico">' + d.icon + '</td><td><b>' + esc(d.name) + '</b></td><td>' + esc(d.capText) + '</td><td>' +
        (d.cost ? SDL.rupees(d.cost) : '—') + '</td><td>' + esc(d.help) + '</td></tr>';
    }).join('');
  }

  /* ---------- start ---------- */
  var saved = load();
  if (saved && saved.design) {
    state.level = Math.max(0, Math.min(LEVELS.length - 1, saved.level | 0));
    state.passed = (saved.passed || []).filter(function (i) { return LEVELS[i]; });
    canvas.setDesign(sanitize(saved.design).design);
  } else {
    canvas.setDesign({ nodes: [{ id: 'n1', type: 'client', x: 0, y: 100, label: 'Users', count: 1 }], edges: [] });
  }
  renderLevels();
  renderResult(null);
  renderInspector(null);
  updateUndo();
  window.addEventListener('resize', function () { if (!canvas.design.nodes.length) canvas.fit(); });
})();
