/* ==========================================================================
   js/jobs/kit.js — 仕事の場面の小道具キット
   ・部品は頂点カラーで 1 メッシュに焼き込む（描画回数を抑える）
   ・材質は matte / gloss / metal / lit の 4 種を全場面で共有
   ・ライトは足さない。光って見える物は lit（自発光）
   ========================================================================== */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function createKit({ THREE, scene, renderer, wrapper }) {
  const textures = new Set();
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  const std = o => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const mats = {
    matte: std({ roughness: 0.82, metalness: 0.0 }),
    gloss: std({ roughness: 0.34, metalness: 0.0 }),
    metal: std({ roughness: 0.34, metalness: 0.78 }),
    lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };

  function canvas(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    textures.add(t);
    const g = c.getContext('2d');
    if (draw) draw(g, w, h);
    return { canvas: c, g, tex: t, w, h };
  }
  function image(url, onload) {
    const t = new THREE.TextureLoader().load(url, onload);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* ---- 部品づくり ----
     const b = kit.build();
     b.box(w,h,d,'#color',{ at:[x,y,z], rot:[x,y,z], m:'metal', r:0.01 });
     b.cyl(rTop,rBottom,h,'#color',{...,seg:16}); b.lathe([[r,y],...],'#c'); b.sphere(r,'#c',{scale:[..]});
     b.pipe([[x,y,z],...], r, '#c'); b.torus(R,r,'#c'); b.geo(geometry,'#c',{...});
     const group = b.done();   // 材質ごとに 1 メッシュ */
  function build() {
    const parts = { matte: [], gloss: [], metal: [], lit: [] };
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    function geo(g, color, o = {}) {
      let n = g.index ? g.toNonIndexed() : g;
      if (n === g) n = g.clone();
      Object.keys(n.attributes).forEach(k => { if (k !== 'position' && k !== 'normal' && k !== 'color') n.deleteAttribute(k); });
      n.morphAttributes = {};
      const s = o.scale || [1, 1, 1], r = o.rot || [0, 0, 0], p = o.at || [0, 0, 0];
      const sv = Array.isArray(s) ? V(...s) : V(s, s, s);
      n.applyMatrix4(m4.compose(V(...p), q.setFromEuler(e.set(r[0], r[1], r[2])), sv));
      if (color || !n.attributes.color) {
        const count = n.attributes.position.count, arr = new Float32Array(count * 3);
        const c = new THREE.Color(), pos = n.attributes.position;
        for (let i = 0; i < count; i++) {
          c.set(typeof color === 'function' ? color(pos.getX(i), pos.getY(i), pos.getZ(i), i) : color);
          if (o.gain) c.multiplyScalar(o.gain);
          arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
        }
        n.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      }
      parts[o.m || 'matte'].push(n);
      return api;
    }
    const api = {
      geo,
      box(w, h, d, c, o = {}) {
        return geo(o.r ? new RoundedBoxGeometry(w, h, d, o.seg || 2, Math.min(o.r, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d), c, o);
      },
      cyl(a, b, h, c, o = {}) { return geo(new THREE.CylinderGeometry(a, b, h, o.seg || 18, 1, !!o.open, o.from || 0, o.arc || Math.PI * 2), c, o); },
      sphere(r, c, o = {}) { return geo(new THREE.SphereGeometry(r, o.seg || 18, o.rows || 12), c, o); },
      torus(R, r, c, o = {}) { return geo(new THREE.TorusGeometry(R, r, o.rows || 8, o.seg || 28, o.arc || Math.PI * 2), c, o); },
      lathe(pts, c, o = {}) { return geo(new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), o.seg || 24), c, o); },
      pipe(pts, r, c, o = {}) {
        const curve = pts.length === 2 ? new THREE.LineCurve3(V(...pts[0]), V(...pts[1])) : new THREE.CatmullRomCurve3(pts.map(p => V(...p)), !!o.closed, 'catmullrom', o.tension === undefined ? 0.5 : o.tension);
        return geo(new THREE.TubeGeometry(curve, o.steps || (pts.length === 2 ? 1 : pts.length * 8), r, o.seg || 8, !!o.closed), c, o);
      },
      extrude(shape, depth, c, o = {}) {
        return geo(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: !!o.bevel, bevelSize: o.bevel || 0, bevelThickness: o.bevel || 0, bevelSegments: 2, curveSegments: o.curve || 12 }), c, o);
      },
      done(group = new THREE.Group()) {
        Object.keys(parts).forEach(k => {
          if (!parts[k].length) return;
          const mesh = new THREE.Mesh(mergeGeometries(parts[k], false), mats[k]);
          mesh.name = 'part.' + k;
          group.add(mesh);
          parts[k].forEach(g => g.dispose());
        });
        return group;
      },
    };
    return api;
  }

  /* ---- 光る物 ---- */
  function glow(color, gain = 1, o = {}) {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(gain), ...o });
    return m;
  }
  let poolTex = null;
  /** 床に落ちる色の光だまり（加算の円） */
  function pool(color, r = 1, o = {}) {
    if (!poolTex) poolTex = canvas(128, 128, g => {
      const p = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      p.addColorStop(0, 'rgba(255,255,255,1)'); p.addColorStop(0.45, 'rgba(255,255,255,.32)'); p.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = p; g.fillRect(0, 0, 128, 128);
    }).tex;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({
      map: poolTex, color, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, ...o }));
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }
  let shadeTex = null;
  /** 道具の接地影 */
  function shade(w, d, a = 0.7) {
    if (!shadeTex) shadeTex = canvas(128, 128, g => {
      const p = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      p.addColorStop(0, 'rgba(0,0,0,1)'); p.addColorStop(0.55, 'rgba(0,0,0,.5)'); p.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = p; g.fillRect(0, 0, 128, 128);
    }).tex;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: shadeTex, transparent: true, opacity: a, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.003;
    return mesh;
  }

  /* ---- 動くひも（ケーブル・リード）。set() に通る点を渡す ---- */
  function rope(color, r = 0.006, o = {}) {
    const n = o.steps || 24, k = o.seg || 6;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array((n + 1) * k * 3), nor = new Float32Array((n + 1) * k * 3), idx = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) {
      const a = i * k + j, b = i * k + (j + 1) % k;
      idx.push(a, a + k, b, b, a + k, b + k);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: o.rough || 0.6, metalness: 0 }));
    mesh.frustumCulled = false;
    const p = V(), t = V(), u = V(), w = V();
    mesh.set = pts => {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      for (let i = 0; i <= n; i++) {
        curve.getPoint(i / n, p); curve.getTangent(i / n, t);
        u.set(0, 1, 0); if (Math.abs(t.y) > 0.92) u.set(1, 0, 0);
        w.crossVectors(t, u).normalize(); u.crossVectors(w, t).normalize();
        for (let j = 0; j < k; j++) {
          const a = j / k * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), q = (i * k + j) * 3;
          nor[q] = w.x * c + u.x * s; nor[q + 1] = w.y * c + u.y * s; nor[q + 2] = w.z * c + u.z * s;
          pos[q] = p.x + nor[q] * r; pos[q + 1] = p.y + nor[q + 1] * r; pos[q + 2] = p.z + nor[q + 2] * r;
        }
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
    };
    return mesh;
  }

  /* ---- 円いジオラマ台。どの場面も同じ台の上で起きる ---- */
  function base(o = {}) {
    const r = o.r || 1.5, h = o.h || 0.07;
    const group = new THREE.Group();
    const b = build();
    b.cyl(r, r + 0.015, h, o.side || '#141c2b', { at: [0, -h / 2 - 0.004, 0], seg: 72 });
    b.torus(r + 0.006, 0.006, o.rim || '#8fdcff', { at: [0, -0.012, 0], rot: [Math.PI / 2, 0, 0], seg: 96, rows: 6, m: 'lit', gain: o.rimGain || 0.9 });
    b.done(group);
    const top = new THREE.Mesh(new THREE.CircleGeometry(r, 72), new THREE.MeshStandardMaterial({
      color: o.map ? 0xffffff : (o.color || '#2a3448'), map: o.map || null, roughness: o.rough || 0.9, metalness: 0 }));
    top.rotation.x = -Math.PI / 2;
    top.position.y = -0.003;
    group.add(top);
    group.userData.top = top;
    return group;
  }

  /* ---- 安全用品 ---- */
  function cone(o = {}) {
    const b = build();
    b.box(0.36, 0.028, 0.36, '#c5241a', { at: [0, 0.014, 0], r: 0.012 });
    const R = y => 0.128 - (y - 0.03) / 0.67 * 0.100;
    [[0.03, 0.24, '#e23a24'], [0.24, 0.34, '#f3f1ea'], [0.34, 0.44, '#e23a24'], [0.44, 0.53, '#f3f1ea'], [0.53, 0.70, '#e23a24']]
      .forEach(([a, c, col]) => b.cyl(R(c), R(a), c - a, col, { at: [0, (a + c) / 2, 0], seg: 22, m: 'gloss', open: c < 0.7 }));
    const g = b.done();
    const s = shade(0.62, 0.62, 0.6); g.add(s);
    if (o.at) g.position.set(...o.at);
    return g;
  }
  /** 黒と黄のコーンバー。両端はコーンの頭にかかる輪 */
  function bar(length, o = {}) {
    const b = build(), n = Math.round(length / 0.13), w = length / n;
    for (let i = 0; i < n; i++) b.cyl(0.017, 0.017, w, i % 2 ? '#17181b' : '#f4c416', { at: [-length / 2 + w * (i + 0.5), 0, 0], rot: [0, 0, Math.PI / 2], seg: 12, m: 'gloss' });
    [-1, 1].forEach(s => b.torus(0.044, 0.009, '#17181b', { at: [s * (length / 2 + 0.03), 0, 0], rot: [Math.PI / 2, 0, 0], seg: 18, rows: 6 }));
    const g = b.done();
    if (o.at) g.position.set(...o.at);
    if (o.rot) g.rotation.set(...o.rot);
    return g;
  }

  /** 現場ヘルメット。原点は前縁の高さ・頭の中心。userData.seat が頭に乗る高さ */
  function helmet(color = '#eef1f2') {
    const b = build();
    const W = 0.112, D = 0.130, H = 0.112;
    /* 帽体: 前後に長い半球。上に 3 本の補強リブ */
    const dome = new THREE.SphereGeometry(1, 40, 18, 0, Math.PI * 2, 0, Math.PI / 2);
    b.geo(dome, color, { scale: [W, H, D], m: 'gloss' });
    [-0.042, 0, 0.042].forEach(x => {
      const pts = [];
      for (let i = 0; i <= 14; i++) {
        const a = (i / 14 - 0.5) * 2.1;
        const nx = x / W, k = Math.sqrt(1 - nx * nx);
        pts.push([x, Math.cos(a) * H * k + 0.001, Math.sin(a) * D * k]);
      }
      b.pipe(pts, 0.0065, color, { steps: 28, seg: 8, m: 'gloss' });
    });
    /* つば: 前だけ長い水平の縁 */
    const brim = new THREE.Shape(), hole = new THREE.Path();
    for (let i = 0; i <= 56; i++) {
      const a = i / 56 * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
      const front = Math.pow(Math.max(0, c), 1.6) * 0.036;
      const x = s * (W + 0.009), y = c * (D + 0.009 + front);
      if (i) brim.lineTo(x, y); else brim.moveTo(x, y);
      if (i) hole.lineTo(s * (W - 0.006), c * (D - 0.006)); else hole.moveTo(s * (W - 0.006), c * (D - 0.006));
    }
    brim.holes.push(hole);
    b.extrude(brim, 0.006, color, { rot: [Math.PI / 2, 0, 0], at: [0, 0.004, 0], m: 'gloss', bevel: 0.0015, curve: 24 });
    b.lathe([[0.985, 0], [0.985, 0.16]], '#2b3340', { scale: [W, 0.09, D], seg: 40, m: 'matte' });
    /* 無地。緑十字・社名・団体名は入れない */
    /* あごひも */
    [-1, 1].forEach(s => {
      b.pipe([[s * (W - 0.006), 0.004, 0.028], [s * (W - 0.012), -0.060, 0.030], [s * 0.074, -0.128, 0.040], [s * 0.028, -0.176, 0.058]], 0.0042, '#20262f', { steps: 18, seg: 6 });
      b.pipe([[s * (W - 0.008), 0.004, -0.040], [s * (W - 0.012), -0.058, 0.008], [s * (W - 0.014), -0.066, 0.030]], 0.0038, '#20262f', { steps: 10, seg: 6 });
    });
    b.pipe([[-0.028, -0.176, 0.058], [0, -0.182, 0.064], [0.028, -0.176, 0.058]], 0.0045, '#20262f', { steps: 8, seg: 6 });
    const inner = b.done();
    const g = new THREE.Group();
    g.add(inner);
    inner.traverse(o => { o.frustumCulled = false; });
    g.position.set(0, 1.678, 0.050);
    g.userData.seat = 1.678;
    return g;
  }

  /** DJ 本体の静止形状（立ち姿）。小さな模型に使う。scale を掛けた高さが 1.75m */
  const figure = (() => {
    let mesh = null;
    wrapper.traverse(o => { if (o.isSkinnedMesh && o.name !== 'coat.lining' && !mesh) mesh = o; });
    return { geometry: mesh.geometry, material: mesh.material, scale: wrapper.scale.x };
  })();

  /** 映像と Web・AI の場面で同じ位置に立つ大画面。map を差し替えて使う */
  const SCREEN = { w: 1.78, h: 1.0, at: [0.50, 1.40, -0.82], yaw: -0.16 };
  function bigScreen(map) {
    const g = new THREE.Group(), b = build();
    const { w, h } = SCREEN;
    b.box(w + 0.05, h + 0.05, 0.05, '#10151f', { at: [0, 0, -0.03], r: 0.018, m: 'gloss' });
    b.box(w + 0.066, 0.008, 0.02, '#8fdcff', { at: [0, -h / 2 - 0.03, -0.004], m: 'lit', gain: 0.8 });
    [-0.62, 0.62].forEach(x => {
      b.cyl(0.02, 0.02, 0.92, '#2a3242', { at: [x, -h / 2 - 0.44, -0.06], m: 'metal' });
      b.box(0.10, 0.02, 0.42, '#2a3242', { at: [x, -SCREEN.at[1] + 0.012, -0.03], r: 0.008, m: 'metal' });
    });
    b.done(g);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, color: 0xd8d8d8 }));
    face.position.z = 0.0;
    g.add(face);
    g.position.set(...SCREEN.at);
    g.rotation.y = SCREEN.yaw;
    g.userData.face = face;
    return g;
  }

  return {
    THREE, figure, SCREEN, bigScreen, textures, mats, build, canvas, image, glow, pool, shade, rope, base, cone, bar, helmet, V, scene,
    group: () => new THREE.Group(),
    clamp: (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)),
    /** a→b の区間を 0→1 の滑らかな値にする */
    ease(t, a, b) { const v = Math.min(1, Math.max(0, (t - a) / (b - a))); return v * v * (3 - 2 * v); },
    mix: (a, b, k) => a + (b - a) * k,
    /** ループの中で [時刻, 値] を滑らかにつなぐ。最後の点は最初の点と同じ値にする */
    keys(t, pts) {
      for (let i = 0; i < pts.length - 1; i++) {
        if (t <= pts[i + 1][0]) {
          const k = Math.min(1, Math.max(0, (t - pts[i][0]) / Math.max(1e-6, pts[i + 1][0] - pts[i][0])));
          const s = k * k * (3 - 2 * k), a = pts[i][1], b = pts[i + 1][1];
          return Array.isArray(a) ? a.map((v, j) => v + (b[j] - v) * s) : a + (b - a) * s;
        }
      }
      return pts[pts.length - 1][1];
    },
  };
}
