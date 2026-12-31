/* ==========================================================================
   js/jobs/dev.js — 仕事の場面「Web・3D・AI の開発」
   大画面: 現場の映像・写真・書類が左から集まる → 3 列に整理 → 線でつながって
           ページの骨組み → 色と画像が入る → 人の確認印
   机の上: 小さな DJ の模型が 線 → 粘土 → 完成 へ変わる（輪が通った所が次の姿になる）
           後ろの青い背当ては、黒い完成品が夜空に沈まないように輪郭を立てるため
   描画回数を抑える工夫
   ・動かない物は材質の値も頂点に持たせ、机・画面の枠・台を 1 メッシュにまとめる
   ・大画面の部品は 1 枚の絵(atlas)と四角の束。毎フレーム並べ直して 1 回で描く
   ========================================================================== */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const L = 10;                       // ループ(秒)
const TURN = Math.PI * 2 / L;       // 1 周で 1 回転する角速度
const T0 = 2.2;                     // 大画面の 1 周が始まる時刻
const DESK = 1.02;                  // 天板の上面
const MODEL = [-0.415, 0.475];      // 回転台の位置 x, z
const KEYS = [0.02, 0.388];         // キーボードの中心 x, z
const STAGE = [0.24, -0.10, 1.32];  // 台の中心 x, z, 半径

/* ---------------------------------------------------------------- 乱数とノイズ */
function seeded(seed) {
  return () => {
    seed = seed + 0x6D2B79F5 | 0;
    let v = Math.imul(seed ^ seed >>> 15, 1 | seed);
    v = v + Math.imul(v ^ v >>> 7, 61 | v) ^ v;
    return ((v ^ v >>> 14) >>> 0) / 4294967296;
  };
}
const grid = (() => { const r = seeded(91), a = new Float32Array(65536); for (let i = 0; i < a.length; i++) a[i] = r(); return a; })();
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const at = (a, b) => grid[((b & 255) << 8) | (a & 255)];
  const p = at(xi, yi), q = at(xi + 1, yi), r = at(xi, yi + 1), s = at(xi + 1, yi + 1);
  return p + (q - p) * u + (r - p) * v + (p - q - r + s) * u * v;
}

/* ================================================================ 大画面に流れる絵
   すべてコードで描く。1024×1024 の 1 枚に並べ、場所は ATLAS で引く */
const ATLAS = {
  aerial: [0, 0, 640, 360], sewer: [640, 0, 384, 216], crack: [640, 216, 240, 144],
  site: [0, 360, 384, 256], manhole: [384, 360, 320, 213], dog: [704, 360, 320, 213],
  report: [0, 616, 200, 280], table: [200, 616, 200, 280], plan: [400, 616, 360, 240], chart: [760, 616, 264, 176],
  avatar: [760, 800, 128, 128], play: [896, 800, 64, 64], photo: [960, 800, 64, 64], doc: [896, 864, 64, 64], moon: [960, 864, 64, 64],
};

