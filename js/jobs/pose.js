/* ==========================================================================
   js/jobs/pose.js — ファントムDJ のリグ操作（全骨を絶対値で書く）
   ・基準は GLB のバインドポーズ（両腕を軽く開いた立ち姿）。'walk' は歩行クリップの今の値。
   ・腕と脚は 2 関節 IK。指は GLB に骨が無いので、手 1 本につき仮想の骨を 2 本足す。
   ・座標は rig 空間（m）。+Z 正面 / +X が DJ の左 / 床 y=0。
   ========================================================================== */
const FINGER = [10.5, 14.5];     // 指の関節線（Hand ボーンのローカル Y, cm）
const GRIP = [0.100, 0.034];     // 手首→握り中心: 指方向 / 手のひら方向 (m)

export function createPoser({ THREE, rig, wrapper }) {
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const Q = () => new THREE.Quaternion();
  let body = null;
  wrapper.traverse(o => { if (o.isSkinnedMesh && o.name !== 'coat.lining' && !body) body = o; });
  const skeleton = body.skeleton;
  const bones = skeleton.bones.slice();

  /* ---- バインドポーズを rig 空間へ ---- */
  wrapper.updateMatrix();
  const rest = new Map();        // name → { bone, parent, p, q, lp, lq }
  const mats = bones.map((b, i) => wrapper.matrix.clone().multiply(skeleton.boneInverses[i].clone().invert()));
  rig.updateWorldMatrix(true, true);
  const hipsParent = rig.matrixWorld.clone().invert().multiply(bones[0].parent.matrixWorld);
  const list = bones.map((bone, i) => {
    const pi = bones.indexOf(bone.parent);
    const m = (pi >= 0 ? mats[pi] : hipsParent).clone().invert().multiply(mats[i]);
    const r = { bone, name: bone.name, pi, p: V(), q: Q(), lp: V(), lq: Q(), s: V(), P: V(), Q: Q(), mod: null, own: null };
    mats[i].decompose(r.p, r.q, r.s);
    m.decompose(r.lp, r.lq, new THREE.Vector3());
    r.unit = r.s.x;               // ローカル 1 単位 = 何 m か
    rest.set(bone.name, r);
    return r;
  });
  const hipsQ = Q(), hipsP = V(), hipsS = V();
  hipsParent.decompose(hipsP, hipsQ, hipsS);
  const hipsInv = hipsQ.clone().invert();

  /* ---- 仮想の指ボーン ---- */
  const fingers = { L: [], R: [] };
  (function addFingers() {
    const geo = body.geometry;
    const pos = geo.attributes.position;
    const si = new Uint8Array(geo.attributes.skinIndex.array);
    const sw = new Float32Array(geo.attributes.skinWeight.array);
    const all = bones.slice(), inverses = skeleton.boneInverses.map(m => m.clone());
    const v = V();
    [['L', 'LeftHand'], ['R', 'RightHand']].forEach(([side, name]) => {
      const hi = bones.findIndex(b => b.name === name);
      let parent = bones[hi], base = 0;
      const ids = FINGER.map(y => {
        const b = new THREE.Bone();
        b.name = `${name}.finger${fingers[side].length + 1}`;
        b.position.set(0, y - base, 0);
        base = y;
        parent.add(b);
        parent = b;
        fingers[side].push(b);
        all.push(b);
        inverses.push(new THREE.Matrix4().makeTranslation(0, -y, 0).multiply(skeleton.boneInverses[hi]));
        return all.length - 1;
      });
      const inv = skeleton.boneInverses[hi];
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(inv);
        for (let j = 0; j < 4; j++) {
          const o = i * 4 + j;
          if (si[o] !== hi || sw[o] < 1e-4) continue;
          const a = Math.min(1, Math.max(0, (v.y - FINGER[0] + 0.8) / 1.6));
          const b = Math.min(1, Math.max(0, (v.y - FINGER[1] + 0.8) / 1.6));
          if (a <= 0) continue;
          const w = sw[o];
          const next = b > 0 ? [[ids[0], w * (1 - b)], [ids[1], w * b]] : [[hi, w * (1 - a)], [ids[0], w * a]];
          si[o] = next[0][0]; sw[o] = next[0][1];
          for (let k = 0; k < 4 && next[1][1] > 1e-4; k++) {
            const e = i * 4 + k;
            if (k !== j && sw[e] < 1e-4) { si[e] = next[1][0]; sw[e] = next[1][1]; next[1][1] = 0; }
          }
          if (next[1][1] > 1e-4) sw[o] += next[1][1];
          break;
        }
      }
    });
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    body.bind(new THREE.Skeleton(all, inverses), body.bindMatrix);
  })();

  /* ---- 歩行クリップの値の退避と復帰 ---- */
  const clip = list.map(() => ({ p: V(), q: Q() }));
  let dirty = false;
  function save() { list.forEach((r, i) => { clip[i].p.copy(r.bone.position); clip[i].q.copy(r.bone.quaternion); }); }
  function restore() {
    if (!dirty) return;
    list.forEach((r, i) => { r.bone.position.copy(clip[i].p); r.bone.quaternion.copy(clip[i].q); });
    curl('L', 0); curl('R', 0);
    dirty = false;
  }
  function curl(side, a) {
    const s = side === 'L' ? 1 : -1;
    fingers[side][0].quaternion.setFromAxisAngle(Z, s * a * 1.05);
    fingers[side][1].quaternion.setFromAxisAngle(Z, s * a * 1.05);
  }

  /* ---- 1 フレーム分の指定 ---- */
  const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
  let base = 'stand';
  const hip = { p: V(), q: Q() };
  const arms = { L: null, R: null };
  const curls = { L: 0, R: 0 };
  const feet = { L: null, R: null };
  const e1 = new THREE.Euler();
  const euler = (pitch, yaw, roll) => Q().setFromEuler(e1.set(pitch, yaw, roll, 'YXZ'));

  function begin(kind) {
    base = kind;
    hip.p.set(0, 0, 0); hip.q.identity();
    arms.L = arms.R = null; feet.L = feet.R = null;
    curls.L = curls.R = kind === 'walk' ? 0 : 0.2;
    list.forEach(r => { r.mod = null; });
  }
  const api = {
    /** 呼吸と重心のゆれ。立ち仕事の下敷き */
    breathe(t, k = 1) {
      hip.p.x += Math.sin(t * 0.85) * 0.010 * k;
      hip.p.y -= 0.012 + Math.sin(t * 1.7) * 0.0035 * k;
      api.spine(Math.sin(t * 1.7 - 0.5) * 0.012 * k, 0, Math.sin(t * 0.85) * -0.012 * k);
    },
    hips(p, pitch = 0, yaw = 0, roll = 0) { hip.p.add(V(p[0], p[1], p[2])); hip.q.multiply(euler(pitch, yaw, roll)); },
    /** pitch + 前屈 / yaw + DJ の左へ / roll + 右へ傾く。何度呼んでも足し算 */
    spine(pitch = 0, yaw = 0, roll = 0) { add(['Spine02', 'Spine01', 'Spine'], pitch, yaw, roll); },
    /** yaw + DJ の左を見る / pitch + 下を見る / roll */
    head(yaw = 0, pitch = 0, roll = 0) { add(['neck', 'Head'], pitch, yaw, roll); },
    /** side 'L'|'R'。pos は既定で手首。{ at:'grip' } で握りの中心。
        palm=手のひらの向き / dir=指先の向き / pole=ひじの出る向き / curl 0..1 握り */
    arm(side, pos, o = {}) { arms[side] = { pos, o }; if (o.curl !== undefined) curls[side] = o.curl; },
    curl(side, a) { curls[side] = a; },
    /** 足の置き場所を基準からずらす [dx, dz, yaw] */
    foot(side, d) { feet[side] = d; },
  };
  function add(names, pitch, yaw, roll) {
    const n = names.length;
    names.forEach(name => {
      const r = rest.get(name);
      const o = r.mod || (r.mod = [0, 0, 0]);
      o[0] += pitch / n; o[1] += yaw / n; o[2] += roll / n;
    });
  }

  /* ---- IK ---- */
  const basis = (dir, out) => {
    const y = dir.clone().normalize();
    const x = out.clone().addScaledVector(y, -out.dot(y));
    if (x.lengthSq() < 1e-8) x.set(1, 0, 0).addScaledVector(y, -y.x);
    x.normalize();
    return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
  };
  function limb(names, out) {
    const [a, b, c] = names.map(n => rest.get(n));
    const l1 = a.p.distanceTo(b.p), l2 = b.p.distanceTo(c.p);
    const ra = basis(b.p.clone().sub(a.p), out).invert();
    const rb = basis(c.p.clone().sub(b.p), out).invert();
    return { a, b, c, l1, l2,
      solve(target, pole) {
        const A = a.P, d = target.clone().sub(A);
        const len = Math.min(d.length(), (l1 + l2) * 0.992);
        d.normalize();
        const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
        const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
        const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
        const E = A.clone().addScaledVector(d, x).addScaledVector(p, h);
        const T = A.clone().addScaledVector(d, len);
        a.Q.copy(basis(E.clone().sub(A), p).multiply(ra)).multiply(a.q);
        b.P.copy(E);
        b.Q.copy(basis(T.clone().sub(E), p).multiply(rb)).multiply(b.q);
        c.P.copy(T);
        return T.sub(E).normalize();
      } };
  }
  const limbs = {
    L: limb(['LeftArm', 'LeftForeArm', 'LeftHand'], V(0, 0, -1)),
    R: limb(['RightArm', 'RightForeArm', 'RightHand'], V(0, 0, -1)),
    FL: limb(['LeftUpLeg', 'LeftLeg', 'LeftFoot'], V(0, 0, 1)),
    FR: limb(['RightUpLeg', 'RightLeg', 'RightFoot'], V(0, 0, 1)),
  };

  /** 親→子の順に rig 空間の姿勢を解き、最後にローカルへ直して書く */
  function commit() {
    list.forEach((r, i) => {
      const lp = base === 'walk' ? clip[i].p : r.lp, lq = base === 'walk' ? clip[i].q : r.lq;
      r.own = false;
      if (r.pi < 0) {
        r.P.copy(lp).multiply(hipsS).applyQuaternion(hipsQ).add(hipsP).add(hip.p);
        r.Q.copy(hipsQ).multiply(lq).premultiply(hip.q);
      } else {
        const parent = list[r.pi];
        r.P.copy(lp).multiplyScalar(parent.unit).applyQuaternion(parent.Q).add(parent.P);
        r.Q.copy(parent.Q).multiply(lq);
      }
      if (r.mod) r.Q.premultiply(euler(r.mod[0], r.mod[1], r.mod[2]));
      /* 腕: 肩の位置が決まった所で解く。ForeArm / Hand は上書き済みとして飛ばさない */
      if (r.name === 'LeftArm' && arms.L) solveArm('L');
      if (r.name === 'RightArm' && arms.R) solveArm('R');
      if (base === 'stand' && r.name === 'LeftUpLeg') solveLeg('L');
      if (base === 'stand' && r.name === 'RightUpLeg') solveLeg('R');
      const f = forced.get(r.name);
      if (f) { r.Q.copy(f); forced.delete(r.name); }
      r.bone.position.copy(lp);
      if (r.pi < 0) {
        r.bone.position.add(V().copy(hip.p).applyQuaternion(hipsInv).divide(hipsS));
        r.bone.quaternion.copy(hipsInv).multiply(r.Q);
      } else {
        r.bone.quaternion.copy(list[r.pi].Q).invert().multiply(r.Q);
      }
    });
    curl('L', curls.L); curl('R', curls.R);
    dirty = true;
  }
  const forced = new Map();
  function solveArm(side) {
    const L = limbs[side], { pos, o } = arms[side], s = side === 'L' ? 1 : -1;
    const dir = V(...(o.dir || [0, 0, 1])).normalize();
    const palm = V(...(o.palm || [0, -1, 0]));
    palm.addScaledVector(dir, -palm.dot(dir)).normalize();
    const target = V(pos[0], pos[1], pos[2]);
    if (o.at === 'grip') target.addScaledVector(dir, -GRIP[0]).addScaledVector(palm, -GRIP[1]);
    const fore = L.solve(target, V(...(o.pole || [s * 0.45, -1, -0.35])));
    /* 手: ローカル +Y が指、手のひらは左が −X / 右が +X */
    const x = palm.clone().multiplyScalar(-s);
    const hand = Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, dir, x.clone().cross(dir)));
    /* 手首のねじれの半分を前腕に持たせる */
    const natural = L.b.Q.clone().multiply(L.c.lq);
    const rel = hand.clone().multiply(natural.invert());
    if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
    const twist = 2 * Math.atan2(rel.x * fore.x + rel.y * fore.y + rel.z * fore.z, rel.w);
    const t = Math.min(1.5, Math.max(-1.5, twist)) * 0.5;
    forced.set(L.a.name, L.a.Q.clone());
    forced.set(L.b.name, L.b.Q.clone().premultiply(Q().setFromAxisAngle(fore, t)));
    forced.set(L.c.name, hand);
  }
  function solveLeg(side) {
    const L = limbs['F' + side], d = feet[side] || [0, 0, 0];
    const target = V(L.c.p.x + d[0], L.c.p.y + (d[3] || 0), L.c.p.z + d[1]);
    const turn = Q().setFromAxisAngle(Y, d[2]);
    L.solve(target, V(0, 0, 1).applyQuaternion(turn));
    forced.set(L.a.name, L.a.Q.clone());
    forced.set(L.b.name, L.b.Q.clone());
    forced.set(L.c.name, L.c.q.clone().premultiply(turn));
  }

  /** rig 空間の点。commit() の後に読む */
  function grip(side, out = V()) {
    const r = rest.get(side === 'L' ? 'LeftHand' : 'RightHand');
    const s = side === 'L' ? -1 : 1;
    return out.set(s * GRIP[1], GRIP[0], 0).applyQuaternion(r.Q).add(r.P);
  }

  function attachHead(object) {
    const r = rest.get('Head');
    const holder = new THREE.Group();
    new THREE.Matrix4().compose(r.p, r.q, r.s).invert().decompose(holder.position, holder.quaternion, holder.scale);
    holder.add(object);
    r.bone.add(holder);
  }

  return { api, begin, commit, save, restore, passthrough() { curl('L', 0); curl('R', 0); dirty = true; },
    grip, attachHead, rest, body, X, Z };
}
