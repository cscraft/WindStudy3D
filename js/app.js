// WindStudy3D: 読み込み・操作・毎フレームの進行・性能の自動調整・検証用フック。
// 計算（sim.step / moveParticles / buildMask / reset）を呼ぶのはこのファイルだけ。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE, WSP = window.WSP;
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEBUG = params.get('debug') === '1';
const JP = { window:'窓', door:'ドア', sliding:'引き戸', open:'通路' };
const T_ANIM_OPEN = 0.45, T_MASK_OPEN = 0.75, T_CLOSE = 0.30;
const t0 = performance.now() / 1000, nowSec = () => performance.now() / 1000 - t0;
const events = [];
const debug = WS3D.debug = { events };

function fail(msg){ const m = $('msg'); m.textContent = msg; m.style.display = 'flex'; }
function fetchJSON(url){ return fetch(url).then(r => { if(!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }); }
function loadImg(url){ return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('image ' + url)); im.src = url; }); }
function normalizePlan(plan){
  plan.blocks = plan.blocks || []; plan.neighbors = plan.neighbors || []; plan.openings = plan.openings || []; plan.walls = plan.walls || [];
  plan.openings.forEach((o, i) => { o.id = o.id || ('o' + (i + 1)); o.name = o.name || ((JP[o.type] || '開口') + (i + 1)); if(o.open === undefined) o.open = o.type !== 'door'; });
  return plan;
}

