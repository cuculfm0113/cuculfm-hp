/* ==========================================================================
   js/jobs/construction.js — 建設: ヘルメット姿で測量器（オートレベル）をのぞき、高さを合わせる
   ・動かない道具は材質ごとに 1 メッシュへまとめ、登場の組み上がりだけ頂点を直接動かす
   ・印刷物（砂利・標尺の目盛・足場板の穴・コンパネの木目）は canvas で描く
   ・group は体の向き(YAW)と一緒に回る。背景の配置は回転前の世界座標で書き、W() で戻す
   ========================================================================== */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const YAW = 0.50;                      // 体の向き
const AXIS = 0.34;                     // 測量器の視準方向（体の向きからさらに DJ の左へ）
const EYE = [0.064, 1.566, 0.231];     // 接眼レンズに来る目の位置（group 座標）
const LOOP = 10;
const R0 = 1.50, BX = -0.05, BZ = -0.15;  // 台の半径と中心（世界座標）

const C = {
  steel: '#b4bcc2', steelD: '#7f888f', clamp: '#8d969c', orange: '#ee4a1c', orangeD: '#c43a14',
  black: '#17191d', white: '#f0efe8', green: '#5f9a63', yellow: '#f0a81c', wood: '#a98452', woodD: '#83623a',
  rebar: '#8a5a3c', red: '#d8281e',
};

