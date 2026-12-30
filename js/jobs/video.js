/* ==========================================================================
   js/jobs/video.js — 映像制作
   DJ が両手持ちジンバルのシネマカメラで撮り、後ろの大画面に「撮れた映像」が出る。
   前半は空を昇るドローン、後半はそのドローンから真下を見た町。
   ・映像は大画面の 1 枚のシェーダーで合成する（空の絵 / 俯瞰の町 / 走る車・川の光・薄い雲 / 撮影枠 / 録画の丸）。
   ・ドローンは本物の立体を「画面の中のカメラ」で投影して画面の 1cm 手前に薄く貼る。
     画面の外にはみ出した分はシェーダーで切り捨てるので、夜空には決して出ない。
   ・カメラ脇の小モニターも同じ映像を映す。
   ========================================================================== */

const LOOP = 10;
const YAW = 0.32;                         // DJ の体の向き
const CUT = 4.3, BACK = 8.9, FADE = 0.4;  // 空→俯瞰 / 俯瞰→次の空 / つなぎの長さ
const TAU = Math.PI * 2;

/* ---- 動きの表 [秒, 値] ---- */
const K = {
  /* DJ */
  hipX:   [[0, 0.004], [4.1, 0.018], [5.2, -0.006], [6.9, -0.006], [7.5, -0.040], [8.75, 0.044], [10, 0.004]],
  hipY:   [[0, -0.030], [4.1, -0.004], [5.1, -0.034], [6.9, -0.030], [7.55, -0.066], [8.2, -0.074], [8.9, -0.036], [10, -0.030]],
  torso:  [[0, 0.02], [4.1, 0.10], [5.1, -0.06], [6.9, -0.06], [7.5, -0.24], [8.75, 0.30], [9.05, 0.30], [10, 0.02]],
  bend:   [[0, 0.00], [4.1, -0.110], [5.1, 0.085], [6.9, 0.080], [7.6, 0.060], [8.8, 0.02], [10, 0.00]],
  headY:  [[0, 0.11], [4.0, 0.14], [4.75, 0.00], [6.8, 0.00], [7.15, -0.02], [7.85, 0.10], [8.75, -0.05], [9.2, -0.02], [10, 0.11]],
  headP:  [[0, -0.10], [4.0, -0.26], [4.75, 0.36], [6.05, 0.36], [6.28, 0.20], [6.50, 0.42], [6.72, 0.22], [6.92, 0.36], [7.4, 0.02], [8.8, 0.04], [10, -0.10]],
  rigY:   [[0, 1.262], [4.1, 1.325], [5.1, 1.222], [6.9, 1.226], [7.55, 1.205], [8.8, 1.245], [10, 1.262]],
  /* カメラ（ジンバルが手より少し遅れて追う） */
  tilt:   [[0, 0.17], [4.1, 0.42], [5.1, 0.02], [6.9, 0.02], [7.6, 0.00], [8.8, 0.00], [10, 0.17]],
  /* 映像の中。s は空の場面に入ってからの秒 */
  droneY: [[0, -0.74], [1.45, -0.005], [2.1, -0.02], [6.4, 0.27]],
  droneS: [[0, 1.60], [1.6, 1.42], [6.4, 1.02]],
  skyV:   [[0, 0.000], [1.45, 0.012], [2.0, 0.020], [6.6, 0.425]],
  lean:   [[0, -0.16], [0.9, 0.10], [1.7, 0.02], [2.6, 0.30], [4.2, 0.24], [6.2, 0.10]],
  bank:   [[0, 0.02], [1.0, -0.05], [2.0, 0.03], [3.0, -0.20], [4.3, 0.10], [6.0, 0.02]],
  look:   [[0, -0.20], [2.0, 0.02], [6.2, 0.42]],
};

function random(seed) {
  let a = seed;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

/* なめらかな雑音（0..1）と、葉のかたまりの絵 */
function noise(seed) {
  const R = random(seed), n = 128, a = new Float32Array(n * n).map(R), m = n - 1;
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const p = i & m, q = (i + 1) & m, r = (j & m) * n, s = ((j + 1) & m) * n;
    return (a[r + p] * (1 - u) + a[r + q] * u) * (1 - v) + (a[s + p] * (1 - u) + a[s + q] * u) * v;
  };
}
/* 色を k 倍の明るさにする */
const tint = (hex, k) => { const n = parseInt(hex.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * k))); return '#' + (0x1000000 + (f(n >> 16) << 16 | f(n >> 8 & 255) << 8 | f(n & 255))).toString(16).slice(1); };
/* 左上から日が当たる一株の木。縮めて何度も押す */
function foliage(R, col) {
  const c = document.createElement('canvas'), n = c.width = c.height = 48, g = c.getContext('2d'), dots = [];
  for (let i = 0; i < 130; i++) { const a = R() * TAU, q = Math.sqrt(R()) * 19; dots.push([Math.cos(a) * q * (0.86 + 0.2 * Math.sin(a * 3 + n)), Math.sin(a) * q]); }
  dots.sort((a, b) => (b[0] + b[1] * 1.3) - (a[0] + a[1] * 1.3));
  dots.forEach(([x, y]) => { const l = -(x * 0.5 + y * 0.75) / 19; g.fillStyle = tint(col, 0.88 + l * 0.52 + (R() - 0.5) * 0.30); g.beginPath(); g.arc(24 + x, 24 + y, 1.5 + R() * 2.0, 0, TAU); g.fill(); });
  return c;
}

/* ==========================================================================
   映像の絵 1: 空と遠い町（1024×1024。下から上へ見上げていく）
   ========================================================================== */