function drawAtlas(g) {
  const at = (name, fn) => { const [x, y, w, h] = ATLAS[name]; g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); fn(w, h); g.restore(); };
  const lin = (x0, y0, x1, y1, stops) => { const p = g.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, c]) => p.addColorStop(o, c)); return p; };
  const rad = (x, y, r0, r1, stops) => { const p = g.createRadialGradient(x, y, r0, x, y, r1); stops.forEach(([o, c]) => p.addColorStop(o, c)); return p; };
  const poly = (pts, fill) => { g.fillStyle = fill; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fill(); };
  const round = (x, y, w, h, r, fill) => { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  /* 画素ごとに計算する絵。scale 分だけ粗く計算して引き伸ばす */
  const pixels = (name, scale, fn) => at(name, (w, h) => {
    const c = document.createElement('canvas'); c.width = Math.round(w / scale); c.height = Math.round(h / scale);
    const q = c.getContext('2d'), im = q.createImageData(c.width, c.height), out = [0, 0, 0];
    for (let y = 0, i = 0; y < c.height; y++) for (let x = 0; x < c.width; x++, i += 4) {
      fn((x + 0.5) / c.width * 2 - 1, 1 - (y + 0.5) / c.height * 2, out);
      im.data[i] = out[0]; im.data[i + 1] = out[1]; im.data[i + 2] = out[2]; im.data[i + 3] = 255;
    }
    q.putImageData(im, 0, 0);
    g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, w, h);
  });
  const grain = (w, h, n, a, r) => { for (let i = 0; i < n; i++) { g.fillStyle = r() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`; g.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2); } };

  /* 下水道の管内映像: 円筒と水面をまっすぐ計算する。自走カメラの灯りが手前だけ照らす */
  pixels('sewer', 1.5, (px, py, out) => {
    const x = px * 1.38 + 0.05, y = py * 0.78 - 0.04, r = Math.hypot(x, y);
    const zWall = 1 / Math.max(0.02, r), zWater = y < 0 ? 0.80 / -y : 99;
    let R, G, B, z;
    if (zWater < zWall) {
      z = zWater;
      const wx = x * z, rip = noise(wx * 9, z * 5) * 0.6 + noise(wx * 22, z * 13) * 0.4;
      const glint = Math.pow(Math.max(0, 1 - Math.abs(wx * 1.6 - 0.05)), 3) * (0.35 + rip);
      const v = 26 + rip * 26 + glint * 120;
      R = v * 1.02; G = v * 0.98; B = v * 0.84;
    } else {
      z = zWall;
      const th = Math.atan2(y, x), n = noise(th * 7 + 40, z * 3.2) * 0.55 + noise(th * 26 + 90, z * 12) * 0.45;
      const joint = Math.abs(((z / 1.45) % 1) - 0.5) < 0.028 ? 0.34 : 1;
      const stain = 1 - 0.42 * Math.max(0, noise(th * 11, z * 0.7) - 0.45) * (y < 0.1 ? 2.2 : 0.9);
      const slime = y < -0.1 && noise(th * 16, z * 5) > 0.55 ? 0.72 : 1;
      const v = (118 + n * 92) * joint * stain * slime;
      R = v; G = v * 0.93; B = v * 0.78;
    }
    const lit = Math.min(1.18, 1.75 / (0.55 + z * z * 0.20)) * (0.88 + 0.12 * Math.min(1, z));
    out[0] = R * lit + 6; out[1] = G * lit + 8; out[2] = B * lit + 11;
  });
  /* 管の壁の割れ（近接） */
  pixels('crack', 1.5, (x, y, out) => {
    const n = noise(x * 5 + 9, y * 4) * 0.5 + noise(x * 19, y * 17) * 0.3 + noise(x * 60, y * 50) * 0.2;
    const line = 0.18 * Math.sin(x * 3.1) + (noise(x * 7 + 3, 1.5) - 0.5) * 0.5 + (noise(x * 24, 7.5) - 0.5) * 0.14;
    const d = Math.abs(y - line), wide = 0.030 + 0.035 * noise(x * 6, 22);
    const seep = Math.max(0, line - y) < 0.9 && y < line ? noise(x * 13, y * 1.5 + 4) * 0.35 : 0;
    const v = (108 + n * 92) * (d < wide ? 0.16 : d < wide * 2.2 ? 0.66 : 1) * (1 - seep) * (1.05 - 0.42 * (x * x + y * y));
    out[0] = v; out[1] = v * 0.93; out[2] = v * 0.80;
  });

  /* 空撮: 夕方の川沿いの町を斜め上から。奥から順に描く */
  at('aerial', (w, h) => {
    const r = seeded(17), hy = h * 0.30, f = w * 0.62;
    const P = (X, Y, Z) => [w * 0.52 + f * X / Z, hy + f * (1 - Y) * 0.72 / Z];
    const fog = (c, z) => { const k = Math.min(0.86, Math.max(0, (z - 2.0) / 15)); return `rgb(${c.map((v, i) => Math.round(v + ([236, 178, 122][i] - v) * k)).join(',')})`; };
    g.fillStyle = lin(0, 0, 0, hy, [[0, '#2f5f9d'], [0.55, '#8aa5bd'], [1, '#f7c680']]); g.fillRect(0, 0, w, hy + 2);
    g.fillStyle = rad(w * 0.80, hy - 6, 2, 190, [[0, 'rgba(255,240,196,1)'], [0.12, 'rgba(255,221,150,.85)'], [1, 'rgba(255,190,110,0)']]); g.fillRect(0, 0, w, hy + 2);
    [[0.34, '#8d93a6', 20], [0.62, '#76809a', 12]].forEach(([s, c, amp]) => {
      const pts = [[0, hy + 2]]; for (let x = 0; x <= w; x += 8) pts.push([x, hy - amp * (0.35 + noise(x * 0.012 + s * 40, s * 9) * 1.1)]); pts.push([w, hy + 2]); poly(pts, c);
    });
    g.fillStyle = fog([108, 124, 78], 16); g.fillRect(0, hy, w, h - hy);
    /* 田畑 */
    const zs = []; for (let z = 1.55; z < 26; z *= 1.17) zs.push(z);
    for (let i = zs.length - 2; i >= 0; i--) for (let X = -13; X < 13; X += 0.9) {
      const c = [[92, 122, 66], [122, 138, 74], [150, 142, 86], [78, 106, 62], [134, 124, 82]][Math.floor(r() * 5)];
      const a = P(X, 0, zs[i]), b = P(X + 0.88, 0, zs[i]), d = P(X + 0.88, 0, zs[i + 1] * 0.995), e = P(X, 0, zs[i + 1] * 0.995);
      if (b[0] < -40 || a[0] > w + 40) continue;
      poly([a, b, d, e], fog(c, zs[i]));
    }
    /* 川と土手 */
    const river = z => -1.35 + 1.15 * Math.sin(z * 0.42 + 0.5) + z * 0.06;
    [[0.62, z => fog([146, 138, 96], z)], [0.44, null]].forEach(([half, col]) => {
      const a = [], b = []; for (let z = 1.4; z < 24; z *= 1.05) { a.push(P(river(z) - half, 0, z)); b.unshift(P(river(z) + half, 0, z)); }
      poly(a.concat(b), col ? '#a99d74' : lin(0, hy, 0, h, [[0, '#ffdca0'], [0.18, '#c5b6a4'], [0.5, '#5f8bb0'], [1, '#2f5e8c']]));
    });
    /* 道路 */
    const road = (pts, half) => { for (let i = 0; i < pts.length - 1; i++) { const [a, b] = [pts[i], pts[i + 1]]; const dx = b[0] - a[0], dz = b[1] - a[1], n = Math.hypot(dx, dz), ox = -dz / n * half, oz = dx / n * half;
      poly([P(a[0] + ox, 0, a[1] + oz), P(a[0] - ox, 0, a[1] - oz), P(b[0] - ox, 0, b[1] - oz), P(b[0] + ox, 0, b[1] + oz)], fog([150, 146, 138], (a[1] + b[1]) / 2)); } };
    [3.9, 7.0].forEach(z => { const p = []; for (let x = -1; x <= 12; x += 1) p.push([x, z + x * 0.05]); road(p, 0.05 + z * 0.006); });
    [0.35, 2.1, 4.3].forEach(x => { const p = []; for (let z = 1.45; z < 20; z *= 1.12) p.push([x + z * 0.05, z]); road(p, 0.055); });
    /* 家と木 */
    const list = [];
    for (let i = 0; i < 620; i++) {
      const z = 1.75 + Math.pow(r(), 1.7) * 15, x = -1 + (r() - 0.44) * z * 1.9;
      if (Math.abs(x - river(z)) < 0.80) continue;
      if ([0.35, 2.1, 4.3].some(q => Math.abs(x - q - z * 0.05) < 0.17)) continue;
      const town = noise(x * 0.8 + 20, z * 0.5) > 0.36;
      list.push([z, x, town && r() > 0.22 ? 1 : 0, r(), r(), r()]);
    }
    list.sort((a, b) => b[0] - a[0]);
    list.forEach(([z, x, house, a, b, c]) => {
      if (house) {
        const W = 0.13 + a * 0.10, D = 0.13 + b * 0.08, H = 0.075 + c * c * 0.17, roof = [[92, 104, 128], [148, 88, 66], [170, 160, 146], [70, 78, 96], [120, 96, 84]][Math.floor(b * 5)];
        poly([P(x - W, 0, z), P(x - W - H * 0.9, 0, z + D * 0.7), P(x - W, 0, z + D)], 'rgba(20,26,40,.28)');
        const A = P(x - W, 0, z), B = P(x + W, 0, z), C = P(x + W, H, z), E = P(x - W, H, z), F = P(x + W, 0, z + D), G = P(x + W, H, z + D), I = P(x - W, H, z + D);
        poly([A, B, C, E], fog([126, 122, 124], z)); poly([B, F, G, C], fog([238, 206, 158], z));
        const M = P(x - W, H + 0.045, z + D / 2), N = P(x + W, H + 0.045, z + D / 2);
        poly([E, C, N, M], fog(roof, z)); poly([M, N, G, I], fog(roof.map(v => v * 0.72), z)); poly([C, G, N], fog([238, 206, 158], z));
        if (z < 5) for (let k = 0; k < 3; k++) { const q = P(x - W * 0.7 + k * W * 0.55, H * 0.62, z); g.fillStyle = k === 1 ? '#ffd98a' : 'rgba(50,64,92,.9)'; g.fillRect(q[0], q[1], f * W * 0.24 / z, f * H * 0.2 / z); }
      } else {
        const R = (0.022 + a * 0.028) * f / z, p = P(x, 0.03, z);
        g.fillStyle = fog([48, 74, 50], z); g.beginPath(); g.arc(p[0], p[1], R, 0, 7); g.fill();
        g.fillStyle = fog([92, 114, 62], z); g.beginPath(); g.arc(p[0] + R * 0.28, p[1] - R * 0.30, R * 0.62, 0, 7); g.fill();
      }
    });
    /* 橋 */
    { const z = 7.0, x = river(z), y = 0.05; poly([P(x - 0.75, y, z - 0.09), P(x + 0.75, y, z - 0.02), P(x + 0.75, y, z + 0.10), P(x - 0.75, y, z + 0.03)], '#e6dccb'); poly([P(x - 0.75, y, z - 0.09), P(x + 0.75, y, z - 0.02), P(x + 0.75, 0.012, z - 0.02), P(x - 0.75, 0.012, z - 0.09)], '#8d8a86'); }
    g.fillStyle = lin(0, hy - 10, 0, h, [[0, 'rgba(255,196,120,.34)'], [0.45, 'rgba(255,170,90,.06)'], [1, 'rgba(16,30,66,.36)']]); g.fillRect(0, hy - 10, w, h);
    grain(w, h, 1400, 0.035, r);
  });

  /* 現場写真: 朝の現場と油圧ショベル */
  at('site', (w, h) => {
    const r = seeded(5), gy = h * 0.74;
    g.fillStyle = lin(0, 0, 0, gy, [[0, '#28548c'], [0.6, '#9fb0bd'], [1, '#ffd394']]); g.fillRect(0, 0, w, h);
    g.fillStyle = rad(w * 0.22, gy - 16, 4, 150, [[0, 'rgba(255,240,200,.95)'], [1, 'rgba(255,200,120,0)']]); g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 17) { const q = 18 + noise(x * 0.05, 3) * 46; g.fillStyle = `rgba(92,108,136,${0.45 + 0.2 * noise(x, 8)})`; g.fillRect(x, gy - q, 15, q); }
    /* 建てている途中の建物と足場 */
    const bx = w * 0.60, bw = w * 0.36;
    for (let i = 0; i < 4; i++) { const y = gy - 38 * (i + 1); g.fillStyle = '#5c6a80'; g.fillRect(bx, y, bw, 7); g.fillStyle = `rgba(38,50,74,${0.75 - i * 0.12})`; g.fillRect(bx + 8, y + 7, bw - 16, 31); for (let k = 0; k <= 4; k++) { g.fillStyle = '#77859b'; g.fillRect(bx + k * (bw - 7) / 4, y, 7, 38); } }
    g.strokeStyle = '#c9d2dc'; g.lineWidth = 1.4; g.beginPath();
    for (let k = 0; k <= 6; k++) { const x = bx - 14 + k * (bw + 26) / 6; g.moveTo(x, gy); g.lineTo(x, gy - 176); }
    for (let k = 1; k <= 4; k++) { g.moveTo(bx - 14, gy - k * 41); g.lineTo(bx + bw + 12, gy - k * 41); }
    for (let k = 0; k < 6; k++) { const x = bx - 14 + k * (bw + 26) / 6; g.moveTo(x, gy - (k % 2) * 82); g.lineTo(x + (bw + 26) / 6, gy - 82 - (k % 2) * 82); }
    g.stroke();
    /* 地面 */
    g.fillStyle = lin(0, gy, 0, h, [[0, '#a5855a'], [1, '#4e3d2c']]); g.fillRect(0, gy, w, h - gy);
    for (let i = 0; i < 240; i++) { const y = gy + Math.pow(r(), 0.7) * (h - gy); g.fillStyle = r() > 0.5 ? 'rgba(44,32,22,.4)' : 'rgba(222,190,140,.28)'; g.beginPath(); g.ellipse(r() * w, y, 2 + r() * 12, 1 + r() * 2.4, 0, 0, 7); g.fill(); }
    /* 油圧ショベル */
    const Y = '#f2b21c', D = '#c88709', K = '#23272f';
    g.fillStyle = 'rgba(30,20,12,.42)'; g.beginPath(); g.ellipse(128, gy + 27, 92, 9, 0, 0, 7); g.fill();
    round(58, gy + 2, 118, 25, 12, K); round(64, gy + 6, 106, 17, 8, '#3b4150'); for (let i = 0; i < 6; i++) { g.fillStyle = '#1b1f27'; g.beginPath(); g.arc(76 + i * 16.5, gy + 15, 5.6, 0, 7); g.fill(); }
    round(94, gy - 8, 48, 12, 3, K);
    poly([[62, gy - 8], [66, gy - 42], [112, gy - 44], [174, gy - 36], [176, gy - 8]], Y); poly([[62, gy - 8], [64, gy - 20], [176, gy - 18], [176, gy - 8]], D);
    poly([[118, gy - 34], [124, gy - 82], [160, gy - 82], [172, gy - 50], [174, gy - 30]], Y); poly([[126, gy - 40], [131, gy - 75], [156, gy - 75], [165, gy - 48], [165, gy - 40]], '#5f8fb2'); poly([[126, gy - 40], [131, gy - 75], [140, gy - 75], [134, gy - 40]], '#9cc4dc');
    const limb = (a, b, wa, wb, c) => { const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy), ox = -dy / n, oy = dx / n; poly([[a[0] + ox * wa, a[1] + oy * wa], [b[0] + ox * wb, b[1] + oy * wb], [b[0] - ox * wb, b[1] - oy * wb], [a[0] - ox * wa, a[1] - oy * wa]], c); };
    limb([168, gy - 34], [206, gy - 112], 9, 9, Y); limb([206, gy - 112], [250, gy - 100], 9, 6, Y); limb([180, gy - 40], [214, gy - 102], 3, 3, '#dfe5ea'); limb([250, gy - 104], [262, gy - 30], 7, 5, D); limb([224, gy - 112], [254, gy - 78], 2.5, 2.5, '#dfe5ea');
    poly([[252, gy - 34], [276, gy - 36], [282, gy - 10], [262, gy + 6], [242, gy - 2]], '#3a3f49'); poly([[242, gy - 2], [250, gy + 8], [262, gy + 6]], '#868d99');
    grain(w, h, 900, 0.04, r);
  });

  /* 人孔のふた（番号や文字は入れない） */
  at('manhole', (w, h) => {
    const r = seeded(23);
    g.fillStyle = lin(0, 0, w, h, [[0, '#7c828c'], [1, '#454a55']]); g.fillRect(0, 0, w, h); grain(w, h, 5200, 0.10, r);
    poly([[-20, h * 0.86], [w * 0.62, h * 1.1], [w * 0.50, h * 1.2], [-20, h * 0.98]], '#e8c04a');
    const cx = w * 0.50, cy = h * 0.50, R = h * 0.40;
    g.save(); g.translate(cx, cy); g.scale(1.16, 1);
    g.fillStyle = 'rgba(10,12,18,.5)'; g.beginPath(); g.arc(5, 7, R * 1.10, 0, 7); g.fill();
    g.fillStyle = '#8e95a1'; g.beginPath(); g.arc(0, 0, R * 1.09, 0, 7); g.fill(); g.fillStyle = '#20242d'; g.beginPath(); g.arc(0, 0, R * 1.01, 0, 7); g.fill();
    g.fillStyle = lin(-R, -R, R, R, [[0, '#98a0ad'], [0.5, '#6a717e'], [1, '#474d59']]); g.beginPath(); g.arc(0, 0, R * 0.97, 0, 7); g.fill();
    g.strokeStyle = 'rgba(24,28,36,.75)'; g.lineWidth = 3; [0.80, 0.52, 0.22].forEach(k => { g.beginPath(); g.arc(0, 0, R * k, 0, 7); g.stroke(); });
    [[0.52, 0.80, 24], [0.22, 0.52, 12], [0.80, 0.97, 36]].forEach(([a, b, n]) => { g.lineWidth = 2.4; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2; g.beginPath(); g.moveTo(Math.cos(t) * R * a, Math.sin(t) * R * a); g.lineTo(Math.cos(t + 0.08) * R * b, Math.sin(t + 0.08) * R * b); g.stroke(); } });
    g.strokeStyle = 'rgba(214,226,240,.55)'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, R * 0.95, 3.4, 5.2); g.stroke();
    g.restore();
  });

  /* 夕方の野原と犬 */
  at('dog', (w, h) => {
    const r = seeded(77);
    g.fillStyle = lin(0, 0, 0, h, [[0, '#3f73a4'], [0.42, '#eebf7e'], [0.60, '#ffd98f'], [0.62, '#b58a3c'], [1, '#4d5d2c']]); g.fillRect(0, 0, w, h);
    g.fillStyle = rad(w * 0.70, h * 0.48, 3, 120, [[0, 'rgba(255,246,214,1)'], [0.15, 'rgba(255,232,170,.8)'], [1, 'rgba(255,210,130,0)']]); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) { const y = h * (0.62 + 0.4 * r()), x = r() * w, q = 5 + (y / h - 0.6) * 44; g.strokeStyle = r() > 0.5 ? 'rgba(255,214,120,.42)' : 'rgba(48,62,26,.42)'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.4) * 9, y - q); g.stroke(); }
    const dog = (dx, dy, c) => { g.fillStyle = c; g.save(); g.translate(108 + dx, 30 + dy); g.beginPath(); g.moveTo(20, 158); g.bezierCurveTo(6, 128, 14, 96, 30, 78); g.bezierCurveTo(36, 68, 36, 58, 35, 48); g.bezierCurveTo(34, 36, 38, 28, 40, 22); g.lineTo(42, 2); g.lineTo(56, 17); g.lineTo(66, 17); g.lineTo(76, 3); g.lineTo(80, 26); g.bezierCurveTo(92, 33, 104, 38, 106, 45); g.bezierCurveTo(104, 53, 90, 54, 80, 57); g.bezierCurveTo(82, 78, 86, 96, 84, 158); g.lineTo(68, 158); g.lineTo(66, 124); g.lineTo(58, 158); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(20, 150); g.bezierCurveTo(-22, 148, -30, 112, -8, 100); g.bezierCurveTo(-14, 122, 0, 132, 20, 128); g.fill(); g.restore(); };
    dog(2.5, -1, '#ffd48a'); dog(0, 0, '#5a3d24');
    g.fillStyle = 'rgba(255,214,140,.18)'; for (let i = 0; i < 16; i++) { g.beginPath(); g.arc(r() * w, r() * h, 3 + r() * 10, 0, 7); g.fill(); }
  });

  /* 図面 */
  at('plan', (w, h) => {
    g.fillStyle = lin(0, 0, w, h, [[0, '#1f5fa6'], [1, '#143f78']]); g.fillRect(0, 0, w, h);
    g.lineWidth = 1; g.strokeStyle = 'rgba(190,226,255,.16)'; g.beginPath(); for (let x = 0; x < w; x += 15) { g.moveTo(x, 0); g.lineTo(x, h); } for (let y = 0; y < h; y += 15) { g.moveTo(0, y); g.lineTo(w, y); } g.stroke();
    g.strokeStyle = '#d9efff'; g.lineWidth = 2.4; g.strokeRect(14, 14, w - 28, h - 28);
    /* 縦断: 地面・人孔 2 本・管 */
    g.lineWidth = 3; g.beginPath(); g.moveTo(30, 74); g.lineTo(w - 30, 66); g.stroke();
    [[78, 74, 168], [262, 68, 190]].forEach(([x, a, b]) => { g.strokeRect(x, a, 34, b - a); g.strokeRect(x + 8, a - 9, 18, 9); g.lineWidth = 1.2; for (let y = a + 14; y < b - 8; y += 12) { g.beginPath(); g.moveTo(x + 6, y); g.lineTo(x + 16, y); g.stroke(); } g.lineWidth = 3; });
    g.strokeStyle = '#ffd25a'; g.lineWidth = 3; g.beginPath(); g.moveTo(112, 142); g.lineTo(262, 164); g.moveTo(112, 158); g.lineTo(262, 181); g.moveTo(30, 132); g.lineTo(78, 138); g.moveTo(30, 148); g.lineTo(78, 154); g.stroke();
    g.strokeStyle = '#bfe4ff'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(95, 206); g.lineTo(279, 206); [95, 279].forEach(x => { g.moveTo(x, 200); g.lineTo(x, 212); }); g.stroke();
    round(w - 104, h - 42, 78, 18, 2, 'rgba(217,239,255,.30)'); round(30, 30, 92, 9, 2, 'rgba(217,239,255,.75)');
  });

  /* 書類。文字は線の帯 */
  const paper = (w, h) => { g.fillStyle = lin(0, 0, 0, h, [[0, '#f2efe6'], [1, '#d9d8d2']]); g.fillRect(0, 0, w, h); };
  at('report', (w, h) => {
    paper(w, h); g.fillStyle = '#1f4b86'; g.fillRect(0, 0, w, 36); round(16, 13, 96, 11, 3, '#e9f1fb');
    [150, 164, 128].forEach((q, i) => round(18, 52 + i * 14, q, 6, 3, '#8b93a3'));
    const [sx, sy, sw, sh] = ATLAS.sewer; g.drawImage(g.canvas, sx + 40, sy, sw - 80, sh, 18, 100, 164, 88);
    for (let i = 0; i < 5; i++) round(18, 204 + i * 14, [164, 142, 158, 104, 76][i], 6, 3, '#8b93a3');
    g.strokeStyle = '#cf4634'; g.lineWidth = 3.4; g.beginPath(); g.arc(164, 252, 13, 0, 7); g.stroke(); g.lineWidth = 2.4; g.beginPath(); g.moveTo(157, 247); g.lineTo(171, 247); g.moveTo(164, 247); g.lineTo(164, 260); g.moveTo(158, 255); g.lineTo(170, 255); g.stroke();
  });
  at('table', (w, h) => {
    paper(w, h); round(18, 16, 112, 12, 3, '#39465c'); g.fillStyle = '#2e8fae'; g.fillRect(16, 42, 168, 22);
    for (let i = 0; i < 9; i++) { const y = 64 + i * 22; g.fillStyle = i % 2 ? '#e3e6ea' : '#f7f6f1'; g.fillRect(16, y, 168, 22); round(22, y + 8, 40 - (i * 7) % 15, 6, 3, '#77809a'); round(78, y + 8, 30 - (i * 5) % 11, 6, 3, '#a2a9b8'); g.fillStyle = i === 2 || i === 6 ? '#e2a21a' : '#4aa382'; g.beginPath(); g.arc(136, y + 11, 5.2, 0, 7); g.fill(); round(152, y + 8, 24, 6, 3, '#a2a9b8'); }
    [22, 78, 128, 152].forEach(x => round(x, 50, 24, 6, 3, '#e6f6fb'));
    g.strokeStyle = '#a9b0bb'; g.lineWidth = 1; g.strokeRect(16, 42, 168, 220); g.beginPath(); [70, 122, 146].forEach(x => { g.moveTo(x, 42); g.lineTo(x, 262); }); g.stroke();
  });
  at('chart', (w, h) => {
    paper(w, h); round(16, 14, 104, 11, 3, '#39465c');
    for (let i = 0; i < 4; i++) { g.fillStyle = '#c6cad0'; g.fillRect(22, 48 + i * 30, w - 40, 1.4); }
    [34, 52, 44, 70, 62, 88, 98].forEach((q, i) => round(34 + i * 31, 140 - q * 0.92, 18, q * 0.92, 2, i === 6 ? '#e2a21a' : '#3f86b8'));
    g.fillStyle = '#5c667a'; g.fillRect(22, 139, w - 40, 2);
  });

  /* 印: 顔（黒い頭巾に白い X）と種類の記号 */
  at('avatar', (w, h) => {
    g.fillStyle = lin(0, 0, 0, h, [[0, '#ffdf52'], [1, '#f0ae16']]); g.fillRect(0, 0, w, h);
    g.fillStyle = '#0c1018'; g.beginPath(); g.moveTo(8, 132); g.bezierCurveTo(12, 98, 38, 94, 46, 88); g.lineTo(82, 88); g.bezierCurveTo(90, 94, 116, 98, 120, 132); g.fill();
    g.beginPath(); g.ellipse(64, 54, 29, 37, 0, 0, 7); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 9; g.lineCap = 'round'; g.beginPath(); g.moveTo(49, 35); g.lineTo(79, 73); g.moveTo(79, 35); g.lineTo(49, 73); g.stroke();
  });
  const icon = (name, fn) => at(name, () => { g.fillStyle = '#0a1c3a'; g.strokeStyle = '#0a1c3a'; g.lineWidth = 6; g.lineJoin = g.lineCap = 'round'; fn(); });
  g.fillStyle = '#ffffff'; g.fillRect(896, 800, 128, 128);
  icon('play', () => { g.beginPath(); g.moveTo(22, 14); g.lineTo(50, 32); g.lineTo(22, 50); g.closePath(); g.fill(); });
  icon('photo', () => { g.strokeRect(10, 14, 44, 36); g.beginPath(); g.moveTo(12, 46); g.lineTo(27, 30); g.lineTo(37, 40); g.lineTo(43, 35); g.lineTo(52, 45); g.stroke(); g.beginPath(); g.arc(43, 24, 3.4, 0, 7); g.fill(); });
  icon('doc', () => { g.strokeRect(15, 8, 34, 48); g.beginPath(); [22, 32, 42].forEach(y => { g.moveTo(24, y); g.lineTo(40, y); }); g.stroke(); });
  at('moon', () => { g.fillStyle = '#ffd23c'; g.beginPath(); g.arc(32, 32, 24, 0, 7); g.fill(); g.fillStyle = '#ffffff'; g.beginPath(); g.arc(41, 26, 20, 0, 7); g.fill(); });
}

/** 大画面の地。夜の紺、方眼、左端の細い棚 */
function drawScreenBack(g, w, h) {
  const p = g.createLinearGradient(0, 0, w * 0.4, h); p.addColorStop(0, '#4a6c97'); p.addColorStop(0.55, '#34527c'); p.addColorStop(1, '#263d63');
  g.fillStyle = p; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(176,214,255,.17)';
  for (let y = 12; y < h; y += 16) for (let x = 12; x < w; x += 16) g.fillRect(x, y, 1.4, 1.4);
  g.fillStyle = 'rgba(8,20,46,.42)'; g.fillRect(0, 0, 34, h);
  for (let i = 0; i < 7; i++) { g.fillStyle = i === 1 ? 'rgba(255,208,70,.85)' : 'rgba(170,205,245,.34)'; g.beginPath(); g.roundRect(10, 16 + i * 26, 14, 14, 4); g.fill(); }
}

/** 床の回路。R=シアンの線 G=金の線 B=光が走る順番 */
function drawTraces(g, S) {
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  const X = x => (x - STAGE[0]) / STAGE[2] * S / 2 + S / 2, Z = z => (z - STAGE[1]) / STAGE[2] * S / 2 + S / 2;
  const shift = (pts, d) => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const n = (u, v) => { const dx = v[0] - u[0], dz = v[1] - u[1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l]; };
    const m = i ? n(a, p) : n(p, b), q = i < pts.length - 1 ? n(p, b) : m;
    const k = 1 + m[0] * q[0] + m[1] * q[1];
    return [p[0] + (m[0] + q[0]) / k * d, p[1] + (m[1] + q[1]) / k * d];
  });
  const trace = (pts, gold, t0) => {
    let run = 0; g.lineWidth = 2.2; g.lineCap = 'butt';
    const col = v => { const b = Math.round(Math.min(1, t0 + v * 0.42) * 255); return gold ? `rgb(0,255,${b})` : `rgb(255,0,${b})`; };
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(len / 0.02));
      for (let j = 0; j < n; j++) {
        const u = j / n, v = Math.min(1, (j + 1.15) / n); g.strokeStyle = col(run + len * u);
        g.beginPath(); g.moveTo(X(a[0] + (b[0] - a[0]) * u), Z(a[1] + (b[1] - a[1]) * u)); g.lineTo(X(a[0] + (b[0] - a[0]) * v), Z(a[1] + (b[1] - a[1]) * v)); g.stroke();
      }
      run += len;
    }
    [[pts[0], 0], [pts[pts.length - 1], run]].forEach(([p, v]) => { g.fillStyle = col(v); g.beginPath(); g.arc(X(p[0]), Z(p[1]), 5.2, 0, 7); g.fill(); g.fillStyle = '#000'; g.beginPath(); g.arc(X(p[0]), Z(p[1]), 2.1, 0, 7); g.fill(); });
  };
  const bundle = (pts, n, gap, gold, t0 = 0) => { for (let i = 0; i < n; i++) { const q = shift(pts, (i - (n - 1) / 2) * gap); q[q.length - 1] = [q[q.length - 1][0], q[q.length - 1][1]]; trace(q, gold === 2 ? i % 2 : gold, t0 + i * 0.03); } };
  g.save(); g.beginPath(); g.arc(S / 2, S / 2, S / 2 * 0.965, 0, 7); g.clip();
  bundle([[0.46, -0.60], [0.46, -0.28], [0.74, 0.00], [0.74, 0.62], [0.98, 0.86], [0.98, 1.3]], 5, 0.027, 0);
  bundle([[0.10, -0.60], [0.10, -0.42], [-0.36, -0.10], [-0.36, 0.30], [-0.62, 0.56], [-0.62, 1.2]], 4, 0.027, 2, 0.05);
  bundle([[-0.49, 0.40], [-0.80, 0.40], [-0.98, 0.22], [-1.3, 0.22]], 3, 0.027, 1, 0.1);
  bundle([[0.40, 0.42], [0.40, 0.80], [0.56, 0.96], [0.56, 1.4]], 3, 0.027, 1, 0.12);
  bundle([[-0.02, 0.36], [-0.02, 0.84], [0.14, 1.00], [0.14, 1.4]], 4, 0.027, 0, 0.1);
  bundle([[-0.20, 0.42], [-0.20, 0.92], [-0.30, 1.02], [-0.30, 1.4]], 2, 0.027, 1, 0.16);
  bundle([[0.92, -0.56], [1.12, -0.36], [1.12, 0.30], [1.7, 0.60]], 3, 0.027, 2, 0.05);
  bundle([[-0.10, -0.86], [-0.52, -0.86], [-0.76, -0.62], [-1.4, -0.62]], 3, 0.027, 0, 0.1);
  g.restore();
}

/* ================================================================ 場面 */
export default function make(kit) {
  const { THREE, ease, mix, clamp, keys } = kit;
  const group = kit.group();
  const rise = { value: 1 };         // 登場: 机がせり上がる
  const time = { value: 0 };
  const smooth = v => { v = clamp(v); return v * v * (3 - 2 * v); };

  /* ---------------------------------------------------------- 動かない物を 1 メッシュに */
  const back = kit.canvas(512, 288, drawScreenBack);
  const big = kit.bigScreen(back.tex);
  const solid = (() => {
    const b = kit.build();
    const [cx, cz, R] = STAGE;
    /* 台 */
    b.cyl(R, R + 0.015, 0.07, '#1a2438', { at: [cx, -0.039, cz], seg: 72, m: 'gloss' });
    b.torus(R + 0.006, 0.0055, '#8fdcff', { at: [cx, -0.012, cz], rot: [Math.PI / 2, 0, 0], seg: 96, rows: 5, m: 'lit', gain: 0.85 });
    /* 立ち机: 木の天板、細い 2 本の昇降脚 */
    const leg = '#8792a6', dark = '#39435a', rnd = seeded(31);
    b.box(1.12, 0.026, 0.45, '#3a2a1d', { at: [-0.05, DESK - 0.0138, 0.467], r: 0.007, m: 'gloss' });
    const tone = ['#59422e', '#4e3a28', '#614934', '#543e2b', '#483523'];
    for (let j = 0; j < 7; j++) for (let x = -0.602, i = 0; x < 0.500; i++) {   // 寄木: 長さをばらした細い板
      const w = Math.min(0.502 - x, i ? 0.30 + rnd() * 0.30 : 0.12 + rnd() * 0.34);
      b.box(w + 0.0008, 0.004, 0.0633, tone[Math.floor(rnd() * 5)], { at: [x + w / 2, DESK - 0.002, 0.467 + (j - 3) * 0.0625], m: 'gloss' }); x += w;
    }
    b.box(0.98, 0.034, 0.05, dark, { at: [-0.05, DESK - 0.043, 0.47], r: 0.006, m: 'metal' });
    b.box(0.96, 0.005, 0.006, '#8ff0ff', { at: [-0.05, DESK - 0.0285, 0.676], m: 'lit', gain: 0.62 });
    [-0.50, 0.40].forEach(x => {
      b.box(0.040, 0.52, 0.062, leg, { at: [x, 0.70, 0.47], r: 0.006, m: 'metal' });
      b.box(0.052, 0.50, 0.078, dark, { at: [x, 0.285, 0.47], r: 0.008, m: 'metal' });
      b.box(0.056, 0.008, 0.082, '#aab4c6', { at: [x, 0.537, 0.47], r: 0.003, m: 'metal' });
      b.box(0.066, 0.026, 0.46, leg, { at: [x, 0.019, 0.47], r: 0.010, m: 'metal' });
      b.box(0.09, 0.012, 0.36, dark, { at: [x, DESK - 0.032, 0.47], r: 0.004, m: 'metal' });
    });
    /* 机から床の回路へ降りる線 */
    b.pipe([[-0.44, DESK - 0.05, 0.50], [-0.455, 0.86, 0.525], [-0.452, 0.45, 0.530], [-0.47, 0.06, 0.55], [-0.47, 0.004, 0.62]], 0.0055, '#ffd04a', { steps: 22, seg: 6, m: 'gloss' });
    b.pipe([[-0.43, DESK - 0.05, 0.50], [-0.437, 0.84, 0.528], [-0.436, 0.42, 0.534], [-0.42, 0.06, 0.56], [-0.40, 0.004, 0.64]], 0.0055, '#2fc7dd', { steps: 22, seg: 6, m: 'gloss' });
    [[-0.47, 0.62], [-0.40, 0.64]].forEach(([x, z]) => b.cyl(0.013, 0.016, 0.012, '#5b6780', { at: [x, 0.006, z], seg: 12, m: 'metal' }));   // 床の差込口
    /* 作業マットとキーボード。盤の下から淡い光がもれ、キーが浮いて見える */
    b.box(0.50, 0.003, 0.225, '#1d2840', { at: [KEYS[0] + 0.005, DESK + 0.0015, 0.388], r: 0.0014 });
    const slope = 0.055, [kx, kz] = KEYS;
    b.box(0.338, 0.011, 0.124, '#77839a', { at: [kx, DESK + 0.0105, kz], rot: [slope, 0, 0], r: 0.004, m: 'metal' });
    b.box(0.326, 0.002, 0.112, '#49dcf2', { at: [kx, DESK + 0.0168, kz], rot: [slope, 0, 0], m: 'lit', gain: 0.55 });
    const rows = [15, 15, 14, 13, 9];
    rows.forEach((n, j) => {
      const z = (2 - j) * 0.0215, w = 0.3225 / n;
      for (let i = 0; i < n; i++) {
        let kw = w, x = -0.16125 + w * (i + 0.5);
        if (n === 9) { if (i > 4 && i < 8) continue; kw = i === 4 ? w * 4 : w; x = i === 4 ? -0.16125 + w * 6 : x; }
        const accent = (j === 0 && i === 0) || (j === 2 && i === n - 1), warm = i === 0 || i === n - 1;
        b.box(kw - 0.0035, 0.0065, 0.018, accent ? '#f0b41c' : warm ? '#38425a' : '#5a667e', { at: [kx + x, DESK + 0.0215 - z * -slope * -1, kz - z], rot: [slope, 0, 0] });
      }
    });
    /* 右手側: 小さな板状の記録装置と、黄色いカップ */
    b.box(0.095, 0.014, 0.060, '#2f3b52', { at: [0.335, DESK + 0.007, 0.36], rot: [0, -0.22, 0], r: 0.005, m: 'metal' });
    b.box(0.018, 0.002, 0.004, '#8ff0ff', { at: [0.312, DESK + 0.0145, 0.378], rot: [0, -0.22, 0], m: 'lit', gain: 0.7 });
    b.lathe([[0, 0.004], [0.030, 0.004], [0.0335, 0.012], [0.036, 0.078], [0.0385, 0.082], [0.0345, 0.082], [0.032, 0.070], [0, 0.068]], '#f0b41c', { at: [0.425, DESK, 0.53], seg: 26, m: 'gloss' });
    b.torus(0.022, 0.0055, '#f0b41c', { at: [0.468, DESK + 0.043, 0.545], rot: [0, -0.35, 0], seg: 18, rows: 6, m: 'gloss' });
    b.cyl(0.033, 0.033, 0.002, '#2a1608', { at: [0.425, DESK + 0.069, 0.53], seg: 20, m: 'gloss' });
    /* 回転台と、輪がすべる 2 本の柱 */
    const [mx, mz] = MODEL;
    b.cyl(0.128, 0.134, 0.016, '#38445e', { at: [mx, DESK + 0.008, mz], seg: 44, m: 'metal' });
    b.cyl(0.110, 0.112, 0.008, '#5d6a82', { at: [mx, DESK + 0.020, mz], seg: 44 });
    b.torus(0.1115, 0.0022, '#7deaff', { at: [mx, DESK + 0.0165, mz], rot: [Math.PI / 2, 0, 0], seg: 44, rows: 5, m: 'lit', gain: 0.8 });
    b.box(0.286, 0.392, 0.006, (x, y) => (y > DESK + 0.2 ? '#122544' : '#3a6a98'), { at: [mx - 0.057, DESK + 0.208, mz - 0.146], rot: [0, 0.22, 0], r: 0.0025, m: 'lit', gain: 0.62 });   // 背当て: 黒い模型の輪郭を立てる
    [-1, 1].forEach(s => {
      const a = 0.22, x = mx + Math.cos(a) * 0.142 * s, z = mz - Math.sin(a) * 0.142 * s;
      b.cyl(0.0042, 0.0042, 0.405, '#b9c4d6', { at: [x, DESK + 0.2025, z], seg: 8, m: 'metal' });
      b.box(0.022, 0.020, 0.022, '#39435a', { at: [x, DESK + 0.010, z], rot: [0, a, 0], r: 0.004, m: 'metal' });
      b.sphere(0.0072, '#ffc62e', { at: [x, DESK + 0.408, z], seg: 10, rows: 8, m: 'gloss' });
    });
    const parts = b.done();
    big.updateMatrix();
    const list = [], SURF = { matte: [0.82, 0, 0], gloss: [0.36, 0, 0], metal: [0.36, 0.72, 0], lit: [1, 0, 1] };
    const take = (mesh, m) => {
      const g = m ? mesh.geometry.applyMatrix4(m) : mesh.geometry, n = g.attributes.position.count;
      const s = new Float32Array(n * 3), v = SURF[mesh.name.slice(5)];
      for (let i = 0; i < n; i++) s.set(v, i * 3);
      g.setAttribute('surf', new THREE.BufferAttribute(s, 3)); list.push(g);
    };
    parts.children.forEach(m => take(m));
    big.children.slice().forEach(m => { if (m.name.indexOf('part.') === 0) { take(m, big.matrix); big.remove(m); } });
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    mat.onBeforeCompile = s => {
      s.uniforms.uRise = rise;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 surf; varying vec3 vSurf; uniform float uRise;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vSurf = surf;
          if (position.z > 0.2 && position.y > 0.001) {      /* 机: 脚の上段だけがせり上がる */
            float up = smoothstep(0.50, 0.56, position.y);
            transformed.y -= up * (1.0 - uRise) * 0.40 * (position.y > 0.90 ? 1.0 : 0.5 + 0.5 * (position.y - 0.44) / 0.52);
          }`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSurf;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 litColor = diffuseColor.rgb * vSurf.z; diffuseColor.rgb *= 1.0 - vSurf.z;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += litColor;');
    };
    const mesh = new THREE.Mesh(mergeGeometries(list, false), mat);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  })();
  group.add(big);

  /* ---------------------------------------------------------- 床: 暗い光沢と細い回路 */
  const traces = kit.canvas(1024, 1024, (g, w) => drawTraces(g, w));
  traces.tex.colorSpace = THREE.NoColorSpace;
  const grow = { value: 1 }, glare = { value: 1 }, page = { value: 1 };
  (() => {
    const mat = new THREE.MeshStandardMaterial({ color: '#0a0f1a', roughness: 0.30, metalness: 0.10 });
    const c = Math.cos(kit.SCREEN.yaw), s = Math.sin(kit.SCREEN.yaw), A = kit.SCREEN.at;
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, { uTrace: { value: traces.tex }, uTime: time, uGrow: grow, uGlare: glare, uPage: page });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vT; varying vec3 vL; varying vec3 vEye;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vT = uv; vL = vec3(position.x + ${STAGE[0].toFixed(3)}, 0.0, ${STAGE[1].toFixed(3)} - position.y);
          vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz; vEye = vec3(vEye.x + ${STAGE[0].toFixed(3)}, vEye.z, ${STAGE[1].toFixed(3)} - vEye.y);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          varying vec2 vT; varying vec3 vL; varying vec3 vEye; uniform sampler2D uTrace; uniform float uTime, uGrow, uGlare, uPage;`)
        .replace('#include <emissivemap_fragment>', `
          vec3 tr = texture2D(uTrace, vT).rgb;
          float line = max(tr.r, tr.g), ph = tr.b / max(0.35, line);
          float run = fract(uTime * 0.16 - ph * 0.9), pulse = exp(-run * 9.0) * smoothstep(0.0, 0.02, run);
          float shown = smoothstep(ph - 0.02, ph + 0.06, uGrow * 1.15);
          totalEmissiveRadiance += (vec3(0.05, 0.62, 0.78) * tr.r + vec3(0.95, 0.58, 0.08) * tr.g) * (0.26 + 0.85 * pulse) * shown;
          /* 磨いた床に映る大画面。鏡像をぼかした四角で近似する */
          vec3 ray = normalize(vL - vEye); ray.y = -ray.y;
          vec3 o = vL - vec3(${A[0].toFixed(3)}, ${A[1].toFixed(3)}, ${A[2].toFixed(3)});
          mat3 toS = mat3(${c.toFixed(4)}, 0.0, ${s.toFixed(4)}, 0.0, 1.0, 0.0, ${(-s).toFixed(4)}, 0.0, ${c.toFixed(4)});
          vec3 so = toS * o, sd = toS * ray;
          float hit = -so.z / sd.z; vec2 q = so.xy + sd.xy * hit;
          float soft = 0.05 + 0.16 * max(0.0, hit) * 0.6;
          float m = smoothstep(0.89 + soft, 0.89 - soft, abs(q.x)) * smoothstep(0.50 + soft, 0.50 - soft, abs(q.y)) * step(0.0, hit) * step(sd.z, 0.0);
          float inPage = smoothstep(0.58 + soft, 0.58 - soft, abs(q.x - 0.245)), sky = smoothstep(-0.02 - soft, -0.02 + soft, q.y) * smoothstep(0.345 + soft, 0.345 - soft, q.y);
          vec3 seen = mix(vec3(0.030, 0.066, 0.120), mix(vec3(0.016, 0.040, 0.080), vec3(0.150, 0.118, 0.070), sky), inPage * uPage);
          totalEmissiveRadiance += seen * m * uGlare;
          float d2 = length((vL.xz - vec2(0.50, -0.62)) * vec2(0.9, 1.5));
          totalEmissiveRadiance += vec3(0.011, 0.032, 0.062) * exp(-d2 * d2 * 2.6) * uGlare;`)
        .replace('#include <opaque_fragment>', `
          float near = length((vL.xz - vec2(0.05, -0.05)) * vec2(0.85, 1.0));
          outgoingLight = mix(outgoingLight, totalEmissiveRadiance, 0.66 * smoothstep(0.25, 1.15, near));   /* 足元だけ照らされ、縁は闇に沈む */
          #include <opaque_fragment>`);
    };
    const top = new THREE.Mesh(new THREE.CircleGeometry(STAGE[2], 72), mat);
    top.rotation.x = -Math.PI / 2;
    top.position.set(STAGE[0], -0.003, STAGE[1]);
    group.add(top);
  })();

  /* ---------------------------------------------------------- 大画面の部品（四角の束） */
  const atlas = kit.canvas(1024, 1024, drawAtlas);
  const ui = createSheet(kit, atlas.tex);
  ui.mesh.position.z = 0.004;
  big.add(ui.mesh);

  /* ---------------------------------------------------------- 小さな模型 */
  const model = createModel(kit);
  model.group.position.set(MODEL[0], DESK + 0.024, MODEL[1]);
  group.add(model.group);

  /* ---------------------------------------------------------- 打鍵 */
  const typing = createTyping(kit);
  const taps = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.115), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTap: { value: typing.live } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec2 vP; uniform vec3 uTap[6];
      void main(){ float a = 0.0; for (int i = 0; i < 6; i++) { vec2 d = (vP - uTap[i].xy) / vec2(0.020, 0.017); a += uTap[i].z * exp(-dot(d, d)); }
      gl_FragColor = vec4(vec3(0.40, 1.05, 1.15) * a, min(1.0, a));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }));
  taps.position.set(KEYS[0], DESK + 0.0262, KEYS[1]);
  taps.rotation.x = -Math.PI / 2 + 0.055;
  group.add(taps);

  /* ---------------------------------------------------------- 視線と手 */
  /*           胸yaw  胸pitch 頭yaw  頭pitch 頭roll */
  const LOOK = {
    desk:   [0.02, 0.04, 0.03, 0.09, 0.00],
    desk2:  [-0.03, 0.05, -0.06, 0.12, -0.02],
    glance: [0.16, 0.01, 0.40, 0.02, -0.03],
    screen: [0.27, -0.02, 0.30, -0.03, -0.05],
    model:  [-0.13, 0.04, -0.36, 0.10, 0.05],
  };
  const head = [[0, LOOK.screen], [0.55, LOOK.screen], [1.25, LOOK.model], [2.35, LOOK.model], [2.95, LOOK.desk], [3.9, LOOK.desk2], [4.75, LOOK.desk], [5.15, LOOK.glance], [5.95, LOOK.glance], [6.45, LOOK.desk2], [7.5, LOOK.desk], [8.15, LOOK.desk], [8.65, LOOK.screen], [L, LOOK.screen]];
  const chest = head.map(([t, v], i) => [i && i < head.length - 1 ? t + 0.10 : t, v]);
  const nod = [[0, 0], [1.50, 0], [1.68, -0.05], [1.92, 0.17], [2.12, 0.0], [2.30, 0.07], [2.55, 0], [L, 0]];
  const show = [[0, 1], [0.70, 1], [0.82, 1.02], [1.45, 0], [8.42, 0], [8.55, -0.05], [9.12, 1.03], [9.35, 1], [L, 1]];
  const A = { pos: [0, 0, 0], palm: [0, 0, 0], dir: [0, 0, 0] }, B = { pos: [0, 0, 0], palm: [0, 0, 0], dir: [0, 0, 0] };
  const oL = { palm: A.palm, dir: A.dir, pole: [0.75, -1, -0.45], curl: 0 }, oR = { palm: B.palm, dir: B.dir, pole: [-0.75, -1, -0.45], curl: 0 };
  const set3 = (o, x, y, z) => { o[0] = x; o[1] = y; o[2] = z; };

  return {
    group, yaw: -0.06, loop: L, helmet: false,
    frame: { box: [2.36, 2.24], at: [0.325, 0.93, 0], az: 0.17, el: 0.15 },
    wide: { box: [2.95, 2.32], at: [0.29, 0.95, 0], az: 0.17, el: 0.14 },
    pose(t, P) {
      const h = keys(t, head), c = keys(t, chest), n = keys(t, nod), g = keys(t, show), j = typing.at(t);
      const groove = j.beat;
      P.breathe(t * TURN / 0.85);                              // 呼吸も 1 周でちょうど戻す
      P.hips([0.012 * c[2] / 0.4, -0.004 - 0.004 * groove, 0], 0, c[0] * 0.45, 0);
      P.spine(c[1] + 0.012 * groove + n * 0.12, c[0], 0.02 * c[2]);
      P.head(h[2], h[3] + n + 0.018 * groove, h[4]);
      /* 左手: 打鍵 → 開いた手のひらで大画面を示す */
      const k = clamp(g, -0.1, 1.1), arc = Math.sin(Math.PI * clamp(g)) * 0.05, live = 1 - clamp(k);
      const drift = Math.sin(t * TURN * 3) * 0.008;
      set3(A.pos, mix(KEYS[0] + 0.090 + j.lx * live, 0.535, k), mix(DESK + 0.1455 - j.ly * live, 1.345 + drift, k) + arc, mix(0.234 + j.lz * live, 0.115, k) + arc * 0.8);
      set3(A.dir, mix(-0.06 + j.lt * live, 0.86, k), mix(-0.17 - j.ly * 1.8 * live, 0.42, k), mix(1, 0.10, k));
      set3(A.palm, mix(0.10 + j.lt * 0.8 * live, -0.20, k), mix(-1, 0.30, k), mix(-0.30, 1.0, k));
      oL.curl = mix(0.36 + j.lc * live, 0.10 + 0.02 * Math.sin(t * TURN * 4), clamp(k));
      P.arm('L', A.pos, oL);
      set3(B.pos, KEYS[0] - 0.090 + j.rx, DESK + 0.1535 - j.ry, 0.234 + j.rz);
      set3(B.dir, 0.06 + j.rt, -0.17 - j.ry * 1.8, 1);
      set3(B.palm, -0.10 + j.rt * 0.8, -1, -0.30);
      oR.curl = 0.36 + j.rc;
      P.arm('R', B.pos, oR);
    },
    update(t, k, dt, total) {
      const e = 1 - Math.pow(1 - clamp(k), 3);
      rise.value = e; grow.value = smooth(k * 1.05); glare.value = smooth(k * 1.4);
      time.value = total % 1000;
      typing.lights(t, k > 0.98 ? 1 : 0);
      taps.visible = k > 0.98;
      model.group.position.y = DESK + 0.024 - (1 - e) * 0.40;
      model.set(t);
      const s = (t - T0 + L) % L;
      page.value = s < 1 ? 1 - ease(s, 0.2, 0.8) : ease(s, 5.3, 6.1);
      drawPage(ui, s, t, smooth(k * 1.6), kit);
    },
  };
}

