#!/usr/bin/env node
/** Node-only motion contracts. No browser, network, screenshots or file writes. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => readFileSync(path.join(root, name), 'utf8');
const home = read('js/home.js');
const character = read('js/character.js');
const presentation = read('js/character-state.js');
const html = read('index.html');
// Approved appearance before the UI refresh. Do not compare against moving HEAD:
// committing a regression must not silently redefine what these tests preserve.
const BASELINE_COMMIT = 'da391902e0de9762de1807c255633377347927c8';
const baseline = execFileSync('git', ['show', `${BASELINE_COMMIT}:index.html`], { cwd: root, encoding: 'utf8' });

function between(source, start, end) {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `Source boundary missing: ${start}`);
  return source.slice(a, b);
}
function constant(source, name) {
  const match = source.match(new RegExp(`^const ${name} = (?:\\[[\\s\\S]*?^\\];|\\{[ \\t]*\\n[\\s\\S]*?^};|[^\\n]+;)`, 'm'));
  assert.ok(match, `Missing ${name}`);
  return match[0];
}
function classes(...initial) {
  const values = new Set(initial);
  return { add: value => values.add(value), remove: value => values.delete(value), contains: value => values.has(value),
    toggle: (value, on) => (on ? values.add(value) : values.delete(value)) };
}

test('Scene design and camera keyframes match the committed baseline exactly', () => {
  for (const name of ['CFG3D', 'GLOW', 'DECALS', 'LINING', 'RIGS', 'SEQ_KEYS', 'SEQ_TURN']) {
    assert.equal(constant(character, name), constant(baseline, name), name);
  }
  assert.equal(between(character, '  function applySeqCam(p)', '  applyHeroCam();'),
    between(baseline, '  function applySeqCam(p)', '  applyHeroCam();'));
});

function cameraAt(source, progress) {
  const context = vm.createContext({ progress, THREE: {}, camera: {
    position: { set(...values) { this.values = values; } },
    lookAt(...values) { this.target = values; },
  }, rig: { rotation: { y: 0 } } });
  vm.runInContext(`${constant(source, 'SEQ_KEYS')}\n${constant(source, 'SEQ_TURN')}
    const clamp01 = v => Math.min(1, Math.max(0, v));
    const smooth01 = v => { v = clamp01(v); return v * v * (3 - 2 * v); };
    const lerp = (a, b, k) => a + (b - a) * k;
    ${between(source, '  function applySeqCam(p)', '  applyHeroCam();')}
    applySeqCam(progress);`, context);
  return JSON.parse(JSON.stringify({ camera: context.camera.position.values,
    target: context.camera.target, yaw: context.rig.rotation.y }));
}
test('Camera position, target and full turn retain their numerical path', () => {
  for (const progress of [-1, 0, .02, .34, .45, .52, .62, .85, 1, 2]) {
    assert.deepEqual(cameraAt(character, progress), cameraAt(baseline, progress));
  }
  assert.equal(cameraAt(character, 1).yaw, Math.PI * 2);
});

test('Classic UI boots before the version-pinned 3D module; no GLB loading gate hides HTML', () => {
  assert.ok(html.includes('src="/js/character-state.js"'));
  assert.ok(html.indexOf('src="/js/character-state.js"') < html.indexOf('<body'));
  assert.ok(html.indexOf('src="/js/home.js"') < html.indexOf('type="importmap"'));
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('src="/js/character.js"'));
  assert.ok(html.includes('three@0.170.0/build/three.module.js'));
  assert.ok(!home.includes('charGate'));
  assert.ok(home.includes('intro.play();'));
  assert.match(home, /seq:\s*\{\s*enabled: false/);
});

test('Missing presentation bootstrap never starts 3D over the visible fallback', () => {
  const guard = between(character, '/* ================================================================ boot */', '\nfunction boot(){');
  for (const [state, search, expectedBoots] of [
    [undefined, '', 0], ['fallback', '', 0], ['ready', '', 0],
    ['pending', '', 1], ['pending', '?nochar3d=1', 0],
  ]) {
    let boots = 0;
    const notices = [];
    const window = { Promise };
    if (state !== undefined) window.__characterPresentation = { state };
    vm.runInNewContext(guard, {
      PARAMS: new URLSearchParams(search), window,
      boot() { boots++; }, done(value) { notices.push(value); }, console,
    });
    assert.equal(boots, expectedBoots, `state=${state}, search=${search}`);
    assert.deepEqual(notices, expectedBoots ? [] : [false]);
  }
});