async function init(){
  let stage, plan, img;
  try {
    stage = await fetchJSON('data/stage3d.json');
    plan = normalizePlan(await fetchJSON('data/' + stage.plan));
    img = await loadImg('data/' + (plan.image || 'plan.png'));
  } catch(e){ fail('読み込めませんでした。起動.bat から開いてください。'); return; }
  if(img.naturalWidth !== plan.width || img.naturalHeight !== plan.height) console.warn('[WS3D] plan.png size differs from plan.json', img.naturalWidth, img.naturalHeight, plan.width, plan.height);

  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas:$('cv'), antialias:true }); }
  catch(e){ fail('この端末では表示できません'); return; }
  renderer.setClearColor(0xe9eef3);
  // 影（§16.3.3）: シャドウマップ1枚。描き直しは必要なときだけ（autoUpdate=false）
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;

  // 最初の状態
  const closedList = stage.init_closed || [];
  for(const o of plan.openings){ if(o.ext){ o._rec = !!o.open; o.open = false; } else o.open = !closedList.includes(o.id); }
  const sim = WSP.createSim(plan);
  sim.dirIndex = 1; sim.strength = 0.7;
  const DIRS = WSP.DIRS;

  const scene = new THREE.Scene();
  // 光（§16.3.3）: 午後の南西の太陽（高さ約35°）＋空の光。トーンマッピングなし
  scene.add(new THREE.HemisphereLight(0xfff4e6, 0xc9d6c0, 2.1));
  const dl = new THREE.DirectionalLight(0xffe7c6, 4.2); dl.position.set(-5.5, 6.5, 7.5); dl.target.position.set(0, 0, 0); scene.add(dl); scene.add(dl.target);
  dl.castShadow = true;
  { const sh = dl.shadow; sh.mapSize.set(2048, 2048); sh.bias = -0.001; sh.normalBias = 0.05;
    sh.camera.left = -6; sh.camera.right = 6; sh.camera.top = 9; sh.camera.bottom = -9; sh.camera.near = 1; sh.camera.far = 40; sh.camera.updateProjectionMatrix(); }
  const model = WS3D.buildModel(plan, stage, img, sim);
  scene.add(model.group);
  model.floorTex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const scenery = WS3D.createScenery(scene, sim, model, stage);
  const heat = WS3D.createHeat(sim, model);
  const wind = WS3D.createWind(sim, model, stage);
  scene.add(wind.mesh);
  const curtains = WS3D.createCurtains(sim, model, stage);
  const cam = WS3D.createCamera($('cv'), model, { onEvent:type => pushEvent(type, ''),
    onTap:(x, y) => { if(swallowTap){ swallowTap = false; return; } const r = $('cv').getBoundingClientRect(); const id = model.pick(cam.camera, x, y, r.width, r.height); if(id) tapOpening(id, true); } });
  model.setArrow(DIRS[sim.dirIndex]);
  for(const o of plan.openings) model.setVis(o.id, o.open ? 1 : 0);

  // 読み込み時の検査
  for(const id of Object.keys(stage.openings3d || {})){
    const info = model.openings[id];
    if(!info){ console.warn('[WS3D] stage3d: unknown opening', id); continue; }
    if(info.inward){
      const o = info.o, nl = Math.hypot(info.inward[0], info.inward[1]);
      const xp = (o.seg[0] + o.seg[2]) / 2 + info.inward[0] / nl * 14, yp = (o.seg[1] + o.seg[3]) / 2 + info.inward[1] / nl * 14;
      const c = sim.idx(Math.floor(xp / sim.CELL), Math.floor(yp / sim.CELL));
      if(!sim.interior[c]) console.warn('[WS3D] stage3d: inward point is not interior', id);
    }
  }

  // ---- 状態 ----
  let level = Math.max(0, Math.min(2, parseInt(params.get('level') || '0', 10) || 0));
  let heatEvery = 2, curtainIters = 4, simSteps = 2, dprCap = 2;
  let tickCount = 0, testField = null, showMode = 'both', fps = 0;
  let shadowDirty = true, shadowUpdates = 0, paused = false, lastCalls = 0, shadowSize = 2048;
  const anims = {};          // id -> {kind:'open'|'close', t0, animEnded}
  const firstMoved = {}; let armed = false;
  let dbgCanvas = null;

  function pushEvent(type, id){ events.push({ t:nowSec(), type, id }); }
  function applyLevel(n){
    level = n;
    dprCap = [2, 1.5, 1][n]; heatEvery = [2, 4, 4][n]; curtainIters = [4, 4, 2][n]; simSteps = [2, 2, 1][n];
    wind.setEvenOnly(n >= 1);
    heat.setSpatial(n < 2);
    // 影: 段階1は影の絵を1024に、段階2は影なし（壁ぎわの暗がりは床の絵に焼いてあるので残る）
    dl.castShadow = n < 2;
    if(n < 2 && shadowSize !== [2048, 1024][n]){ shadowSize = [2048, 1024][n]; dl.shadow.mapSize.set(shadowSize, shadowSize); if(dl.shadow.map){ dl.shadow.map.dispose(); dl.shadow.map = null; } }
    shadowDirty = true;
    $('stat').textContent = (DEBUG ? 'fps ' + Math.round(fps) + '　' : '') + (n >= 1 ? '省エネ動作' : '');
    resize();
  }
  function resize(){
    const st = $('stage'), w = st.clientWidth, h = st.clientHeight; if(!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(w, h, false);
    cam.resize(w, h);
  }
  new ResizeObserver(resize).observe($('stage'));
  window.addEventListener('resize', resize);

  // ---- 開閉 ----
  // 窓へ寄る先: 開口の中心から室内側へ0.8m（inward が無ければ、両側14pxの点のうち室内セルの側）
  function inwardOf(info){
    let nx, nz;
    if(info.inward){ const nl = Math.hypot(info.inward[0], info.inward[1]); nx = info.inward[0] / nl; nz = info.inward[1] / nl; }
    else {
      const o = info.o, mx = (o.seg[0] + o.seg[2]) / 2, my = (o.seg[1] + o.seg[3]) / 2, ex = o.seg[2] - o.seg[0], ey = o.seg[3] - o.seg[1], el = Math.hypot(ex, ey) || 1;
      nx = -ey / el; nz = ex / el;
      const c = sim.idx(Math.floor((mx + nx * 14) / sim.CELL), Math.floor((my + nz * 14) / sim.CELL));
      if(!sim.interior[c]){ nx = -nx; nz = -nz; }
    }
    return { x:nx, z:nz };
  }
  function tapOpening(id, fromCanvas){
    const info = model.openings[id], o = info && info.o;
    if(!o || o.type === 'open' || anims[id]) return;
    pushEvent('tap', id);
    const opening = !o.open;
    anims[id] = { kind:o.open ? 'close' : 'open', t0:nowSec(), animEnded:false };
    shadowDirty = true;
    if(fromCanvas === true && opening && o.ext && cam.autoEnabled && !cam.running){   // カメラ演出: Canvas のタップで開けたときだけ
      const d = inwardOf(info); cam.startFollow(nowSec(), info.mx + d.x * 0.8, info.mz + d.z * 0.8);
    }
  }
  function updateAnims(){
    const t = nowSec();
    if(Object.keys(anims).length) shadowDirty = true;   // 戸が動いている間は毎コマ影を描き直す（最後の1コマも含む）
    for(const id of Object.keys(anims)){
      const a = anims[id], o = model.openings[id].o, dt = t - a.t0;
      if(a.kind === 'open'){
        const p = Math.min(1, dt / T_ANIM_OPEN); model.setVis(id, 1 - (1 - p) * (1 - p));
        if(dt >= T_ANIM_OPEN && !a.animEnded){ a.animEnded = true; pushEvent('animEnd', id); }
        if(dt >= T_MASK_OPEN){ o.open = true; sim.buildMask(); armed = true; pushEvent('maskApplied', id); delete anims[id]; }
      } else {
        const p = Math.min(1, dt / T_CLOSE); model.setVis(id, 1 - (1 - (1 - p) * (1 - p)));
        if(dt >= T_CLOSE){ o.open = false; model.setVis(id, 0); sim.buildMask(); armed = true; pushEvent('closeApplied', id); delete anims[id]; }
      }
    }
  }
  function recommended(){ for(const o of plan.openings) if(o.ext && o._rec && !o.open) tapOpening(o.id); }
  function resetAll(){
    for(const id of Object.keys(anims)) delete anims[id];
    for(const o of plan.openings){ o.open = o.ext ? false : !closedList.includes(o.id); model.setVis(o.id, o.open ? 1 : 0); }
    sim.buildMask(); sim.reset(); testField = null;
    curtains.reset(); wind.clear(); heat.update();
    for(const k of Object.keys(firstMoved)) delete firstMoved[k]; armed = false;
    heat.reset(); heat.update(); shadowDirty = true;
    cam.reset(); events.length = 0; tickCount = 0;
  }

  // ---- 1ティック ----
  function fillTest(){
    const [u0, v0] = testField;
    for(let c = 0; c < sim.N; c++){ if(sim.solid[c]){ sim.u[c] = 0; sim.v[c] = 0; sim.fresh[c] = 0; } else { sim.u[c] = u0; sim.v[c] = v0; sim.fresh[c] = 1; } }
  }
  // 追う動き: 注視点を粒の半分の速さで流す（格子座標で += (u,v)×0.8。壁セルなら進まない）
  function followStep(x, z){
    const px = x / model.S + model.cx, py = z / model.S + model.cy, s = sim.sampleAt(px, py);
    const nx = px + s.u * 0.8 * sim.CELL, ny = py + s.v * 0.8 * sim.CELL, i = Math.floor(nx / sim.CELL), j = Math.floor(ny / sim.CELL);
    if(i < 0 || i >= sim.NX || j < 0 || j >= sim.NY || sim.solid[sim.idx(i, j)]) return { x, z };
    return { x:model.wx(nx), z:model.wz(ny) };
  }
  function tick(){
    tickCount++;
    if(testField) fillTest(); else for(let k = 0; k < simSteps; k++) sim.step();
    sim.moveParticles();
    curtains.tick(tickCount / 60, curtainIters);
    scenery.tick(tickCount / 60);
    cam.followTick(followStep);
    wind.tick();
    if(armed) for(const cu of curtains.order){ if(!firstMoved[cu.id] && cu.maxDisp > 0.02){ firstMoved[cu.id] = true; pushEvent('curtainFirstMove', cu.id); } }
    if(tickCount % heatEvery === 0) heat.update();
    if(dbgCanvas && tickCount % 30 === 0) heat.draw2D(dbgCanvas);
  }

  // ---- フレーム ----
  let last = performance.now(), acc = 0, fpsN = 0, fpsT = performance.now(), lowSec = 0;
  function frame(now){
    requestAnimationFrame(frame);
    acc += Math.min(now - last, 100) / 1000; last = now;
    if(!paused) updateAnims();
    if(acc >= 1 / 60){ if(!paused) tick(); acc = Math.min(acc - 1 / 60, 1 / 60); }
    cam.update(nowSec());
    updateHint();
    if(dl.castShadow && shadowDirty){ renderer.shadowMap.needsUpdate = true; shadowUpdates++; shadowDirty = false; }
    renderer.render(scene, cam.camera);
    lastCalls = renderer.info.render.calls;
    fpsN++;
    if(now - fpsT >= 1000){
      fps = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now;
      if(fps < 28) lowSec++; else lowSec = 0;
      if(lowSec >= 3 && level < 2){ lowSec = 0; applyLevel(level + 1); pushEvent('degrade', ''); }
      else $('stat').textContent = (DEBUG ? 'fps ' + Math.round(fps) + '　' : '') + (level >= 1 ? '省エネ動作' : '');
    }
  }

  // 一言: 計算に反映済みで開いている外の開口がちょうど1つのときだけ
  let hintOn = null, swallowTap = false;   // 「i」の枠を閉じたクリックは、窓のタップとして扱わない
  function updateHint(){
    const on = plan.openings.filter(o => o.ext && o.open).length === 1;
    if(on !== hintOn){ hintOn = on; $('hint').textContent = on ? 'もう1か所開けると、風が通り抜けます。' : ''; }
  }
  // 「i」の枠
  { const pop = $('infoPop'), btn = $('btnInfo');
    const set = b => { pop.hidden = !b; btn.setAttribute('aria-expanded', b ? 'true' : 'false'); };
    btn.onclick = e => { e.stopPropagation(); set(pop.hidden); };
    document.addEventListener('pointerdown', e => { if(!pop.hidden && !pop.contains(e.target) && e.target !== btn){ set(false); if(e.target === $('cv')) swallowTap = true; } }, true);
    document.addEventListener('pointerup', () => setTimeout(() => { swallowTap = false; }, 0), true); }
  // カメラ演出 ON/OFF（既定ON。?autocam=0 または「視差効果を減らす」ならOFFで始まる）
  function syncAutoUI(){ Array.from($('camMode').children).forEach(b => b.classList.toggle('on', (b.dataset.c === 'on') === cam.autoEnabled)); }
  function setAutoCam(b){ cam.setAutoEnabled(b); syncAutoUI(); }
  Array.from($('camMode').children).forEach(b => b.onclick = () => setAutoCam(b.dataset.c === 'on'));
  { const off = params.get('autocam') === '0' || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if(off) cam.setAutoEnabled(false); events.length = 0; syncAutoUI(); }
  // 自動回転 ON/OFF（既定OFF。?rotate=1 でONで始まる。「視差効果を減らす」の端末ではOFFで始まる）
  function syncRotUI(){ Array.from($('rotMode').children).forEach(b => b.classList.toggle('on', (b.dataset.r === 'on') === cam.autoRotate));
    const t = $('rotTop'); t.classList.toggle('on', cam.autoRotate); t.textContent = cam.autoRotate ? '自動回転 ON' : '自動回転 OFF'; t.setAttribute('aria-pressed', cam.autoRotate ? 'true' : 'false'); }
  $('rotTop').onclick = () => setAutoRotate(!cam.autoRotate);   // 上の帯の切替（操作欄の自動回転と同じもの）
  function setAutoRotate(b){ cam.setAutoRotate(b); syncRotUI(); }
  Array.from($('rotMode').children).forEach(b => b.onclick = () => setAutoRotate(b.dataset.r === 'on'));
  { const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(params.get('rotate') === '1' && !reduced) cam.setAutoRotate(true); events.length = 0; syncRotUI(); }

  // ---- 画面の操作 ----
  $('btnRec').onclick = recommended;
  $('btnReset').onclick = resetAll;
  const dial = $('dial');
  DIRS.forEach((d, i) => {
    const b = document.createElement('button');
    if(!d.n){ b.className = 'c'; b.textContent = '⌂'; b.disabled = true; }
    else { b.textContent = d.n; if(i === sim.dirIndex) b.classList.add('on');
      b.onclick = () => { sim.dirIndex = i; model.setArrow(DIRS[i]); Array.from(dial.children).forEach(x => x.classList.remove('on')); b.classList.add('on'); }; }
    dial.appendChild(b);
  });
  function setShow(v){
    showMode = v; heat.mesh.visible = v !== 'particles'; wind.setShown(v !== 'heat');
    Array.from($('view').children).forEach(b => b.classList.toggle('on', b.dataset.v === v));
  }
  Array.from($('view').children).forEach(b => b.onclick = () => setShow(b.dataset.v));
  if(DEBUG){ dbgCanvas = document.createElement('canvas'); const h = document.createElement('h2'); h.textContent = '検証用2D図'; $('dbg').appendChild(h); $('dbg').appendChild(dbgCanvas); }

  // ---- 検証用フック ----
  Object.defineProperty(debug, 'sim', { get:() => sim });
  debug.parity = async function(steps){
    const p = normalizePlan(await fetchJSON('data/' + stage.plan));
    const s = WSP.createSim(p); s.dirIndex = 1; s.strength = 0.7;
    for(let k = 0; k < steps; k++) s.step();
    let sum = 0, max = 0; for(let c = 0; c < s.N; c++){ const q = Math.hypot(s.u[c], s.v[c]); sum += q; if(q > max) max = q; }
    return { N:s.N, sum, max };
  };
  debug.run = function(steps){ for(let k = 0; k < steps; k++) tick(); heat.update(); };
  debug.setOpen = function(id, val){
    const info = model.openings[id]; if(!info) throw new Error('no opening ' + id);
    delete anims[id]; info.o.open = !!val; model.setVis(id, val ? 1 : 0); sim.buildMask(); shadowDirty = true;
  };
  debug.tap = id => tapOpening(id, false);
  debug.screenOf = function(id){
    const info = model.openings[id], r = $('cv').getBoundingClientRect(); cam.camera.updateMatrixWorld();
    const p = model.screenOf(info, cam.camera, r.width, r.height, 0.6); return { x:r.left + p.x, y:r.top + p.y };
  };
  debug.worldOf = (px, py) => ({ x:model.wx(px), z:model.wz(py) });
  debug.state = function(){
    const op = {}; for(const o of plan.openings) op[o.id] = { open:!!o.open, vis:model.openings[o.id].vis, busy:!!anims[o.id] };
    const st = cam.state;
    return { tick:tickCount, level, fps, show:{ particles:showMode !== 'heat', heat:showMode !== 'particles' },
      camera:{ az:st.az, el:st.el, dist:st.dist, fitDist:cam.fitDist, target:{ x:st.target.x, z:st.target.z }, initial:cam.initial },
      openings:op, curtains:curtains.state(), particlesVisible:wind.particlesVisible, particleYMin:wind.yMin, particleYMax:wind.yMax,
      wallBoxes:model.wallBoxes, cutOpenings:model.cutOpenings,
      visual:{ shadow:!!dl.castShadow, shadowMapSize:dl.castShadow ? shadowSize : 0, shadowUpdates, drawCalls:lastCalls, heatMode:'smooth', ao:model.AO },
      autoCam:{ enabled:cam.autoEnabled, running:cam.running },
      autoRotate:{ enabled:cam.autoRotate, rotating:cam.rotating, speed:cam.rotateSpeed } };
  };
  debug.heatAt = (px, py) => heat.heatAt(px, py);
  debug.setCamera = (az, el, dist, tx, tz) => cam.setCamera(az, el, dist, tx, tz);   // tx,tz（世界座標）で注視点も指定できる
  debug.topView = () => cam.setCamera(0, 89);
  debug.setLevel = n => applyLevel(Math.max(0, Math.min(2, n | 0)));
  debug.testField = function(u0, v0){ if(u0 == null){ testField = null; sim.reset(); } else testField = [u0, v0]; };
  debug.forceWind = (id, u, v) => curtains.forceWind(id, u, v);
  // 輝度の実測（検証用）: 世界座標の点を画面へ投影し、その5×5画素の平均輝度（0〜1）を返す
  debug.lumAt = function(x, y, z){
    const v = new THREE.Vector3(x, y, z).project(cam.camera), gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    renderer.render(scene, cam.camera);
    const px = Math.max(2, Math.min(w - 3, Math.round((v.x + 1) / 2 * w))), py = Math.max(2, Math.min(h - 3, Math.round((v.y + 1) / 2 * h))), A = new Uint8Array(100);
    gl.readPixels(px - 2, py - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, A);
    let s = 0; for(let i = 0; i < 100; i += 4) s += (0.2126 * A[i] + 0.7152 * A[i + 1] + 0.0722 * A[i + 2]) / 255;
    return { lum:s / 25, x:(v.x + 1) / 2 * w, y:(1 - v.y) / 2 * h };
  };
  debug.plants = () => scenery.plants();
  debug.setAutoCam = setAutoCam;
  debug.setAutoRotate = setAutoRotate;
  debug.pause = b => { paused = !!b; };
  // カメラから開口の中心（高さ1.0m）への視線が、木・低木・鉢に当たるか
  debug.occluded = function(id){
    const info = model.openings[id]; if(!info) throw new Error('no opening ' + id);
    cam.camera.updateMatrixWorld(); scenery.prepareRaycast();
    const from = cam.camera.position, to = new THREE.Vector3(info.mx, 1.0, info.mz), dir = to.clone().sub(from), d = dir.length();
    const ray = new THREE.Raycaster(from, dir.normalize(), 0, d); return ray.intersectObjects(scenery.targets, false).length > 0;
  };
  // 止めた状態で、粒を描いた絵と隠した絵を比べる（§16.4）
  debug.particleContrast = function(){
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, A = new Uint8Array(w * h * 4), B = new Uint8Array(w * h * 4), vis = wind.mesh.visible;
    wind.mesh.visible = true; renderer.render(scene, cam.camera); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, A);
    wind.mesh.visible = false; renderer.render(scene, cam.camera); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, B);
    wind.mesh.visible = vis;
    const L = (a, i) => (0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]) / 255, diffs = [];
    for(let i = 0; i < w * h * 4; i += 4){ const la = L(A, i), lb = L(B, i), d = Math.abs(la - lb); if(d > 0.02) diffs.push([d, la, lb]); }
    diffs.sort((p, q) => q[0] - p[0]);
    const core = diffs.slice(0, Math.floor(diffs.length * 0.3)), ratios = core.map(e => (Math.max(e[1], e[2]) + 0.05) / (Math.min(e[1], e[2]) + 0.05)).sort((p, q) => p - q);
    const n = ratios.length;
    return { pixels:n, covered:diffs.length, median:n ? ratios[Math.floor(n / 2)] : 0, p10:n ? ratios[Math.floor(n * 0.1)] : 0 };
  };
  debug.snapshot = function(){ renderer.render(scene, cam.camera); return renderer.domElement.toDataURL('image/png'); };

  setShow('both');
  applyLevel(level);
  heat.update();
  if(dbgCanvas) heat.draw2D(dbgCanvas);
  heat.jumpToNow();
  cam.startIntro(nowSec());   // 起動時の回り込み（OFFなら何もしない）
  requestAnimationFrame(t => { last = t; fpsT = t; requestAnimationFrame(frame); });
}
init();
})();
