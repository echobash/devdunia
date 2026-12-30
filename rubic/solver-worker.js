importScripts('lib/cube.js','lib/solve.js','solver-core.js');
var ready=false;
onmessage=function(e){
  try{
    if(!ready){ postMessage({status:'init'}); self.Cube.initSolver(); ready=true; }
    postMessage({status:'solving'});
    postMessage(svCore(self.Cube, e.data.fl));
  }catch(err){ postMessage({error:'crash'}); }
};
