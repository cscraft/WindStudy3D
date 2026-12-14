// WindStudy Play: 風の計算（WindStudy\docs\index.html の格子・マスク・Stam方式の流体・粒をコピー）
// 式・定数・処理順は元アプリと同じ。違いは「ページ共有の変数」を「1つの計算ごとの持ち物」にした点と、届いた度合い fresh の追加だけ。
// 【受け口】演出側（props.js / view.js / app.js）は、この sim の次の読み取り専用の値だけを使う:
//   速度場 u,v（格子上）／壁・開口の情報 solid, interior, exterior, lowObs, nearOpening／格子寸法 NX,NY,CELL,idx／strength, dirIndex
//   （fresh と粒 px,py は u,v と壁情報から導いた派生量）。将来、CFDや実測の速度場を使うときは、これらの配列を埋める側だけを差し替える。
(function(){
const WSP = window.WSP = window.WSP || {};
const T = 6, ITER = 24, LOW_PASS = 0.93, NP = 1400;
const FRESH_ADV = 0.8, STAG = 0.08, FRESH_DECAY = 0.0015;
const DIRS = [{n:'北西',x:.71,y:.71},{n:'北',x:0,y:1},{n:'北東',x:-.71,y:.71},{n:'西',x:1,y:0},{n:null},{n:'東',x:-1,y:0},{n:'南西',x:.71,y:-.71},{n:'南',x:0,y:-1},{n:'南東',x:-.71,y:-.71}];
WSP.DIRS = DIRS;

WSP.createSim = function(plan){
  const IMG_W = plan.width, IMG_H = plan.height;
  const CELL = Math.max(3, Math.ceil(Math.max(IMG_W, IMG_H) / 240));
  const NX = Math.floor(IMG_W/CELL), NY = Math.floor(IMG_H/CELL), N = NX*NY;
  const idx = (i,j)=> i + j*NX;
  const solid=new Uint8Array(N), interior=new Uint8Array(N), exterior=new Uint8Array(N), nearOpening=new Uint8Array(N), lowObs=new Uint8Array(N);
  const u=new Float32Array(N), v=new Float32Array(N), u0=new Float32Array(N), v0=new Float32Array(N), p=new Float32Array(N), div=new Float32Array(N);
  const fresh=new Float32Array(N), f0=new Float32Array(N);
  const px=new Float32Array(NP), py=new Float32Array(NP), plife=new Float32Array(NP);
  const sim = { NX, NY, N, CELL, IMG_W, IMG_H, idx, u, v, solid, interior, exterior, nearOpening, lowObs, fresh, px, py, NP,
    dirIndex:1, strength:0.7, stepCount:0, plan };

  function rasterSeg(arr, x1,y1,x2,y2, val, half){
    const len = Math.hypot(x2-x1,y2-y1), steps = Math.max(1, Math.ceil(len));
    for(let s=0;s<=steps;s++){ const x = x1+(x2-x1)*s/steps, y = y1+(y2-y1)*s/steps;
      for(let dy=-half;dy<=half;dy++) for(let dx=-half;dx<=half;dx++){ const i=Math.floor((x+dx)/CELL), j=Math.floor((y+dy)/CELL); if(i>=0&&i<NX&&j>=0&&j<NY) arr[idx(i,j)]=val; } }
  }
  function rasterRect(arr, x1,y1,x2,y2,val){
    for(let j=Math.floor(Math.min(y1,y2)/CELL); j<Math.ceil(Math.max(y1,y2)/CELL); j++) for(let i=Math.floor(Math.min(x1,x2)/CELL); i<Math.ceil(Math.max(x1,x2)/CELL); i++) if(i>=0&&i<NX&&j>=0&&j<NY) arr[idx(i,j)]=val;
  }
  sim.buildMask = function(){
    solid.fill(0); lowObs.fill(0);
    for(const w of plan.walls) rasterSeg(solid, ...w, 1, T/2);
    for(const b of plan.blocks){ if(b.h==='low') rasterRect(lowObs, ...b.r, 1); else rasterRect(solid, ...b.r, 1); }
    for(const n of plan.neighbors) rasterRect(solid, ...n, 1);
    const wallOnly = solid.slice();
    for(const o of plan.openings) if(!o.open) rasterSeg(solid, ...o.seg, 1, T/2);
    for(const o of plan.openings) if(o.open) rasterSeg(solid, ...o.seg, 0, T/2+1);
    for(const n of plan.neighbors) rasterRect(solid, ...n, 1);
    const closed = wallOnly.slice(); for(const o of plan.openings) rasterSeg(closed, ...o.seg, 1, T/2+1);
    const ext = new Uint8Array(N), stack=[];
    for(let i=0;i<NX;i++){ stack.push(idx(i,0)); stack.push(idx(i,NY-1)); } for(let j=0;j<NY;j++){ stack.push(idx(0,j)); stack.push(idx(NX-1,j)); }
    while(stack.length){ const c=stack.pop(); if(closed[c]||ext[c]) continue; ext[c]=1; const i=c%NX,j=(c-i)/NX; if(i>0)stack.push(c-1); if(i<NX-1)stack.push(c+1); if(j>0)stack.push(c-NX); if(j<NY-1)stack.push(c+NX); }
    for(let c=0;c<N;c++){ exterior[c]=(!solid[c]&&ext[c])?1:0; interior[c]=(!solid[c]&&!ext[c])?1:0; }
    for(const o of plan.openings) if(o.open){ const tmp=new Uint8Array(N); rasterSeg(tmp,...o.seg,1,T/2+1); for(let c=0;c<N;c++) if(tmp[c]&&!solid[c]){interior[c]=1;exterior[c]=0;} }
    nearOpening.fill(0);
    for(const o of plan.openings) if(o.open&&o.ext){ const tmp=new Uint8Array(N); rasterSeg(tmp,...o.seg,1,30); for(let c=0;c<N;c++) if(tmp[c]&&exterior[c]) nearOpening[c]=1; }
    for(let c=0;c<N;c++) if(solid[c]){u[c]=v[c]=0;}
  };
  function addForce(){ const D=DIRS[sim.dirIndex], wx=D.x*sim.strength, wy=D.y*sim.strength; for(let c=0;c<N;c++) if(exterior[c]){ u[c]+=(wx-u[c])*0.12; v[c]+=(wy-v[c])*0.12; } }
  function sample(arr,x,y){ x=Math.max(0.5,Math.min(NX-1.5,x)); y=Math.max(0.5,Math.min(NY-1.5,y)); const i=Math.floor(x),j=Math.floor(y),fx=x-i,fy=y-j;
    return (arr[idx(i,j)]*(1-fx)+arr[idx(i+1,j)]*fx)*(1-fy)+(arr[idx(i,j+1)]*(1-fx)+arr[idx(i+1,j+1)]*fx)*fy; }
  function advect(){ u0.set(u); v0.set(v); for(let j=1;j<NY-1;j++) for(let i=1;i<NX-1;i++){ const c=idx(i,j); if(solid[c]) continue; u[c]=sample(u0,i-u0[c],j-v0[c]); v[c]=sample(v0,i-u0[c],j-v0[c]); } }
  function project(){
    for(let j=1;j<NY-1;j++) for(let i=1;i<NX-1;i++){ const c=idx(i,j); if(solid[c]){div[c]=0;p[c]=0;continue;}
      div[c]=-0.5*((solid[c+1]?0:u[c+1])-(solid[c-1]?0:u[c-1])+(solid[c+NX]?0:v[c+NX])-(solid[c-NX]?0:v[c-NX])); p[c]=0; }
    for(let k=0;k<ITER;k++) for(let j=1;j<NY-1;j++) for(let i=1;i<NX-1;i++){ const c=idx(i,j); if(solid[c]) continue;
      p[c]=(div[c]+(solid[c-1]?p[c]:p[c-1])+(solid[c+1]?p[c]:p[c+1])+(solid[c-NX]?p[c]:p[c-NX])+(solid[c+NX]?p[c]:p[c+NX]))/4; }
    for(let j=1;j<NY-1;j++) for(let i=1;i<NX-1;i++){ const c=idx(i,j); if(solid[c]) continue;
      u[c]-=0.5*((solid[c+1]?p[c]:p[c+1])-(solid[c-1]?p[c]:p[c-1])); v[c]-=0.5*((solid[c+NX]?p[c]:p[c+NX])-(solid[c-NX]?p[c]:p[c-NX])); }
  }
  function damp(){ for(let c=0;c<N;c++){ if(solid[c]){u[c]=v[c]=0;} else if(lowObs[c]){u[c]*=0.995*LOW_PASS; v[c]*=0.995*LOW_PASS;} else {u[c]*=0.995; v[c]*=0.995;} } }
  function openBorder(){ for(let i=0;i<NX;i++){ u[idx(i,0)]=u[idx(i,1)]; v[idx(i,0)]=v[idx(i,1)]; u[idx(i,NY-1)]=u[idx(i,NY-2)]; v[idx(i,NY-1)]=v[idx(i,NY-2)]; }
    for(let j=0;j<NY;j++){ u[idx(0,j)]=u[idx(1,j)]; v[idx(0,j)]=v[idx(1,j)]; u[idx(NX-1,j)]=u[idx(NX-2,j)]; v[idx(NX-1,j)]=v[idx(NX-2,j)]; } }
  sim.speedNorm = function(c){ return Math.hypot(u[c],v[c]) / (sim.strength*0.9); };
  // 外の空気が届いた度合い（速度場は読むだけ）
  function advectFresh(){
    f0.set(fresh);
    for(let j=0;j<NY;j++) for(let i=0;i<NX;i++){ const c=idx(i,j); if(!solid[c]) continue;
      let s=0,n=0; if(i>0&&!solid[c-1]){s+=fresh[c-1];n++;} if(i<NX-1&&!solid[c+1]){s+=fresh[c+1];n++;} if(j>0&&!solid[c-NX]){s+=fresh[c-NX];n++;} if(j<NY-1&&!solid[c+NX]){s+=fresh[c+NX];n++;}
      f0[c]=n?s/n:0; }
    for(let j=0;j<NY;j++) for(let i=0;i<NX;i++){ const c=idx(i,j); if(solid[c]) continue;
      if(exterior[c]){ fresh[c]=1; continue; }
      fresh[c]=sample(f0, i-u[c]*FRESH_ADV, j-v[c]*FRESH_ADV);
      if(sim.speedNorm(c)<STAG) fresh[c]*=(1-FRESH_DECAY); }
  }
  sim.step = function(){ addForce(); advect(); project(); damp(); openBorder(); advectFresh(); sim.stepCount++; };
  function spawn(k){ for(let t=0;t<20;t++){ const x=Math.random()*NX, y=Math.random()*NY; if(!solid[idx(Math.floor(x),Math.floor(y))]){ px[k]=x; py[k]=y; plife[k]=60+Math.random()*120; return; } } plife[k]=0; }
  sim.moveParticles = function(){ for(let k=0;k<NP;k++){ const vx=sample(u,px[k],py[k]), vy=sample(v,px[k],py[k]); px[k]+=vx*1.6; py[k]+=vy*1.6; plife[k]--;
    const i=Math.floor(px[k]), j=Math.floor(py[k]); if(plife[k]<=0||i<1||i>=NX-1||j<1||j>=NY-1||solid[idx(i,j)]||(Math.hypot(vx,vy)<0.02&&Math.random()<0.05)) spawn(k); } };
  sim.reset = function(){ u.fill(0); v.fill(0); for(let c=0;c<N;c++) fresh[c]=exterior[c]?1:0; for(let k=0;k<NP;k++) spawn(k); sim.stepCount=0; };
  sim.sampleAt = function(xPx,yPx){
    const ci=Math.floor(xPx/CELL), cj=Math.floor(yPx/CELL); let su=0,sv=0,sf=0,n=0;
    for(let dj=-1;dj<=1;dj++) for(let di=-1;di<=1;di++){ const i=ci+di, j=cj+dj; if(i<0||i>=NX||j<0||j>=NY) continue; const c=idx(i,j); if(solid[c]) continue; su+=u[c]; sv+=v[c]; sf+=fresh[c]; n++; }
    if(!n) return {u:0,v:0,sNorm:0,fresh:0};
    su/=n; sv/=n; sf/=n; return {u:su, v:sv, sNorm:Math.hypot(su,sv)/(sim.strength*0.9), fresh:sf};
  };
  sim.buildMask(); sim.reset();
  return sim;
};
})();
