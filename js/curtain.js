// WindStudy3D: カーテンの布（点を格子に並べ、長さを保つ簡易計算）。力は「その場の風」だけ。sim は sampleAt で読むだけ。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE;
WS3D.TUNE = WS3D.TUNE || {};
Object.assign(WS3D.TUNE, { WIND_ACC:7, DAMP:0.98, yuragi1:0.35, yuragi2:0.20 });
const LINK_PASSES = 6, NC = 13, NR = 9, DT = 1 / 60, RAIL_Y = 1.98, INSET = 0.09, FOLD = 0.03, PX_IN = 14;

// レース柄（256×512・種を固定・コードで描く）。設計書 §16.6 ①。縦は柄2回ぶんを1枚にまとめ、裾の帯は布の下端にだけ出る
let laceMat = null;
function laceMaterial(){
  if(laceMat) return laceMat;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 512; const g = cv.getContext('2d');
  g.fillStyle = 'rgba(255,255,255,0.50)'; g.fillRect(0, 0, 256, 512);
  g.fillStyle = 'rgba(255,255,255,0.70)'; for(let x = 5; x < 256; x += 16) g.fillRect(x, 0, 6, 512);
  g.fillStyle = 'rgba(255,255,255,0.85)';
  for(let row = 0, y = 16; y < 512 - 20; y += 32, row++) for(let x = (row & 1) ? 0 : 16; x <= 256; x += 32){
    for(let k = 0; k < 5; k++){ const a = k / 5 * Math.PI * 2; g.beginPath(); g.arc(x + Math.cos(a) * 7, y + Math.sin(a) * 7, 5, 0, Math.PI * 2); g.fill(); }
  }
  g.fillStyle = 'rgba(255,255,255,0.90)'; g.fillRect(0, 512 - 16, 256, 16);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4;
  laceMat = new THREE.MeshLambertMaterial({ color:0xfffaf0, emissive:0xfff1d6, emissiveIntensity:0.35, transparent:true, opacity:1, map:tex, side:THREE.DoubleSide, depthWrite:false });
  return laceMat;
}

