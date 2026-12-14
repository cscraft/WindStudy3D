// WindStudy3D: 視点の操作（自前）とタップの判定。Pointer Events だけを使う。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE;
const D2R = Math.PI / 180, TAN = Math.tan(17.5 * D2R);
WS3D.createCamera = function(canvas, model, opts){
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 200);
  const B = model.bounds, TY = 0.8;
  const st = { az:52, el:34, dist:20, target:{ x:0, z:0 } };
  const ev = (opts && opts.onEvent) || (() => {});
  let autoEnabled = true, auto = null;   // auto: { kind:'intro'|'follow', ... }（v2 カメラ演出）
  const ROT_SPEED = 4.2;   // 自動回転の速さ（度/秒。時間で決める）
  let rotateOn = false, rotLast = null;   // 自動回転の切替と、前回 update が呼ばれた時刻
  let W = 1, H = 1, fitDist = 20, moved = false;
  const corners = [];
  for(const x of [B.minX - 0.4, B.maxX + 0.4]) for(const y of [0, 2.1]) for(const z of [B.minZ - 0.4, B.maxZ + 0.4]) corners.push(new THREE.Vector3(x, y, z));
  function initial(){ return W >= H ? { az:52, el:34 } : { az:25, el:42 }; }
  function place(az, el, dist, tx, tz){
    const ce = Math.cos(el * D2R);
    camera.position.set(tx + dist * ce * Math.sin(az * D2R), TY + dist * Math.sin(el * D2R), tz + dist * ce * Math.cos(az * D2R));
    camera.lookAt(tx, TY, tz); camera.updateMatrixWorld(true);
  }
  function computeFit(){
    const o = initial(); const v = new THREE.Vector3();
    let d = 5;
    for(let n = 0; n < 300; n++){
      place(o.az, o.el, d, 0, 0);
      let ok = true;
      for(const c of corners){ v.copy(c).project(camera); if(Math.abs(v.x) > 0.94 || Math.abs(v.y) > 0.92){ ok = false; break; } }
      if(ok) return d; d *= 1.05;
    }
    return d;
  }
  function apply(){
    st.el = Math.max(12, Math.min(89, st.el));
    st.dist = Math.max(fitDist * 0.35, Math.min(fitDist * 1.5, st.dist));
    st.target.x = Math.max(B.minX, Math.min(B.maxX, st.target.x)); st.target.z = Math.max(B.minZ, Math.min(B.maxZ, st.target.z));
    place(st.az, st.el, st.dist, st.target.x, st.target.z);
  }
  function reset(){ auto = null; const o = initial(); st.az = o.az; st.el = o.el; st.dist = fitDist; st.target.x = 0; st.target.z = 0; moved = false; apply(); }
  function resize(w, h){
    W = Math.max(1, w); H = Math.max(1, h); camera.aspect = W / H; camera.updateProjectionMatrix();
    fitDist = computeFit();
    if(!moved) reset(); else apply();
  }
  function setCamera(az, el, dist, tx, tz){ auto = null; if(tx != null){ st.target.x = tx; st.target.z = tz; } st.az = az; st.el = el; st.dist = (dist == null) ? fitDist : dist; moved = true; apply(); }
  // ---- カメラ演出（設計書 §16.7）----
  const sm = p => p * p * (3 - 2 * p), lerp = (a, b, t) => a + (b - a) * t;
  function cancelAuto(type){ if(!auto) return; auto = null; if(type) ev(type); }
  function startIntro(now){
    if(!autoEnabled) return;
    auto = { kind:'intro', t0:now }; moved = true;
  }
  // 窓へ寄る（1.2秒）→ 流れを追う（最長6秒）→ 元の視点へ戻る（1.5秒）。tx,tz＝寄り先の注視点（世界座標）
  function startFollow(now, tx, tz){
    if(!autoEnabled || auto) return false;
    auto = { kind:'follow', phase:'approach', t0:now, from:{ az:st.az, el:st.el, dist:st.dist, x:st.target.x, z:st.target.z }, to:{ x:tx, z:tz }, goal:{ x:tx, z:tz }, ret:null };
    moved = true; ev('followStart'); return true;
  }
  function setAutoRotate(b){
    b = !!b; if(b === rotateOn) return; rotateOn = b;
    ev(b ? 'autoRotateOn' : 'autoRotateOff');
  }
  function update(now){
    let dt = rotLast == null ? 0 : now - rotLast;
    dt = Math.max(0, Math.min(0.25, dt)); rotLast = now;
    if(!auto){
      // 自動回転（設計書 §16.15）: 指が1つも押されていないときだけ az を減らす
      if(rotateOn && ptrs.size === 0 && dt > 0){ st.az -= ROT_SPEED * dt; moved = true; apply(); }
      return;
    }
    if(auto.kind === 'intro'){
      const o = initial(), p = Math.min(1, (now - auto.t0) / 6), e = sm(p);
      st.az = lerp(o.az + 75, o.az, e); st.el = lerp(22, o.el, e); st.dist = lerp(fitDist * 1.35, fitDist, e); st.target.x = 0; st.target.z = 0; apply();
      if(p >= 1){ auto = null; moved = false; ev('introEnd'); }
      return;
    }
    const a = auto;
    if(a.phase === 'approach'){
      const p = Math.min(1, (now - a.t0) / 1.2), e = sm(p);
      st.target.x = lerp(a.from.x, a.to.x, e); st.target.z = lerp(a.from.z, a.to.z, e); st.dist = lerp(a.from.dist, fitDist * 0.5, e); apply();
      if(p >= 1){ a.phase = 'track'; a.t1 = now; }
    } else if(a.phase === 'track'){
      if(now - a.t1 >= 6){ a.phase = 'return'; a.t2 = now; a.ret = { az:st.az, el:st.el, dist:st.dist, x:st.target.x, z:st.target.z }; }
    } else {
      const p = Math.min(1, (now - a.t2) / 1.5), e = sm(p), f = a.from, r = a.ret;
      st.az = lerp(r.az, f.az, e); st.el = lerp(r.el, f.el, e); st.dist = lerp(r.dist, f.dist, e); st.target.x = lerp(r.x, f.x, e); st.target.z = lerp(r.z, f.z, e); apply();
      if(p >= 1){ auto = null; ev('followEnd'); }
    }
  }
  // 追う間、計算の1ティックごとに呼ぶ。step(x,z) は「粒の半分の速さで1ティック流した先」（壁なら元の位置）を返す
  function followTick(step){
    if(!auto || auto.kind !== 'follow' || auto.phase !== 'track') return;
    const g = auto.goal, n = step(g.x, g.z);
    g.x = Math.max(B.minX, Math.min(B.maxX, n.x)); g.z = Math.max(B.minZ, Math.min(B.maxZ, n.z));
    st.target.x = st.target.x * 0.9 + g.x * 0.1; st.target.z = st.target.z * 0.9 + g.z * 0.1;
    st.dist += (fitDist * 0.62 - st.dist) * 0.02; apply();
  }
  function setAutoEnabled(b){
    b = !!b; if(b === autoEnabled) return; autoEnabled = b;
    if(!b){ auto = null; ev('autocamOff'); } else ev('autocamOn');
  }
  function pan(dx, dy){
    const k = st.dist * 2 * TAN / H, a = st.az * D2R;
    const rx = Math.cos(a), rz = -Math.sin(a), fx = -Math.sin(a), fz = -Math.cos(a);
    st.target.x += -rx * dx * k + fx * dy * k; st.target.z += -rz * dx * k + fz * dy * k;
  }
  // ---- 指の扱い ----
  const ptrs = new Map();
  let tap = null, pinched = false, lastSpan = 0, lastMid = null;
  const two = () => { const a = Array.from(ptrs.values()); return a.length >= 2 ? [a[0], a[1]] : null; };
  canvas.style.touchAction = 'none';
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    cancelAuto('userTookControl');   // 触った瞬間にカメラ演出を止め、そのときの視点のまま渡す
    try { canvas.setPointerCapture(e.pointerId); } catch(_){}
    ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY, lx:e.clientX, ly:e.clientY, type:e.pointerType });
    if(ptrs.size === 1){ tap = { x:e.clientX, y:e.clientY, t:performance.now(), ok:e.button === 0 }; pinched = false; }
    else { if(tap) tap.ok = false; pinched = true; const p = two(); lastSpan = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); lastMid = { x:(p[0].x + p[1].x) / 2, y:(p[0].y + p[1].y) / 2 }; }
  });
  canvas.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if(!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if(tap && Math.hypot(p.x - tap.x, p.y - tap.y) >= 8) tap.ok = false;
    if(ptrs.size >= 2){
      const t = two(), span = Math.hypot(t[0].x - t[1].x, t[0].y - t[1].y), mid = { x:(t[0].x + t[1].x) / 2, y:(t[0].y + t[1].y) / 2 };
      if(span > 1 && lastSpan > 1) st.dist *= lastSpan / span;
      if(lastMid) pan(mid.x - lastMid.x, mid.y - lastMid.y);
      lastSpan = span; lastMid = mid; moved = true; apply();
    } else if(!pinched){
      const dx = p.x - p.lx, dy = p.y - p.ly;
      if(p.type === 'mouse' && (e.buttons & 2)){ pan(dx, dy); moved = true; apply(); }
      else if(p.type !== 'mouse' || (e.buttons & 1)){ if(tap && tap.ok) { /* 8px未満はタップの余地を残す */ } st.az -= dx * 0.3; st.el += dy * 0.3; moved = true; apply(); }
    }
    p.lx = p.x; p.ly = p.y;
  });
  function release(e, cancelled){
    const p = ptrs.get(e.pointerId); if(!p) return;
    ptrs.delete(e.pointerId);
    try { canvas.releasePointerCapture(e.pointerId); } catch(_){}
    if(cancelled && tap) tap.ok = false;
    if(ptrs.size === 0){
      if(!cancelled && tap && tap.ok && !pinched && performance.now() - tap.t < 400 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8){
        const r = canvas.getBoundingClientRect(); if(opts && opts.onTap) opts.onTap(e.clientX - r.left, e.clientY - r.top);
      }
      tap = null; pinched = false; lastMid = null;
    } else if(ptrs.size === 1){ const q = Array.from(ptrs.values())[0]; q.lx = q.x; q.ly = q.y; lastMid = null; }
  }
  canvas.addEventListener('pointerup', e => release(e, false));
  canvas.addEventListener('pointercancel', e => release(e, true));
  canvas.addEventListener('lostpointercapture', e => release(e, true));
  canvas.addEventListener('wheel', e => { e.preventDefault(); cancelAuto('userTookControl'); st.dist *= e.deltaY < 0 ? 0.92 : 1.08; moved = true; apply(); }, { passive:false });
  return { camera, state:st, resize, reset, setCamera, update, startIntro, startFollow, followTick, setAutoEnabled, setAutoRotate,
    get autoRotate(){ return rotateOn; }, get rotating(){ return rotateOn && !auto && ptrs.size === 0; }, get rotateSpeed(){ return ROT_SPEED; },
    get autoEnabled(){ return autoEnabled; }, get running(){ return auto ? auto.kind : null; }, get initial(){ return initial(); },
    get fitDist(){ return fitDist; }, get moved(){ return moved; } };
};
})();