/* 積雲。こぶ状の雑音で盛り上げ、左上の日で陰影を付ける。底は平らで青く陰る（512px で作って 2 倍に拡大） */
function paintClouds(g, list) {
  const w = 512, h = 440, N = noise(11), D = new Float32Array(w * h), T = new Float32Array(w * h), B = new Float32Array(w * h), A = new Float32Array(w * h);
  list.forEach(([cx, base, hw, ht, seed, far]) => {
    cx /= 2; base /= 2; hw /= 2; ht /= 2;
    const f = 1.25 / Math.pow(ht, 0.86), x0 = Math.max(0, cx - hw * 1.1 | 0), x1 = Math.min(w, cx + hw * 1.1 | 0), y0 = Math.max(0, base - ht * 1.25 | 0), y1 = Math.min(h, base + ht * 0.22 | 0);
    for (let x = x0; x < x1; x++) {
      const u = (x - cx) / hw, lump = N(u * 2.6 + seed * 3.1, seed + 0.5) * 0.7 + N(u * 6.1 + seed, seed + 9.5) * 0.3, top = Math.pow(Math.max(0, 1 - u * u), 0.70) * (0.22 + 1.10 * lump) - 0.03;
      for (let y = y0; y < y1; y++) {
        const v = (base - y) / ht; if (v - top > 0.62) continue;
        let b = 0, a = 0.5, X = x * f + seed * 7.3, Y = y * f * 1.12 + seed * 3.7;
        for (let i = 0; i < 4; i++) { b += a * Math.abs(N(X, Y) * 2 - 1); a *= 0.44; X = X * 2.07 + 5.2; Y = Y * 2.07 + 1.3; }
        const m = top - v + (b - 0.36) * 0.80, n = (v + 0.10 + (b - 0.36) * 0.26) * 1.7, k = Math.max(0, 0.5 - Math.abs(m - n)), d = Math.min(m, n) - k * k * 0.5, i = y * w + x;
        if (d > D[i]) { D[i] = d; T[i] = ht * (Math.min(d, 0.6) * 0.75 + b * 0.62); B[i] = Math.min(1, Math.max(0, v / Math.max(0.2, top))); A[i] = far; }
      }
    }
  });
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const q = c.getContext('2d'), im = q.createImageData(w, h), px = im.data, lerp = (a, b, k) => a + (b - a) * k, sat = v => Math.min(1, Math.max(0, v));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = D[i]; if (d <= 0) continue;
    const at = (dx, dy) => T[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
    const near = at(-2, -2) - at(1, 1), wide = at(-5, -6) - T[i];                       // 小さなこぶの面 / 大きな塊の陰
    const lit = sat(0.80 - near * 0.046 - wide * 0.022) * lerp(0.46, 1, sat(B[i] * 1.5)), o = i * 4, k = sat(lit * 1.10);
    px[o] = lerp(146, 241, k); px[o + 1] = lerp(170, 240, k); px[o + 2] = lerp(197, 237, k);
    const s = sat(d / 0.20); px[o + 3] = 255 * A[i] * s * s * (3 - 2 * s);
  }
  q.putImageData(im, 0, 0); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w * 2, h * 2);
}
function paintSky(g, W, H) {
  const R = random(7), r = (a, b) => a + (b - a) * R();
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#1f63b4'); sky.addColorStop(0.38, '#3f8bd0'); sky.addColorStop(0.68, '#7db9e2'); sky.addColorStop(0.88, '#c2deed'); sky.addColorStop(1, '#dbe9ee');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);

  const puff = (c, x, y, rad, rgb, a) => {
    const p = c.createRadialGradient(x, y, 0, x, y, rad);
    p.addColorStop(0, `rgba(${rgb},${a})`); p.addColorStop(0.62, `rgba(${rgb},${a * 0.86})`); p.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = p; c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  /* 高い所のすじ雲 */
  for (let i = 0; i < 46; i++) { const x = r(-60, W), y = r(20, 330), l = r(90, 260); g.save(); g.translate(x, y); g.rotate(-0.16); g.scale(1, 0.075); puff(g, 0, 0, l, '255,255,255', r(0.05, 0.16)); g.restore(); }
  /* 積雲 [中心x, 底y, 半幅, 高さ, 種, 濃さ]。下ほど遠く、小さく、薄い */
  paintClouds(g, [
    [800, 262, 235, 150, 64, 0.96], [150, 402, 215, 132, 8, 0.98], [600, 545, 300, 205, 9, 1], [1000, 655, 190, 120, 46, 0.97],
    [175, 706, 255, 138, 74, 0.98], [560, 752, 150, 62, 17, 0.86], [850, 806, 205, 58, 29, 0.78], [70, 826, 170, 46, 34, 0.72], [400, 846, 120, 26, 40, 0.6],
  ]);

  /* 遠い山なみ → 町 → 木立。手前ほど濃い */
  const ridge = (y, amp, col, k) => {
    g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) g.lineTo(x, y - amp * (0.5 + 0.30 * Math.sin(x * 0.0062 * k + k) + 0.20 * Math.sin(x * 0.017 * k + 2.1 * k)));
    g.lineTo(W, H); g.fill();
  };
  ridge(905, 62, '#a3c2d6', 1.0);
  ridge(915, 40, '#8bafc3', 1.7);
  const haze = g.createLinearGradient(0, 850, 0, 925);
  haze.addColorStop(0, 'rgba(214,230,236,0)'); haze.addColorStop(1, 'rgba(214,230,236,.75)');
  g.fillStyle = haze; g.fillRect(0, 850, W, 75);
  g.fillStyle = '#9db6a6'; g.fillRect(0, 918, W, H);
  /* ビルと家 */
  for (let i = 0; i < 40; i++) {
    const x = 60 + i * 24 + r(-8, 8), h = r(14, 34) + 38 * Math.exp(-Math.pow((x - 690) / 150, 2)), w = r(13, 24), y = 926;
    const tone = [['#c9d2d6', '#aab8c1'], ['#d9d6cc', '#bcbab2'], ['#b8c6cf', '#98abb8'], ['#cfc3b6', '#b0a598']][(R() * 4) | 0];
    g.fillStyle = tone[0]; g.fillRect(x, y - h, w, h); g.fillStyle = tone[1]; g.fillRect(x + w * 0.62, y - h, w * 0.38, h);
    g.fillStyle = 'rgba(84,112,134,.55)';
    for (let yy = y - h + 4; yy < y - 4; yy += 6) for (let xx = x + 2; xx < x + w * 0.55; xx += 4) g.fillRect(xx, yy, 2.2, 3);
  }
  const roofs = ['#5f6f80', '#7f5a4b', '#6d747a', '#8a6a55', '#4d6074', '#96755e'];
  for (let row = 0; row < 3; row++) for (let x = -20 + row * 11; x < W + 20; x += r(27, 44)) {
    const y = 940 + row * 15, w = r(20, 32) + row * 3, h = r(8, 12) + row, k = roofs[(R() * roofs.length) | 0];
    g.fillStyle = R() < 0.6 ? '#e4e1d6' : '#cfd6d8'; g.fillRect(x, y - h, w, h);
    g.fillStyle = '#7e909c'; g.fillRect(x + w * 0.2, y - h * 0.62, w * 0.16, h * 0.34); g.fillRect(x + w * 0.62, y - h * 0.62, w * 0.16, h * 0.34);
    g.fillStyle = k; g.beginPath(); g.moveTo(x - 3, y - h); g.lineTo(x + w * 0.24, y - h - 8 - row); g.lineTo(x + w * 0.76, y - h - 8 - row); g.lineTo(x + w + 3, y - h); g.fill();
    g.fillStyle = 'rgba(255,255,255,.16)'; g.beginPath(); g.moveTo(x - 3, y - h); g.lineTo(x + w * 0.24, y - h - 8 - row); g.lineTo(x + w * 0.42, y - h - 8 - row); g.lineTo(x + w * 0.3, y - h); g.fill();
    if (R() < 0.5) for (let j = 0; j < 4; j++) { g.fillStyle = j & 1 ? '#6f9468' : '#557d58'; g.beginPath(); g.arc(x + w + r(0, 9), y - r(2, 9), r(4, 7), 0, TAU); g.fill(); }
  }
  /* 手前の木立 */
  [['#5c7050', 976, 11], ['#48604a', 992, 15], ['#354c3c', 1012, 19]].forEach(([col, y, s], n) => {
    const kinds = [foliage(R, col), foliage(R, tint(col, 1.14)), foliage(R, tint(col, 0.86))];
    g.fillStyle = tint(col, 0.55); g.fillRect(0, y - 4, W, H);
    for (let x = -12; x < W + 20; x += s * 0.62) {
      const big = 1 + 0.8 * Math.max(0, Math.sin(x * 0.012 + n * 2.0)), q = s * r(0.7, 1.15) * big;
      g.drawImage(kinds[(R() * 3) | 0], x - q * 1.05, y - q * 1.7 + r(-2, 2), q * 2.1, q * 2.7);
    }
  });
}

/* ==========================================================================
   映像の絵 2: 真上から見た町（1024×1024）。道は ROAD 度だけ傾けた格子に置く。
   車はシェーダーが同じ格子の上を走らせる
   ========================================================================== */
