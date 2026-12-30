// Validates a 54-letter facelet string (URFDLB order) and solves it with cubejs (Kociemba two-phase).
function svCore(KC, fl){
  var j = KC.fromString(fl).toJSON();
  var isPerm = function(a,n){ return a.length===n && new Set(a).size===n && a.every(function(v){return v>=0&&v<n;}); };
  if(!isPerm(j.cp,8) || !isPerm(j.ep,12)) return {error:'pieces'};
  if(j.co.reduce(function(a,b){return a+b;},0)%3) return {error:'twist'};
  if(j.eo.reduce(function(a,b){return a+b;},0)%2) return {error:'flip'};
  var par = function(a){ var s=0; for(var i=0;i<a.length;i++) for(var k=i+1;k<a.length;k++) if(a[i]>a[k]) s++; return s%2; };
  if(par(j.cp)!==par(j.ep)) return {error:'parity'};
  var c = KC.fromString(fl);
  if(c.isSolved()) return {solution:''};
  return {solution:c.solve()};
}