function presentationHarness({ search = '', modules = true, importmaps = true,
  webgl = true, promises = true, observer = true, seqTop = 1000, seqCharacter = true } = {}) {
  const attributes = {};
  const events = new Map();
  const notices = [];
  const rect = { top: seqTop, bottom: seqTop + 900 };
  const window = { innerHeight: 900,
    Promise: promises ? Promise : undefined,
    IntersectionObserver: observer ? function () {} : undefined,
    WebGL2RenderingContext: webgl ? function () {} : undefined,
    addEventListener(name, fn) { events.set(name, fn); },
    dispatchEvent(event) { notices.push(event); },
  };
  const document = {
    documentElement: { setAttribute(name, value) { attributes[name] = value; } },
    createElement: () => modules ? { noModule: false } : {},
    getElementById: id => id === 'seq' ? { getBoundingClientRect: () => rect }
      : id === 'seq-cucul-char' && seqCharacter ? {} : null,
    addEventListener(name, fn) { events.set(name, fn); },
    createEvent: () => ({ initCustomEvent(name, bubbles, cancelable, detail) { this.name = name; this.detail = detail; } }),
  };
  vm.runInNewContext(presentation, { window, document, location: { search },
    HTMLScriptElement: { supports: name => name === 'importmap' && importmaps } });
  return { attributes, events, notices, rect, api: window.__characterPresentation };
}

test('Capable browsers start pending before body parsing; disabled and unsupported browsers use SVG', () => {
  assert.equal(presentationHarness().attributes['data-char-state'], 'pending');
  for (const options of [{ search: '?nochar3d=1' }, { search: '?x=1&nochar3d=1' },
    { modules: false }, { importmaps: false }, { webgl: false }, { promises: false }, { observer: false }]) {
    assert.equal(presentationHarness(options).attributes['data-char-state'], 'fallback', JSON.stringify(options));
  }
});

test('Module failure enables exactly one fallback owner without GSAP; scrolling swaps that owner', () => {
  const h = presentationHarness();
  h.api.fail();
  assert.equal(h.attributes['data-char-state'], 'fallback');
  assert.equal(h.attributes['data-char-svg'], 'hero');
  assert.equal(h.notices[0].name, 'char3d:done');
  assert.equal(h.notices[0].detail.ok, false);
  h.rect.top = 0;
  h.rect.bottom = 900;
  h.events.get('scroll')();
  assert.equal(h.attributes['data-char-svg'], 'seq');
  h.rect.top = 1000;
  h.events.get('scroll')();
  assert.equal(h.attributes['data-char-svg'], 'hero');
});

test('A failed UI script cannot hide the hero SVG in favor of a missing sequence clone', () => {
  const h = presentationHarness({ search: '?nochar3d=1', seqTop: 0, seqCharacter: false });
  assert.equal(h.attributes['data-char-state'], 'fallback');
  assert.equal(h.attributes['data-char-svg'], 'hero');
  for (const event of ['DOMContentLoaded', 'scroll', 'resize', 'pageshow']) {
    h.events.get(event)();
    assert.equal(h.attributes['data-char-svg'], 'hero', event);
  }
});

test('Readiness and context recovery cannot briefly restore the SVG while 3D is available', () => {
  const h = presentationHarness({ seqTop: 0 });
  h.api.setState('ready');
  h.events.get('scroll')();
  assert.equal(h.attributes['data-char-state'], 'ready');
  h.api.setState('fallback');
  assert.equal(h.attributes['data-char-svg'], 'seq');
  h.api.setState('ready');
  h.events.get('resize')();
  assert.equal(h.attributes['data-char-state'], 'ready');
  assert.ok(!character.includes('fadeIn(container'));
});

