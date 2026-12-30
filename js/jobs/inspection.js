/* ==========================================================================
   js/jobs/inspection.js — 下水道のテレビカメラ調査
   調査車の荷室に立ち、操作盤のスティックで地中の自走カメラ車を走らせる。
   ・荷室も地面も「切り開いた模型」。下水道管（塩ビ管）は手前が切り欠かれ、中が見える。
   ・カメラ車・モニターの映像・距離表示・ケーブルドラム・管内の灯りは、同じ走行距離 run から決める。
   ・道具は world（カメラに正対する座標）で組む。手の座標は体の向き YAW だけ回っているので toG() で直す。
   ・色と質感と可動部は頂点の属性に焼き込み、動かない物もスティックもドラムも 1 回の描画で済ませる。
   ========================================================================== */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const YAW = 0.52, LOOP = 11;
const SWAY = Math.PI * 4 / (0.85 * LOOP);      // 呼吸と重心のゆれを 1 ループで閉じる

/* ---- 地中（world 座標, m） ---- */
const HB = 1.64;                  // 模型の半分の幅
const WA = 1.06;                  // 管を切り欠いた範囲の半分。外側は管が閉じていて、車はその中で入れ替わる
const ZF = 0.70, PY = -0.40;      // 管の中心
const R = 0.150, RO = 0.166, RC = 0.183;   // 内径・外径・受口の外径の半分
const CUT0 = 96 * Math.PI / 180, CUT1 = 312 * Math.PI / 180;  // 残す範囲（手前=0, 上=90°, 奥=180°, 底=270°）
const BENCH = [0.868, -0.522];    // 管の下を支える砂の段（z, y）
const ROAD = -0.050, BOT = -0.680;
const WATER = PY - 0.116;

/* ---- 走り ---- */
const PERIOD = 2.70;              // 1 ループの走行距離。管の外で入れ替わる距離とそろえてある
const JOINT = 0.45;               // 継手の間隔（PERIOD の 1/6）
const STOP_X = 0.28;              // 止まって確認する位置（車の中心）
const LENS = 0.250;               // 車の中心→レンズ
const CRACK_AHEAD = 0.345;        // 止まった時、レンズからひびのある継手まで
const T_GO = 7.60, T_RUN = 4.75, RAMP = 0.45;   // 7.60 秒に走り出し、次のループの 1.35 秒で止まる
const V_MAX = PERIOD / (T_RUN - RAMP);
const START_M = 12.4;             // 距離表示の初期値

/* ---- 荷室 ---- */
const VX0 = -0.64, VX1 = 1.50, VZ0 = -0.72, VZ1 = 0.555, ROOF = 1.900;
const RACK = { at: [0.815, 0, 0.10], yaw: -0.22 };
const PANEL = { at: [-0.342, 1.052, 0.285], tilt: 0.46 };   // 操作盤（ラックの座標）

