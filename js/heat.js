// WindStudy3D: 床の風の強さの色（元アプリ drawHeat と同じ規則）。sim は読むだけ。
(function(){
const WS3D = window.WS3D = window.WS3D || {};
const THREE = window.THREE;
// 2D図（?debug=1）は v1 の段階のベタ塗りのまま
const LEVELS = [[120,140,170,.45],[80,170,255,.5],[90,200,120,.55],[250,190,60,.6],[240,80,60,.65]];
// v2（設計書 §16.5）: 段階（levels・heatAt）は v1 の式のまま。絵だけ、5つの基準点の間をなめらかにつなぐ。
const ANCH = [[0.04, 120,140,170, .20], [0.19, 80,170,255, .42], [0.45, 90,200,120, .50], [0.80, 250,190,60, .56], [1.20, 240,80,60, .62]];
WS3D.createHeat = function(sim, model){
  const NX = sim.NX, NY = sim.NY, N = sim.N;
  const data = new Uint8Array(N * 4), levels = new Int8Array(N).fill(-1);
  const sRaw = new Float32Array(N), elig = new Uint8Array(N), hS = new Float32Array(N), hC = new Float32Array(N), cnt = new Float32Array(N), sSum = new Float32Array(N), disp = new Float32Array(N);
  let spatial = true;
  const tex = new THREE.DataTexture(data, NX, NY, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false; tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
  const mat = new THREE.MeshBasicMaterial({ map:tex, transparent:true, depthWrite:false, side:THREE.DoubleSide, fog:false });
  const mesh = model.quad(0, 0, NX * sim.CELL, NY * sim.CELL, 0.004, 0, 0, 1, 1, mat);
  mesh.renderOrder = 1;
  const col = [0, 0, 0, 0];
  function colorAt(s){
    if(s <= ANCH[0][0]){ const a = ANCH[0]; col[0] = a[1]; col[1] = a[2]; col[2] = a[3]; col[3] = a[4]; return col; }
    if(s >= ANCH[4][0]){ const a = ANCH[4]; col[0] = a[1]; col[1] = a[2]; col[2] = a[3]; col[3] = a[4]; return col; }
    let k = 0; while(s > ANCH[k + 1][0]) k++;
    const a = ANCH[k], b = ANCH[k + 1], t = (s - a[0]) / (b[0] - a[0]);
    for(let q = 0; q < 4; q++) col[q] = a[q + 1] + (b[q + 1] - a[q + 1]) * t;
    return col;
  }
  function update(){
    const u = sim.u, v = sim.v, solid = sim.solid, interior = sim.interior, lowObs = sim.lowObs;
    // 1. 段階（v1 と同じ式）と、ならす前の s
    for(let c = 0; c < N; c++){
      if(interior[c] && !solid[c] && !lowObs[c]){
        const s = Math.hypot(u[c], v[c]) / (0.7 * 0.9);
        levels[c] = s < 0.08 ? 0 : s < 0.3 ? 1 : s < 0.6 ? 2 : s < 1.0 ? 3 : 4;
        elig[c] = 1; sRaw[c] = s;
      } else { levels[c] = -1; elig[c] = 0; sRaw[c] = 0; }
    }
    // 2. 3×3 の合計（対象セルだけ。縦横に分けて足す）
    for(let j = 0; j < NY; j++) for(let i = 0; i < NX; i++){
      const c = i + j * NX; let a = 0, b = 0;
      for(let di = -1; di <= 1; di++){ const ii = i + di; if(ii < 0 || ii >= NX) continue; const q = c + di; a += elig[q]; b += sRaw[q]; }
      hC[c] = a; hS[c] = b;
    }
    for(let j = 0; j < NY; j++) for(let i = 0; i < NX; i++){
      const c = i + j * NX; let a = 0, b = 0;
      for(let dj = -1; dj <= 1; dj++){ const jj = j + dj; if(jj < 0 || jj >= NY) continue; const q = c + dj * NX; a += hC[q]; b += hS[q]; }
      cnt[c] = a; sSum[c] = b;
    }
    // 3. 時間でならし → 色。対象でないセルは不透明度0（色だけ近くの対象セルから借りて、縁の白ぶれを防ぐ）
    for(let c = 0; c < N; c++){
      const k = c * 4;
      if(cnt[c] === 0){ data[k] = 255; data[k + 1] = 255; data[k + 2] = 255; data[k + 3] = 0; continue; }
      const sm = (spatial || !elig[c]) ? sSum[c] / cnt[c] : sRaw[c];
      disp[c] = disp[c] * 0.8 + sm * 0.2;
      const cl = colorAt(disp[c]);
      let alpha = elig[c] ? cl[3] * (cnt[c] / 9) : 0;     // 縁: 3×3 に対象でないセルがある割合だけ薄く
      data[k] = Math.round(cl[0]); data[k + 1] = Math.round(cl[1]); data[k + 2] = Math.round(cl[2]); data[k + 3] = Math.round(alpha * 255);
    }
    tex.needsUpdate = true;
  }
  function reset(){ disp.fill(0); for(let c = 0; c < N; c++) disp[c] = 0; }
  function jumpToNow(){ reset(); for(let k = 0; k < 6; k++) update(); }   // 時間のならしを飛ばして今の値に揃える
  function heatAt(px, py){
    const i = Math.floor(px / sim.CELL), j = Math.floor(py / sim.CELL);
    if(i < 0 || i >= NX || j < 0 || j >= NY) return -1;
    return levels[sim.idx(i, j)];
  }
  // ?debug=1 用の真上2D図（壁＝灰、室内＝白＋色、北が上）
  function draw2D(canvas){
    canvas.width = NX * 2; canvas.height = NY * 2;
    const g = canvas.getContext('2d');
    for(let j = 0; j < NY; j++) for(let i = 0; i < NX; i++){
      const c = sim.idx(i, j), lv = levels[c];
      g.fillStyle = sim.solid[c] ? '#888' : (sim.interior[c] ? '#fff' : '#e9eef3'); g.fillRect(i * 2, j * 2, 2, 2);
      if(lv >= 0){ const col = LEVELS[lv]; g.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + col[3] + ')'; g.fillRect(i * 2, j * 2, 2, 2); }
    }
  }
  return { mesh, update, heatAt, draw2D, levels, reset, jumpToNow, setSpatial(b){ spatial = !!b; } };
};
})();
