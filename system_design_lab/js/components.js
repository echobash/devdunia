/* System Design Lab — component catalogue.
   This is the ONLY file that holds capacity, cost and tuning numbers.
   They are round teaching numbers, not benchmarks. Tune freely. */
(function () {
  'use strict';
  var SDL = (window.SDL = window.SDL || {});

  // Tuning knobs used by the simulator.
  SDL.NUM = {
    cacheHit: 0.8,      // share of reads a cache answers without touching the DB
    workerBatch: 0.5,   // workers batch inserts, so each queued write costs the DB half
    warnAt: 0.7,        // above this utilisation a node has no headroom (amber)
    overCostRatio: 2    // cost above this multiple of the reference design → warning
  };

  /* Fields:
     cap        requests/sec one unit handles (null = unlimited / managed)
     readCap, writeCap   for databases
     cost       ₹ per unit per month
     managed    run by a cloud provider; never counted as a single point of failure
     scalable   the node has a ×count (identical units behind one box)
     rank       column for auto-arrange (left → right) */
  SDL.COMPONENTS = {
    client:  { name: 'Client / Users', short: 'Users', icon: '👥', color: '#1a1410', cap: null, cost: 0, managed: true, scalable: false, rank: 0,
      capText: 'source of traffic',
      help: 'Everyone using your app. It sends the level\'s requests per second into your design. You need exactly one.' },
    dns:     { name: 'DNS', short: 'DNS', icon: '🧭', color: '#6c4ab6', cap: null, cost: 100, managed: true, scalable: false, rank: 1,
      capText: 'managed · unlimited',
      help: 'Turns your domain name into IP addresses. With several load balancers, DNS spreads users across them. Required at 10,000 RPS and above.' },
    cdn:     { name: 'CDN', short: 'CDN', icon: '🌍', color: '#0d9488', cap: null, cost: 2000, managed: true, scalable: false, rank: 2,
      capText: 'serves all static files',
      help: 'Edge servers near your users. They serve images, CSS and JS (the level\'s static share) so that traffic never reaches your servers.' },
    gateway: { name: 'API Gateway / Rate Limiter', short: 'Rate Limiter', icon: '🚦', color: '#ff8c42', cap: 20000, cost: 3000, managed: false, scalable: true, rank: 3,
      capText: '20,000 RPS',
      help: 'Checks every request: auth, rate limits, bot blocking. Protects the servers behind it from spikes. Recommended at 50,000 RPS and above.' },
    lb:      { name: 'Load Balancer', short: 'Load Balancer', icon: '⚖️', color: '#1d6fb8', cap: 10000, cost: 1500, managed: false, scalable: true, rank: 4,
      capText: '10,000 RPS',
      help: 'Splits traffic evenly across the servers behind it. One load balancer is a single point of failure, so use 2+ when uptime matters.' },
    app_s:   { name: 'App Server (small)', short: 'App Server', icon: '🖥️', color: '#3fa34d', cap: 100, cost: 1000, managed: false, scalable: true, rank: 5, kind: 'app',
      capText: '100 RPS',
      help: 'Runs your code. Small and cheap: about 100 requests per second each.' },
    app_l:   { name: 'App Server (large)', short: 'App Server L', icon: '🗄️', color: '#2f7d3b', cap: 400, cost: 4000, managed: false, scalable: true, rank: 5, kind: 'app',
      capText: '400 RPS',
      help: 'Runs your code on a bigger machine: about 400 requests per second each, for 4× the price of a small one.' },
    cache:   { name: 'Cache (Redis)', short: 'Cache', icon: '⚡', color: '#e63946', cap: 50000, cost: 3000, managed: false, scalable: true, rank: 6,
      capText: '50,000 RPS · 80% hits',
      help: 'Keeps hot data in memory. It answers 80% of reads itself; only misses reach the database. Wire App → Cache → DB, or App → Cache plus App → DB.' },
    queue:   { name: 'Message Queue', short: 'Queue', icon: '📬', color: '#8a4fff', cap: null, cost: 1500, managed: true, scalable: false, rank: 6,
      capText: 'managed · buffers writes',
      help: 'Apps drop writes into the queue and move on. Workers drain it at a steady pace and batch the inserts, so each write costs the database half.' },
    storage: { name: 'Object Storage (S3)', short: 'Object Storage', icon: '🪣', color: '#a0522d', cap: null, cost: 500, managed: true, scalable: false, rank: 6,
      capText: 'unlimited · files only',
      help: 'Stores files and media. It only takes static traffic; reads and writes of data belong in a database.' },
    worker:  { name: 'Worker', short: 'Worker', icon: '👷', color: '#b5179e', cap: 200, cost: 1000, managed: false, scalable: true, rank: 7,
      capText: '200 jobs/s',
      help: 'Takes jobs off the queue and writes them to the database in batches. About 200 jobs per second each.' },
    db:      { name: 'DB Primary', short: 'DB Primary', icon: '🛢️', color: '#1a1410', readCap: 1000, writeCap: 500, cost: 6000, managed: false, scalable: false, rank: 8,
      capText: '500 writes/s + 1,000 reads/s',
      help: 'The source of truth. Handles 1,000 reads/s or 500 writes/s (mixes share the budget). With read replicas attached, reads go to the replicas and the primary keeps the writes.' },
    shard:   { name: 'DB Shard', short: 'DB Shard', icon: '🧩', color: '#5a3e2b', readCap: 1000, writeCap: 500, cost: 6000, managed: false, scalable: true, rank: 8,
      capText: 'one primary per shard',
      help: 'Splits the data across several primaries by a shard key (e.g. user_id). Each shard adds another primary\'s read and write capacity. Use ×count for the number of shards.' },
    replica: { name: 'DB Read Replica', short: 'Read Replica', icon: '🪞', color: '#457b9d', readCap: 1000, cost: 5000, managed: false, scalable: true, rank: 9,
      capText: '1,000 reads/s · reads only',
      help: 'A read-only copy of a primary or shard. Connect Primary → Replica. It takes reads off the primary and can be promoted if the primary dies. It can never take writes.' }
  };

  // Which component types count as what.
  SDL.isApp = function (t) { return t === 'app_s' || t === 'app_l'; };
  SDL.STORE = ['db', 'replica', 'shard'];
  SDL.WSTORE = ['db', 'shard'];
  SDL.ENTRY = ['dns', 'lb', 'gateway', 'app_s', 'app_l'];

  // Legal directed connections: from → allowed targets.
  var APPS = ['app_s', 'app_l'];
  SDL.LINKS = {
    client:  ['dns', 'cdn', 'lb', 'gateway'].concat(APPS),
    dns:     ['cdn', 'lb', 'gateway'].concat(APPS),
    cdn:     ['lb', 'gateway', 'storage'].concat(APPS),
    gateway: ['lb'].concat(APPS),
    lb:      ['gateway'].concat(APPS),
    app_s:   ['cache', 'db', 'replica', 'shard', 'queue', 'storage'],
    app_l:   ['cache', 'db', 'replica', 'shard', 'queue', 'storage'],
    cache:   ['db', 'replica', 'shard'],
    queue:   ['worker'],
    worker:  ['db', 'shard'],
    db:      ['replica'],
    shard:   ['replica'],
    replica: [],
    storage: []
  };

  function group(t) { return SDL.isApp(t) ? 'app' : t; }

  // Plain-English reasons for the connections people most often try.
  var REASONS = {
    'client>db': 'Users must never talk to the database directly: anyone could read or delete your data. Put an App Server in between.',
    'client>shard': 'Users must never talk to the database directly. Put an App Server in between.',
    'client>replica': 'Users must never talk to the database directly, even a read-only copy. Put an App Server in between.',
    'client>cache': 'The cache is private to your app servers. Users reach it through an App Server.',
    'client>queue': 'Users don\'t write to the queue. Your App Server does, after checking the request.',
    'client>worker': 'Workers only take jobs from a Message Queue.',
    'client>storage': 'Serve files to users through the CDN (Users → CDN → Object Storage).',
    'lb>db': 'A load balancer only forwards HTTP traffic to servers. The database sits behind your App Servers.',
    'lb>cache': 'A load balancer only forwards traffic to servers. Your App Servers talk to the cache.',
    'lb>lb': 'Chaining load balancers adds a hop for nothing. Put DNS in front of several LBs instead.',
    'app>app': 'App servers don\'t forward traffic to each other. Put a Load Balancer in front of them.',
    'app>lb': 'Traffic flows inward: Load Balancer → App Server, not the other way.',
    'app>worker': 'Apps hand work to workers through a Message Queue (App → Queue → Worker).',
    'cache>app': 'Arrows point in the direction requests travel: App → Cache.',
    'replica>db': 'Replication flows from the primary: DB Primary → Read Replica.',
    'replica>app': 'Arrows point in the direction requests travel: App → Replica.',
    'db>app': 'Arrows point in the direction requests travel: App → DB.',
    'db>db': 'To add database capacity, use Read Replicas (for reads) or DB Shards (for writes).',
    'worker>queue': 'Workers consume from the queue: Queue → Worker.',
    'queue>db': 'Something has to take jobs off the queue. Add a Worker: Queue → Worker → DB.'
  };

  SDL.canLink = function (fromType, toType) {
    var ok = (SDL.LINKS[fromType] || []).indexOf(toType) !== -1;
    if (ok) return { ok: true };
    var key = group(fromType) + '>' + group(toType);
    var C = SDL.COMPONENTS;
    var reason = REASONS[key];
    if (!reason) {
      var allowed = (SDL.LINKS[fromType] || []).map(function (t) { return C[t].short; })
        .filter(function (v, i, a) { return a.indexOf(v) === i; });
      reason = C[fromType].short + ' can\'t send traffic to ' + C[toType].short + '. ' +
        (allowed.length ? C[fromType].short + ' connects to: ' + allowed.join(', ') + '.' :
          C[fromType].short + ' is an end point; nothing leaves it.');
    }
    return { ok: false, reason: reason };
  };
})();