export default function make(kit) {
  const { THREE, V, clamp, ease, mix } = kit;
  const group = kit.group();
  const world = kit.group();
  world.rotation.y = -YAW;
  group.add(world);

  const cY = Math.cos(YAW), sY = Math.sin(YAW);
  const toG = v => [v.x * cY - v.z * sY, v.y, v.x * sY + v.z * cY];
  const frame = (at, ry = 0, rx = 0) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ')).setPosition(at[0], at[1], at[2]);
  const mRack = frame(RACK.at, RACK.yaw);
  const mPanel = mRack.clone().multiply(frame(PANEL.at, 0, PANEL.tilt));

  let seed = 20260830;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  /* ==== 材質 ==== 頂点ごとに 粗さ・金属感・自発光・種別 を持たせ、描画を 1 回にまとめる
     種別: 1 管の内側（車の灯りを受ける） 2 水面 3 車輪 4 ドラム 5 スティック 6 小レバー */
  const U = {
    uHead: { value: 0 }, uLamp: { value: 1 }, uTime: { value: 0 }, uStrip: { value: 1 },
    uAng: { value: new THREE.Vector4() },            // 車輪・ドラム・スティック・レバー
    uDrum: { value: V(1, 0, 0) }, uStick: { value: V(0, 0, -1) }, uLever: { value: V(1, 0, 0) },
  };
  function surface(opts = {}) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, ...opts });
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, U);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 aSurf; attribute vec3 aPiv;
          uniform vec4 uAng; uniform vec3 uDrum, uStick, uLever;
          varying vec4 vSurf; varying vec3 vWp, vWn;
          vec3 turn(vec3 v, vec3 a, float t){ float c = cos(t), s = sin(t); return v * c + cross(a, v) * s + a * dot(a, v) * (1.0 - c); }
          vec4 part(float k){
            if (k > 5.5) return vec4(uLever, uAng.w);
            if (k > 4.5) return vec4(uStick, uAng.z);
            if (k > 3.5) return vec4(uDrum, uAng.y);
            return vec4(0.0, 0.0, 1.0, uAng.x);
          }`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          vec4 pt = part(aSurf.w);
          if (aSurf.w > 2.5) objectNormal = turn(objectNormal, pt.xyz, pt.w);
          vWn = mat3(modelMatrix) * objectNormal;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          if (aSurf.w > 2.5) transformed = aPiv + turn(transformed - aPiv, pt.xyz, pt.w);
          vSurf = aSurf; vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec4 vSurf; varying vec3 vWp, vWn;
          uniform float uHead, uLamp, uTime, uStrip;
          /* DJ の影（上手前のキーライトぶん）。影の描画は持たないので、立った円柱として解く */
          float djShade(vec3 p){
            vec2 d = vec2(0.3617, 0.5426);
            float s = -dot(p.xz, d) / dot(d, d);
            if (s < 0.0) return 1.0;
            float y = p.y + 0.7596 * s, r = length(p.xz + d * s);
            float w = y < 1.3 ? mix(0.27, 0.21, clamp(y / 1.3, 0.0, 1.0)) : 0.14;
            return 1.0 - 0.72 * smoothstep(w + 0.07, w - 0.07, r) * smoothstep(1.90, 1.74, y);
          }
          float lampAt(float d){
            float fwd = smoothstep(-0.035, 0.11, d), k = max(d, 0.0) / 0.25;
            return fwd / (1.0 + k * k) * 2.7 + 0.60 * exp(-abs(d) * 13.0);
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          int kind = int(vSurf.w + 0.5);
          if (kind == 1 || kind == 2) diffuseColor.rgb *= 0.62;
          if (kind == 1) {   // 管の内側: 継手のすき間・水ぎわの汚れ
            float jx = abs(fract((vWp.x - ${(STOP_X + LENS + CRACK_AHEAD).toFixed(4)}) / ${JOINT.toFixed(3)} + 0.5) - 0.5) * ${JOINT.toFixed(3)};
            float w = fwidth(vWp.x);
            diffuseColor.rgb *= 1.0 - 0.80 * smoothstep(0.0045 + w, 0.0025, jx);
            diffuseColor.rgb *= 1.0 + 0.35 * smoothstep(0.018 + w, 0.012, jx) * smoothstep(0.003, 0.008, jx);
            float wet = smoothstep(${(PY + 0.01).toFixed(3)}, ${(WATER).toFixed(3)}, vWp.y);
            float n = sin(vWp.x * 31.0) * sin(vWp.x * 13.7 + 2.0) * 0.5 + 0.5;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.095, 0.055), clamp(wet * wet * (0.65 + 0.5 * n), 0.0, 0.85));
          }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (kind == 2) {   // 浅い水のゆらぎ
            float a = sin(vWp.x * 58.0 - uTime * 2.6 + sin(vWp.z * 70.0) * 1.4), b = sin(vWp.x * 23.0 + vWp.z * 95.0 - uTime * 1.7);
            normal = normalize(normal + vec3(a * 0.06 + b * 0.05, 0.0, b * 0.05));
          }`)
        .replace('#include <emissivemap_fragment>', `
          vec3 wn = normalize(vWn);
          vec3 lampCol = vec3(1.0, 0.95, 0.83);
          if (vSurf.z > 0.01) { totalEmissiveRadiance += diffuseColor.rgb * vSurf.z; diffuseColor.rgb *= 1.0 - vSurf.z; }
          else if (kind == 1 || kind == 2) {
            float d = vWp.x - uHead, l = lampAt(d) + lampAt(d + ${PERIOD.toFixed(3)});
            float lift = kind == 2 ? 0.85 + 0.22 * a2(vWp, uTime) : 0.80 + 0.35 * smoothstep(-0.12, 0.10, vWp.y - ${PY.toFixed(3)});
            totalEmissiveRadiance += diffuseColor.rgb * lampCol * l * lift * uLamp;
          }
          /* 荷室の天井灯。帯の一番近い点から来る光として足す */
          {
            vec3 q = vec3(clamp(vWp.x, -0.42, 1.30), 1.86, -0.34) - vWp;
            float r2 = dot(q, q), nl = max(0.0, dot(wn, q / sqrt(r2)));
            float in1 = smoothstep(-0.95, -0.60, vWp.x) * step(-0.03, vWp.y);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(0.90, 0.96, 1.0) * (0.34 * uStrip * in1 * nl / (r2 + 0.18)) * (1.0 - vSurf.y * 0.7);
          }`)
        .replace('void main() {', `float a2(vec3 p, float t){ return sin(p.x * 58.0 - t * 2.6 + sin(p.z * 70.0) * 1.4) * sin(p.x * 23.0 + p.z * 95.0 - t * 1.7); }
          void main() {`)
        .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin
          /* 左右の色つき点光源は DJ の輪郭用。道具では弱めて色飛びを防ぐ */
          .replace('getPointLightInfo( pointLight, geometryPosition, directLight );', 'getPointLightInfo( pointLight, geometryPosition, directLight ); directLight.color = directLight.color / (1.0 + dot(directLight.color, vec3(0.55)));')
          .replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= UNROLLED_LOOP_INDEX == 0 ? keyShade : under;')
          .replace('IncidentLight directLight;', 'IncidentLight directLight; float under = (kind == 1 || kind == 2) ? 0.30 : 1.0, keyShade = djShade(vWp) * under;'));
    };
    m.customProgramCacheKey = () => 'inspection.surface' + (opts.map ? '.map' : '');
    return m;
  }

  /* 前の縁だけ面取りした板。箱の角丸（108 面）の代わりに 18 面で済ませる。裏は張らない */
  function slab(w, h, d, r) {
    const x = w / 2, y = h / 2, z = d / 2, c = Math.min(r, x * 0.9, y * 0.9, d * 0.9), i = x - c, j = y - c, k = z - c, p = [], n = [];
    const q = (a, b, e, f, m) => { p.push(...a, ...b, ...e, ...a, ...e, ...f); for (let t = 0; t < 6; t++) n.push(...m); };
    const s = Math.SQRT1_2;
    q([-i, -j, z], [i, -j, z], [i, j, z], [-i, j, z], [0, 0, 1]);
    q([-i, j, z], [i, j, z], [x, y, k], [-x, y, k], [0, s, s]); q([-x, -y, k], [x, -y, k], [i, -j, z], [-i, -j, z], [0, -s, s]);
    q([i, -j, z], [x, -y, k], [x, y, k], [i, j, z], [s, 0, s]); q([-x, -y, k], [-i, -j, z], [-i, j, z], [-x, y, k], [-s, 0, s]);
    q([-x, y, k], [x, y, k], [x, y, -z], [-x, y, -z], [0, 1, 0]); q([-x, -y, -z], [x, -y, -z], [x, -y, k], [-x, -y, k], [0, -1, 0]);
    q([x, -y, k], [x, -y, -z], [x, y, -z], [x, y, k], [1, 0, 0]); q([-x, -y, -z], [-x, -y, k], [-x, y, k], [-x, y, -z], [-1, 0, 0]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    return g;
  }
  function build() {
    const b = kit.build(), box = b.box;
    b.box = (w, h, d, c, o = {}) => (o.r && !o.full ? b.geo(slab(w, h, d, o.r), c, o) : box(w, h, d, c, o));
    return b;
  }

  /* 部品を集めて 1 つの形にする。kind / piv は上の種別と回転の中心 */
  const SURF = { matte: [0.82, 0, 0], gloss: [0.30, 0, 0], metal: [0.36, 0.72, 0], lit: [1, 0, 1] };
  function bin() {
    const list = [];
    return {
      take(b, o = {}) {
        const g = b.isObject3D ? b : b.done();
        g.updateMatrixWorld(true);
        g.traverse(mesh => {
          if (!mesh.isMesh || !/^part\./.test(mesh.name)) return;
          const geo = mesh.geometry, n = geo.attributes.position.count;
          const s = SURF[mesh.name.slice(5)], a = new Float32Array(n * 4), p = new Float32Array(n * 3), piv = o.piv || [0, 0, 0];
          for (let i = 0; i < n; i++) { a[i * 4] = o.rough || s[0]; a[i * 4 + 1] = s[1]; a[i * 4 + 2] = s[2]; a[i * 4 + 3] = o.kind || 0; p.set(piv, i * 3); }
          geo.setAttribute('aSurf', new THREE.BufferAttribute(a, 4));
          geo.setAttribute('aPiv', new THREE.BufferAttribute(p, 3));
          geo.applyMatrix4(mesh.matrixWorld);
          if (o.m) geo.applyMatrix4(o.m);
          list.push(geo);
        });
      },
      mesh(mat) { const m = new THREE.Mesh(mergeGeometries(list, false), mat); list.forEach(g => g.dispose()); return m; },
    };
  }
  /* 自前の面: 横に走る円弧の筒 / 帯 */
  function strips(rows) {            // rows: [[点a, 点b, 法線a, 法線b], ...] を順につなぐ
    const p = [], n = [];
    for (let i = 0; i < rows.length - 1; i++) {
      const [a, b, na, nb] = rows[i], [c, d, nc, nd] = rows[i + 1];
      p.push(...a, ...b, ...c, ...b, ...d, ...c); n.push(...na, ...nb, ...nc, ...nb, ...nd, ...nc);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    return g;
  }
  const onArc = (x, r, a) => [x, PY + r * Math.sin(a), ZF + r * Math.cos(a)];
  function tube(x0, x1, r, a0, a1, n, inside) {
    const rows = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (a1 - a0) * i / n, s = inside ? -1 : 1, nn = [0, s * Math.sin(a), s * Math.cos(a)];
      rows.push(inside ? [onArc(x1, r, a), onArc(x0, r, a), nn, nn] : [onArc(x0, r, a), onArc(x1, r, a), nn, nn]);
    }
    return strips(rows);
  }
  function ringFace(x, r0, r1, a0, a1, n, dir) {
    const rows = [], nn = [dir, 0, 0];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; rows.push(dir > 0 ? [onArc(x, r1, a), onArc(x, r0, a), nn, nn] : [onArc(x, r0, a), onArc(x, r1, a), nn, nn]); }
    return strips(rows);
  }
  function edge(x0, x1, r0, r1, a, s) {   // 切り口の帯
    const nn = [0, -s * Math.cos(a), s * Math.sin(a)];
    const A = [onArc(x0, r0, a), onArc(x0, r1, a), nn, nn], B = [onArc(x1, r0, a), onArc(x1, r1, a), nn, nn];
    return strips(s > 0 ? [B, A] : [A, B]);
  }

  const still = bin();   // 動かない物＋スティック・レバー・ドラム

  /* ==== 塩ビ管 ==== */
  (function pipe() {
    const wall = '#aeb6bb', out = '#a3adb4', lip = '#eef3f5';
    const b = build();
    b.geo(tube(-WA, WA, R, CUT0, CUT1, 22, true), wall);
    [-1, 1].forEach(s => [[CUT0, CUT1, 22], [CUT1, CUT0 + Math.PI * 2, 8]].forEach(([p, q, n]) => b.geo(tube(s > 0 ? WA : -HB, s > 0 ? HB : -WA, R, p, q, n, true), wall)));   // 分割をそろえて継ぎ目にすき間を作らない
    still.take(b, { kind: 1, rough: 0.46 });
    const c = build();
    const seam = STOP_X + LENS + CRACK_AHEAD;
    /* 閉じた管（両端）。受口は一段太い */
    [-1, 1].forEach(s => {
      const a = s > 0 ? WA : -HB, e = s > 0 ? HB : -WA;
      c.geo(tube(a, e, RO, -1.15, 1.85, 16, false), out);
      c.geo(ringFace(s * WA, R, RO, CUT1 - Math.PI * 2, CUT0, 16, -s), lip);
      c.geo(ringFace(s * HB, R, RO, -1.2, Math.PI, 14, s), lip);
    });
    for (let k = -6; k < 5; k++) {
      const x = seam + k * JOINT, a = Math.max(-HB, x - 0.062), e = Math.min(HB, x + 0.050);
      if (e - a < 0.03) continue;
      if (Math.abs(x) > WA + 0.05) {
        c.geo(tube(a, e, RC, -1.15, 1.85, 16, false), '#b3bcc2');
        [[a, -1], [e, 1]].forEach(([px, d]) => c.geo(ringFace(px, RO - 0.001, RC, -1.15, 1.85, 14, d), '#8f9aa2'));
      } else if (Math.abs(x) < WA - 0.02) {
        c.geo(edge(a, e, R, RC, CUT0, 1), lip, { at: [0, 0, 0.0015] });
        c.geo(edge(a, e, R, RC, CUT1, -1), lip, { at: [0, 0.0015, 0] });
        /* 受口の中のゴム輪 */
        c.box(0.013, 0.012, 0.004, '#17191c', { at: [x - 0.026, PY + (R + 0.017) * Math.sin(CUT0), ZF + (R + 0.017) * Math.cos(CUT0) + 0.003] });
      }
    }
    c.geo(edge(-WA, WA, R, RO, CUT0, 1), lip);
    c.geo(edge(-WA, WA, R, RO, CUT1, -1), lip);
    c.geo(tube(-WA, WA, RO, CUT1 - 0.55, CUT1, 5, false), out);
    still.take(c, { rough: 0.42 });
    /* 継手から伸びる細いひび（モニターに映るのと同じ場所） */
    const h = build(), va = 146 * Math.PI / 180, pts = [[0, 0], [-0.035, 0.05], [-0.060, 0.01], [-0.095, 0.09], [-0.128, 0.05]];
    h.pipe(pts.map(([dx, da]) => onArc(seam + dx, R - 0.0015, va + da)), 0.0022, '#22211f', { steps: 8, seg: 4 });
    still.take(h);
    const w = build(), hw = 0.095;
    const g = new THREE.PlaneGeometry(HB * 2, hw * 2, 1, 1); g.rotateX(-Math.PI / 2);
    w.geo(g, '#6a6b3c', { at: [0, WATER, ZF] });
    still.take(w, { kind: 2, rough: 0.16 });
  })();

  /* ==== 台と荷室 ==== */
  (function baseplate() {
    const b = build();
    b.box(HB * 2 + 0.05, 0.030, BENCH[0] + 0.95 + 0.05, '#141c2b', { at: [0, BOT - 0.015, (BENCH[0] - 0.95) / 2] });
    b.box(HB * 2 + 0.054, 0.006, 0.004, '#8fdcff', { at: [0, BOT - 0.012, BENCH[0] + 0.027], m: 'lit', gain: 0.8 });
    still.take(b);
  })();

  (function van() {
    const b = build();
    const w = VX1 - VX0, cx = (VX0 + VX1) / 2;
    /* 床。縞鋼板の床と、切り口に見えるアルミの縁 */
    const g = new THREE.PlaneGeometry(w, VZ1 - VZ0, 14, 7); g.rotateX(-Math.PI / 2);
    const floor = new THREE.Color('#58626d'), dark = new THREE.Color('#262c34'), tmp = new THREE.Color();
    b.geo(g, (x, y, z) => {
      const back = ease(z, VZ0 + 0.28, VZ0), rack = ease(x, 0.30, 0.46) * ease(z, 0.42, 0.28);
      return '#' + tmp.copy(floor).lerp(dark, clamp(back * 0.6 + rack)).getHexString();
    }, { at: [cx, 0, (VZ0 + VZ1) / 2] });
    b.box(w + 0.01, 0.046, 0.020, '#c6ced5', { at: [cx, -0.023, VZ1 + 0.006], m: 'metal' });
    b.box(w, 0.030, 0.012, '#2a3037', { at: [cx, -0.026, VZ1 + 0.018] });
    for (let i = 0; i < 9; i++) b.box(0.010, 0.010, 0.006, '#e6ebee', { at: [VX0 + 0.12 + i * 0.24, -0.026, VZ1 + 0.026], m: 'metal' });

    /* 奥の内壁。上へ行くほど明るい一枚板に、縦の骨と内張りの段 */
    const wall = new THREE.PlaneGeometry(w, ROOF, 1, 8);
    const lo = new THREE.Color('#5c6875'), hi = new THREE.Color('#94a1ad');
    b.geo(wall, (x, y) => '#' + tmp.copy(lo).lerp(hi, ease(y, 0.05, 1.7)).getHexString(), { at: [cx, ROOF / 2, VZ0] });
    [-0.585, 0.055, 0.695, 1.335].forEach(x => b.box(0.050, ROOF, 0.026, '#8d99a5', { at: [x, ROOF / 2, VZ0 + 0.013], r: 0.008 }));
    [[-0.265], [0.375], [1.015]].forEach(([x]) => {
      b.box(0.560, 0.700, 0.014, '#7f8c98', { at: [x, 1.500, VZ0 + 0.007], r: 0.006 });
      b.box(0.560, 0.560, 0.012, '#66727e', { at: [x, 0.420, VZ0 + 0.006], r: 0.005 });
    });
    b.box(w, 0.052, 0.022, '#aab4bc', { at: [cx, 1.055, VZ0 + 0.022], m: 'metal' });   // 荷締めレール
    for (let i = 0; i < 17; i++) b.box(0.048, 0.016, 0.004, '#23292f', { at: [VX0 + 0.12 + i * 0.12, 1.055, VZ0 + 0.0345] });
    b.box(w, 0.070, 0.030, '#4a545f', { at: [cx, 0.035, VZ0 + 0.015] });

    /* 天井。外板・断熱・内張りの 3 層が切り口に見える */
    const dz = 0.60, z1 = VZ0 + dz;
    const ceil = new THREE.PlaneGeometry(w, dz, 6, 2); ceil.rotateX(Math.PI / 2);
    b.geo(ceil, '#8996a2', { at: [cx, ROOF, VZ0 + dz / 2] });
    b.box(w + 0.05, 0.014, dz + 0.03, '#e9edef', { at: [cx - 0.005, ROOF + 0.044, VZ0 + dz / 2], m: 'gloss' });
    b.box(w, 0.028, 0.008, '#6f6a55', { at: [cx, ROOF + 0.023, z1 - 0.004] });
    b.box(w, 0.010, 0.012, '#c9d1d7', { at: [cx, ROOF + 0.004, z1 - 0.002] });
    [0.055, 0.695].forEach(x => b.box(0.045, 0.022, dz - 0.02, '#77838f', { at: [x, ROOF - 0.011, VZ0 + dz / 2] }));
    b.box(1.62, 0.020, 0.052, '#dfe5e9', { at: [0.44, ROOF - 0.012, -0.34], r: 0.006 });
    b.box(1.58, 0.008, 0.032, '#eef8ff', { at: [0.44, ROOF - 0.026, -0.34], m: 'lit', gain: 0.86 });

    /* 運転席側の仕切り壁 */
    const bz = 0.50;
    b.box(0.012, ROOF, bz, '#7c8894', { at: [VX1 - 0.006, ROOF / 2, VZ0 + bz / 2] });
    b.box(0.022, ROOF + 0.05, 0.010, '#6f6a55', { at: [VX1 + 0.011, ROOF / 2 + 0.024, VZ0 + bz - 0.005] });
    b.box(0.014, ROOF + 0.05, bz, '#e9edef', { at: [VX1 + 0.029, ROOF / 2 + 0.024, VZ0 + bz / 2], m: 'gloss' });

    /* 後ろの柱と、開いた後ろ扉 */
    b.box(0.070, ROOF + 0.060, 0.090, '#e6eaec', { at: [VX0 - 0.030, ROOF / 2 + 0.022, VZ0 + 0.030], r: 0.018, m: 'gloss' });
    b.box(0.012, ROOF - 0.05, 0.022, '#1c2025', { at: [VX0 + 0.004, ROOF / 2, VZ0 + 0.070] });   // 戸当たりゴム
    [['#c01f19', 0.80, 0.105], ['#e27a14', 0.70, 0.075], ['#e9e6dc', 0.625, 0.055]].forEach(([c, y, h]) => b.box(0.050, h, 0.026, c, { at: [VX0 - 0.034, y, VZ0 + 0.084], r: 0.008, m: 'gloss' }));
    still.take(b);

    const d = build(), dw = 0.60, dh = 1.80;
    d.box(dw, dh, 0.030, '#dfe4e7', { at: [-dw / 2, dh / 2, 0], r: 0.014, m: 'gloss' });
    d.box(dw - 0.10, 0.76, 0.012, '#8f9ba6', { at: [-dw / 2, 0.47, 0.018], r: 0.005 });
    d.box(dw - 0.10, 0.060, 0.012, '#a9b3bb', { at: [-dw / 2, 0.925, 0.018], r: 0.005 });
    d.box(dw - 0.09, 0.665, 0.010, '#1b2026', { at: [-dw / 2, 1.345, 0.0145], r: 0.004 });
    d.box(dw - 0.125, 0.625, 0.008, '#31465a', { at: [-dw / 2, 1.345, 0.018], m: 'gloss' });
    d.box(0.035, 0.150, 0.020, '#22272d', { at: [-dw + 0.075, 0.93, 0.034], r: 0.008, m: 'gloss' });
    [0.28, 0.98, 1.66].forEach(y => { d.box(0.075, 0.050, 0.014, '#b7c0c7', { at: [-0.020, y, 0.022], m: 'metal' }); d.cyl(0.011, 0.011, 0.070, '#ccd4da', { at: [0.022, y, 0.020], seg: 10, m: 'metal' }); });
    still.take(d, { m: frame([VX0 - 0.072, 0.030, VZ0 + 0.035], 0.16) });
  })();

  /* ==== 壁の棚・箱・ケーブルドラム ==== */
  const DRUM = [-0.405, 0.430, -0.405], drumAxis = V(Math.cos(0.92), 0, Math.sin(0.92));
  (function stores() {
    const b = build();
    b.box(0.470, 0.018, 0.215, '#b48a58', { at: [-0.375, 1.200, VZ0 + 0.125] });
    b.box(0.470, 0.030, 0.012, '#c69b66', { at: [-0.375, 1.210, VZ0 + 0.236] });
    [-0.560, -0.190].forEach(x => b.box(0.016, 0.110, 0.160, '#97a2ac', { at: [x, 1.140, VZ0 + 0.10], m: 'metal' }));
    b.box(0.190, 0.130, 0.150, '#2f6f9f', { at: [-0.490, 1.275, VZ0 + 0.135], r: 0.012, m: 'gloss' });
    b.box(0.200, 0.022, 0.160, '#3d86ba', { at: [-0.490, 1.348, VZ0 + 0.135], r: 0.008, m: 'gloss' });
    b.box(0.175, 0.180, 0.140, '#c9cdca', { at: [-0.285, 1.300, VZ0 + 0.130], r: 0.010 });
    b.box(0.177, 0.012, 0.142, '#8a918f', { at: [-0.285, 1.345, VZ0 + 0.130] });
    [-0.335, -0.235].forEach(x => b.box(0.022, 0.032, 0.008, '#4b5358', { at: [x, 1.342, VZ0 + 0.204] }));
    /* ドラムの架台 */
    const ax = drumAxis, off = 0.152;
    [-1, 1].forEach(s => {
      const cx = DRUM[0] + ax.x * off * s, cz = DRUM[2] + ax.z * off * s, px = -ax.z * 0.17, pz = ax.x * 0.17;
      b.pipe([[cx - px, 0.012, cz - pz], [cx, DRUM[1], cz], [cx + px, 0.012, cz + pz]], 0.011, '#7e8a94', { tension: 0, steps: 6, seg: 6, m: 'metal' });
      b.pipe([[cx - px, 0.012, cz - pz], [cx + px, 0.012, cz + pz]], 0.010, '#7e8a94', { seg: 6, m: 'metal' });
      b.sphere(0.026, '#c8d0d6', { at: [cx, DRUM[1], cz], seg: 8, rows: 5, m: 'metal' });
    });
    /* ドラムから後ろ扉の外へ出ていくケーブル */
    b.pipe([[DRUM[0] - 0.11, DRUM[1] - 0.205, DRUM[2] + 0.14], [-0.60, 0.060, -0.200], [-0.74, 0.010, -0.150], [-1.00, -0.036, -0.260], [-1.32, -0.036, -0.560], [-1.58, -0.036, -0.840]], 0.0095, '#e6b81e', { steps: 20, seg: 5 });
    still.take(b);
    /* 回る部分: つば 2 枚と巻いた黄色いケーブル */
    const d = build(), rot = [0, -Math.atan2(ax.z, ax.x), 0], ez = new THREE.Euler(0, 0, -Math.PI / 2), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rot[1], 0)).multiply(new THREE.Quaternion().setFromEuler(ez));
    const e = new THREE.Euler().setFromQuaternion(q), er = [e.x, e.y, e.z];
    const coil = [];
    for (let i = 0; i <= 8; i++) coil.push([0.200 + (i % 2 ? 0.014 : 0) + (i > 1 && i < 7 ? 0.008 : 0), -0.108 + i * 0.027]);
    d.lathe(coil, (x, y, z, i) => (Math.floor(i / 6) % 2 ? '#f0c224' : '#c99a12'), { at: DRUM, rot: er, seg: 20 });
    [-1, 1].forEach(s => {
      const o = 0.118 * s, at = [DRUM[0] + ax.x * o, DRUM[1], DRUM[2] + ax.z * o];
      d.lathe([[0.150, -0.005], [0.258, -0.005], [0.264, 0], [0.258, 0.005], [0.150, 0.005], [0.150, -0.005]], '#5b6671', { at, rot: er, seg: 19, m: 'metal' });
      if (s > 0) for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2 + 0.3, u = V(0, Math.cos(a), 0).addScaledVector(V(-ax.z, 0, ax.x), Math.sin(a));
        d.pipe([[at[0] + u.x * 0.02, at[1] + u.y * 0.02, at[2] + u.z * 0.02], [at[0] + u.x * 0.165, at[1] + u.y * 0.165, at[2] + u.z * 0.165]], 0.012, '#aab4bc', { seg: 6, m: 'metal' });
        d.cyl(0.009, 0.009, 0.012, '#dfe5e8', { at: [at[0] + u.x * 0.225, at[1] + u.y * 0.225, at[2] + u.z * 0.225], rot: er, seg: 6, m: 'metal' });
      }
    });
    still.take(d, { kind: 4, piv: DRUM });
    U.uDrum.value.copy(ax);
  })();

  /* ==== モニター台（ラック）と操作盤 ==== */
  const SCREEN = { w: 0.700, h: 0.420, at: [0.015, 1.352, 0.046] };
  (function rack() {
    const b = build(), W = 0.84, D = 0.40;
    /* 台の箱。上から 録画機・電源と通信の盤・開いた棚（アルミの機材ケース） */
    const f = D / 2 + 0.006, grey = '#87919a';
    b.box(W, 0.405, D, '#7b858e', { at: [0, 0.777, 0] });
    b.box(W, 0.016, D, '#6b757e', { at: [0, 0.052, 0] });
    b.box(W - 0.04, 0.044, 0.010, '#20262c', { at: [0, 0.022, D / 2 - 0.020] });
    b.box(0.090, 0.530, D, '#7b858e', { at: [-W / 2 + 0.045, 0.310, 0] }); b.box(0.020, 0.530, D, '#7b858e', { at: [W / 2 - 0.010, 0.310, 0] });
    [-1, 1].forEach(q => { b.box(0.030, 0.930, 0.014, '#a3adb5', { at: [q * (W / 2 - 0.015), 0.510, f], r: 0.004, m: 'metal' }); });
    b.box(W - 0.04, 0.530, 0.010, '#3a434b', { at: [0, 0.310, -D / 2 + 0.010] });
    b.box(0.774, 0.160, 0.012, grey, { at: [0, 0.888, f], r: 0.005 });
    b.box(0.560, 0.056, 0.012, '#14181d', { at: [0.050, 0.888, f + 0.005], r: 0.006, m: 'gloss' });
    b.box(0.540, 0.004, 0.004, '#5a6672', { at: [0.050, 0.896, f + 0.012] });
    b.box(0.012, 0.008, 0.004, '#63e6a0', { at: [0.300, 0.878, f + 0.012], m: 'lit', gain: 0.9 });
    [-0.325, 0.360].forEach(x => b.cyl(0.013, 0.013, 0.014, '#efe9d6', { at: [x, 0.888, f + 0.010], rot: [Math.PI / 2, 0, 0], seg: 10, m: 'gloss' }));
    /* 電源と通信の盤 */
    b.box(0.774, 0.210, 0.012, '#4b555e', { at: [0, 0.692, f], r: 0.005 });
    [-0.290, -0.165].forEach((x, i) => {
      b.cyl(0.046, 0.046, 0.010, '#1a1e23', { at: [x, 0.700, f + 0.008], rot: [Math.PI / 2, 0, 0], seg: 15, m: 'gloss' });
      b.cyl(0.038, 0.038, 0.004, '#e9e7dc', { at: [x, 0.700, f + 0.0125], rot: [Math.PI / 2, 0, 0], seg: 18 });
      b.box(0.004, 0.034, 0.002, '#c22219', { at: [x + (i ? 0.007 : -0.006), 0.708, f + 0.0155], rot: [0, 0, i ? -0.5 : 0.45] });
    });
    [-0.055, 0.000, 0.055, 0.110].forEach((x, i) => {
      b.box(0.030, 0.046, 0.010, '#1a1e23', { at: [x, 0.710, f + 0.008], r: 0.003 });
      b.box(0.020, 0.018, 0.010, i === 3 ? '#d8302a' : '#d9dcdd', { at: [x, 0.716, f + 0.014] });
      b.box(0.010, 0.006, 0.003, i === 2 ? '#ffb43a' : '#63e6a0', { at: [x, 0.654, f + 0.007], m: 'lit', gain: 0.8 });
    });
    [0.205, 0.285, 0.350].forEach(x => { b.cyl(0.024, 0.026, 0.018, '#aab3ba', { at: [x, 0.700, f + 0.012], rot: [Math.PI / 2, 0, 0], seg: 12, m: 'metal' }); b.cyl(0.014, 0.014, 0.022, '#1c2126', { at: [x, 0.700, f + 0.014], rot: [Math.PI / 2, 0, 0], seg: 10 }); });
    /* 盤へ差した調査ケーブルと電源線 */
    b.pipe([[0.205, 0.700, f + 0.020], [0.205, 0.692, f + 0.062], [0.190, 0.590, f + 0.066], [0.120, 0.505, f + 0.052], [-0.060, 0.470, f + 0.046], [-0.260, 0.500, f + 0.044], [-0.400, 0.560, f + 0.030], [-0.445, 0.520, 0.120]], 0.0090, '#e6b81e', { steps: 20, seg: 5 });
    b.pipe([[0.350, 0.700, f + 0.020], [0.350, 0.690, f + 0.052], [0.345, 0.560, f + 0.050], [0.350, 0.360, f + 0.020], [0.355, 0.120, 0.120]], 0.0070, '#17191d', { steps: 11, seg: 4 });
    /* 棚の中: アルミの機材ケースとオレンジの工具箱 */
    b.box(0.410, 0.300, 0.240, '#b9c1c7', { at: [-0.100, 0.212, 0.050], r: 0.012, m: 'metal' });
    b.box(0.414, 0.010, 0.244, '#5c656d', { at: [-0.100, 0.268, 0.051] });
    [-1, 1].forEach(q => { b.box(0.016, 0.304, 0.246, '#dde3e7', { at: [-0.100 + q * 0.200, 0.212, 0.050], r: 0.004, m: 'metal' }); b.box(0.034, 0.044, 0.012, '#eef2f4', { at: [-0.100 + q * 0.115, 0.264, 0.175], r: 0.004, m: 'metal' }); });
    b.box(0.110, 0.020, 0.020, '#20252a', { at: [-0.100, 0.300, 0.180], r: 0.006 });
    b.box(0.220, 0.130, 0.200, '#c9571c', { at: [0.255, 0.126, 0.060], r: 0.010, m: 'gloss' });
    b.box(0.224, 0.030, 0.204, '#24292e', { at: [0.255, 0.196, 0.060], r: 0.006 });
    b.box(0.100, 0.014, 0.016, '#24292e', { at: [0.255, 0.232, 0.060] });
    /* 天板。左の手前は操作盤を置くため DJ の前へ張り出す */
    const top = new THREE.Shape([[-0.580, -0.155], [-0.580, -0.425], [0.440, -0.425], [0.440, 0.215], [-0.415, 0.215], [-0.430, 0.020], [-0.545, -0.120]].map(p => new THREE.Vector2(p[0], p[1])));
    b.extrude(top, 0.022, '#d3d4cc', { rot: [-Math.PI / 2, 0, 0], at: [0, 0.982, 0] });
    b.box(1.020, 0.026, 0.008, '#a9814f', { at: [-0.070, 0.993, 0.428] });
    /* 張り出しの方づえ */
    [-0.36, 0.38].forEach(x => b.pipe([[x, 0.965, 0.395], [x, 0.780, 0.215]], 0.010, '#aab4bc', { seg: 6, m: 'metal' }));
    b.pipe([[-0.545, 0.978, 0.300], [-0.420, 0.800, 0.140]], 0.010, '#aab4bc', { seg: 6, m: 'metal' });

    /* モニターを囲う灰色の箱（写真と同じ組み方） */
    const y0 = 1.004, y1 = 1.660, h = y1 - y0;
    b.box(0.800, h, 0.010, '#a4a9a3', { at: [0.010, y0 + h / 2, -0.185] });
    [-0.400, 0.420].forEach(x => { b.box(0.022, h, 0.250, '#6d7883', { at: [x, y0 + h / 2, -0.070] }); b.box(0.024, h, 0.006, '#98a4af', { at: [x, y0 + h / 2, 0.057] }); });
    b.box(0.842, 0.022, 0.256, '#6d7883', { at: [0.010, y1 + 0.010, -0.070] });
    b.box(0.844, 0.024, 0.006, '#98a4af', { at: [0.010, y1 + 0.010, 0.060] });
    /* 上に載る木箱・書類・養生テープ */
    b.box(0.230, 0.090, 0.150, '#b78c58', { at: [0.265, y1 + 0.066, -0.070], r: 0.004 });
    b.box(0.200, 0.012, 0.120, '#5c4329', { at: [0.265, y1 + 0.107, -0.070] });
    [['#e9e7dd', 0.205, 0.10], ['#3b86b7', 0.245, 0.06], ['#e9e7dd', 0.285, 0.12], ['#d8d2bf', 0.325, 0.08]].forEach(([c, x, e], i) => b.box(0.014, 0.110 + e * 0.35, 0.100, c, { at: [x, y1 + 0.135, -0.075], rot: [0, 0, (i - 1.5) * 0.07] }));
    b.cyl(0.050, 0.050, 0.048, '#ecebe4', { at: [-0.010, y1 + 0.046, -0.050], seg: 12 });
    b.cyl(0.026, 0.026, 0.050, '#a4804f', { at: [-0.010, y1 + 0.046, -0.050], seg: 8 });
    b.box(0.240, 0.012, 0.170, '#e8e6dc', { at: [-0.230, y1 + 0.028, -0.060], rot: [0, 0.12, 0] });

    /* モニター本体 */
    const [sx, sy, sz] = SCREEN.at;
    b.box(SCREEN.w + 0.046, SCREEN.h + 0.056, 0.036, '#15181d', { at: [sx, sy - 0.006, sz - 0.0195], r: 0.004 });
    b.box(0.150, 0.050, 0.030, '#14171c', { at: [sx, 1.105, sz - 0.030], m: 'gloss' });
    b.box(0.260, 0.012, 0.130, '#14171c', { at: [sx, 1.011, sz - 0.020], r: 0.005, m: 'gloss' });
    b.box(0.010, 0.004, 0.002, '#8fdcff', { at: [sx + 0.320, sy - SCREEN.h / 2 - 0.018, sz], m: 'lit', gain: 0.8 });

    /* 机の上: オレンジの蓋の容器・書類ばさみ・赤ペン */
    b.cyl(0.034, 0.032, 0.062, '#d7d3c6', { at: [0.395, 1.035, 0.330], seg: 14, m: 'gloss' });
    b.cyl(0.037, 0.037, 0.034, '#ee6a1c', { at: [0.395, 1.082, 0.330], seg: 14, m: 'gloss' });
    b.box(0.230, 0.006, 0.290, '#5a4632', { at: [0.140, 1.030, 0.285], rot: [0.16, -0.10, 0] });
    b.box(0.210, 0.005, 0.270, '#eeeee6', { at: [0.140, 1.035, 0.287], rot: [0.16, -0.10, 0] });
    b.box(0.090, 0.016, 0.022, '#aeb6bc', { at: [0.128, 1.060, 0.165], rot: [0.16, -0.10, 0], m: 'metal' });
    still.take(b, { m: mRack });
  })();

  /* 操作盤（傾けた箱）。左にスティック、右へ小レバーとつまみ */
  const ST = V(-0.150, 0.036, 0.012), STICK_H = 0.088;
  const LV = [-0.040, 0.016, 0.072, 0.128], LEVER_H = 0.040;
  const stickPivot = ST.clone().applyMatrix4(mPanel), leverPivot = V(LV[0], 0.036, 0.020).applyMatrix4(mPanel);
  const panelDir = (x, y, z) => V(x, y, z).transformDirection(mPanel);
  const panelUp = panelDir(0, 1, 0);
  (function panel() {
    const b = build();
    b.box(0.450, 0.070, 0.200, '#d9d2cd', { at: [0, -0.002, 0], r: 0.007, full: 1, seg: 1 });
    b.box(0.446, 0.006, 0.196, '#8b949c', { at: [0, 0.034, 0] });
    [-1, 1].forEach(s => b.box(0.010, 0.074, 0.204, '#a7b0b7', { at: [s * 0.224, 0, 0], m: 'metal' }));
    [[-0.212, 0.086], [0.212, 0.086], [-0.212, -0.086], [0.212, -0.086]].forEach(([x, z]) => b.cyl(0.0055, 0.0055, 0.004, '#e8edf0', { at: [x, 0.038, z], seg: 8, m: 'metal' }));
    /* スティックの座 */
    b.cyl(0.036, 0.040, 0.008, '#c9d0d5', { at: [ST.x, 0.040, ST.z], seg: 16, m: 'metal' });
    b.lathe([[0.031, 0.043], [0.026, 0.052], [0.027, 0.055], [0.019, 0.063], [0.020, 0.066], [0.010, 0.075]], '#17191d', { at: [ST.x, 0, ST.z], seg: 14 });
    /* 小レバーの溝・角ボタン・つまみ */
    LV.forEach(x => {
      b.box(0.030, 0.003, 0.092, '#aeb6bc', { at: [x, 0.0375, 0.030] });
      b.box(0.010, 0.004, 0.072, '#1b1f24', { at: [x, 0.0385, 0.030] });
      b.box(0.030, 0.012, 0.018, x === LV[2] ? '#e2b321' : '#ece8dd', { at: [x, 0.042, -0.066] });
    });
    b.box(0.026, 0.012, 0.018, '#ece8dd', { at: [ST.x + 0.052, 0.042, -0.066] });
    [[0.186, 0.050], [0.186, 0.004]].forEach(([x, z]) => { b.cyl(0.015, 0.018, 0.020, '#22262c', { at: [x, 0.046, z], seg: 14, m: 'gloss' }); b.box(0.003, 0.002, 0.013, '#f2f4f5', { at: [x, 0.057, z - 0.006] }); });
    b.cyl(0.017, 0.019, 0.016, '#c22219', { at: [0.186, 0.044, -0.052], seg: 14, m: 'gloss' });
    b.cyl(0.0048, 0.0048, 0.140, '#d8302a', { at: [0.090, 0.046, 0.086], rot: [0, 0.10, Math.PI / 2], seg: 8, m: 'gloss' });
    /* 動かない 3 本 */
    LV.slice(1).forEach((x, i) => { b.box(0.013, 0.034, 0.008, '#c4ccd2', { at: [x, 0.054, 0.020 + (i - 1) * 0.012], rot: [-0.2 + i * 0.2, 0, 0], m: 'metal' }); b.box(0.020, 0.014, 0.014, '#e9e6dc', { at: [x, 0.074, 0.017 + (i - 1) * 0.012 + i * 0.004], r: 0.004 }); });
    still.take(b, { m: mPanel });
    /* 盤を傾けて受ける台と、奥へ抜ける配線 */
    const s = build(), side = new THREE.Shape([[-0.095, 0], [0.090, 0], [0.090, 0.022], [-0.080, 0.112]].map(p => new THREE.Vector2(p[0], p[1])));
    [-0.19, 0.19].forEach(x => s.extrude(side, 0.012, '#5f6a75', { rot: [0, -Math.PI / 2, 0], at: [PANEL.at[0] + x, 1.003, PANEL.at[2]] }));
    s.pipe([[PANEL.at[0] + 0.10, 1.030, 0.205], [PANEL.at[0] + 0.16, 1.014, 0.150], [PANEL.at[0] + 0.24, 1.014, 0.105], [PANEL.at[0] + 0.30, 1.020, 0.020]], 0.006, '#1c2025', { steps: 14, seg: 6 });
    still.take(s, { m: mRack });

    const k = build();
    k.cyl(0.0062, 0.0062, STICK_H - 0.018, '#c9d1d7', { at: [ST.x, 0.036 + STICK_H / 2, ST.z], seg: 10, m: 'metal' });
    k.lathe([[0.007, STICK_H - 0.040], [0.0095, STICK_H - 0.012], [0.0165, STICK_H + 0.002], [0.0175, STICK_H + 0.014], [0.0120, STICK_H + 0.025], [0.0001, STICK_H + 0.028]], '#0f1114', { at: [ST.x, 0.036, ST.z], seg: 12, m: 'gloss' });
    k.box(0.007, 0.004, 0.007, '#e23a24', { at: [ST.x, 0.036 + STICK_H + 0.028, ST.z], m: 'gloss' });
    still.take(k, { kind: 5, piv: stickPivot.toArray(), m: mPanel });
    const l = build();
    l.box(0.013, LEVER_H, 0.008, '#c4ccd2', { at: [LV[0], 0.036 + LEVER_H / 2, 0.020], m: 'metal' });
    l.box(0.021, 0.016, 0.015, '#f0c224', { at: [LV[0], 0.036 + LEVER_H + 0.004, 0.020], r: 0.004 });
    still.take(l, { kind: 6, piv: leverPivot.toArray(), m: mPanel });
    U.uStick.value.copy(panelDir(0, 0, -1));   // + で画面右（車の進む側）へ倒れる
    U.uLever.value.copy(panelDir(1, 0, 0));
  })();

  /* ==== 右の木の棚（写真の配置） ==== */
  (function shelf() {
    const b = build(), x = 1.335, z = VZ0 + 0.135, w = 0.290;
    [[0.955], [1.205], [1.455]].forEach(([y]) => b.box(w, 0.016, 0.230, '#bb9160', { at: [x, y, z] }));
    [-1, 1].forEach(s => b.box(0.016, 0.640, 0.230, '#c69c69', { at: [x + s * w / 2, 1.270, z] }));
    b.box(w, 0.640, 0.008, '#94703f', { at: [x, 1.270, z - 0.112] });
    b.box(0.210, 0.150, 0.150, '#aab9c0', { at: [x, 1.040, z + 0.02], r: 0.010, m: 'gloss' });
    b.box(0.100, 0.070, 0.120, '#d4d8d6', { at: [x - 0.070, 1.250, z + 0.02], r: 0.006 });
    b.box(0.085, 0.100, 0.110, '#3d4650', { at: [x + 0.065, 1.265, z + 0.02], r: 0.006 });
    b.cyl(0.062, 0.062, 0.075, '#eeeee8', { at: [x + 0.050, 1.502, z + 0.03], seg: 12 });
    b.box(0.110, 0.055, 0.130, '#7fa7bd', { at: [x - 0.075, 1.492, z + 0.02], r: 0.008 });
    /* 下に畳んだ安全コーンの袋とバケツ */
    b.cyl(0.115, 0.095, 0.230, '#3b7fae', { at: [1.340, 0.118, VZ0 + 0.170], seg: 14, m: 'gloss' });
    b.torus(0.116, 0.006, '#8fb9d3', { at: [1.340, 0.232, VZ0 + 0.170], rot: [Math.PI / 2, 0, 0], seg: 14, rows: 4 });
    b.box(0.250, 0.270, 0.200, '#5d6873', { at: [1.350, 0.560, VZ0 + 0.120], r: 0.010 });
    b.box(0.200, 0.018, 0.010, '#c9d0d5', { at: [1.350, 0.600, VZ0 + 0.226], m: 'metal' });
    still.take(b);
  })();

  /* ==== 車の外: コーンと短いバー ==== */
  (function outside() {
    /* kit.cone / kit.bar と同じ寸法・色。1 回の描画へ焼き込むため、台座の面だけ減らして組み直す */
    const c1 = [-0.840, ROAD, 0.390], c2 = [-1.350, ROAD, 0.330], b = build();
    const rad = y => 0.128 - (y - 0.03) / 0.67 * 0.100;
    [c1, c2].forEach(([x, y, z], i) => {
      b.box(0.36, 0.36, 0.028, '#c5241a', { at: [x, y + 0.014, z], rot: [-Math.PI / 2, 0, i ? 0.3 : -0.12], r: 0.012 });
      [[0.03, 0.24, '#e23a24'], [0.24, 0.34, '#f3f1ea'], [0.34, 0.44, '#e23a24'], [0.44, 0.53, '#f3f1ea'], [0.53, 0.70, '#e23a24']]
        .forEach(([p, q, col]) => b.cyl(rad(q), rad(p), q - p, col, { at: [x, y + (p + q) / 2, z], seg: 18, m: 'gloss', open: q < 0.7 }));
      b.torus(0.046, 0.009, '#17181b', { at: [x, ROAD + 0.612, z], rot: [Math.PI / 2, 0, 0], seg: 12, rows: 5 });
    });
    const dx = c1[0] - c2[0], dz = c1[2] - c2[2], len = Math.hypot(dx, dz) - 0.10, ang = -Math.atan2(dz, dx);
    for (let i = 0; i < 4; i++) {
      const f = (i + 0.5) / 4 - 0.5;
      b.cyl(0.017, 0.017, len / 4, i % 2 ? '#f4c416' : '#17181b', { at: [(c1[0] + c2[0]) / 2 + Math.cos(ang) * len * f, ROAD + 0.612, (c1[2] + c2[2]) / 2 - Math.sin(ang) * len * f], rot: [0, ang, Math.PI / 2], seg: 10, m: 'gloss' });
    }
    still.take(b);
  })();

  const skin = surface();
  const stillMesh = still.mesh(skin);
  world.add(stillMesh);

  /* ==== 地面の断面（舗装・砕石・土・砂） ==== */
  const soil = (() => {
    const S = 1024 / HB, H = (ROAD - BOT) * S, RH = 1024 - 2 * Math.ceil(H);
    const rowY = [0, Math.ceil(H)], roadY = 2 * Math.ceil(H);
    const yy = y => (ROAD - y) * S;
    const c = kit.canvas(1024, 1024, g => {
      const wob = (x, k) => Math.sin(x * 0.011 + k) * 3 + Math.sin(x * 0.037 + k * 2.1) * 1.6;
      const face = () => {
        const layer = (y0, y1, col, k) => {
          g.fillStyle = col; g.beginPath(); g.moveTo(0, yy(y1) + 4);
          for (let x = 0; x <= 2048; x += 16) g.lineTo(x, yy(y0) + (k ? wob(x, k) : 0));
          g.lineTo(2048, yy(y1) + 4); g.closePath(); g.fill();
        };
        const speck = (n, y0, y1, cols, a, b) => { for (let i = 0; i < n; i++) { g.fillStyle = cols[(rnd() * cols.length) | 0]; const s = a + rnd() * (b - a); g.fillRect(rnd() * 2048, yy(y0) + rnd() * (yy(y1) - yy(y0)), s, s * (0.6 + rnd() * 0.5)); } };
        const stone = (n, y0, y1, cols, a, b) => { for (let i = 0; i < n; i++) {
          const x = rnd() * 2048, r = a + rnd() * (b - a), y = yy(y0) + r + rnd() * Math.max(1, yy(y1) - yy(y0) - 2 * r), t = rnd() * 3, q = 0.55 + rnd() * 0.35;
          g.fillStyle = 'rgba(20,14,8,.45)'; g.beginPath(); g.ellipse(x + 1, y + 2, r, r * q, t, 0, 7); g.fill();
          g.fillStyle = cols[(rnd() * cols.length) | 0]; g.beginPath(); g.ellipse(x, y, r, r * q, t, 0, 7); g.fill();
          g.fillStyle = 'rgba(255,246,225,.28)'; g.beginPath(); g.ellipse(x - r * 0.2, y - r * 0.25, r * 0.55, r * q * 0.4, t, 0, 7); g.fill();
        } };
        layer(ROAD, -0.10, '#3d4146', 0);
        speck(2600, ROAD, -0.094, ['#5c6167', '#2b2e33', '#7d8288', '#33373c'], 2, 5);
        layer(-0.092, -0.16, '#857d6d', 1);
        stone(620, -0.092, -0.158, ['#a9a392', '#8d8573', '#c2bcab', '#6f6959', '#9a8f7a'], 5, 11);
        layer(-0.156, -0.36, '#7a5a3c', 2);
        speck(5200, -0.158, -0.36, ['#8c6a48', '#664930', '#9b7a55', '#5a402a'], 2, 5);
        stone(110, -0.166, -0.34, ['#a08a6c', '#8a7357', '#b59f7f'], 4, 10);
        layer(-0.34, -0.607, '#c09a5e', 3);
        speck(9000, -0.345, -0.60, ['#d3b076', '#ad8850', '#cba566', '#9c7844', '#dfc08a'], 2, 4);
        stone(60, -0.50, -0.60, ['#d8c194', '#b89868'], 3, 6);
        layer(-0.600, BOT - 0.02, '#5d412a', 4);
        speck(3800, -0.604, BOT, ['#6f5036', '#4a3220', '#80603f', '#3f2a1b'], 2, 5);
        stone(120, -0.612, BOT, ['#8f7859', '#75603f', '#a68e6b'], 5, 12);
        /* 管の上に落ちる影 */
        const s = g.createLinearGradient(0, yy(-0.195), 0, yy(-0.235));
        s.addColorStop(0, 'rgba(25,15,6,0)'); s.addColorStop(1, 'rgba(25,15,6,.55)');
        g.fillStyle = s; g.fillRect(0, yy(-0.195), 2048, yy(-0.24) - yy(-0.195));
        g.fillStyle = 'rgba(235,238,240,.35)'; g.fillRect(0, 0, 2048, 3);
      };
      [0, 1].forEach(i => { g.save(); g.beginPath(); g.rect(0, rowY[i], 1024, Math.ceil(H)); g.clip(); g.translate(-1024 * i, rowY[i]); seed = 77001; face(); g.restore(); });
      /* 路面 */
      g.save(); g.beginPath(); g.rect(0, roadY, 1024, RH); g.clip(); g.translate(0, roadY);
      g.fillStyle = '#4a4f55'; g.fillRect(0, 0, 1024, RH);
      for (let i = 0; i < 5200; i++) { g.fillStyle = ['#5e646a', '#383c41', '#727880', '#42474c'][(rnd() * 4) | 0]; const s = 1 + rnd() * 2.4; g.fillRect(rnd() * 1024, rnd() * RH, s, s); }
      g.restore();
    });
    c.tex.wrapS = THREE.MirroredRepeatWrapping;
    const P = [], N = [], T = [], C = [];
    const quad = (a, b, d, e, n, uv, col = [1, 1, 1]) => {   // a b / d e = 左上 右上 / 左下 右下
      [[a, uv[0]], [d, uv[2]], [b, uv[1]], [b, uv[1]], [d, uv[2]], [e, uv[3]]].forEach(([p, t]) => { P.push(...p); N.push(...n); T.push(t[0] / 1024, 1 - t[1] / 1024); C.push(...col); });
    };
    /* 前の面は左右 2 段に分けて貼る */
    const front = (x0, x1, y0, y1, z, z2 = z, n = [0, 0, 1], v0 = y0, v1 = y1, col) => {
      [[-HB, 0, 0], [0, HB, 1]].forEach(([a, b, i]) => {
        const l = Math.max(a, x0), r = Math.min(b, x1); if (r <= l) return;
        const u = x => (x - a) * S, v = y => rowY[i] + Math.min(H - 1, Math.max(1, yy(y)));
        quad([l, y0, z], [r, y0, z], [l, y1, z2], [r, y1, z2], n, [[u(l), v(v0)], [u(r), v(v0)], [u(l), v(v1)], [u(r), v(v1)]], col);
      });
    };
    front(-WA, WA, ROAD, PY + RO - 0.001, ZF);
    [[-HB, -WA], [WA, HB]].forEach(([a, b]) => front(a, b, ROAD, PY + RO - 0.012, ZF));
    const [bz, by] = BENCH;
    front(-HB, HB, by, by - 0.0001, ZF + 0.06, bz, [0, 1, 0], -0.42, -0.50, [0.92, 0.92, 0.92]);
    front(-HB, HB, by, BOT, bz);
    /* 路面と側面 */
    const rz = z => roadY + 2 + ((ZF - z) / 1.65) * (RH - 4);
    quad([-HB, ROAD, -0.95], [HB, ROAD, -0.95], [-HB, ROAD, ZF], [HB, ROAD, ZF], [0, 1, 0], [[0, rz(-0.95)], [1024, rz(-0.95)], [0, rz(ZF)], [1024, rz(ZF)]]);
    [-1, 1].forEach(s => {
      const a = [s * HB, ROAD, s > 0 ? ZF : -0.95], b = [s * HB, ROAD, s > 0 ? -0.95 : ZF], d = [a[0], BOT, a[2]], e = [b[0], BOT, b[2]];
      quad(a, b, d, e, [s, 0, 0], [[0, 1], [1000, 1], [0, H - 1], [1000, H - 1]], [0.7, 0.7, 0.7]);
      const p = [s * HB, by, s > 0 ? bz : ZF], q = [s * HB, by, s > 0 ? ZF : bz];
      quad(p, q, [p[0], BOT, p[2]], [q[0], BOT, q[2]], [s, 0, 0], [[0, yy(by)], [100, yy(by)], [0, H - 1], [100, H - 1]], [0.7, 0.7, 0.7]);
    });
    const g = new THREE.BufferGeometry(), n = P.length / 3, su = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) su[i * 4] = 0.92;
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(su, 4)); g.setAttribute('aPiv', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    return new THREE.Mesh(g, surface({ map: c.tex }));
  })();
  world.add(soil);

  /* ==== 自走カメラ車 ==== 前が +x。ステンレスの箱・左右 3 輪・白く光る筒とレンズ */
  const car = (() => {
    const a = bin(), b = build(), wr = 0.040, wy = -(R - 0.0135) + wr, wz = 0.0665, wx = [-0.128, -0.008, 0.112];
    const st = '#cdd4d9', st2 = '#9aa4ac';
    b.box(0.330, 0.058, 0.094, st2, { at: [-0.008, -0.062, 0], r: 0.008, m: 'metal' });
    b.box(0.290, 0.050, 0.104, st, { at: [-0.020, -0.012, 0], r: 0.012, full: 1, seg: 1, m: 'metal' });
    b.box(0.230, 0.012, 0.070, '#e4e9ec', { at: [-0.026, 0.018, 0], m: 'metal' });
    [-0.085, -0.030, 0.025].forEach(x => { b.box(0.034, 0.010, 0.050, '#b4bdc4', { at: [x, 0.028, 0], m: 'metal' }); b.box(0.010, 0.012, 0.018, '#5b656d', { at: [x, 0.036, 0], m: 'metal' }); });
    b.box(0.070, 0.004, 0.036, '#f0c224', { at: [0.066, 0.026, 0] });
    /* 側板とボルト、保護のパイプ */
    [-1, 1].forEach(s => {
      b.box(0.300, 0.024, 0.006, '#7d8890', { at: [-0.008, -0.036, s * 0.053], m: 'metal' });
      if (s > 0) [-0.130, -0.070, -0.010, 0.050, 0.110].forEach(x => b.cyl(0.005, 0.005, 0.004, '#eef2f4', { at: [x, -0.012, s * 0.053], rot: [Math.PI / 2, 0, 0], seg: 6, m: 'metal' }));
      b.pipe([[-0.150, 0.000, s * 0.050], [-0.120, 0.044, s * 0.050], [0.070, 0.046, s * 0.046], [0.128, 0.020, s * 0.036]], 0.0048, '#dfe5e8', { steps: 12, seg: 5, m: 'metal' });
    });
    b.box(0.018, 0.012, 0.006, '#d8302a', { at: [-0.115, 0.020, 0.054], m: 'gloss' });
    /* 頭: 首・白く光る筒・黒いレンズ */
    const ry = [0, 0, -Math.PI / 2];
    b.cyl(0.034, 0.038, 0.034, st2, { at: [0.140, -0.006, 0], rot: ry, seg: 18, m: 'metal' });
    b.cyl(0.046, 0.046, 0.010, '#e4e9ec', { at: [0.160, -0.006, 0], rot: ry, seg: 18, m: 'metal' });
    b.cyl(0.044, 0.044, 0.044, '#fff3d4', { at: [0.187, -0.006, 0], rot: ry, seg: 18, m: 'lit', gain: 1.15 });
    b.cyl(0.046, 0.046, 0.007, '#d7dee2', { at: [0.212, -0.006, 0], rot: ry, seg: 18, m: 'metal' });
    b.lathe([[0.034, 0], [0.034, 0.020], [0.028, 0.032], [0.022, 0.034], [0.020, 0.028], [0.0001, 0.026]], '#14171b', { at: [0.215, -0.006, 0], rot: ry, seg: 18, m: 'gloss' });
    /* 後ろ: ケーブルの付け根（ばね状の保護） */
    b.cyl(0.022, 0.026, 0.026, st2, { at: [-0.178, -0.030, 0], rot: ry, seg: 16, m: 'metal' });
    const sp = []; for (let i = 0; i <= 8; i++) sp.push([0.0125 + (i % 2 ? 0.0035 : 0), i * 0.0082]);
    b.lathe(sp, '#c3ccd2', { at: [-0.190, -0.030, 0], rot: [0, 0, Math.PI / 2], seg: 12, m: 'metal' });
    a.take(b);
    wx.forEach(x => [-1, 1].forEach(s => {
      const w = build(), z = s * wz, near = s > 0;
      w.cyl(wr - 0.003, wr - 0.003, 0.028, '#17191c', { at: [x, wy, z], rot: [Math.PI / 2, 0, 0], seg: 14 });
      if (near) for (let i = 0; i < 10; i++) { const t = i / 10 * Math.PI * 2; w.box(0.010, 0.006, 0.029, '#25282c', { at: [x + Math.cos(t) * (wr - 0.003), wy + Math.sin(t) * (wr - 0.003), z], rot: [0, 0, t + Math.PI / 2] }); }
      if (near) {
        w.cyl(0.021, 0.021, 0.006, '#aeb7be', { at: [x, wy, z + 0.0145], rot: [Math.PI / 2, 0, 0], seg: 14, m: 'metal' });
        for (let i = 0; i < 4; i++) { const t = i / 4 * Math.PI * 2; w.box(0.0075, 0.0075, 0.004, '#30363b', { at: [x + Math.cos(t) * 0.0125, wy + Math.sin(t) * 0.0125, z + 0.018], rot: [0, 0, t] }); }
      }
      a.take(w, { kind: 3, piv: [x, wy, z] });
    }));
    const m = a.mesh(skin);
    m.position.set(0, PY, ZF);
    m.userData.wr = wr;
    return m;
  })();
  world.add(car);

  /* 頭のまわりのにじみ（加算） */
  const halo = kit.pool('#ffe9bd', 0.20, { opacity: 0.5 });
  halo.rotation.set(0, 0, 0);
  world.add(halo);

  /* ==== ケーブル ==== 黄色の編み線と、紫がかった細い線 */
  const rope1 = kit.rope('#f2c018', 0.0088, { steps: 32, seg: 6 }), rope2 = kit.rope('#8f78a8', 0.0050, { steps: 28, seg: 4 });
  const uBraid = { value: 0 };
  rope1.material.onBeforeCompile = s => {
    s.uniforms.uBraid = uBraid;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRp, vRn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRp = position; vRn = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRp, vRn; uniform float uBraid;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float tw = sin((vRp.x - uBraid) * 230.0 + atan(vRn.y, vRn.z) * 2.0);
        diffuseColor.rgb = mix(diffuseColor.rgb * 0.62, mix(diffuseColor.rgb, vec3(0.95, 0.90, 0.72), 0.45), smoothstep(-0.35, 0.45, tw));`);
  };
  const FR = [0, 0.035, 0.085, 0.16, 0.28, 0.45, 0.68, 1];
  const pts1 = FR.map(() => V()), pts2 = FR.map(() => V());
  world.add(rope1, rope2);

  /* ==== モニターの映像 ==== 管の中をレンズから見た絵を、円筒との交点で解く */
  const digits = kit.canvas(384, 48, g => {
    g.clearRect(0, 0, 384, 48);
    g.font = 'bold 42px "DejaVu Sans Mono", Menlo, Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineJoin = 'round'; g.lineWidth = 8;
    '0123456789.m'.split('').forEach((ch, i) => { g.save(); g.beginPath(); g.rect(i * 32, 0, 32, 48); g.clip(); g.strokeStyle = '#000'; g.strokeText(ch, i * 32 + 16, 26); g.fillStyle = '#fff'; g.fillText(ch, i * 32 + 16, 26); g.restore(); });
  }).tex;
  const uS = { value: 0 }, uBox = { value: 0 }, uRec = { value: 0 }, uOn = { value: 1 }, uDig = { value: [0, 1, 2, 10, 4, 11] };
  const screenMat = new THREE.ShaderMaterial({
    uniforms: { uS, uBox, uRec, uOn, uDig, uAtlas: { value: digits }, uTime: U.uTime },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform float uS, uBox, uRec, uOn, uTime; uniform float uDig[6]; uniform sampler2D uAtlas;
      const float ASP = ${(SCREEN.w / SCREEN.h).toFixed(4)}, RR = ${R.toFixed(3)}, J = ${JOINT.toFixed(3)}, F = 0.90;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      float seg(vec2 p, vec2 a, vec2 b){ vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
      void main(){
        vec2 q = (vUv - 0.5) * vec2(ASP, 1.0);
        vec2 c = vec2(0.0, -0.12);
        float a = max(dot(q, q), 1e-5), b = dot(q, c), t = (-b + sqrt(max(0.0, b * b - a * (dot(c, c) - 1.0)))) / a;
        bool water = false;
        if (q.y < 0.0) { float tw = (-0.80 - c.y) / q.y; if (tw < t) { t = tw; water = true; } }
        vec2 w = c + t * q;
        float z = t * F, X = uS + z * RR, px = min(fwidth(X), 0.2);     // 奥行き(半径) / 管に沿った位置(m)
        float ang = 1.5708 - atan(w.x, w.y), light = 1.0 / (1.0 + pow(max(z - 0.9, 0.0) / 2.3, 2.0)) * exp(-z * 0.045), glint = 1.0 / (1.0 + pow(max(z - 0.9, 0.0) / 5.0, 2.0)) * exp(-z * 0.05);
        vec3 col;
        float dj = (fract(X / J + 0.5) - 0.5) * J, far = exp(-z * 0.05);
        float gap = smoothstep(0.0055 + px, 0.0025, abs(dj + 0.001)), rim = smoothstep(0.024 + px, 0.014, abs(dj - 0.012)) * smoothstep(0.0, 0.006, dj);
        if (!water) {
          float n = vn(vec2(ang * 3.0, X * 9.0)), n2 = vn(vec2(ang * 22.0, X * 60.0));
          vec3 wall = vec3(0.64, 0.655, 0.62) * (0.80 + 0.30 * n);
          wall *= 0.93 + 0.10 * n2;
          vec2 cell = vec2(ang * 9.0, X * 26.0); float sp = h21(floor(cell));
          wall *= 1.0 - 0.45 * step(0.94, sp) * smoothstep(0.34, 0.10, length(fract(cell) - 0.5));
          float low = smoothstep(-0.30, -0.80, w.y + 0.10 * (vn(vec2(X * 14.0, 3.0)) - 0.5));
          wall = mix(wall, vec3(0.16, 0.125, 0.07), low * low * 0.85);
          wall *= 1.0 - 0.74 * smoothstep(-0.655, -0.735, w.y + 0.050 * (vn(vec2(X * 26.0, 8.0 + sign(w.x))) - 0.5) + 0.045 * (n2 - 0.5));   // 水ぎわの黒い汚れの帯
          col = wall * light;
          col = mix(col, vec3(0.90, 0.92, 0.86) * mix(light, glint, 0.65), rim * 0.70);
          col *= 1.0 - gap * 0.92;
          /* 6 本に 1 本の継手にだけある細いひび */
          float k = floor(X / J + 0.5), u = X - k * J;
          for (int i = 0; i < 2; i++) {
            float kk = k + float(i), uu = X - kk * J;
            if (mod(kk + 0.5, 6.0) < 1.0) {
              vec2 p = vec2(uu, (ang - 2.55) * RR);
              p += (vec2(vn(p * 95.0), vn(p * 95.0 + 7.0)) - 0.5) * 0.0100 + (vec2(vn(p * 310.0), vn(p * 310.0 + 3.0)) - 0.5) * 0.0018;      // まっすぐな線にしない。細かい揺れは小さくして太さを保つ
              float d = min(seg(p, vec2(0.004, -0.002), vec2(-0.034, 0.006)), seg(p, vec2(-0.034, 0.006), vec2(-0.060, -0.003)));
              d = min(d, min(seg(p, vec2(-0.060, -0.003), vec2(-0.096, 0.010)), seg(p, vec2(-0.096, 0.010), vec2(-0.116, 0.007))));
              float d2 = min(seg(p, vec2(-0.060, -0.003), vec2(-0.088, -0.022)), seg(p, vec2(-0.034, 0.006), vec2(-0.056, 0.026)));
              float dot1 = t * fwidth(vUv.y) * RR;                                   // 1 画素の太さ。小さい画面でも線を切らさない
              float thin = max(mix(0.0030, 0.0014, clamp(-uu / 0.12, 0.0, 1.0)), dot1 * 1.1);
              col *= 1.0 - 0.30 * smoothstep(0.024, 0.0, min(d, d2));              // にじんだ水じみ
              col *= 1.0 + 0.22 * smoothstep(thin * 2.6, thin * 1.3, d);             // 欠けた縁が灯りを拾う
              col = mix(col, vec3(0.050, 0.042, 0.032) * light, 0.93 * smoothstep(thin, thin * 0.45, d));
              col = mix(col, vec3(0.085, 0.072, 0.055) * light, 0.78 * smoothstep(max(0.0017, dot1), 0.0006, d2));
            }
          }
        } else {
          float r = vn(vec2(w.x * 7.0, X * 16.0 - uTime * 0.5)), s = vn(vec2(w.x * 5.0 + 4.0 + 0.6 * r, X * 88.0 - uTime * 1.6)) * 0.72 + 0.28 * vn(vec2(w.x * 13.0, X * 41.0 - uTime));   // 流れを横切るさざ波
          vec3 wat = mix(vec3(0.33, 0.33, 0.13), vec3(0.52, 0.50, 0.25), r);
          float bank = abs(w.x) + 0.075 * vn(vec2(X * 15.0, 5.0 + sign(w.x)));
          wat = mix(wat, vec3(0.085, 0.070, 0.038), smoothstep(0.44, 0.61, bank) * 0.88);
          col = wat * light * 1.05;
          col += vec3(0.85, 0.86, 0.70) * light * smoothstep(0.58, 0.90, s) * exp(-pow(w.x / 0.20, 2.0)) * 0.55 * smoothstep(0.020, 0.004, px);
          col = mix(col, vec3(0.8, 0.82, 0.7) * light * 0.8, rim * 0.25);
        }
        col *= mix(0.55, 1.0, smoothstep(1.05, 0.45, length(q * vec2(0.86, 1.1))));    // 周辺の落ち
        /* 見つけた傷を囲む黄色い細枠 */
        if (uBox > 0.002) {
          vec2 bc = vec2(-0.440, 0.296), bh = vec2(0.186, 0.148) * mix(1.9, 1.0, uBox), e = abs(q - bc) - bh;
          float o = max(e.x, e.y), line = smoothstep(0.0165, 0.0115, abs(o));
          float corner = step(-0.052, e.x) * step(-0.052, e.y);
          vec3 y = vec3(1.0, 0.80, 0.06);
          col = mix(col, y * 1.20, line * max(corner, 0.55 + 0.45 * uRec) * smoothstep(0.0, 0.35, uBox));
          col += y * 0.10 * uRec * step(o, 0.0);
        }
        /* 記録中を示す赤い点（点滅しない） */
        col = mix(col, vec3(0.85, 0.06, 0.04), smoothstep(0.024, 0.018, length(q - vec2(0.735, 0.405))) * uRec);
        /* 距離 */
        vec2 tx = (q - vec2(0.080, 0.338)) / vec2(0.0867, 0.130), gx = dFdx(tx) / vec2(12.0, 1.0), gy = dFdy(tx) / vec2(12.0, 1.0);
        if (tx.x > 0.0 && tx.x < 6.0 && tx.y > 0.0 && tx.y < 1.0) {
          float g = uDig[int(tx.x)];
          vec4 d = textureGrad(uAtlas, vec2((g + fract(tx.x) * 0.94 + 0.03) / 12.0, tx.y), gx, gy);   // 桁の境目に線を出さない
          col = mix(col, vec3(0.86, 0.89, 0.90) * d.r, d.a);
        }
        gl_FragColor = vec4(min(col, vec3(1.2)) * uOn, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h), screenMat);
  screen.applyMatrix4(mRack.clone().multiply(frame(SCREEN.at)));
  world.add(screen);

  /* ==== 時間 → 走り ==== */
  const ramp = u => { u = clamp(u); return u * u * u - u * u * u * u / 2; };                 // smoothstep の積分
  const phase = t => { const v = t - T_GO; return v < 0 ? v + LOOP : v; };
  function runAt(tau) {                                       // 走り出しから tau 秒後の距離
    if (tau <= 0) return 0; if (tau >= T_RUN) return PERIOD;
    const a = Math.min(tau, RAMP), out = Math.max(0, tau - (T_RUN - RAMP));
    let s = V_MAX * RAMP * ramp(a / RAMP) + V_MAX * Math.max(0, Math.min(tau, T_RUN - RAMP) - RAMP);
    if (out > 0) s += V_MAX * (out - RAMP * ramp(out / RAMP));
    return s;
  }
  const speedAt = tau => (tau < 0 || tau > T_RUN) ? 0 : Math.min(ease(tau, 0, RAMP), 1 - ease(tau, T_RUN - RAMP, T_RUN));
  const RUN0 = runAt(phase(0));
  /* スティックは車より 0.08 秒だけ先に動く。倒す直前に少し引く */
  function stickAt(t) {
    const tau = phase(t) + 0.08, w = tau > LOOP ? tau - LOOP : tau;
    const pre = ease(t, 7.22, 7.40) - ease(t, 7.44, 7.56);
    return 0.42 * speedAt(w) - 0.09 * pre;
  }
  const leverAt = t => mix(0.42, -0.42, ease(t, 4.52, 4.64) - ease(t, 5.16, 5.32));

  const LV_OFF = V(-0.030, 0.040, -0.004);                    // 指先がつまみに届くよう、握りの中心は斜め上に置く
  const v1 = V(), v2 = V(), grip = [0, 0, 0], palm = [0, 0, 0], dir = [0, 0, 0];
  const wd = (x, y, z) => toG(V(x, y, z));
  const spP = V(0.20, -0.80, -0.55).normalize(), spD = V(0.86, -0.22, 0.42).normalize(), v3 = V(), v4 = V();   // スティックを握る手。棒の傾きに手首も付いていく
  const STICK_GRIP = STICK_H + 0.015;                                   // 玉を手のひらで包む高さ（これより低いと玉が手の甲へ突き抜ける）
  const LP = { palm: wd(0.10, -0.92, -0.25), dir: wd(0.70, -0.66, 0.20) };   // 小レバーへは上から指を降ろす（前腕がスティックに当たらない）
  const REST = V(-0.455, 1.030, 0.095).applyMatrix4(mRack), restG = toG(REST);
  const DESK = { palm: wd(0.15, -1, 0.05), dir: wd(0.72, -0.12, 0.60) };
  /* 側板の前の角に指を掛ける。角の位置から手首を逆算する */
  const eP = V(0.96, -0.16, -0.20).normalize(), eD = V(0.10, 0.62, 0.78).normalize();
  const EDGE = { palm: toG(eP), dir: toG(eD) }, handL = [0, 0, 0];
  const holdG = toG(V(-0.410, 1.355, 0.050).applyMatrix4(mRack).addScaledVector(eD, -0.098).addScaledVector(eP, -0.030));
  const L_ARM = { palm: [0, 0, 0], dir: [0, 0, 0], pole: wd(-0.10, -0.90, -0.60), curl: 0.22 };
  const R_ARM = { at: 'grip', palm, dir, pole: wd(-0.55, -0.85, 0.35), curl: 0.7 };

  return {
    group, yaw: YAW, loop: LOOP, helmet: true,
    frame: { box: [2.10, 2.66], at: [0.205, 0.545, 0.35], az: 0.13, el: 0.045, drift: 0.035 },
    wide: { box: [3.30, 2.68], at: [0.10, 0.548, 0.35], az: 0.10, el: 0.05, drift: 0.05 },

    pose(t, P) {
      /* 体: 走らせている間は軽く前のめり → 止めたらモニターへ寄る → 記録 → 戻ってうなずく */
      const lean = 0.24 * ease(t, 0.50, 1.00) + 0.76 * ease(t, 1.50, 2.30) - ease(t, 5.45, 6.25);   // 0.5 秒で傷に気づき、止めてから寄る
      const reach = ease(t, 3.86, 4.36) - ease(t, 5.78, 6.46);           // 体を起こし切る前に手を離す（遅いと腕が届かず指が浮く）
      const drive = speedAt(phase(t));
      const peer = Math.sin(clamp((t - 2.5) / 1.4) * Math.PI);           // 角度を変えて見直す
      const nod = (b => Math.sin(b * Math.PI * 4) * Math.sin(b * Math.PI))(clamp((t - 6.34) / 0.98));
      const pull = ease(t, 7.16, 7.40) - ease(t, 7.44, 7.72);
      /* 走らせている間の芝居: 継手が来るたびに画面へ少し寄り、首をかしげて管の奥を追い、また戻る */
      const watch = ease(t, 8.20, 9.00) - ease(t, 10.05, 10.80), tilt = ease(t, 9.05, 9.45) - ease(t, 10.00, 10.50);
      P.breathe(t * SWAY, 0.8);
      P.hips([0.062 * lean + 0.008 * reach + 0.026 * watch, -0.016 * lean, 0.010 + 0.050 * lean + 0.012 * drive - 0.012 * pull], 0.04 * lean, 0.05 * reach, -0.03 * lean);
      P.foot('L', [0.010, 0.060, -0.06]); P.foot('R', [-0.030, -0.045, -0.22]);
      P.spine(0.060 + 0.235 * lean + 0.030 * drive + 0.02 * reach - 0.035 * pull + 0.085 * watch, 0.05 + 0.05 * lean + 0.10 * reach + 0.03 * watch, 0.030 - 0.150 * lean - 0.055 * watch);
      const glance = (ease(t, 3.62, 3.86) - ease(t, 4.42, 4.72)) + 0.8 * (ease(t, 5.92, 6.16) - ease(t, 6.42, 6.72)) + 0.5 * (ease(t, 8.70, 8.98) - ease(t, 9.36, 9.70));   // 手元をちらっと見る
      P.head(0.02 - 0.03 * lean - 0.06 * reach - 0.08 * glance, 0.02 - 0.215 * lean + 0.19 * glance + 0.170 * nod + 0.02 * drive, 0.05 * lean + 0.09 * peer - 0.03 * glance + 0.085 * tilt);

      /* 右手: スティックの頭と小レバーの頭を、実物の動きと同じ式で追う */
      const st = stickAt(t), lv = leverAt(t);
      v1.copy(panelUp).multiplyScalar(STICK_GRIP).applyAxisAngle(U.uStick.value, st).add(stickPivot);
      v2.copy(panelUp).multiplyScalar(LEVER_H + 0.028).applyAxisAngle(U.uLever.value, lv).add(leverPivot).add(LV_OFF);
      v1.lerp(v2, reach); v1.y += 0.055 * Math.sin(Math.PI * reach);
      grip[0] = v1.x * cY - v1.z * sY; grip[1] = v1.y; grip[2] = v1.x * sY + v1.z * cY;
      v3.copy(spP).applyAxisAngle(U.uStick.value, st * 0.6); v4.copy(spD).applyAxisAngle(U.uStick.value, st * 0.6);
      palm[0] = mix(v3.x * cY - v3.z * sY, LP.palm[0], reach); palm[1] = mix(v3.y, LP.palm[1], reach); palm[2] = mix(v3.x * sY + v3.z * cY, LP.palm[2], reach);
      dir[0] = mix(v4.x * cY - v4.z * sY, LP.dir[0], reach); dir[1] = mix(v4.y, LP.dir[1], reach); dir[2] = mix(v4.x * sY + v4.z * cY, LP.dir[2], reach);
      R_ARM.curl = mix(0.78, 0.42, reach) - 0.25 * Math.sin(Math.PI * reach);
      P.arm('R', grip, R_ARM);
      /* 左手: ふだんは机。のぞき込む間だけモニター台の側板に手を掛ける */
      const hold = ease(t, 1.62, 2.22) - ease(t, 5.62, 6.32), arc = Math.sin(Math.PI * hold);
      for (let i = 0; i < 3; i++) {
        handL[i] = mix(restG[i], holdG[i], hold);
        L_ARM.palm[i] = mix(DESK.palm[i], EDGE.palm[i], hold); L_ARM.dir[i] = mix(DESK.dir[i], EDGE.dir[i], hold);
      }
      handL[1] += 0.02 * arc; handL[0] -= 0.030 * arc;
      L_ARM.curl = 0.22 + 0.68 * hold;
      P.arm('L', handL, L_ARM);
    },

    update(t, k, dt, total) {
      const tau = phase(t), turns = Math.floor((total + LOOP - T_GO) / LOOP + 1e-6);
      const s = runAt(tau), run = turns * PERIOD + s - RUN0, drive = speedAt(tau);
      let x = STOP_X + s; if (x >= PERIOD / 2) x -= PERIOD;
      car.position.x = x;
      car.position.y = PY + Math.sin(run * 41) * 0.0009 * drive;
      const head = x + 0.187;
      U.uHead.value = head;
      U.uTime.value = total;
      U.uLamp.value = 0.25 + 0.75 * ease(k, 0.25, 0.9);
      U.uAng.value.set(-((run + RUN0) / car.userData.wr) % (Math.PI * 2), ((run + RUN0) / 0.21) % (Math.PI * 2), stickAt(t), leverAt(t));
      halo.position.set(head + 0.02, PY - 0.006, ZF + 0.075);
      halo.material.opacity = 0.50 * ease(WA + 0.02 - Math.abs(head), 0, 0.22) * U.uLamp.value;

      /* ケーブル: 走ると張って浮き、止まるとたるんで管底へ。車が右の管へ消える間に水の下へ沈め、左から引き直す */
      const sink = ease(x, 1.06, 1.33), x0 = x - 0.252, x1 = -HB + 0.02, len = Math.max(0.02, x0 - x1), rest = WATER + 0.006;
      const ph = run * 9;
      for (let i = 0; i < FR.length; i++) {
        const f = FR[i], d = f * len, near = 1 - ease(d, 0.01, 0.17 + 0.10 * drive), sway = (1 - near) * (1 - f * 0.6);
        const y = rest + (PY - 0.030 - rest) * near + 0.0035 * drive * Math.sin(ph + d * 16) * (1 - near) - 0.045 * sink;
        pts1[i].set(x0 - d, y, ZF + 0.010 * sway * Math.sin((x0 - d) * 7.0));
        pts2[i].set(x0 - d + 0.020 * near, y - 0.001 + 0.032 * near * (1 - near) * 4 * 0.4 + 0.010 * near, ZF + 0.030 * sway + 0.012 * sway * Math.sin((x0 - d) * 9.0 + 1.5) + 0.012);
      }
      rope1.set(pts1); rope2.set(pts2);
      uBraid.value = (run % 27.318);

      /* 映像と距離 */
      uS.value = s - CRACK_AHEAD + PERIOD * (turns % 100 + 1);      // ひびのある継手が PERIOD の倍数に来る
      uOn.value = 0.72 * ease(k, 0.05, 0.55);
      uBox.value = ease(t, 2.35, 2.75) - ease(t, 5.95, 6.20);
      uRec.value = ease(t, 4.58, 4.70) - ease(t, 5.55, 5.80);
      const m = Math.floor(((START_M + run) % 1000) * 10 + 1e-4), dg = uDig.value;
      dg[0] = Math.floor(m / 1000) % 10; dg[1] = Math.floor(m / 100) % 10; dg[2] = Math.floor(m / 10) % 10; dg[4] = m % 10;
    },
  };
}