/* ================================================================ 打鍵の表
   1 周ぶんの打鍵を先に決め、手の位置を 1/60 秒ごとの表にしておく（継ぎ目なし・再現できる） */
function createTyping({ THREE }) {
  const r = seeded(404), N = L * 60, hits = { L: [], R: [] };
  const burst = (side, a, b, home) => {
    let t = a + r() * 0.08;
    while (t < b) {
      const n = 3 + Math.floor(r() * 6);                       // ひと息で打つ数
      for (let i = 0; i < n && t < b; i++) {
        hits[side].push({ t, x: home + (r() - 0.5) * 0.105, z: (Math.floor(r() * 3) - 1) * 0.0215, f: 0.82 + r() * 0.24 });
        t += 0.125 + r() * 0.085 + (r() > 0.86 ? 0.08 : 0);
      }
      t += 0.14 + r() * 0.26;                                  // 考える間
    }
  };
  burst('L', 2.95, 8.25, 0.102); burst('R', 2.85, L + 0.85, -0.102);
  hits.R.forEach(q => { q.t %= L; }); hits.R.sort((a, b) => a.t - b.t);
  const tab = {}; ['lx', 'ly', 'lz', 'lt', 'lc', 'rx', 'ry', 'rz', 'rt', 'rc', 'beat'].forEach(k => { tab[k] = new Float32Array(N + 1); });
  [['L', 'l', 0.102], ['R', 'r', -0.102]].forEach(([side, p, home]) => {
    const list = hits[side]; let x = 0, z = 0;
    for (let i = 0; i < N * 2; i++) {
      const t = (i % N) / 60; let next = list[0], gap = 9;
      for (const q of list) { const d = (q.t - t + L) % L; if (d < gap) { gap = d; next = q; } }
      const w = gap < 0.6 ? 1 : 0;                             // 次に打つ場所へ先に寄っておく
      x += ((next.x - home) * w - x) * 0.20; z += (next.z * w - z) * 0.20;
      let dip = 0;
      for (const q of list) {
        let d = t - q.t; if (d > L / 2) d -= L; if (d < -L / 2) d += L;
        if (d > -0.075 && d < 0.13) dip = Math.max(dip, q.f * (d < 0 ? Math.pow(1 + d / 0.075, 2) * 1.35 - 0.35 : Math.pow(1 - d / 0.13, 2)));
      }
      if (i < N) continue;
      const j = i - N;
      tab[p + 'x'][j] = x * 0.62; tab[p + 'z'][j] = -z * 0.8; tab[p + 'y'][j] = dip * 0.017; tab[p + 'c'][j] = dip * 0.12; tab[p + 't'][j] = x * 2.6;
      tab.beat[j] += dip * 0.5;
    }
    ['x', 'y', 'z', 't', 'c'].forEach(k => { tab[p + k][N] = tab[p + k][0]; });
  });
  /* 体に伝わる小さなゆれは、打鍵をならした物 */
  for (let i = 0, v = 0; i < N * 2; i++) { v += (tab.beat[i % N] - v) * 0.10; if (i >= N) tab.beat[i - N] = v; }
  tab.beat[N] = tab.beat[0];
  const out = {}, live = Array.from({ length: 6 }, () => new THREE.Vector3());
  const all = hits.L.concat(hits.R);
  return {
    live,
    at(t) {
      const f = Math.min(N - 1e-3, Math.max(0, t * 60)), i = Math.floor(f), k = f - i;
      for (const n in tab) out[n] = tab[n][i] + (tab[n][i + 1] - tab[n][i]) * k;
      return out;
    },
    /** いま光っているキー */
    lights(t, on) {
      let n = 0;
      for (const v of live) v.z = 0;
      if (!on) return;
      for (const q of all) { const d = (t - q.t + L) % L; if (d < 0.32 && n < 6) { const u = 1 - d / 0.32; live[n++].set(Math.round(q.x / 0.0215) * 0.0215, -q.z, u * u * 0.75); } }
    },
  };
}

