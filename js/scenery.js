// WindStudy3D v2: 家の外の景色（空・地面・遠景・床スラブ・草木・鉢）と草木の揺れ。設計書 §16.3.4〜§16.3.5。
// 絵柄はすべてコード（Canvas 2D と図形）。揺れの元は sim.sampleAt の速度場だけ（風が0なら止まる）。sim は読むだけ。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE;
const AO = new URLSearchParams(location.search).get('ao') !== '0';
function mulberry32(a){ return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

WS3D.createScenery = function(scene, sim, model, stage){
  const plan = sim.plan, S = model.S, wx = model.wx, wz = model.wz, rnd = mulberry32(777);
  const group = new THREE.Group(); scene.add(group);
  const cfg = Object.assign({ trees:[], shrubs:[], planters:[] }, stage.scenery || {});

  // ---- 空（画面に固定の背景）----
  { const c = document.createElement('canvas'); c.width = 2; c.height = 256; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#a9d4f2'); gr.addColorStop(0.5, '#dcefff'); gr.addColorStop(1, '#f6ecdc');
    g.fillStyle = gr; g.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t; }
  scene.fog = new THREE.Fog(0xf3e9dc, 22, 60);

  // ---- 地面（芝）----
  { const m = new THREE.Mesh(new THREE.CircleGeometry(60, 64), new THREE.MeshLambertMaterial({ color:0xb7cf9a }));
    m.rotation.x = -Math.PI / 2; m.position.y = -0.02; m.receiveShadow = true; group.add(m); }

  // ---- 建物の床スラブ（図面の四角を四方に0.15m広げた薄い板）----
  { const m = new THREE.Mesh(new THREE.BoxGeometry(plan.width * S + 0.3, 0.1, plan.height * S + 0.3), new THREE.MeshLambertMaterial({ color:0xe6e0d6 }));
    m.position.set(wx(plan.width / 2), -0.005 - 0.05, wz(plan.height / 2)); m.receiveShadow = true; group.add(m); }

  // ---- 遠景の帯（ぼけた緑の木立）----
  { const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
    const cols = ['143,182,122', '165,199,141', '127,166,108'];
    for(let n = 0; n < 60; n++){
      const x = rnd() * 1024, y = 135 + rnd() * 110, r = 28 + rnd() * 40, rgb = cols[Math.floor(rnd() * 3)], a = 0.25 + rnd() * 0.25;
      for(const dx of [0, -1024, 1024]){
        const cx = x + dx; if(cx + r < 0 || cx - r > 1024) continue;
        const rg = g.createRadialGradient(cx, y, 0, cx, y, r); rg.addColorStop(0, 'rgba(' + rgb + ',' + a.toFixed(2) + ')'); rg.addColorStop(1, 'rgba(' + rgb + ',0)');
        g.fillStyle = rg; g.fillRect(cx - r, y - r, r * 2, r * 2);
      }
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 9, 48, 1, true), new THREE.MeshBasicMaterial({ map:t, transparent:true, depthWrite:false, side:THREE.BackSide, fog:false }));
    m.position.y = 4.5 - 0.02; m.renderOrder = -2; group.add(m); }

  // ---- 草木 ----
  const trunkGeo = new THREE.CylinderGeometry(0.06, 0.09, 1, 8);
  const leafGeo = new THREE.IcosahedronGeometry(1, 1), flowerGeo = new THREE.SphereGeometry(1, 8, 6), boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color:0x8a6a4a }), Math.max(1, cfg.trees.length));
  const leafMesh = new THREE.InstancedMesh(leafGeo, new THREE.MeshLambertMaterial({ color:0xffffff }), 48);
  const flowerMesh = new THREE.InstancedMesh(flowerGeo, new THREE.MeshLambertMaterial({ color:0xf4a6b8 }), Math.max(1, cfg.planters.length * 6));
  const planterMesh = new THREE.InstancedMesh(boxGeo, new THREE.MeshLambertMaterial({ color:0xf1ebe1 }), Math.max(1, cfg.planters.length));
  const meshes = { trunk:trunkMesh, leaf:leafMesh, flower:flowerMesh, planter:planterMesh };
  const counts = { trunk:0, leaf:0, flower:0, planter:0 };
  for(const m of Object.values(meshes)){ m.frustumCulled = false; m.castShadow = true; group.add(m); }
  const LEAF = ['#7fb069', '#93c47d', '#6aa35a'].map(c => new THREE.Color(c));
  const plants = [];
  function newPlant(kind, px, py, rootY){ const p = { kind, px, py, rootX:wx(px), rootY, rootZ:wz(py), parts:[], lean:0, dirX:0, dirZ:0, k:plants.length, phi:plants.length * 1.3 + 0.5 }; plants.push(p); return p; }
  function addPart(p, type, lx, ly, lz, sx, sy, sz, color, blob){
    const idx = counts[type]++; if(color) leafMesh.setColorAt(idx, color);
    p.parts.push({ type, idx, lx, ly, lz, sx, sy, sz, ph:blob ? rnd() * 6.28 : 0, blob:!!blob });
  }
  for(const [px, py, h] of cfg.trees){
    const p = newPlant('tree', px, py, -0.02), th = 0.45 * h;
    addPart(p, 'trunk', 0, th / 2, 0, 1, th, 1);
    for(let i = 0; i < 3; i++){
      const a = i * 2.1 + rnd() * 0.6, r = h * (0.22 + rnd() * 0.08), off = i === 0 ? 0 : 0.17 * h;
      addPart(p, 'leaf', Math.cos(a) * off, (i === 0 ? 0.68 : 0.58 + rnd() * 0.06) * h, Math.sin(a) * off, r, r, r, LEAF[i], true);
    }
  }
  for(const [px, py] of cfg.shrubs){
    const p = newPlant('shrub', px, py, -0.02), n = 1 + Math.floor(rnd() * 2);
    for(let i = 0; i < n; i++){
      const r = 0.3 + rnd() * 0.15, a = rnd() * 6.28, off = i ? 0.5 * r : 0;
      addPart(p, 'leaf', Math.cos(a) * off, 0.55 * r, Math.sin(a) * off, r, r, r, LEAF[Math.floor(rnd() * 3)], true);
    }
  }
  for(const [px, py] of cfg.planters){
    const p = newPlant('planter', px, py, 0);
    addPart(p, 'planter', 0, 0.125, 0, 0.6, 0.25, 0.25);
    for(let i = 0; i < 3; i++){ const r = 0.12 + rnd() * 0.04; addPart(p, 'leaf', (i - 1) * 0.18, 0.25 + 0.08, (rnd() - 0.5) * 0.06, r, r, r, LEAF[i], true); }
    for(let i = 0; i < 6; i++) addPart(p, 'flower', (rnd() - 0.5) * 0.5, 0.25 + 0.1 + rnd() * 0.12, (rnd() - 0.5) * 0.12, 0.03, 0.03, 0.03);
  }
  for(const k of Object.keys(meshes)) meshes[k].count = counts[k];
  if(leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;

  // ---- 接地影（コンタクトシャドウ）: 木の幹・低木・鉢の足元のぼかした楕円（焼き込み・動かない・1回の描画）----
  if(AO){
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32); rg.addColorStop(0, 'rgba(45,34,18,0.55)'); rg.addColorStop(0.5, 'rgba(45,34,18,0.28)'); rg.addColorStop(1, 'rgba(45,34,18,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const cs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map:t, transparent:true, depthWrite:false }), plants.length);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), v = new THREE.Vector3(), sc = new THREE.Vector3();
    plants.forEach((p, i) => {
      let w, d, y;
      if(p.kind === 'tree'){ w = d = 0.9; y = -0.012; }
      else if(p.kind === 'shrub'){ w = d = 1.5 * Math.max(...p.parts.map(a => a.sx)) * 1.3; y = -0.012; }
      else { w = 1.15; d = 0.7; y = 0.006; }
      mt.compose(v.set(p.rootX, y, p.rootZ), q, sc.set(w, d, 1)); cs.setMatrixAt(i, mt);
    });
    cs.frustumCulled = false; cs.renderOrder = 0.5; group.add(cs);
  }

  // ---- 揺れ（毎ティック）----
  const mat4 = new THREE.Matrix4(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), axis = new THREE.Vector3();
  const GX = sim.NX * sim.CELL - 0.01, GY = sim.NY * sim.CELL - 0.01;
  // 置き場所を格子の範囲に切り詰めた点（図面px）。その点のまわり3×3が全部壁（隣戸の箱の中など）のときは、いちばん近い「外気の」セルの点を使う
  const openAround = (x, y) => { const ci = Math.floor(x / sim.CELL), cj = Math.floor(y / sim.CELL);
    for(let dj = -1; dj <= 1; dj++) for(let di = -1; di <= 1; di++){ const i = ci + di, j = cj + dj; if(i >= 0 && i < sim.NX && j >= 0 && j < sim.NY && !sim.solid[sim.idx(i, j)]) return true; } return false; };
  for(const p of plants){
    p.sx = Math.max(0, Math.min(GX, p.px)); p.sy = Math.max(0, Math.min(GY, p.py));
    if(!openAround(p.sx, p.sy)){
      let best = 1e18;
      for(let j = 1; j < sim.NY - 1; j++) for(let i = 1; i < sim.NX - 1; i++){
        const c = sim.idx(i, j); if(!sim.exterior[c]) continue;
        const d = Math.hypot((i + 0.5) * sim.CELL - p.sx, (j + 0.5) * sim.CELL - p.sy); if(d < best){ best = d; p.ax = (i + 0.5) * sim.CELL; p.ay = (j + 0.5) * sim.CELL; }
      }
      if(p.ax !== undefined){ p.sx = p.ax; p.sy = p.ay; }
    }
  }
  function tick(t){
    for(const p of plants){
      const s = sim.sampleAt(p.sx, p.sy), sp = Math.hypot(s.u, s.v);
      let target = 0;
      if(sp > 1e-6){ target = 0.10 * Math.min(1.5, sp / 0.63); p.dirX = s.u / sp; p.dirZ = s.v / sp; }
      const sway = target * 0.35 * Math.sin(2 * Math.PI * (0.7 + 0.2 * p.k) * t + p.phi);
      p.lean = p.lean * 0.9 + (target + sway) * 0.1;
      if(Math.abs(p.lean) < 1e-5) p.lean = 0;
      axis.set(p.dirZ, 0, -p.dirX);
      const hasDir = p.dirX !== 0 || p.dirZ !== 0;
      if(hasDir) qa.setFromAxisAngle(axis, p.lean);
      for(const a of p.parts){
        let q = qa;
        if(!hasDir || p.lean === 0) q = qb.identity();
        else if(a.blob){ q = qb.setFromAxisAngle(axis, p.lean + p.lean * 0.3 * Math.sin(2 * Math.PI * (0.9 + 0.15 * p.k) * t + a.ph)); }
        pv.set(a.lx, a.ly, a.lz).applyQuaternion(q); pv.x += p.rootX; pv.y += p.rootY; pv.z += p.rootZ;
        mat4.compose(pv, q, sv.set(a.sx, a.sy, a.sz));
        meshes[a.type].setMatrixAt(a.idx, mat4);
      }
    }
    for(const m of Object.values(meshes)) m.instanceMatrix.needsUpdate = true;
  }
  tick(0);
  const targets = [trunkMesh, leafMesh, flowerMesh, planterMesh];
  return { group, tick, targets,
    plants(){ return plants.map(p => ({ kind:p.kind, px:p.px, py:p.py, lean:p.lean, dirX:p.dirX, dirZ:p.dirZ })); },
    prepareRaycast(){ for(const m of targets) m.boundingSphere = null; } };
};
})();