/* 決まった乱数。何度開いても同じ絵になる */
function rng(seed) {
  let a = seed;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ---- 動かない道具の置き場。同じ材質は 1 メッシュ。k に合わせて部品ごとに組み上がる ---- */
function createStage(THREE, group) {
  const bins = new Map();
  let last = -1;
  /** d=始まり / l=長さ(kの単位) / from=ずれた位置から入る / mode: rise=下から伸びる, spread=三脚の脚 */
  function add(object, matrix, o = {}) {
    object.updateMatrixWorld(true);
    const box = new THREE.Box3();          // 材質が違っても 1 つの部品として動かすための共通の枠
    object.traverse(m => {
      if (!m.isMesh) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      if (matrix) g.applyMatrix4(matrix);
      if (!bins.has(m.material)) bins.set(m.material, []);
      if (o.l) { g.computeBoundingBox(); box.union(g.boundingBox); }
      bins.get(m.material).push({ g, o, box });
    });
  }
  const meshes = [];
  function build() {
    bins.forEach((parts, material) => {
      const geometry = mergeGeometries(parts.map(p => p.g), false);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      let at = 0;
      const moves = [];
      parts.forEach(({ g, o, box }) => {
        const n = g.attributes.position.count;
        if (o.l) moves.push({ a: at, b: at + n, o, c: box.getCenter(new THREE.Vector3()).toArray(), y0: box.min.y, y1: box.max.y });
        at += n;
        g.dispose();
      });
      group.add(mesh);
      meshes.push({ attr: geometry.attributes.position, rest: geometry.attributes.position.array.slice(), moves });
    });
    bins.clear();
  }
  const back = u => { const v = u - 1; return 1 + 2.2 * v * v * v + 1.2 * v * v; };   // 少し行き過ぎて止まる
  function set(k) {
    if (k === last) return;
    last = k;
    meshes.forEach(({ attr, rest, moves }) => {
      const p = attr.array;
      moves.forEach(({ a, b, o, c, y0, y1 }) => {
        const u = Math.min(1, Math.max(0, (k - o.d) / o.l)), e = u >= 1 ? 1 : back(u);
        for (let i = a * 3; i < b * 3; i += 3) {
          const x = rest[i], y = rest[i + 1], z = rest[i + 2];
          if (u <= 0) { p[i] = c[0]; p[i + 1] = y0; p[i + 2] = c[2]; continue; }
          if (o.mode === 'rise') { p[i] = x; p[i + 1] = y0 + (y - y0) * e; p[i + 2] = z; continue; }
          if (o.mode === 'hang') { p[i] = x; p[i + 1] = y1 - (y1 - y) * Math.min(1, e); p[i + 2] = z; continue; }
          if (o.mode === 'spread') {
            const w = Math.max(0, o.hinge[1] - y) * (1 - e) * o.k;
            p[i] = x - o.dir[0] * w; p[i + 1] = y; p[i + 2] = z - o.dir[1] * w; continue;
          }
          const s = Math.min(1, u * 2.5), f = o.from || [0, 0, 0];
          p[i] = c[0] + (x - c[0]) * s + f[0] * (1 - e);
          p[i + 1] = c[1] + (y - c[1]) * s + f[1] * (1 - e);
          p[i + 2] = c[2] + (z - c[2]) * s + f[2] * (1 - e);
        }
      });
      attr.needsUpdate = true;
    });
  }
  return { add, build, set, reset() { last = -1; } };
}

export default function make(kit) {
  const { THREE, keys, ease } = kit;
  const group = kit.group();
  const stage = createStage(THREE, group);
  const M = (x, y, z, ry = 0) => new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
  const toGroup = new THREE.Matrix4().makeRotationY(-YAW);
  const W = (x, y, z, ry = 0) => toGroup.clone().multiply(M(x, y, z, ry));      // 世界座標 → group
  const part = fn => { const b = kit.build(); fn(b); return b.done(); };
  const put = (matrix, o, fn, ...more) => { const g = part(fn); if (more.length) g.add(...more); stage.add(g, matrix, o); };

  /* ---- 測量器の位置 ---- */
  const dir = [Math.sin(AXIS), Math.cos(AXIS)];
  const LV = [EYE[0] + dir[0] * 0.152, EYE[1], EYE[2] + dir[1] * 0.152];
  const HINGE = 1.405;
  const cosY = Math.cos(YAW), sinY = Math.sin(YAW);
  const world = (x, z) => [x * cosY + z * sinY, -x * sinY + z * cosY];
  const lvW = world(LV[0], LV[2]);
  const axisW = [Math.sin(YAW + AXIS), Math.cos(YAW + AXIS)];
  const STAFF = [lvW[0] + axisW[0] * 0.75, lvW[1] + axisW[1] * 0.75];

  /* 背景の置き場所（世界座標） */
  const SC = { x: -0.27, z: -0.93, ry: 0.10, w: 1.52, d: 0.58 };
  const FT = { x: 0.82, z: -0.56, ry: -0.22 };
  const TB = { x: -0.72, z: -0.30, ry: 0.22 };
  const CN = [[-0.81, 0.16], [-0.49, 0.71]];
  const LINE = [[0.26, 1.12], [1.26, 0.20]];

  /* ================================================================ 印刷物 */
  /* 三脚の脚 [向き, 開き]。等間隔だと奥の 2 本がコートの裾に刺さるので、立つ側だけ広く開ける（脚の芯から裾まで 6cm 以上） */
  const legs = [[0.50, 0.45], [2.00, 0.48], [4.68, 0.45]];
  const feet = legs.map(([a, r]) => world(LV[0] + Math.sin(a) * r, LV[2] + Math.cos(a) * r)).concat(CN, LINE, [STAFF]);
  const ground = kit.canvas(1024, 1024, (g, S) => {
    const rnd = rng(7), px = x => ((x - BX) / R0 + 1) / 2 * S, pz = z => ((z - BZ) / R0 + 1) / 2 * S, u = S / (R0 * 2);
    /* 砕石のタイル。右手前からの光に合わせて縁に明暗を付ける */
    const tile = document.createElement('canvas');
    tile.width = tile.height = 512;
    const q = tile.getContext('2d');
    q.fillStyle = '#37322c'; q.fillRect(0, 0, 512, 512);
    const tones = ['#5b5751', '#655f56', '#4c4842', '#6c6459', '#544d45', '#736a5d', '#45403a', '#62564a'];
    for (let i = 0; i < 2300; i++) {
      const x = rnd() * 512, y = rnd() * 512, r = 2.2 + Math.pow(rnd(), 2.4) * 7, n = 5 + (rnd() * 3 | 0), a0 = rnd() * 6;
      const pts = [];
      for (let j = 0; j < n; j++) { const a = a0 + j / n * 6.283, v = r * (0.72 + rnd() * 0.4); pts.push([Math.cos(a) * v, Math.sin(a) * v * 0.85]); }
      const tone = tones[rnd() * tones.length | 0];
      for (let ox = -512; ox <= 512; ox += 512) for (let oy = -512; oy <= 512; oy += 512) {
        const X = x + ox, Y = y + oy;
        if (X < -12 || Y < -12 || X > 524 || Y > 524) continue;
        const path = (dx, dy, k) => { q.beginPath(); pts.forEach((p, j) => q[j ? 'lineTo' : 'moveTo'](X + p[0] * k + dx, Y + p[1] * k + dy)); q.closePath(); };
        path(-1.4, -1.6, 1.08); q.fillStyle = 'rgba(12,10,9,.62)'; q.fill();
        path(0, 0, 1); q.fillStyle = tone; q.fill();
        path(0.9, 1.0, 0.62); q.fillStyle = 'rgba(200,190,172,.11)'; q.fill();
      }
    }
    g.fillStyle = g.createPattern(tile, 'repeat'); g.fillRect(0, 0, S, S);
    /* 踏み固めた土と湿り気のむら */
    const blot = (x, z, rx, rz, color, rot = 0) => {
      g.save(); g.translate(px(x), pz(z)); g.rotate(rot); g.scale(rx * u, rz * u);
      const p = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      p.addColorStop(0, color); p.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
      g.fillStyle = p; g.fillRect(-1, -1, 2, 2); g.restore();
    };
    for (let i = 0; i < 26; i++) blot((rnd() - 0.5) * 3, (rnd() - 0.5) * 3, 0.2 + rnd() * 0.5, 0.15 + rnd() * 0.35, i % 2 ? 'rgba(96,72,48,.30)' : 'rgba(24,22,24,.34)', rnd() * 3);
    blot(0.1, 0.25, 0.95, 0.75, 'rgba(98,78,56,.42)');
    /* 石灰の白線。通り芯の印 */
    const chalk = (x1, z1, x2, z2, w = 0.020) => {
      const L = Math.hypot(x2 - x1, z2 - z1), n = L / 0.006 | 0;
      for (let i = 0; i < n; i++) {
        const k = i / n, j = () => (rnd() - 0.5) * w * 1.5;
        g.fillStyle = `rgba(236,232,220,${0.18 + rnd() * 0.5})`;
        g.fillRect(px(x1 + (x2 - x1) * k + j()), pz(z1 + (z2 - z1) * k + j()), 2 + rnd() * 3, 2 + rnd() * 2);
      }
    };
    chalk(-1.5, 0.62, 1.5, 0.30); chalk(0.62, -1.4, 0.98, 1.3);
    /* 接地影 */
    blot(-0.29, -0.96, 1.05, 0.46, 'rgba(0,0,0,.50)', -SC.ry);
    blot(FT.x - 0.06, FT.z - 0.03, 0.56, 0.50, 'rgba(0,0,0,.85)');
    blot(TB.x - 0.04, TB.z - 0.02, 0.66, 0.34, 'rgba(0,0,0,.85)', -TB.ry);
    CN.forEach(c => blot(c[0] - 0.03, c[1] - 0.03, 0.29, 0.27, 'rgba(0,0,0,.80)'));
    LINE.forEach(c => blot(c[0], c[1], 0.09, 0.08, 'rgba(0,0,0,.70)'));
    blot(STAFF[0] - 0.02, STAFF[1] - 0.02, 0.20, 0.18, 'rgba(0,0,0,.80)');
    blot(lvW[0] - 0.05, lvW[1] - 0.05, 0.42, 0.40, 'rgba(0,0,0,.34)');
    feet.slice(0, 3).forEach(p => { blot(p[0] - 0.01, p[1] - 0.01, 0.10, 0.09, 'rgba(0,0,0,.85)'); });
  });
  const top = new THREE.Mesh(new THREE.CircleGeometry(R0, 72), new THREE.MeshStandardMaterial({ map: ground.tex, roughness: 0.94, metalness: 0 }));
  top.rotation.set(-Math.PI / 2, 0, -YAW);
  { const v = new THREE.Vector3(BX, -0.003, BZ).applyMatrix4(toGroup); top.position.copy(v); }
  group.add(top);

  /* 図版: 標尺 / 足場板 / コンパネ / 木口 を 1 枚に */
  const REG = { staff: [0, 0, 32, 1024], plank: [40, 0, 200, 1024], ply: [250, 0, 510, 510], end: [250, 520, 128, 128], wood: [390, 520, 128, 500], tarp: [530, 522, 490, 498] };
  const sheet = kit.canvas(1024, 1024, g => {
    const rnd = rng(21);
    /* 標尺: 白地に黒と赤の目盛。数字は入れない */
    const [sx, sy, sw, sh] = REG.staff;
    g.fillStyle = '#e9e7dd'; g.fillRect(sx, sy, sw + 4, sh);
    const n = 36, step = sh / n;                      // 1 目盛 = 5cm
    for (let i = 0; i < n; i++) {
      g.fillStyle = (i / 10 | 0) % 2 ? '#c81e1a' : '#15161a';
      const y = sh - (i + 1) * step, left = i % 2;
      for (let j = 0; j < 3; j++) g.fillRect(left ? 2 : sw / 2, y + j * step / 3, sw / 2 - 2, step / 6);
      g.fillRect(left ? sw / 2 - 2 : sw / 2, y, 2, step);
      if (i % 10 === 9) { g.fillRect(3, y - 1.5, sw - 6, 4); }
    }
    /* 足場板: 亜鉛めっきの床に丸穴と補強の溝 */
    const [px0, py0, pw, ph] = REG.plank;
    g.fillStyle = '#7f878c'; g.fillRect(px0 - 4, py0, pw + 8, ph);
    for (let i = 0; i < 420; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(210,216,220,.10)' : 'rgba(40,44,50,.12)'; g.fillRect(px0 + rnd() * pw, rnd() * ph, 6 + rnd() * 36, 6 + rnd() * 60); }
    for (let i = 0; i <= 4; i++) { g.fillStyle = 'rgba(20,24,30,.55)'; g.fillRect(px0 + i * pw / 4 - 3, 0, 5, ph); g.fillStyle = 'rgba(230,236,240,.35)'; g.fillRect(px0 + i * pw / 4 + 3, 0, 2, ph); }
    for (let i = 0; i < 4; i++) for (let y = 14; y < ph; y += 30) {
      g.fillStyle = '#14181f'; g.beginPath(); g.ellipse(px0 + (i + 0.5) * pw / 4, y + (i % 2) * 15, 8, 6, 0, 0, 7); g.fill();
    }
    /* コンパネ: 黄の塗装合板。セメントの跡と釘 */
    const [cx, cy, cw, ch] = REG.ply;
    g.fillStyle = '#b98634'; g.fillRect(cx - 4, cy, cw + 8, ch + 4);
    for (let i = 0; i < 260; i++) { g.strokeStyle = rnd() < 0.6 ? 'rgba(96,60,20,.16)' : 'rgba(250,214,140,.14)'; g.lineWidth = 1 + rnd() * 2; const y = cy + rnd() * ch; g.beginPath(); g.moveTo(cx, y); g.bezierCurveTo(cx + cw * 0.3, y + rnd() * 14 - 7, cx + cw * 0.6, y + rnd() * 14 - 7, cx + cw, y + rnd() * 8 - 4); g.stroke(); }
    for (let i = 0; i < 32; i++) { g.fillStyle = `rgba(190,188,180,${0.08 + rnd() * 0.22})`; g.beginPath(); g.ellipse(cx + rnd() * cw, cy + ch * (0.55 + rnd() * 0.45), 4 + rnd() * 26, 3 + rnd() * 12, rnd() * 3, 0, 7); g.fill(); }
    /* 木口: 年輪 */
    const [ex, ey, ew, eh] = REG.end;
    g.fillStyle = '#bd9661'; g.fillRect(ex - 4, ey - 4, ew + 8, eh + 8);
    g.save(); g.beginPath(); g.rect(ex, ey, ew, eh); g.clip();
    for (let r = 8; r < 190; r += 9 + rnd() * 5) { g.strokeStyle = 'rgba(120,74,32,.55)'; g.lineWidth = 2 + rnd() * 2; g.beginPath(); g.ellipse(ex + ew * 0.3, ey + eh * 1.15, r, r * 0.9, 0.2, 0, 7); g.stroke(); }
    g.restore();
    /* 角材の木目 */
    const [wx, wy, ww, wh] = REG.wood;
    g.fillStyle = '#a9824f'; g.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
    for (let i = 0; i < 90; i++) { g.strokeStyle = rnd() < 0.7 ? 'rgba(110,68,28,.22)' : 'rgba(255,226,170,.16)'; g.lineWidth = 1 + rnd() * 2.4; const x = wx + rnd() * ww; g.beginPath(); g.moveTo(x, wy); g.bezierCurveTo(x + rnd() * 16 - 8, wy + wh * 0.3, x + rnd() * 16 - 8, wy + wh * 0.7, x + rnd() * 10 - 5, wy + wh); g.stroke(); }
    /* 養生シート: 織り目・たたみ跡・2 枚の合わせ目・縁の縫い目とハトメ・すその泥 */
    {
      const [tx, ty, tw, th] = REG.tarp, U = tw / 1.42, line = (x1, y1, x2, y2, c, w = 1) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(tx + x1, ty + y1); g.lineTo(tx + x2, ty + y2); g.stroke(); };
      g.save(); g.beginPath(); g.rect(tx - 4, ty - 4, tw + 8, th + 8); g.clip();
      g.fillStyle = '#76909c'; g.fillRect(tx - 4, ty - 4, tw + 8, th + 8);
      for (let i = 0; i < th; i += 3) line(0, i, tw, i, i % 2 ? 'rgba(20,34,44,.10)' : 'rgba(226,240,246,.07)');
      for (let i = 0; i < tw; i += 3) line(i, 0, i, th, i % 2 ? 'rgba(20,34,44,.08)' : 'rgba(226,240,246,.05)');
      for (let i = 0; i < 26; i++) {                       // 日焼けのむら
        const x = tx + rnd() * tw, y = ty + rnd() * th, r = 40 + rnd() * 90, p = g.createRadialGradient(x, y, 0, x, y, r);
        p.addColorStop(0, i % 2 ? 'rgba(196,212,216,.12)' : 'rgba(26,44,56,.14)'); p.addColorStop(1, 'rgba(90,110,120,0)');
        g.fillStyle = p; g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      const crease = (x1, y1, x2, y2) => { const v = x1 === x2; for (let k = 0; k < 7; k++) line(x1 + (v ? k : 0), y1 + (v ? 0 : k), x2 + (v ? k : 0), y2 + (v ? 0 : k), `rgba(18,32,42,${0.20 * (1 - k / 7)})`); line(x1 - (v ? 2 : 0), y1 - (v ? 0 : 2), x2 - (v ? 2 : 0), y2 - (v ? 0 : 2), 'rgba(232,244,248,.34)', 2); };
      [0.2, 0.4, 0.6, 0.8].forEach(k => crease(0, th * k, tw, th * k));
      [0.25, 0.75].forEach(k => crease(tw * k, 0, tw * k, th));
      /* ハトメから斜めに出る引っぱりじわ */
      const pins = []; for (let i = 0; i < 5; i++) { const y = 12 + i * (th - 24) / 4; pins.push([9, y, 1], [tw - 9, y, -1], [tw / 2 - 9, y, 0]); }
      const pull = (x, y, a, L, c) => {
        const p = g.createLinearGradient(tx + x, ty + y, tx + x + Math.cos(a) * L, ty + y + Math.sin(a) * L), n = [-Math.sin(a) * L * 0.13, Math.cos(a) * L * 0.13];
        p.addColorStop(0, c); p.addColorStop(1, c.replace(/[\d.]+\)$/, '0)')); g.fillStyle = p;
        g.beginPath(); g.moveTo(tx + x, ty + y); g.lineTo(tx + x + Math.cos(a) * L + n[0], ty + y + Math.sin(a) * L + n[1]); g.lineTo(tx + x + Math.cos(a) * L - n[0], ty + y + Math.sin(a) * L - n[1]); g.fill();
      };
      pins.forEach(([x, y, s]) => { if (s) [-0.62, 0.05, 0.66].forEach(k => { const a = (s > 0 ? 0 : Math.PI) + s * (k + rnd() * 0.2 - 0.1), L = 70 + rnd() * 60; pull(x, y, a, L, 'rgba(18,34,44,.26)'); pull(x, y, a + 0.24, L, 'rgba(228,242,248,.20)'); }); });
      const hem = (x, y, w, h) => { g.fillStyle = 'rgba(28,48,60,.34)'; g.fillRect(tx + x, ty + y, w, h); };
      hem(0, 0, tw, 18); hem(0, th - 18, tw, 18); hem(0, 0, 18, th); hem(tw - 18, 0, 18, th); hem(tw / 2 - 18, 0, 20, th);
      g.setLineDash([5, 3]);
      [[4, 18, tw - 4, 18], [4, th - 18, tw - 4, th - 18], [18, 4, 18, th - 4], [tw - 18, 4, tw - 18, th - 4], [tw / 2 - 18, 4, tw / 2 - 18, th - 4], [tw / 2 + 2, 4, tw / 2 + 2, th - 4]].forEach(q => line(...q, 'rgba(228,238,240,.42)', 1.4));
      g.setLineDash([]);
      line(tw / 2 + 4, 0, tw / 2 + 4, th, 'rgba(12,22,30,.45)', 3);
      pins.forEach(([x, y]) => { g.fillStyle = '#d6d2c2'; g.beginPath(); g.arc(tx + x, ty + y, 0.017 * U, 0, 7); g.fill(); g.fillStyle = '#0c1218'; g.beginPath(); g.arc(tx + x, ty + y, 0.008 * U, 0, 7); g.fill(); });
      for (let i = 0; i < 70; i++) { const y = th - Math.pow(rnd(), 2.2) * th * 0.34; g.fillStyle = `rgba(104,88,68,${0.04 + rnd() * 0.08})`; g.beginPath(); g.ellipse(tx + rnd() * tw, ty + y, 3 + rnd() * 26, 2 + rnd() * 9, 0, 0, 7); g.fill(); }
      g.restore();
    }
  });
  const printed = new THREE.MeshStandardMaterial({ map: sheet.tex, roughness: 0.74, metalness: 0 });
  /** 図版の一部を貼った板。o.turn で 90°回す */
  function plate(w, h, [x, y, rw, rh], o = {}) {
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      let a = uv.getX(i), b = uv.getY(i);
      if (o.turn) { const c = a; a = b; b = c; }
      uv.setXY(i, (x + a * rw) / 1024, 1 - (y + (1 - b) * rh) / 1024);
    }
    const m = new THREE.Mesh(g, printed);
    m.position.set(...(o.at || [0, 0, 0]));
    m.rotation.set(...(o.rot || [0, 0, 0]));
    return m;
  }

  /* ================================================================ 台 */
  put(W(BX, 0, BZ), {}, b => {
    b.cyl(R0, R0 + 0.004, 0.030, '#4d4840', { at: [0, -0.019, 0], seg: 60, open: true });
    b.cyl(R0 + 0.004, R0 + 0.008, 0.042, '#5b3f29', { at: [0, -0.055, 0], seg: 60, open: true });
    b.cyl(R0 + 0.012, R0 + 0.020, 0.030, '#141c2b', { at: [0, -0.091, 0], seg: 60, open: true });
    /* 散った砕石 */
    const rnd = rng(3);
    for (let i = 0; i < 38; i++) {
      const a = rnd() * 6.283, r = i < 22 ? 1.08 + rnd() * 0.38 : 0.45 + rnd() * 0.7, s = 0.012 + rnd() * 0.018;
      const wx = Math.sin(a) * r + BX, wz = Math.cos(a) * r + BZ;
      if (feet.some(f => Math.hypot(f[0] - wx, f[1] - wz) < 0.13) || Math.hypot(wx, wz) < 0.68) continue;       // 足元と道具の下には置かない
      b.geo(new THREE.IcosahedronGeometry(1, 0), ['#57534b', '#47433d', '#5f5a51', '#4f473c'][i % 4], { at: [Math.sin(a) * r, s * 0.4, Math.cos(a) * r], rot: [rnd() * 3, rnd() * 3, 0], scale: [s * 1.3, s * 0.8, s] });
    }
  });

  /* ================================================================ 足場（くさび緊結式） */
  {
    const { w, d } = SC, frame = W(SC.x, 0, SC.z, SC.ry).multiply(M(-w / 2, 0, -d / 2));
    const P0 = 0.21, PITCH = 0.43, py = i => P0 + PITCH * i, TOP = 2.43, JOINT = 1.29, r = 0.0243;
    const corners = [[0, d], [w, d], [0, 0], [w, 0]];
    corners.forEach(([x, z], i) => {
      const o = 0.02 * i;
      put(frame, { d: o, l: 0.16, from: [0, 0.10, 0] }, b => {
        b.box(0.14, 0.008, 0.14, C.clamp, { at: [x, 0.004, z], m: 'metal' });
        b.cyl(0.016, 0.016, 0.15, C.steelD, { at: [x, 0.08, z], seg: 8, m: 'metal', open: true });
        b.cyl(0.032, 0.032, 0.022, C.clamp, { at: [x, 0.115, z], seg: 8, m: 'metal' });
        b.box(0.13, 0.014, 0.014, C.clamp, { at: [x, 0.115, z], rot: [0, 0.6 + i, 0], m: 'metal' });
      });
      put(frame, { mode: 'rise', d: 0.06 + o, l: 0.26 }, b => {
        b.cyl(r, r, JOINT - 0.12, C.steel, { at: [x, (JOINT + 0.12) / 2, z], seg: 9, m: 'metal', open: true });
        [0, 1, 2].forEach(j => b.cyl(0.037, 0.037, 0.034, C.clamp, { at: [x, py(j), z], seg: 6, m: 'metal' }));
      });
      put(frame, { mode: 'rise', d: 0.40 + o, l: 0.26 }, b => {
        b.cyl(r, r, TOP - JOINT, C.steel, { at: [x, (JOINT + TOP) / 2, z], seg: 10, m: 'metal' });
        b.cyl(0.0285, 0.0285, 0.07, C.clamp, { at: [x, JOINT, z], seg: 10, m: 'metal' });
        [3, 4, 5].forEach(j => b.cyl(0.037, 0.037, 0.034, C.clamp, { at: [x, py(j), z], seg: 6, m: 'metal' }));
      });
    });
    /* 横架材と手すり。両端はくさび金具 */
    const along = (y, z, t, side) => put(frame, { d: t, l: 0.20, from: [side * 0.34, 0.03, 0] }, b => {
      b.cyl(0.0213, 0.0213, w - 0.10, C.steel, { at: [w / 2, y, z], rot: [0, 0, Math.PI / 2], seg: 10, m: 'metal', open: true });
      [0.045, w - 0.045].forEach(x => { b.box(0.052, 0.046, 0.030, C.clamp, { at: [x, y, z], m: 'metal' }); b.box(0.012, 0.085, 0.016, C.steelD, { at: [x, y + 0.008, z + 0.012], m: 'metal' }); });
    });
    const across = (y, x, t) => put(frame, { d: t, l: 0.20, from: [0, 0.03, 0.30] }, b => {
      b.cyl(0.0213, 0.0213, d - 0.08, C.steel, { at: [x, y, d / 2], rot: [Math.PI / 2, 0, 0], seg: 8, m: 'metal', open: true });
      [0.04, d - 0.04].forEach(z => b.box(0.030, 0.046, 0.046, C.clamp, { at: [x, y, z], m: 'metal' }));
    });
    along(py(0), 0, 0.20, -1); along(py(0), d, 0.23, 1);
    along(py(4), 0, 0.58, -1); along(py(4), d, 0.60, 1);
    along(py(5), 0, 0.72, 1); along(py(5), d, 0.75, -1);
    [0, w].forEach((x, i) => { across(py(0), x, 0.21 + i * 0.02); across(py(1), x, 0.30 + i * 0.02); across(py(2), x, 0.34 + i * 0.02); across(py(4), x, 0.58 + i * 0.02); across(py(5), x, 0.72 + i * 0.02); });
    /* 筋交い */
    const brace = (a, b2, z, t) => put(frame, { d: t, l: 0.22, from: [0, 0.28, 0.05] }, b => {
      b.pipe([[a[0], a[1], z], [b2[0], b2[1], z]], 0.0165, C.steel, { seg: 8, m: 'metal' });
      [a, b2].forEach(p => b.box(0.05, 0.05, 0.026, C.clamp, { at: [p[0], p[1], z], m: 'metal' }));
    });
    brace([0.05, 0.32], [w - 0.05, 1.87], d + 0.034, 0.46);
    /* 足場板 2 枚 × 2 段。上は裏から、下は表から見える */
    [[py(0) + 0.045, 0.36], [py(4) + 0.045, 0.64]].forEach(([y, t], lv) => [0.155, 0.425].forEach((z, i) => {
      const o = { d: t + i * 0.04, l: 0.22, from: [0, 0.26, 0] };
      put(frame, o, b => {
        b.box(w - 0.06, 0.036, 0.250, '#98a1a6', { at: [w / 2, y, z], m: 'metal' });
        [0.07, w - 0.07].forEach(x => [-0.08, 0.08].forEach(q => b.box(0.10, 0.018, 0.032, C.steelD, { at: [x + (x < 1 ? -0.05 : 0.05), y + 0.012, z + q], m: 'metal' })));
      }, plate(w - 0.07, 0.246, REG.plank, { turn: true, at: [w / 2, y + (lv ? -0.0185 : 0.0185), z], rot: [lv ? Math.PI / 2 : -Math.PI / 2, 0, 0] }));
    }));
    /* 背面の養生シート。黒いコートの輪郭を立てる中間の明るさ。支柱へひもで張るので、大きくゆるくたわむ */
    {
      const tw = w - 0.10, th = 1.58, g = new THREE.PlaneGeometry(tw, th, 20, 7), q = g.attributes.position, uv = g.attributes.uv, [tx, ty, rw, rh] = REG.tarp;
      const y1 = py(4) - 0.03, y0 = y1 - th;
      for (let i = 0; i < q.count; i++) {
        const u = uv.getX(i), v = uv.getY(i), belly = Math.sin(u * Math.PI) * Math.sin(Math.PI * (0.12 + v * 0.86));
        q.setZ(i, -0.050 * belly + 0.012 * Math.sin(u * 9.4 + v * 2.6) * belly + 0.010 * Math.sin(v * 12.6 + u * 3) * (1 - 0.6 * belly) * Math.sin(u * Math.PI));
        uv.setXY(i, (tx + u * rw) / 1024, 1 - (ty + (1 - v) * rh) / 1024);
      }
      g.computeVertexNormals();
      const cloth = new THREE.Mesh(g, printed);
      cloth.position.set(w / 2, (y0 + y1) / 2, 0.066);
      put(frame, { mode: 'hang', d: 0.62, l: 0.34 }, () => {}, cloth);
      /* 支柱に巻いたひも */
      put(frame, { d: 0.86, l: 0.14 }, b => [0, 1, 2, 3].forEach(i => [0, w].forEach(x => {
        const y = y1 - 0.038 - i * (th - 0.076) / 4, s = x ? -1 : 1;
        b.box(0.056, 0.016, 0.056, '#b9b3a2', { at: [x, y, 0], rot: [0, 0, s * 0.14] });
        b.box(0.076, 0.010, 0.010, '#b9b3a2', { at: [x + s * 0.044, y, 0.050], rot: [0, s * -0.75, 0] });
      })));
    }
    /* 上段の幅木 */
    put(frame, { d: 0.80, l: 0.18, from: [0, 0.20, 0.10] }, b => b.box(w - 0.10, 0.11, 0.016, C.woodD, { at: [w / 2, py(4) + 0.12, d - 0.045] }),
      plate(w - 0.102, 0.108, [REG.wood[0], REG.wood[1], 100, 500], { turn: true, at: [w / 2, py(4) + 0.12, d - 0.0362] }));
  }

  /* ================================================================ 基礎の型枠と鉄筋 */
  {
    const f = W(FT.x, 0, FT.z, FT.ry), s = 0.50, h = 0.40;
    const o = { d: 0.16, l: 0.30, from: [0, -0.10, 0] };
    [[0, s / 2, 0], [-s / 2, 0, -Math.PI / 2], [0, -s / 2, Math.PI], [s / 2, 0, Math.PI / 2]].forEach(([x, z, ry], i) => {
      const side = f.clone().multiply(M(x, 0, z, ry));
      put(side, o, b => {
        b.box(s, h, 0.014, '#a97a34', { at: [0, h / 2 + 0.01, -0.009] });
        if (i > 1) return;
        [-0.21, 0, 0.21].forEach(q => b.box(0.036, h, 0.028, '#bd9259', { at: [q, h / 2 + 0.01, 0.016] }));
        [0.12, 0.31].forEach(y => {
          b.cyl(0.0205, 0.0205, s + 0.14, C.steel, { at: [0, y, 0.052], rot: [0, 0, Math.PI / 2], seg: 8, m: 'metal' });
          [-0.12, 0.12].forEach(q => { b.box(0.045, 0.062, 0.014, C.yellow, { at: [q, y, 0.078], m: 'gloss' }); b.cyl(0.008, 0.008, 0.035, C.steelD, { at: [q, y, 0.098], rot: [Math.PI / 2, 0, 0], seg: 6, m: 'metal' }); });
        });
      }, plate(s, h, REG.ply, { at: [0, h / 2 + 0.01, 0.0] }));
    });
    /* 主筋 8 本と帯筋。先端に黄色の保護キャップ */
    const g3 = [-0.15, 0, 0.15];
    g3.forEach((x, i) => g3.forEach((z, j) => {
      if (i === 1 && j === 1) return;
      put(f, { mode: 'rise', d: 0.34 + (i + j) * 0.03, l: 0.26 }, b => {
        b.cyl(0.0085, 0.0085, 0.72, C.rebar, { at: [x, 0.60, z], seg: 6, open: true });
        b.cyl(0.017, 0.020, 0.040, '#ffc21f', { at: [x, 0.97, z], seg: 8, m: 'gloss' });
      });
    }));
    [0.50, 0.63, 0.76, 0.89].forEach((y, i) => put(f, { d: 0.52 + i * 0.05, l: 0.18, from: [0, 0.18, 0] }, b => {
      const e = 0.162;
      [[-e, -e, e, -e], [e, -e, e, e], [e, e, -e, e], [-e, e, -e, -e]].forEach(p => b.pipe([[p[0], y, p[1]], [p[2], y, p[3]]], 0.0065, '#94613f', { seg: 5 }));
    }));
  }

  /* ================================================================ 角材の束 */
  {
    const f = W(TB.x, 0, TB.z, TB.ry), rnd = rng(12), a = 0.088;
    put(f, { d: 0.10, l: 0.2, from: [0, 0.12, 0] }, b => [-0.30, 0.28].forEach(x => b.box(0.07, 0.05, 0.36, C.woodD, { at: [x, 0.026, 0] })));
    for (let row = 0; row < 3; row++) for (let i = 0; i < 3 - (row === 2 ? 1 : 0); i++) {
      const L = 0.84 + rnd() * 0.10, x = (rnd() - 0.5) * 0.06, y = 0.052 + a / 2 + row * (a + 0.002), z = (i - 1) * (a + 0.006) + (row === 2 ? 0.045 : 0) + (rnd() - 0.5) * 0.008;
      const g = new THREE.Group();
      [[0, 0, a / 2, 0, L], [0, a / 2, 0, -Math.PI / 2, L], [0, 0, -a / 2, Math.PI, L]].forEach(q => g.add(plate(L, a, [REG.wood[0] + rnd() * 60, REG.wood[1] + rnd() * 60, 60, 420], { turn: true, at: [q[0], q[1], q[2]], rot: [q[3], 0, 0] })));
      [1, -1].forEach(s => g.add(plate(a, a, REG.end, { at: [s * L / 2, 0, 0], rot: [0, s * Math.PI / 2, 0] })));
      g.position.set(x, y, z);
      stage.add(g, f, { d: 0.16 + row * 0.12 + i * 0.03, l: 0.22, from: [0, 0.22, 0] });
    }
  }

  /* ================================================================ カラーコーンと黒黄のバー */
  {
    CN.forEach((p, i) => {
      const c = kit.cone();
      c.children.filter(m => m.material.transparent).forEach(m => c.remove(m));     // 影は地面の絵に描いてある
      stage.add(c, W(p[0], 0, p[1], 0.4 + i), { d: 0.42 + i * 0.12, l: 0.24, from: [0, 0.34, 0] });
    });
    const dx = CN[1][0] - CN[0][0], dz = CN[1][1] - CN[0][1], L = Math.hypot(dx, dz);
    stage.add(kit.bar(L - 0.06), W((CN[0][0] + CN[1][0]) / 2, 0.625, (CN[0][1] + CN[1][1]) / 2, -Math.atan2(dz, dx)), { d: 0.74, l: 0.24, from: [0, 0.26, 0] });
  }

  /* ================================================================ 丁張の杭と水糸 */
  {
    LINE.forEach(([x, z], i) => put(W(x, 0, z, 0.5), { mode: 'rise', d: 0.36 + i * 0.05, l: 0.24 }, b => {
      b.box(0.030, 0.22, 0.030, '#c9a26a', { at: [0, 0.105, 0] });
      b.box(0.031, 0.036, 0.031, C.red, { at: [0, 0.200, 0] });
    }));
    const [a, c] = LINE;
    put(toGroup, { d: 0.60, l: 0.2, from: [0, 0.1, 0] }, b => b.pipe([[a[0], 0.165, a[1]], [c[0], 0.165, c[1]]], 0.0032, '#ffe14d', { seg: 5 }));
  }

  /* ================================================================ 標尺（白地に黒と赤の目盛） */
  const staffH = 1.74;
  const staffM = W(STAFF[0], 0, STAFF[1], YAW + AXIS);
  {
    const o = { mode: 'rise', d: 0.30, l: 0.34 };
    put(staffM, o, b => {
      b.box(0.066, staffH, 0.022, '#c9ccca', { at: [0, staffH / 2 + 0.03, 0], m: 'gloss' });
      b.box(0.070, 0.020, 0.026, C.black, { at: [0, staffH + 0.038, 0] });
    }, ...[1, -1].map(s => plate(0.060, staffH - 0.02, REG.staff, { at: [0, staffH / 2 + 0.03, s * 0.0118], rot: [0, s > 0 ? 0 : Math.PI, 0] })));
    put(staffM, { d: 0.24, l: 0.22, from: [0, 0.1, 0] }, b => {
      b.cyl(0.085, 0.095, 0.022, C.yellow, { at: [0, 0.014, 0], seg: 6, m: 'gloss' });
      b.box(0.085, 0.040, 0.045, C.black, { at: [0, 0.045, 0] });
      [-1, 1].forEach(s => b.pipe([[s * 0.02, 0.84, -0.018], [s * 0.20, 0.0, -0.27]], 0.0075, C.steel, { seg: 6, m: 'metal' }));
      b.box(0.082, 0.028, 0.040, C.black, { at: [0, 0.845, -0.005] });
    });
  }
  /* 標尺を上下する赤白の的 */
  const target = part(b => {
    const w = 0.062, h = 0.046;
    [[-1, 1, C.red], [1, 1, C.white], [-1, -1, C.white], [1, -1, C.red]].forEach(([x, y, c]) => b.box(w, h, 0.036, c, { at: [x * w / 2, y * h / 2, 0], m: 'gloss' }));
    b.cyl(0.011, 0.011, 0.024, C.black, { at: [0.072, 0, 0], rot: [0, 0, Math.PI / 2], seg: 10, m: 'gloss' });
  });
  const targetPivot = kit.group();
  targetPivot.applyMatrix4(staffM);
  targetPivot.add(target);
  group.add(targetPivot);

  /* ================================================================ 三脚 */
  const head = M(LV[0], LV[1], LV[2], AXIS);
  const fall = HINGE - LV[1];
  put(head, {}, b => {
    /* 脚頭: アルミの皿と黄色い鋳物 */
    b.cyl(0.074, 0.070, 0.012, '#c8ced2', { at: [0, -0.104, 0], seg: 20, m: 'metal' });
    b.cyl(0.066, 0.058, 0.034, C.yellow, { at: [0, -0.127, 0], seg: 18, m: 'gloss' });
    b.cyl(0.018, 0.022, 0.06, C.black, { at: [0, -0.170, 0], seg: 12 });
    legs.forEach(([q]) => {
      const a = q - AXIS;
      b.box(0.066, 0.044, 0.050, C.yellow, { at: [Math.sin(a) * 0.060, fall + 0.010, Math.cos(a) * 0.060], rot: [0, a, 0], r: 0.007, seg: 1, m: 'gloss' });
    });
  });
  legs.forEach(([a, spread], i) => {
    const s = [Math.sin(a), Math.cos(a)], r0 = 0.055, y0 = HINGE, L = Math.hypot(spread - r0, y0), tilt = Math.atan2(spread - r0, y0);
    /* 脚の座標: 原点が蝶番、-Y が石突き、+Z が外側 */
    const m = M(LV[0] + s[0] * r0, y0, LV[2] + s[1] * r0, a).multiply(new THREE.Matrix4().makeRotationX(-tilt));
    put(m, { mode: 'spread', d: 0.02, l: 0.42, hinge: [0, y0], dir: s, k: (spread - r0) / y0 }, b => {
      const up = L * 0.60;
      /* 上段: 白木の角材 2 本。外の面だけ緑 */
      [-1, 1].forEach(q => {
        b.box(0.021, up, 0.030, C.white, { at: [q * 0.026, -up / 2 - 0.012, 0], m: 'gloss' });
        b.box(0.004, up - 0.05, 0.026, C.green, { at: [q * 0.0375, -up / 2 - 0.012, 0], m: 'gloss' });
      });
      b.cyl(0.010, 0.010, 0.082, C.steelD, { at: [0, -0.006, 0], rot: [0, 0, Math.PI / 2], seg: 8, m: 'metal' });
      b.box(0.050, 0.030, 0.022, C.black, { at: [0, -L * 0.30, 0] });
      /* 中段の締め金具と蝶ねじ */
      b.box(0.086, 0.066, 0.044, C.yellow, { at: [0, -up - 0.010, 0], r: 0.007, seg: 1, m: 'gloss' });
      b.cyl(0.009, 0.009, 0.030, C.steelD, { at: [0, -up - 0.010, 0.034], rot: [Math.PI / 2, 0, 0], seg: 8, m: 'metal' });
      b.box(0.044, 0.014, 0.010, C.black, { at: [0, -up - 0.010, 0.052], rot: [0, 0, 0.5 + i], m: 'gloss' });
      /* 下段: 緑の中脚 */
      b.box(0.031, L - up - 0.06 + 0.14, 0.024, C.green, { at: [0, -(up - 0.14 + L - 0.06) / 2, 0], m: 'gloss' });
      /* 石突きと踏み金 */
      b.box(0.040, 0.050, 0.032, C.yellow, { at: [0, -L + 0.085, 0], m: 'gloss' });
      b.box(0.034, 0.010, 0.052, C.steelD, { at: [0, -L + 0.058, 0.026], m: 'metal' });
      b.cyl(0.015, 0.003, 0.070, C.steel, { at: [0, -L + 0.030, 0], seg: 8, m: 'metal' });
    });
  });

  /* ================================================================ オートレベル。+Z が対物、-Z が接眼 */
  put(head, {}, b => {
    const O = C.orange;
    b.box(0.108, 0.074, 0.112, O, { at: [0, 0.000, -0.012], r: 0.014, seg: 2, m: 'gloss' });
    b.box(0.084, 0.034, 0.070, O, { at: [0, 0.044, -0.026], r: 0.012, seg: 1, m: 'gloss' });
    b.box(0.066, 0.004, 0.044, C.orangeD, { at: [0, 0.0620, -0.026], m: 'gloss' });
    b.cyl(0.040, 0.050, 0.030, O, { at: [0, -0.046, -0.006], seg: 24, m: 'gloss' });
    /* 対物側の鏡筒 */
    b.cyl(0.033, 0.037, 0.066, O, { at: [0, 0.006, 0.070], rot: [Math.PI / 2, 0, 0], seg: 24, m: 'gloss' });
    b.cyl(0.037, 0.037, 0.026, C.black, { at: [0, 0.006, 0.112], rot: [Math.PI / 2, 0, 0], seg: 24, m: 'gloss' });
    b.torus(0.0335, 0.0038, '#2b2f36', { at: [0, 0.006, 0.125], seg: 20, rows: 5, m: 'gloss' });
    b.sphere(0.031, '#2c5f8f', { at: [0, 0.006, 0.121], scale: [1, 1, 0.20], seg: 14, rows: 6, m: 'gloss' });
    /* 接眼筒とゴムの目当て */
    b.cyl(0.021, 0.021, 0.030, '#2a2e35', { at: [0, 0.004, -0.080], rot: [Math.PI / 2, 0, 0], seg: 14, m: 'gloss' });
    b.cyl(0.0165, 0.0165, 0.022, C.steelD, { at: [0, 0.004, -0.102], rot: [Math.PI / 2, 0, 0], seg: 12, m: 'metal' });
    b.cyl(0.016, 0.023, 0.028, C.black, { at: [0, 0.004, -0.124], rot: [Math.PI / 2, 0, 0], seg: 14 });
    /* 照準器・丸気泡管・微動ねじ */
    b.box(0.010, 0.012, 0.056, C.black, { at: [0.022, 0.068, -0.026], r: 0.003, seg: 1 });
    b.cyl(0.015, 0.015, 0.014, '#e9ecec', { at: [-0.032, 0.062, -0.040], seg: 14, m: 'gloss' });
    b.cyl(0.0105, 0.0105, 0.003, '#b7e34a', { at: [-0.032, 0.070, -0.040], seg: 12, m: 'gloss' });
    [-1, 1].forEach(s => { b.cyl(0.012, 0.012, 0.018, C.black, { at: [s * 0.062, -0.030, 0.022], rot: [0, 0, Math.PI / 2], seg: 12, m: 'gloss' }); b.cyl(0.0075, 0.0075, 0.022, C.steel, { at: [s * 0.063, -0.030, 0.022], rot: [0, 0, Math.PI / 2], seg: 10, m: 'metal' }); });
    /* 水平目盛盤と整準台 */
    b.cyl(0.052, 0.052, 0.010, '#d3d8db', { at: [0, -0.064, 0], seg: 22, m: 'metal' });
    b.cyl(0.046, 0.046, 0.026, C.black, { at: [0, -0.080, 0], seg: 20 });
    [0, 1, 2].forEach(i => { const a = i * 2.0944 + 1.05; b.cyl(0.015, 0.015, 0.015, '#23272e', { at: [Math.sin(a) * 0.046, -0.081, Math.cos(a) * 0.046], seg: 12, m: 'gloss' }); });
    b.cyl(0.063, 0.063, 0.012, C.orangeD, { at: [0, -0.093, 0], seg: 20, m: 'gloss' });
  });
  stage.build();

  /* 合焦つまみ（測量器の右側面。回るので別の部品） */
  const knob = part(b => {
    b.cyl(0.019, 0.019, 0.020, '#22262d', { rot: [0, 0, Math.PI / 2], seg: 20, m: 'gloss' });
    for (let i = 0; i < 10; i++) { const a = i / 10 * 6.283; b.box(0.018, 0.006, 0.005, '#3b414b', { at: [0, Math.sin(a) * 0.0195, Math.cos(a) * 0.0195], rot: [-a, 0, 0], m: 'gloss' }); }
    b.box(0.003, 0.004, 0.014, C.white, { at: [-0.0112, 0, 0.009], m: 'gloss' });
  });
  const knobPivot = kit.group();
  const KN = [-0.064, 0.006, 0.046];
  knobPivot.applyMatrix4(head.clone().multiply(M(...KN)));
  knobPivot.add(knob);
  group.add(knobPivot);

  /* ================================================================ 動き */
  const local = (x, y, z) => { const v = new THREE.Vector3(x, y, z).applyMatrix4(head); return [v.x, v.y, v.z]; };
  const onKnob = local(KN[0] - 0.026, KN[1] - 0.056, KN[2] - 0.006);
  const onHead = local(0.082, -0.118, -0.020);
  /* のぞく 1 → 顔を上げる 0 → のぞく 1 */
  const LEAN = [[0, 1], [2.05, 1], [2.85, 0], [7.75, 0], [8.75, 1], [LOOP, 1]];
  /* 合焦: 小刻みに回しては止める。行き過ぎて少し戻す */
  const FOCUS = [[0, 0.10], [0.14, 0], [0.50, 0.62], [0.66, 0.62], [0.98, 1], [1.16, 1], [1.42, 0.62], [1.60, 0.62], [1.80, 0.80], [8.70, 0.80], [9.02, 0.30], [9.20, 0.30], [9.52, 0.56], [9.68, 0.56], [LOOP, 0.10]];
  /* 合焦に合わせて目を寄せ直す。ひじと胴が一緒に動く */
  const PEER = [[0, 0], [0.45, 0.2], [1.05, 1], [1.40, 0.75], [2.0, 0], [8.8, 0], [9.35, 0.8], [LOOP, 0]];
  /* 右手: つまみ → 横へ出し、手のひらを上にして「もう少し上」を 2 回 → 手のひらを向けて止め → つまみへ */
  const HAND = [[0, onKnob], [2.35, onKnob], [2.75, [-0.22, 1.30, 0.37]], [3.35, [-0.51, 1.19, 0.25]], [3.95, [-0.56, 1.53, 0.15]], [4.35, [-0.53, 1.29, 0.22]], [4.88, [-0.56, 1.61, 0.13]],
    [5.40, [-0.555, 1.595, 0.14]], [5.85, [-0.48, 1.57, 0.28]], [6.65, [-0.47, 1.55, 0.28]], [7.30, [-0.26, 1.33, 0.35]], [8.05, onKnob], [LOOP, onKnob]];
  const PALM = [[0, [0.92, 0.10, -0.25]], [2.35, [0.92, 0.10, -0.25]], [3.25, [0.15, 1, 0.05]], [3.95, [0.60, 0.80, 0.15]], [4.35, [0.25, 1, 0.05]], [4.88, [0.62, 0.78, 0.20]], [5.40, [0.60, 0.76, 0.30]], [5.85, [0.30, 0.10, 1]], [6.65, [0.30, 0.05, 1]], [7.30, [0.80, 0.10, 0.2]], [8.05, [0.92, 0.10, -0.25]], [LOOP, [0.92, 0.10, -0.25]]];
  const FING = [[0, [0.22, 0.90, 0.38]], [2.35, [0.22, 0.90, 0.38]], [2.75, [-0.15, 0.45, 0.85]], [3.35, [-0.86, 0.10, 0.45]], [3.72, [-0.88, 0.10, 0.36]], [4.05, [-0.70, 0.68, 0.28]], [4.35, [-0.84, 0.32, 0.38]], [4.62, [-0.88, 0.10, 0.34]], [5.00, [-0.66, 0.74, 0.26]], [5.40, [-0.68, 0.70, 0.26]],
    [5.62, [-0.46, 0.88, 0.20]], [5.85, [-0.14, 1, 0.05]], [6.65, [-0.12, 1, 0.0]], [7.30, [0.1, 0.6, 0.8]], [8.05, [0.22, 0.90, 0.38]], [LOOP, [0.22, 0.90, 0.38]]];
  const GRIP = [[0, 0.62], [2.25, 0.62], [2.70, 0.30], [3.35, 0.12], [5.40, 0.10], [5.85, 0.03], [6.65, 0.06], [7.30, 0.35], [8.05, 0.62], [LOOP, 0.62]];
  /* 視線が先に標尺へ行き、手が後から動く */
  const LOOK = [[0, -0.02], [1.95, -0.02], [2.55, 0.20], [7.55, 0.20], [8.35, -0.02], [LOOP, -0.02]];
  const NOD = [[0, -0.13], [2.00, -0.13], [2.70, -0.06], [3.70, -0.02], [4.05, -0.08], [4.40, -0.02], [4.95, -0.09], [6.00, -0.05], [6.28, 0.24], [6.52, -0.03], [6.76, 0.16], [7.04, -0.02], [7.80, -0.06], [8.70, -0.13], [LOOP, -0.13]];
  /* 標尺の的。合図から少し遅れて上がり、行き過ぎて戻す。次の測点へは 2 段で下がる */
  const RISE = [[0, 0.22], [0.40, 0], [3.75, 0], [4.30, 0.44], [4.62, 0.48], [5.35, 1.05], [5.65, 1], [8.90, 1], [9.38, 0.36], [9.66, 0.36], [LOOP, 0.22]];
  const LIFT = [[0, 0], [3.30, -0.2], [3.95, 1], [4.35, 0.2], [4.88, 1.1], [5.50, 0.8], [6.65, 0.3], [7.3, 0], [LOOP, 0]];
  const beat = Math.PI * 2 / 8.5;       // 呼吸の周期をループの長さに合わせる

  return {
    group, yaw: YAW, loop: LOOP, helmet: true,
    frame: { box: [2.14, 2.38], at: [0.03, 0.985, 0], az: -0.03, el: 0.07 },
    wide: { box: [3.10, 2.72], at: [0.03, 0.99, 0], az: -0.03, el: 0.08 },
    pose(t, P) {
      const lean = keys(t, LEAN), look = keys(t, LOOK), nod = keys(t, NOD), lift = keys(t, LIFT), turn = keys(t, FOCUS), peer = keys(t, PEER);
      P.breathe(t * beat, 1 - 0.65 * lean);
      P.hips([0.004 - 0.030 * (1 - lean) - 0.012 * lift + 0.010 * peer, -0.016 * lean - 0.004 - 0.012 * peer, 0.030 * lean - 0.016 * (1 - lean)], 0.03 * lean, 0.02);
      P.spine(0.145 * lean - 0.015 * (1 - lean) + 0.016 * peer, 0.05 + 0.10 * (1 - lean) - 0.05 * lift, 0.05 * lift);
      P.head(look + 0.05 * lift, nod + 0.02 * lean, -0.05 * lean - 0.035 * peer - 0.02 * lift);
      P.foot('L', [0.030, 0.090, 0.22]);
      P.foot('R', [-0.035, -0.070, -0.10]);
      const near = 1 - ease(t, 2.30, 2.60) + ease(t, 7.9, 8.1);       // つまみに触れている間だけ指先も回る
      const h = keys(t, HAND), d = keys(t, FING), r = (turn - 0.4) * 0.45 * near;
      h[1] += r * 0.020; d[1] += r * 0.12; d[2] -= r * 0.45;
      P.arm('R', h, { at: 'grip', palm: keys(t, PALM), dir: d, pole: [-0.55 + 0.15 * (1 - near) - (r * 1.1 + peer * 0.22), -1, -0.25], curl: keys(t, GRIP) });
      P.arm('L', onHead, { at: 'grip', palm: [-0.80, -0.35, 0.10], dir: [-0.16, 0.22, 0.95], pole: [0.55 + 0.25 * peer, -1, -0.2], curl: 0.42 });
    },
    update(t, k) {
      stage.set(k);
      knob.rotation.x = keys(t, FOCUS) * 1.5;
      target.position.y = 1.235 + keys(t, RISE) * 0.105;
      target.scale.setScalar(Math.max(0.001, ease(k, 0.62, 0.86)));
    },
    enter() { stage.reset(); },
  };
}