/* ================================================================ 小さな DJ の模型
   切り口(uCut)より下が中身のある姿、上が線。色の境(uFin)より下が完成、上が粘土。 */
function createModel(kit) {
  const { THREE, keys, clamp, mix } = kit;
  const fig = kit.figure, S = fig.scale * 0.34 / 1.75, TOP = 1.76;
  const cut = { value: 9 }, fin = { value: 9 }, seam = { value: 0 };
  const group = kit.group(), spin = kit.group();
  spin.scale.setScalar(S);
  group.add(spin);

  const mat = fig.material.clone();
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uCut: cut, uFin: fin, uSeam: seam });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvY = position.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vY; uniform float uCut, uFin, uSeam;')
      .replace('#include <map_fragment>', `if (vY > uCut) discard;
        #include <map_fragment>
        float done = smoothstep(uFin + 0.012, uFin - 0.012, vY);
        diffuseColor.rgb = mix(vec3(0.30, 0.325, 0.36), diffuseColor.rgb * 3.2 + vec3(0.016, 0.021, 0.030), done);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.78, roughnessFactor, done);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(0.0, metalnessFactor * 0.75, done);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance *= done;
        float rim = pow(max(0.0, 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)))), 2.3);
        totalEmissiveRadiance += mix(vec3(0.0), vec3(0.17, 0.48, 0.60), done) * rim;
        totalEmissiveRadiance += (vec3(1.0, 0.70, 0.22) * exp(-abs(vY - uFin) * 34.0) + vec3(0.20, 0.85, 1.0) * exp(-abs(vY - uCut) * 34.0)) * uSeam;`);
  };
  mat.customProgramCacheKey = () => 'dev-model';
  const body = new THREE.Mesh(fig.geometry, mat);
  spin.add(body);

  /* 線の姿: 近い頂点をまとめて粗い網にし、三角形の辺だけを光らせる */
  const net = (() => {
    const pos = fig.geometry.attributes.position, idx = fig.geometry.index.array, C = 0.112, map = new Map(), id = new Uint32Array(pos.count), sum = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), key = Math.round(x / C) + '_' + Math.round(y / C) + '_' + Math.round(z / C);
      let k = map.get(key); if (k === undefined) { k = sum.length; map.set(key, k); sum.push([0, 0, 0, 0]); }
      id[i] = k; const s = sum[k]; s[0] += x; s[1] += y; s[2] += z; s[3]++;
    }
    const seen = new Set(), p = [], b = [];
    for (let t = 0; t < idx.length; t += 3) {
      const a = [id[idx[t]], id[idx[t + 1]], id[idx[t + 2]]];
      if (a[0] === a[1] || a[1] === a[2] || a[0] === a[2]) continue;
      const key = a.slice().sort((u, v) => u - v).join('_'); if (seen.has(key)) continue; seen.add(key);
      a.forEach((v, j) => { const s = sum[v]; p.push(s[0] / s[3], s[1] / s[3], s[2] / s[3]); b.push(j === 0 ? 1 : 0, j === 1 ? 1 : 0, j === 2 ? 1 : 0); });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('bary', new THREE.Float32BufferAttribute(b, 3));
    return new THREE.Mesh(g, new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { uCut: cut, uSeam: seam },
      vertexShader: 'attribute vec3 bary; varying vec3 vB, vW; varying float vY; void main(){ vB = bary; vY = position.y; vec4 m = modelViewMatrix * vec4(position, 1.0); vW = m.xyz; gl_Position = projectionMatrix * m; }',
      fragmentShader: `varying vec3 vB, vW; varying float vY; uniform float uCut, uSeam;
        void main(){ if (vY < uCut) discard;
          vec3 w = fwidth(vB), e = smoothstep(w * 0.25, w * 1.10, vB); float line = (1.0 - min(min(e.x, e.y), e.z)) * clamp(0.50 / (w.x + w.y + w.z), 0.26, 1.0);   /* 小さく映る時は線を薄くして面をつぶさない */
          vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); float f = 0.35 + 0.65 * abs(n.z);
          vec3 c = mix(vec3(0.010, 0.045, 0.085) * (0.6 + f), vec3(0.16, 0.74, 0.92) * (0.45 + 0.55 * f), line);
          c += vec3(0.20, 0.85, 1.0) * exp(-(vY - uCut) * 26.0) * uSeam * 0.6;
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
  })();
  spin.add(net);

  /* 柱をすべる輪 */
  const ring = (() => {
    const b = kit.build();
    b.torus(0.133, 0.0030, '#c9f7ff', { rot: [Math.PI / 2, 0, 0], seg: 56, rows: 5, m: 'lit', gain: 0.95 });
    [-1, 1].forEach(s => b.box(0.017, 0.018, 0.017, '#ffc62e', { at: [Math.cos(0.22) * 0.142 * s, 0, -Math.sin(0.22) * 0.142 * s], rot: [0, 0.22, 0], m: 'lit', gain: 0.62 }));
    return b.done();
  })();
  group.add(ring);

  /* 完成 →(輪が下りて)線 →(上がって)粘土 →(上がって)完成 */
  const cutKeys = [[0, 1], [3.05, 1], [3.95, 0], [5.2, 0], [7.0, 1], [L, 1]];
  const finKeys = [[0, 0.46], [1.45, 1], [L, 1]];
  const ringKeys = [[0, 0.46], [1.45, 1], [3.05, 1], [3.95, 0], [5.2, 0], [7.0, 1], [7.4, 1], [8.3, 0], [8.75, 0], [L, 0.46]];
  const turn = [[0, -0.30], [1.35, 0], [2.7, 0], [6.6, Math.PI * 1.15], [L, Math.PI * 2 - 0.30]];
  const edge = v => { const u = clamp(Math.min(v, 1 - v) * 18); return u * u * (3 - 2 * u); };   // 境目の光は端で消える
  return {
    group,
    set(t) {
      const c = keys(t, cutKeys);
      const f = t < 3.95 ? keys(t, finKeys) : t < 8.75 ? 0 : keys(t, [[8.75, 0], [L, 0.46]]);
      cut.value = c > 0.999 ? 9 : mix(-0.03, TOP, c);
      fin.value = f > 0.999 ? 9 : f < 0.001 ? -9 : mix(-0.03, TOP, f);
      seam.value = 0.55 * Math.max(edge(c), edge(f));
      body.visible = c > 0.001; net.visible = c < 0.999;
      ring.position.y = clamp(mix(-0.03, TOP, keys(t, ringKeys)) * S, 0.006, 0.372);
      spin.rotation.y = 0.20 + keys(t, turn);
    },
  };
}

/* ================================================================ 四角の束
   put() で並べた順に重なる。長さの単位は m、原点は画面の中央 */
const KIND = { fill: 0, image: 1, stroke: 2, shadow: 3, ring: 4, check: 5, cross: 6, fade: 7, glow: 8 };
function createSheet({ THREE, SCREEN }, map) {
  const MAX = 150, names = ['aRect', 'aPose', 'aCol', 'aUv', 'aFx'];
  const geo = new THREE.InstancedBufferGeometry(), plane = new THREE.PlaneGeometry(1, 1);
  geo.index = plane.index; geo.setAttribute('position', plane.attributes.position);
  const at = names.map(n => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(n, a); return a; });
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uMap: { value: map }, uHalf: { value: new THREE.Vector2(SCREEN.w / 2, SCREEN.h / 2) } },
    vertexShader: `attribute vec4 aRect, aPose, aCol, aUv, aFx; varying vec2 vP, vH, vS; varying vec4 vC, vUv4, vFx; varying vec2 vK;
      void main(){ vH = aRect.zw * 0.5; float pad = abs(aPose.z - 3.0) < 0.5 ? aFx.z : 0.005; vec2 q = position.xy * 2.0 * (vH + pad);
        float c = cos(aPose.y), s = sin(aPose.y); vec2 p = aRect.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
        vP = q; vS = p; vC = aCol; vUv4 = aUv; vFx = aFx; vK = vec2(aPose.z, aPose.w);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, aPose.x, 1.0); }`,
    fragmentShader: `uniform sampler2D uMap; uniform vec2 uHalf; varying vec2 vP, vH, vS; varying vec4 vC, vUv4, vFx; varying vec2 vK;
      float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
      float seg(vec2 p, vec2 a, vec2 b){ vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
      void main(){
        vec2 w = fwidth(vP); float aa = max(w.x, w.y) * 0.7, k = vK.x;
        vec2 n = vP / vH;
        vec3 tex = texture2D(uMap, vUv4.xy + (clamp(n, -1.0, 1.0) * 0.5 + 0.5) * vUv4.zw, -0.5).rgb;
        float d = box(vP, vH, min(vK.y, min(vH.x, vH.y))), in0 = 1.0 - smoothstep(-aa, aa, d);
        vec3 c = vC.rgb; float a = vC.a;
        if (k < 0.5) a *= in0;
        else if (k < 1.5) {
          /* 画像: x が p を越えた所は青一色の下絵。境目に細い光。一定値 1.0 も補間で 1 をわずかに下回るので 0.9999 で比べる */
          float lum = dot(tex, vec3(0.30, 0.59, 0.11)), x = n.x * 0.5 + 0.5, on = vFx.x >= 0.9999 ? 1.0 : smoothstep(vFx.x + 0.02, vFx.x - 0.02, x);
          c *= mix(mix(vec3(0.020, 0.070, 0.175), vec3(0.16, 0.42, 0.72), lum), tex, on);
          if (vFx.x > 0.0 && vFx.x < 0.9999) c += vec3(0.35, 0.80, 0.95) * exp(-abs(x - vFx.x) * 46.0) * 0.8;
          a *= in0;
        }
        else if (k < 2.5) { a *= 1.0 - smoothstep(vFx.z * 0.5 - aa, vFx.z * 0.5 + aa, abs(d + vFx.z * 0.5)); a *= step((n.x + 1.0 + 1.0 - n.y) * 0.25, vFx.x); }
        else if (k < 3.5) { float s = 1.0 - smoothstep(-vFx.z, vFx.z, d); a *= s * s; }
        else if (k < 4.5) { float r = length(vP); a *= 1.0 - smoothstep(vFx.z * 0.5 - aa, vFx.z * 0.5 + aa, abs(r - vH.x + vFx.z * 0.5)); a *= step(fract(atan(vP.x, vP.y) / 6.2832 + 1.0), vFx.x); }
        else if (k < 5.5) {
          vec2 A = vec2(-0.44, -0.02), B = vec2(-0.12, -0.34), C = vec2(0.46, 0.34); float p1 = min(1.0, vFx.x / 0.36), p2 = clamp((vFx.x - 0.36) / 0.64, 0.0, 1.0);
          float q = seg(n, A, mix(A, B, p1 + 1e-3)); if (p2 > 0.0) q = min(q, seg(n, B, mix(B, C, p2)));
          a *= (1.0 - smoothstep(vFx.z - aa / vH.x, vFx.z + aa / vH.x, q)) * step(0.001, vFx.x);
        }
        else if (k < 6.5) { vec2 u = normalize(vec2(vH.y, vH.x)); float q = min(abs(dot(vP, vec2(u.x, u.y))), abs(dot(vP, vec2(u.x, -u.y)))); a *= in0 * (1.0 - smoothstep(vFx.z * 0.5 - aa, vFx.z * 0.5 + aa, q)) * step(abs(n.x), vFx.x); }
        else if (k < 7.5) a *= in0 * smoothstep(vFx.y, vFx.x, n.x * 0.5 + 0.5);
        else { float r = max(0.0, 1.0 - length(n)); a *= r * r; }
        if (vFx.w < 0.5) a *= 1.0 - smoothstep(-aa, aa, box(vS, uHalf, 0.004));
        if (a < 0.003) discard;
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  let n = 0;
  const page = { x: 0, y: 0, s: 1, a: 1, cx: 0, cy: 0 };   // ページごと動かす時の変形（cx, cy まわり）
  let shown = 1;                                           // 登場の濃さ。全部に掛かる
  const arr = at.map(a => a.array);
  return {
    mesh, page,
    begin(cx, cy, k) { n = 0; page.x = page.y = 0; page.s = page.a = 1; page.cx = cx; page.cy = cy; shown = k; },
    /** 種類, 中心 x y, 大きさ w h, 色[r,g,b], 不透明度, 角丸, 手前への浮き, 傾き, 進み具合 p, 補助 q, 線の太さ, 画面の外にも描く, 絵の範囲 */
    put(kind, x, y, w, h, col, a, r = 0, z = 0, rot = 0, p = 1, q = 0, sw = 0, free = 0, uv = null) {
      a *= page.a * shown;
      if (a < 0.004 || w <= 0.0002 || h <= 0.0002 || n >= MAX) return;
      const i = n++ * 4, s = page.s, R = arr[0], P = arr[1], C = arr[2], U = arr[3], F = arr[4];
      R[i] = page.cx + (x - page.cx) * s + page.x; R[i + 1] = page.cy + (y - page.cy) * s + page.y; R[i + 2] = w * s; R[i + 3] = h * s;
      P[i] = z; P[i + 1] = rot; P[i + 2] = kind; P[i + 3] = r * s;
      C[i] = col[0]; C[i + 1] = col[1]; C[i + 2] = col[2]; C[i + 3] = a;
      if (uv) { U[i] = uv[0]; U[i + 1] = uv[1]; U[i + 2] = uv[2]; U[i + 3] = uv[3]; } else U[i] = U[i + 1] = U[i + 2] = U[i + 3] = 0;
      F[i] = p; F[i + 1] = q; F[i + 2] = kind === KIND.check ? sw : sw * s; F[i + 3] = free;
    },
    end() { geo.instanceCount = n; at.forEach(a => { a.needsUpdate = true; }); },
  };
}

/* ================================================================ 大画面の 1 周
   s は 1 周の経過秒。0 古いページが去る → 集まる → 3 列 → 骨組み → 色 → 確認印 */
const lin = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); };
const C = Object.fromEntries(Object.entries({
  black: '#020610', panel: '#22395a', panel2: '#314d75', lane: '#1b2d4a', line: '#6fc4ea', ghost: '#5b82b8', white: '#dfeaf8', soft: '#9db8dc', cyan: '#2fd0e6', yellow: '#ffd21f', gold: '#f0a91c', coral: '#ff8a6a', navy: '#0a1c3a', one: '#ffffff', chrome: '#15243c',
}).map(([k, v]) => [k, lin(v)]));
const TAG = [C.cyan, C.yellow, C.coral];
const PAGE = { x: 0.245, y: 0, w: 1.16, h: 0.90 };
/* 名前 / 種類(映像0 写真1 書類2) / ばらばらの時 [x,y,傾き,大きさ] / 列の中 [x,y,w,h] / ページの中 [x,y,w,h] / 消えて文字になる */
const LANE = [-0.165, 0.235, 0.635];
const PACK = x => -0.212 + (x - LANE[1]) * 0.41, PK = 0.47, PY = 0.70;   // 骨組みと線で結ぶ間、列を左へ寄せて縮める
const ITEMS = [
  ['aerial', 0, [-0.02, 0.23, -0.07, 1.10], [LANE[0], 0.205, 0.315, 0.200], [0.245, 0.1625, 1.16, 0.365], 0],
  ['report', 2, [0.42, 0.26, 0.10, 1.00], [LANE[2] - 0.083, 0.195, 0.152, 0.213], [-0.12, 0.225, 0.44, 0.05], 1],
  ['sewer', 0, [0.30, -0.02, 0.05, 1.18], [LANE[0], -0.035, 0.315, 0.200], [-0.13, -0.130, 0.345, 0.155], 0],
  ['site', 1, [0.70, 0.12, -0.09, 1.06], [LANE[1], 0.205, 0.315, 0.200], [0.245, -0.130, 0.345, 0.155], 0],
  ['plan', 2, [-0.10, -0.17, 0.09, 0.98], [LANE[2], -0.050, 0.315, 0.205], [0.62, -0.130, 0.345, 0.155], 0],
  ['manhole', 1, [0.12, -0.33, -0.06, 0.90], [LANE[1], -0.035, 0.315, 0.200], [-0.178, -0.402, 0.096, 0.056], 0],
  ['table', 2, [0.58, -0.25, -0.11, 0.98], [LANE[2] + 0.083, 0.195, 0.152, 0.213], [-0.13, -0.27, 0.30, 0.03], 1],
  ['crack', 0, [0.36, 0.40, -0.03, 0.72], [LANE[0], -0.275, 0.315, 0.200], [-0.285, -0.402, 0.096, 0.056], 0],
  ['dog', 1, [0.80, -0.36, 0.08, 0.84], [LANE[1], -0.275, 0.315, 0.200], [-0.071, -0.402, 0.096, 0.056], 0],
  ['chart', 2, [0.02, 0.41, 0.06, 0.70], [LANE[2], -0.285, 0.300, 0.190], [0.62, -0.27, 0.30, 0.03], 1],
];
const RIDING = 0.92, RIDE = i => 4.06 + i * 0.062, BEND = i => 0.022 + ((i * 3) % 5) * 0.0125;   // 線に乗って運ぶ時間・出発・曲がり角
const cov = [0, 0, 0, 0], cx = [0, 0, 0];
function cover(name, w, h, zoom = 1, px = 0.5, py = 0.5) {   // 枠の縦横比に合わせて切り抜く
  const [X, Y, W, H] = ATLAS[name], k = w / h, a = W / H;
  let u = W - 5, v = H - 5; if (k > a) v = u / k; else u = v * k;
  u *= zoom; v *= zoom;
  cov[0] = (X + 2.5 + (W - 5 - u) * px) / 1024; cov[2] = u / 1024;
  cov[3] = v / 1024; cov[1] = 1 - (Y + 2.5 + (H - 5 - v) * py + v) / 1024;
  return cov;
}
const blend = (a, b, k) => { cx[0] = a[0] + (b[0] - a[0]) * k; cx[1] = a[1] + (b[1] - a[1]) * k; cx[2] = a[2] + (b[2] - a[2]) * k; return cx; };

