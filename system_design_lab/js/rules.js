/* System Design Lab — design rules.
   Every rule returns { severity: 'fail'|'warn'|'ok', nodeId, title, why, fix }.
   The verdict comes from the simulation, never from comparing with a fixed answer. */
(function () {
  'use strict';
  var SDL = (window.SDL = window.SDL || {});

  function fmt(n) {
    if (n >= 100) return Math.round(n).toLocaleString('en-US');
    if (n >= 10) return (Math.round(n * 10) / 10).toLocaleString('en-US');
    return (Math.round(n * 100) / 100).toLocaleString('en-US');
  }
  function pct(u) { return Math.round(u * 100) + '%'; }
  function rupees(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  SDL.fmt = fmt; SDL.pct = pct; SDL.rupees = rupees;

  function name(n) { return n.label + ((n.count || 1) > 1 ? ' (×' + n.count + ')' : ''); }

  var OVERLOAD_FIX = {
    lb: 'Raise the ×count, or add another Load Balancer with DNS in front to spread users across them.',
    gateway: 'Raise the ×count of the rate limiter so the checks are shared.',
    app_s: 'Raise the ×count behind the load balancer, or switch to Large app servers (400 RPS each).',
    app_l: 'Raise the ×count behind the load balancer. Each large server handles about 400 RPS.',
    cache: 'Raise the cache ×count (a Redis cluster) so reads are spread across nodes.',
    worker: 'Raise the worker ×count so the queue drains as fast as it fills.',
    replica: 'Raise the replica ×count; each replica answers about 1,000 reads/s.'
  };

  SDL.evaluate = function (design, levelIdx) {
    var C = SDL.COMPONENTS, N = SDL.NUM, L = SDL.LEVELS[levelIdx];
    var sim = SDL.simulate(design, L);
    var rules = [], byId = sim.byId;
    function add(severity, nodeId, title, why, fix) {
      rules.push({ severity: severity, nodeId: nodeId || null, title: title, why: why, fix: fix || '' });
    }
    var nodes = design.nodes;
    var reachNodes = nodes.filter(function (n) { return sim.reach[n.id]; });
    function has(types) { return reachNodes.some(function (n) { return types.indexOf(n.type) !== -1; }); }
    function units(types) {
      return reachNodes.filter(function (n) { return types.indexOf(n.type) !== -1; })
        .reduce(function (a, n) { return a + Math.max(1, n.count || 1); }, 0);
    }
    var gen = sim.gen, demand = gen.s + gen.r + gen.w;

    /* ---------- structure ---------- */
    if (!sim.clientId) {
      add('fail', null, 'There are no users',
        'Traffic starts at the Users node. Without it there is nothing to simulate.',
        'Drag "Client / Users" from the palette onto the canvas and connect it to your first component.');
    }
    if (sim.clients > 1) {
      var extra = nodes.filter(function (n) { return n.type === 'client'; })[1];
      add('warn', extra.id, 'More than one Users node',
        'One Users node already stands for all of your traffic. The extra ones send nothing.',
        'Delete the extra Users nodes.');
    }
    if (sim.cycle.length) {
      add('fail', sim.cycle[0], 'Traffic goes round in a loop',
        'Requests that loop back into an earlier component never finish. In real life, that is a request storm that takes everything down.',
        'Delete one of the arrows in the loop so traffic always flows forward, from users towards databases.');
    }
    if (sim.clientId && !has(SDL.STORE)) {
      add('fail', sim.clientId, 'No path from Users to a database',
        'Your app has nowhere to keep or read data. Every request that needs data fails.',
        'Connect Users → App Server → DB Primary (put a load balancer in the middle when you have several servers).');
    }

    nodes.forEach(function (n) {
      if (n.type === 'shard' && !(n.shardKey || '').trim()) {
        add('fail', n.id, name(n) + ' has no shard key',
          'A shard key (like user_id) decides which shard a row lives on. Without one, the app can\'t find anyone\'s data.',
          'Select the shard and type a shard key, e.g. user_id.');
      }
    });

    // Several app servers must sit behind a load balancer (or gateway).
    var appNodes = reachNodes.filter(function (n) { return SDL.isApp(n.type); });
    var appUnits = units(['app_s', 'app_l']);
    if (appUnits >= 2) {
      var bare = appNodes.filter(function (n) {
        return sim.parents[n.id].some(function (p) {
          var t = byId[p].type; return sim.reach[p] && t !== 'lb' && t !== 'gateway';
        });
      });
      bare.forEach(function (n) {
        add('fail', n.id, name(n) + ' has no Load Balancer in front',
          'You run ' + appUnits + ' app servers, but users reach ' + n.label + ' directly. Nothing shares the traffic fairly, and a dead server keeps getting requests.',
          'Put a Load Balancer between the users (or CDN) and all your app servers.');
      });
    }

    /* ---------- lost traffic ---------- */
    var LOST = {
      'no-entry': ['Users have nowhere to go', 'The Users node is not connected to anything that serves requests.', 'Connect Users to an App Server, Load Balancer, CDN or DNS.'],
      'cdn-no-origin': ['The CDN has no origin servers', 'The CDN serves static files, but API requests (reads and writes) need your servers. Nothing is connected behind it.', 'Connect CDN → Load Balancer (or App Server).'],
      'no-servers': ['Nothing behind this component', 'It accepts traffic but has no servers to forward it to, so every request dies here.', 'Connect it to your App Servers.'],
      'app-no-read': ['App Server can\'t read data', 'Reads arrive, but this server is not connected to a cache or database.', 'Connect the App Server to a Cache or DB Primary.'],
      'app-no-write': ['App Server can\'t save data', 'Writes arrive, but this server has no DB Primary, shard or queue to save them to.', 'Connect the App Server to a DB Primary (or Queue → Worker → DB).'],
      'write-replica': ['Writes sent to a Read Replica', 'A read replica is a read-only copy. It refuses writes, so every signup, order or like from this server fails.', 'Connect the App Server to the DB Primary for writes. Keep replicas for reads.'],
      'cache-no-miss': ['Cache misses have nowhere to go', '20% of reads are not in the cache and must be fetched from a database, but none is reachable from here.', 'Connect Cache → DB Primary, or App → DB Primary as well as App → Cache.'],
      'cache-no-write': ['Writes stop at the cache', 'The cache passes writes through to a database, but there is none behind it.', 'Connect Cache → DB Primary.'],
      'queue-no-worker': ['The queue has no workers', 'Writes go into the queue and are never taken out. The queue grows until it is full and the writes are lost.', 'Connect Queue → Worker → DB Primary.'],
      'worker-no-store': ['Workers have nowhere to write', 'Workers take jobs off the queue but have no database to save them to.', 'Connect Worker → DB Primary (or DB Shard).'],
      'storage-data': ['Data sent to Object Storage', 'Object storage holds files, not rows you query.', 'Send reads and writes to a database.']
    };
    var seenLost = {};
    sim.lost.forEach(function (l) {
      var k = l.nodeId + l.code;
      if (seenLost[k]) { seenLost[k].amount += l.amount; return; }
      seenLost[k] = l;
    });
    Object.keys(seenLost).forEach(function (k) {
      var l = seenLost[k], m = LOST[l.code], n = byId[l.nodeId];
      add('fail', l.nodeId, m[0] + ' (' + n.label + ')',
        m[1] + ' That is ' + fmt(l.amount) + ' requests/sec failing.', m[2]);
    });

    /* ---------- capacity ---------- */
    var peak = 0, peakNode = null;
    reachNodes.forEach(function (n) {
      var s = sim.st[n.id];
      if (!s.cap || s.load <= 0) return;
      if (s.util > peak) { peak = s.util; peakNode = n; }
      var t = n.type, cnt = Math.max(1, n.count || 1), who = name(n);
      if (s.util > 1) {
        if (t === 'db' || t === 'shard') {
          var readHeavy = s.localR / s.cap.r >= s.effW / s.cap.w;
          var dbFix = readHeavy ?
            (has(['cache']) ? 'Add Read Replicas (Primary → Replica) to take the reads.' : 'Put a Cache in front of the database (it answers 80% of reads), then add Read Replicas if that isn\'t enough.') :
            (has(['queue']) ? (t === 'shard' ? 'Raise the shard ×count.' : 'Shard the database: DB Shards split writes across several primaries.') : 'Send writes through a Message Queue + Workers (batched writes cost half), or shard the database.');
          add('fail', n.id, who + ' is ' + pct(s.util) + ' busy',
            who + ' gets ' + fmt(s.localR) + ' reads/s + ' + fmt(s.effW) + ' writes/s, but ' +
            (cnt > 1 ? 'together they handle ' : 'it handles ') + fmt(s.cap.r) + ' reads/s or ' + fmt(s.cap.w) +
            ' writes/s. Queries queue up, time out, and the whole app looks down.', dbFix);
        } else {
          var unit = t === 'worker' ? 'jobs/s' : (t === 'replica' ? 'reads/s' : 'RPS');
          var load = t === 'cache' ? s.inp.r + s.inp.w : (t === 'replica' ? s.localR : s.load);
          add('fail', n.id, who + ' is ' + pct(s.util) + ' busy',
            who + ' gets ' + fmt(load) + ' ' + unit + ' but ' + (cnt > 1 ? cnt + ' of them handle ' : 'handles ') + fmt(s.cap) +
            ' ' + unit + '. About ' + pct(1 - 1 / s.util) + ' of its requests are dropped.' +
            (t === 'worker' ? ' The queue backlog grows by ' + fmt(load - s.cap) + ' jobs every second, forever.' : ''),
            OVERLOAD_FIX[t] || 'Add capacity here.');
        }
      } else if (s.util >= N.warnAt) {
        add('warn', n.id, who + ' is at ' + pct(s.util),
          'It works, but there is no room for a traffic spike. Teams usually plan for about 70% at peak, so a sudden burst doesn\'t tip it over.',
          (OVERLOAD_FIX[t] || 'Add a little more capacity here.'));
      }
    });

    /* ---------- level-specific checks ---------- */
    if (L.rps >= 10000 && sim.clientId && !has(['dns'])) {
      add('fail', sim.clientId, 'No DNS at ' + fmt(L.rps) + ' RPS',
        'At this size you run several load balancers, maybe in several regions. DNS is what spreads users across them and stops sending people to one that has died.',
        'Connect Users → DNS → CDN / Load Balancers.');
    }
    var spofs = [];
    if (L.avail && sim.clientId) {
      spofs = SDL.findSPOF(design, L, sim);
      spofs.forEach(function (p) {
        var n = byId[p.nodeId];
        if (p.kind === 'db') {
          add('fail', n.id, name(n) + ' is a single point of failure',
            'This level requires surviving any one server dying. If ' + n.label + ' dies, ' +
            (n.type === 'shard' ? 'the users on that shard lose their data' : 'nothing can be saved') + ', and there is no copy to promote.',
            n.type === 'shard' ? 'Attach Read Replicas to the shards (Shard → Replica), at least ×' + p.need + ', one per shard.'
              : 'Attach a Read Replica (Primary → Replica). If the primary dies, the replica is promoted.');
        } else {
          add('fail', n.id, name(n) + ' is a single point of failure',
            'This level requires surviving any one server dying. If ' + n.label + ' dies, ' + pct(p.lostShare) +
            ' of requests fail, because nothing else can take its place.',
            n.type === 'lb' ? 'Add a second Load Balancer (or ×2) with DNS in front.' :
              'Raise its ×count to 2 or more, or add a second one in parallel.');
        }
      });
    }
    var lbUnits = units(['lb']);
    if (L.rps >= 10000 && lbUnits === 1) {
      var lbNode = reachNodes.filter(function (n) { return n.type === 'lb'; })[0];
      if (!spofs.some(function (p) { return p.nodeId === lbNode.id; })) {
        add('warn', lbNode.id, 'Only one Load Balancer',
          'Every request passes through it. If it dies, the whole site is down, however many servers sit behind it.',
          'Run two (×2) with DNS in front.');
      }
    }
    if (L.rps >= 50000 && !has(['gateway'])) {
      add('warn', null, 'No rate limiter at ' + fmt(L.rps) + ' RPS',
        'At this scale, bots, scrapers and retry storms are part of the traffic. Without a rate limiter they reach your servers and database unchecked.',
        'Put an API Gateway / Rate Limiter between the CDN and your load balancers.');
    }
    if (!has(['cache'])) {
      reachNodes.forEach(function (n) {
        var s = sim.st[n.id];
        if ((n.type === 'db' || n.type === 'shard') && s.cap && s.localR / s.cap.r > 0.5 && s.util <= 1) {
          add('warn', n.id, 'Reads are eating ' + n.label,
            'Reads use ' + pct(s.localR / s.cap.r) + ' of its read capacity, and most of them fetch the same popular rows again and again.',
            'Add a Cache (App → Cache → DB). It answers about 80% of reads from memory.');
        }
      });
    }

    /* ---------- cost ---------- */
    var cost = SDL.designCost(design), refDesign = L.ref(), refCost = SDL.designCost(refDesign);
    var fancy = reachNodes.filter(function (n) {
      return ['shard', 'queue', 'worker', 'replica', 'gateway'].indexOf(n.type) !== -1;
    });
    var overEng = false;
    if (L.rps <= 100 && fancy.length) {
      overEng = true;
      add('warn', fancy[0].id, 'Over-engineered for ' + fmt(L.rps) + ' RPS',
        'It works, but it costs ' + rupees(cost) + '/month for traffic one server handles (the simple design costs ' + rupees(refCost) + '/month). ' +
        'The ' + fancy.map(function (n) { return C[n.type].short; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ') +
        ' solves a problem you don\'t have yet, and every extra piece is another thing to run, monitor and fix at 3 a.m.',
        'Start with App Server → DB Primary. Add pieces when the numbers show you need them.');
    }
    if (!overEng && cost > refCost * N.overCostRatio) {
      add('warn', null, 'Expensive for this load',
        'Your design costs ' + rupees(cost) + '/month, ' + (Math.round(cost / refCost * 10) / 10) + '× the reference design (' + rupees(refCost) + '). Idle servers still get billed.',
        'Look for boxes that sit below about 30% busy and lower their ×count.');
    }
    nodes.forEach(function (n) {
      if (sim.clientId && !sim.reach[n.id]) {
        add('warn', n.id, n.label + ' is not connected',
          'No traffic reaches it, but you still pay ' + rupees(C[n.type].cost * Math.max(1, n.count || 1)) + '/month for it.',
          'Wire it into the design, or delete it.');
      }
    });

    /* ---------- what went right ---------- */
    var servedShare = demand > 0 ? sim.served.total / demand : 0;
    var fails = rules.filter(function (r) { return r.severity === 'fail'; }).length;
    if (sim.clientId && servedShare >= 0.999) {
      add('ok', null, 'All ' + fmt(demand) + ' requests/sec are served', 'Every static file, read and write completes.', '');
    }
    if (peakNode && peak < N.warnAt) {
      add('ok', peakNode.id, 'Healthy headroom everywhere',
        'The busiest component is ' + peakNode.label + ' at ' + pct(peak) + '. Everything stays under 70% at peak.', '');
    }
    reachNodes.forEach(function (n) {
      var s = sim.st[n.id];
      if (n.type === 'cdn' && s.served > 0) add('ok', n.id, 'CDN serves ' + fmt(s.served) + ' static requests/sec', 'Those images and scripts never touch your servers.', '');
      if (n.type === 'cache' && s.hits > 0) add('ok', n.id, n.label + ' answers ' + fmt(s.hits) + ' reads/s', 'That is 80% of reads that never reach the database.', '');
    });
    if (L.avail && sim.clientId && !spofs.length && has(SDL.STORE)) {
      add('ok', null, 'Survives any one server dying', 'Every box either has a twin (×2 or more) or a replica that can be promoted.', '');
    }
    add('ok', null, 'Costs ' + rupees(cost) + '/month',
      'Reference design for this level: ' + rupees(refCost) + '/month.', '');

    /* ---------- verdict and score ---------- */
    var warns = rules.filter(function (r) { return r.severity === 'warn'; }).length;
    var verdict = fails ? 'fail' : (warns ? 'warn' : 'pass');
    var correctness = fails ? Math.round(35 * servedShare) : 60;
    var headroom = fails ? 0 : (peak <= N.warnAt ? 20 : Math.max(0, Math.round(20 * (1 - (peak - N.warnAt) / (1 - N.warnAt)))));
    var ratio = refCost ? cost / refCost : 1;
    var costPts = ratio <= 1.25 ? 20 : Math.max(0, Math.round(20 * (1 - (ratio - 1.25) / 2.75)));
    var score = correctness + headroom + costPts;
    if (fails) score = Math.min(score, 45);

    return {
      verdict: verdict, rules: rules, sim: sim, cost: cost, refCost: refCost, peak: peak,
      served: servedShare, score: score, parts: { correctness: correctness, headroom: headroom, cost: costPts },
      fails: fails, warns: warns, level: L
    };
  };
})();
