/* System Design Lab — traffic simulator.
   Pushes a level's requests/sec from the Users node through the design graph.
   Requests come in three kinds: s (static files), r (reads), w (writes);
   wq are writes that arrive from queue workers (batched, so cheaper on the DB). */
(function () {
  'use strict';
  var SDL = (window.SDL = window.SDL || {});

  function zero() { return { s: 0, r: 0, w: 0, wq: 0 }; }
  function sum(v) { return v.s + v.r + v.w + v.wq; }

  /* opts.noCap: ignore capacities (used by the single-point-of-failure test).
     Returns per-node state, per-edge flow, what was served and what was lost. */
  SDL.simulate = function (design, level, opts) {
    opts = opts || {};
    var C = SDL.COMPONENTS, N = SDL.NUM;
    var nodes = design.nodes, byId = {}, kids = {}, parents = {}, edgeOf = {};
    nodes.forEach(function (n) { byId[n.id] = n; kids[n.id] = []; parents[n.id] = []; });
    design.edges.forEach(function (e) {
      if (!byId[e.from] || !byId[e.to] || e.from === e.to) return;
      if (kids[e.from].indexOf(e.to) !== -1) return;
      kids[e.from].push(e.to); parents[e.to].push(e.from);
      edgeOf[e.from + '>' + e.to] = e.id;
    });
    function type(id) { return byId[id].type; }
    function isStore(id) { return SDL.STORE.indexOf(type(id)) !== -1; }

    // Effective routing graph. A cache with no database behind it is "cache-aside":
    // its misses go to the databases its app servers are wired to.
    var eff = {}, virt = {};
    nodes.forEach(function (n) { eff[n.id] = kids[n.id].slice(); });
    nodes.forEach(function (c) {
      if (c.type !== 'cache' || kids[c.id].some(isStore)) return;
      parents[c.id].forEach(function (p) {
        if (!SDL.isApp(type(p))) return;
        kids[p].forEach(function (k) {
          if (isStore(k) && eff[c.id].indexOf(k) === -1) {
            eff[c.id].push(k);
            virt[c.id + '>' + k] = edgeOf[p + '>' + k];
          }
        });
      });
    });

    var clients = nodes.filter(function (n) { return n.type === 'client'; });
    var clientId = clients.length ? clients[0].id : null;

    // Reachability from the Users node.
    var reach = {};
    if (clientId) {
      var stack = [clientId]; reach[clientId] = true;
      while (stack.length) {
        var cur = stack.pop();
        eff[cur].forEach(function (k) { if (!reach[k]) { reach[k] = true; stack.push(k); } });
      }
    }

    // Topological order (Kahn). Nodes left over sit on a loop.
    var indeg = {}, order = [], q = [];
    nodes.forEach(function (n) { indeg[n.id] = 0; });
    nodes.forEach(function (n) { eff[n.id].forEach(function (k) { indeg[k]++; }); });
    nodes.forEach(function (n) { if (!indeg[n.id]) q.push(n.id); });
    while (q.length) {
      var id = q.shift(); order.push(id);
      eff[id].forEach(function (k) { if (--indeg[k] === 0) q.push(k); });
    }
    var cycle = nodes.filter(function (n) { return order.indexOf(n.id) === -1 && reach[n.id]; })
      .map(function (n) { return n.id; });

    var st = {}, flow = {};
    nodes.forEach(function (n) {
      st[n.id] = { inp: zero(), load: 0, util: 0, served: 0, dropped: 0, cap: null, localR: 0, effW: 0 };
    });
    design.edges.forEach(function (e) { flow[e.id] = 0; });

    var gen = SDL.levelMix(level);
    var served = { s: 0, r: 0, w: 0 }, lost = [];

    function loseIt(id, code, amount) {
      if (amount > 1e-9) lost.push({ nodeId: id, code: code, amount: amount });
    }
    function send(from, to, v) {
      var t = st[to].inp;
      t.s += v.s || 0; t.r += v.r || 0; t.w += v.w || 0; t.wq += v.wq || 0;
      var amt = (v.s || 0) + (v.r || 0) + (v.w || 0) + (v.wq || 0);
      var eid = edgeOf[from + '>' + to] || virt[from + '>' + to];
      if (eid) flow[eid] += amt;
    }
    function split(from, targets, v) {
      if (!targets.length) return false;
      var k = targets.length;
      targets.forEach(function (t) {
        send(from, t, { s: (v.s || 0) / k, r: (v.r || 0) / k, w: (v.w || 0) / k, wq: (v.wq || 0) / k });
      });
      return true;
    }

    order.forEach(function (id) {
      var n = byId[id], t = n.type, def = C[t], cnt = Math.max(1, n.count || 1), s = st[id];
      if (t === 'client' && id !== clientId) return;
      var v = t === 'client' ? { s: gen.s, r: gen.r, w: gen.w, wq: 0 } : s.inp;
      if (t === 'client') s.inp = { s: gen.s, r: gen.r, w: gen.w, wq: 0 };
      var total = sum(v);
      s.load = total;
      if (total <= 1e-12) return;

      function K(types) { return eff[id].filter(function (k) { return types.indexOf(type(k)) !== -1; }); }
      var app = SDL.isApp(t);

      // Utilisation of this node.
      var util = 0, reps = [];
      if (t === 'lb' || t === 'gateway' || app) { s.cap = def.cap * cnt; util = total / s.cap; }
      else if (t === 'cache') { s.cap = def.cap * cnt; util = (v.r + v.w) / s.cap; }
      else if (t === 'worker') { s.cap = def.cap * cnt; util = (v.w + v.wq) / s.cap; }
      else if (t === 'db' || t === 'shard') {
        reps = K(['replica']);
        s.localR = reps.length ? 0 : v.r;
        s.effW = v.w + v.wq * N.workerBatch;
        s.cap = { r: def.readCap * cnt, w: def.writeCap * cnt };
        util = s.localR / s.cap.r + s.effW / s.cap.w;
      } else if (t === 'replica') { s.cap = def.readCap * cnt; s.localR = v.r; util = v.r / s.cap; }
      if (opts.noCap) util = Math.min(util, 1);
      s.util = util;
      var f = util > 1 ? 1 / util : 1;
      var sv = { s: v.s * f, r: v.r * f, w: v.w * f, wq: v.wq * f };

      if (t === 'client' || t === 'dns') {
        var cdn = K(['cdn']), other = K(['dns', 'lb', 'gateway', 'app_s', 'app_l']);
        if (cdn.length) {
          split(id, cdn, { s: sv.s });
          if (!split(id, other, { r: sv.r, w: sv.w })) split(id, cdn, { r: sv.r, w: sv.w });
        } else if (!split(id, other, sv)) loseIt(id, 'no-entry', total);
      } else if (t === 'cdn') {
        served.s += sv.s; s.served += sv.s;
        if (!split(id, K(['lb', 'gateway', 'app_s', 'app_l']), { r: sv.r, w: sv.w })) loseIt(id, 'cdn-no-origin', sv.r + sv.w);
      } else if (t === 'lb' || t === 'gateway') {
        if (!split(id, K(['lb', 'gateway', 'app_s', 'app_l']), sv)) loseIt(id, 'no-servers', total * f);
      } else if (app) {
        var stor = K(['storage']);
        if (!split(id, stor, { s: sv.s })) { served.s += sv.s; s.served += sv.s; }
        var caches = K(['cache']), stores = K(SDL.STORE);
        if (sv.r > 0 && !split(id, caches, { r: sv.r }) && !split(id, stores, { r: sv.r })) loseIt(id, 'app-no-read', sv.r);
        if (sv.w > 0) {
          var queues = K(['queue']), ws = K(SDL.WSTORE);
          var wt = caches.filter(function (c) {
            return eff[c].some(function (k) { return SDL.WSTORE.indexOf(type(k)) !== -1; }) &&
              kids[c].some(isStore); // write-through only when the DB sits behind the cache
          });
          if (!split(id, queues, { w: sv.w }) && !split(id, ws, { w: sv.w }) && !split(id, wt, { w: sv.w })) {
            loseIt(id, K(['replica']).length ? 'write-replica' : 'app-no-write', sv.w);
          }
        }
        s.dropped = total * (1 - f);
      } else if (t === 'cache') {
        var hits = sv.r * N.cacheHit, miss = sv.r - hits;
        served.r += hits; s.served += hits; s.hits = hits;
        if (miss > 0 && !split(id, K(SDL.STORE), { r: miss })) loseIt(id, 'cache-no-miss', miss);
        if (sv.w > 0 && !split(id, K(SDL.WSTORE), { w: sv.w })) loseIt(id, 'cache-no-write', sv.w);
      } else if (t === 'db' || t === 'shard') {
        if (reps.length) split(id, reps, { r: v.r });      // read/write split: replicas take the reads
        else { served.r += v.r * f; s.served += v.r * f; }
        served.w += (v.w + v.wq) * f; s.served += (v.w + v.wq) * f;
      } else if (t === 'replica') {
        served.r += v.r * f; s.served += v.r * f;
      } else if (t === 'queue') {
        if (!split(id, K(['worker']), { w: v.w })) loseIt(id, 'queue-no-worker', v.w);
      } else if (t === 'worker') {
        if (!split(id, K(SDL.WSTORE), { wq: sv.w + sv.wq })) loseIt(id, 'worker-no-store', sv.w + sv.wq);
      } else if (t === 'storage') {
        served.s += v.s; s.served += v.s;
        loseIt(id, 'storage-data', v.r + v.w);
      }
      if (!app) s.dropped = total * (1 - f);
    });

    served.total = served.s + served.r + served.w;
    return { st: st, flow: flow, served: served, gen: gen, lost: lost, cycle: cycle, reach: reach,
      clientId: clientId, clients: clients.length, kids: kids, parents: parents, eff: eff, byId: byId };
  };

  /* Single-point-of-failure test: remove each non-managed box with ×1 in turn and see
     whether every read and write still completes. Databases survive only with a replica. */
  SDL.findSPOF = function (design, level, sim) {
    var C = SDL.COMPONENTS, out = [];
    var gen = sim.gen;
    design.nodes.forEach(function (n) {
      if (!sim.reach[n.id] || C[n.type].managed) return;
      if (n.type === 'db' || n.type === 'shard') {
        var need = n.type === 'db' ? 1 : Math.max(1, n.count || 1);
        var have = sim.kids[n.id].filter(function (k) { return sim.byId[k].type === 'replica'; })
          .reduce(function (a, k) { return a + Math.max(1, sim.byId[k].count || 1); }, 0);
        if (have < need) out.push({ nodeId: n.id, kind: 'db', need: need, have: have });
        return;
      }
      if ((n.count || 1) >= 2) return;
      var d2 = { nodes: design.nodes.filter(function (m) { return m.id !== n.id; }), edges: [] };
      var extra = 0;
      design.edges.forEach(function (e) { if (e.from !== n.id && e.to !== n.id) d2.edges.push(e); });
      if (n.type === 'cache') { // apps fall back to the database when the cache is gone
        sim.parents[n.id].forEach(function (p) {
          sim.kids[n.id].forEach(function (k) { d2.edges.push({ id: 'bypass' + (extra++), from: p, to: k }); });
        });
      }
      var r = SDL.simulate(d2, level, { noCap: true });
      var ok = r.served.r >= gen.r * 0.999 - 1e-9 && r.served.w >= gen.w * 0.999 - 1e-9 &&
        r.served.s >= gen.s * 0.999 - 1e-9;
      if (!ok) {
        var lostShare = 1 - r.served.total / (gen.s + gen.r + gen.w);
        out.push({ nodeId: n.id, kind: 'box', lostShare: lostShare });
      }
    });
    return out;
  };

  SDL.designCost = function (design) {
    var C = SDL.COMPONENTS;
    return design.nodes.reduce(function (a, n) { return a + C[n.type].cost * Math.max(1, n.count || 1); }, 0);
  };
})();