WS3D.createCurtains = function(sim, model, stage){
  const ss = WS3D.smoothstep;
  const list = {}, order = [];
  let idxN = 0;
  for(const info of model.openingList){
    if(!info.curtain || !info.inward) continue;
    const nl = Math.hypot(info.inward[0], info.inward[1]), nx = info.inward[0] / nl, nz = info.inward[1] / nl;
    const o = info.o, bottom = Math.max(info.sill - 0.15, 0.05);
    const N = NC * NR, rest = new Float32Array(N * 3), pos = new Float32Array(N * 3), prev = new Float32Array(N * 3);
    const col = new Int32Array(N), fixed = new Uint8Array(N);
    for(let r = 0; r < NR; r++) for(let c = 0; c < NC; c++){
      const f = c / (NC - 1), g = r / (NR - 1), n = r * NC + c;
      const along = f * info.Lm, depth = INSET + FOLD * Math.sin(2 * Math.PI * 4 * f);
      rest[n * 3] = info.sx + info.dx * along + nx * depth; rest[n * 3 + 1] = RAIL_Y + (bottom - RAIL_Y) * g; rest[n * 3 + 2] = info.sz + info.dz * along + nz * depth;
      col[n] = c; fixed[n] = r === 0 ? 1 : 0;
    }
    pos.set(rest); prev.set(rest);
    // つなぎ（横・縦・斜め2方向）
    const links = [];
    const add = (a, b) => links.push({ a, b, L:Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]) });
    for(let r = 0; r < NR; r++) for(let c = 0; c < NC; c++){
      const n = r * NC + c;
      if(c < NC - 1) add(n, n + 1);
      if(r < NR - 1) add(n, n + NC);
      if(c < NC - 1 && r < NR - 1){ add(n, n + NC + 1); add(n + 1, n + NC); }
    }
    const geo = new THREE.BufferGeometry();
    const pAttr = new THREE.BufferAttribute(pos, 3); pAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pAttr);
    const idx = [];
    for(let r = 0; r < NR - 1; r++) for(let c = 0; c < NC - 1; c++){ const a = r * NC + c; idx.push(a, a + NC, a + 1, a + 1, a + NC, a + NC + 1); }
    geo.setIndex(idx); geo.computeVertexNormals();
    // v2 ①: レース風の材質だけ（布の計算は変えない）。UV: 横0〜3、縦は柄を縦2回ぶんに伸ばした絵の 1→0（裾が下）
    { const uv = new Float32Array(N * 2); for(let r = 0; r < NR; r++) for(let c = 0; c < NC; c++){ const n = r * NC + c; uv[n * 2] = c / (NC - 1) * 3; uv[n * 2 + 1] = 1 - r / (NR - 1); } geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
    const mesh = new THREE.Mesh(geo, laceMaterial());
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; mesh.renderOrder = 3; model.group.add(mesh);
    const restD = (() => { let s = 0, m = 0; for(let n = 0; n < N; n++){ if(fixed[n]) continue; s += (rest[n * 3] - info.sx) * nx + (rest[n * 3 + 2] - info.sz) * nz; m++; } return s / m; })();
    const cur = { id:o.id, info, mesh, pos, prev, rest, fixed, col, links, nx, nz, drive:0, maxDisp:0, meanD:0, force:null,
      phi1:idxN * 1.7 + 0.3, phi2:idxN * 2.9 + 0.8, warned:false, restD, colDrive:new Float32Array(NC), colDirX:new Float32Array(NC), colDirZ:new Float32Array(NC) };
    cur.dmin = new Float32Array(N); for(let n = 0; n < N; n++) cur.dmin[n] = Math.min(0.07, (rest[n * 3] - info.sx) * nx + (rest[n * 3 + 2] - info.sz) * nz);
    idxN++; list[o.id] = cur; order.push(cur);
  }

  function resetOne(cu){ cu.pos.set(cu.rest); cu.prev.set(cu.rest); cu.drive = 0; cu.maxDisp = 0; cu.meanD = 0; cu.mesh.geometry.attributes.position.needsUpdate = true; cu.mesh.geometry.computeVertexNormals(); }

  function tick(t, iters){
    const W = WS3D.TUNE;
    for(const cu of order){
      const info = cu.info, o = info.o, open = !!o.open, sill = info.sill;
      // 風（開口の線上から室内側へ14px入った点）
      let sumD = 0;
      for(let c = 0; c < NC; c++){
        const f = c / (NC - 1);
        const xPx = o.seg[0] + (o.seg[2] - o.seg[0]) * f + cu.nx * PX_IN, yPx = o.seg[1] + (o.seg[3] - o.seg[1]) * f + cu.nz * PX_IN;
        let u, v, sh;
        if(cu.force){ u = cu.force.u; v = cu.force.v; sh = 1; }
        else { const s = sim.sampleAt(xPx, yPx); u = s.u; v = s.v; sh = ss(0.2, 0.7, s.fresh); }
        const sp = Math.hypot(u, v);
        let d = Math.min(1.5, sp / 0.63) * sh;
        if(d < 0.03 || sp < 1e-9){ d = 0; cu.colDirX[c] = 0; cu.colDirZ[c] = 0; } else { cu.colDirX[c] = u / sp; cu.colDirZ[c] = v / sp; }
        cu.colDrive[c] = d; sumD += d;
      }
      cu.drive = sumD / NC;
      const pos = cu.pos, prev = cu.prev, N = NC * NR, dt2 = DT * DT;
      for(let n = 0; n < N; n++){
        if(cu.fixed[n]) continue;
        const c = cu.col[n], r = (n / NC) | 0, f = c / (NC - 1), g = r / (NR - 1);
        const yur = 1 + W.yuragi1 * Math.sin(2 * Math.PI * 1.3 * t + 4.0 * f + cu.phi1) + W.yuragi2 * Math.sin(2 * Math.PI * 2.9 * t + 9.0 * f + 3.0 * g + cu.phi2);
        const k = W.WIND_ACC * cu.colDrive[c] * yur;
        const ax = cu.colDirX[c] * k, az = cu.colDirZ[c] * k, ay = -9.8;
        const x = pos[n * 3], y = pos[n * 3 + 1], z = pos[n * 3 + 2];
        pos[n * 3] = x + (x - prev[n * 3]) * W.DAMP + ax * dt2;
        pos[n * 3 + 1] = y + (y - prev[n * 3 + 1]) * W.DAMP + ay * dt2;
        pos[n * 3 + 2] = z + (z - prev[n * 3 + 2]) * W.DAMP + az * dt2;
        prev[n * 3] = x; prev[n * 3 + 1] = y; prev[n * 3 + 2] = z;
      }
      const cap = 0.03 / iters;   // 窓を閉めたとき、1ティックに戻す量の上限（布が飛び跳ねないため）
      for(let it = 0; it < iters; it++){
        const lk = cu.links, nL = lk.length;
        for(let q = 0; q < nL * LINK_PASSES; q++){   // 布が重みで伸びないよう、つなぎを前向き・後ろ向きに何度も回す
          const pass = (q / nL) | 0, qq = q % nL, l = lk[(pass & 1) ? nL - 1 - qq : qq];
          const a = l.a * 3, b = l.b * 3;
          let dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
          const len = Math.hypot(dx, dy, dz); if(len < 1e-9) continue;
          const diff = (len - l.L) / len, fa = cu.fixed[l.a], fb = cu.fixed[l.b];
          if(fa && fb) continue;
          const wa = fa ? 0 : (fb ? 1 : 0.5), wb = fb ? 0 : (fa ? 1 : 0.5);
          pos[a] += dx * diff * wa; pos[a + 1] += dy * diff * wa; pos[a + 2] += dz * diff * wa;
          pos[b] -= dx * diff * wb; pos[b + 1] -= dy * diff * wb; pos[b + 2] -= dz * diff * wb;
        }
        for(let n = 0; n < N; n++){
          if(cu.fixed[n]) continue;
          const d = (pos[n * 3] - info.sx) * cu.nx + (pos[n * 3 + 2] - info.sz) * cu.nz;
          let m = 0, near = true;
          if(!open || pos[n * 3 + 1] < sill){ if(d < cu.dmin[n]){ m = Math.min(cu.dmin[n] - d, cap); near = cu.dmin[n] - d <= 0.06; } }
          else if(d < -0.6) m = -0.6 - d;
          if(m > 0){   // 壁に当たっても跳ね返らせない（壁へ向かう速さだけを消す）
            pos[n * 3] += cu.nx * m; pos[n * 3 + 2] += cu.nz * m; prev[n * 3] += cu.nx * m; prev[n * 3 + 2] += cu.nz * m;
            const vn = (pos[n * 3] - prev[n * 3]) * cu.nx + (pos[n * 3 + 2] - prev[n * 3 + 2]) * cu.nz;
            if(vn < 0 && near){ prev[n * 3] += cu.nx * vn; prev[n * 3 + 2] += cu.nz * vn; }
          }
          if(pos[n * 3 + 1] < 0.02){ prev[n * 3 + 1] += 0.02 - pos[n * 3 + 1]; pos[n * 3 + 1] = 0.02; }
        }
      }
      // 安全装置と統計
      let bad = false, maxD = 0, sd = 0, cnt = 0;
      for(let n = 0; n < N; n++){
        const x = pos[n * 3], y = pos[n * 3 + 1], z = pos[n * 3 + 2];
        if(!isFinite(x) || !isFinite(y) || !isFinite(z)){ bad = true; break; }
        const dd = Math.hypot(x - cu.rest[n * 3], y - cu.rest[n * 3 + 1], z - cu.rest[n * 3 + 2]);
        if(dd > 3){ bad = true; break; }
        if(dd > maxD) maxD = dd;
        if(!cu.fixed[n]){ sd += (x - info.sx) * cu.nx + (z - info.sz) * cu.nz; cnt++; }
      }
      if(bad){ if(!cu.warned){ console.warn('[WS3D] curtain reset (unstable):', cu.id); cu.warned = true; } resetOne(cu); continue; }
      cu.maxDisp = maxD; cu.meanD = sd / cnt - cu.restD;
      cu.mesh.geometry.attributes.position.needsUpdate = true; cu.mesh.geometry.computeVertexNormals();
    }
  }
  function reset(){ for(const cu of order) resetOne(cu); }
  function forceWind(id, u, v){ const cu = list[id]; if(!cu) throw new Error('no curtain ' + id); cu.force = (u == null) ? null : { u, v }; }
  function state(){ const s = {}; for(const cu of order) s[cu.id] = { drive:cu.drive, maxDisp:cu.maxDisp, meanD:cu.meanD }; return s; }
  return { list, order, tick, reset, forceWind, state };
};
})();
