/* ==========================================================================
   js/jobs/dog.js — 犬の場面: 相棒「ファントム・パピヨン」との夜の散歩
   ・犬は骨入りの 1 メッシュ（描画 1 回）。下地は距離関数へ巻きつけた滑らかな面、
     その上に毛の房を毛流れに沿って植える。毛の房の法線は下地の面に合わせ、紙細工に見せない。
   ・歩みは速歩（対角の 2 脚がそろう）。足先は床と同じ速さで後ろへ運び、滑らせない。
   ・床の絵・縁の植え込み・足元灯は同じ速さで -Z へ流れ、円い台の端で育って縮む。
   ========================================================================== */

/* ---- 小さな計算道具（配列のベクトル） ---- */
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, k) => a + (b - a) * k;
const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const sat = v => Math.min(1, Math.max(0, v));
const step = (a, b, v) => { v = sat((v - a) / (b - a)); return v * v * (3 - 2 * v); };
const table = (pts, v) => {
  if (v <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (v <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (v - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]));
  return pts[pts.length - 1][1];
};
const TAU = Math.PI * 2;

function seeded(seed) {
  let s = seed | 0;
  return () => {
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const DICE = (() => { const r = seeded(4099), a = new Float32Array(8192); for (let i = 0; i < 8192; i++) a[i] = r(); return a; })();
function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const o = i * 57 + j * 1301 + k * 3571, q = n => DICE[(o + n) & 8191];
  const a = q(0), c = q(1301), e = q(3571), g = q(4872);
  const ab = a + (q(57) - a) * u, cd = c + (q(1358) - c) * u, ef = e + (q(3628) - e) * u, gh = g + (q(4929) - g) * u;
  const l = ab + (cd - ab) * v, m = ef + (gh - ef) * v;
  return l + (m - l) * w;
}

/* ---- 距離関数（犬の下地の形） ---- */
const ell = (p, c, r) => {
  const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2];
  const k0 = Math.hypot(x / r[0], y / r[1], z / r[2]), k1 = Math.hypot(x / (r[0] * r[0]), y / (r[1] * r[1]), z / (r[2] * r[2]));
  return k1 < 1e-7 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1;
};
const cone = (p, a, b, ra, rb) => {
  const ab = add(b, a, -1), ap = add(p, a, -1), h = sat(dot(ap, ab) / dot(ab, ab));
  return Math.hypot(...add(ap, ab, -h)) - lerp(ra, rb, h);
};
const join = (a, b, k) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - h * h * k * 0.25; };
const carve = (a, b, k) => -join(-a, b, k);

/* ---- 骨 ---- */
const B = { body: 0, neck: 1, head: 2, jaw: 3, earL: 4, earL2: 5, earR: 6, earR2: 7, tail: 8, leg: 12, charm: 24 };
const HC = [0, 0.378, 0.180], HS = 1.25;                       // 頭の中心と倍率
/* 尾は犬の左へ倒す。真後ろに立てると、正面から見た時に両耳の間へ白いとさかのように突き出る */
const TAIL = [[0, 0.262, -0.128], [0.016, 0.326, -0.175], [0.046, 0.382, -0.164], [0.070, 0.408, -0.116], [0.082, 0.398, -0.060]];
/* 脚の関節 [y, z]: 付け根・ひじ(ひざ)・手首(飛節)・足先 */
const FORE = { x: 0.035, j: [[0.215, 0.070], [0.150, 0.052], [0.062, 0.079], [0, 0.094]] };
const HIND = { x: 0.036, j: [[0.216, -0.092], [0.152, -0.066], [0.073, -0.138], [0, -0.116]] };

/* ---- 速さと周期。1 ループ = DJ の歩行 8 周 = 犬 28 歩 = 床の絵 4 枚分 ---- */
const LOOP = 1.2333333333 * 8, SPEED = 1.21, GAIT = 28 / LOOP, DUTY = 0.42;
const DISC = 1.36, TILE = SPEED * LOOP / 4;
const DOG_AT = [0.58, 0, 0.38], SIZE = 1.09;                    // 犬の立ち位置と倍率

export default function make(kit) {
  const { THREE, keys } = kit;
  const group = kit.group();
  const lamp = lampLight(THREE);
  const ground = makeGround(kit, lamp);
  const dog = makeDog(kit, lamp);
  dog.root.position.set(...DOG_AT);
  dog.root.scale.setScalar(SIZE);
  const lead = kit.rope('#d79a2b', 0.0052, { steps: 40, seg: 6, rough: 0.5 });
  group.add(ground.group, dog.root, lead);

  /* 目線の芝居。t=0 で目が合い、それぞれ前を見て、犬が先にもう一度見上げる */
  const DOG_LOOK = [[0, [-0.20, -0.42, -0.20]], [1.15, [-0.23, -0.45, -0.23]], [1.75, [0.06, -0.02, 0]], [3.0, [0.04, 0.03, 0]], [3.6, [0.34, 0.10, 0.05]], [4.5, [0.30, 0.12, 0.04]], [5.1, [-0.04, 0.00, 0]],
    [5.9, [-0.02, -0.02, 0]], [6.45, [-0.21, -0.39, -0.16]], [7.5, [-0.23, -0.42, -0.19]], [8.05, [0.05, -0.04, 0]], [8.8, [0.03, -0.02, 0]], [9.4, [-0.20, -0.42, -0.20]], [LOOP, [-0.20, -0.42, -0.20]]];
  const DJ_LOOK = [[0, [0.34, 0.25]], [1.5, [0.34, 0.26]], [2.5, [0.02, 0.03]], [4.1, [-0.10, 0.00]], [5.6, [0.00, 0.03]], [6.8, [0.04, 0.05]], [7.6, [0.34, 0.25]], [LOOP, [0.34, 0.25]]];
  const wrapT = t => (t % LOOP + LOOP) % LOOP;
  const hand = [0.37, 1.00, 0.20];
  const V = () => new THREE.Vector3(), nape = V(), pts = Array.from({ length: 8 }, V);

  return {
    group, yaw: -0.22, loop: LOOP, walk: true,
    frame: { box: [1.62, 2.03], at: [0.13, 0.82, 0], az: 0.08, el: -0.012 },
    wide: { box: [2.7, 2.03], at: [0.13, 0.82, 0], az: 0.08, el: 0.02 },
    pose(t, P) {
      /* 歩調に合わせて手をわずかに揺らし、腕だけ宙に止まって見えるのを防ぐ */
      const u = Math.sin(t / LOOP * TAU * 8), [yaw, pitch] = keys(t, DJ_LOOK);
      hand[0] = 0.370 + 0.006 * u; hand[1] = 1.000 + 0.010 * Math.sin(t / LOOP * TAU * 16); hand[2] = 0.205 + 0.018 * u;
      P.spine(0.02 + pitch * 0.12, yaw * 0.22, -yaw * 0.06);
      P.head(yaw * 0.95, pitch * 0.95, yaw * 0.12);
      P.arm('L', hand, { at: 'grip', palm: [-1, -0.10, -0.15], dir: [-0.12, -0.42, 1], pole: [0.55, -0.6, -0.8], curl: 0.95 });
    },
    update(t, k) {
      const look = keys(t, DOG_LOOK), lag = keys(wrapT(t - 0.14), DOG_LOOK);
      dog.animate(t, look, lag);
      ground.scroll(t, k, dog.feet);
      /* リード: 手の輪 → たるみ → 首輪の後ろ */
      dog.nape(nape, group);
      const [hx, hy, hz] = hand, sway = Math.sin(t / LOOP * TAU * 14 - 0.6) * 0.012;
      pts[0].set(hx + 0.004, hy + 0.040, hz + 0.012); pts[1].set(hx + 0.050, hy + 0.050, hz - 0.020); pts[2].set(hx + 0.058, hy - 0.020, hz - 0.030); pts[3].set(hx + 0.006, hy - 0.052, hz - 0.004);
      pts[4].set(hx + 0.012, hy - 0.16, hz + 0.004);
      pts[5].set(kit.mix(hx, nape.x, 0.40) + sway, kit.mix(hy, nape.y, 0.56) - 0.075, kit.mix(hz, nape.z, 0.30) - 0.03);
      pts[6].set(kit.mix(hx, nape.x, 0.80) + sway * 1.3, kit.mix(hy, nape.y, 0.90) - 0.055, kit.mix(hz, nape.z, 0.72) - 0.055);
      pts[7].copy(nape);
      lead.set(pts);
    },
  };
}

/* ==========================================================================
   足元灯のあかり: ライトは足せないので、床・植え込み・犬の材質の中で 2 灯分だけ計算する
   ========================================================================== */
function lampLight(THREE) {
  const uLamp = { value: [new THREE.Vector4(0, -9, 0, 0), new THREE.Vector4(0, -9, 0, 0)] };
  return {
    uLamp,
    pars: `uniform vec4 uLamp[2];
      vec3 lampGlow( vec3 n, vec3 p, float soft ) {
        vec3 sum = vec3( 0.0 );
        for ( int i = 0; i < 2; i ++ ) {
          vec3 l = ( viewMatrix * vec4( uLamp[i].xyz, 1.0 ) ).xyz + p;
          float d2 = dot( l, l );
          sum += max( 0.0, ( dot( n, l * inversesqrt( d2 ) ) + soft ) / ( 1.0 + soft ) ) * uLamp[i].w / ( d2 + 0.035 );
        }
        return sum * vec3( 1.0, 0.60, 0.27 );
      }
`,
  };
}

/* ==========================================================================
   床と縁の植え込み。円い台の外では高さ 0、内側へ入るほど育つ
   ========================================================================== */
