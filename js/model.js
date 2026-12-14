// WindStudy3D: plan.json + stage3d.json から3Dの家を組み立てる。開閉の絵・タップ用の当たり判定もここ。
// 計算（sim）には触れない。ここは形を作るだけ。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE;
WS3D.smoothstep = function(a, b, x){ const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// v2（設計書 §16.3）: ミニチュア模型の色。床の木は makeFloorCanvas、床スラブ・地面は scenery.js
const COL = { wallSide:0xfbf9f4, cut:0xe6dfd2, fullSide:0xefe8dc, lowTop:0xf3efe8, lowSide:0xb98f63, neighbor:0xebe6dd,
  glass:0xd6eef8, door:0xd9b88c, frame:0xf7f5f0, bandClosed:[0xe0, 0x70, 0x5c], bandOpen:[0x5c, 0xc4, 0x8a], arrow:0xe8632b };
const WOOD = [0xf4, 0xdc, 0xb2], CONCRETE = '#dbd6cc';
// 焼き込みAO（追加要件）。?ao=0 で切って前後比較ができる（検証用）。毎コマの負荷はゼロ（起動時に絵と頂点色へ焼くだけ）
const AO = new URLSearchParams(location.search).get('ao') !== '0';
function distSeg(px, py, s){ const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy; let t = L2 ? ((px - s[0]) * dx + (py - s[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (s[0] + dx * t), py - (s[1] + dy * t)); }
function touchesWall(plan, x, y, skip){ for(let i = 0; i < plan.walls.length; i++){ if(i !== skip && distSeg(x, y, plan.walls[i]) <= 8) return true; } return false; }

// 種を固定した乱数（毎回同じ絵）
function mulberry32(a){ return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// 床のテクスチャ（§16.3.1）: 下地 → 板と木目 → 壁ぎわの暗がり → 図面（multiply 0.22）。起動時に1回だけ描く。
function makeFloorCanvas(plan, sim, img){
  const CW = 1024, CH = 2048, kx = CW / plan.width, ky = CH / plan.height, CELL = sim.CELL;
  const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
  const g = cv.getContext('2d'), rnd = mulberry32(20261209);
  // 1. 下地（外の床＝明るいコンクリート、それ以外＝木の基本色）
  g.fillStyle = CONCRETE; g.fillRect(0, 0, CW, CH);
  const inner = new Path2D();
  for(let j = 0; j < sim.NY; j++){
    const y0 = Math.round(j * CELL * ky), y1 = Math.round((j + 1) * CELL * ky);
    let i = 0;
    while(i < sim.NX){
      if(sim.exterior[sim.idx(i, j)]){ i++; continue; }
      let i1 = i; while(i1 < sim.NX && !sim.exterior[sim.idx(i1, j)]) i1++;
      inner.rect(Math.round(i * CELL * kx), y0, Math.round(i1 * CELL * kx) - Math.round(i * CELL * kx), y1 - y0);
      i = i1;
    }
  }
  g.fillStyle = 'rgb(' + WOOD.join(',') + ')'; g.fill(inner);
  // 2. 板（南北に長い。幅8px・長さ60〜120px、列ごとに継ぎ目をずらす。明るさ±6%、木目3〜6本、境目の線）
  g.save(); g.clip(inner); g.scale(kx, ky);
  g.lineCap = 'butt';
  for(let x = 0; x < plan.width; x += 8){
    let y = -rnd() * 110;
    while(y < plan.height){
      const len = 60 + rnd() * 60, f = 1 + (rnd() * 2 - 1) * 0.06;
      g.fillStyle = 'rgb(' + WOOD.map(c => Math.max(0, Math.min(255, Math.round(c * f)))).join(',') + ')';
      g.fillRect(x, y, 8, len);
      const n = 3 + Math.floor(rnd() * 4);
      for(let q = 0; q < n; q++){
        const gx = x + 0.8 + rnd() * 6.4, wob = (rnd() * 2 - 1) * 0.8;
        g.strokeStyle = 'rgba(90,58,30,' + (0.06 + rnd() * 0.06).toFixed(3) + ')'; g.lineWidth = 0.3 + rnd() * 0.3;
        g.beginPath(); g.moveTo(gx, y + 1 + rnd() * 3); g.quadraticCurveTo(gx + wob, y + len / 2, gx, y + len - 1 - rnd() * 3); g.stroke();
      }
      g.strokeStyle = 'rgba(60,40,20,0.22)'; g.lineWidth = 0.45; g.strokeRect(x, y, 8, len);
      y += len;
    }
  }
  g.restore();
  // 3. 壁ぎわの暗がり。壁・障害物・隣戸の輪郭に沿って重ねる（外へ行くほど薄い）。
  //    AO版: 壁ぎわ −30% 前後、約0.45mで消える。入隅（壁と壁の角）は丸い暗がりを足して濃く
  g.save(); if(AO) g.clip(inner);   // AO版は室内側（壁の下を含む）だけに焼き、バルコニー側には汚れのように出さない
  g.scale(kx, ky); g.strokeStyle = (AO ? 'rgba(34,24,14,0.06)' : 'rgba(58,44,30,0.05)'); g.lineCap = AO ? 'square' : 'round'; g.lineJoin = AO ? 'miter' : 'round';
  const rects = plan.blocks.map(b => b.r).concat(AO ? plan.neighbors : []);
  for(const w of (AO ? [40, 34, 28, 22, 17, 12, 8] : [36, 24, 14, 8])){
    g.lineWidth = w;
    for(const s of plan.walls){ g.beginPath(); g.moveTo(s[0], s[1]); g.lineTo(s[2], s[3]); g.stroke(); }
    for(const r of rects){ g.strokeRect(Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.abs(r[2] - r[0]), Math.abs(r[3] - r[1])); }
  }
  if(AO){
    // 角の丸い暗がり（半径24px・中心0.2）。8ビットの段（同心円の縞）が出ないよう、細かいノイズを混ぜて1画素ずつ描く
    const DR = 24, DS = Math.ceil(DR * 2 * Math.max(kx, ky)), dc = document.createElement('canvas'); dc.width = dc.height = DS;
    const dg = dc.getContext('2d'), di = dg.createImageData(DS, DS);
    for(let j = 0; j < DS; j++) for(let i = 0; i < DS; i++){
      const d = Math.hypot(i + 0.5 - DS / 2, j + 0.5 - DS / 2) / (DS / 2), a = d >= 1 ? 0 : 0.2 * Math.pow(1 - d, 1.6) * 255 + (rnd() - 0.5) * 2.2, k = (j * DS + i) * 4;
      di.data[k] = 34; di.data[k + 1] = 24; di.data[k + 2] = 14; di.data[k + 3] = Math.max(0, Math.round(a));
    }
    dg.putImageData(di, 0, 0);
    const dot = (x, y) => g.drawImage(dc, x - DR, y - DR, DR * 2, DR * 2);
    plan.walls.forEach((s, i) => { if(touchesWall(plan, s[0], s[1], i)) dot(s[0], s[1]); if(touchesWall(plan, s[2], s[3], i)) dot(s[2], s[3]); });
    for(const r of plan.blocks.map(b => b.r)) for(const [x, y] of [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]]) if(touchesWall(plan, x, y, -1)) dot(x, y);
  }
  g.restore();
  // 4. 図面（薄く）
  g.save(); g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.22; g.drawImage(img, 0, 0, CW, CH); g.restore();
  return cv;
}

WS3D.buildModel = function(plan, stage, img, sim){
  const group = new THREE.Group();
  const H = Object.assign({ wall:1.2, low_block:0.8, head:2.0, particle:1.0, neighbor:0.25 }, stage.heights || {});
  const S = (plan.scale_mm_per_px || 15) / 1000;
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for(const w of plan.walls){ for(const [x, y] of [[w[0], w[1]], [w[2], w[3]]]){ minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); } }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const wx = px => (px - cx) * S, wz = py => (py - cy) * S;
  const bounds = { minX:wx(minX), maxX:wx(maxX), minZ:wz(minY), maxZ:wz(maxY) };

  const UB = new THREE.BoxGeometry(1, 1, 1);
  const lam = c => new THREE.MeshLambertMaterial({ color:c });
  // 壁の側面: 「下ほど少し暗い」縦のグラデーション（1×32。下端 #d9d3c8 → 高さ15%で白）を map で掛ける
  const gradTex = (() => { const c = document.createElement('canvas'); c.width = 1; c.height = 32; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 32); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.85, '#ffffff'); gr.addColorStop(1, '#d9d3c8');
    g.fillStyle = gr; g.fillRect(0, 0, 1, 32); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  // AO版は縦のグラデーションを頂点色（aoBox）で焼く。?ao=0 のときだけ v1 のとおり map で掛ける
  const lamAO = c => new THREE.MeshLambertMaterial({ color:c, vertexColors:AO });
  const matWallSide = new THREE.MeshLambertMaterial({ color:COL.wallSide, map:AO ? null : gradTex, vertexColors:AO }), matCut = lam(COL.cut);
  // 側面の頂点色AO: 床との接地部が暗く上へ行くほど明るい（高さ vfade mで消える）。端 e0/e1 が1なら入隅側として端から0.3mを少し暗く
  const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function aoBox(len, h, e0, e1, vfade){
    const g = new THREE.BoxGeometry(1, 1, 1, Math.max(2, Math.min(24, Math.ceil(len / 0.2))), 8, 1);
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
    for(let i = 0; i < pos.count; i++){
      const xm = (pos.getX(i) + 0.5) * len, ym = (pos.getY(i) + 0.5) * h;
      let f = 1 - 0.42 * (1 - sstep(0, vfade, ym));
      if(e0) f *= 1 - 0.30 * (1 - sstep(0, 0.5, xm));
      if(e1) f *= 1 - 0.30 * (1 - sstep(0, 0.5, len - xm));
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = Math.pow(f, 2.2);   // 頂点色は線形なので、見た目の暗さに合わせて2.2乗
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // 描画回数を減らすため、箱の6面のグループを「側面・上面・側面」の3つにまとめる（側面は同じ材質）
    const gs = g.groups.slice(); g.clearGroups();
    g.addGroup(gs[0].start, gs[0].count + gs[1].count, 0); g.addGroup(gs[2].start, gs[2].count, 1); g.addGroup(gs[3].start, gs[3].count + gs[4].count + gs[5].count, 2);
    return g;
  }
  const wallMats = [matWallSide, matWallSide, matCut, matWallSide, matWallSide, matWallSide];
  const sillMats = [matWallSide, matWallSide, matCut, matWallSide, matWallSide, matWallSide];
  // 影を落とす・受ける（§16.3.3）。ガラス・カーテン・帯・粒・矢印は別（落とさない）
  function place(x, z, len, h, thick, y0, angle, mats, parent, geo){
    if(geo && Array.isArray(mats)) mats = [mats[0], mats[2], mats[3]];
    const m = new THREE.Mesh(geo || UB, mats);
    m.scale.set(len, h, thick); m.position.set(x, y0 + h / 2, z); m.rotation.y = angle;
    m.castShadow = true; m.receiveShadow = true;
    (parent || group).add(m); return m;
  }
  function rectBox(r, h, mats){
    const x0 = Math.min(r[0], r[2]), x1 = Math.max(r[0], r[2]), y0 = Math.min(r[1], r[3]), y1 = Math.max(r[1], r[3]);
    place(wx((x0 + x1) / 2), wz((y0 + y1) / 2), (x1 - x0) * S, h, (y1 - y0) * S, 0, 0, mats, null, AO ? aoBox((x1 - x0) * S, h, 0, 0, Math.min(0.6, h)) : null);
  }

  // （v1 の灰色の台は v2 でなくした。地面と床スラブは scenery.js）

  // 面（四隅の図面px → 世界）
  function quad(x0, y0, x1, y1, y, u0, v0, u1, v1, material){
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([wx(x0), y, wz(y0), wx(x1), y, wz(y0), wx(x1), y, wz(y1), wx(x0), y, wz(y1)], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([u0, v0, u1, v0, u1, v1, u0, v1], 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    const m = new THREE.Mesh(g, material); group.add(m); return m;
  }

  // 床（木の床＋壁ぎわの暗がり＋薄い図面）。異方性フィルタは app.js が floorTex.anisotropy に入れる
  const floorTex = new THREE.CanvasTexture(makeFloorCanvas(plan, sim, img));
  floorTex.colorSpace = THREE.SRGBColorSpace; floorTex.generateMipmaps = true; floorTex.minFilter = THREE.LinearMipmapLinearFilter; floorTex.magFilter = THREE.LinearFilter;
  { const m = quad(0, 0, plan.width, plan.height, 0, 0, 1, 1, 0, new THREE.MeshLambertMaterial({ map:floorTex, side:THREE.DoubleSide })); m.receiveShadow = true; }

  // 壁（開口の区間を抜く）
  const cutSet = new Set();
  let wallBoxes = 0, shadowWalls = 0;
  const matShadowWall = new THREE.MeshBasicMaterial({ colorWrite:false, depthWrite:false });   // 絵には出ず、影だけ落とす（窓のある壁の 1.2〜2.0m）
  const extPx = 0.055 / S;   // 壁の端の延長。0.06だと突き当たる壁の反対側の面と同一平面になり、面がちらつく（0.055に）
  for(let wi = 0; wi < plan.walls.length; wi++){
    const w = plan.walls[wi];
    const ax = w[0], ay = w[1], bx = w[2], by = w[3], L = Math.hypot(bx - ax, by - ay);
    if(L < 1e-6) continue;
    const dx = (bx - ax) / L, dy = (by - ay) / L, cuts = []; let hasCurtain = false;
    for(const o of plan.openings){
      const [px, py, qx, qy] = o.seg;
      const dp = Math.abs(dx * (py - ay) - dy * (px - ax)), dq = Math.abs(dx * (qy - ay) - dy * (qx - ax));
      if(dp > 5 || dq > 5) continue;
      const t0 = dx * (px - ax) + dy * (py - ay), t1 = dx * (qx - ax) + dy * (qy - ay);
      const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(L, Math.max(t0, t1));
      if(hi - lo > 2){ cuts.push([lo, hi]); cutSet.add(o.id); if((stage.openings3d || {})[o.id] && stage.openings3d[o.id].curtain) hasCurtain = true; }
    }
    cuts.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for(const c of cuts){ const last = merged[merged.length - 1]; if(last && c[0] <= last[1]) last[1] = Math.max(last[1], c[1]); else merged.push([c[0], c[1]]); }
    const rest = []; let cur = 0;
    for(const c of merged){ if(c[0] > cur) rest.push([cur, c[0]]); cur = c[1]; }
    if(cur < L) rest.push([cur, L]);
    const angle = -Math.atan2(dy, dx);
    for(const r of rest){
      if(r[1] - r[0] < 2) continue;
      const s0 = r[0] <= 0 ? -extPx : r[0], s1 = r[1] >= L ? L + extPx : r[1];
      const mid = (s0 + s1) / 2;
      // 入隅側の端（壁の端が別の壁に突き当たっている所）だけ少し暗くする
      const j0 = r[0] <= 0 && touchesWall(plan, ax, ay, wi), j1 = r[1] >= L && touchesWall(plan, bx, by, wi);
      place(wx(ax + dx * mid), wz(ay + dy * mid), (s1 - s0) * S, H.wall, 0.12, 0, angle, wallMats, null, AO ? aoBox((s1 - s0) * S, H.wall, j0, j1, 0.6) : null);
      wallBoxes++;
      if(hasCurtain){   // カーテンのある窓が載る壁だけ、本来の高さ（2.0m）まで影を落とさせる
        const sw = place(wx(ax + dx * mid), wz(ay + dy * mid), (s1 - s0) * S, 2.0 - H.wall, 0.12, H.wall, angle, matShadowWall);
        sw.receiveShadow = false; sw.renderOrder = -1; shadowWalls++;
      }
    }
  }
  // 障害物・隣戸
  const matFullSide = lamAO(COL.fullSide), matLowSide = lamAO(COL.lowSide), matLowTop = lam(COL.lowTop), matNb = lamAO(COL.neighbor);
  const lowMats = [matLowSide, matLowSide, matLowTop, matLowSide, matLowSide, matLowSide];
  for(const b of plan.blocks){
    if(b.h === 'low') rectBox(b.r, H.low_block, lowMats);
    else rectBox(b.r, H.wall, [matFullSide, matFullSide, matCut, matFullSide, matFullSide, matFullSide]);
  }
  for(const n of plan.neighbors) rectBox(n, H.neighbor, matNb);

  // 開口の戸・帯・窓枠・当たり判定
  const o3 = stage.openings3d || {};
  const openings = {}, openingList = [], hitGroup = new THREE.Group(); group.add(hitGroup);
  const matGlass = new THREE.MeshBasicMaterial({ color:COL.glass, transparent:true, opacity:0.28, depthWrite:false });
  const matDoor = lam(COL.door), matFrame = lam(COL.frame);
  for(const o of plan.openings){
    const cfg = Object.assign({ sill:0, curtain:false, inward:null }, o3[o.id] || {});
    const [px, py, qx, qy] = o.seg;
    const Lm = Math.hypot(qx - px, qy - py) * S;
    const dx = (qx - px) / Math.hypot(qx - px, qy - py), dz = (qy - py) / Math.hypot(qx - px, qy - py);
    const angle = -Math.atan2(dz, dx);
    const sx = wx(px), sz = wz(py), ex = wx(qx), ez = wz(qy);
    const info = { id:o.id, o, type:o.type, Lm, dx, dz, angle, sx, sz, ex, ez, mx:(sx + ex) / 2, mz:(sz + ez) / 2,
      sill:cfg.sill, curtain:!!cfg.curtain, inward:cfg.inward, vis:o.open ? 1 : 0, panels:[], band:null };
    openings[o.id] = info; openingList.push(info);
    if(o.type === 'open') continue;
    const isWin = o.type === 'window';
    const top = isWin ? (cfg.curtain ? H.head : H.wall) : H.wall;
    if(isWin && cfg.sill > 0) place(info.mx, info.mz, Lm, cfg.sill, 0.12, 0, angle, sillMats, null, AO ? aoBox(Lm, cfg.sill, 0, 0, 0.6) : null);
    const y0 = isWin ? cfg.sill : 0, ph = top - y0, thick = isWin ? 0.03 : 0.04;
    const mk = (side) => { const m = new THREE.Mesh(UB, isWin ? matGlass : matDoor); if(isWin) m.renderOrder = 2; else { m.castShadow = true; m.receiveShadow = true; } m.rotation.y = angle; group.add(m); return { mesh:m, side, y0, ph, thick, span: isWin ? Lm / 2 : Lm }; };
    if(isWin){ info.panels.push(mk('start')); info.panels.push(mk('end')); } else info.panels.push(mk('start'));
    // 足元の帯
    const band = new THREE.Mesh(UB, new THREE.MeshBasicMaterial({ color:0xdc3232 }));
    band.scale.set(Lm, 0.02, 0.10); band.position.set(info.mx, 0.02, info.mz); band.rotation.y = angle; group.add(band); info.band = band;
    // 窓枠
    if(cfg.curtain){
      const fm = matFrame;   // 1材質（6面ぶんの描画を避ける）
      place(sx, sz, 0.05, 2.05, 0.05, 0, angle, fm); place(ex, ez, 0.05, 2.05, 0.05, 0, angle, fm);
      place(info.mx, info.mz, Lm, 0.05, 0.05, H.head - 0.025, angle, fm);
    }
    // 当たり判定（見えない箱）
    const hb = new THREE.Mesh(UB, new THREE.MeshBasicMaterial({ visible:false }));
    hb.scale.set(Lm + 0.1, 2.0, 0.5); hb.position.set(info.mx, 1.0, info.mz); hb.rotation.y = angle; hb.userData.id = o.id; hb.visible = false;
    hitGroup.add(hb); info.hit = hb;
    updateVis(info);
  }
  function updateVis(info){
    const vis = info.vis;
    for(const p of info.panels){
      const len = p.span * (1 - 0.8 * vis);
      // 窓の2枚: start側は開口の始点から、end側は終点から。1枚の戸は始点から。
      const dist = p.side === 'start' ? len / 2 : info.Lm - len / 2;
      p.mesh.scale.set(Math.max(len, 1e-4), p.ph, p.thick);
      p.mesh.position.set(info.sx + info.dx * dist, p.y0 + p.ph / 2, info.sz + info.dz * dist);
    }
    if(info.band){
      const a = COL.bandClosed, b = COL.bandOpen;
      info.band.material.color.setRGB(((a[0] + (b[0] - a[0]) * vis) / 255), ((a[1] + (b[1] - a[1]) * vis) / 255), ((a[2] + (b[2] - a[2]) * vis) / 255), THREE.SRGBColorSpace);
    }
  }
  function setVis(id, vis){ const info = openings[id]; if(!info) return; info.vis = vis; updateVis(info); }

  // 風向きの矢印
  const arrowPivot = new THREE.Group(); group.add(arrowPivot);
  { const pts = [[-22, -8], [8, -8], [8, -16], [26, 0], [8, 16], [8, 8], [-22, 8]].map(p => new THREE.Vector2(p[0] * 0.022, p[1] * 0.022));   // v2: 1単位0.022m（v1の約0.7倍）
    const g = new THREE.ShapeGeometry(new THREE.Shape(pts));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color:COL.arrow, side:THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; arrowPivot.add(m); arrowPivot.position.y = H.neighbor + 0.02; }   // 東西は隣戸の箱（高さ0.25）の上に載るので、その上に浮かせて隠れないようにする
  function setArrow(dir){
    const len = Math.hypot(dir.x, dir.y), dxn = dir.x / len, dzn = dir.y / len;
    const half = Math.abs(dxn) * (bounds.maxX - bounds.minX) / 2 + Math.abs(dzn) * (bounds.maxZ - bounds.minZ) / 2;
    arrowPivot.position.set(-dxn * (half + 0.7), H.neighbor + 0.02, -dzn * (half + 0.7));
    arrowPivot.rotation.y = -Math.atan2(dzn, dxn);
  }
  // 北の印
  { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    g.fillStyle = '#fbf9f4'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#222'; g.beginPath(); g.moveTo(32, 3); g.lineTo(44, 24); g.lineTo(20, 24); g.closePath(); g.fill();
    g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('北', 32, 45);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({ map:tex }));
    m.rotation.x = -Math.PI / 2; m.position.set(wx(plan.width) + 0.9, 0.02, wz(0) - 0.9); group.add(m); }

  group.updateMatrixWorld(true);

  // タップ判定。sx, sy は Canvas 内の位置(CSS px)。見えない箱に当て、外れたら開口の中心(高さ0.6m)に36px以内で一番近いものを選ぶ。
  const ray = new THREE.Raycaster(), v3 = new THREE.Vector3();
  function pick(camera, sx, sy, W, Hh){
    camera.updateMatrixWorld(); hitGroup.updateMatrixWorld(true);
    ray.setFromCamera({ x:sx / W * 2 - 1, y:-(sy / Hh * 2 - 1) }, camera);
    const hits = ray.intersectObjects(hitGroup.children, false);
    if(hits.length){
      // 見えない箱は背が高く重なって見えるので、当たった箱のうち中心(高さ0.6m)がタップ位置に一番近いものを選ぶ
      let pick1 = null, pd = 1e9;
      for(const h of hits){ const p = screenOf(openings[h.object.userData.id], camera, W, Hh, 0.6), d = Math.hypot(p.x - sx, p.y - sy); if(d < pd){ pd = d; pick1 = h.object.userData.id; } }
      return pick1;
    }
    let best = null, bd = 36;
    for(const info of openingList){
      if(!info.hit) continue;
      const p = screenOf(info, camera, W, Hh, 0.6), d = Math.hypot(p.x - sx, p.y - sy);
      if(d <= bd){ bd = d; best = info.id; }
    }
    return best;
  }
  function screenOf(info, camera, W, Hh, y){
    v3.set(info.mx, y, info.mz).project(camera);
    return { x:(v3.x + 1) / 2 * W, y:(1 - v3.y) / 2 * Hh };
  }

  return { group, S, cx, cy, wx, wz, bounds, openings, openingList, quad, setVis, setArrow, pick, screenOf, floorTex,
    wallBoxes, shadowWalls, AO, cutOpenings:Array.from(cutSet), heights:H };
};
})();
