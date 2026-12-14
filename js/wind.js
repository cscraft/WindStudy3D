// WindStudy3D: 風の粒（水平に寝かせた帯で尾を引かせる）。sim の粒の位置は読むだけ。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE;
WS3D.TUNE = WS3D.TUNE || {};
WS3D.TUNE.trailT = 12;        // 軌跡の点数 T
WS3D.TUNE.halfWidth = 0.018;  // 帯の先頭の半幅(m)
WS3D.createWind = function(sim, model, stage){
  const T = WS3D.TUNE.trailT, NP = sim.NP, ss = WS3D.smoothstep;
  const baseY = (stage.heights && stage.heights.particle) || 1.0;
  // 粒ごとの高さ（種を固定した乱数）
  let seed = 12345; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const py0 = new Float32Array(NP); let yMin = 1e9, yMax = -1e9;
  for(let k = 0; k < NP; k++){ py0[k] = baseY + (rnd() * 2 - 1) * 0.12; yMin = Math.min(yMin, py0[k]); yMax = Math.max(yMax, py0[k]); }
  const tx = new Float32Array(NP * T), tz = new Float32Array(NP * T);
  const pos = new Float32Array(NP * T * 2 * 3), col = new Float32Array(NP * T * 2 * 4);
  const index = new Uint32Array(NP * (T - 1) * 6);
  { let n = 0; for(let k = 0; k < NP; k++) for(let i = 0; i < T - 1; i++){ const a = (k * T + i) * 2, b = a + 2; index[n++] = a; index[n++] = a + 1; index[n++] = b; index[n++] = a + 1; index[n++] = b + 1; index[n++] = b; } }
  const rgb = new THREE.Color('#0e1f4d');
  for(let n = 0; n < NP * T * 2; n++){ col[n * 4] = rgb.r; col[n * 4 + 1] = rgb.g; col[n * 4 + 2] = rgb.b; col[n * 4 + 3] = 0; }
  const g = new THREE.BufferGeometry();
  const pAttr = new THREE.BufferAttribute(pos, 3), cAttr = new THREE.BufferAttribute(col, 4);
  pAttr.setUsage(THREE.DynamicDrawUsage); cAttr.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', pAttr); g.setAttribute('color', cAttr); g.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors:true, transparent:true, depthWrite:false, side:THREE.DoubleSide, fog:false }));
  mesh.frustumCulled = false; mesh.renderOrder = 4;
  const shown = new Uint8Array(NP);
  let fresh = true, particlesVisible = 0, evenOnly = false;
  const jump = 6 * sim.CELL * model.S;
  function zeroAlpha(k){ for(let n = k * T * 2; n < (k + 1) * T * 2; n++) col[n * 4 + 3] = 0; shown[k] = 0; }
  function tick(){
    const px = sim.px, py = sim.py, CELL = sim.CELL, hw0 = WS3D.TUNE.halfWidth;
    let count = 0;
    for(let k = 0; k < NP; k++){
      const X = model.wx(px[k] * CELL), Z = model.wz(py[k] * CELL), o = k * T;
      if(fresh || Math.hypot(X - tx[o], Z - tz[o]) > jump){ for(let i = 0; i < T; i++){ tx[o + i] = X; tz[o + i] = Z; } }
      else { tx.copyWithin(o + 1, o, o + T - 1); tz.copyWithin(o + 1, o, o + T - 1); tx[o] = X; tz[o] = Z; }
      let ci = Math.floor(px[k]), cj = Math.floor(py[k]); ci = Math.max(0, Math.min(sim.NX - 1, ci)); cj = Math.max(0, Math.min(sim.NY - 1, cj));
      const c = sim.idx(ci, cj);
      let base = 0;
      if(evenOnly && (k & 1)) base = 0;
      else if(sim.interior[c]) base = 1.0 * ss(0.2, 0.7, sim.fresh[c]);
      else if(sim.nearOpening[c]) base = 1.0 * 0.35;
      if(base <= 0.0005){ if(shown[k]) zeroAlpha(k); continue; }
      if(sim.interior[c] && base > 0.05) count++;
      shown[k] = 1;
      const y = py0[k];
      for(let i = 0; i < T; i++){
        const p = Math.max(i - 1, 0), nx = Math.min(i + 1, T - 1);
        let dx = tx[o + p] - tx[o + nx], dz = tz[o + p] - tz[o + nx];
        const len = Math.hypot(dx, dz); let hw = hw0 * (1 - i / (T - 1)), qx = 0, qz = 0;
        if(len < 1e-6) hw = 0; else { qx = -dz / len * hw; qz = dx / len * hw; }
        const v = (o + i) * 2, x = tx[o + i], z = tz[o + i];
        pos[v * 3] = x + qx; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z + qz;
        pos[v * 3 + 3] = x - qx; pos[v * 3 + 4] = y; pos[v * 3 + 5] = z - qz;
        const a = base * (1 - i / (T - 1));
        col[v * 4 + 3] = a; col[(v + 1) * 4 + 3] = a;
      }
    }
    fresh = false; particlesVisible = count;
    pAttr.needsUpdate = true; cAttr.needsUpdate = true;
  }
  function clear(){ fresh = true; for(let k = 0; k < NP; k++) zeroAlpha(k); cAttr.needsUpdate = true; particlesVisible = 0; }
  return { mesh, tick, clear, setEvenOnly(b){ evenOnly = !!b; }, setShown(b){ mesh.visible = !!b; },
    get particlesVisible(){ return particlesVisible; }, yMin, yMax };
};
})();