const ROAD = -0.20, CROSS = 168;     // 幹線の傾き / 交差する道の位置(px)
function paintTown(g, W) {
  const R = random(23), r = (a, b) => a + (b - a) * R(), pick = a => a[(R() * a.length) | 0];
  const E = 780, SH = [7, 8];
  g.fillStyle = '#6f8a55'; g.fillRect(0, 0, W, W);
  g.save(); g.translate(W / 2, W / 2); g.rotate(ROAD);
  const rect = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const river = d => -262 + 46 * Math.sin(d / 210 + 0.5) + 22 * Math.sin(d / 97);
  const band = (w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineJoin = 'round'; g.beginPath(); for (let d = -E; d <= E; d += 12) { const s = river(d); if (d === -E) g.moveTo(s, d); else g.lineTo(s, d); } g.stroke(); };
  const crowns = {};
  const tree = (x, y, q, c = '#4d6d42') => {
    g.fillStyle = 'rgba(18,34,26,.42)'; g.beginPath(); g.arc(x + q * 0.55, y + q * 0.62, q, 0, TAU); g.fill();
    const k = crowns[c] || (crowns[c] = [foliage(R, c), foliage(R, c)]); q *= 1.22;
    g.drawImage(k[(x + y) & 1], x - q, y - q, q * 2, q * 2);
  };
  const greens = ['#4a6b40', '#587548', '#41613f', '#667f4c', '#4f6c4a'];

  /* 田畑（川の左） */
  for (let x = -E; x < -300; x += 104) for (let y = -E; y < E; y += 74) {
    const c = pick(['#8aa556', '#9db35f', '#7c9a50', '#b3b06a', '#a08a5e', '#6f9450', '#93ad5a']);
    rect(x + 3, y + 3, 98, 68, c);
    const v = R() < 0.5; g.strokeStyle = R() < 0.5 ? 'rgba(52,76,34,.28)' : 'rgba(226,226,150,.26)'; g.lineWidth = 1.6; g.beginPath();
    if (v) for (let i = 7; i < 98; i += 6) { g.moveTo(x + i, y + 4); g.lineTo(x + i, y + 70); } else for (let i = 7; i < 68; i += 6) { g.moveTo(x + 4, y + i); g.lineTo(x + 100, y + i); }
    g.stroke();
    if (R() < 0.13) for (let i = 0; i < 4; i++) { rect(x + 14 + i * 21 + 4, y + 15, 15, 46, 'rgba(20,36,24,.35)'); rect(x + 12 + i * 21, y + 12, 15, 46, '#e3ebea'); rect(x + 12 + i * 21, y + 12, 5, 46, '#f6faf8'); }
  }
  g.strokeStyle = '#c4bda0'; g.lineWidth = 4; g.beginPath(); [-508, -404].forEach(x => { g.moveTo(x, -E); g.lineTo(x, E); }); [-218, 226, -440, 448].forEach(y => { g.moveTo(-E, y); g.lineTo(-330, y); }); g.stroke();

  /* 町の地面 */
  rect(-120, -E, E + 120, E * 2, '#9aa08d');
  /* 川と土手 */
  band(196, '#7d9a55'); band(182, '#c9c09f'); band(174, '#6f9150'); band(142, '#88a45e'); band(124, '#b7ad8c'); band(112, '#5f8b8c'); band(105, '#447a88'); band(96, '#376c80'); band(74, '#2f6178'); band(44, '#2b5a73');
  g.globalAlpha = 0.9; [[-262, -300, 26, 90], [-205, 250, 20, 74], [-300, 520, 24, 80]].forEach(([, d, w, h]) => { g.fillStyle = '#c3b792'; g.beginPath(); g.ellipse(river(d) + 38, d, w, h, 0.12, 0, TAU); g.fill(); g.fillStyle = '#8fa863'; g.beginPath(); g.ellipse(river(d) + 44, d, w * 0.5, h * 0.62, 0.12, 0, TAU); g.fill(); }); g.globalAlpha = 1;

  /* 細い道 → 広い道 */
  const lane = [-318, -196, -100, 100, 200, 322, 440], side = [-62, 60, 292, 404, 520];
  lane.forEach(y => rect(-118, y - 7, E, 14, '#83878a'));
  side.forEach(x => rect(x - 7, -E, 14, E * 2, '#83878a'));
  rect(CROSS - 17, -E, 34, E * 2, '#b9bbb5'); rect(CROSS - 12, -E, 24, E * 2, '#6d7277');
  /* 橋の影 → 幹線（橋も続き） */
  rect(-346, 24, 190, 13, 'rgba(8,24,34,.45)');
  rect(-E, -24, E * 2, 48, '#c2c3bc'); rect(-E, -17, E * 2, 34, '#666b71');
  rect(-352, -28, 186, 56, '#d3d3cb'); rect(-352, -20, 186, 40, '#71767b'); rect(-352, -28, 186, 3, '#f1f0ea'); rect(-352, 25, 186, 3, '#f1f0ea');
  for (let i = 0; i < 5; i++) { rect(-345 + i * 42, -31, 5, 5, '#8c9094'); rect(-345 + i * 42, 26, 5, 5, '#8c9094'); }
  for (let x = -E; x < E; x += 26) rect(x, -0.9, 14, 1.8, '#e9e4d0');
  for (let y = -E; y < E; y += 24) if (Math.abs(y) > 34) rect(CROSS - 0.8, y, 12, 0, '#fff'), rect(CROSS - 0.8, y, 1.6, 12, '#e2dfd0');
  rect(CROSS - 12, -17, 24, 34, '#666b71');
  for (let i = -2; i <= 2; i++) { rect(CROSS - 1.6 + i * 5, -27, 3, 8, '#eceae0'); rect(CROSS - 1.6 + i * 5, 19, 3, 8, '#eceae0'); rect(CROSS - 27, -1.6 + i * 6.4, 8, 3.2, '#eceae0'); rect(CROSS + 19, -1.6 + i * 6.4, 8, 3.2, '#eceae0'); }

  /* 屋根。日の当たる面と影の面で棟を出す */
  const roofC = ['#56697e', '#4a5866', '#8a5f4c', '#6b6f73', '#7b8791', '#a0765a', '#3f5168', '#9a9a94', '#b06a50', '#5e6d5f'];
  function house(x, y, w, h) {
    const c = pick(roofC), l = tint(c, 1.26), d = tint(c, 0.72), m = tint(c, 1.04), n = tint(c, 0.86);
    g.fillStyle = 'rgba(20,28,38,.46)'; g.beginPath(); g.moveTo(x + w, y); g.lineTo(x + w + SH[0], y + SH[1]); g.lineTo(x + w + SH[0], y + h + SH[1]); g.lineTo(x + SH[0], y + h + SH[1]); g.lineTo(x, y + h); g.lineTo(x + w, y + h); g.fill();
    const wide = w >= h, k = R();
    if (k < 0.45) {                            // 寄棟
      const q = Math.min(w, h) / 2, A = [x + q, wide ? y + h / 2 : y + q], B = [wide ? x + w - q : x + w / 2, wide ? y + h / 2 : y + h - q]; if (!wide) A[0] = x + w / 2;
      const tri = (col, ...p) => { g.fillStyle = col; g.beginPath(); p.forEach((v, i) => i ? g.lineTo(v[0], v[1]) : g.moveTo(v[0], v[1])); g.fill(); };
      const a = [x, y], b = [x + w, y], e = [x + w, y + h], f = [x, y + h];
      if (wide) { tri(l, a, b, B, A); tri(d, f, e, B, A); tri(m, a, A, f); tri(n, b, B, e); } else { tri(m, a, A, B, f); tri(n, b, A, B, e); tri(l, a, b, A); tri(d, f, e, B); }
    } else if (wide) { rect(x, y, w, h / 2, l); rect(x, y + h / 2, w, h / 2, d); rect(x, y + h / 2 - 0.6, w, 1.2, 'rgba(255,255,255,.35)'); }
    else { rect(x, y, w / 2, h, l); rect(x + w / 2, y, w / 2, h, d); rect(x + w / 2 - 0.6, y, 1.2, h, 'rgba(255,255,255,.35)'); }
    g.fillStyle = 'rgba(12,16,22,.13)';               // 瓦・波板の筋
    if (wide) for (let i = 2.5; i < h; i += 2.6) g.fillRect(x, y + i, w, 0.8); else for (let i = 2.5; i < w; i += 2.6) g.fillRect(x + i, y, 0.8, h);
    if (R() < 0.22) { rect(x + 4, y + 3, w * 0.42, h * 0.32, '#1f3350'); rect(x + 4, y + 3 + h * 0.15, w * 0.42, 0.8, '#7c93ae'); }   // 太陽光パネル
  }
  const parked = (x, y, v) => { const c = pick(['#eef0f0', '#c9ced2', '#3a4048', '#a8402f', '#2f4d78', '#f3f3ef']); rect(x + 1.5, y + 1.8, v ? 7 : 14, v ? 14 : 7, 'rgba(14,20,28,.4)'); rect(x, y, v ? 7 : 14, v ? 14 : 7, c); rect(x + (v ? 1 : 4), y + (v ? 4 : 1), v ? 5 : 5, v ? 5 : 5, 'rgba(24,34,46,.75)'); };

  /* 街区を家で埋める */
  const xs = [-118, -62, 60, CROSS, 292, 404, 520, 700], ys = [-440, -318, -196, -100, 0, 100, 200, 322, 440, 560];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
    const pad = v => (v === 0 ? 27 : v === CROSS ? 20 : 9);
    const x0 = xs[i] + pad(xs[i]), x1 = xs[i + 1] - pad(xs[i + 1]), y0 = ys[j] + pad(ys[j]), y1 = ys[j + 1] - pad(ys[j + 1]);
    if (xs[i] < -100 && (j % 3 === 1 || j === 5)) { rect(x0, y0, x1 - x0, y1 - y0, '#7f9a5e'); for (let k = 0; k < 9; k++) tree(r(x0 + 6, x1 - 6), r(y0 + 6, y1 - 6), r(5, 9), pick(greens)); continue; }
    if (i === 3 && j === 4) {                  // 公園
      rect(x0, y0, x1 - x0, y1 - y0, '#84a55c'); g.fillStyle = '#cbb98e'; g.beginPath(); g.ellipse((x0 + x1) / 2 + 6, (y0 + y1) / 2 + 4, 32, 20, 0, 0, TAU); g.fill();
      g.strokeStyle = '#ddd3b4'; g.lineWidth = 3; g.beginPath(); g.moveTo(x0, y0 + 8); g.quadraticCurveTo(x0 + 26, y1 - 6, x1, y1 - 12); g.stroke();
      for (let k = 0; k < 26; k++) { const e = R() < 0.5; tree(e ? r(x0 + 4, x1 - 4) : pick([x0 + 6, x1 - 6]), e ? pick([y0 + 6, y1 - 6]) : r(y0 + 4, y1 - 4), r(5.5, 9), pick(greens)); }
      continue;
    }
    if (i === 1 && j === 3) {                  // 大きな建物と駐車場
      rect(x0, y0, x1 - x0, y1 - y0, '#a9aca8'); rect(x0 + 6 + SH[0], y0 + 5 + SH[1], 52, 54, 'rgba(20,28,38,.46)'); rect(x0 + 6, y0 + 5, 52, 54, '#d8dcda'); rect(x0 + 9, y0 + 8, 46, 48, '#c3c9c8');
      [[14, 14], [28, 14], [14, 32]].forEach(([a, b]) => { rect(x0 + a + 2, y0 + b + 2, 10, 9, 'rgba(20,28,38,.35)'); rect(x0 + a, y0 + b, 10, 9, '#eef0ee'); });
      for (let k = 0; k < 4; k++) { parked(x0 + 74, y0 + 6 + k * 13, false); if (k !== 1) parked(x0 + 91, y0 + 6 + k * 13, false); }
      continue;
    }
    if (i === 4 && j === 2) {                  // 工場の屋根
      rect(x0, y0, x1 - x0, y1 - y0, '#b0b1aa'); rect(x0 + 8 + SH[0], y0 + 8 + SH[1], x1 - x0 - 22, y1 - y0 - 24, 'rgba(20,28,38,.46)');
      const n = 5, w = (x1 - x0 - 22) / n; for (let k = 0; k < n; k++) { rect(x0 + 8 + k * w, y0 + 8, w / 2, y1 - y0 - 24, '#8fb0c4'); rect(x0 + 8 + (k + 0.5) * w, y0 + 8, w / 2, y1 - y0 - 24, '#5f86a0'); }
      continue;
    }
    const nx = Math.max(1, Math.round((x1 - x0) / 40)), ny = Math.max(1, Math.round((y1 - y0) / 38)), w = (x1 - x0) / nx, h = (y1 - y0) / ny;
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) {
      const lx = x0 + a * w, ly = y0 + b * h; rect(lx + 0.8, ly + 0.8, w - 1.6, h - 1.6, pick(['#a7a796', '#93a07a', '#b3ae9c', '#8b9a72', '#a9a59a']));
      if (R() < 0.07) { rect(lx + 1, ly + 1, w - 2, h - 2, '#8f9294'); parked(lx + 6, ly + 6, true); parked(lx + 18, ly + 6, true); continue; }
      const hw = w * r(0.56, 0.72), hh = h * r(0.52, 0.70), hx = lx + r(2, w - hw - 5), hy = ly + r(2, h - hh - 5);
      if (R() < 0.6) tree(lx + w - 6, ly + h - 6, r(3.2, 5.2), pick(greens));
      if (R() < 0.35) parked(lx + 3, ly + h - 9, false);
      house(hx, hy, hw, hh);
    }
  }
  /* 木: 土手の並木、田んぼの屋敷林、街路樹 */
  for (let d = -E; d < E; d += 15) { if (Math.abs(d) < 40) continue; tree(river(d) + 104 + r(-5, 5), d, r(5, 9), pick(greens)); if (Math.sin(d / 90) > -0.2) tree(river(d) - 102 + r(-5, 5), d + 6, r(5, 9), pick(greens)); }
  [[-600, -150, 34], [-440, 330, 26], [-560, 520, 30], [-420, -520, 34], [-690, 160, 26]].forEach(([x, y, n]) => { for (let i = 0; i < n; i++) { const a = r(0, TAU), q = Math.sqrt(R()) * 56; tree(x + Math.cos(a) * q * 1.2, y + Math.sin(a) * q, r(6, 12), pick(greens)); } });
  for (let x = -110; x < E; x += 33) { if (Math.abs(x - CROSS) < 34) continue; tree(x, -28, 5.2, '#557447'); tree(x + 14, 29, 5.2, '#557447'); }
  house(-460, -60, 34, 26); house(-420, -66, 24, 22); house(-470, 58, 32, 24); house(-600, -88, 36, 26);
  g.restore();
  /* 細かいざらつきと色むら */
  const n = document.createElement('canvas'); n.width = n.height = 128;
  const ng = n.getContext('2d'), im = ng.createImageData(128, 128);
  for (let i = 0; i < 16384; i++) { const v = R() - 0.5; im.data[i * 4] = v > 0 ? 255 : 8; im.data[i * 4 + 1] = v > 0 ? 248 : 20; im.data[i * 4 + 2] = v > 0 ? 224 : 24; im.data[i * 4 + 3] = Math.abs(v) * 48; }
  ng.putImageData(im, 0, 0);
  g.imageSmoothingEnabled = true; g.fillStyle = g.createPattern(n, 'repeat');
  [[1, 1], [3.1, 0.8], [9.7, 0.7]].forEach(([k, a]) => { g.save(); g.globalAlpha = a; g.rotate(0.3); g.scale(k, k); g.fillRect(-10, -W * 0.32 / k, W * 1.27 / k + 10, W * 1.30 / k); g.restore(); });
  for (let i = 0; i < 90; i++) { const x = r(0, W), y = r(0, W), q = r(40, 170), p = g.createRadialGradient(x, y, 0, x, y, q), k = R() < 0.5; p.addColorStop(0, k ? 'rgba(255,248,214,.07)' : 'rgba(14,34,40,.08)'); p.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = p; g.fillRect(x - q, y - q, q * 2, q * 2); }
}

