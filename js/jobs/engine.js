/* ==========================================================================
   js/jobs/engine.js — ファントムDJ「仕事の場面」エンジン
   ・スクロールは「どの仕事か」を選ぶだけ。動きは時間で回るループ。
   ・character.js が #seq に入る所で動的 import し、毎フレーム pre() → mixer → post() と呼ぶ。
   ・姿勢は上乗せしない。全骨を毎フレーム絶対値で書き、離れる時は歩行クリップの値へ戻す
     （PropertyMixer は値が変わったトラックしか骨へ書き戻さないため、上乗せは累積する）。
   座標: メートル。DJ は原点に立ち、+Z が正面、+X が DJ の左手側。床は y=0。
   ========================================================================== */
import { createKit } from './kit.js';
import { createPoser } from './pose.js';

const SWAP = 0.8;         // 場面のつなぎ(秒)。中央の一番暗い瞬間に道具を替える
const SPIN = 1.6;         // 導入→最初の仕事だけ 1 回転して背中の三日月を見せる
const DARK = 0.04;        // 一番暗い時の露出
const FOV = 32;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = v => { v = clamp(v, 0, 1); return v * v * (3 - 2 * v); };
const mix = (a, b, k) => a + (b - a) * k;

export function createJobs(ctx) {
  const { THREE, scene, camera, rig, renderer, composer, order, onReady } = ctx;
  const kit = createKit(ctx);
  const poser = createPoser(ctx);

  /* 締め: 3本柱の灯り。道具は置かない */
  const ending = (() => {
    const group = kit.group();
    const shaft = kit.canvas(64, 256, (g, w, h) => {
      const px = g.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = (x / (w - 1) - 0.5) * 2, v = 1 - y / (h - 1);          // v: 0 床 → 1 上
        const wide = 0.72 - v * 0.34, edge = Math.max(0, 1 - Math.abs(u) / wide);
        const o = (y * w + x) * 4;
        px.data[o] = px.data[o + 1] = px.data[o + 2] = 255;
        px.data[o + 3] = 255 * edge * edge * (3 - 2 * edge) * Math.min(1, (1 - v) * 1.5) * (0.35 + 0.65 * (1 - v));
      }
      g.putImageData(px, 0, 0);
    });
    const lamps = [['#ffc814', -0.98], ['#38d8ff', 0], ['#ff6a58', 0.98]].map(([color, x]) => {
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 2.5), new THREE.MeshBasicMaterial({
        map: shaft.tex, color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      beam.position.set(x, 1.25, -0.95);
      const pool = kit.pool(color, 0.95);
      pool.position.set(x, 0.004, -0.75);
      group.add(beam, pool);
      return { beam, pool };
    });
    return {
      group, yaw: 0, loop: 8,
      frame: { box: [2.3, 2.3], at: [0, 1.0, 0], az: 0, el: 0.07 },
      wide: { box: [3.4, 2.35], at: [0, 1.02, 0], az: 0, el: 0.02 },
      pose(t, P) {
        const b = Math.sin(t / 8 * Math.PI * 2);
        P.breathe(t);
        P.head(0.05 * b, -0.03);
        P.arm('L', [0.31, 0.90, 0.10], { palm: [-1, 0, 0.1], dir: [0.05, -1, 0.12], curl: 0.35 });
        P.arm('R', [-0.31, 0.90, 0.10], { palm: [1, 0, 0.1], dir: [-0.05, -1, 0.12], curl: 0.35 });
      },
      update(t, k) {
        lamps.forEach((l, i) => {
          const u = smooth((k - i * 0.16) * 2);
          l.beam.material.opacity = 0.5 * u;
          l.beam.scale.y = 0.6 + 0.4 * u;
          l.beam.position.y = 1.25 * (0.6 + 0.4 * u);
          l.pool.material.opacity = 0.5 * u;
        });
      },
    };
  })();

  /* 仕事は 1 つずつ届く。null の間（読み込み中・失敗）は home.js がその仕事だけ静止画で見せる */
  const jobs = order.map(() => null).concat(ending);
  function place(job) {
    job.group.visible = false;
    job.group.rotation.y = job.yaw || 0;   // 手が触る道具は体の向きと同じ座標系に置く
    scene.add(job.group);
  }
  place(ending);

  /* ---- ヘルメット（現場の場面だけ。上から降ろす） ---- */
  const helmet = kit.helmet();
  poser.attachHead(helmet);
  helmet.visible = false;
  let helmetK = 0;

  /* ---- 状態 ---- */
  let active = false, paused = false;
  let asked = -1;           // 頼まれた場面。まだ届いていなければ want は動かさない
  let want = -1, shown = -1;
  let from = -1, clock = SWAP, length = SWAP, spin = false, swapped = true;
  let time = 0, sinceIn = 9;
  let W = 1, H = 1;
  let pointer = 0;
  const layout = { x: 0.5, y: 0.5, w: 0.9, h: 0.6 };   // 絵を収める枠（画面比）。home.js が実測して渡す

  const jobOf = i => (i >= 0 && jobs[i]) || null;

  function setJob(i) {
    asked = i = clamp(i | 0, -1, jobs.length - 1);
    if (i === want || (i >= 0 && !jobs[i])) return;
    if (active && spin && clock < length) return;     // 1 回転の間は行き先を変えない（カメラが飛ぶ）。終わったら asked を見る
    want = i;
    /* 転換の前半なら行き先だけ差し替える。連続で飛ばしても明滅を重ねない */
    if (clock >= length) start();
  }
  function start() {
    from = shown;
    spin = from < 0 && want >= 0 && want < jobs.length - 1;
    length = spin ? SPIN : SWAP;
    clock = 0;
    swapped = false;
  }
  function swap() {
    const a = jobOf(shown), b = jobOf(want);
    if (a) { a.group.visible = false; a.leave && a.leave(); }
    if (b) { b.group.visible = true; b.enter && b.enter(); }
    shown = want;
    time = 0; sinceIn = 0;
    swapped = true;
  }

  /* ---- カメラ ---- */
  const newCam = () => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), sx: 0, sy: 0 });
  const camA = newCam(), camB = newCam();
  const aim = new THREE.Vector3(), aimM = new THREE.Matrix4();
  function jobCamera(job, out, t) {
    const f = (W / H > 1 && job.wide) || job.frame;
    const tan = Math.tan(FOV * Math.PI / 360);
    const dist = Math.max(f.box[1] / (2 * tan * layout.h), f.box[0] / (2 * tan * (W / H) * layout.w)) + (f.pull || 0);
    const az = (f.az || 0) + Math.sin(t * 0.31) * (f.drift === undefined ? 0.045 : f.drift) + pointer * 0.05;
    const el = f.el || 0;
    aim.set(f.at[0], f.at[1], f.at[2] || 0);
    out.p.set(Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist).add(aim);
    out.q.setFromRotationMatrix(aimM.lookAt(out.p, aim, camera.up));
    out.sx = layout.x - 0.5;
    out.sy = layout.y - 0.5;
  }
  function applyCamera(c) {
    camera.position.copy(c.p);
    camera.quaternion.copy(c.q);
    if (Math.abs(c.sx) + Math.abs(c.sy) > 1e-4) camera.setViewOffset(W, H, -c.sx * W, -c.sy * H, W, H);
    else if (camera.view) camera.clearViewOffset();
  }

  /* ---- 毎フレーム（character.js が導入のカメラを当てた直後に呼ぶ） ---- */
  function pre() { if (active) poser.restore(); }
  function post(dt) {
    if (!active) return;
    const step = paused ? 0 : dt;
    /* 転換だけは停止中でも進める（押した先の仕事が出ないと操作できないため） */
    if (clock < length) {
      clock = Math.min(length, clock + dt);
      if (!swapped && clock >= length * (spin ? 0.62 : 0.5)) swap();
      if (clock >= length) setJob(asked);
      if (clock >= length && want !== shown) start();
    }
    time += step;
    sinceIn += dt;
    const job = jobOf(shown);
    const k = clamp(clock / length, 0, 1);
    const turning = clock < length;

    /* 露出: 中央で一番暗い。回転時は背中を見せてから落とす */
    const dip = spin ? smooth((0.13 - Math.abs(k - 0.62)) / 0.1) : smooth(1 - Math.abs(k - 0.5) / 0.42);
    renderer.toneMappingExposure = turning ? mix(1, DARK, dip) : 1;

    /* 体の向き */
    const a = jobOf(swapped ? from : shown), b = jobOf(want);
    const ya = swapped ? (jobOf(shown) ? jobOf(shown).yaw || 0 : 0) : (a ? a.yaw || 0 : 0);
    let yaw = ya;
    if (turning && spin) {
      yaw = mix(0, (b ? b.yaw || 0 : 0) + Math.PI * 2, smooth(k));
    } else if (turning) {
      const dir = want > from ? 1 : -1;
      yaw += dir * 0.75 * (swapped ? -(1 - smooth((k - 0.5) * 2)) : smooth(k * 2));
    }
    rig.rotation.y = yaw;

    /* 姿勢。導入は歩行クリップのまま */
    poser.save();
    const next = jobOf(want);
    const hat = job && job.helmet && (swapped || (next && next.helmet)) ? 1 : 0;
    helmetK = hat ? Math.min(1, helmetK + dt / 0.55) : Math.max(0, helmetK - dt / 0.3);
    if (!hat && (!job || !job.helmet) && swapped) helmetK = 0;
    helmet.visible = helmetK > 0;
    if (job) {
      const pt = job.loop ? time % job.loop : time;
      poser.begin(job.walk ? 'walk' : 'stand');
      job.pose(pt, poser.api, time);
      poser.commit();
      if (job.update) job.update(pt, clamp(sinceIn / 1.1, 0, 1), step, time);
    } else {
      poser.passthrough();
    }
    const h = 1 - smooth(helmetK);
    helmet.position.y = helmet.userData.seat + h * h * 0.55;

    /* カメラ: 導入はスクロール直結の経路。仕事へは暗転の間に移る */
    camB.p.copy(camera.position); camB.q.copy(camera.quaternion); camB.sx = 0;
    camB.sy = W < H ? 0.07 : 0;             // 縦画面は上の切替ボタンの分だけ顔を下げる
    if (job) jobCamera(job, camA, time);
    if (turning && spin) {
      const m = smooth((k - 0.1) / 0.8);
      const target = jobOf(want);
      if (target) {
        jobCamera(target, camA, time);
        camB.p.lerp(camA.p, m); camB.q.slerp(camA.q, m); camB.sx = camA.sx * m; camB.sy = mix(camB.sy, camA.sy, m);
      }
      applyCamera(camB);
    } else applyCamera(job ? camA : camB);
  }

  function resize(w, h) { W = w; H = h; }
  /* PC の Bloom 経路は縁の平滑化が無い。等倍の画面だけ、仕事の区間に居る間だけ足す（hero は元のまま） */
  function smoothEdges(on) {
    if (!composer) return;
    const samples = on && renderer.getPixelRatio() < 1.5 ? 4 : 0;
    [composer.renderTarget1, composer.renderTarget2].forEach(t => {
      if (t.samples !== samples) { t.samples = samples; t.dispose(); }
    });
  }
  function enter() {
    if (active) return;
    active = true;
    smoothEdges(true);
    /* 途中から来た時は転換を見せず、その仕事から始める */
    clock = length;
    if (shown !== want) swap();
    from = shown; sinceIn = 0;
  }
  function leave() {
    if (!active) return;
    active = false;
    smoothEdges(false);
    poser.restore();
    const job = jobOf(shown);
    if (job) { job.group.visible = false; job.leave && job.leave(); }
    shown = -1; from = -1; clock = length; swapped = true; helmetK = 0;
    helmet.visible = false;
    renderer.toneMappingExposure = 1;
    if (camera.view) camera.clearViewOffset();
  }

  /* 描画準備。PC は Bloom の描画先を設定してから作らないと別のシェーダーになる */
  const sent = new Set();
  function warm(object) {
    if (renderer.getContext().isContextLost()) return Promise.resolve();
    kit.textures.forEach(t => { if (!sent.has(t)) { sent.add(t); renderer.initTexture(t); } });
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(composer ? composer.renderTarget1 : null);
    const done = renderer.compileAsync(object, camera, scene);
    renderer.setRenderTarget(before);
    return done;
  }

  /* 取得は同時、組み立ては 1 つずつ。今見ている仕事を先に作り、間に描画を挟んで引っかかりを分ける */
  const breath = () => new Promise(done => (window.requestIdleCallback
    ? requestIdleCallback(done, { timeout: 250 }) : setTimeout(done, 60)));
  async function load() {
    const files = order.map(name => import(`./${name}.js`).catch(err => err));
    await warm(helmet);
    await warm(ending.group);
    const rest = new Set(order.keys());
    while (rest.size) {
      const i = rest.has(asked) ? asked : Math.min(...rest);
      rest.delete(i);
      try {
        const file = await files[i];
        if (file instanceof Error) throw file;
        const job = file.default(kit);
        job.name = order[i];
        place(job);
        await breath();
        await warm(job.group);
        jobs[i] = job;
        if (active && asked === i) { want = i; clock = length; swap(); from = i; }
        onReady(i);
      } catch (err) { console.warn('[char3d] job unavailable: ' + order[i], err); }
      await breath();
    }
  }

  return {
    pre, post, setJob, resize, enter, leave, load,
    has: i => !!jobs[i],
    setPaused(v) { paused = !!v; },
    setLayout(v) { Object.assign(layout, v); },
    setPointer(v) { pointer = v; },
    get paused() { return paused; },
    get state() { return Object.freeze({ active, want, shown, turning: clock < length, time, paused, helmet: helmetK }); },
    /* 静止画の書き出しと検証用: 仕事 i をループの t 秒目で止めて表示する */
    seek(i, t) { asked = want = i; if (shown !== i) swap(); clock = length; swapped = true; from = i; time = t; sinceIn = 9; helmetK = jobOf(i) && jobOf(i).helmet ? 1 : 0; },
    jobs, kit, poser, helmet,
  };
}