test('Root-relative consultation anchors scroll locally while modified clicks retain browser behavior', () => {
  for (const href of ['#business', '/#contact']) {
    let click, prevented = false, scrolled = false;
    const anchor = { getAttribute: name => name === 'href' ? href : null,
      addEventListener: (name, fn) => { click = fn; } };
    const target = { getBoundingClientRect: () => ({ top: 100 }),
      scrollIntoView: () => { scrolled = true; }, setAttribute() {}, focus() {} };
    const context = vm.createContext({ $$: () => [anchor], location: { pathname: '/' },
      document: { querySelector: selector => selector === href.replace(/^\//, '') ? target : null },
      RMQ: { matches: false }, deepTarget: null, deepPrevTop: 0, docTop: () => 100 });
    vm.runInContext(`${between(home, '  function initSmoothScroll()', '  /* ---------------- BUSINESS 横スクロール')}
      initSmoothScroll();`, context);
    click({ ctrlKey: true, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false);
    assert.equal(scrolled, false);
    click({ button: 0, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(scrolled, true);
  }
});

test('Internal scroll restoration is immediate; intentional anchor clicks keep smooth scrolling', () => {
  assert.match(read('css/home.css'), /html\{scroll-behavior:auto;/);
  assert.ok(!/html\s*\{[^}]*scroll-behavior:\s*smooth/.test(read('css/home.css')));
  assert.match(home, /scrollIntoView\(\{ behavior: RMQ\.matches \? 'auto' : 'smooth'/);
});

/* The <li> order is the single source for the number, order and captions of the job scenes. */
const jobMarkup = between(html, '<ol id="seq-jobs">', '</ol>');
const jobNames = [...jobMarkup.matchAll(/data-job="([a-z]+)"/g)].map(match => match[1]);
// Pinned distance in % of the viewport: intro 60 + 52 per job + closing 32.
const PIN = 60 + 52 * jobNames.length + 32;

function sequenceHarness() {
  const events = new Map();
  const calls = [];
  const elements = {
    '#seq': { getBoundingClientRect: () => ({ top: 0, bottom: 900 }), classList: classes() },
    '#seq-stage-wrap': { style: {} }, '#seq-char-stage': {},
    '#seq-jobs': { children: jobNames.map(name => ({ name, classList: classes() })) },
  };
  let driver, cleanup, timeline;
  const gsap = { set() {}, timeline(options) {
    timeline = { scrollTrigger: { start: 1000, end: 3700, isActive: true },
      to(target, vars) { if (typeof target === 'object' && 'p' in target) driver = { target, vars }; return this; },
      fromTo() { return this; }, options };
    return timeline;
  } };
  const jobCalls = [];
  const c3 = { ready: false, setJob: i => jobCalls.push(i), seqProgress: p => calls.push(['progress', p]),
    seqAttach: () => calls.push(['attach']), seqDetach: () => calls.push(['detach']) };
  const window = { __char3d: c3, scrollY: 2000, innerHeight: 900,
    ScrollTrigger: { refresh() {} },
    addEventListener: (name, fn) => events.set(name, fn),
    removeEventListener: name => events.delete(name) };
  const context = vm.createContext({ window, CFG: { seq: { enabled: false } },
    SequencePlayer: function () { this.probe = () => { throw Error('Disabled frames were probed'); }; },
    $: selector => elements[selector] || null, location: { hash: '' },
    deepTarget: null, IntersectionObserver: class { observe() {} disconnect() {} },
    gsap, mm: { add(query, fn) { cleanup = fn(); } } });
  vm.runInContext(`${between(home, '  function initSequence(gsap, mm)', '\n  /* ---- 起動 ----')}
    initSequence(gsap, mm);`, context);
  return { c3, calls, jobCalls, events, elements, window, timeline, driver, cleanup };
}

test('Late GLB and context-loss fallback share one pin and the current scrub progress', () => {
  const h = sequenceHarness();
  assert.equal(h.elements['#seq-stage-wrap'].style.display, '');
  h.driver.target.p = .62;
  h.driver.vars.onUpdate();
  h.c3.ready = true;
  h.events.get('char3d:done')();
  assert.equal(h.elements['#seq-stage-wrap'].style.display, 'none');
  assert.deepEqual(h.calls.slice(-2), [['progress', .62], ['attach']]);
  h.c3.ready = false;
  h.events.get('char3d:done')();
  assert.equal(h.elements['#seq-stage-wrap'].style.display, '');
  assert.equal(h.driver.target.p, .62);
  h.c3.ready = true;
  h.events.get('char3d:done')();
  assert.deepEqual(h.calls.slice(-2), [['progress', .62], ['attach']]);
  assert.equal(h.timeline.options.scrollTrigger.end, `+=${PIN}%`);
  assert.equal(h.timeline.options.scrollTrigger.scrub, .6);
});

test('Leaving sequence returns the single canvas to hero; motion cleanup removes listeners', () => {
  const h = sequenceHarness();
  h.c3.ready = true;
  h.timeline.scrollTrigger.isActive = false;
  h.window.scrollY = 0;
  h.events.get('char3d:done')();
  assert.deepEqual(h.calls.at(-1), ['detach']);
  h.cleanup();
  assert.equal(h.events.size, 0);
  assert.equal(h.elements['#seq-stage-wrap'].style.display, '');
});

test('Every job scene has a 3D module, a still, a caption and a live service page', () => {
  assert.deepEqual(jobNames, ['construction', 'inspection', 'video', 'dev', 'dog']);
  assert.equal(PIN, 352);
  assert.match(read('js/jobs/engine.js'), /order\.map\(name => import\(`\.\/\$\{name\}\.js`\)/);
  const items = jobMarkup.split('<li ').slice(1);
  assert.equal(items.length, jobNames.length);
  items.forEach((item, i) => {
    const name = jobNames[i], source = read(`js/jobs/${name}.js`);
    assert.match(source, /export default function/, `${name}.js`);
    // `node --check file.js` passes broken ES modules, so feed the source as a module.
    execFileSync(process.execPath, ['--input-type=module', '--check'], { input: source, stdio: ['pipe', 'ignore', 'pipe'] });
    assert.ok(item.includes(`src="/images/seq/job-${name}.webp"`), `${name}: still src`);
    const still = readFileSync(path.join(root, `images/seq/job-${name}.webp`));
    assert.equal(still.toString('latin1', 0, 4) + still.toString('latin1', 8, 12), 'RIFFWEBP', `job-${name}.webp`);
    assert.ok(still.length <= 60 * 1024, `job-${name}.webp is too heavy`);
    assert.match(item, /<h3>/, name);
    const href = (item.match(/<a href="(\/services\/[a-z]+\/)">/) || [])[1];
    assert.equal(href, `/services/${{ dev: 'web' }[name] || name}/`, `${name}: link`);
    assert.ok(existsSync(path.join(root, href, 'index.html')), href);
  });
});

test('The pin is measured before the sections below it, and stop / job reach the 3D engine', () => {
  assert.match(home, /trigger: '#seq'[\s\S]{0,400}?refreshPriority: 1/);
  assert.match(home, /addEventListener\('click', onPause\)/);
  assert.match(between(home, 'function onPause()', 'if (rail)'), /setJobPaused\(stopped\)/);
  const sent = [];
  const context = vm.createContext({ wantJob: -1, wantPaused: false,
    jobs: { setJob: i => sent.push(['job', i]), setPaused: v => sent.push(['paused', v]) } });
  vm.runInContext(`${between(character, '  function setJob(i)', '  function setJobLayout')} setJob(3); setJobPaused(true);`, context);
  assert.deepEqual(sent, [['job', 3], ['paused', true]]);
  assert.equal(context.wantJob, 3);
  assert.equal(context.wantPaused, true);
});

test('A job whose 3D has not arrived shows its still, and only that job', () => {
  const h = sequenceHarness();
  const seq = h.elements['#seq'], built = new Set([0]);
  h.c3.ready = true;
  h.c3.jobs = { has: i => built.has(i) };
  const at = i => h.timeline.options.scrollTrigger.onUpdate({ progress: (60 + 52 * (i + 0.5)) / PIN });
  h.timeline.options.scrollTrigger.onUpdate({ progress: 0 });
  assert.equal(seq.classList.contains('is-still'), false);
  at(0);
  assert.equal(seq.classList.contains('is-still'), false);
  at(4);
  assert.equal(seq.classList.contains('is-still'), true);
  built.add(4);
  h.events.get('char3d:jobs')();
  assert.equal(seq.classList.contains('is-still'), false);
  h.timeline.options.scrollTrigger.onUpdate({ progress: 1 });
  assert.equal(seq.classList.contains('is-still'), false);
  h.cleanup();
  assert.equal(h.events.size, 0);
});

test('Raw scroll position selects one job; boundaries do not flicker and jumps work both ways', () => {
  const h = sequenceHarness();
  h.c3.ready = true;
  const scroll = percent => {
    h.timeline.options.scrollTrigger.onUpdate({ progress: percent / PIN });
    const on = h.elements['#seq-jobs'].children.filter(item => item.classList.contains('is-on'));
    assert.ok(on.length <= 1);
    return on.length ? on[0].name : null;
  };
  assert.equal(scroll(30), null);
  assert.equal(h.elements['#seq'].classList.contains('is-job'), false);
  assert.equal(scroll(61), null, 'inside the slack the current scene stays');
  assert.equal(scroll(63), 'construction');
  assert.equal(h.elements['#seq'].classList.contains('is-job'), true);
  assert.equal(scroll(113), 'construction');
  assert.equal(scroll(115), 'inspection');
  assert.equal(scroll(111), 'inspection', 'reversing over a boundary keeps the scene inside the slack');
  assert.equal(scroll(109), 'construction');
  assert.equal(scroll(300), 'dog');
  assert.equal(scroll(345), null, 'the closing scene has its own caption');
  assert.equal(h.jobCalls.at(-1), jobNames.length);
  assert.equal(scroll(0), null);
  assert.equal(h.jobCalls.at(-1), -1);
});

test('A late or restored 3D character receives the current job before it is attached', () => {
  const h = sequenceHarness();
  h.timeline.options.scrollTrigger.onUpdate({ progress: 190 / PIN });
  h.jobCalls.length = 0;
  h.c3.ready = true;
  h.events.get('char3d:done')();
  assert.deepEqual(h.jobCalls, [2]);
  assert.deepEqual(h.calls.at(-1), ['attach']);
  delete h.c3.setJob;
  assert.doesNotThrow(() => h.events.get('char3d:done')());
});

test('The intro hands over to the jobs before the old full turn starts', () => {
  const h = sequenceHarness();
  assert.equal(h.driver.vars.p, .52);
  assert.equal(h.driver.vars.duration, 60);
  assert.equal(cameraAt(character, h.driver.vars.p).yaw, 0);
});

function lifecycleHarness({ modelReady = true } = {}) {
  const events = new Map();
  const notifications = [];
  const timers = new Map();
  const context = vm.createContext({ ready: true, modelReady, dead: false, contextLost: false,
    running: true, rafId: 1, fadeRaf: 2,
    container: { classList: classes('is-on'), style: {} },
    heroWrap: { classList: classes('is-3d') }, seqWrap: { classList: classes('is-on') },
    document: { getElementById: () => ({ style: {} }) },
    renderer: { domElement: { addEventListener: (name, fn) => events.set(name, fn) } },
    cancelAnimationFrame() {}, seqDetach() {},
    done: value => notifications.push(value), setupEnvironment() {}, resize() {}, updateRunning() {},
    setTimeout: fn => { timers.set(1, fn); return 1; }, clearTimeout: id => timers.delete(id),
    console: { warn() {} },
  });
  vm.runInContext(between(character, '  /* ---- WebGL コンテキスト喪失 ----', '  /* ---- seq 連携 API'), context);
  return { context, events, notifications, timers };
}

test('Context loss immediately clears readiness, stops rendering and notifies fallback', () => {
  const h = lifecycleHarness();
  h.events.get('webglcontextlost')({ preventDefault() {} });
  assert.equal(h.context.ready, false);
  assert.equal(h.context.running, false);
  assert.equal(h.context.contextLost, true);
  assert.equal(h.context.heroWrap.classList.contains('is-3d'), false);
  assert.deepEqual(h.notifications, [false]);
  h.events.get('webglcontextrestored')();
  assert.equal(h.context.ready, true);
  assert.equal(h.context.contextLost, false);
  assert.deepEqual(h.notifications, [false, true]);
  assert.equal(h.timers.size, 0);
});

test('Expired WebGL recovery remains a usable SVG instead of reviving a dead renderer', () => {
  const h = lifecycleHarness();
  h.events.get('webglcontextlost')({ preventDefault() {} });
  h.timers.get(1)();
  h.events.get('webglcontextrestored')();
  assert.equal(h.context.dead, true);
  assert.equal(h.context.ready, false);
  assert.ok(h.notifications.every(value => value === false));
});

test('Restoring WebGL before the model finishes cannot report a ready character', () => {
  const h = lifecycleHarness({ modelReady: false });
  h.events.get('webglcontextlost')({ preventDefault() {} });
  h.events.get('webglcontextrestored')();
  assert.equal(h.context.ready, false);
  assert.deepEqual(h.notifications, [false]);
});

test('Render loop is gated by viewport, tab visibility, reduced motion and context health', () => {
  const source = between(character, '  function updateRunning(){', '  new IntersectionObserver');
  for (const patch of [{}, { inView: false }, { dead: true }, { contextLost: true },
    { ready: false }, { hidden: true }, { reduce: true }]) {
    let ticks = 0;
    const context = vm.createContext({ ready: true, dead: false, contextLost: false, inView: true,
      running: false, rafId: 0, ...patch, document: { hidden: !!patch.hidden },
      RMQ: { matches: !!patch.reduce }, clock: { getDelta() {} },
      tick() { ticks++; }, cancelAnimationFrame() {}, render() {} });
    vm.runInContext(`${source}\nupdateRunning();\nupdateRunning();`, context);
    assert.equal(ticks, Object.keys(patch).length ? 0 : 1, JSON.stringify(patch));
  }
});

test('Optional frame sequence rejects partial assets instead of displaying an empty canvas', async () => {
  const context = vm.createContext({ Promise, setTimeout, clearTimeout,
    Image: class { set src(value) { queueMicrotask(() => this.onerror()); } },
    SequencePlayer: function () { this.images = []; this.cfg = { count: 3, maxParallel: 1, totalTimeout: 100 }; },
  });
  vm.runInContext(`${between(home, '  SequencePlayer.prototype.preload =', '  SequencePlayer.prototype.resize =')}
    SequencePlayer.prototype.url = i => i;
    result = new SequencePlayer().preload();`, context);
  assert.equal(await context.result, false);
});

test('Reduced motion restores the SVG when optional frame mode is active', () => {
  const stage = { style: {} };
  const canvas = { classList: classes() };
  let activate;
  const context = vm.createContext({ $: () => stage, canvas,
    window: { addEventListener() {}, ScrollTrigger: { refresh() {} } },
    player: { resize() {}, render() {} }, gsap: { to() {} }, CFG: { seq: { count: 120 } },
    mm: { add(query, fn) { activate = fn; } }, reanchor() {},
  });
  vm.runInContext(`${between(home, '    function wireCanvas()', '    /* 3D と SVG')}
    wireCanvas();`, context);
  assert.equal(canvas.classList.contains('is-on'), false);
  assert.notEqual(stage.style.display, 'none');
  const cleanup = activate();
  assert.equal(canvas.classList.contains('is-on'), true);
  assert.equal(stage.style.display, 'none');
  cleanup();
  assert.equal(canvas.classList.contains('is-on'), false);
  assert.equal(stage.style.display, '');
});

test('Reduced-motion changes cannot resume stale lighting and override the chosen theme', () => {
  let currentRig;
  const context = vm.createContext({ RMQ: { matches: true }, action: { paused: false },
    themeAnim: { to: 'old-theme' }, RIGS: { red: 'red-rig', moon: 'moon-rig' },
    document: { documentElement: { getAttribute: () => 'red' } },
    applyRig: value => { currentRig = value; }, renderOnce() {}, updateRunning() {},
  });
  vm.runInContext(`${between(character, '  function setTheme(t)', '  function stepTheme(now)')}
    ${between(character, '  const onRM = () =>', "  if (RMQ.addEventListener)")}
    onRM();`, context);
  assert.equal(context.action.paused, true);
  assert.equal(currentRig, 'red-rig');
  assert.equal(context.themeAnim, null);
  vm.runInContext("setTheme('moon');", context);
  assert.equal(currentRig, 'moon-rig');
  assert.equal(context.themeAnim, null);
});

test('The footer paints above the fixed theme layer', () => {
  // .theme-layer is fixed at z-index 0 and the footer sits outside main, so an
  // unpositioned footer is hidden behind the background gradient.
  assert.ok(html.indexOf('<footer class="site-footer">') > html.indexOf('</main>'));
  const layer = read('css/home.css').match(/\.theme-layer\{[^}]*position:fixed;[^}]*z-index:(\d+)/);
  const footer = read('css/home-ui.css').match(/^\.site-footer \{([^}]*)\}/m);
  assert.ok(layer && footer);
  assert.match(footer[1], /position: relative;/);
  const zIndex = footer[1].match(/z-index: (\d+);/);
  assert.ok(zIndex && Number(zIndex[1]) > Number(layer[1]));
});

test('BGM is not downloaded until the sound button asks for it', () => {
  const tag = html.match(/<audio id="site-bgm"[^>]*>/)[0];
  assert.match(tag, /preload="none"/);
  assert.doesNotMatch(tag, /autoplay/);
  // The click handler must not wait for metadata that preload="none" never loads.
  const sound = between(home, '  function initSound()', '\n  /* ---------------- スムーススクロール');
  assert.doesNotMatch(sound, /readyState|loadedmetadata|canplay|duration/);
});