/* ==========================================================================
   スタジオの床（1024×1024 / 円板の UV）
   ========================================================================== */
const STAGE = { x: 0.36, z: -0.30, r: 1.33 };
function paintFloor(g, W, H, marks) {
  const R = random(5), r = (a, b) => a + (b - a) * R();
  const X = x => (0.5 + (x - STAGE.x) / (STAGE.r * 2)) * W, Y = z => (0.5 + (z - STAGE.z) / (STAGE.r * 2)) * H, S = v => v / (STAGE.r * 2) * W;
  g.fillStyle = '#2c323c'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) { const x = r(0, W), y = r(0, H), q = r(20, 130), p = g.createRadialGradient(x, y, 0, x, y, q); p.addColorStop(0, R() < 0.5 ? 'rgba(120,132,150,.07)' : 'rgba(8,11,17,.10)'); p.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = p; g.fillRect(x - q, y - q, q * 2, q * 2); }
  /* 画面の明かりが床に落ちる */
  g.save(); g.translate(X(0.52), Y(-0.72)); g.rotate(0.16); g.scale(1, 0.55);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, S(1.15)); glow.addColorStop(0, 'rgba(120,178,220,.55)'); glow.addColorStop(0.45, 'rgba(110,166,210,.22)'); glow.addColorStop(1, 'rgba(110,166,210,0)');
  g.fillStyle = glow; g.fillRect(-S(1.2), -S(1.2), S(2.4), S(2.4)); g.restore();
  /* 靴あとと擦り傷 */
  g.lineCap = 'round';
  for (let i = 0; i < 70; i++) { const x = r(0, W), y = r(0, H), a = r(0, TAU), l = r(8, 60); g.strokeStyle = `rgba(${R() < 0.5 ? '170,182,200' : '10,13,19'},${r(0.05, 0.14)})`; g.lineWidth = r(0.8, 2.2); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + r(-6, 6), y + Math.sin(a) * l * 0.5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  /* 床の接地影 */
  marks.forEach(([x, z, w, d, a, yaw]) => {
    g.save(); g.translate(X(x), Y(z)); g.rotate(-(yaw || 0)); g.scale(S(w), S(d)); const p = g.createRadialGradient(0, 0, 0, 0, 0, 0.5);
    p.addColorStop(0, `rgba(0,0,0,${a})`); p.addColorStop(0.6, `rgba(0,0,0,${a * 0.62})`); p.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = p; g.fillRect(-0.5, -0.5, 1, 1); g.restore();
  });
  /* 立ち位置テープ */
  const tape = (x, z, w, d, yaw, c) => { g.save(); g.translate(X(x), Y(z)); g.rotate(-yaw); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(-S(w) / 2 + 2, -S(d) / 2 + 3, S(w), S(d)); g.fillStyle = c; g.fillRect(-S(w) / 2, -S(d) / 2, S(w), S(d)); g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(-S(w) / 2, -S(d) / 2, S(w), S(d) * 0.3); g.restore(); };
  tape(0.42, 0.44, 0.26, 0.040, 0.32, '#e8b52a'); tape(0.38, 0.32, 0.040, 0.22, 0.32, '#e8b52a');
  tape(-0.36, 0.42, 0.20, 0.036, 0.10, '#d9553c'); tape(-0.36, 0.42, 0.036, 0.20, 0.10, '#d9553c');
}

/* ==========================================================================
   シェーダー
   ========================================================================== */
