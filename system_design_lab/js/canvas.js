/* System Design Lab — canvas: nodes, arrows, drag, connect, pan/zoom, traffic dots. */
(function () {
  'use strict';
  var SDL = (window.SDL = window.SDL || {});
  var NW = 156, NH = 68, GRID = 20, SVGNS = 'http://www.w3.org/2000/svg';
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function snap(v) { return Math.round(v / GRID) * GRID; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function short(n) {
    if (n >= 1e6) return (Math.round(n / 1e5) / 10) + 'M';
    if (n >= 1e3) return (Math.round(n / 100) / 10) + 'k';
    if (n >= 10) return String(Math.round(n));
    return String(Math.round(n * 10) / 10);
  }
  SDL.short = short;

  // Lay a design out in columns, left (users) to right (databases).
  SDL.layout = function (design) {
    var C = SDL.COMPONENTS, ranks = [];
    design.nodes.forEach(function (n) { var k = C[n.type].rank; if (ranks.indexOf(k) === -1) ranks.push(k); });
    ranks.sort(function (a, b) { return a - b; });
    var cols = ranks.map(function () { return []; });
    design.nodes.slice().sort(function (a, b) { return a.y - b.y; }).forEach(function (n) {
      cols[ranks.indexOf(C[n.type].rank)].push(n);
    });
    var tallest = Math.max.apply(null, cols.map(function (c) { return c.length; }));
    cols.forEach(function (col, ci) {
      var off = (tallest - col.length) * 50;
      col.forEach(function (n, ri) { n.x = ci * 200; n.y = snap(off + ri * 100); });
    });
    return design;
  };

  SDL.Canvas = function (root, opts) {
    var C = SDL.COMPONENTS;
    var design = { nodes: [], edges: [] };
    var view = { x: 30, y: 30, z: 1 };
    var sel = null, selEdge = null, connectFrom = null, connectMode = false, result = null;
    var seq = 1;

    root.innerHTML =
      '<div class="sdl-world">' +
        '<svg class="sdl-edges" aria-hidden="true"><defs>' +
          '<marker id="sdl-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#1a1410"/></marker>' +
          '<marker id="sdl-arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#e63946"/></marker>' +
        '</defs><g class="e-lines"></g><g class="e-dots"></g><path class="e-temp" d=""/></svg>' +
        '<div class="sdl-nodes"></div>' +
      '</div>' +
      '<div class="sdl-empty">Drag components here from the palette, or tap one to add it.<br>Then drag from a node\'s right dot ● to another node to connect them.</div>' +
      '<div class="sdl-hint" role="status" aria-live="polite"></div>';
    var world = root.querySelector('.sdl-world');
    var svg = root.querySelector('.sdl-edges');
    var gLines = svg.querySelector('.e-lines'), gDots = svg.querySelector('.e-dots');
    var temp = svg.querySelector('.e-temp');
    var layer = root.querySelector('.sdl-nodes');
    var hint = root.querySelector('.sdl-hint');
    var empty = root.querySelector('.sdl-empty');
    var hintTimer = null;

    function toast(msg, ms) {
      hint.textContent = msg;
      hint.classList.add('on');
      clearTimeout(hintTimer);
      if (ms !== 0) hintTimer = setTimeout(function () { hint.classList.remove('on'); }, ms || 3200);
    }
    function clearToast() { clearTimeout(hintTimer); hint.classList.remove('on'); }

    function nodeById(id) { for (var i = 0; i < design.nodes.length; i++) if (design.nodes[i].id === id) return design.nodes[i]; return null; }

    /* ---------- mutations (each one is one undo step) ---------- */
    function commit(fn, reason) {
      var before = clone(design);
      fn();
      render();
      if (opts.onCommit) opts.onCommit(before, reason);
    }

    function nextLabel(type) {
      if (type === 'client') return 'Users';
      var base = C[type].short, max = 0;
      design.nodes.forEach(function (n) {
        var m = n.label && n.label.indexOf(base + ' #') === 0 ? parseInt(n.label.slice(base.length + 2), 10) : 0;
        if (m > max) max = m;
      });
      return base + ' #' + (max + 1);
    }
    function newId(prefix) {
      var id;
      do { id = prefix + (seq++); } while (nodeById(id) || design.edges.some(function (e) { return e.id === id; }));
      return id;
    }

    function addNode(type, x, y) {
      if (type === 'client' && design.nodes.some(function (n) { return n.type === 'client'; })) {
        toast('You already have a Users node. One node stands for all of your traffic.');
        return null;
      }
      if (x == null) { // drop in the middle of the visible area, nudged so nodes don't stack
        var r = root.getBoundingClientRect();
        var p = toWorld(r.left + r.width / 2, r.top + r.height / 2);
        x = p.x - NW / 2; y = p.y - NH / 2;
        var tries = 0;
        while (tries++ < 30 && design.nodes.some(function (n) { return Math.abs(n.x - snap(x)) < 40 && Math.abs(n.y - snap(y)) < 40; })) {
          x += 30; y += 30;
        }
      }
      var node = { id: newId('n'), type: type, x: snap(x), y: snap(y), label: nextLabel(type), count: 1 };
      if (type === 'shard') node.shardKey = 'user_id';
      commit(function () { design.nodes.push(node); }, 'add');
      select(node.id);
      return node;
    }

    function removeNode(id) {
      commit(function () {
        design.nodes = design.nodes.filter(function (n) { return n.id !== id; });
        design.edges = design.edges.filter(function (e) { return e.from !== id && e.to !== id; });
      }, 'delete');
      if (sel === id) select(null);
    }
    function removeEdge(id) {
      commit(function () { design.edges = design.edges.filter(function (e) { return e.id !== id; }); }, 'delete-edge');
      selEdge = null; render();
    }

    function tryConnect(a, b) {
      if (a === b) return;
      var A = nodeById(a), B = nodeById(b);
      if (!A || !B) return;
      if (design.edges.some(function (e) { return e.from === a && e.to === b; })) { toast(A.label + ' is already connected to ' + B.label + '.'); return; }
      var chk = SDL.canLink(A.type, B.type);
      if (!chk.ok) { toast('✋ ' + chk.reason, 5200); flash(b, 'bad'); return; }
      commit(function () { design.edges.push({ id: newId('e'), from: a, to: b }); }, 'connect');
      clearToast();
    }

    /* ---------- view ---------- */
    function applyView() {
      world.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.z + ')';
      root.style.backgroundPosition = view.x + 'px ' + view.y + 'px';
      root.style.backgroundSize = (GRID * view.z) + 'px ' + (GRID * view.z) + 'px';
    }
    function toWorld(cx, cy) {
      var r = root.getBoundingClientRect();
      return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z };
    }
    function zoomAt(f, cx, cy) {
      var r = root.getBoundingClientRect();
      if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
      var p = toWorld(cx, cy);
      view.z = Math.max(0.3, Math.min(2, view.z * f));
      view.x = cx - r.left - p.x * view.z;
      view.y = cy - r.top - p.y * view.z;
      applyView();
    }
    function fit() {
      var r = root.getBoundingClientRect();
      if (!design.nodes.length) { view = { x: 30, y: 30, z: 1 }; applyView(); return; }
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      design.nodes.forEach(function (n) {
        minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + NW); maxY = Math.max(maxY, n.y + NH + 20);
      });
      var pad = 40, w = maxX - minX, h = maxY - minY;
      view.z = Math.max(0.3, Math.min(1, (r.width - pad * 2) / w, (r.height - pad * 2) / h));
      view.x = (r.width - w * view.z) / 2 - minX * view.z;
      view.y = (r.height - h * view.z) / 2 - minY * view.z;
      applyView();
    }

    function autoArrange() {
      if (!design.nodes.length) return;
      commit(function () { SDL.layout(design); }, 'arrange');
      fit();
    }

    /* ---------- render ---------- */
    function portPos(n, side) {
      return side === 'out' ? { x: n.x + NW, y: n.y + NH / 2 } : { x: n.x, y: n.y + NH / 2 };
    }
    function curve(a, b) {
      var dx = Math.max(40, Math.abs(b.x - a.x) / 2);
      return 'M' + a.x + ',' + a.y + ' C' + (a.x + dx) + ',' + a.y + ' ' + (b.x - dx) + ',' + b.y + ' ' + b.x + ',' + b.y;
    }

    function render() {
      empty.style.display = design.nodes.length ? 'none' : '';
      var st = result ? result.sim.st : null, reach = result ? result.sim.reach : null;
      layer.innerHTML = design.nodes.map(function (n) {
        var d = C[n.type], s = st && st[n.id];
        var cls = 'sdl-node';
        if (n.id === sel) cls += ' sel';
        if (n.id === connectFrom) cls += ' arming';
        var util = '';
        if (s && reach[n.id]) {
          if (s.cap && s.load > 0) {
            var u = s.util;
            cls += u > 1 ? ' hot' : (u >= SDL.NUM.warnAt ? ' amber' : ' ok');
            util = '<div class="n-util"><i style="width:' + Math.min(100, u * 100).toFixed(1) + '%"></i><b>' +
              Math.round(u * 100) + '%</b><span>' + short(s.load) + ' in</span></div>';
          } else if (s.load > 0) {
            cls += ' ok';
            util = '<div class="n-util managed"><b>' + short(n.type === 'client' ? s.load : (s.served || s.load)) + '</b><span>' +
              (n.type === 'client' ? 'req/s out' : (s.served ? 'served/s' : 'passed/s')) + '</span></div>';
          } else {
            cls += ' idle';
            util = '<div class="n-util managed"><b>0</b><span>no traffic</span></div>';
          }
        } else if (result) cls += ' idle';
        var inPort = n.type !== 'client' ? '<span class="sdl-port in" title="Input"></span>' : '';
        var outPort = SDL.LINKS[n.type].length ? '<span class="sdl-port out" title="Drag to connect"></span>' : '';
        return '<div class="' + cls + '" data-id="' + n.id + '" tabindex="0" role="button" aria-label="' + esc(n.label + ', ' + d.name) + '" ' +
          'style="left:' + n.x + 'px;top:' + n.y + 'px;--c:' + d.color + '">' + inPort +
          '<div class="n-ico">' + d.icon + '</div>' +
          '<div class="n-txt"><div class="n-label">' + esc(n.label) + '</div><div class="n-meta">' + esc(d.capText) + '</div></div>' +
          ((n.count || 1) > 1 ? '<span class="n-count">×' + n.count + '</span>' : '') +
          util +
          '<button type="button" class="n-x" aria-label="Delete ' + esc(n.label) + '">✕</button>' + outPort +
          (cls.indexOf(' hot') !== -1 ? '<span class="n-drop" aria-hidden="true"><i></i><i></i><i></i></span>' : '') +
          '</div>';
      }).join('');
      renderEdges();
    }

    function renderEdges() {
      var flow = result ? result.sim.flow : null, html = '', mids = '';
      design.edges.forEach(function (e) {
        var a = nodeById(e.from), b = nodeById(e.to);
        if (!a || !b) return;
        var d = curve(portPos(a, 'out'), portPos(b, 'in'));
        var f = flow ? flow[e.id] || 0 : null;
        var w = f ? Math.min(7, 2 + Math.log10(f + 1) * 1.1) : 2.5;
        var isSel = e.id === selEdge;
        html += '<path class="e-hit" data-eid="' + e.id + '" d="' + d + '"/>' +
          '<path class="e-line' + (isSel ? ' sel' : '') + (flow && !f ? ' dead' : '') + '" id="sdl-p-' + e.id + '" d="' + d + '" ' +
          'stroke-width="' + w.toFixed(1) + '" marker-end="url(#' + (isSel ? 'sdl-arrow-sel' : 'sdl-arrow') + ')"/>';
        var mx = (portPos(a, 'out').x + portPos(b, 'in').x) / 2, my = (portPos(a, 'out').y + portPos(b, 'in').y) / 2;
        if (f) mids += '<span class="e-flow" style="left:' + mx + 'px;top:' + my + 'px">' + short(f) + '/s</span>';
        if (isSel) mids += '<button type="button" class="e-x" data-eid="' + e.id + '" style="left:' + mx + 'px;top:' + (my + (f ? 22 : 0)) + 'px" aria-label="Delete arrow">✕</button>';
      });
      gLines.innerHTML = html;
      layer.insertAdjacentHTML('beforeend', mids);
      buildDots();
    }

    /* ---------- traffic dots ---------- */
    var dots = [], raf = null;
    function buildDots() {
      gDots.innerHTML = '';
      dots = [];
      if (!result || reduced) { stopDots(); return; }
      var flow = result.sim.flow, st = result.sim.st;
      design.edges.forEach(function (e) {
        var f = flow[e.id] || 0;
        if (f <= 0) return;
        var path = document.getElementById('sdl-p-' + e.id);
        if (!path) return;
        var len = path.getTotalLength(), k = Math.min(5, 1 + Math.floor(Math.log10(f + 1)));
        var hot = st[e.to] && st[e.to].util > 1;
        for (var i = 0; i < k; i++) {
          var c = document.createElementNS(SVGNS, 'circle');
          c.setAttribute('r', 4.5);
          c.setAttribute('class', 'e-dot' + (hot ? ' hot' : ''));
          gDots.appendChild(c);
          dots.push({ el: c, path: path, len: len, off: i / k, speed: 0.28 + Math.min(0.25, Math.log10(f + 1) * 0.04) });
        }
      });
      if (dots.length && !raf) raf = requestAnimationFrame(tick);
    }
    function tick(ts) {
      raf = null;
      if (!dots.length) return;
      var t = ts / 1000;
      dots.forEach(function (d) {
        var p = d.path.getPointAtLength(((t * d.speed + d.off) % 1) * d.len);
        d.el.setAttribute('cx', p.x); d.el.setAttribute('cy', p.y);
      });
      raf = requestAnimationFrame(tick);
    }
    function stopDots() { if (raf) cancelAnimationFrame(raf); raf = null; }

    /* ---------- selection / highlight ---------- */
    function select(id) {
      sel = id; selEdge = null;
      render();
      if (opts.onSelect) opts.onSelect(id ? nodeById(id) : null);
    }
    function flash(id, kind) {
      var el = layer.querySelector('.sdl-node[data-id="' + id + '"]');
      if (!el) return;
      el.classList.remove('flash', 'bad'); void el.offsetWidth;
      el.classList.add(kind || 'flash');
      setTimeout(function () { el.classList.remove(kind || 'flash'); }, 1600);
    }
    function focusNode(id) {
      var n = nodeById(id);
      if (!n) return;
      var r = root.getBoundingClientRect();
      var sx = n.x * view.z + view.x, sy = n.y * view.z + view.y;
      if (sx < 10 || sy < 10 || sx + NW * view.z > r.width - 10 || sy + NH * view.z > r.height - 10) {
        view.x = r.width / 2 - (n.x + NW / 2) * view.z;
        view.y = r.height / 2 - (n.y + NH / 2) * view.z;
        applyView();
      }
      select(id);
      flash(id);
    }

    /* ---------- pointer handling ---------- */
    var drag = null;
    root.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      var t = ev.target;
      if (t.closest('.n-x')) { ev.preventDefault(); removeNode(t.closest('.sdl-node').dataset.id); return; }
      if (t.closest('.e-x')) { ev.preventDefault(); removeEdge(t.closest('.e-x').dataset.eid); return; }
      if (t.isContentEditable) return;
      var nodeEl = t.closest('.sdl-node');
      var start = { x: ev.clientX, y: ev.clientY };
      if (t.closest('.sdl-port.out')) {
        drag = { kind: 'link', from: nodeEl.dataset.id, start: start, moved: false };
      } else if (nodeEl) {
        var n = nodeById(nodeEl.dataset.id);
        drag = { kind: 'node', id: n.id, start: start, ox: n.x, oy: n.y, before: clone(design), moved: false };
      } else if (t.classList && t.classList.contains('e-hit')) {
        drag = { kind: 'edge', eid: t.dataset.eid, start: start, moved: false };
      } else {
        drag = { kind: 'pan', start: start, vx: view.x, vy: view.y, moved: false };
      }
      try { root.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      ev.preventDefault();
    });
    root.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var dx = ev.clientX - drag.start.x, dy = ev.clientY - drag.start.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
      if (!drag.moved) return;
      if (drag.kind === 'pan') {
        view.x = drag.vx + dx; view.y = drag.vy + dy; applyView();
      } else if (drag.kind === 'node') {
        var n = nodeById(drag.id);
        n.x = snap(drag.ox + dx / view.z); n.y = snap(drag.oy + dy / view.z);
        var el = layer.querySelector('.sdl-node[data-id="' + n.id + '"]');
        if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
        layer.querySelectorAll('.e-flow,.e-x').forEach(function (m) { m.remove(); });
        renderEdges();
      } else if (drag.kind === 'link') {
        var a = portPos(nodeById(drag.from), 'out'), p = toWorld(ev.clientX, ev.clientY);
        temp.setAttribute('d', curve(a, p));
      }
    });
    function endDrag(ev) {
      if (!drag) return;
      var d = drag; drag = null;
      temp.setAttribute('d', '');
      if (d.kind === 'node') {
        if (d.moved) {
          render();
          if (opts.onCommit) opts.onCommit(d.before, 'move');
        } else nodeTap(d.id);
      } else if (d.kind === 'link') {
        if (d.moved) {
          var under = document.elementFromPoint(ev.clientX, ev.clientY);
          var target = under && under.closest && under.closest('.sdl-node');
          if (target) tryConnect(d.from, target.dataset.id);
        } else {
          connectFrom = d.from; render();
          toast('Now tap the node to connect ' + nodeById(d.from).label + ' to. Tap empty space to cancel.', 0);
        }
      } else if (d.kind === 'edge') {
        selEdge = d.eid; sel = null; render();
        if (opts.onSelect) opts.onSelect(null);
      } else if (d.kind === 'pan' && !d.moved) {
        if (connectFrom) { connectFrom = null; clearToast(); }
        if (sel || selEdge) { selEdge = null; select(null); } else render();
      }
    }
    root.addEventListener('pointerup', endDrag);
    root.addEventListener('pointercancel', function () { drag = null; temp.setAttribute('d', ''); });

    function nodeTap(id) {
      if (connectFrom && connectFrom !== id) {
        var from = connectFrom; connectFrom = null;
        tryConnect(from, id);
        if (connectMode) toast('Connect mode: tap the node the traffic comes FROM.', 0);
        return;
      }
      if (connectMode) {
        connectFrom = id; render();
        toast('Now tap the node ' + nodeById(id).label + ' sends traffic TO.', 0);
        return;
      }
      if (connectFrom === id) { connectFrom = null; clearToast(); }
      var now = Date.now();
      if (lastTap.id === id && now - lastTap.t < 400) { lastTap = { id: null, t: 0 }; rename(id); return; }
      lastTap = { id: id, t: now };
      select(id);
    }
    var lastTap = { id: null, t: 0 };

    root.addEventListener('keydown', function (ev) {
      var el = ev.target.closest && ev.target.closest('.sdl-node');
      if (el && !ev.target.isContentEditable && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); nodeTap(el.dataset.id); }
    });
    root.addEventListener('wheel', function (ev) {
      if (!ev.ctrlKey && !ev.metaKey) return; // plain wheel scrolls the page; pinch / ctrl+wheel zooms
      ev.preventDefault();
      zoomAt(ev.deltaY < 0 ? 1.1 : 1 / 1.1, ev.clientX, ev.clientY);
    }, { passive: false });

    function rename(id) {
      var el = layer.querySelector('.sdl-node[data-id="' + id + '"] .n-label');
      if (!el) return;
      var n = nodeById(id), old = n.label;
      el.contentEditable = 'true';
      el.focus();
      var range = document.createRange(); range.selectNodeContents(el);
      var s = window.getSelection(); s.removeAllRanges(); s.addRange(range);
      function done(save) {
        el.removeEventListener('blur', onBlur); el.removeEventListener('keydown', onKey);
        var v = el.textContent.trim().slice(0, 40);
        el.contentEditable = 'false';
        if (save && v && v !== old) setProp(id, 'label', v); else render();
      }
      function onBlur() { done(true); }
      function onKey(e) {
        if (e.key === 'Enter') { e.preventDefault(); done(true); }
        if (e.key === 'Escape') { e.preventDefault(); el.textContent = old; done(false); }
        e.stopPropagation();
      }
      el.addEventListener('blur', onBlur); el.addEventListener('keydown', onKey);
    }

    function setProp(id, key, value) {
      var n = nodeById(id);
      if (!n || n[key] === value) return;
      commit(function () { n[key] = value; }, 'edit');
      if (opts.onSelect && sel === id) opts.onSelect(n);
    }

    /* ---------- palette drag (mouse and touch) ---------- */
    function paletteDrag(type, ev) {
      var start = { x: ev.clientX, y: ev.clientY }, ghost = null, moved = false;
      function move(e) {
        if (!moved && Math.abs(e.clientX - start.x) + Math.abs(e.clientY - start.y) > 6) {
          moved = true;
          ghost = document.createElement('div');
          ghost.className = 'sdl-ghost';
          ghost.innerHTML = '<span>' + C[type].icon + '</span> ' + esc(C[type].short);
          document.body.appendChild(ghost);
        }
        if (ghost) { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; }
      }
      function up(e) {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (ghost) ghost.remove();
        if (!moved) { addNode(type); return; }
        if (e.type === 'pointercancel') return;
        var r = root.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          var p = toWorld(e.clientX, e.clientY);
          addNode(type, p.x - NW / 2, p.y - NH / 2);
        }
      }
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    }

    applyView();
    render();

    return {
      get design() { return design; },
      setDesign: function (d, keepView) {
        design = clone(d);
        design.nodes.forEach(function (n) { if (!n.count) n.count = 1; });
        sel = null; selEdge = null; connectFrom = null;
        render();
        if (!keepView) fit();
        if (opts.onSelect) opts.onSelect(null);
      },
      addNode: addNode, removeNode: removeNode, setProp: setProp,
      select: select, focusNode: focusNode, rename: rename,
      deleteSelected: function () {
        if (sel) { removeNode(sel); return true; }
        if (selEdge) { removeEdge(selEdge); return true; }
        return false;
      },
      setResult: function (r) { result = r; render(); },
      setConnectMode: function (on) {
        connectMode = on; connectFrom = null;
        if (on) toast('Connect mode: tap the node the traffic comes FROM, then the node it goes TO.', 0); else clearToast();
        render();
      },
      cancel: function () { connectFrom = null; clearToast(); select(null); },
      autoArrange: autoArrange, fit: fit,
      zoom: function (f) { zoomAt(f); },
      paletteDrag: paletteDrag, toast: toast
    };
  };
})();