function makeGround(kit, lamp) {
  const { THREE } = kit;
  const group = new THREE.Group(), rand = seeded(77), rr = (a, b) => a + (b - a) * rand();
  const shift = { value: 0 }, grow = { value: 1 }, uPaw = { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) }, uDog = { value: new THREE.Vector2(DOG_AT[0], DOG_AT[2]) };
  const PATH = [-0.72, 0.81];

  /* ---- 床の絵: 幅 2×DISC、奥行き TILE で 1 枚。上下がつながる ---- */
  const S = 1024, X = x => (x / (2 * DISC) + 0.5) * S, map = kit.canvas(S, S, g => {
    const mix = (a, b, k) => a.map((v, i) => Math.round(lerp(v, b[i], k))), css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    g.fillStyle = '#18221a'; g.fillRect(0, 0, S, S);
    /* 芝 */
    for (let i = 0; i < 9000; i++) {
      const x = rand() * S, y = rand() * S, l = rr(5, 15), c = mix([20, 30, 18], [62, 80, 42], rand() * rand());
      if (x > X(PATH[0]) + 6 && x < X(PATH[1]) - 6) continue;
      g.strokeStyle = css(c, 0.85); g.lineWidth = rr(1, 2.4);
      const dx = rr(-4, 4);
      for (const o of [0, -S, S]) { if (y + o < -20 || y + o > S + 20) continue; g.beginPath(); g.moveTo(x, y + o); g.lineTo(x + dx, y + o - l); g.stroke(); }
    }
    /* 目地と敷石。30 段 × 半枚ずらし */
    const x0 = X(PATH[0]), x1 = X(PATH[1]), kerb = 24, rows = 30, h = S / rows, w = (x1 - x0 - kerb * 2) / 8;
    g.fillStyle = '#24201d'; g.fillRect(x0, 0, x1 - x0, S);
    g.save(); g.beginPath(); g.rect(x0 + kerb, 0, x1 - x0 - kerb * 2, S); g.clip();
    for (let r = 0; r < rows; r++) for (let c = -1; c < 9; c++) {
      const x = x0 + kerb + (c + (r % 2) * 0.5) * w, y = r * h, v = rand(), col = mix(mix([64, 58, 53], [84, 75, 66], v), [78, 62, 55], rand() * 0.5);
      g.fillStyle = css(col); g.beginPath(); g.roundRect(x + 1.6, y + 1.6, w - 3.2, h - 3.2, 4); g.fill();
      g.fillStyle = css(mix(col, [205, 190, 168], 0.20), 0.7); g.fillRect(x + 4, y + 2.2, w - 8, 1.8);
      g.fillStyle = 'rgba(20,16,14,.35)'; g.fillRect(x + 4, y + h - 4.4, w - 8, 2);
      for (let k = 0; k < 9; k++) { g.fillStyle = rand() < 0.5 ? 'rgba(30,25,22,.20)' : 'rgba(200,186,166,.13)'; g.fillRect(x + rr(4, w - 8), y + rr(4, h - 8), rr(1, 5), rr(1, 3)); }
    }
    g.restore();
    /* 縁石 */
    [x0, x1 - kerb].forEach(x => { for (let r = 0; r < 10; r++) { const y = r * S / 10, col = mix([92, 88, 82], [112, 106, 97], rand()); g.fillStyle = css(col); g.beginPath(); g.roundRect(x + 1.5, y + 1.5, kerb - 3, S / 10 - 3, 4); g.fill(); g.fillStyle = 'rgba(230,220,200,.35)'; g.fillRect(x + 4, y + 3, 2.5, S / 10 - 6); } });
  });
  map.tex.wrapS = map.tex.wrapT = THREE.RepeatWrapping;

  const share = sh => { sh.uniforms.uLamp = lamp.uLamp; sh.uniforms.uShift = shift; sh.uniforms.uGrow = grow; sh.uniforms.uPaw = uPaw; sh.uniforms.uDog = uDog; };
  const CLIP = 'outgoingLight /= 1.0 + 0.9 * dot( outgoingLight, vec3( 0.3333 ) );\n#include <opaque_fragment>';   // 点光源の近くで色が飛ぶのを抑える
  const topMat = new THREE.MeshStandardMaterial({ map: map.tex, roughness: 0.86, metalness: 0 });
  topMat.onBeforeCompile = sh => {
    share(sh);
    sh.vertexShader = 'uniform float uShift;\nvarying vec2 vXZ;\n' + sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vXZ = position.xz; vMapUv = vec2( position.x / ${(2 * DISC).toFixed(4)} + 0.5, - ( position.z + uShift ) / ${TILE.toFixed(6)} );`);
    sh.fragmentShader = lamp.pars + 'varying vec2 vXZ;\nuniform vec3 uPaw[4];\nuniform vec2 uDog;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        { vec2 q = ( vXZ - uDog - vec2( 0.0, 0.01 ) ) / vec2( 0.105, 0.21 ); float dark = 0.62 * exp( - dot( q, q ) );
          for ( int i = 0; i < 4; i ++ ) { vec2 e = ( vXZ - uPaw[i].xy ) / 0.026; dark = max( dark, 0.85 * exp( - dot( e, e ) ) * clamp( 1.0 - uPaw[i].z / 0.035, 0.0, 1.0 ) ); }
          diffuseColor.rgb *= 1.0 - dark; }`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * lampGlow( normal, vViewPosition, 0.02 );')
      .replace('#include <opaque_fragment>', CLIP);
  };
  const disc = new THREE.CircleGeometry(DISC, 72); disc.rotateX(-Math.PI / 2);
  const top = new THREE.Mesh(disc, topMat); top.position.y = -0.003;

  /* ---- 植え込み・草・足元灯・台の側面を 1 メッシュに。aAnchor = [x, z, 1 流れる / 0 動かない] ---- */
  const o = { p: [], n: [], c: [], a: [], g: [], i: [] }, tc = new THREE.Color();
  const vert = (p, n, c, a, glow = 0) => { o.p.push(...p); o.n.push(...n); o.c.push(...c); o.a.push(...a); o.g.push(glow); return o.p.length / 3 - 1; };
  const col = h => { tc.set(h); return [tc.r, tc.g, tc.b]; };
  const put = (geo, c, a, off, glow) => { const q = geo.index ? geo.toNonIndexed() : geo, P = q.attributes.position, N = q.attributes.normal; for (let i = 0; i < P.count; i++) o.i.push(vert([P.getX(i) + off[0], P.getY(i) + off[1], P.getZ(i) + off[2]], [N.getX(i), N.getY(i), N.getZ(i)], c, a, glow)); };
  const GREEN = ['#1f3320', '#2c4a2a', '#3f6136', '#54753f'].map(col), BLOOM = ['#cdb98c', '#d9a850'].map(col);
  function bush(x, z, r, h) {
    const a = [x, z, 1], core = new THREE.IcosahedronGeometry(1, 0); core.scale(r * 0.86, h * 0.45, r * 0.86);
    { const P = core.attributes.position, N = core.attributes.normal; for (let i = 0; i < P.count; i++) N.setXYZ(i, ...norm([P.getX(i), P.getY(i), P.getZ(i)])); }
    put(core, col('#22361f'), a, [0, h * 0.46, 0]);
    const n = Math.round(122 * (r / 0.14));
    for (let i = 0; i < n; i++) {
      const y = 1 - 1.75 * (i + 0.5) / n, k = Math.sqrt(Math.max(0, 1 - y * y)), th = i * 2.39996 + rr(-0.3, 0.3), d = norm([k * Math.cos(th), y, k * Math.sin(th)]), s = rr(0.86, 1.08);
      const p = [d[0] * r * s, h * 0.5 + d[1] * h * 0.5 * s, d[2] * r * s]; if (p[1] < 0.012) p[1] = 0.012;
      const u = norm(cross(d, [rr(-1, 1), rr(-0.3, 1), rr(-1, 1)])), v = norm(add(cross(d, u), d, 0.55)), bloom = rand() < 0.07 && y > -0.1, l = bloom ? 0.0075 : rr(0.018, 0.028), w = bloom ? 0.0075 : l * 0.5;
      const c = mul(bloom ? BLOOM[rand() * 2 | 0] : GREEN[Math.min(3, (rand() * 1.5 + (y + 1) * 1.1) | 0)], rr(0.86, 1.1)), nn = norm(add(d, [0, 0.25, 0]));
      const q = [add(p, v, -l), add(p, u, w), add(p, v, l), add(p, u, -w)].map((e, j) => vert(add(e, d, j === 2 ? 0.008 : 0), nn, mul(c, j === 0 ? 0.6 : 1), a));
      o.i.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    }
  }
  function grass(x, z, n, h) {
    for (let i = 0; i < n; i++) { const t = rand() * TAU, d = [Math.cos(t), 0, Math.sin(t)], b = mul(d, rr(0, 0.022)), w = [-d[2] * 0.0035, 0, d[0] * 0.0035], c = GREEN[1 + (rand() * 3 | 0)], a = [x, z, 1], nn = norm(add(d, [0, 1.2, 0]));
      o.i.push(vert(add(b, w), nn, mul(c, 0.5), a), vert(add(b, w, -1), nn, mul(c, 0.5), a), vert(add(add(b, d, rr(0.012, 0.03)), [0, h * rr(0.7, 1.2), 0]), nn, c, a)); }
  }
  /* t=0 で右の灯りが犬のすぐ脇を照らし、左の灯りが奥に見える位置。スマホの狭い枠（中心から約 0.8m）にも入る */
  const LAMPS = [[-0.815, 0.816 * TILE, 0.290], [0.905, 0.095 * TILE, 0.290]];
  LAMPS.forEach(([x, z, h]) => {
    const a = [x, z, 1], dark = col('#2b2a2c');
    put(new THREE.CylinderGeometry(0.034, 0.038, 0.014, 14), dark, a, [0, 0.007, 0]);
    put(new THREE.CylinderGeometry(0.0165, 0.0185, h - 0.062, 12), dark, a, [0, (h - 0.062) / 2, 0]);
    put(new THREE.CylinderGeometry(0.0225, 0.0225, 0.046, 14, 1, true), col('#ffb45c'), a, [0, h - 0.040, 0], 1);
    put(new THREE.CylinderGeometry(0.030, 0.036, 0.012, 14), dark, a, [0, h - 0.011, 0]);
  });
  const near = (x, z) => LAMPS.some(l => Math.hypot(l[0] - x, Math.abs((z - l[1]) % TILE)) < 0.15);
  for (let i = 0; i < 9; i++) {
    const z = i / 9 * TILE;
    [[-1.06, 0.13], [1.09, 0.12]].forEach(([x, r]) => { const q = z + rr(-0.05, 0.05) + (x > 0 ? 0.12 : 0); bush(x + rr(-0.02, 0.05), q, r * rr(0.95, 1.25), rr(0.17, 0.25)); });
  }
  for (let i = 0; i < 46; i++) { const l = i % 2, x = l ? rr(PATH[1] + 0.03, PATH[1] + 0.13) : rr(PATH[0] - 0.14, PATH[0] - 0.03), z = i / 46 * TILE; if (!near(x, z)) grass(x, z, 6, rr(0.035, 0.065)); }
  put(new THREE.CylinderGeometry(DISC, DISC + 0.015, 0.07, 72, 1, true), col('#131a29'), [0, 0, 0], [0, -0.039, 0]);
  { const t = new THREE.TorusGeometry(DISC + 0.006, 0.0055, 5, 90); t.rotateX(Math.PI / 2); put(t, col('#ffcf8a'), [0, 0, 0], [0, -0.012, 0], 0.40); }

  const geo = new THREE.BufferGeometry();
  [['position', o.p, 3], ['normal', o.n, 3], ['color', o.c, 3], ['aAnchor', o.a, 3], ['aGlow', o.g, 1]].forEach(([n, d, k]) => geo.setAttribute(n, new THREE.Float32BufferAttribute(d, k)));
  geo.setIndex(o.i);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    share(sh);
    sh.vertexShader = 'attribute vec3 aAnchor;\nattribute float aGlow;\nuniform float uShift;\nuniform float uGrow;\nvarying float vGlow;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = position; vGlow = aGlow;
      if ( aAnchor.z > 0.5 ) {
        float z = mod( aAnchor.y - uShift + ${(TILE / 2).toFixed(6)}, ${TILE.toFixed(6)} ) - ${(TILE / 2).toFixed(6)};
        float g = smoothstep( 0.05, 0.27, ${DISC.toFixed(3)} - length( vec2( aAnchor.x, z ) ) ) * uGrow;
        transformed = vec3( aAnchor.x, 0.0, z ) + position * vec3( mix( 0.12, 1.0, g ), g, mix( 0.12, 1.0, g ) );
        if ( g < 0.002 ) transformed = vec3( aAnchor.x, -0.02, z );
      }`);
    sh.fragmentShader = lamp.pars + 'varying float vGlow;\n' + sh.fragmentShader
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * ( vGlow * 2.4 + lampGlow( normal, vViewPosition, 0.35 ) );')
      .replace('#include <opaque_fragment>', CLIP);
  };
  const props = new THREE.Mesh(geo, mat); props.frustumCulled = false;
  group.add(top, props);

  const w = new THREE.Vector3(), wrapZ = z => ((z + TILE / 2) % TILE + TILE) % TILE - TILE / 2;
  function scroll(t, k, feet) {
    shift.value = (SPEED * t) % TILE;
    grow.value = k * k * (3 - 2 * k);
    LAMPS.forEach(([x, z0, h], i) => {
      const z = wrapZ(z0 - shift.value), g = step(0.05, 0.27, DISC - Math.hypot(x, z)) * grow.value;
      w.set(x, Math.max(0.01, h * g - 0.03), z); group.localToWorld(w);
      lamp.uLamp.value[i].set(w.x, w.y, w.z, 0.95 * g);
    });
    feet.forEach((f, i) => uPaw.value[i].set(DOG_AT[0] + f[0] * SIZE, DOG_AT[2] + f[1] * SIZE + 0.004, f[2]));
  }
  return { group, scroll };
}

/* ==========================================================================
   犬
   ========================================================================== */
function makeDog(kit, lamp) {
  const { THREE } = kit;
  const rand = seeded(20260829), rr = (a, b) => a + (b - a) * rand();
  const out = { p: [], n: [], c: [], uv: [], m: [], si: [], sw: [], i: [] };
  const FUR = [0.88, 0, 0], PLAIN = [0.75, 0.25], CLUMPS = 4;               // [粗さ, 金属, 自発光] / 無地の UV
  const tmp = new THREE.Color();
  const lin = (r, g, b) => { tmp.setRGB(sat(r), sat(g), sat(b), THREE.SRGBColorSpace); return [tmp.r, tmp.g, tmp.b]; };
  const hex = h => { tmp.set(h); return [tmp.r, tmp.g, tmp.b]; };

  function vert(p, n, c, uv, m, skin) {
    out.p.push(p[0], p[1], p[2]); out.n.push(n[0], n[1], n[2]); out.c.push(c[0], c[1], c[2]);
    out.uv.push(uv[0], uv[1]); out.m.push(m[0], m[1], m[2]);
    for (let k = 0; k < 4; k++) { out.si.push(skin[k] ? skin[k][0] : 0); out.sw.push(skin[k] ? skin[k][1] : 0); }
    return out.p.length / 3 - 1;
  }

  /* ---- 形 ---- */
  const bodySdf = q => {
    const p = [Math.abs(q[0]), q[1], q[2]];
    let d = ell(p, [0, 0.214, 0.052], [0.053, 0.066, 0.086]);
    d = join(d, ell(p, [0, 0.224, -0.045], [0.046, 0.050, 0.090]), 0.03);
    d = join(d, ell(p, [0, 0.224, -0.098], [0.051, 0.052, 0.050]), 0.03);
    d = join(d, ell(p, [0, 0.212, 0.112], [0.043, 0.058, 0.040]), 0.03);
    d = join(d, ell(p, [0.030, 0.205, 0.070], [0.026, 0.048, 0.036]), 0.02);
    d = join(d, cone(p, [0, 0.250, 0.088], [0, 0.350, 0.154], 0.052, 0.039), 0.035);
    return d;
  };
  const headSdf = q => {
    const p = [Math.abs(q[0]), q[1], q[2]];
    let d = ell(p, [0, 0.002, -0.008], [0.039, 0.036, 0.043]);
    d = join(d, ell(p, [0.014, 0.012, 0.014], [0.018, 0.015, 0.018]), 0.012);
    d = join(d, ell(p, [0.020, -0.014, 0.006], [0.019, 0.019, 0.028]), 0.012);
    d = join(d, cone(p, [0, -0.0115, 0.028], [0, -0.0150, 0.0635], 0.0174, 0.0116), 0.011);
    d = join(d, ell(p, [0.0060, -0.0190, 0.056], [0.0094, 0.0084, 0.015]), 0.006);
    return carve(d, ell(p, [0.0250, 0.0040, 0.0390], [0.0085, 0.0075, 0.0085]), 0.006);
  };
  const grad = (f, p) => { const e = 0.0006; return norm([f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]), f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]), f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e])]); };

  /* 軸 path(t)→{o,a,k} から放射状に進み、最初に外へ出た点を面にする。k は端を丸く閉じる傾き */
  function wrap(sdf, path, rings, segs, max) {
    const g = { rings, segs, p: [], n: [] };
    for (let i = 0; i <= rings; i++) {
      const { o, a, k } = path(i / rings), up = [0, a[2], -a[1]];
      for (let j = 0; j <= segs; j++) {
        const th = -Math.PI / 2 + j / segs * TAU, c = Math.cos(k), s = Math.sin(k);
        const d = norm(add(mul(a, c), add([Math.cos(th), 0, 0], up, Math.sin(th)), s));
        let r = 0;
        for (let q = 0; q < 70 && r < max; q++) { const v = sdf(add(o, d, r)); if (v > -0.00006) break; r += Math.max(0.00008, -v * 0.75); }
        const p = add(o, d, r);
        g.p.push(p); g.n.push(grad(sdf, p));
      }
    }
    return g;
  }
  /* 面を登録する */
  function skinGrid(g, xf, color, uvOf, skinOf, mat = FUR) {
    const w = g.segs + 1, base = out.p.length / 3;
    for (let i = 0; i <= g.rings; i++) for (let j = 0; j <= g.segs; j++) {
      const k = i * w + j;
      vert(xf ? xf(g.p[k]) : g.p[k], g.n[k], color(g.p[k], g.n[k]), uvOf(j / g.segs, i / g.rings), mat, skinOf(g.p[k]));
    }
    for (let i = 0; i < g.rings; i++) for (let j = 0; j < g.segs; j++) {
      const a = base + i * w + j;
      out.i.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
    }
  }
  const point = (g, u, v) => {                                   // 絵を描く時用。位置だけを速く求める
    const x = u * g.segs, y = v * g.rings, j = Math.min(g.segs - 1, x | 0), i = Math.min(g.rings - 1, y | 0), w = g.segs + 1, k = i * w + j;
    const a = g.p[k], b = g.p[k + 1], c = g.p[k + w], d = g.p[k + w + 1], fx = x - j, fy = y - i, wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
    return [a[0] * wa + b[0] * wb + c[0] * wc + d[0] * wd, a[1] * wa + b[1] * wb + c[1] * wc + d[1] * wd, a[2] * wa + b[2] * wb + c[2] * wc + d[2] * wd];
  };
  const at = (g, u, v) => {
    const x = u * g.segs, y = v * g.rings, j = Math.min(g.segs - 1, x | 0), i = Math.min(g.rings - 1, y | 0), w = g.segs + 1, k = i * w + j;
    return [lerp3(lerp3(g.p[k], g.p[k + 1], x - j), lerp3(g.p[k + w], g.p[k + w + 1], x - j), y - i),
      norm(lerp3(lerp3(g.n[k], g.n[k + 1], x - j), lerp3(g.n[k + w], g.n[k + w + 1], x - j), y - i))];
  };

  /* 毛の房: 根元 p から dir へ伸び、先は bend へ流れる 2 枚つなぎの帯。毛先の割れは絵の透明部分で抜く */
  function tuft(p, n, dir, len, wid, col, skin, o = {}) {
    const d1 = norm(dir), d2 = norm(add(d1, o.bend || [0, -0.35, 0]));
    const mid = add(p, d1, len * 0.48), tip = add(mid, d2, len * 0.52);
    const side = norm(cross(d1, n)), side2 = norm(add(side, d1, rr(-0.12, 0.12)));
    const nl = norm(add(n, side, -0.40)), nr = norm(add(n, side, 0.40)), t1 = norm(add(nl, d2, 0.2)), t2 = norm(add(nr, d2, 0.2));
    const root = mul(col, o.root === undefined ? 0.80 : o.root), end = o.tip || col, s2 = o.skinTip || skin;
    const v0 = rand() * CLUMPS | 0, flip = rand() < 0.5, u0 = 0.5 + (v0 + (flip ? 0.97 : 0.03)) / CLUMPS / 2, u1 = 0.5 + (v0 + (flip ? 0.03 : 0.97)) / CLUMPS / 2;
    const q = (c, d, h, nn, cc, u, v, sk) => vert(add(c, d, h), nn, cc, [u, 0.505 + v * 0.49], FUR, sk);
    const a = q(p, side, -wid * 0.42, nl, root, u0, 0, skin), b = q(p, side, wid * 0.42, nr, root, u1, 0, skin);
    const c = q(mid, side, -wid * 0.5, nl, col, u0, 0.48, skin), d = q(mid, side, wid * 0.5, nr, col, u1, 0.48, skin);
    const e = q(tip, side2, -wid * 0.44, t1, end, u0, 1, s2), f = q(tip, side2, wid * 0.44, t2, end, u1, 1, s2);
    out.i.push(a, b, c, b, d, c, c, d, e, d, f, e);
  }
  /* 面の上へ房を散らす。fn(p,n) が毛の指定を返した所だけ植える */
  function scatter(g, count, fn, range = [0, 1]) {
    for (let i = 0, k = 0; i < count && k < count * 30; k++) {
      const [p, n] = at(g, rand(), lerp(range[0], range[1], rand()));
      const h = fn(p, n);
      if (!h) continue;
      const t = add(h.dir, n, -dot(h.dir, n));
      tuft(h.at || add(p, n, -0.002), h.n || n, add(norm(t), n, h.lift === undefined ? 0.22 : h.lift), h.len, h.wid, h.col, h.skin, h);
      i++;
    }
  }

  /* ---- 色。黒は真っ黒にせず焦げ茶寄り（夜空に溶けないため） ---- */
  const WHITE = [0.955, 0.935, 0.900], BLACK = [0.140, 0.112, 0.112], BROWN = [0.26, 0.180, 0.135];
  const paint = (m, b, s) => { const k = lerp3(BLACK, BROWN, b); return mul(lerp3(WHITE, k, m), s); };
  const fbm = (p, f) => noise(p[0] * f + 9, p[1] * f + 5, p[2] * f + 3) * 0.65 + noise(p[0] * f * 2.3 + 40, p[1] * f * 2.3, p[2] * f * 2.3) * 0.35 - 0.5;
  function headMask(q) {
    const x = Math.abs(q[0]), y = q[1], z = q[2];
    const s = z - y * 0.9;
    const hw = table([[-0.052, 0.002], [-0.036, 0.0125], [-0.010, 0.0105], [0.014, 0.0062], [0.032, 0.0050], [0.043, 0.0095], [0.052, 0.0185], [0.062, 0.05]], s);
    const jag = fbm(q, 260) * 0.0045;
    const blaze = step(hw + 0.0016, hw - 0.0016, x + jag);
    const low = step(-0.0225, -0.0265, y + jag * 1.4 - Math.max(0, -z) * 0.12);
    return 1 - Math.max(blaze, low);
  }
  function headCol(q) {
    const m = headMask(q), x = Math.abs(q[0]);
    const e = Math.hypot(x - 0.0215, q[1] - 0.003, q[2] - 0.034);
    const brown = 0.25 + 0.55 * step(0.020, 0.010, e) + fbm(q, 90) * 0.5;
    return paint(m, sat(brown), 1);
  }
  function bodyMask(q) {
    const f = (c, r) => Math.hypot((q[0] - c[0]) / r[0], (q[1] - c[1]) / r[1], (q[2] - c[2]) / r[2]) - 1;
    const d = Math.min(f([0.018, 0.290, 0.000], [0.060, 0.070, 0.062]), f([-0.024, 0.285, -0.080], [0.052, 0.062, 0.050]), f([0.02, 0.280, -0.105], [0.040, 0.050, 0.034]));
    return step(0.10, -0.10, d + fbm(q, 48) * 0.55);
  }
  const bodyCol = q => paint(bodyMask(q), sat(0.2 + fbm(q, 40) * 0.6), 1);
  const linOf = c => lin(c[0], c[1], c[2]);

  /* ---- 骨への割り当て ---- */
  const NA = [0, 0.245, 0.085], NB = [0, 0.350, 0.155], NL = Math.hypot(0, NB[1] - NA[1], NB[2] - NA[2]), ND = norm(add(NB, NA, -1));
  const neckAt = p => dot(add(p, NA, -1), ND) / NL;
  const bodySkin = p => {
    const a = neckAt(p), h = step(0.80, 1.05, a), n = step(0.12, 0.75, a) * (1 - h);
    return [[B.body, 1 - n - h], [B.neck, n], [B.head, h]];
  };
  const HEAD = [[B.head, 1]];

  /* ---- 胴と首 ---- */
  const SP = [[0.224, -0.095], [0.223, -0.045], [0.222, 0.010], [0.224, 0.060], [0.254, 0.100], [0.303, 0.130], [0.345, 0.153], [0.372, 0.168]];
  const spine = t => {
    const x = sat(t) * (SP.length - 1), i = Math.min(SP.length - 2, x | 0), f = x - i, P = k => SP[Math.min(SP.length - 1, Math.max(0, k))];
    const c = q => { const a = P(i - 1)[q], b = P(i)[q], d = P(i + 1)[q], e = P(i + 2)[q]; return 0.5 * (2 * b + (d - a) * f + (2 * a - 5 * b + 4 * d - e) * f * f + (3 * b - 3 * d + e - a) * f * f * f); };
    return [0, c(0), c(1)];
  };
  const body = wrap(bodySdf, t => {
    const v = (t - 0.2) / 0.8;
    if (v <= 0) return { o: spine(0), a: [0, 0, 1], k: Math.PI - (t / 0.2) * Math.PI / 2 };
    return { o: spine(v), a: norm(add(spine(v + 0.02), spine(v - 0.02), -1)), k: Math.PI / 2 };
  }, 25, 18, 0.13);
  skinGrid(body, null, p => mul([1, 1, 1], lerp(0.74, 1, step(0.150, 0.215, p[1]))), (u, v) => [0.004 + u * 0.492, 0.504 + v * 0.492], bodySkin);

  /* ---- 頭 ---- */
  const H = p => add(HC, p, HS);
  const head = wrap(headSdf, t => ({ o: [0, lerp(0, -0.0150, step(0.36, 0.84, t)), lerp(-0.010, 0.062, step(0.34, 0.86, t))], a: norm([0, -0.10, 1]), k: Math.PI * (1 - t) }), 26, 22, 0.09);
  skinGrid(head, H, p => mul([1, 1, 1], lerp(0.72, 1, step(-0.030, -0.012, p[1]))), (u, v) => [0.004 + u * 0.492, 0.004 + v * 0.492], () => HEAD);

  /* ---- 脚 ---- */
  function leg(def, L, s, rows, col) {
    const [a, b, c, d] = def.j, base = B.leg + L * 3;
    const skin = p => {
      const y = p[1], k1 = step(b[0] + 0.018, b[0] - 0.018, y), k2 = step(c[0] + 0.013, c[0] - 0.010, y);
      return [[base, 1 - k1], [base + 1, k1 * (1 - k2)], [base + 2, k1 * k2]];
    };
    const segs = 9, g = { rings: rows.length - 1, segs, p: [], n: [] };
    rows.forEach(r => {
      for (let j = 0; j <= segs; j++) {
        const th = -Math.PI / 2 + j / segs * TAU;
        g.p.push([s * def.x + Math.cos(th) * r[2] + (r[4] || 0) * s, r[0], r[1] + Math.sin(th) * r[3]]);
        g.n.push([0, 0, 0]);
      }
    });
    const w = segs + 1;
    for (let i = 0; i <= g.rings; i++) for (let j = 0; j <= segs; j++) {
      const q = (ii, jj) => g.p[Math.min(g.rings, Math.max(0, ii)) * w + (jj + segs) % segs];
      let n = norm(cross(add(q(i, j + 1), q(i, j - 1), -1), add(q(i + 1, j), q(i - 1, j), -1)));
      if (rows[i][5]) n = norm(add(n, [0, -1, 0], rows[i][5]));
      g.n[i * w + j] = n;
    }
    skinGrid(g, null, p => mul(linOf(col(p)), lerp(0.62, 1, step(0.0, 0.03, p[1])) * lerp(1, 0.75, step(0.10, 0.16, p[1]))), (u, v) => [0.03 + u * 0.10, 0.76 + v * 0.12], skin);
    return { g, skin };
  }
  const legCol = p => bodyCol(p);
  const toes = (def, L, s) => [-0.0058, 0.0004, 0.0066].forEach(x => {
    const z = def.j[3][1], b = out.p.length / 3, pt = [[0.0125, 0.0128], [0.0085, 0.0178], [0.0020, 0.0180]];
    pt.forEach(([y, dz]) => [-1, 1].forEach(k => vert([s * def.x + x + k * 0.0009, y, z + 0.001 + dz - x * x * 95], [0, 0.4, 0.9], hex('#6d625c'), PLAIN, FUR, [[B.leg + L * 3 + 2, 1]])));
    out.i.push(b, b + 2, b + 1, b + 1, b + 2, b + 3, b + 2, b + 4, b + 3, b + 3, b + 4, b + 5);
  });
  const legs = [];
  [1, -1].forEach((s, i) => {
    legs[i] = leg(FORE, i, s, [[0.226, 0.074, 0.018, 0.026, -0.002], [0.180, 0.064, 0.0175, 0.0240], [0.150, 0.056, 0.0150, 0.0190], [0.112, 0.064, 0.0112, 0.0132], [0.080, 0.074, 0.0098, 0.0108],
      [0.058, 0.080, 0.0098, 0.0106], [0.034, 0.084, 0.0092, 0.0100], [0.018, 0.089, 0.0112, 0.0140], [0.008, 0.095, 0.0130, 0.0180], [0.0016, 0.095, 0.0115, 0.0165, 0, 0.8], [0.001, 0.095, 0.001, 0.001, 0, 4]], legCol);
    legs[2 + i] = leg(HIND, 2 + i, s, [[0.244, -0.090, 0.016, 0.034, -0.004], [0.200, -0.084, 0.0215, 0.0380], [0.160, -0.080, 0.0200, 0.0300], [0.126, -0.098, 0.0140, 0.0190], [0.098, -0.120, 0.0104, 0.0135],
      [0.074, -0.136, 0.0094, 0.0125], [0.046, -0.131, 0.0090, 0.0100], [0.020, -0.123, 0.0110, 0.0138], [0.008, -0.115, 0.0128, 0.0178], [0.0016, -0.115, 0.0115, 0.0165, 0, 0.8], [0.001, -0.115, 0.001, 0.001, 0, 4]], legCol);
  });

  [1, -1].forEach((s, i) => { toes(FORE, i, s); toes(HIND, 2 + i, s); });

  /* ---- 耳: 横へ開いた蝶の羽。前へ軽く反った面に、長い飾り毛 ---- */
  const EL = 0.070, EB = [0.0270, 0.0235, -0.012], EU = norm([0.66, 0.75, -0.06]), EN0 = norm([0.46, -0.12, 0.88]);
  const EW = norm(cross(EN0, EU)), EN = norm(cross(EU, EW));    // EW は外・下向き
  if (EW[0] < 0) { EW[0] *= -1; EW[1] *= -1; EW[2] *= -1; }
  const earShape = (u, q) => {                                   // u 0..1 根元→先 / q -1..1 内→外
    const wi = table([[0, 0.012], [0.25, 0.019], [0.55, 0.022], [0.8, 0.018], [0.93, 0.010], [1, 0.001]], u);
    const wo = table([[0, 0.016], [0.25, 0.026], [0.55, 0.031], [0.8, 0.026], [0.93, 0.015], [1, 0.001]], u);
    const w = q < 0 ? q * wi : q * wo;
    const cup = (q * q - 0.55) * 0.014 * (1 - u * 0.4) - u * u * 0.010 + 0.002;
    return add(add(add(EB, EU, u * EL), EW, w), EN, cup);
  };
  const EAR_DARK = [0.172, 0.134, 0.130], EAR_TIP = [0.300, 0.205, 0.155], EAR_IN = [0.235, 0.175, 0.150];
  [1, -1].forEach((s, side) => {
    const b0 = side ? B.earR : B.earL, mir = p => [p[0] * s, p[1], p[2]];
    const ek = p => step(0.35, 1.25, dot(add(p, EB, -1), EU) / EL + Math.max(0, dot(add(p, EB, -1), EW)) / 0.09);
    const eskin = p => { const k = ek(p); return [[b0, 1 - k], [b0 + 1, k]]; };
    const g = { rings: 7, segs: 6, p: [], n: [] };
    for (let i = 0; i <= 7; i++) for (let j = 0; j <= 6; j++) {
      const u = i / 7, q = j / 3 - 1;
      g.p.push(earShape(u, q));
      g.n.push(norm(add(add(EN, EW, -q * 0.55), EU, u * 0.3)));
    }
    const base = out.p.length / 3;
    g.p.forEach((p, k) => {
      const q = (k % 7) / 3 - 1, u = ((k / 7) | 0) / 7;
      vert(H(mir(p)), mir(g.n[k]), linOf(lerp3(EAR_IN, EAR_DARK, sat(Math.abs(q) * 0.8 + u * 0.4))), PLAIN, FUR, eskin(p));
    });
    for (let i = 0; i < 7; i++) for (let j = 0; j < 6; j++) { const a = base + i * 7 + j; if (s > 0) out.i.push(a, a + 7, a + 1, a + 1, a + 7, a + 8); else out.i.push(a, a + 1, a + 7, a + 1, a + 8, a + 7); }

    const hair = (p, dir, len, wid, col, bend, tip, lift = 0) => {
      const n = norm(add(add(EN, EW, rr(-0.35, 0.35)), EU, rr(-0.2, 0.4)));
      const p2 = add(add(p, dir, len * 0.5), bend, len * 0.3);
      tuft(H(mir(add(p, EN, lift))), mir(n), mir(dir), len * HS, wid * HS, linOf(col), eskin(p), { bend: mir(bend), tip: linOf(tip || col), root: 0.9, skinTip: eskin(p2), belly: 1.0 });
    };
    /* 縁の飾り毛。e: 0 内側の根元 → 0.45 先 → 1 外側の根元。先へ行くほど長く垂れる */
    for (let i = 0; i < 64; i++) {
      const e = (i + rand()) / 64, u = e < 0.36 ? e / 0.36 : 1 - (e - 0.36) / 0.64;
      const p = earShape(sat(u * 0.96), u > 0.92 ? rr(-1, 1) : e < 0.36 ? -rr(0.72, 0.98) : rr(0.62, 0.98));
      const o = step(0.12, 0.80, e);
      const dir = norm(add(add(mul(EU, lerp(1.0, 0.05, o)), EW, lerp(-0.05, 1.0, o)), EN, rr(-0.22, 0.16)));
      const len = table([[0, 0.014], [0.22, 0.020], [0.42, 0.044], [0.60, 0.074], [0.85, 0.084], [1, 0.062]], e) * rr(0.85, 1.15);
      hair(p, add(dir, [rr(-0.10, 0.10), rr(-0.10, 0.10), 0]), len, rr(0.017, 0.024), lerp3(EAR_DARK, EAR_TIP, rr(0, 0.35)), [rr(0, 0.12), -lerp(0.05, 1.25, o), 0], lerp3(EAR_DARK, EAR_TIP, rr(0.2, 0.9)), rr(-0.004, 0.003));
    }
    /* 面を流れる毛 */
    for (let i = 0; i < 22; i++) {
      const u = rr(0.02, 0.70), q = rr(-0.8, 0.7), p = earShape(u, q);
      const dir = norm(add(add(mul(EU, 0.7), EW, 0.30 + q * 0.5), EN, 0.14));
      hair(p, dir, rr(0.030, 0.048), rr(0.014, 0.020), lerp3(EAR_DARK, EAR_IN, rand() * 0.8), [0.05, -0.30, 0], lerp3(EAR_IN, EAR_TIP, rand() * 0.8), 0.001);
    }
    /* 毛先を走るシアンの細い線と枝 */
    const arc = [];
    for (let i = 0; i <= 12; i++) {
      const e = i / 12, a = lerp(1.35, -0.62, e);
      arc.push(add(add(add(add(EB, EU, 0.036), EU, Math.sin(a) * 0.050), EW, Math.cos(a) * lerp(0.054, 0.066, e) + 0.002), EN, 0.013));
    }
    const A = arc.map(p => H(mir(p))), K = arc.map(eskin);
    line(A.slice(0, 8), K.slice(0, 8), 0.0009);
    line(A.slice(9), K.slice(9), 0.0009);
  });
  /* 発光する細い帯（正面向きのひし形断面） */
  function line(pts, skins, r) {
    const base = out.p.length / 3, C = hex('#00a9c4'), M = [0.5, 0, 0.8];
    pts.forEach((p, i) => {
      const t = norm(add(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)], -1)), sd = norm(cross(t, [0, 0, 1]));
      [[sd, 1], [[0, 0, 1], 1], [sd, -1]].forEach(([d, m]) => vert(add(p, d, r * m), [0, 0, 1], C, PLAIN, M, skins[i]));
    });
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < 2; j++) { const a = base + i * 3 + j; out.i.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
  }

  /* ---- 顔まわりの毛 ---- */
  scatter(head, 96, (p, n) => {
    const x = Math.abs(p[0]);
    if (p[2] > 0.020 || p[1] > 0.020 || x < 0.010 && p[1] > 0) return null;
    const c = headCol(p), low = step(-0.002, -0.026, p[1]);
    return { dir: [Math.sign(p[0]) * 0.45, -0.75, -0.7], len: lerp(0.018, 0.036, low) * rr(0.85, 1.2) * HS, wid: 0.020, col: linOf(mul(c, rr(0.93, 1.05))), skin: HEAD, at: H(add(p, n, -0.0015)), lift: 0.24 };
  });
  /* 額の白い毛の立ち上がり */
  scatter(head, 9, (p, n) => {
    if (p[1] < 0.026 || p[2] < -0.034 || p[2] > 0.012 || Math.abs(p[0]) > 0.014) return null;
    return { dir: [p[0] * 14, 0.2, -1], len: rr(0.012, 0.018) * HS, wid: 0.013, col: linOf(headCol(p)), skin: HEAD, at: H(add(p, n, -0.001)), lift: 0.08, bend: [0, 0.05, -0.3] };
  });

  /* ---- 胴の毛 ---- */
  const RUFF = [[-0.3, 0.55], [0.1, 1], [0.55, 0.85], [0.8, 0.45]];
  const furry = (p, n, c, len, dir, w, lift, bend) => ({ dir, len: len * rr(0.78, 1.2), wid: w * rr(0.8, 1.2), col: linOf(mul(c, rr(0.93, 1.03))), skin: bodySkin(p), lift, bend });
  /* 首から胸の白い飾り毛。首輪の上はのどの毛 */
  scatter(body, 170, (p, n) => {
    const a = neckAt(p), front = Math.max(step(0.075, 0.12, p[2]) * step(-0.2, 0.5, n[2]), step(0.15, 0.4, a) * step(0.7, 0.0, n[1]));
    if (a > 0.98 || a > 0.62 && a < 0.74 || front < rand() || p[1] < 0.165) return null;
    return furry(p, n, WHITE, a > 0.7 ? 0.024 : lerp(0.034, 0.066, table(RUFF, a)) + 0.016 * step(0.215, 0.185, p[1]), [p[0] * 7, -1, 0.10 + n[2] * 0.2], 0.026, a > 0.7 ? 0.55 : lerp(0.34, 0.55, step(0.1, 0.5, a)), [0, -0.9, -0.05]);
  }, [0.45, 1]);
  /* 背と脇 */
  scatter(body, 150, (p, n) => {
    const a = neckAt(p);
    if (a > 0.95 || p[2] > 0.10 && n[2] > 0.3) return null;
    const c = bodyCol(p), low = step(0.215, 0.165, p[1]);
    return furry(p, n, c, lerp(0.034, 0.046, low), [p[0] * 5, -0.45 - low * 0.5, -1], 0.022, 0.13, [0, -0.2, 0]);
  });
  /* 腹のすそ */
  scatter(body, 34, (p, n) => {
    if (p[2] > 0.08 || p[2] < -0.07 || n[1] > -0.35) return null;
    return furry(p, n, WHITE, 0.040, [p[0] * 6, -0.8, -0.8], 0.024, 0.65, [0, -0.3, -0.3]);
  });
  /* 前脚の後ろの飾り毛 / 腿の後ろの長い毛 */
  legs.forEach(({ g, skin }, i) => {
    scatter(g, 16, (p, n) => (p[1] < 0.020 || p[1] > 0.150 ? null : { dir: [0, -1, n[2] * -0.1], len: rr(0.018, 0.028), wid: 0.013, col: linOf(mul(WHITE, rr(0.93, 1.0))), skin: skin(p), lift: 0.10, bend: [0, -0.4, -0.15] }));
    if (i < 2) {
      scatter(g, 18, (p, n) => (p[1] < 0.066 || p[1] > 0.175 || n[2] > 0.05 ? null : { dir: [p[0] > 0 ? 0.28 : -0.28, -0.9, -0.6], n: norm([p[0] > 0 ? 0.8 : -0.8, 0, 0.6]), len: rr(0.028, 0.042), wid: 0.018, col: linOf(mul(WHITE, rr(0.92, 1.0))), skin: skin(p), lift: 0.45, bend: [0, -0.5, -0.1] }));
    } else {
      scatter(g, 38, (p, n) => {
        if (p[1] < 0.088 || n[2] > 0.25) return null;
        const c = bodyCol(p), k = step(0.09, 0.16, p[1]) * step(0.2, -0.5, n[2]);
        return { dir: [n[0] * 0.3, -1, -0.45], len: lerp(0.022, 0.056, k) * rr(0.8, 1.2), wid: 0.022, col: linOf(mul(c, rr(0.92, 1.0))), skin: skin(p), lift: 0.32, bend: [0, -0.55, -0.1] };
      });
    }
  });

  /* ---- 尾: 背の上へ巻き上がる白い羽根飾り ---- */
  {
    const curve = new THREE.CatmullRomCurve3(TAIL.map(p => new THREE.Vector3(...p)), false, 'centripetal');
    const P = t => { const v = curve.getPoint(sat(t)); return [v.x, v.y, v.z]; }, T = t => { const v = curve.getTangent(sat(t)); return [v.x, v.y, v.z]; };
    const tskin = t => { const x = sat(t) * 3.4, i = Math.min(3, x | 0), f = i < 3 ? step(0.55, 1, x - i) : 0; return i < 3 ? [[B.tail + i, 1 - f], [B.tail + i + 1, f]] : [[B.tail + 3, 1]]; };
    const g = { rings: 9, segs: 6, p: [], n: [] };
    for (let i = 0; i <= 9; i++) for (let j = 0; j <= 6; j++) {
      const t = i / 9, a = j / 6 * TAU, tg = T(t), up = norm(cross(tg, [1, 0, 0])), r = lerp(0.014, 0.003, t);
      const n = norm(add(mul([1, 0, 0], Math.cos(a)), up, Math.sin(a)));
      g.p.push(add(P(t), n, r)); g.n.push(n);
    }
    let row = 0;
    const base = out.p.length / 3;
    g.p.forEach((p, k) => { row = (k / 7) | 0; vert(p, g.n[k], linOf(mul(WHITE, 0.85)), PLAIN, FUR, tskin(row / 9)); });
    for (let i = 0; i < 9; i++) for (let j = 0; j < 6; j++) { const a = base + i * 7 + j; out.i.push(a, a + 1, a + 7, a + 1, a + 8, a + 7); }
    for (let i = 0; i < 130; i++) {
      const t = rand(), p = P(t), tg = T(t), ph = rr(-1, 1) * 2.4;
      const o = norm(cross([1, 0, 0], tg));                      // 巻きの外側
      const outw = o[1] * 1 + o[2] * -1 > 0 || t < 0.15 ? o : mul(o, 1);
      const rad = norm(add(mul(outw, -Math.cos(ph)), [1, 0, 0], Math.sin(ph)));
      const dir = norm(add(mul(tg, 0.45), rad, 1));
      const len = lerp(0.056, 0.108, step(0, 0.5, t)) * rr(0.75, 1.15);
      const n = norm(add(rad, add([0, 0.35, 0.35], tg, 0.2)));
      tuft(add(p, rad, 0.004), n, dir, len, rr(0.026, 0.036), linOf(mul(WHITE, rr(0.90, 1.0))), tskin(t), { bend: [Math.sin(ph) * 0.35, -1.15, rr(-0.1, 0.2)], root: 0.78, skinTip: tskin(t + 0.18) });
    }
  }

  /* ---- 目・鼻・口 ---- */
  function addGeo(geo, xf, col, mat, skin) {
    const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, n = g.attributes.normal, b = out.p.length / 3;
    for (let i = 0; i < p.count; i++) {
      const v = [p.getX(i), p.getY(i), p.getZ(i)], q = xf([v[0], v[1], v[2]]), w = xf.n ? xf.n([n.getX(i), n.getY(i), n.getZ(i)]) : [n.getX(i), n.getY(i), n.getZ(i)];
      vert(q, norm(w), typeof col === 'function' ? col(v) : col, PLAIN, mat, skin);
      out.i.push(b + i);
    }
  }
  const place = (at0, scale, q) => {
    const m = new THREE.Vector3(), f = v => { m.set(v[0] * scale[0], v[1] * scale[1], v[2] * scale[2]); if (q) m.applyQuaternion(q); return H([at0[0] + m.x, at0[1] + m.y, at0[2] + m.z]); };
    f.n = v => { m.set(v[0] / scale[0], v[1] / scale[1], v[2] / scale[2]); if (q) m.applyQuaternion(q); return [m.x, m.y, m.z]; };
    return f;
  };
  [1, -1].forEach(s => {
    /* 目: 視線を軸にした同心円の輪。黒目・茶の虹彩・黒いふち */
    const c = [s * 0.0200, 0.0030, 0.0302], gaze = norm([s * 0.40, 0.04, 1]), R = 0.0088;
    const u = norm(cross([0, 1, 0], gaze)), v = cross(gaze, u), rings = [[0, 0], [0.50, 0], [0.56, 1], [0.80, 2], [0.95, 3], [1.02, 4], [1.55, 4]], K = [hex('#050304'), hex('#2e180c'), hex('#5c3a22'), hex('#3c2415'), hex('#090607')];
    const base = out.p.length / 3;
    rings.forEach(([a, k]) => { for (let j = 0; j <= 12; j++) {
      const t = j / 12 * TAU, n = norm(add(add(mul(gaze, Math.cos(a)), u, Math.sin(a) * Math.cos(t)), v, Math.sin(a) * Math.sin(t)));
      vert(H(add(c, n, R)), n, K[k], PLAIN, [0.10, 0, 0.02], HEAD);
    } });
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < 12; j++) { const a = base + i * 13 + j; out.i.push(a, a + 13, a + 1, a + 1, a + 13, a + 14); }
    /* まぶた: 上から少しかぶせて、驚いた目にしない */
    const la = norm(add(add(v, gaze, -0.10), u, s * -0.12)), lu = norm(cross(la, gaze)), lv = cross(la, lu), b1 = out.p.length / 3;
    for (let i = 0; i <= 3; i++) for (let j = 0; j <= 10; j++) { const a = 0.35 + i / 3 * 0.72, t = j / 10 * TAU, n = norm(add(add(mul(la, Math.cos(a)), lu, Math.sin(a) * Math.cos(t)), lv, Math.sin(a) * Math.sin(t))); vert(H(add(c, n, R * (i === 3 ? 1.05 : 1.12))), n, linOf(lerp3(BLACK, BROWN, 0.35)), PLAIN, FUR, HEAD); }
    for (let i = 0; i < 3; i++) for (let j = 0; j < 10; j++) { const a = b1 + i * 11 + j; out.i.push(a, a + 11, a + 1, a + 1, a + 11, a + 12); }
    /* 目の光 */
    const hl = norm(add(add(gaze, u, 0.30), v, 0.26)), hc = add(c, hl, R * 1.02), b2 = out.p.length / 3;
    vert(H(hc), hl, [1, 1, 1], PLAIN, [0.3, 0, 0.8], HEAD);
    for (let j = 0; j <= 8; j++) { const t = j / 8 * TAU; vert(H(add(add(hc, u, Math.cos(t) * 0.0019), v, Math.sin(t) * 0.0019)), hl, [1, 1, 1], PLAIN, [0.3, 0, 0.8], HEAD); if (j) out.i.push(b2, b2 + j, b2 + j + 1); }
  });
  addGeo(new THREE.SphereGeometry(1, 11, 7), place([0, -0.0088, 0.0750], [0.0098, 0.0074, 0.0072]), v => (Math.hypot(Math.abs(v[0]) - 0.45, v[1] + 0.30) < 0.26 && v[2] > 0 ? hex('#020202') : hex('#1b1719')), [0.32, 0, 0], HEAD);
  /* 口: 奥の暗がり・下あご・舌・口角の線 */
  const JAW = [[B.jaw, 1]], JP = [0, -0.021, 0.006];
  addGeo(new THREE.SphereGeometry(1, 10, 6), place([0, -0.0245, 0.040], [0.0125, 0.0065, 0.026]), hex('#2a0d10'), [0.6, 0, 0], HEAD);
  {
    const jawSdf = q => cone([Math.abs(q[0]), q[1], q[2]], [0, -0.0285, 0.016], [0, -0.0282, 0.0550], 0.0112, 0.0070);
    const g = wrap(jawSdf, t => ({ o: [0, -0.029, lerp(0.014, 0.055, step(0.2, 0.8, t))], a: [0, 0, 1], k: Math.PI * (1 - t) }), 9, 10, 0.05);
    skinGrid(g, H, (p, n) => (n[1] > 0.55 ? hex('#4a171b') : linOf(mul(WHITE, 0.90))), () => PLAIN, () => JAW);
    /* 舌 */
    const T0 = [[0, -0.0205, 0.026], [0, -0.0190, 0.043], [0, -0.0192, 0.0560], [0, -0.0245, 0.0635], [0, -0.0335, 0.0655]], W0 = [0.0085, 0.0098, 0.0104, 0.0100, 0.0058];
    const b = out.p.length / 3, pink = hex('#d8636b'), deep = hex('#b0444f');
    T0.forEach((p, i) => { const tg = norm(add(T0[Math.min(4, i + 1)], T0[Math.max(0, i - 1)], -1)), n = norm(cross(tg, [1, 0, 0])), nn = n[1] + n[2] > 0 ? n : mul(n, -1);
      [-1, -0.5, 0, 0.5, 1].forEach(x => vert(H(add(add(p, [x * W0[i], 0, 0]), nn, (Math.abs(x) - 0.4) * 0.0018)), norm(add(nn, [x, 0, 0], 0.5)), x === 0 ? deep : pink, PLAIN, [0.42, 0, 0], JAW)); });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const a = b + i * 5 + j; out.i.push(a, a + 5, a + 1, a + 1, a + 5, a + 6); }
  }
  [1, -1].forEach(s => {
    const c = new THREE.CatmullRomCurve3([[0.0005, -0.0210, 0.0735], [0.0080, -0.0266, 0.0670], [0.0140, -0.0262, 0.0540], [0.0185, -0.0225, 0.0370], [0.0215, -0.0165, 0.0270]].map(p => new THREE.Vector3(p[0] * s, p[1], p[2])));
    addGeo(new THREE.TubeGeometry(c, 9, 0.0012, 4), Object.assign(p => H(p), {}), hex('#1c1012'), [0.7, 0, 0], HEAD);
  });

  /* ---- 首輪・三日月・X の札 ---- */
  const CO = add(NA, add(NB, NA, -1), 0.70), CU = norm(cross([1, 0, 0], ND));   // CU: 首の前側
  {
    const R = [0.0470, 0.0490], b = out.p.length / 3, NK = bodySkin(CO), skin = [[B.neck, 0.85], [B.head, 0.15]];
    const prof = [[-0.0065, 0], [-0.0055, 0.0030], [0.0055, 0.0030], [0.0065, 0]];
    for (let i = 0; i <= 22; i++) { const a = i / 22 * TAU, d = norm(add([Math.cos(a), 0, 0], CU, Math.sin(a)));
      prof.forEach(([h, r]) => vert(add(add(CO, [Math.cos(a) * (R[0] + r), 0, 0]), add(mul(CU, Math.sin(a) * (R[1] + r)), ND, h)), norm(add(d, ND, h * 60)), hex('#15161b'), PLAIN, [0.38, 0, 0], skin)); }
    for (let i = 0; i < 22; i++) for (let j = 0; j < 3; j++) { const a = b + i * 4 + j; out.i.push(a, a + 4, a + 1, a + 1, a + 4, a + 5); }
  }
  const CH = add(add(CO, CU, 0.0535), ND, -0.006), CHARM = [[B.charm, 1]];
  {
    const sh = new THREE.Shape(), r = 0.0168;
    sh.absarc(0, -r - 0.003, r, 0.62, TAU - 0.62 + 0.0, false);
    sh.absarc(r * 0.44, -r - 0.003, r * 0.72, TAU - 0.86, 0.86, true);
    const cres = new THREE.ExtrudeGeometry(sh, { depth: 0.003, bevelEnabled: false, curveSegments: 12 });
    const to = (dx, dy, dz) => p => add(CH, [p[0] + dx, p[1] + dy, p[2] + dz]);
    addGeo(cres, to(-0.003, 0, 0.008), hex('#e09c10'), [0.42, 0.30, 0.18], CHARM);        // 金属を強くすると揺れるたびに明滅する
    addGeo(new THREE.TorusGeometry(0.0038, 0.0011, 5, 10), to(0, -0.001, 0.0085), hex('#d9a520'), [0.3, 0.8, 0], CHARM);
    const tag = to(0.025, -0.013, 0.007), rot = a => p => { const c = Math.cos(a), s = Math.sin(a); return tag([p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]); };
    addGeo(new THREE.BoxGeometry(0.0180, 0.0180, 0.002), rot(0.14), hex('#121318'), [0.4, 0, 0], CHARM);
    [0.14 + Math.PI / 4, 0.14 - Math.PI / 4].forEach(a => addGeo(new THREE.BoxGeometry(0.0180, 0.0038, 0.0012), Object.assign(p => add(rot(a)(p), [0, 0, 0.0014]), {}), hex('#f6f4ef'), [0.5, 0, 0.25], CHARM));
  }

  /* ---- 絵: 左半分は頭と胴の斑に細い毛の筋、右上は毛先の割れた房、右下は無地 ---- */
  const S = 512, half = S / 2, px = new Uint8Array(S * S * 4);
  {
    const put = (x, y, c, k, a = 1, g = 0) => { const i = (y * S + x) * 4; px[i] = sat((c[0] + g) * k) * 255; px[i + 1] = sat((c[1] + g * 0.92) * k) * 255; px[i + 2] = sat((c[2] + g * 0.92) * k) * 255; px[i + 3] = sat(a) * 255; };
    const cw = half / CLUMPS, clumps = [];
    for (let k = 0; k < CLUMPS; k++) { const l = []; for (let i = 0; i < 7; i++) { const x = (i + 0.5) / 7; l.push({ x: lerp(0.10, 0.90, x), t: lerp(0.24, 0.76, x) + rr(-0.10, 0.10), l: rr(0.58, 1.0) * (1 - Math.abs(x - 0.5) * 0.35), w: rr(0.085, 0.125), s: rr(0.80, 1.06) }); } clumps.push(l); }
    /* 斑の色は 2×2 画素ごとに求めて使い回す（毛の筋だけ全画素で描く） */
    const coat = { h: [], b: [] }, glint = q => q * q * q * 0.17;
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const u = sat((x / half - 0.008) / 0.984), v = sat((y / half - 0.008) / 0.984);
      const c2 = x >> 1;
      if (!(x & 1) && !(y & 1)) { coat.h[c2] = headCol(point(head, u, v)); coat.b[c2] = bodyCol(point(body, u, v)); }
      const hs = noise(u * 170, v * 14, 1), bs = noise(u * 140, v * 18, 3);
      put(x, y, coat.h[c2], 0.84 + 0.15 * hs + 0.12 * noise(u * 60, v * 9, 7), 1, glint(hs));
      put(x, half + y, coat.b[c2], 0.83 + 0.16 * bs + 0.12 * noise(u * 50, v * 10, 9), 1, glint(bs));
      put(half + x, y, [1, 1, 1], 1);
      const k = Math.min(CLUMPS - 1, x / cw | 0), fx = (x - k * cw) / cw, fy = y / half;
      let al = 0, br = 0.82;
      for (const h of clumps[k]) {
        const f = fy / h.l; if (f > 1) continue;
        const f2 = f * f, w = h.w * (1 - f2 * (0.55 + 0.45 * f2)) * (f < 0.1 ? 1.3 : 1.12), d = Math.abs(fx - h.x - (h.t - h.x) * f2);
        if (d > w * 1.12) continue;
        const e = d / w, c = sat((1.12 - e) * 4);
        if (c > al) { al = c; br = h.s * (1.02 - e * e * 0.20); }
      }
      put(half + x, half + y, [1, 1, 1], br * (0.94 + 0.12 * noise(fx * 26, fy * 5, k)), al);
    }
  }
  const atlas = new THREE.DataTexture(px, S, S, THREE.RGBAFormat);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.magFilter = THREE.LinearFilter; atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true; atlas.anisotropy = 4; atlas.needsUpdate = true;
  kit.textures.add(atlas);

  /* ---- 1 メッシュにまとめる ---- */
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out.p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.n, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(out.c, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
  geo.setAttribute('aMat', new THREE.Float32BufferAttribute(out.m, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(out.si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(out.sw, 4));
  geo.setIndex(out.i);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: atlas, alphaTest: 0.35, alphaToCoverage: true, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uLamp = lamp.uLamp;
    sh.vertexShader = 'attribute vec3 aMat;\nvarying vec3 vMat;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;');
    sh.fragmentShader = lamp.pars + 'varying vec3 vMat;\n' + sh.fragmentShader
      .replace('#include <alphatest_fragment>', 'diffuseColor.a = smoothstep( 0.18, 0.66, diffuseColor.a );\nif ( diffuseColor.a < 0.06 ) discard;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;')   // 毛の房は裏からも同じ明るさ
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += diffuseColor.rgb * ( vMat.z + 0.32 * lampGlow( normal, vViewPosition, 0.25 ) );
        { float fz = pow( max( 0.0, 1.0 - abs( dot( normal, normalize( vViewPosition ) ) ) ), 2.2 ) * step( 0.8, vMat.x );
          totalEmissiveRadiance += ( diffuseColor.rgb * 0.10 + vec3( 0.040, 0.041, 0.052 ) ) * fz;
          totalEmissiveRadiance += diffuseColor.rgb * vec3( 0.270, 0.240, 0.200 ) * step( 0.8, vMat.x ) * smoothstep( 0.35, 1.0, normal.z ); }`)
      .replace('#include <opaque_fragment>', 'outgoingLight /= 1.0 + 0.42 * dot( outgoingLight, vec3( 0.3333 ) );\n#include <opaque_fragment>');   // 白い毛を飛ばさない
  };
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = 'dog';
  mesh.frustumCulled = false;

  /* 骨: 向きは持たせず位置だけ。脚の付け根は胴でなく root にぶら下げ、毎フレーム置き直す */
  const bones = [], J = [];
  const bone = (i, p, parent) => { const b = new THREE.Bone(), q = parent === undefined ? [0, 0, 0] : J[parent]; b.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]); J[i] = p; bones[i] = b; (parent === undefined ? mesh : bones[parent]).add(b); return b; };
  bone(B.body, [0, 0.215, -0.01]);
  bone(B.neck, [0, 0.262, 0.092], B.body);
  bone(B.head, [0, 0.366, 0.150], B.neck);
  bone(B.jaw, H(JP), B.head);
  [[B.earL, 1], [B.earR, -1]].forEach(([k, s]) => { bone(k, H([EB[0] * s, EB[1], EB[2]]), B.head); const e = add(add(EB, EU, 0.030), EW, 0.012); bone(k + 1, H([e[0] * s, e[1], e[2]]), k); });
  for (let i = 0; i < 4; i++) bone(B.tail + i, TAIL[i], i ? B.tail + i - 1 : B.body);
  for (let L = 0; L < 4; L++) { const d = L < 2 ? FORE : HIND, s = L % 2 ? -1 : 1; for (let k = 0; k < 3; k++) bone(B.leg + L * 3 + k, [d.x * s, d.j[k][0], d.j[k][1]], k ? B.leg + L * 3 + k - 1 : undefined); }
  bone(B.charm, CH, B.neck);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));

  const root = new THREE.Group();
  root.add(mesh);
  const home = bones.map(b => b.position.clone());

  /* ---- 歩み ---- */
  const S2 = SPEED * DUTY / GAIT / SIZE;                                 // 接地中に足が後ろへ運ばれる距離
  const LEGS = [[FORE, 1, 0], [FORE, -1, 0.5], [HIND, 1, 0.5], [HIND, -1, 0]].map(([d, sgn, ph], L) => {
    const [a, b, c, e] = d.j, v = (p, q) => [q[0] - p[0], q[1] - p[1]], ang = q => Math.atan2(q[1], -q[0]);
    return { d, L, ph, x: d.x * sgn, bend: d === FORE ? -1 : 1, l1: Math.hypot(...v(a, b)), l2: Math.hypot(...v(b, c)), a1: ang(v(a, b)), a2: ang(v(b, c)), tv: v(c, e), foot: [0, 0, 0] };
  });
  const STANCE = [[0, -0.12], [0.15, 0], [0.60, 0.10], [1, 0.52]];
  const SWING = { f: [[0, 0.52], [0.30, 1.10], [0.72, 0.35], [1, -0.12]], h: [[0, 0.52], [0.30, 0.80], [0.70, 0.20], [1, -0.12]] };
  function stepLeg(g, t, bob, pitch) {
    const p = ((t * GAIT + g.ph) % 1 + 1) % 1, fore = g.d === FORE;
    let z, y = 0, th;
    if (p < DUTY) { const q = p / DUTY; z = S2 * (0.5 - q); th = table(STANCE, q); }
    else {
      const q = (p - DUTY) / (1 - DUTY), h = q * q * (3 - 2 * q);
      z = S2 * (h - 0.5) + S2 * 0.10 * Math.sin(TAU * q) * -0.5; y = (fore ? 0.040 : 0.034) * Math.sin(Math.PI * Math.pow(q, 0.82)); th = table(fore ? SWING.f : SWING.h, q);
    }
    const z3 = g.d.j[3][1], off = Math.min(0.012, Math.max(-0.010, th * 0.06));   // かかと側・指先側どちらで着いているか
    const ty = g.tv[0], tz = g.tv[1] + off, cs = Math.cos(th), sn = Math.sin(th);
    const cy = y - (ty * cs - tz * sn), cz = z3 + off + z - (ty * sn + tz * cs);
    const py = g.d.j[0][0] + bob - pitch * g.d.j[0][1], pz = g.d.j[0][1] + z * 0.22;
    let dy = cy - py, dz = cz - pz, l = Math.hypot(dy, dz);
    const m = (g.l1 + g.l2) * 0.997;
    if (l > m) { dy *= m / l; dz *= m / l; l = m; }
    const base = Math.atan2(dz, -dy), k = Math.acos(Math.min(1, (g.l1 * g.l1 + l * l - g.l2 * g.l2) / (2 * g.l1 * l)));
    const a1 = base + g.bend * k, ky = py - Math.cos(a1) * g.l1, kz = pz + Math.sin(a1) * g.l1;
    const a2 = Math.atan2(cz - kz, -(cy - ky)), r1 = g.a1 - a1, r2 = g.a2 - a2, i = B.leg + g.L * 3;
    bones[i].position.set(g.x, py, pz);
    bones[i].rotation.x = r1; bones[i + 1].rotation.x = r2 - r1; bones[i + 2].rotation.x = th - r2;
    g.foot[0] = g.x; g.foot[1] = z3 + z; g.foot[2] = y;
  }
  /* yaw + 犬の左 / pitch + 下。lag は少し前の頭の向き（耳を遅らせる） */
  function animate(t, look, lag) {
    const f = TAU * GAIT * t, two = f * 2;
    const bob = Math.cos(two - 2.2) * 0.0055, pitch = Math.sin(two - 0.6) * 0.012;
    const body = bones[B.body];
    body.position.y = home[B.body].y + bob;
    body.rotation.set(pitch, Math.sin(f) * 0.020, Math.cos(f) * 0.022);
    LEGS.forEach(g => stepLeg(g, t, bob, pitch));
    const nod = Math.sin(two - 1.1) * 0.020;
    bones[B.neck].rotation.set(look[1] * 0.42 - pitch, look[0] * 0.40 - Math.sin(f) * 0.02, look[2] * 0.3 - Math.cos(f) * 0.022, 'YXZ');
    bones[B.head].rotation.set(look[1] * 0.58 + nod, look[0] * 0.60, look[2] * 0.7, 'YXZ');
    bones[B.jaw].rotation.x = 0.165 + 0.035 * Math.sin(two);
    /* 耳: 上下動とふり向きに遅れてついてくる */
    const drag = Math.max(-0.35, Math.min(0.35, (look[0] - lag[0]) * 0.9)), dip = Math.max(-0.3, Math.min(0.3, (look[1] - lag[1]) * 0.8));
    [[B.earL, 1], [B.earR, -1]].forEach(([k, s]) => {
      bones[k].rotation.set(-0.045 * Math.sin(two - 1.8) - dip * 0.4, -drag * 0.4, s * (0.045 * Math.sin(two - 1.6) - 0.02));
      bones[k + 1].rotation.set(-0.10 * Math.sin(two - 2.7) - dip * 0.8, -drag * 0.8, s * (0.105 * Math.sin(two - 2.5) - 0.03));
    });
    for (let i = 0; i < 4; i++) bones[B.tail + i].rotation.set(0.030 * Math.sin(two - 0.8 - i * 0.7), 0, (0.055 + i * 0.030) * Math.sin(f - i * 0.75));
    bones[B.charm].rotation.set(-look[1] * 0.42 + 0.20 * Math.sin(two - 2.0) - 0.06, 0, 0.16 * Math.sin(f - 0.8) - look[2] * 0.3);
  }
  const NAPE = new THREE.Vector3(...add(add(CO, CU, -0.050), ND, 0.002)), inv = mesh.skeleton.boneInverses[B.neck];
  /** 首輪の後ろの輪の位置（リードの付け根）を space の座標で返す */
  function nape(out3, space) { bones[B.neck].updateWorldMatrix(true, false); return space.worldToLocal(out3.copy(NAPE).applyMatrix4(inv).applyMatrix4(bones[B.neck].matrixWorld)); }

  return { root, mesh, animate, nape, feet: LEGS.map(g => g.foot) };
}