function drawPage(ui, s, t, on, kit) {
  const { ease, mix, clamp } = kit, K = KIND, put = ui.put;
  const out3 = (a, b) => 1 - Math.pow(1 - clamp((s - a) / (b - a)), 3);
  const back = (a, b) => { const v = clamp((s - a) / (b - a)); if (v <= 0) return 0; const u = v - 1; return 1 + 2.4 * u * u * u + 1.4 * u * u; };   // 少し行き過ぎて戻る
  ui.begin(PAGE.x, PAGE.y, on);

  const old = s < 0.95;                                       // まだ前のページが残っている
  const leave = old ? ease(s, 0.0, 0.85) : 0;
  const Q = old ? 9 : s;                                      // 前のページは「全部できた」状態で描く
  const at = (a, b) => ease(Q, a, b);

  /* ---- 3 列の棚 ---- */
  const lanes = ease(s, 2.15, 2.75) * (1 - ease(s, 4.45, 4.85)), pack = ease(s, 3.10, 3.68), size = old ? 1 : mix(0.64, 1, ease(s, 4.78, 5.45)), side = old ? 0 : mix(0.210, 0, ease(s, 4.78, 5.45));
  for (let i = 0; i < 3; i++) {
    const a = lanes * ease(s, 2.15 + i * 0.12, 2.6 + i * 0.12), x = mix(LANE[i], PACK(LANE[i]), pack), w = mix(0.372, 0.158, pack), h = mix(0.93, 0.62, pack);
    put(K.fill, x, 0, w, h, C.lane, 0.62 * a, 0.016);
    put(K.stroke, x, 0, w, h, TAG[i], 0.45 * a, 0.016, 0, 0, 1, 0, 0.0035);
  }

  /* ---- ページの土台 ---- */
  const frame = at(3.25, 3.75), draw = old ? 1.01 : ease(s, 3.25, 4.0) * 1.02, tone = at(5.30, 6.0);
  const P = ui.page;
  P.x = side; P.y = 0.55 * leave * leave; P.s = size - 0.10 * leave; P.a = 1 - ease(s, 0.35, 0.85) * (old ? 1 : 0);
  put(K.shadow, PAGE.x + 0.012, PAGE.y - 0.018, PAGE.w, PAGE.h, C.black, 0.62 * frame, 0.02, 0, 0, 1, 0, 0.055);
  put(K.fill, PAGE.x, PAGE.y, PAGE.w, PAGE.h, blend(C.lane, C.panel, tone), 0.94 * frame, 0.018);
  put(K.fill, PAGE.x, 0.4275, PAGE.w, 0.045, C.chrome, frame, 0.018);
  put(K.fill, PAGE.x, 0.4125, PAGE.w, 0.015, C.chrome, frame);
  for (let i = 0; i < 3; i++) put(K.fill, -0.302 + i * 0.027, 0.4275, 0.015, 0.015, blend(C.ghost, TAG[2 - i], tone), frame, 0.008);
  put(K.fill, PAGE.x, 0.4275, 0.42 * at(3.45, 3.9), 0.021, C.panel2, frame, 0.011);
  P.a = old ? P.a : 1;
  /* 骨組みの枠と、ばつ印の仮置き */
  const bone = old ? 0 : ease(s, 3.35, 3.75) * (1 - ease(s, 5.5, 6.3));
  put(K.stroke, PAGE.x, PAGE.y, PAGE.w, PAGE.h, C.line, old ? 0.35 : 0.35 + 0.65 * bone, 0.018, 0, 0, draw, 0, 0.005);
  for (let i = 0; i < 4 && !old; i++) {
    const S = ITEMS[[0, 2, 3, 4][i]][4], p = ease(s, 3.40 + i * 0.08, 3.95 + i * 0.08) * 1.02;
    put(K.stroke, S[0], S[1], S[2] - 0.004, S[3] - 0.004, C.line, 0.85 * bone, 0.010, 0, 0, p, 0, 0.0042);
    put(K.cross, S[0], S[1], S[2] - 0.004, S[3] - 0.004, C.line, 0.40 * bone, 0.010, 0, 0, p, 0, 0.003);
  }
  /* カードの台紙 */
  for (let i = 0; i < 3; i++) put(K.fill, PAGE.x + (i - 1) * 0.375, -0.190, 0.345, 0.275, C.panel2, at(4.4 + i * 0.1, 5.0 + i * 0.1) * 0.95, 0.012);

  /* ---- 線: 列の中の位置 → ページの置き場所 ---- */
  P.x = P.y = 0; P.s = 1;
  if (!old) for (let i = 0; i < ITEMS.length; i++) {
    const [, kind, , a, b] = ITEMS[i], g0 = 3.55 + i * 0.03, p = ease(s, g0, g0 + 0.55), fade = 1 - ease(s, RIDE(i) + RIDING * 0.62, RIDE(i) + RIDING * 0.95);
    if (p <= 0 || fade <= 0) continue;
    /* 素材 → 途中の束 → 置き場所。基板の配線のように直角に曲がる */
    const x0 = PACK(a[0]) + a[2] * PK / 2, y0 = a[1] * PY, x1 = BEND(i), y1 = b[1] * size, x2 = PAGE.x + (b[0] - b[2] / 2 - PAGE.x) * size + side + 0.012;
    const l1 = x1 - x0, l2 = Math.abs(y1 - y0), l3 = x2 - x1, run = p * (l1 + l2 + l3), h1 = Math.min(run, l1), v = clamp(run - l1, 0, l2), h2 = clamp(run - l1 - l2, 0, l3), al = fade, d = Math.sign(y1 - y0), c = TAG[kind];
    put(K.fill, x0 + h1 / 2, y0, h1, 0.0048, c, al, 0, 0.010);
    put(K.fill, x1, y0 + d * v / 2, 0.0048, v + 0.0048, c, al, 0, 0.010);
    put(K.fill, x1 + h2 / 2, y1, h2, 0.0048, c, al, 0, 0.010);
    put(K.fill, x0, y0, 0.015, 0.015, c, al, 0.0075, 0.011);
    put(K.fill, h2 > 0 ? x1 + h2 : v > 0 ? x1 : x0 + h1, h2 > 0 ? y1 : y0 + d * v, 0.019, 0.019, C.white, al, 0.0095, 0.012);
  }

  /* ---- 素材 ---- */
  P.x = side; P.y = 0.55 * leave * leave; P.s = size - 0.10 * leave; P.a = old ? 1 - ease(s, 0.35, 0.85) : 1;
  for (let i = 0; i < ITEMS.length; i++) {
    const [name, kind, , , slot, text] = ITEMS[i];
    if (!text && (old || s >= RIDE(i) + RIDING)) {      // 前のページか、置き場所に収まった後
      const q = [0, 0, 1, 2, 3, 0, 0, 1, 2, 0][i], hero = i === 0;   // 色が付く順番
      const p = old ? 1 : hero ? ease(s, 5.30, 6.05) * 1.04 : i < 5 ? ease(s, 5.55 + q * 0.15, 6.10 + q * 0.15) * 1.04 : ease(s, 6.1 + q * 0.09, 6.5 + q * 0.09) * 1.04;
      const live = kind === 0 ? 0.90 + 0.10 * Math.cos((t + i) * Math.PI * 2 / L) : 0.96;
      put(K.image, slot[0], slot[1], slot[2], slot[3], C.one, old ? 1 : 0.55 + 0.45 * clamp(p * 1.5), hero ? 0 : 0.010, 0, 0, p, 0, 0, 0, cover(name, slot[2], slot[3], live, 0.5, hero ? 0.62 : 0.5));
    }
  }
  P.x = P.y = 0; P.s = 1; P.a = 1;
  for (let i = 0; i < ITEMS.length; i++) {
    const [name, kind, free, col, slot, text] = ITEMS[i];
    const t0 = 0.12 + i * 0.145, t2 = 2.30 + kind * 0.14 + (i % 3) * 0.05, t3 = RIDE(i);
    if (s < t0 || s >= t3 + RIDING) continue;
    const e1 = out3(t0, t0 + 1.25), e2 = ease(s, t2, t2 + 0.62), e3 = ease(s, t3, t3 + RIDING);
    const wave = (1 - e2) * e1;
    let x = mix(-1.42 - (i % 3) * 0.06, free[0] + Math.sin(s * 1.3 + i * 2) * 0.012 * wave, e1), y = mix(free[1] * 0.45 + 0.20, free[1] + Math.cos(s * 1.1 + i) * 0.010 * wave, e1);
    let w = col[2] * free[3], h = col[3] * free[3], z = mix(0.30, 0.055 + (i % 4) * 0.012, e1), r = mix(free[2] * 3.2, free[2], e1);
    x = mix(x, col[0], e2); y = mix(y, col[1], e2); w = mix(w, col[2], e2); h = mix(h, col[3], e2); z = mix(z, 0.016, e2); r *= 1 - e2;
    x = mix(x, PACK(col[0]), pack); y = mix(y, col[1] * PY, pack); w = mix(w, col[2] * PK, pack); h = mix(h, col[3] * PK, pack);
    if (e3 > 0) {                                             // 小さな札に縮み、配線の上を走り、置き場所で広がる
      const x1 = BEND(i), x2 = PAGE.x + (slot[0] - PAGE.x) * size + side, y2 = slot[1] * size, l1 = x1 - x, l2 = Math.abs(y2 - y), l3 = x2 - x1;
      const go = ease(e3, 0.10, 0.86) * (Math.abs(l1) + l2 + Math.abs(l3)), a1 = Math.min(go, Math.abs(l1)), a2 = clamp(go - Math.abs(l1), 0, l2), a3 = clamp(go - Math.abs(l1) - l2, 0, Math.abs(l3));
      x += Math.sign(l1) * a1 + Math.sign(l3) * a3; y += Math.sign(y2 - y) * a2;
      const small = ease(e3, 0.02, 0.24), open = ease(e3, i ? 0.72 : 0.60, 1), ch = 0.058, cw = ch * Math.min(1.6, w / h);
      w = mix(mix(w, cw, small), slot[2] * size, open); h = mix(mix(h, ch, small), slot[3] * size, open); z = mix(z, 0.001, open) + small * (1 - open) * 0.012;
    }
    const sc = 0.72 + 0.28 * e1; w *= sc; h *= sc;
    const a = ease(s, t0, t0 + 0.28) * (text ? 1 - ease(e3, 0.64, 0.80) : 1);
    put(K.shadow, x + z * 0.35, y - z * 0.55 - 0.006, w, h, C.black, 0.60 * a * (1 - e3 * 0.7), 0.012, z * 0.3, r, 1, 0, 0.012 + z * 0.5);
    /* 種類ごとの縁: 映像は黒い枠、写真は白い縁、書類は紙のまま */
    const m = (1 - e3) * (1 - pack * 0.45) * (kind === 2 ? 0 : kind === 1 ? 0.016 : 0.012);
    if (m > 0.0005) put(K.fill, x, y, w + m, h + m, kind === 1 ? C.white : C.navy, a, 0.008, z, r, 1, 0, 0, 1);
    const live = kind === 0 ? 0.90 + 0.10 * Math.cos((t + i) * Math.PI * 2 / L) : 0.97;
    put(K.image, x, y, w, h, C.one, a * mix(1, text ? 1 : 0.55, ease(e3, 0.8, 1)), kind === 2 ? 0.003 : 0.006, z, r, text ? 1 : 1.04 * (1 - ease(e3, 0.66, 0.98)), 0, 0, 1, cover(name, w, h, live, 0.5, i === 0 ? mix(0.5, 0.62, e3) : 0.5));
    if (kind === 0) {                                         // 再生の帯
      const b = a * (1 - ease(e3, 0, 0.4)), k = (s * 0.21 + i * 0.3) % 1;
      const co = Math.cos(r), si = Math.sin(r), by = -h / 2 + 0.014, L0 = w * 0.86;
      put(K.fill, x - si * by, y + co * by, L0, 0.0055, C.soft, b * 0.7, 0.003, z, r, 1, 0, 0, 1);
      const ox = -L0 / 2 + L0 * k / 2; put(K.fill, x + co * ox - si * by, y + si * ox + co * by, L0 * k, 0.0055, C.cyan, b, 0.003, z, r, 1, 0, 0, 1);
    }
    /* 仕分けの札: 走査の光が通った後に付く */
    const tg = ease(s, t2 + 0.05, t2 + 0.35) * (1 - ease(e3, 0, 0.35));
    if (tg > 0) {
      put(K.stroke, x, y, w + 0.018 - pack * 0.006, h + 0.018 - pack * 0.006, TAG[kind], tg, 0.010, z + 0.001, r, 1.01, 0, 0.0050 - pack * 0.0012);
      const S = (0.052 - pack * 0.022) * back(t2 + 0.05, t2 + 0.40);
      put(K.image, x - w / 2 + 0.012, y + h / 2 - 0.010, S, S, TAG[kind], tg, 0.012, z + 0.002, 0, 1, 0, 0, 0, cover(['play', 'photo', 'doc'][kind], 1, 1));
    }
  }
  /* 仕分けの走査光 */
  const scan = ease(s, 2.12, 2.95), sa = Math.sin(Math.PI * scan);
  if (sa > 0.01) { const x = mix(-0.55, 0.92, scan); put(K.fade, x - 0.11, 0, 0.22, 1.0, C.cyan, 0.30 * sa, 0, 0.07, 0, 1, 0, 0); put(K.fill, x, 0, 0.007, 1.0, C.white, 0.85 * sa, 0, 0.07); }

  /* ---- ページの中身（文字は線の帯） ---- */
  P.x = side; P.y = 0.55 * leave * leave; P.s = size - 0.10 * leave; P.a = old ? 1 - ease(s, 0.35, 0.85) : 1;
  const bar = (x, y, w, h, c, a0, c0, r = h * 0.35) => {      // 左から伸びて、後で色が付く
    const g = at(a0, a0 + 0.40), k = at(c0 + 0.32, c0 + 0.72);
    if (g > 0) put(K.fill, x + w * g / 2, y, w * g, h, blend(C.ghost, c, k), 0.55 + 0.45 * k, r);
  };
  const hero = at(5.35, 6.05);
  put(K.fade, -0.045, 0.1625, 0.58, 0.365, C.navy, 0.88 * hero, 0, 0, 0, 0.10, 1.0);
  /* 上の帯 */
  const logo = at(4.15, 4.5);
  put(K.fill, -0.296, 0.375, 0.030, 0.030, blend(C.ghost, C.yellow, tone), logo, 0.015);
  put(K.fill, -0.290, 0.379, 0.024, 0.024, blend(C.lane, C.panel, tone), logo * 0.98, 0.012);
  bar(-0.262, 0.375, 0.115, 0.012, C.white, 4.2, 5.0);
  [0.34, 0.45, 0.56].forEach((x, i) => bar(x, 0.375, 0.070, 0.009, C.soft, 4.25 + i * 0.05, 5.1));
  bar(0.690, 0.375, 0.105, 0.030, C.cyan, 4.45, 5.2, 0.015);
  /* 見出し・説明・ボタン */
  bar(-0.285, 0.262, 0.50, 0.027, C.white, 4.40, 5.35); bar(-0.285, 0.210, 0.36, 0.027, C.white, 4.50, 5.45);
  bar(-0.285, 0.162, 0.40, 0.011, C.soft, 4.62, 5.55); bar(-0.285, 0.140, 0.33, 0.011, C.soft, 4.68, 5.60);
  bar(-0.285, 0.070, 0.190, 0.056, C.yellow, 4.75, 5.75, 0.028);
  const cta = at(6.15, 6.45); put(K.fill, -0.203, 0.070, 0.090, 0.012, C.navy, cta, 0.005); put(K.fill, -0.134, 0.070, 0.014, 0.014, C.navy, cta, 0.007);
  put(K.stroke, 0.010, 0.070, 0.165, 0.056, blend(C.ghost, C.white, at(6.1, 6.5)), at(4.85, 5.2) * 0.9, 0.028, 0, 0, 1.01, 0, 0.005); bar(-0.032, 0.070, 0.084, 0.010, C.white, 5.0, 5.85);
  /* カードの中 */
  for (let i = 0; i < 3; i++) {
    const x = PAGE.x + (i - 1) * 0.375 - 0.155, d = i * 0.12;
    bar(x, -0.236, 0.060, 0.014, TAG[i], 4.70 + d, 5.55 + d, 0.007);
    bar(x, -0.268, [0.27, 0.23, 0.29][i], 0.016, C.white, 4.75 + d, 5.60 + d); bar(x, -0.297, [0.30, 0.31, 0.25][i], 0.009, C.soft, 4.8 + d, 5.65 + d);
    if (i === 0) { const p = at(6.2, 6.55); put(K.fill, x + 0.155, -0.130, 0.066 * p, 0.066 * p, C.white, 0.92 * p, 0.033); put(K.image, x + 0.157, -0.130, 0.040 * p, 0.040 * p, C.one, p, 0.012, 0, 0, 1, 0, 0, 0, cover('play', 1, 1)); }
  }
  /* 下の帯 */
  bar(0.03, -0.388, 0.34, 0.010, C.soft, 5.0, 5.95); bar(0.03, -0.413, 0.22, 0.010, C.soft, 5.05, 6.0);

  /* ---- 人の確認: 顔の印 → 輪 → チェック ---- */
  const X = 0.690, Y = -0.335, face = old ? 1 : back(6.45, 6.88), disc = old ? 1 : back(6.76, 7.18), ck = old ? 1 : ease(s, 7.02, 7.38), lap = old ? 1.01 : ease(s, 6.74, 7.28) * 1.01;
  if (face > 0) {
    const fx = X - 0.150;
    put(K.shadow, fx + 0.006, Y - 0.014, 0.118 * face, 0.118 * face, C.black, 0.62, 0.06, 0.004, 0, 1, 0, 0.026);
    put(K.fill, fx, Y - 0.006, 0.124 * face, 0.124 * face, C.white, 1, 0.062, 0.006); put(K.image, fx, Y - 0.006, 0.108 * face, 0.108 * face, C.one, 1, 0.054, 0.006, 0, 1, 0, 0, 0, cover('avatar', 1, 1));
  }
  if (disc > 0) {
    put(K.shadow, X + 0.008, Y - 0.018, 0.20 * disc, 0.20 * disc, C.black, 0.66, 0.10, 0.008, 0, 1, 0, 0.036);
    put(K.fill, X, Y, 0.196 * disc, 0.196 * disc, C.navy, 1, 0.098, 0.010); put(K.fill, X, Y, 0.158 * disc, 0.158 * disc, C.yellow, 1, 0.079, 0.010);
    put(K.ring, X, Y, 0.196 * disc, 0.196 * disc, C.cyan, 1, 0, 0.011, 0, lap, 0, 0.012);
    put(K.check, X, Y + 0.002, 0.140, 0.140, C.navy, 1, 0, 0.012, 0, ck, 0, 0.115);
    const w = old ? 1 : ease(s, 7.15, 7.75); if (w > 0 && w < 1) put(K.ring, X, Y, 0.20 + 0.16 * w, 0.20 + 0.16 * w, C.cyan, (1 - w) * 0.7, 0, 0.011, 0, 1.01, 0, 0.007 * (1 - w) + 0.001);
  }
  ui.end();
}
