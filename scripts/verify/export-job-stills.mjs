#!/usr/bin/env node
/**
 * トップ「仕事の場面」の静止画を 3D から書き出す（開発用。本番では使わない）
 *
 *   python3 -m http.server 8000          # 別の端末で配信しておく
 *   node scripts/verify/export-job-stills.mjs [http://127.0.0.1:8000/] [--cdn <dir>]
 *
 * 出力: images/seq/job-<名前>.webp（720x900・透明背景・各場面の 0 秒目。AT で個別に指定）
 * playwright が要る。--cdn は CDN に出られない環境用で、three@0.170.0 と gsap@3.12.5 を
 * npm で入れたフォルダと royal_esplanade_1k.hdr を置いたフォルダを渡す。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const cdnAt = args.indexOf('--cdn');
const cdn = cdnAt < 0 ? null : args[cdnAt + 1];
const url = args[0] && args[0].startsWith('http') ? args[0] : 'http://127.0.0.1:8000/';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../images/seq');
const [W, H, LIMIT] = [720, 900, 60 * 1024];
const AT = { dog: 3 };              // 0 秒目以外を使う場面（犬は両耳が正面に開く瞬間）

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  /* スマホ扱い = Bloom なしの直接描画。透明背景がそのまま残る */
  const context = await browser.newContext({ viewport: { width: 900, height: 900 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  if (cdn) {
    const cors = { 'access-control-allow-origin': '*' };
    await page.route(/cdn\.jsdelivr\.net\/npm\/three@0\.170\.0\//, r => r.fulfill({ path: path.join(cdn, 'node_modules/three', r.request().url().split('three@0.170.0/')[1]), contentType: 'text/javascript', headers: cors }));
    await page.route(/gsap\/3\.12\.5\//, r => r.fulfill({ path: path.join(cdn, 'node_modules/gsap/dist', r.request().url().split('3.12.5/')[1]), contentType: 'text/javascript' }));
    await page.route(/\.hdr$/, r => r.fulfill({ path: path.join(cdn, 'royal_esplanade_1k.hdr'), headers: cors }));
  }
  const hdr = page.waitForResponse(r => r.url().endsWith('.hdr') && r.ok());
  await page.goto(url);
  await page.waitForFunction(() => window.__char3d && window.__char3d.ready, null, { timeout: 60000 });
  await page.evaluate(() => document.querySelector('#seq').scrollIntoView());
  await page.waitForFunction(() => window.__char3d.jobs && window.__char3d.jobs.jobs.every(Boolean), null, { timeout: 60000 });
  await hdr;
  await page.waitForTimeout(1500);

  const names = await page.$$eval('#seq-jobs [data-job]', items => items.map(item => item.dataset.job));
  mkdirSync(out, { recursive: true });
  for (let i = 0; i < names.length; i++) {
    let quality = 0.86, data;
    do {
      const dataUrl = await page.evaluate(({ i, at, W, H, quality }) => {
        const c = window.__char3d, jobs = c.jobs, r = c.renderer;
        c.seqAttach();                       // 場面は #seq に居る間だけ動く
        r.setPixelRatio(1); r.setSize(W, H, false);
        c.camera.aspect = W / H;
        jobs.resize(W, H);
        jobs.setLayout({ x: 0.5, y: 0.5, w: 0.98, h: 0.98 });
        jobs.seek(i, at); jobs.pre(); c.seqProgress(0.52); jobs.post(0);
        c.camera.updateProjectionMatrix();
        r.setRenderTarget(null);
        r.render(c.scene, c.camera);
        /* 台が枠で切れる場面があるので、左右と下の縁を透明へなじませる */
        const flat = Object.assign(document.createElement('canvas'), { width: W, height: H });
        const g = flat.getContext('2d');
        g.drawImage(r.domElement, 0, 0);
        g.globalCompositeOperation = 'destination-in';
        for (const [x, y, edge] of [[W, 0, 0.07], [0, H, 0.06]]) {
          const fade = g.createLinearGradient(0, 0, x, y);
          fade.addColorStop(0, x ? 'transparent' : '#000');
          fade.addColorStop(edge, '#000');
          fade.addColorStop(1 - edge, '#000');
          fade.addColorStop(1, 'transparent');
          g.fillStyle = fade;
          g.fillRect(0, 0, W, H);
        }
        return flat.toDataURL('image/webp', quality);
      }, { i, at: AT[names[i]] || 0, W, H, quality });
      data = Buffer.from(dataUrl.split(',')[1], 'base64');
      quality -= 0.08;
    } while (data.length > LIMIT && quality > 0.4);
    const file = path.join(out, `job-${names[i]}.webp`);
    writeFileSync(file, data);
    console.log(`${path.relative(process.cwd(), file)}  ${(data.length / 1024).toFixed(1)}KB`);
  }
} finally {
  await browser.close();
}
