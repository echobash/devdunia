/* System Design Lab — load levels.
   static  = share of requests that are images/CSS/JS
   read    = share of the remaining (dynamic) requests that are reads; the rest are writes
   avail   = true when the design must survive any one server dying
   ref     = a reference design, used ONLY for "Show a solution" and the cost comparison.
             Grading never compares against it. */
(function () {
  'use strict';
  var SDL = (window.SDL = window.SDL || {});

  // Build a design from a compact spec: nodes [key, type, count, label?, extra?], edges [from, to].
  function ref(nodes, edges) {
    var C = SDL.COMPONENTS, seen = {};
    return {
      nodes: nodes.map(function (n) {
        var t = n[1];
        seen[t] = (seen[t] || 0) + 1;
        var node = { id: n[0], type: t, x: 0, y: 0, count: n[2] || 1,
          label: n[3] || (t === 'client' ? 'Users' : C[t].short + ' #' + seen[t]) };
        if (t === 'shard') node.shardKey = 'user_id';
        return node;
      }),
      edges: edges.map(function (e, i) { return { id: 'e' + (i + 1), from: e[0], to: e[1] }; })
    };
  }

  SDL.LEVELS = [
    { rps: 1, tag: '1', title: 'Hello, World',
      story: 'Your side project just went live. One request a second, and most of it is you hitting refresh.',
      static: 0.2, read: 0.8, avail: false,
      hint: 'Keep it simple: Users → App Server → DB Primary.',
      ref: function () { return ref([['c', 'client'], ['a', 'app_s'], ['d', 'db']], [['c', 'a'], ['a', 'd']]); } },

    { rps: 100, tag: '100', title: 'The group chat found it',
      story: 'Someone dropped your link in the college WhatsApp group. 100 requests a second.',
      static: 0.3, read: 0.8, avail: false,
      hint: 'One server still does the job, but a small one would be at its limit.',
      ref: function () { return ref([['c', 'client'], ['a', 'app_l'], ['d', 'db']], [['c', 'a'], ['a', 'd']]); } },

    { rps: 500, tag: '500', title: 'An influencer tweeted you',
      story: 'A tech influencer with 200k followers shared your app. 500 requests a second.',
      static: 0.3, read: 0.8, avail: false,
      hint: 'One server is no longer enough. Several servers need something in front to share the work.',
      ref: function () { return ref([['c', 'client'], ['lb', 'lb'], ['a', 'app_l', 2], ['d', 'db']],
        [['c', 'lb'], ['lb', 'a'], ['a', 'd']]); } },

    { rps: 1000, tag: '1K', title: 'Front page of Hacker News',
      story: 'You hit the front page of Hacker News. 1,000 requests a second, and everyone opens the same few pages.',
      static: 0.4, read: 0.85, avail: false,
      hint: 'The database is busy answering the same reads again and again. Remember them somewhere fast.',
      ref: function () { return ref([['c', 'client'], ['lb', 'lb'], ['a', 'app_l', 4], ['k', 'cache'], ['d', 'db']],
        [['c', 'lb'], ['lb', 'a'], ['a', 'k'], ['k', 'd']]); } },

    { rps: 10000, tag: '10K', title: 'A big YouTuber reviewed it',
      story: 'A creator with 5M subscribers reviewed your app, and your first business customers now expect it never to go down. 10,000 requests a second.',
      static: 0.6, read: 0.95, avail: true,
      hint: 'Static files belong on a CDN. Reads need more than one database. And no single box may be able to take you down.',
      ref: function () { return ref([['c', 'client'], ['dns', 'dns'], ['cdn', 'cdn'], ['lb1', 'lb'], ['lb2', 'lb'],
        ['a', 'app_l', 15], ['k', 'cache'], ['d', 'db'], ['r', 'replica', 2]],
        [['c', 'dns'], ['dns', 'cdn'], ['cdn', 'lb1'], ['cdn', 'lb2'], ['lb1', 'a'], ['lb2', 'a'], ['a', 'k'], ['k', 'd'], ['d', 'r']]); } },

    { rps: 50000, tag: '50K', title: 'Festival sale day',
      story: 'Big festival sale. Shoppers and price-scraping bots all arrive at once. 50,000 requests a second.',
      static: 0.6, read: 0.97, avail: true,
      hint: 'Protect the servers from bots and spikes, and stop writes from hammering the primary directly.',
      ref: function () { return ref([['c', 'client'], ['dns', 'dns'], ['cdn', 'cdn'], ['g', 'gateway', 2], ['lb', 'lb', 3],
        ['a', 'app_l', 75], ['k', 'cache'], ['q', 'queue'], ['w', 'worker', 5], ['d', 'db'], ['r', 'replica', 6]],
        [['c', 'dns'], ['dns', 'cdn'], ['cdn', 'g'], ['g', 'lb'], ['lb', 'a'], ['a', 'k'], ['a', 'q'], ['q', 'w'], ['w', 'd'], ['k', 'd'], ['d', 'r']]); } },

    { rps: 100000, tag: '100K', title: 'You are a real company now',
      story: 'Millions of users a day. Even with a queue, one primary database can\'t keep up with the writes. 100,000 requests a second.',
      static: 0.65, read: 0.97, avail: true,
      hint: 'When one primary can\'t take the writes, split the data across several primaries.',
      ref: function () { return ref([['c', 'client'], ['dns', 'dns'], ['cdn', 'cdn'], ['g', 'gateway', 3], ['lb', 'lb', 6],
        ['a', 'app_l', 130], ['k', 'cache', 2], ['q', 'queue'], ['w', 'worker', 8], ['s', 'shard', 3], ['r', 'replica', 10]],
        [['c', 'dns'], ['dns', 'cdn'], ['cdn', 'g'], ['g', 'lb'], ['lb', 'a'], ['a', 'k'], ['a', 'q'], ['q', 'w'], ['w', 's'], ['k', 's'], ['s', 'r']]); } },

    { rps: 1000000, tag: '1M', title: 'World Cup final, live scores',
      story: 'Boss level. The whole country is refreshing live scores at the same time. 1,000,000 requests a second.',
      static: 0.7, read: 0.98, avail: true,
      hint: 'Everything, at scale. Let the numbers on each box tell you how many of each you need.',
      ref: function () { return ref([['c', 'client'], ['dns', 'dns'], ['cdn', 'cdn'], ['g', 'gateway', 25], ['lb', 'lb', 45],
        ['a', 'app_l', 1100], ['k', 'cache', 9], ['q', 'queue'], ['w', 'worker', 45], ['s', 'shard', 10], ['r', 'replica', 85]],
        [['c', 'dns'], ['dns', 'cdn'], ['cdn', 'g'], ['g', 'lb'], ['lb', 'a'], ['a', 'k'], ['a', 'q'], ['q', 'w'], ['w', 's'], ['k', 's'], ['s', 'r']]); } }
  ];

  SDL.levelMix = function (L) {
    var stat = L.rps * L.static, dyn = L.rps - stat;
    return { s: stat, r: dyn * L.read, w: dyn * (1 - L.read) };
  };
})();