const FILM_VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const FILM_FRAG = `
  uniform sampler2D tSky, tTown;
  uniform float uMix, uOpen, uV, uU, uZoom, uRot, uTime, uClimb;
  uniform vec2 uC;
  varying vec2 vUv;
  float hash(float n){ return fract(sin(n * 91.345) * 47453.5453); }
  float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
  float fbm(vec2 p){ return vn(p) * 0.50 + vn(p * 2.03 + 7.1) * 0.27 + vn(p * 4.11 + 3.7) * 0.15 + vn(p * 8.3 + 1.9) * 0.08; }
  /* s = 道に沿った距離, d = 道の中心からの距離(px)。同じ間隔のますに車を置いて流す */
  void lane(inout vec3 col, float s, float d, float at, float speed, float gap, float seed){
    float u = s - speed * uTime, id = floor(u / gap), h = hash(id + seed);
    if (h < 0.30) return;
    float x = u - (id + 0.5) * gap + (h - 0.65) * gap * 0.5, y = d - at;
    float len = h > 0.90 ? 13.0 : 8.2, wid = h > 0.90 ? 4.6 : 3.9, a = 0.9;
    float sh = smoothstep(a, -a, max(abs(x - 2.0) - len, abs(y - 2.4) - wid));
    col = mix(col, vec3(0.012, 0.018, 0.026), sh * 0.55);
    float m = smoothstep(a, -a, max(abs(x) - len, abs(y) - wid));
    vec3 c = h > 0.90 ? vec3(0.62, 0.68, 0.70) : h > 0.76 ? vec3(0.62, 0.07, 0.035) : h > 0.62 ? vec3(0.82) : h > 0.50 ? vec3(0.03, 0.10, 0.28) : h > 0.40 ? vec3(0.70, 0.42, 0.04) : vec3(0.42, 0.45, 0.48);
    float f = x * sign(speed);
    float glass = smoothstep(a, -a, max(abs(abs(f + 0.6) - 3.4) - 1.0, abs(y) - 2.9)) * step(h, 0.90);
    col = mix(col, mix(c, vec3(0.02, 0.035, 0.05), glass), m);
  }
  void main(){
    vec2 q = vUv - 0.5;
    vec3 col = vec3(0.0);
    if (uMix < 0.999) col = texture2D(tSky, vec2(0.03 + uU + vUv.x * 0.92, uV + vUv.y * 0.5175)).rgb;
    if (uMix > 0.001) {
      float c = cos(uRot), s = sin(uRot);
      vec2 p = vec2(q.x, q.y * 0.5618) * uZoom;
      p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + uC;
      p.x = 1.0 - p.x;                       /* DJ に隠れない右側へ川と橋を出す */
      vec3 t = texture2D(tTown, p).rgb;
      vec2 w = vec2(p.x - 0.5, 0.5 - p.y) * 1024.0;
      float ca = ${Math.cos(ROAD).toFixed(6)}, sa = ${Math.sin(ROAD).toFixed(6)};
      vec2 r = vec2(w.x * ca + w.y * sa, -w.x * sa + w.y * ca);
      /* 川の光: 川筋の中だけ。流れに沿ったさざ波と、ゆるい照り返し */
      float mid = -262.0 + 46.0 * sin(r.y / 210.0 + 0.5) + 22.0 * sin(r.y / 97.0);
      float water = smoothstep(52.0, 44.0, abs(r.x - mid)) * smoothstep(0.03, 0.10, t.b - t.r);
      if (water > 0.0) {
        vec2 f = vec2(r.x - mid, r.y);
        float a1 = vn(vec2(f.x * 0.15, f.y * 0.060 - uTime * 0.55)), a2 = vn(vec2(f.x * 0.36 + a1 * 2.0, f.y * 0.17 - uTime * 0.95));
        t += water * (vec3(0.055, 0.080, 0.085) * smoothstep(0.52, 0.92, a1 * 0.45 + a2 * 0.55) * (1.0 - uClimb * 0.45) + vec3(0.030, 0.042, 0.046) * (vn(f * 0.016 + uTime * 0.05) - 0.35));
      }
      lane(t, r.x, r.y, -8.6, -34.0, 74.0, 3.0);
      lane(t, r.x, r.y, 8.6, 40.0, 88.0, 17.0);
      if (abs(r.y) > 24.0) {
        lane(t, r.y, r.x - ${CROSS.toFixed(1)}, 6.0, -26.0, 96.0, 31.0);
        lane(t, r.y, r.x - ${CROSS.toFixed(1)}, -6.0, 30.0, 110.0, 47.0);
      }
      /* 高く昇るほど空気がかすむ */
      t = mix(t, vec3(0.36, 0.50, 0.62), uClimb * (0.05 + 0.30 * dot(q, q)));
      /* 終わりに薄い雲へ入り、そのまま次の空へつなぐ。雲は地面より近いので速く流れる */
      float high = smoothstep(0.70, 0.985, uClimb);
      if (high > 0.0) {
        vec2 f = q * vec2(1.78, 1.0) * (1.5 + uClimb * 1.7) + vec2(uTime * 0.13, uTime * 0.05);
        float n = fbm(f), th = mix(0.84, 0.36, high);
        float cl = smoothstep(th, th + 0.26, n), body = smoothstep(-0.10, 0.12, n - fbm(f + vec2(0.10, -0.14)));
        t *= 1.0 - 0.22 * smoothstep(th - 0.05, th + 0.25, vn(f * 0.9 + vec2(0.30, 0.22)) * 0.62 + vn(f * 1.9 + 7.4) * 0.38);      /* 地面に落ちる雲の影 */
        t = mix(t, mix(vec3(0.38, 0.49, 0.60), vec3(0.62, 0.69, 0.74), body), cl * 0.86);
      }
      /* 撮影枠・中央の印・高さの目盛り・録画の丸 */
      vec2 m = q * vec2(1.78, 1.0), a = abs(m);
      float e = fwidth(m.y), lw = max(0.0036, e * 0.62);
      float box = abs(max(a.x - 0.795, a.y - 0.415));
      float k = smoothstep(lw + e, lw, box) * step(0.685, a.x) * step(0.325, a.y);
      k = max(k, smoothstep(lw + e, lw, min(a.x, a.y)) * step(max(a.x, a.y), 0.036) * step(0.010, max(a.x, a.y)));
      float tick = abs(fract((m.y + uClimb * 0.9) / 0.055) - 0.5) * 0.055;
      float big = step(mod(floor((m.y + uClimb * 0.9) / 0.055), 4.0), 0.5);
      k = max(k, 0.75 * smoothstep(lw * 0.8 + e, lw * 0.8, tick) * step(abs(m.x - 0.735 + big * 0.012), 0.014 + big * 0.012) * step(a.y, 0.235));
      t = mix(t, vec3(0.86, 0.90, 0.92), k * 0.88);
      float dotR = length(m - vec2(0.700, 0.325));
      t = mix(t, vec3(0.05, 0.01, 0.01), smoothstep(0.023 + e, 0.023, dotR) * 0.45);
      t = mix(t, vec3(0.90, 0.035, 0.025), smoothstep(0.016 + e, 0.016, dotR));
      col = mix(col, t, uMix);
    }
    col = min(col * (0.80 - 0.26 * dot(q, q)), vec3(0.70));    /* PC でにじまない明るさに抑える */
    /* 電源が入る: 中央の線から上下へ開く */
    float o = uOpen * 0.5, y = abs(q.y);
    float lit = smoothstep(o + 0.002, o - 0.006, y);
    float line = exp(-abs(y - o) * 60.0) * step(0.001, uOpen) * (1.0 - smoothstep(0.72, 1.0, uOpen));
    col = mix(vec3(0.006, 0.010, 0.018), col, lit) + vec3(0.05, 0.26, 0.34) * line;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/* 画面の中のドローン。uPose で 3D に回し、画面内カメラの遠近を付けてから画面へ薄く貼る */
const DRONE_VERT = `
  uniform mat4 uPose; uniform vec2 uPos; uniform float uSize;
  varying vec3 vC, vN; varying vec2 vP;
  void main(){
    vec4 p = uPose * vec4(position, 1.0);
    vec2 xy = uPos + p.xy * uSize * (1.5 / (1.5 - p.z));
    vP = xy; vC = color; vN = mat3(uPose) * normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(xy, 0.013 + p.z * 0.03, 1.0);
  }`;
const DRONE_FRAG = `
  uniform float uSpin, uShow, uOpen;
  varying vec3 vC, vN; varying vec2 vP;
  void main(){
    if (abs(vP.x) > 0.886 || abs(vP.y) > 0.497 * uOpen) discard;
    vec3 col; float a = uShow;
    if (vC.r > 1.5) {                        /* プロペラ: 流れて見える円盤 */
      vec2 q = vC.gb * 2.0 - 1.0; float r = length(q), dir = vC.r > 2.5 ? 1.0 : -1.0;
      float b = pow(abs(cos(atan(q.y, q.x) - dir * uSpin)), 9.0);
      a *= smoothstep(1.0, 0.94, r) * (0.13 + 0.42 * b + 0.16 * smoothstep(0.80, 0.93, r));
      col = vec3(0.085, 0.11, 0.15);
    } else {
      vec3 n = normalize(vN);
      float sun = max(dot(n, normalize(vec3(-0.50, 0.72, 0.48))), 0.0);
      float hs = pow(max(dot(n, normalize(vec3(-0.26, 0.40, 0.88))), 0.0), 40.0);
      vec3 sky = mix(vec3(0.20, 0.25, 0.26), vec3(0.42, 0.56, 0.74), n.y * 0.5 + 0.5);
      col = vC * (sky * 0.78 + vec3(1.05, 0.98, 0.86) * sun) + vec3(0.9, 0.95, 1.0) * hs * 0.16;
    }
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export default function make(kit) {
  const { THREE, V, SCREEN } = kit;
  const group = kit.group();
  const stage = kit.group();                 // 体の向きに付いて回らない物（大画面は Web・AI の場面と同じ場所）
  stage.rotation.y = -YAW;
  group.add(stage);

  /* ---- 映像 ---- */
  const sky = kit.canvas(1024, 1024, paintSky).tex, town = kit.canvas(1024, 1024, paintTown).tex;
  const film = new THREE.ShaderMaterial({
    uniforms: { tSky: { value: sky }, tTown: { value: town }, uMix: { value: 0 }, uOpen: { value: 1 }, uV: { value: 0 }, uU: { value: 0 },
      uZoom: { value: 0.4 }, uRot: { value: 0 }, uTime: { value: 0 }, uClimb: { value: 0 }, uC: { value: new THREE.Vector2(0.5, 0.5) } },
    vertexShader: FILM_VERT, fragmentShader: FILM_FRAG,
  });

  /* ---- 動かない物を 1 つにまとめる ---- */
  const S = kit.build();
  const screen = kit.bigScreen(sky), face = screen.userData.face;
  face.material.dispose();
  face.material = film;
  screen.children.filter(m => m !== face).forEach(m => {      // 枠と脚は形も場所もそのまま、描画だけまとめる
    S.geo(m.geometry, null, { at: SCREEN.at, rot: [0, SCREEN.yaw, 0], m: m.name === 'part.lit' ? 'lit' : m.name === 'part.metal' ? 'metal' : 'matte' });
    screen.remove(m); m.geometry.dispose();
  });
  stage.add(screen);
  buildSet(S);
  stage.add(S.done());

  const floorMap = kit.canvas(1024, 1024, (g, w, h) => paintFloor(g, w, h, [
    [0.98, 0.28, 0.86, 0.66, 0.85, -0.42], [-0.49, -0.60, 0.62, 0.62, 0.40, 0],
    [1.12, -0.94, 0.26, 0.62, 0.7, SCREEN.yaw], [-0.10, -1.14, 0.26, 0.62, 0.7, SCREEN.yaw],
  ])).tex;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(STAGE.r, 72), new THREE.MeshStandardMaterial({ map: floorMap, roughness: 0.62, metalness: 0 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(STAGE.x, -0.003, STAGE.z);
  stage.add(floor);

  /* ---- ドローン（画面の中） ---- */
  const drone = buildDrone();
  screen.add(drone);

  /* ---- 手に持つ物: 横バー(手) → 吊り腕(横回転) → カメラ(縦回転) ---- */
  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.42 });
  const solid = b => { const g = b.done(); g.children.forEach(m => { m.material = paint; }); return g; };
  const MON = { at: [-0.098, 0.082, -0.012], n: V(-0.80, 0.52, -0.22).normalize() };
  const bar = solid(buildBar(kit.build())), yoke = solid(buildYoke(kit.build())), cam = solid(buildCamera(kit.build()));
  const monitor = new THREE.Mesh(new THREE.PlaneGeometry(0.114, 0.066), film);
  monitor.position.set(...MON.at); monitor.lookAt(MON.n.clone().add(monitor.position)); monitor.translateZ(0.0085);
  cam.add(monitor);
  cam.rotation.order = 'YXZ'; bar.rotation.order = 'YXZ';
  group.add(bar, yoke, cam);

  /* ==================================================================== 部品 */
  function beam(b, p, q, w, h, c, o = {}) {
    const a = V(...p), d = V(...q).sub(a), l = d.length(), m = new THREE.Object3D();
    m.position.copy(a).addScaledVector(d, 0.5); m.lookAt(V(...q)); m.rotation.reorder('XYZ');
    b.box(w, h, l, c, { at: m.position.toArray(), rot: [m.rotation.x, m.rotation.y, m.rotation.z], ...o });
  }

  function buildSet(b) {
    /* 円い台 */
    b.cyl(STAGE.r, STAGE.r + 0.015, 0.07, '#171c26', { at: [STAGE.x, -0.039, STAGE.z], seg: 72 });
    b.torus(STAGE.r + 0.006, 0.006, '#8fdcff', { at: [STAGE.x, -0.012, STAGE.z], rot: [Math.PI / 2, 0, 0], seg: 72, rows: 5, m: 'lit', gain: 0.75 });

    /* 機材ケース: 角の金具と留め金 */
    const cx = 0.98, cz = 0.28, cy = -0.42, co = Math.cos(cy), si = Math.sin(cy);
    const at = (x, y, z) => [cx + x * co + z * si, y, cz - x * si + z * co], rot = [0, cy, 0];
    b.box(0.56, 0.118, 0.36, '#46525f', { at: at(0, 0.072, 0), rot, r: 0.016 });
    b.box(0.56, 0.082, 0.36, '#4e5b69', { at: at(0, 0.180, 0), rot, r: 0.016 });
    b.box(0.572, 0.012, 0.372, '#aeb8c2', { at: at(0, 0.135, 0), rot, m: 'metal' });
    [-0.19, 0, 0.19].forEach(x => b.box(0.036, 0.150, 0.366, '#3a4551', { at: at(x, 0.118, 0), rot, r: 0.006, seg: 1 }));
    [-0.115, 0.115].forEach(x => { b.box(0.046, 0.052, 0.014, '#c3ccd4', { at: at(x, 0.134, 0.188), rot, m: 'metal' }); b.box(0.026, 0.020, 0.010, '#e0a92c', { at: at(x, 0.146, 0.197), rot }); });
    b.pipe([at(-0.062, 0.098, 0.186), at(-0.056, 0.094, 0.214), at(0.056, 0.094, 0.214), at(0.062, 0.098, 0.186)], 0.0085, '#20262e', { steps: 12, seg: 7 });
    [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(([x, z]) => { b.box(0.044, 0.05, 0.044, '#b4bec8', { at: at(x * 0.262, 0.202, z * 0.162), rot, m: 'metal' }); b.box(0.044, 0.05, 0.044, '#98a3ae', { at: at(x * 0.262, 0.032, z * 0.162), rot, m: 'metal' }); });

    /* カチンコ: 白い板と斜めの縞。文字は入れない */
    const lean = -0.20, yw = cy + 0.10, q = new THREE.Quaternion().setFromEuler(new THREE.Euler(lean, yw, 0, 'YXZ')), m4 = new THREE.Matrix4().compose(V(...at(-0.055, 0.224, 0.02)), q, V(1, 1, 1));
    const slab = (g, c, x, y, z, rz = 0, o = {}) => { g.applyMatrix4(new THREE.Matrix4().makeRotationZ(rz).setPosition(x, y, z)); g.applyMatrix4(m4); b.geo(g, c, o); };
    slab(new THREE.BoxGeometry(0.290, 0.186, 0.010), '#e6e9ea', 0, 0.093, 0);
    slab(new THREE.BoxGeometry(0.290, 0.004, 0.0115), '#2c333c', 0, 0.128, 0); slab(new THREE.BoxGeometry(0.290, 0.004, 0.0115), '#2c333c', 0, 0.066, 0);
    [-0.05, 0.05].forEach(x => slab(new THREE.BoxGeometry(0.004, 0.064, 0.0115), '#2c333c', x, 0.097, 0));
    [['#c94534', -0.10], ['#d9a92c', -0.05], ['#4a8f5c', 0], ['#3a78b8', 0.05], ['#8a94a0', 0.10]].forEach(([c, x]) => slab(new THREE.BoxGeometry(0.036, 0.020, 0.0115), c, x, 0.030, 0));
    const stick = (x, y, rz, flip) => {
      const n = 7, w = 0.290 / n, h = 0.032, k = flip * 0.020;
      for (let i = 0; i < n; i++) {
        const s = new THREE.Shape(), a = i * w, c = a + w, cl = v => Math.min(0.290, Math.max(0, v));
        s.moveTo(cl(a - k / 2), 0); s.lineTo(cl(c - k / 2), 0); s.lineTo(cl(c + k / 2), h); s.lineTo(cl(a + k / 2), h);
        const g = new THREE.ExtrudeGeometry(s, { depth: 0.013, bevelEnabled: false });
        slab(g, i % 2 ? '#39424e' : '#f2f2ee', x, y, -0.0065, rz);
      }
    };
    stick(-0.145, 0.188, 0, 1); stick(-0.145, 0.223, 0.36, -1);
    const pin = new THREE.CylinderGeometry(0.011, 0.011, 0.020, 12); pin.rotateX(Math.PI / 2); slab(pin, '#aab4be', -0.138, 0.214, 0, 0, { m: 'metal' });
    /* 立てて置いた交換レンズ */
    const L = at(0.185, 0.2215, 0.045);
    const ring = [[0, 0.034, '#b9c1c9'], [0.012, 0.034, '#b9c1c9'], [0.0121, 0.041, '#2b323b'], [0.030, 0.041, '#2b323b'], [0.0301, 0.0415, '#d6dade'], [0.0325, 0.0415, '#d6dade'], [0.0326, 0.0405, '#2b323b'], [0.044, 0.0405, '#2b323b'], [0.0441, 0.0445, '#56616d'], [0.070, 0.0445, '#56616d'], [0.0701, 0.0425, '#c2492f'], [0.0735, 0.0425, '#c2492f'], [0.0736, 0.0425, '#2b323b'], [0.088, 0.047, '#2b323b'], [0.106, 0.047, '#343c46'], [0.106, 0.043, '#343c46'], [0.094, 0.040, '#0f141b'], [0.093, 0.026, '#27517c'], [0.096, 0, '#0c1420']];
    b.lathe(ring.map(([y, r]) => [r, y]), (x, y, z, i) => { const h = y - L[1], r = Math.hypot(x - L[0], z - L[2]); let k = 0, best = 9; ring.forEach((p, n) => { const d = Math.abs(p[0] - h) + Math.abs(p[1] - r); if (d < best - 1e-7) { best = d; k = n; } }); return ring[k][2]; }, { at: L, seg: 20 });
    for (let i = 0; i < 20; i++) { const a = i / 20 * TAU; b.box(0.0045, 0.022, 0.003, '#3b444f', { at: [L[0] + Math.sin(a) * 0.0445, L[1] + 0.057, L[2] + Math.cos(a) * 0.0445], rot: [0, a, 0] }); }

    /* 三脚: カメラを外した後。下ろした雲台とパン棒 */
    const tx = -0.49, tz = -0.60, hub = [tx, 0.98, tz], tube = '#8b96a2';
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * TAU + 0.62, dx = Math.sin(a), dz = Math.cos(a), P = (k, y, s = 0) => [tx + dx * k + dz * s, y, tz + dz * k - dx * s];
      [-0.013, 0.013].forEach(s => b.pipe([P(0.045, 0.97, s), P(0.185, 0.46, s)], 0.0085, tube, { seg: 7, m: 'metal' }));
      b.pipe([P(0.165, 0.52), P(0.300, 0.025)], 0.0095, '#5b6673', { seg: 7, m: 'metal' });
      beam(b, P(0.174, 0.50), P(0.196, 0.42), 0.052, 0.024, '#2e3640');
      b.sphere(0.016, '#20262e', { at: P(0.305, 0.014), seg: 8, rows: 5 });
      b.pipe([[tx, 0.40, tz], P(0.196, 0.40)], 0.005, '#6b7683', { seg: 5, m: 'metal' });
      beam(b, P(0.030, 0.985), P(0.066, 0.955), 0.044, 0.028, '#39434f');
    }
    b.cyl(0.058, 0.046, 0.036, '#39434f', { at: hub, seg: 18 });
    b.cyl(0.046, 0.046, 0.030, '#aab4be', { at: [tx, 1.012, tz], seg: 18, m: 'metal' });
    b.box(0.066, 0.076, 0.092, '#4b5663', { at: [tx, 1.062, tz], rot: [0, 0.5, 0], r: 0.012 });
    b.cyl(0.024, 0.024, 0.090, '#aab4be', { at: [tx, 1.066, tz], rot: [0, 0.5, Math.PI / 2], seg: 14, m: 'metal' });
    b.box(0.058, 0.014, 0.128, '#8b96a2', { at: [tx, 1.108, tz], rot: [0, 0.5, 0], m: 'metal' });
    b.pipe([[tx - 0.02, 1.052, tz - 0.03], [tx - 0.15, 0.945, tz + 0.02], [tx - 0.20, 0.905, tz + 0.04]], 0.0075, '#8b96a2', { steps: 8, seg: 6, m: 'metal' });
    b.pipe([[tx - 0.155, 0.941, tz + 0.022], [tx - 0.225, 0.884, tz + 0.050]], 0.013, '#262d36', { seg: 8 });
  }

  /* 横バーと縦の握り。原点は両手の真ん中 */
  function buildBar(b) {
    const Z = [0, 0, Math.PI / 2];
    b.cyl(0.0125, 0.0125, 0.41, '#5d6875', { at: [0, 0.108, 0], rot: Z, seg: 12 });
    [-1, 1].forEach(s => {
      b.box(0.040, 0.040, 0.042, '#b7c0c9', { at: [s * 0.205, 0.108, 0], r: 0.008, seg: 1 });
      b.cyl(0.0055, 0.0055, 0.020, '#e0a92c', { at: [s * 0.205, 0.108, 0.030], rot: [Math.PI / 2, 0, 0], seg: 10 });
      b.cyl(0.0170, 0.0185, 0.150, '#4a5460', { at: [s * 0.205, 0.012, 0], seg: 14 });
      b.cyl(0.0195, 0.0195, 0.008, '#e0a92c', { at: [s * 0.205, -0.064, 0], seg: 14 });
      b.cyl(0.0185, 0.0150, 0.014, '#aab4be', { at: [s * 0.205, -0.075, 0], seg: 14 });
      b.cyl(0.0150, 0.0150, 0.016, '#e0a92c', { at: [s * 0.110, 0.108, 0], rot: Z, seg: 12 });
    });
    b.box(0.078, 0.046, 0.046, '#8a95a1', { at: [0, 0.108, 0], r: 0.010, seg: 1 });
    b.box(0.056, 0.030, 0.064, '#3b4551', { at: [0, 0.144, -0.004], r: 0.006, seg: 1 });    // 電池
    b.cyl(0.036, 0.036, 0.020, '#c1cad2', { at: [0, 0.077, 0], seg: 22 });
    return b;
  }
  /* 吊り腕: 上の軸から後ろ・左へ回り込む。原点は横回転の軸 */
  function buildYoke(b) {
    b.cyl(0.034, 0.034, 0.024, '#59646f', { at: [0, 0.054, 0], seg: 22 });
    b.pipe([[0, 0.050, 0.006], [0.050, 0.052, 0.006], [0.088, 0.040, 0.020], [0.098, 0.006, 0.060], [0.098, 0, 0.085]], 0.0125, '#a9b3bd', { steps: 20, seg: 9 });
    b.cyl(0.030, 0.030, 0.030, '#59646f', { at: [0.092, 0, 0.088], rot: [0, 0, Math.PI / 2], seg: 20 });
    b.cyl(0.021, 0.021, 0.034, '#c9d1d8', { at: [0.093, 0, 0.088], rot: [0, 0, Math.PI / 2], seg: 18 });
    return b;
  }
  /* シネマカメラ。原点は縦回転の軸（本体の中心）、+Z がレンズ */
  function buildCamera(b) {
    const F = [Math.PI / 2, 0, 0], body = '#4d5865', dark = '#262d36', pale = '#98a4b0';
    b.box(0.104, 0.112, 0.150, body, { r: 0.009 });
    /* 右の面: 操作パネル・放熱口・録画ボタン */
    b.box(0.006, 0.074, 0.074, dark, { at: [-0.0525, -0.008, -0.026], r: 0.003, seg: 1 });
    [0.016, 0.001, -0.014, -0.029].forEach((y, i) => b.box(0.004, 0.008, i ? 0.030 : 0.044, i ? '#8f9aa5' : '#5fc6e0', { at: [-0.0565, y, i ? -0.040 : -0.032] }));
    b.cyl(0.011, 0.011, 0.008, pale, { at: [-0.057, -0.018, -0.006], rot: [0, 0, Math.PI / 2], seg: 14 });
    for (let i = 0; i < 5; i++) b.box(0.003, 0.046, 0.0045, '#262d35', { at: [-0.0525, -0.004, 0.026 + i * 0.009] });
    b.cyl(0.0085, 0.0085, 0.008, '#d8402c', { at: [-0.055, 0.042, 0.050], rot: [0, 0, Math.PI / 2], seg: 12 });
    /* ケージ */
    b.box(0.122, 0.010, 0.156, pale, { at: [0, 0.062, 0], r: 0.003, seg: 1 });
    b.box(0.122, 0.010, 0.156, pale, { at: [0, -0.062, 0], r: 0.003, seg: 1 });
    [-0.068, 0.068].forEach(z => b.box(0.010, 0.118, 0.012, pale, { at: [-0.058, 0, z] }));
    for (let i = 0; i < 5; i++) b.cyl(0.0032, 0.0032, 0.0115, dark, { at: [-0.050, 0.062, -0.056 + i * 0.028], seg: 6 });
    /* 後ろの電池 */
    b.box(0.088, 0.100, 0.036, '#3d4753', { at: [0, 0, -0.094], r: 0.007, seg: 1 });
    b.box(0.090, 0.012, 0.037, '#e0a92c', { at: [0, 0.026, -0.094] });
    /* レンズ */
    b.cyl(0.040, 0.040, 0.012, pale, { at: [0, 0, 0.081], rot: F, seg: 24 });
    b.lathe([[0.0345, 0.086], [0.0345, 0.104], [0.0385, 0.106], [0.0385, 0.126], [0.0365, 0.128], [0.0365, 0.134], [0.0405, 0.136], [0.0405, 0.156], [0.0385, 0.158], [0.0385, 0.166], [0.0435, 0.170], [0.0435, 0.186], [0.0395, 0.187], [0.0375, 0.180], [0.0365, 0.168], [0.0365, 0.154]],
      (x, y, z) => z > 0.1055 && z < 0.1265 ? '#8b96a2' : z > 0.1355 && z < 0.1565 ? '#7b8692' : z > 0.1575 && z < 0.1665 ? '#c9492f' : '#2a313a', { rot: F, seg: 28 });
const glass = new THREE.SphereGeometry(0.062, 30, 12, 0, TAU, 0, 0.632); glass.translate(0, 0.158 - 0.062 * Math.cos(0.632), 0);
    b.geo(glass, (x, y) => { const d = Math.hypot(x, y); return d > 0.0325 ? '#0c1016' : d > 0.0285 ? '#39306b' : d > 0.0235 ? '#14264a' : d > 0.0165 ? (y > 0.006 && x < 0.012 ? '#6fb0dc' : '#1c4470') : d > 0.0095 ? '#0d1626' : '#05070c'; }, { rot: F });
    /* マットボックス: 口の開いた箱と上・横の遮光板 */
    const mz = 0.196, mb = '#4a5561';
    b.box(0.140, 0.014, 0.036, mb, { at: [0, 0.049, mz], r: 0.003, seg: 1 }); b.box(0.140, 0.014, 0.036, mb, { at: [0, -0.049, mz], r: 0.003, seg: 1 });
    b.box(0.022, 0.100, 0.036, mb, { at: [0.059, 0, mz], r: 0.003, seg: 1 }); b.box(0.022, 0.100, 0.036, mb, { at: [-0.059, 0, mz], r: 0.003, seg: 1 });
    b.box(0.146, 0.004, 0.066, '#39434e', { at: [0, 0.071, 0.236], rot: [-0.38, 0, 0] });
    [-1, 1].forEach(s => b.box(0.0035, 0.092, 0.046, '#39434e', { at: [s * 0.079, 0, 0.231], rot: [0, s * 0.42, 0] }));
    /* 下のロッドとピント送り */
    [-0.030, 0.030].forEach(x => b.cyl(0.0062, 0.0062, 0.210, '#717c88', { at: [x, -0.080, 0.080], rot: F, seg: 8 }));
    b.box(0.086, 0.020, 0.018, dark, { at: [0, -0.076, 0.030] }); b.box(0.086, 0.026, 0.016, dark, { at: [0, -0.070, 0.176] });
    b.box(0.026, 0.040, 0.030, '#38424d', { at: [-0.046, -0.056, 0.118], r: 0.005, seg: 1 });
    b.cyl(0.0125, 0.0125, 0.016, '#717c88', { at: [-0.0475, -0.030, 0.116], rot: F, seg: 14 });
    /* 上ハンドル */
    b.pipe([[0, 0.064, -0.012], [0, 0.104, -0.010], [0, 0.116, 0.006], [0, 0.116, 0.074], [0, 0.100, 0.092], [0, 0.064, 0.066]], 0.0085, '#7d8894', { steps: 26, seg: 8 });
    b.pipe([[0, 0.1165, 0.012], [0, 0.1165, 0.070]], 0.0125, '#2d353e', { seg: 10 });
    /* マイク（風防つき） */
    b.pipe([[0.020, 0.064, 0.066], [0.040, 0.096, 0.078], [0.044, 0.118, 0.084]], 0.005, dark, { steps: 8, seg: 6 });
    b.sphere(0.0175, '#7d868f', { at: [0.045, 0.128, 0.092], scale: [1, 1, 3.3], seg: 12, rows: 10 });
    b.torus(0.0150, 0.0032, '#262d36', { at: [0.045, 0.128, 0.066], seg: 14, rows: 6 });
    b.cyl(0.0095, 0.0095, 0.03, '#2b323b', { at: [0.045, 0.128, 0.026], rot: F, seg: 10 });
    b.pipe([[0.045, 0.128, 0.012], [0.054, 0.108, -0.006], [0.053, 0.080, -0.020], [0.048, 0.062, -0.040]], 0.003, '#20262e', { steps: 12, seg: 5 });
    /* 小モニターの箱と腕 */
    const o = new THREE.Object3D(); o.position.set(...MON.at); o.lookAt(MON.n.clone().add(o.position)); o.rotation.reorder('XYZ');
    b.box(0.128, 0.080, 0.016, '#2b333c', { at: MON.at, rot: [o.rotation.x, o.rotation.y, o.rotation.z], r: 0.005, seg: 1 });
    b.pipe([[-0.050, 0.064, 0.010], [-0.066, 0.074, 0.004], [-0.092, 0.080, -0.008]], 0.0065, pale, { steps: 8, seg: 7 });
    return b;
  }

  /* 4 発・折りたたみ腕・前方ジンバルカメラ。+Z が機首。モーター間は約 0.30m */
  function buildDrone() {
    const b = kit.build(), o = { m: 'lit' }, light = '#cfd4d8', mid = '#8d969e', dark = '#2c333b';
    const shell = new THREE.SphereGeometry(1, 26, 16), sp = shell.attributes.position;
    for (let i = 0; i < sp.count; i++) {      // 角の丸い流線形の胴
      const f = v => Math.sign(v) * Math.pow(Math.abs(v), 0.62); let x = f(sp.getX(i)), y = f(sp.getY(i)), z = f(sp.getZ(i));
      const n = z > 0 ? 1 - 0.20 * z * z : 1 - 0.10 * z * z; sp.setXYZ(i, x * 0.040 * n, y * 0.027 * (z > 0 ? 1 - 0.16 * z : 1), z * 0.104);
    }
    shell.computeVertexNormals();
    b.geo(shell, (x, y) => (y < -0.010 ? '#737c85' : light), o);
    b.box(0.056, 0.014, 0.104, '#b2b9bf', { at: [0, 0.0255, -0.022], r: 0.006, seg: 1, ...o });
    b.box(0.050, 0.004, 0.010, dark, { at: [0, 0.0325, -0.056], ...o });
    b.box(0.040, 0.010, 0.120, '#5a636c', { at: [0, -0.0265, -0.015], r: 0.004, seg: 1, ...o });
    [-1, 1].forEach(s => { b.sphere(0.0085, '#12161b', { at: [s * 0.020, 0.006, 0.0945], scale: [1, 0.8, 0.6], seg: 10, rows: 6, ...o }); b.box(0.002, 0.012, 0.050, '#e0a92c', { at: [s * 0.0398, 0.002, -0.030], ...o }); });
    /* ジンバルカメラ */
    b.box(0.052, 0.008, 0.016, mid, { at: [0, -0.024, 0.080], ...o });
    [-1, 1].forEach(s => b.box(0.006, 0.030, 0.014, mid, { at: [s * 0.0265, -0.036, 0.083], ...o }));
    b.box(0.043, 0.035, 0.036, dark, { at: [0, -0.040, 0.086], r: 0.007, seg: 1, ...o });
    b.cyl(0.0140, 0.0150, 0.014, '#6d7780', { at: [0, -0.040, 0.108], rot: [Math.PI / 2, 0, 0], seg: 16, ...o });
    b.cyl(0.0105, 0.0105, 0.004, '#3f7fc0', { at: [0, -0.040, 0.1155], rot: [Math.PI / 2, 0, 0], seg: 14, ...o });
    /* 腕・モーター・足・灯り */
    const arms = [[1, 0.034, 0.004, 0.058, 0.142, 0.020, 0.112, '#e23a2a'], [-1, 0.034, 0.004, 0.058, 0.142, 0.020, 0.112, '#e23a2a'], [1, 0.034, -0.006, -0.066, 0.134, -0.002, -0.112, '#35c26a'], [-1, 0.034, -0.006, -0.066, 0.134, -0.002, -0.112, '#35c26a']];
    arms.forEach(([s, x0, y0, z0, x1, y1, z1, led], i) => {
      beam(b, [s * x0, y0, z0], [s * x1, y1, z1], 0.019, 0.013, light, o);
      b.cyl(0.0150, 0.0150, 0.020, mid, { at: [s * x0, y0, z0], seg: 12, ...o });
      b.cyl(0.0175, 0.0190, 0.026, '#4c555e', { at: [s * x1, y1 + 0.006, z1], seg: 14, ...o });
      b.cyl(0.0180, 0.0180, 0.005, '#c6ccd1', { at: [s * x1, y1 + 0.016, z1], seg: 14, ...o });
      b.cyl(0.0050, 0.0070, 0.014, dark, { at: [s * x1, y1 + 0.025, z1], seg: 8, ...o });
      b.cyl(0.0070, 0.0045, i < 2 ? 0.044 : 0.022, mid, { at: [s * x1, y1 - (i < 2 ? 0.026 : 0.016), z1], seg: 8, ...o });
      b.sphere(0.0062, led, { at: [s * (x1 + 0.004), y1 - 0.006, z1 + (i < 2 ? 0.018 : -0.018)], seg: 8, rows: 6, gain: 1.6, ...o });
    });
    /* プロペラの円盤: 色の欄に「印」と円の中の位置を入れてシェーダーへ渡す */
    arms.forEach(([s, , , , x1, y1, z1], i) => {
      const c = new THREE.Color(), R = 0.082, dir = i === 0 || i === 3 ? 3 : 2, g = new THREE.CircleGeometry(R, 28); g.rotateX(-Math.PI / 2);
      b.geo(g, (x, y, z) => c.setRGB(dir, (x - s * x1) / R * 0.5 + 0.5, (z - z1) / R * 0.5 + 0.5, THREE.LinearSRGBColorSpace), { at: [s * x1, y1 + 0.031, z1], ...o });
    });
    const mesh = b.done().children[0];
    mesh.material = new THREE.ShaderMaterial({
      vertexColors: true, transparent: true, side: THREE.DoubleSide, vertexShader: DRONE_VERT, fragmentShader: DRONE_FRAG,
      uniforms: { uPose: { value: new THREE.Matrix4() }, uPos: { value: new THREE.Vector2() }, uSize: { value: 1.3 }, uSpin: { value: 0 }, uShow: { value: 1 }, uOpen: film.uniforms.uOpen },
    });
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    return mesh;
  }

  /* ==================================================================== 動き */
  const rig = { x: 0, y: 1.26, z: 0.34, yaw: 0, roll: 0, pan: 0, tilt: 0 };
  const HOLD = 0.352;                         // 体の軸から握りまで
  const wrap = t => ((t % LOOP) + LOOP) % LOOP;
  function solve(t) {
    const ty = kit.keys(t, K.torso), sway = Math.sin(t / LOOP * TAU * 2) * 0.008, breath = Math.sin(t / LOOP * TAU * 3);
    rig.sway = sway; rig.breath = breath; rig.torso = ty;
    rig.yaw = ty + 0.06;
    rig.x = kit.keys(t, K.hipX) + sway + Math.sin(rig.yaw) * HOLD;
    rig.z = Math.cos(rig.yaw) * HOLD;
    rig.y = kit.keys(t, K.rigY) + breath * 0.004;
    /* 横へ振り出す時に外側の手がわずかに下がる */
    const lag = kit.keys(wrap(t - 0.22), K.torso);
    rig.roll = (ty - lag) * -0.55;
    rig.pan = 0.36 + lag * 1.25;              // 吊られたカメラは手に少し遅れて付いてくる
    rig.tilt = kit.keys(wrap(t - 0.10), K.tilt);
  }
  const e = new THREE.Euler(), q = new THREE.Quaternion(), v = V();
  const L = [0, 0, 0], Rr = [0, 0, 0], palmL = [0, 0, 0], palmR = [0, 0, 0], dirL = [0, 0, 0], dirR = [0, 0, 0];
  const put = (out, x, y, z) => { v.set(x, y, z).applyQuaternion(q); out[0] = v.x; out[1] = v.y; out[2] = v.z; };
  const optL = { at: 'grip', palm: palmL, dir: dirL, pole: [0.62, -1, -0.30], curl: 1.06 }, optR = { at: 'grip', palm: palmR, dir: dirR, pole: [-0.62, -1, -0.30], curl: 1.06 };

  const pose4 = new THREE.Matrix4(), tilt4 = new THREE.Matrix4();
  return {
    group, yaw: YAW, loop: LOOP, helmet: false,
    frame: { box: [2.16, 2.22], at: [0.36, 0.98, -0.10], az: 0.05, el: 0.055 },
    wide: { box: [3.00, 2.32], at: [0.36, 0.92, -0.10], az: 0.10, el: 0.065 },

    pose(t, P) {
      solve(t);
      const hipX = kit.keys(t, K.hipX), hy = kit.keys(t, K.hipY);
      P.hips([hipX + rig.sway, hy - 0.004 + rig.breath * 0.003, 0], 0, rig.torso * 0.35, -hipX * 0.5);
      P.spine(kit.keys(t, K.bend) - 0.02 + rig.breath * 0.010, rig.torso * 0.65, hipX * 0.6);
      P.head(kit.keys(t, K.headY), kit.keys(t, K.headP), -rig.torso * 0.12);
      P.foot('L', [0.050, 0.085, 0.18]);
      P.foot('R', [-0.055, -0.070, -0.30]);
      q.setFromEuler(e.set(0, rig.yaw, rig.roll, 'YXZ'));
      put(L, 0.205, 0.016, 0); put(Rr, -0.205, 0.016, 0);
      L[0] += rig.x; L[1] += rig.y; L[2] += rig.z; Rr[0] += rig.x; Rr[1] += rig.y; Rr[2] += rig.z;
      put(palmL, -1, 0, 0.10); put(palmR, 1, 0, 0.10); put(dirL, -0.10, 0.12, 1); put(dirR, 0.10, 0.12, 1);
      P.arm('L', L, optL); P.arm('R', Rr, optR);
    },

    update(t, k) {
      solve(t);
      bar.position.set(rig.x, rig.y, rig.z); bar.rotation.set(0, rig.yaw, rig.roll);
      const cp = Math.cos(rig.pan), sp = Math.sin(rig.pan);
      yoke.position.copy(bar.position); yoke.rotation.y = rig.pan;
      cam.position.set(rig.x + sp * 0.088, rig.y, rig.z + cp * 0.088); cam.rotation.set(-rig.tilt, rig.pan, 0);

      /* 映像 */
      const u = film.uniforms, s = t < 6.5 ? t + (LOOP - BACK) : t - BACK, a = Math.min(BACK + FADE, Math.max(CUT, t)) - CUT, span = BACK + FADE - CUT;
      const m = kit.ease(t, CUT, CUT + FADE) - kit.ease(t, BACK, BACK + FADE);
      u.uMix.value = m;
      u.uOpen.value = kit.ease(k, 0.10, 0.85);
      const sky = Math.max(0, s);
      u.uV.value = kit.keys(sky, K.skyV); u.uU.value = sky * 0.006;
      const c = a / span, rise = c * c * (3 - 2 * c) * 0.55 + c * 0.45;
      u.uZoom.value = 0.40 * Math.pow(0.87 / 0.40, rise);
      u.uRot.value = 0.10 - rise * 0.30;
      u.uC.value.set(0.605 - rise * 0.110, 0.470 + rise * 0.030);
      u.uTime.value = a + 3; u.uClimb.value = rise;

      /* ドローン */
      drone.visible = m < 0.999 && s >= 0;
      if (drone.visible) {
        const d = drone.material.uniforms, w = Math.sin(sky * 2.3) * 0.5 + Math.sin(sky * 3.7) * 0.5;
        d.uPos.value.set(0.365 + 0.055 * Math.sin(sky * 1.05 - 1.2) + w * 0.004, kit.keys(sky, K.droneY) + Math.sin(sky * 2.9) * 0.007);
        d.uSize.value = kit.keys(sky, K.droneS); d.uSpin.value = sky * 15; d.uShow.value = 1 - m;
        pose4.makeRotationFromEuler(e.set(-kit.keys(sky, K.look), 0, 0, 'XYZ'));
        pose4.multiply(tilt4.makeRotationFromEuler(e.set(0, -0.62 + 0.10 * Math.sin(sky * 0.8), 0, 'YXZ')));
        pose4.multiply(tilt4.makeRotationFromEuler(e.set(kit.keys(sky, K.lean) + w * 0.012, 0, kit.keys(sky, K.bank) - w * 0.016, 'YXZ')));
        d.uPose.value.copy(pose4);
      }
    },
  };
}
