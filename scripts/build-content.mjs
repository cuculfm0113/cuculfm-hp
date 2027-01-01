#!/usr/bin/env node
/**
 * build-content.mjs — コンテンツデータ同期スクリプト（依存パッケージなし / Node 18+）
 * ============================================================================
 * content/*.json のデータから HTML と JSON-LD を生成し、各HTMLファイル内の
 *
 *     <!-- BEGIN:キー -->  …ここが置き換わる…  <!-- END:キー -->
 *
 * というマーカー区間だけを書き換える。マーカー区間の外側は1バイトも触らない。
 *
 * 設計上の約束:
 *   - マーカーが1つも無いファイルは読み込むだけで書き換えない（＝ノービルド維持）。
 *     コミット済みのHTMLがそのまま正であり、本スクリプトの実行は任意。
 *   - 画面表示用HTMLと JSON-LD を同一データから生成するため、両者が食い違わない。
 *   - 値が空文字の設定項目は HTML / JSON-LD に出力しない（推測で埋めない方針）。
 *
 * 使い方:
 *   node scripts/build-content.mjs              # 生成して書き込む
 *   node scripts/build-content.mjs --check      # 書き込まず、差分があれば exit 1（CI/検証向け）
 *   node scripts/build-content.mjs --dry-run    # 書き込まず、変更されるファイルとキーを表示
 *   node scripts/build-content.mjs --list       # 使えるマーカーキー一覧を表示
 *   node scripts/build-content.mjs index.html   # 対象ファイルを限定
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT_DIR = path.join(ROOT, 'content');

/** 走査対象から外すディレクトリ（HTMLがあっても触らない） */
const SKIP_DIRS = new Set([
  '.git', '.netlify', '.claude', 'node_modules', '__pycache__',
  'scripts', 'docs', 'note', 'content',
]);

/* ==========================================================================
   1. ユーティリティ
   ========================================================================== */

/** HTMLテキストのエスケープ（属性値・本文の共通） */
const esc = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

/** 見出しなど、<em>/<strong>/<br> のみ許可してエスケープする（データ側の装飾タグ用） */
const rich = (s) => esc(s).replace(/&lt;(\/?)(em|strong|br)\s*\/?&gt;/g, (_m, slash, tag) => `<${slash}${tag}>`);

/**
 * 行配列 → <p class="cls">行1<br>行2</p>（1行で出す）
 * 改行して書くと <br> の直後の改行+インデントが空白1文字として描画されるため、
 * 「狭い画面では br を display:none で無効化して自然に流す」ができなくなる。
 * 生成物なので1行が長くなること自体は許容する。
 */
const para = (cls, arrOrStr) => {
  const arr = Array.isArray(arrOrStr) ? arrOrStr : [arrOrStr];
  const ls = arr.map(esc);
  if (ls.length === 0) return [];
  const open = cls ? `<p class="${cls}">` : '<p>';
  return [`${open}${ls.join('<br>')}</p>`];
};

/** 段落配列（行配列の配列）→ <p>…</p> の連続 */
const paras = (cls, arr) => arr.flatMap((p) => para(cls, p));

/**
 * 和文の折り返し位置を句読点に限定するための分割。
 * 「現場と事業に、技術を定着させる。」→ 「現場と事業に、」「技術を定着させる。」
 * 各片を inline-block にすると、語の途中（例:「定着さ/せる」）で改行されなくなる。
 * 文字は1文字も足し引きしないので、原文との一致は保たれる。
 */
const jpPhrases = (s) => String(s).split(/(?<=[、。])/).filter(Boolean);

/**
 * 見出しの中で折り返して良い場所を <wbr> で示す。表示側は word-break:keep-all と組で使う。
 * phrases（JSON の headingPhrases）が無い時と、つないでも text に戻らない時は、text をそのまま出す。
 */
const breakable = (text, phrases) =>
  Array.isArray(phrases) && phrases.join('') === text ? phrases.map(esc).join('<wbr>') : esc(text);

/** 行配列を1行の <br> 連結にする（見出し等の短い用途） */
const brJoin = (arr) => (Array.isArray(arr) ? arr : [arr]).map(esc).join('<br>');

/** 値が空（未確定）かどうか */
const isBlank = (v) => v === undefined || v === null || v === '' ||
  (Array.isArray(v) && v.length === 0);

/** オブジェクトから空値のキーを再帰的に取り除く（未確定情報を出力しないため） */
const omitEmpty = (obj) => {
  if (Array.isArray(obj)) {
    const a = obj.map(omitEmpty).filter((v) => !isBlank(v));
    return a;
  }
  if (obj && typeof obj === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(obj)) {
      const cleaned = omitEmpty(v);
      if (!isBlank(cleaned)) o[k] = cleaned;
    }
    return o;
  }
  return obj;
};

/** JSON-LD を <script> に安全に埋め込む（</script> やHTMLコメントで壊れないよう最小エスケープ） */
const jsonLdScript = (data) => {
  const json = JSON.stringify(omitEmpty(data), null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  return ['<script type="application/ld+json">', ...json.split('\n'), '</script>'];
};

/** dot 区切りパスで値を引く */
const dig = (obj, dotPath) => dotPath.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** 相対パスを絶対URLへ */
const abs = (c, p) => {
  if (!p) return p;
  if (/^https?:\/\//.test(p)) return p;
  return `${c.config.site.url.replace(/\/$/, '')}${p.startsWith('/') ? p : `/${p}`}`;
};

/** ctx.file を必ず "/" 区切りの相対パスにする（Windows の \ 区切りでもキーが一致するように） */
const relOf = (ctx) => String((ctx && ctx.file) || '').replace(/\\/g, '/');

/**
 * リンク（ナビ・CTA）の href と付随属性。
 * ・トップページでは `/#contact` を `#contact` に落とす。`/#…` のままだと
 *   ページ全体が再読込され、ヒーローの3D・イントロがやり直しになる
 * ・ページ内アンカーには data-scroll を付け、既存の initSmoothScroll に拾わせる
 */
const linkAttrs = (href, ctx) => {
  const onTop = relOf(ctx) === 'index.html';
  const v = onTop && href.startsWith('/#') ? href.slice(1) : href;
  return v.startsWith('#') ? `href="${esc(v)}" data-scroll` : `href="${esc(v)}"`;
};

/* ==========================================================================
   2. データ読み込み
   ========================================================================== */

const readJson = (name) => {
  const p = path.join(CONTENT_DIR, name);
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error(`content/${name} を読めません: ${e.message}`);
  }
};

/** 記事ページの相対パス（site.config.json の pages のキー） */
export const articleKey = (slug) => `insights/${slug}/index.html`;

/**
 * 記事ページの WebPage 定義を config.pages に足す。
 * 記事は insights.json だけを直せば済むようにしたいので、
 * site.config.json 側に同じ title / description を二重で書かせない。
 * （手書きの pages に同じキーがあればそちらを優先し、黙って上書きしない）
 */
export const withArticlePages = (c) => {
  const suffix = c.config.site.titleSuffix;
  for (const a of c.insights.articles || []) {
    const key = articleKey(a.slug);
    if (c.config.pages[key]) continue;
    c.config.pages[key] = {
      path: `/insights/${a.slug}/`,
      name: `${a.title} | ${suffix}`,
      description: a.description,
      breadcrumb: [
        { name: 'ホーム', path: '/' },
        { name: 'Insights', path: '/insights/' },
        { name: a.navTitle, path: `/insights/${a.slug}/` },
      ],
    };
  }
  return c;
};

export const loadContent = () => withArticlePages({
  config: readJson('site.config.json'),
  pillars: readJson('pillars.json'),
  challenges: readJson('challenges.json'),
  roadmap: readJson('roadmap.json'),
  usecases: readJson('usecases.json'),
  faqTop: readJson('faq-top.json'),
  faqFde: readJson('faq-fde.json'),
  insights: readJson('insights.json'),
});

/* ==========================================================================
   3. データ検証
   ========================================================================== */

/** 使ってはいけない断定表現・誇大表現（要件「5. 制約・禁止事項」） */
export const BANNED = [
  '必ず効率化', '必ず成功', '必ず改善', '完全自動化', '完全に自動', '100%',
  '１００％', '100％', '確実に削減', 'を保証します', '保証いたします',
];

export const validate = (c) => {
  const errors = [];
  const warnings = [];

  // --- 必須キーの存在 ---
  const need = [
    ['config.site.url', c.config?.site?.url],
    ['config.company.legalName', c.config?.company?.legalName],
    ['config.nav.items', c.config?.nav?.items],
    ['config.contact.subjects', c.config?.contact?.subjects],
    ['config.contact.contexts', c.config?.contact?.contexts],
    ['config.services', c.config?.services],
    ['config.pages', c.config?.pages && Object.keys(c.config.pages).filter((k) => !k.startsWith('_'))],
    ['pillars.pillars', c.pillars?.pillars],
    ['pillars.crossSection.steps', c.pillars?.crossSection?.steps],
    ['challenges.items', c.challenges?.items],
    ['roadmap.phases', c.roadmap?.phases],
    ['usecases.items', c.usecases?.items],
    ['faqTop.items', c.faqTop?.items],
    ['faqFde.items', c.faqFde?.items],
    ['insights.articles', c.insights?.articles],
  ];
  for (const [label, v] of need) if (isBlank(v)) errors.push(`必須データが空です: ${label}`);
  if (errors.length) return { errors, warnings };

  // --- WebPage のページ定義（欠けたまま出すと空の構造化データになる） ---
  // "_" 始まりのキーは注記。ページ定義としては扱わない
  for (const [key, p] of Object.entries(c.config.pages)) {
    if (key.startsWith('_')) continue;
    for (const f of ['path', 'name', 'description']) {
      if (isBlank(p[f])) errors.push(`config.pages["${key}"].${f} が空です`);
    }
    if (p.path && !p.path.startsWith('/')) errors.push(`config.pages["${key}"].path は "/" で始めてください: ${p.path}`);
    if (p.breadcrumb !== undefined) {
      if (!Array.isArray(p.breadcrumb) || p.breadcrumb.length < 2) {
        errors.push(`config.pages["${key}"].breadcrumb は2件以上の配列にしてください`);
      } else {
        p.breadcrumb.forEach((b, i) => {
          if (isBlank(b.name) || isBlank(b.path)) errors.push(`config.pages["${key}"].breadcrumb[${i}] の name/path が空です`);
        });
        const tail = p.breadcrumb[p.breadcrumb.length - 1];
        if (tail && tail.path !== p.path) {
          errors.push(`config.pages["${key}"].breadcrumb の末尾 (${tail.path}) がページ自身の path (${p.path}) と違います`);
        }
      }
    }
  }

  // --- フォーム項目（form-handler.js とマークアップ生成の前提） ---
  const fieldTypes = new Set(['text', 'email', 'tel', 'select', 'textarea', 'checkbox']);
  const seenNames = new Set();
  for (const [i, f] of c.config.contact.fields.entries()) {
    if (isBlank(f.name) || isBlank(f.label)) { errors.push(`contact.fields[${i}] の name/label が空です`); continue; }
    if (!fieldTypes.has(f.type)) errors.push(`contact.fields[${i}] (${f.name}) の type "${f.type}" は扱えません`);
    if (seenNames.has(f.name)) errors.push(`contact.fields の name が重複しています: ${f.name}`);
    seenNames.add(f.name);
    if (f.name === c.config.contact.honeypot) errors.push(`contact.fields の name が honeypot と衝突しています: ${f.name}`);
    if (f.name === 'form-name') errors.push('contact.fields に "form-name" は使えません（Netlify Forms の予約名）');
  }
  for (const k of ['required', 'requiredSelect', 'requiredCheck', 'email', 'submitting', 'success', 'failure']) {
    if (isBlank(c.config.contact.errors && c.config.contact.errors[k])) errors.push(`contact.errors.${k} が空です`);
  }

  // --- 相談元ごとのフォーム文面（/?from=キー#contact。form-handler.js が読む） ---
  for (const [key, x] of Object.entries(c.config.contact.contexts)) {
    const at = `contact.contexts["${key}"]`;
    if (!/^[a-z][a-z0-9-]*$/.test(key)) errors.push(`${at} のキーは英小文字・数字・ハイフンにしてください（URL の from= に使います）`);
    if (!x || typeof x !== 'object' || Array.isArray(x)) { errors.push(`${at} はオブジェクトにしてください`); continue; }
    for (const f of ['label', 'subject', 'messagePlaceholder']) {
      if (typeof x[f] !== 'string' || isBlank(x[f])) errors.push(`${at}.${f} が空か、文字列ではありません`);
    }
    if (!isBlank(x.subject) && !c.config.contact.subjects.includes(x.subject)) {
      errors.push(`${at}.subject が contact.subjects にありません: ${x.subject}`);
    }
    if (typeof x.path !== 'string' || !/^\/(?:[a-z0-9-]+\/)+$/.test(x.path)) errors.push(`${at}.path は "/services/…/" の形にしてください: ${x.path}`);
    const lines = (v) => Array.isArray(v) && v.length > 0 && v.every((l) => typeof l === 'string' && !isBlank(l));
    if (!lines(x.heading) || x.heading.length !== 2) errors.push(`${at}.heading は2行（空でない文字列2件の配列）にしてください`);
    if (!Array.isArray(x.body) || x.body.length === 0 || !x.body.every(lines)) {
      errors.push(`${at}.body は「段落（行の配列）」の配列にしてください。空の段落・空の行は置けません`);
    }
    // 店（協力店）の電話ボタン。すぐ下に会社の CALL ボタンが続くので、会社側の説明（callNote）と必ず組で書く
    if (x.shopTel !== undefined) {
      const { label, href } = x.shopTel || {};
      if (typeof label !== 'string' || isBlank(label)) errors.push(`${at}.shopTel.label が空か、文字列ではありません`);
      if (typeof href !== 'string' || !/^tel:[0-9]+$/.test(href)) {
        errors.push(`${at}.shopTel.href は "tel:" と数字だけにしてください: ${href}`);
      } else if (String(label).replace(/[^0-9]/g, '') !== href.slice(4)) {
        errors.push(`${at}.shopTel の label と href の番号が違います: ${label} / ${href}`);
      }
    }
    if ((x.shopTel === undefined) !== (x.callNote === undefined)) {
      errors.push(`${at} の shopTel と callNote は両方書くか、両方とも書かないでください（電話が2つ並び、どちらの番号か分からなくなる）`);
    } else if (x.callNote !== undefined && (typeof x.callNote !== 'string' || isBlank(x.callNote))) {
      errors.push(`${at}.callNote が空か、文字列ではありません`);
    }
  }

  // --- 会社の電話番号（表示・リンク・構造化データで3つの書き方を持つ） ---
  const { tel, telHref, telInternational } = c.config.company;
  if (!isBlank(tel)) {
    const digits = tel.replace(/[^0-9]/g, '');
    if (telHref !== `tel:${digits}`) errors.push(`company.telHref が company.tel と違う番号です: ${telHref}（正: tel:${digits}）`);
    if (String(telInternational).replace(/[^0-9]/g, '') !== `81${digits.replace(/^0/, '')}`) {
      errors.push(`company.telInternational が company.tel と違う番号です: ${telInternational}`);
    }
  }

  // --- 計測 ID は生成タグへそのまま埋め込むので、書式を確かめてから通す ---
  const gtm = c.config.analytics.gtmId;
  if (!isBlank(gtm) && !/^GTM-[A-Z0-9]+$/.test(gtm)) {
    errors.push(`analytics.gtmId の書式が不正です（GTM-XXXXXXX 形式）: ${gtm}`);
  }
  const ga4 = c.config.analytics.ga4MeasurementId;
  if (!isBlank(ga4) && !/^G-[A-Z0-9]+$/.test(ga4)) {
    errors.push(`analytics.ga4MeasurementId の書式が不正です（G-XXXXXXXXXX 形式）: ${ga4}`);
  }
  if (!isBlank(gtm) && !isBlank(ga4)) {
    warnings.push('analytics に gtmId と ga4MeasurementId の両方が設定されています。'
      + '二重計測を避けるため GTM を優先し、gtag.js は出力しません（GA4 の設定は GTM 側で行ってください）');
  }

  // --- 記事メタデータ（一覧・Article 構造化データ・パンくずの元になる） ---
  const slugs = new Set();
  for (const [i, a] of c.insights.articles.entries()) {
    const at = `insights.articles[${i}]`;
    if (!/^[a-z0-9-]+$/.test(a.slug || '')) {
      errors.push(`${at}.slug は英小文字・数字・ハイフンにしてください: ${a.slug}`);
      continue;
    }
    if (slugs.has(a.slug)) errors.push(`${at}.slug が重複しています: ${a.slug}`);
    slugs.add(a.slug);
    for (const f of ['title', 'navTitle', 'description', 'excerpt', 'category']) {
      if (isBlank(a[f])) errors.push(`${at}.${f} が空です（${a.slug}）`);
    }
    for (const f of ['datePublished', 'dateModified']) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a[f] || '')) {
        errors.push(`${at}.${f} は YYYY-MM-DD 形式にしてください（${a.slug}）: ${a[f]}`);
      }
    }
    if (a.datePublished && a.dateModified && a.dateModified < a.datePublished) {
      errors.push(`${at}: dateModified が datePublished より前です（${a.slug}）`);
    }
  }
  for (const [i, a] of c.insights.articles.entries()) {
    for (const r of a.related || []) {
      if (!slugs.has(r)) errors.push(`insights.articles[${i}].related に未知のスラッグがあります（${a.slug}）: ${r}`);
      if (r === a.slug) errors.push(`insights.articles[${i}].related が自分自身を指しています: ${a.slug}`);
    }
  }
  for (const f of ['author', 'supervisor', 'authorLabel', 'supervisorLabel', 'publishedLabel', 'modifiedLabel', 'relatedLabel']) {
    if (isBlank(c.insights[f])) errors.push(`insights.${f} が空です`);
  }
  const listingStatus = c.insights.listingStatus || 'published';
  if (!['published', 'preparing'].includes(listingStatus)) {
    errors.push(`insights.listingStatus は "published" か "preparing" にしてください: ${listingStatus}`);
  }
  if (listingStatus === 'preparing') {
    const prep = c.insights.preparing || {};
    for (const f of ['label', 'heading', 'body']) {
      if (isBlank(prep[f])) errors.push(`insights.preparing.${f} が空です（listingStatus が preparing のとき必須）`);
    }
  }

  // --- 活用テーマは「実績ではない」注記が必須（要件: 実績と誤認させない） ---
  if (isBlank(c.usecases.note)) errors.push('usecases.json の note（活用イメージである旨の注記）が空です');

  // --- 折り返し位置の指定が、見出しの文と食い違っていないか（文だけ直すと折り返しが効かなくなる） ---
  for (const key of ['challenges', 'roadmap', 'usecases']) {
    const { heading, headingPhrases: ph } = c[key];
    if (ph !== undefined && (!Array.isArray(ph) || ph.some((v) => typeof v !== 'string' || v === '') || ph.join('') !== heading)) {
      errors.push(`${key}.json の headingPhrases をつないだ文が heading と違います`);
    }
  }

  // --- FAQ の共通設問がトップと /fde/ でずれていないか ---
  const topById = new Map(c.faqTop.items.map((it) => [it.id, it]));
  for (const it of c.faqFde.items) {
    const top = topById.get(it.id);
    if (!top) continue;
    if (top.q !== it.q || top.a !== it.a) {
      warnings.push(`FAQ "${it.id}" が faq-top.json と faq-fde.json で一致していません（共通設問は同じ文言に揃えてください）`);
    }
  }

  // --- 本文として段落出力される固定コピーが空でないか ---
  // 空配列のまま出力すると段落が消える（要件原文の本文が画面から抜ける）ので、ここで止める
  const bodyFields = [
    ['messaging.heroLead', c.config.messaging?.heroLead],
    ['messaging.fdeSub', c.config.messaging?.fdeSub],
    ['messaging.philosophy.body', c.config.messaging?.philosophy?.body],
    ['contact.body', c.config.contact?.body],
    ['challenges.closing', c.challenges.closing],
    ['roadmap.intro', c.roadmap.intro],
    ['crossSection.body', c.pillars.crossSection.body],
  ];
  c.pillars.pillars.forEach((p, i) => {
    bodyFields.push([`pillars[${i}].body`, p.body], [`pillars[${i}].fdeNote`, p.fdeNote]);
  });
  c.pillars.crossSection.steps.forEach((st, i) => bodyFields.push(
    [`crossSection.steps[${i}].body`, st.body],
    // detail は /fde/ の3ステップ詳細で箇条書きにする。空だと項目が黙って消える
    [`crossSection.steps[${i}].detail`, st.detail],
  ));
  if (isBlank(c.pillars.crossSection.detailLabel)) errors.push('pillars.crossSection.detailLabel が空です');
  for (const [label, v] of bodyFields) {
    if (isBlank(v)) errors.push(`本文の固定コピーが空です: ${label}`);
    else if (Array.isArray(v) && v.some((x) => isBlank(x))) errors.push(`本文の固定コピーに空の行/段落があります: ${label}`);
  }

  // --- 禁止表現の混入チェック ---
  const walk = (node, trail) => {
    if (typeof node === 'string') {
      for (const w of BANNED) if (node.includes(w)) errors.push(`禁止表現「${w}」を検出: ${trail}`);
    } else if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${trail}[${i}]`));
    } else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) walk(v, `${trail}.${k}`);
    }
  };
  for (const [name, data] of Object.entries(c)) walk(data, name);

  // --- 未確定情報のお知らせ（エラーではない） ---
  const pending = [];
  if (isBlank(c.config.company.corporateNumber)) pending.push('company.corporateNumber');
  if (isBlank(c.config.company.foundingDate)) pending.push('company.foundingDate');
  if (isBlank(c.config.analytics.gtmId) && isBlank(c.config.analytics.ga4MeasurementId)) {
    pending.push('analytics.gtmId / analytics.ga4MeasurementId（どちらか入れば計測が有効になります）');
  }
  if (pending.length) warnings.push(`未設定のため出力を省略: ${pending.join(', ')}`);

  return { errors, warnings };
};

/* ==========================================================================
   4. レンダラー（マーカーキー → 生成HTML行）
   ========================================================================== */

/**
 * セクション見出し。既存トップの .biz-head / .news-head / .abt-head と同じ構造
 * （eyebrow → 英語 h2 → 日本語 lead）を踏襲する。
 */
const sectionHead = (cls, section, headingJa, titleId) => [
  `<div class="${cls}">`,
  '  <div>',
  `    <p class="eyebrow">${esc(section.eyebrow)}</p>`,
  `    <h2 id="${esc(titleId)}">${rich(section.title)}</h2>`,
  '  </div>',
  `  <p class="lead">${esc(headingJa)}</p>`,
  '</div>',
];

// トップは日本語を見出しにする。共有データを使う下層ページの英語見出しは維持する。
const pageSectionHead = (cls, section, headingJa, titleId, ctx, phrases) => relOf(ctx) === 'index.html' ? [
  `<div class="${cls}">`,
  '  <div>',
  `    <h2 id="${esc(titleId)}">${breakable(headingJa, phrases)}</h2>`,
  '  </div>',
  '</div>',
] : sectionHead(cls, section, headingJa, titleId);

/* ---- グローバルヘッダーのナビゲーション ---- */
const renderNav = (c, ctx) => {
  const { items, cta } = c.config.nav;
  const attrs = (h) => linkAttrs(h, ctx);
  // 完全なリンク一覧は INDEX に残し、固定バーでは次の行動を選びやすくする。
  const primaryLabels = new Map([
    ['/#business', '事業一覧'], ['/fde/', 'FDE・AI実装支援'],
    ['/insights/', 'Insights'], ['/about/', '会社概要'],
  ]);
  return [
    '<nav class="gnav-nav" aria-label="グローバルナビゲーション">',
    '  <ul class="gnav-list">',
    ...items.filter((it) => primaryLabels.has(it.href)).map((it) =>
      `    <li><a class="gnav-link" ${attrs(it.href)}>${esc(primaryLabels.get(it.href))}</a></li>`),
    '  </ul>',
    '</nav>',
    `<a class="gnav-cta" ${attrs(cta.href)} data-ga-event="click_consultation_cta">${esc(cta.label)}</a>`,
  ];
};

/* ---- ヒーローの主要見出し・本文・相談導線 ---- */
const renderHeroCopy = (c, ctx) => {
  const m = c.config.messaging;
  // 指定された /#contact を保持し、同じページ内の移動は home.js に任せる。
  const attrs = (h) => h.startsWith('#') || h.startsWith('/#')
    ? `href="${esc(h)}" data-scroll` : linkAttrs(h, ctx);
  return [
    `<h1 class="hero-title" id="hero-title">${jpPhrases(m.heroTagline).map((t) => `<span>${esc(t)}</span>`).join('')}</h1>`,
    `<p class="hero-lead">${esc(m.heroLead.join('')).replace('異なる', '<span class="no-break">異なる</span>')}</p>`,
    '<div class="hero-actions">',
    // 計測イベント名はデータ側（site.config.json の heroCtas[].gaEvent）で持つ。
    // href の文字列一致で判定すると、リンク先を変えた瞬間に計測が無言で外れるため。
    ...m.heroCtas.map((b, i) => `  <a class="${i === 0 ? 'hero-consult' : 'hero-business-link'}" ${attrs(b.href)}${b.gaEvent ? ` data-ga-event="${esc(b.gaEvent)}"` : ''}>${esc(b.label)}</a>`),
    '</div>',
  ];
};

/* ---- /fde/ のメインコピー（H1）とサブコピー ---- */
const renderFdeLead = (c) => {
  const m = c.config.messaging;
  return [
    `<h1 class="fde-main">${esc(m.fdeMain)}</h1>`,
    '<div class="fde-sub">',
    ...paras('', m.fdeSub).map((l) => `  ${l}`),
    '</div>',
  ];
};

/* ---- 思想ブロック「AIはAIらしく、人は人らしく。」 ---- */
const renderPhilosophy = (c) => {
  const p = c.config.messaging.philosophy;
  return [
    '<blockquote class="philosophy">',
    `  <p class="philosophy-title">${esc(p.title)}</p>`,
    ...paras('philosophy-body', p.body).map((l) => `  ${l}`),
    '</blockquote>',
  ];
};

/* ---- 3本柱 ---- */
const renderPillars = (c) => {
  const label = c.pillars.fdeNoteLabel;
  return [
    '<div class="pillar-grid">',
    ...c.pillars.pillars.flatMap((p, i) => [
      `  <article class="pillar-card" id="${esc(p.id)}">`,
      `    <span class="pillar-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>`,
      `    <p class="eyebrow">${esc(p.en)}</p>`,
      `    <h3 class="pillar-ja">${esc(p.ja)}</h3>`,
      ...para('pillar-body', p.body).map((l) => `    ${l}`),
      '    <div class="pillar-note">',
      `      <p class="pillar-note-label">${esc(label)}</p>`,
      ...para('pillar-note-body', p.fdeNote).map((l) => `      ${l}`),
      '    </div>',
      '    <ul class="pillar-links">',
      ...p.links.map((l) => `      <li><a href="${esc(l.href)}">${esc(l.label)}</a></li>`),
      '    </ul>',
      '  </article>',
    ]),
    '</div>',
  ];
};

/* ---- FDE横断セクション本文 ---- */
const renderFdeCross = (c) => {
  const x = c.pillars.crossSection;
  return [
    `<p class="eyebrow">${esc(x.sectionName)}</p>`,
    // 見出しは句読点で分割した inline-block にする（.stm-title と同じ。
    // 「仕組み/へ。」のような語中改行を防ぐ。文字は1文字も足し引きしない）
    `<h2 class="fde-heading" id="fde-heading">${jpPhrases(x.heading).map((t) => `<span>${esc(t)}</span>`).join('')}</h2>`,
    '<div class="fde-body">',
    ...paras('', x.body).map((l) => `  ${l}`),
    '</div>',
  ];
};

/* ---- 01 Understand / 02 Build / 03 Embed ---- */
const renderFdeSteps = (c, ctx) => {
  const x = c.pillars.crossSection;
  return [
    '<ol class="fde-steps">',
    ...x.steps.flatMap((s) => [
      '  <li class="step-card">',
      `    <span class="step-no" aria-hidden="true">${esc(s.no)}</span>`,
      `    <p class="step-en">${esc(s.en)}</p>`,
      `    <h3 class="step-ja">${esc(s.ja)}</h3>`,
      ...para('step-body', s.body).map((l) => `    ${l}`),
      '  </li>',
    ]),
    '</ol>',
    `<a class="btn-fde" ${linkAttrs(x.cta.href, ctx)} data-ga-event="click_fde_service">${esc(x.cta.label)}</a>`,
  ];
};

/* ---- 3ステップ詳細（/fde/ 用）----
   トップの fde-steps と同じ crossSection.steps から描くが、
   ・各ステップに detail（この段階ですること）を足す
   ・CTA は付けない（/fde/ 自身へのリンクになるため） */
const renderFdeStepsDetail = (c) => {
  const x = c.pillars.crossSection;
  return [
    '<ol class="fde-steps fde-steps--detail">',
    ...x.steps.flatMap((s) => [
      '  <li class="step-card">',
      `    <span class="step-no" aria-hidden="true">${esc(s.no)}</span>`,
      `    <p class="step-en">${esc(s.en)}</p>`,
      `    <h3 class="step-ja">${esc(s.ja)}</h3>`,
      ...para('step-body', s.body).map((l) => `    ${l}`),
      `    <p class="step-detail-label">${esc(x.detailLabel)}</p>`,
      '    <ul class="step-detail">',
      ...s.detail.map((t) => `      <li>${esc(t)}</li>`),
      '    </ul>',
      '  </li>',
    ]),
    '</ol>',
  ];
};

/* ---- /fde/ のサービス定義（Service 構造化データと1対1で対応する可視ブロック） ----
   構造化データに書く項目だけを、同じ値で画面にも出す。
   どちらか一方だけを書き換えても食い違わないよう、両方をこの services[fde] から生成する。 */
const fdeService = (c) => {
  const s = (c.config.services || []).find((x) => x.id === 'fde');
  if (!s) throw new Error('site.config.json の services に id="fde" のサービスがありません');
  return s;
};
const renderServiceFde = (c) => {
  const s = fdeService(c);
  const co = c.config.company;
  const rows = [
    ['サービス名', esc(s.name)],
    ['支援内容', esc(s.description)],
    ['提供', esc(co.legalName)],
    ['対応地域', esc(co.serviceArea)],
  ].filter(([, v]) => v !== '');
  return [
    '<dl class="doc-dl svc-def">',
    ...rows.map(([k, v]) => `  <div><dt>${esc(k)}</dt><dd>${v}</dd></div>`),
    '</dl>',
  ];
};
const renderJsonLdServiceFde = (c) => {
  const s = fdeService(c);
  const co = c.config.company;
  const site = c.config.site;
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'Service',
    // トップの Service 8件と同じ @id。同じサービスを2つの実体に分けない
    '@id': `${site.url}/#service-${s.id}`,
    name: s.name,
    description: s.description,
    url: abs(c, s.url),
    provider: { '@id': `${site.url}/#organization` },
    areaServed: co.serviceArea,
  });
};

/* ==========================================================================
   Insights（記事）
   一覧カード・記事の著者/日付表示・関連記事・Article 構造化データは、
   すべて content/insights.json の同じ1件から作る。
   ========================================================================== */

/** "2026-08-29" → "2026年8月29日"（表示用。datetime 属性には ISO のまま入れる） */
const jpDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!m) throw new Error(`日付の形式が YYYY-MM-DD ではありません: ${iso}`);
  return `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日`;
};

/** ctx.file（insights/<slug>/index.html）から記事を引く */
const articleOf = (c, ctx) => {
  const key = relOf(ctx);
  const m = /^insights\/([^/]+)\/index\.html$/.exec(key);
  if (!m) throw new Error(`記事ページ以外で使えないマーカーです（${key}）`);
  const a = (c.insights.articles || []).find((x) => x.slug === m[1]);
  if (!a) throw new Error(`content/insights.json の articles に "${m[1]}" がありません`);
  return a;
};

/** 一覧を出すか。preparing のあいだはカードを出さず、準備中の文言だけにする */
const insightsListingOpen = (c) => (c.insights.listingStatus || 'published') !== 'preparing';

/* ---- 一覧。見出しもここから出す（preparing のときはカードを出さない） ---- */
const renderInsightsList = (c) => {
  const d = c.insights;
  if (!insightsListingOpen(c)) {
    const p = d.preparing;
    return [
      `<p class="section-label">${esc(p.label)}</p>`,
      `<h2 class="section-title" id="articles-title">${esc(p.heading)}</h2>`,
      `<p class="section-description ins-preparing">${esc(p.body)}</p>`,
    ];
  }
  return [
    '<p class="section-label">ARTICLES</p>',
    '<h2 class="section-title" id="articles-title">記事一覧</h2>',
    '<ul class="ins-list">',
    ...d.articles.flatMap((a) => [
      `  <li class="ins-card" id="ins-${esc(a.slug)}">`,
      `    <a class="ins-link" href="/insights/${esc(a.slug)}/">`,
      '      <p class="ins-meta">',
      `        <span class="ins-cat">${esc(a.category)}</span>`,
      `        <time class="ins-date" datetime="${esc(a.datePublished)}">${esc(jpDate(a.datePublished))}</time>`,
      '      </p>',
      `      <h3 class="ins-title">${esc(a.title)}</h3>`,
      `      <p class="ins-excerpt">${esc(a.excerpt)}</p>`,
      '      <span class="ins-go" aria-hidden="true">READ</span>',
      '    </a>',
      '  </li>',
    ]),
    '</ul>',
  ];
};

/* ---- 記事の著者・公開日（Article 構造化データと同じ値を画面にも出す） ---- */
const renderArticleMeta = (c, ctx) => {
  const a = articleOf(c, ctx);
  const d = c.insights;
  // クラス名は post-*。article-title / article-date などは既存のブログカード用に
  // 使われているので、記事ページ側で同じ名前を使うと下層19ページの見た目が変わる
  return [
    '<p class="post-meta">',
    `  <span class="post-cat">${esc(a.category)}</span>`,
    `  <span>${esc(d.publishedLabel)}: <time datetime="${esc(a.datePublished)}">${esc(jpDate(a.datePublished))}</time></span>`,
    `  <span>${esc(d.modifiedLabel)}: <time datetime="${esc(a.dateModified)}">${esc(jpDate(a.dateModified))}</time></span>`,
    `  <span>${esc(d.authorLabel)}: ${esc(d.author)}</span>`,
    `  <span>${esc(d.supervisorLabel)}: ${esc(d.supervisor)}</span>`,
    '</p>',
  ];
};

/* ---- 関連記事 ---- */
const renderArticleRelated = (c, ctx) => {
  const a = articleOf(c, ctx);
  const byslug = new Map(c.insights.articles.map((x) => [x.slug, x]));
  const rel = (a.related || []).map((s) => byslug.get(s)).filter(Boolean);
  if (rel.length === 0) return [];
  return [
    `<p class="related-label">${esc(c.insights.relatedLabel)}</p>`,
    '<ul class="related-list">',
    ...rel.map((r) => `  <li><a href="/insights/${esc(r.slug)}/"><span class="related-cat">${esc(r.category)}</span><span class="related-title">${esc(r.title)}</span></a></li>`),
    '</ul>',
  ];
};

/* ---- JSON-LD: Article（表示中の著者・日付と同じデータから作る） ---- */
const renderJsonLdArticle = (c, ctx) => {
  const a = articleOf(c, ctx);
  const d = c.insights;
  const site = c.config.site;
  const url = abs(c, `/insights/${a.slug}/`);
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'Article',
    '@id': `${url}#article`,
    mainEntityOfPage: url,
    url,
    headline: a.title,
    description: a.description,
    articleSection: a.category,
    datePublished: a.datePublished,
    dateModified: a.dateModified,
    author: { '@type': 'Organization', name: d.author, url: `${site.url}/` },
    // 監修者も画面に出しているので、同じ人物を contributor として持たせる
    contributor: { '@type': 'Person', name: c.config.company.representative },
    publisher: { '@id': `${site.url}/#organization` },
    image: abs(c, site.defaultOgImage),
    inLanguage: 'ja-JP',
  });
};

/* ---- 課題提起 ---- */
const renderChallenges = (c, ctx) => {
  const d = c.challenges;
  return [
    ...pageSectionHead('chal-head', d.section, d.heading, 'chal-title', ctx, d.headingPhrases),
    '<ul class="chal-grid">',
    ...d.items.map((t, i) => [
      '  <li class="chal-card">',
      `    <span class="chal-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span>`,
      `    <p class="chal-text">${esc(t)}</p>`,
      '  </li>',
    ]).flat(),
    '</ul>',
    ...para('chal-closing', d.closing),
  ];
};

/* ---- 12か月ロードマップ（本文は常にHTML内に存在。details は既定で open） ---- */
const renderRoadmap = (c, ctx) => {
  const d = c.roadmap;
  return [
    ...pageSectionHead('rm-head-sec', d.section, d.heading, 'roadmap-title', ctx, d.headingPhrases),
    ...para('rm-intro', d.intro),
    '<ol class="rm-list">',
    ...d.phases.flatMap((p) => [
      `  <li class="rm-item" id="${esc(p.id)}">`,
      '    <details class="rm-details" open>',
      '      <summary class="rm-head">',
      `        <span class="rm-no" aria-hidden="true">${esc(p.no)}</span>`,
      `        <span class="rm-range">${esc(p.range)}</span>`,
      `        <span class="rm-title">${esc(p.title)}</span>`,
      '      </summary>',
      '      <div class="rm-detail">',
      '        <ul class="rm-tasks">',
      ...p.items.map((t) => `          <li>${esc(t)}</li>`),
      '        </ul>',
      '        <div class="rm-deliv">',
      `          <p class="rm-deliv-label">${esc(d.deliverablesLabel)}</p>`,
      '          <ul class="rm-chips">',
      ...p.deliverables.map((t) => `            <li class="rm-chip">${esc(t)}</li>`),
      '          </ul>',
      '        </div>',
      '      </div>',
      '    </details>',
      '  </li>',
    ]),
    '</ol>',
    `<a class="btn-roadmap" ${linkAttrs(d.cta.href, ctx)} data-ga-event="click_roadmap">${esc(d.cta.label)}</a>`,
  ];
};

/* ---- 活用テーマ ---- */
const renderUsecases = (c, ctx) => {
  const d = c.usecases;
  return [
    ...pageSectionHead('uc-head', d.section, d.heading, 'uc-title', ctx, d.headingPhrases),
    `<p class="uc-note">${esc(d.note)}</p>`,
    '<ul class="uc-list">',
    ...d.items.map((t) => `  <li class="uc-item">${esc(t)}</li>`),
    '</ul>',
  ];
};

/* ---- FAQ（details アコーディオン。JS無効でも開閉・閲覧できる） ---- */
const renderFaq = (data, titleId, ctx) => [
  ...pageSectionHead('faq-head', data.section, data.heading, titleId, ctx),
  '<div class="faq-list">',
  ...data.items.flatMap((it) => [
    `  <details class="faq-item" id="faq-${esc(it.id)}">`,
    `    <summary class="faq-q">${esc(it.q)}</summary>`,
    `    <div class="faq-a"><p>${esc(it.a)}</p></div>`,
    '  </details>',
  ]),
  '</div>',
];

/* ---- サービス一覧（Service 構造化データと表示を一致させるための可視リスト） ---- */
const renderServices = (c) => [
  '<ul class="svc-list">',
  ...c.config.services.flatMap((s) => [
    `  <li class="svc-item" id="svc-${esc(s.id)}">`,
    `    <a class="svc-name" href="${esc(s.url)}">${esc(s.name)}</a>`,
    `    <p class="svc-desc">${esc(s.description)}</p>`,
    '  </li>',
  ]),
  '</ul>',
];

/** 画面に出す住所（郵便番号・番地・建物の行） */
const addressLines = (c) => {
  const a = c.config.company.address;
  return [
    a.postalCode ? `〒${a.postalCode}` : '',
    `${a.addressRegion}${a.addressLocality}${a.streetAddress}`,
    a.building,
  ].filter(Boolean);
};

/* ---- 会社概要テーブル（/about/ 用。空欄の項目は行ごと出力しない） ---- */
const renderCompanySpec = (c) => {
  const co = c.config.company;
  // 「未確定（空文字）」だけでなく「キーごと存在しない」場合も行を出さない。
  // 生の値で空判定してから整形するので、undefined が文字列 "undefined" として出ることはない。
  const rows = [
    ['会社名', co.legalName, esc],
    ['英文表記', co.alternateName, esc],
    ['代表者', co.representative, esc],
    ['設立年月日', co.foundingDate, esc],
    ['法人番号', co.corporateNumber, esc],
    ['所在地', addressLines(c), (v) => v.map(esc).join('<br>')],
    ['電話番号', co.tel, (v) => `<a href="${esc(co.telHref)}" data-ga-event="click_phone">${esc(v)}</a>`],
    ['メールアドレス', co.email, (v) => `<a href="mailto:${esc(v)}" data-ga-event="click_email">${esc(v)}</a>`],
    ['営業時間', co.businessHours, esc],
    ['対応地域', co.serviceArea, esc],
    ['代表者経歴', co.representativeBio, esc],
  ].filter(([, v]) => !isBlank(v));
  return [
    '<dl class="spec-table">',
    ...rows.map(([k, v, fmt]) => `  <div class="spec-row"><dt>${esc(k)}</dt><dd>${fmt(v)}</dd></div>`),
    '</dl>',
  ];
};

/* ---- 電話・所在地の2行（/services/inspection/ ・/services/construction/ の上部） ----
   <dl class="spec-table spec-table--contact"> の中に置く。住所の数字は、本文に合わせて半角で出す */
const halfWidth = (s) => String(s).normalize('NFKC').replace(/\u2212/g, '-');
const renderCompanyContact = (c) => {
  const co = c.config.company;
  return [
    `<div class="spec-row"><dt>電話</dt><dd><a href="${esc(co.telHref)}" data-ga-event="click_phone">${esc(co.tel)}</a></dd></div>`,
    `<div class="spec-row"><dt>所在地</dt><dd>${addressLines(c).map((l) => `<span class="phrase">${esc(halfWidth(l))}</span>`).join(' ')}</dd></div>`,
  ];
};

/* ---- 問い合わせフォームの「ご相談の種類」選択肢 ---- */
const subjectOptions = (c) => {
  const ct = c.config.contact;
  return [
    `<option value="">${esc(ct.subjectPlaceholder)}</option>`,
    ...ct.subjects.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`),
  ];
};
const renderContactSubjects = (c) => subjectOptions(c);

/**
 * ラベルの一部だけをリンクにする（「個人情報保護方針への同意」の前半だけ /privacy/ へ）。
 * ラベル文字列そのものは1文字も変えないので、要件のフォーム項目名と一致したままになる。
 */
const labelWithLink = (label, link) => {
  if (!link || !link.text) return esc(label);
  const i = label.indexOf(link.text);
  if (i < 0) return esc(label);
  return esc(label.slice(0, i))
    + `<a href="${esc(link.href)}">${esc(link.text)}</a>`
    + esc(label.slice(i + link.text.length));
};

/* ---- 問い合わせフォームの入力項目（site.config.json の contact.fields から生成） ----
   ・required / type="email" は HTML 側に残す = JS 無効でもブラウザ標準の検証が働く。
     JS が動くときは form-handler.js が form.noValidate を立てて自前のインライン表示に切り替える
   ・各項目にエラー表示用の <p class="field-error"> を必ず1つ持たせ、aria-describedby で結ぶ */
const renderContactFields = (c) => {
  const ct = c.config.contact;
  return ct.fields.flatMap((f) => {
    const errId = `err-${f.name}`;
    const attrs = [
      `id="${esc(f.name)}"`,
      `name="${esc(f.name)}"`,
      f.autocomplete ? `autocomplete="${esc(f.autocomplete)}"` : '',
      f.required ? 'required aria-required="true"' : '',
      `aria-describedby="${esc(errId)}"`,
    ].filter(Boolean).join(' ');
    const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : '';
    const status = ` <span class="field-status field-status--${f.required ? 'required' : 'optional'}">${f.required ? '必須' : '任意'}</span>`;
    const err = `  <p class="field-error" id="${esc(errId)}" role="alert" hidden></p>`;

    if (f.type === 'checkbox') {
      return [
        '<div class="form-group form-group--check">',
        '  <label class="check-label">',
        // value にラベルをそのまま入れる = 通知メールで何に同意したかが読める
        `    <input type="checkbox" ${attrs} value="${esc(f.label)}">`,
        `    <span>${labelWithLink(f.label, f.link)}${status}</span>`,
        '  </label>',
        err,
        '</div>',
      ];
    }
    const control = f.type === 'textarea'
      ? [`  <textarea ${attrs} rows="5"${ph}></textarea>`]
      : f.type === 'select'
        ? [`  <select ${attrs}>`, ...subjectOptions(c).map((o) => `    ${o}`), '  </select>']
        : [`  <input type="${esc(f.type)}" ${attrs}${ph}>`];
    return [
      `<div class="form-group${f.type === 'textarea' ? ' form-group--wide' : ''}">`,
      `  <label for="${esc(f.name)}">${esc(f.label)}${status}</label>`,
      ...control,
      err,
      '</div>',
    ];
  });
};

/* ---- form-handler.js が読む設定（フォーム名・honeypot 名・画面に出す文言・相談元ごとの文面） ----
   .js は build-content の対象外なので、設定は HTML 側に JSON で置いて渡す。
   これで文言も site.config.json 側の一元管理に乗る。 */
const renderContactConfig = (c) => {
  const ct = c.config.contact;
  const json = JSON.stringify({
    formName: ct.formName,
    honeypot: ct.honeypot,
    messages: ct.errors,
    contexts: ct.contexts,
  }, null, 2).replace(/</g, '\\u003c');   // </script> で脱出されないように
  return [
    '<script type="application/json" id="contact-config">',
    ...json.split('\n'),
    '</script>',
  ];
};

/* ---- 計測タグ（全ページ共通。</head> の直前に置く） ----
   どちらの ID も空のうちは外部タグを一切読み込まない。js/analytics.js は常に読む。

   ID を入れたときの分岐:
   ・gtmId あり  … GTM を読む。GA4 の設定は GTM 側で行う想定なので gtag.js は出さない
   ・gtmId なし + ga4MeasurementId あり
                 … gtag.js を直接読み、`CUCULFM.directGa4` を立てる。
                   これで analytics.js が dataLayer と gtag の両方へイベントを送り、
                   GTM の画面設定なしに GA4 のイベントとして届く
   両方入っている場合に gtag.js も出すと、GTM 側のトリガーと二重に計上されるので出さない。 */
const renderAnalytics = (c) => {
  const { gtmId, ga4MeasurementId } = c.config.analytics;
  const lines = ['<script>window.dataLayer=window.dataLayer||[];</script>'];
  if (gtmId) {
    lines.push(
      '<!-- Google Tag Manager -->',
      '<script>(function(w,d,s,l,i){w[l].push({\'gtm.start\':new Date().getTime(),event:\'gtm.js\'});'
      + 'var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!=\'dataLayer\'?\'&l=\'+l:\'\';'
      + 'j.async=true;j.src=\'https://www.googletagmanager.com/gtm.js?id=\'+i+dl;'
      + `f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtmId}');</script>`,
    );
  } else if (ga4MeasurementId) {
    lines.push(
      '<!-- Google tag (gtag.js) -->',
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${ga4MeasurementId}"></script>`,
      '<script>function gtag(){dataLayer.push(arguments)}gtag(\'js\',new Date());'
      + `gtag('config','${ga4MeasurementId}');`
      + 'window.CUCULFM=window.CUCULFM||{};window.CUCULFM.directGa4=true;</script>',
    );
  }
  lines.push('<script src="/js/analytics.js" defer></script>');
  return lines;
};

/* ---- パンくず（表示用。BreadcrumbList と同じ site.config.json の pages から生成） ---- */
const breadcrumbOf = (c, ctx) => {
  const key = relOf(ctx);
  const p = (c.config.pages || {})[key];
  if (!p) throw new Error(`site.config.json の pages に "${key}" の定義がありません`);
  if (!Array.isArray(p.breadcrumb) || p.breadcrumb.length === 0) {
    throw new Error(`site.config.json の pages["${key}"].breadcrumb がありません`);
  }
  return p.breadcrumb;
};
const renderBreadcrumb = (c, ctx) => {
  const items = breadcrumbOf(c, ctx);
  const last = items.length - 1;
  return [
    '<nav class="breadcrumb" aria-label="パンくずリスト">',
    '  <ol>',
    ...items.map((b, i) => (i === last
      ? `    <li><span aria-current="page">${esc(b.name)}</span></li>`
      : `    <li><a href="${esc(b.path)}">${esc(b.name)}</a></li>`)),
    '  </ol>',
    '</nav>',
  ];
};
const renderJsonLdBreadcrumb = (c, ctx) => jsonLdScript({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: breadcrumbOf(c, ctx).map((b, i) => ({
    '@type': 'ListItem',
    position: i + 1,
    name: b.name,
    item: abs(c, b.path),
  })),
});

/* ---- 問い合わせセクションの見出し・本文 ---- */
const renderContactCopy = (c) => {
  const ct = c.config.contact;
  return [
    // 句読点で分割した inline-block（語中改行を防ぐ。文字は1文字も足し引きしない）
    `<h2 class="ct-heading">${jpPhrases(ct.heading).map((t) => `<span>${esc(t)}</span>`).join('')}</h2>`,
    ...paras('ct-body', ct.body),
  ];
};

/** 構造化データに書く会社の住所 */
const postalAddress = (c) => {
  const a = c.config.company.address;
  return {
    '@type': 'PostalAddress',
    streetAddress: [a.streetAddress, a.building].filter(Boolean).join(' '),
    addressLocality: a.addressLocality,
    addressRegion: a.addressRegion,
    postalCode: a.postalCode,
    addressCountry: a.addressCountry,
  };
};

/* ---- JSON-LD: 会社の電話・所在地（company-contact と対） ----
   事業ページの Service は手書きで、提供者を @id で指すだけにしてある。その会社の電話と所在地をここで出す */
const renderJsonLdCompanyContact = (c) => {
  const co = c.config.company;
  const site = c.config.site;
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${site.url}/#organization`,
    name: co.legalName,
    url: `${site.url}/`,
    telephone: co.telInternational,
    address: postalAddress(c),
  });
};

/* ---- JSON-LD: WebSite + Organization ---- */
const renderJsonLdOrganization = (c) => {
  const co = c.config.company;
  const site = c.config.site;
  const orgId = `${site.url}/#organization`;
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${site.url}/#website`,
        url: `${site.url}/`,
        name: site.name,
        description: site.description,
        publisher: { '@id': orgId },
        inLanguage: 'ja-JP',
      },
      {
        '@type': 'Organization',
        '@id': orgId,
        name: co.legalName,
        alternateName: [co.alternateName, co.brandName, co.brandNameJa].filter(Boolean),
        url: `${site.url}/`,
        logo: abs(c, co.logo),
        description: c.config.entity.businessDefinition.join(''),
        foundingDate: co.foundingDate,
        taxID: co.corporateNumber,
        address: postalAddress(c),
        telephone: co.telInternational,
        email: co.email,
        contactPoint: [{
          '@type': 'ContactPoint',
          contactType: 'customer support',
          telephone: co.telInternational,
          email: co.email,
          availableLanguage: ['ja'],
        }],
        sameAs: co.sameAs,
      },
    ],
  });
};

/* ---- JSON-LD: Service 8件 ---- */
const renderJsonLdServices = (c) => {
  const site = c.config.site;
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@graph': c.config.services.map((s) => ({
      '@type': 'Service',
      '@id': `${site.url}/#service-${s.id}`,
      name: s.name,
      description: s.description,
      url: abs(c, s.url),
      provider: { '@id': `${site.url}/#organization` },
    })),
  });
};

/* ---- JSON-LD: WebPage ----
   ページごとの name / description は site.config.json の pages に置き、キーは
   HTML の相対パス（"index.html" など）。マーカーは全ページ共通の1キーで済み、
   どのページを描いているかは injectFile が渡す ctx.file から決まる。
   pages に無いファイルへ置かれたらエラーにする（空の WebPage を黙って出さない）。
   pages[].type を書けば AboutPage など WebPage の下位型にできる（既定は WebPage）。 */
const WEBPAGE_TYPES = new Set(['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'ItemPage', 'FAQPage']);
const renderJsonLdWebPage = (c, ctx) => {
  const key = relOf(ctx);
  const p = (c.config.pages || {})[key];
  if (!p) {
    throw new Error(`site.config.json の pages に "${key}" の定義がありません`);
  }
  const type = p.type || 'WebPage';
  if (!WEBPAGE_TYPES.has(type)) {
    throw new Error(`pages["${key}"].type "${type}" は使えません（${[...WEBPAGE_TYPES].join(' / ')}）`);
  }
  const site = c.config.site;
  const url = abs(c, p.path);
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': type,
    '@id': `${url}#webpage`,
    url,
    name: p.name,
    description: p.description,
    isPartOf: { '@id': `${site.url}/#website` },
    about: { '@id': `${site.url}/#organization` },
    inLanguage: 'ja-JP',
  });
};

/* ---- JSON-LD: FAQPage（表示中のFAQと同一データから生成） ---- */
const renderJsonLdFaq = (data) => jsonLdScript({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: data.items.map((it) => ({
    '@type': 'Question',
    name: it.q,
    acceptedAnswer: { '@type': 'Answer', text: it.a },
  })),
});

/** マーカーキー → { render, inline?, desc } */
const RENDERERS = {
  'nav': { desc: 'グローバルヘッダーのナビ + 相談するCTA', render: renderNav },
  'hero-copy': { desc: 'ヒーローH1・本文・相談CTAと事業一覧リンク', render: renderHeroCopy },
  'fde-lead': { desc: '/fde/ のメインコピー（H1）とサブコピー', render: renderFdeLead },
  'philosophy': { desc: '思想ブロック「AIはAIらしく、人は人らしく。」', render: renderPhilosophy },
  'pillars': { desc: '3本柱カード（#pillar-construction 等のアンカー付き）', render: renderPillars },
  'fde-cross': { desc: 'FDE横断セクションの見出しと本文', render: renderFdeCross },
  'fde-steps': { desc: '01 Understand / 02 Build / 03 Embed + CTA', render: renderFdeSteps },
  'fde-steps-detail': { desc: '3ステップ詳細（/fde/ 用。detail 付き・CTAなし）', render: renderFdeStepsDetail },
  'service-fde': { desc: 'FDE・AI実装支援のサービス定義（可視。jsonld-service-fde と対）', render: renderServiceFde },
  'challenges': { desc: '課題提起カード8枚 + 締め文', render: renderChallenges },
  'roadmap': { desc: '12か月ロードマップ4フェーズ + CTA', render: renderRoadmap },
  'usecases': { desc: '活用テーマ10項目（活用イメージ注記つき）', render: renderUsecases },
  'faq-top': { desc: 'トップページFAQ（7問）', render: (c, ctx) => renderFaq(c.faqTop, 'faq-title', ctx) },
  'faq-fde': { desc: '/fde/ ページFAQ', render: (c) => renderFaq(c.faqFde, 'faq-title') },
  'services': { desc: 'サービス8件の可視リスト', render: renderServices },
  'insights-list': { desc: '/insights/ の記事一覧（見出し + カード。preparing のときは準備中の文言）', render: renderInsightsList },
  'article-meta': { desc: '記事の著者・公開日・最終更新日（jsonld-article と対）', render: renderArticleMeta },
  'article-related': { desc: '記事の関連記事リンク', render: renderArticleRelated },
  'company-spec': { desc: '会社概要テーブル（空欄項目は出力しない）', render: renderCompanySpec },
  'company-contact': { desc: '会社の電話・所在地の2行（下水道・建設ページの上部。jsonld-company-contact と対）', render: renderCompanyContact },
  'contact-copy': { desc: '問い合わせセクションの見出し・本文', render: renderContactCopy },
  'contact-subjects': { desc: 'ご相談の種類 <option> 群', render: renderContactSubjects },
  'contact-fields': { desc: '問い合わせフォームの入力項目9つ（contact.fields から生成）', render: renderContactFields },
  'contact-config': { desc: 'form-handler.js が読む設定JSON（フォーム名・honeypot・文言・相談元ごとの文面）', render: renderContactConfig },
  'analytics': { desc: '計測タグ（dataLayer + GTM + /js/analytics.js）。</head> 直前に置く', render: renderAnalytics },
  'breadcrumb': { desc: 'パンくず（pages[相対パス].breadcrumb から生成）', render: renderBreadcrumb },
  'jsonld-organization': { desc: 'JSON-LD: WebSite + Organization（index.html の既存ブロックを囲んで置き換える）', render: renderJsonLdOrganization },
  'jsonld-company-contact': { desc: 'JSON-LD: Organization の電話・所在地（下水道・建設ページ用）', render: renderJsonLdCompanyContact },
  'jsonld-webpage': { desc: 'JSON-LD: WebPage（site.config.json の pages[相対パス] から生成）', render: renderJsonLdWebPage },
  'jsonld-services': { desc: 'JSON-LD: Service 8件', render: renderJsonLdServices },
  'jsonld-service-fde': { desc: 'JSON-LD: Service（FDE・AI実装支援の1件。/fde/ 用）', render: renderJsonLdServiceFde },
  'jsonld-article': { desc: 'JSON-LD: Article（insights.json の1件。記事ページ用）', render: renderJsonLdArticle },
  'jsonld-faq-top': { desc: 'JSON-LD: FAQPage（トップ）', render: (c) => renderJsonLdFaq(c.faqTop) },
  'jsonld-faq-fde': { desc: 'JSON-LD: FAQPage（/fde/）', render: (c) => renderJsonLdFaq(c.faqFde) },
  'jsonld-breadcrumb': { desc: 'JSON-LD: BreadcrumbList（表示用 breadcrumb と同一データ）', render: renderJsonLdBreadcrumb },
};

/**
 * キーからレンダラーを解決する。
 * `cfg:<dot.path>` は site.config.json の値をインライン展開する動的キー。
 */
export const resolveRenderer = (key) => {
  if (key.startsWith('cfg:')) {
    const dotPath = key.slice(4);
    return {
      inline: true,
      render: (c) => {
        const v = dig(c.config, dotPath);
        // 存在しないパス = 書き間違い。空欄（未確定）とは区別してエラーにする
        if (v === undefined) {
          throw new Error(`cfg:${dotPath} は site.config.json に存在しないパスです`);
        }
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
          throw new Error(`cfg:${dotPath} はオブジェクトです。文字列または文字列配列のパスを指定してください`);
        }
        if (Array.isArray(v) && v.some((x) => x !== null && typeof x === 'object')) {
          throw new Error(`cfg:${dotPath} の配列に文字列以外が含まれています`);
        }
        if (isBlank(v)) return ['']; // 未確定（空文字・空配列）→ 何も出力しない
        return [Array.isArray(v) ? brJoin(v) : esc(v)];
      },
    };
  }
  return RENDERERS[key] || null;
};

/* ==========================================================================
   5. マーカー置換
   ========================================================================== */

const MARKER_RE = /([ \t]*)<!--\s*BEGIN:([A-Za-z0-9_.:@-]+)\s*-->([\s\S]*?)<!--\s*END:\2\s*-->/g;
const BEGIN_SCAN = /<!--\s*BEGIN:([A-Za-z0-9_.:@-]+)\s*-->/g;
const END_SCAN = /<!--\s*END:([A-Za-z0-9_.:@-]+)\s*-->/g;

/**
 * ファイルにマーカーがあるかの判定。
 * MARKER_RE と同じ書式（<!--  BEGIN:key  --> のような空白違いも許す）で判定しないと、
 * 「置換対象なのに走査対象から外れて無言でスキップされる」ズレが生じるため、必ず同じ正規表現を使う。
 */
export const hasMarker = (src) => /<!--\s*BEGIN:/.test(src);

/** マーカーキーに使える文字 */
const KEY_RE = /^[A-Za-z0-9_.:@-]+$/;
/** キーの妥当性を問わず BEGIN/END らしき記述を拾う（書き間違いを黙って見逃さないため） */
const LOOSE_SCAN = /<!--\s*(BEGIN|END):([^>]*?)\s*-->/g;

/**
 * JSON-LD マーカーと、その内容を画面に表示するマーカーの対応。
 * 「画面に出していない内容を構造化データにだけ書く」ことを防ぐ（要件: 非表示FAQを作らない）。
 */
const LD_PAIRS = {
  'jsonld-faq-top': 'faq-top',
  'jsonld-faq-fde': 'faq-fde',
  'jsonld-services': 'services',
  'jsonld-service-fde': 'service-fde',
  'jsonld-company-contact': 'company-contact',
  'jsonld-article': 'article-meta',
  'jsonld-breadcrumb': 'breadcrumb',
};

/**
 * BEGIN / END が「開いたら必ず同じキーで閉じる」「入れ子にしない」形になっているか検査する。
 * 1つでも崩れていれば置換を行わずエラーにする（壊れたHTMLを書き出さないため）。
 */
const checkBalance = (src, rel) => {
  const errs = [];
  const tokens = [
    ...[...src.matchAll(BEGIN_SCAN)].map((m) => ({ at: m.index, kind: 'BEGIN', key: m[1] })),
    ...[...src.matchAll(END_SCAN)].map((m) => ({ at: m.index, kind: 'END', key: m[1] })),
  ].sort((a, b) => a.at - b.at);

  const lineOf = (at) => src.slice(0, at).split('\n').length;

  // キーに使えない文字（空白・全角など）のマーカーは、正規表現に一致せず無言で無視されるため先に弾く
  for (const m of src.matchAll(LOOSE_SCAN)) {
    if (!KEY_RE.test(m[2])) {
      errs.push(`${rel}:${lineOf(m.index)}: マーカーキー "${m[2]}" に使えない文字が含まれています（使えるのは英数字と _ . : @ -）`);
    }
  }
  if (errs.length) return errs;

  let open = null;
  for (const t of tokens) {
    if (t.kind === 'BEGIN') {
      if (open) {
        errs.push(`${rel}:${lineOf(t.at)}: マーカーが入れ子になっています（"${open.key}" を閉じる前に "${t.key}" が開かれました）`);
        return errs;
      }
      open = t;
    } else {
      if (!open) {
        errs.push(`${rel}:${lineOf(t.at)}: 対応する BEGIN の無い <!-- END:${t.key} --> があります`);
        return errs;
      }
      if (open.key !== t.key) {
        errs.push(`${rel}:${lineOf(t.at)}: <!-- BEGIN:${open.key} --> が <!-- END:${t.key} --> で閉じられています`);
        return errs;
      }
      open = null;
    }
  }
  if (open) errs.push(`${rel}:${lineOf(open.at)}: <!-- BEGIN:${open.key} --> が閉じられていません`);
  return errs;
};

/**
 * 1ファイル分のマーカー置換を行う。
 * @returns {{ next: string, keys: string[], errors: string[] }}
 */
export const injectFile = (src, content, rel = '(memory)') => {
  const errors = checkBalance(src, rel);
  if (errors.length) return { next: src, keys: [], errors };

  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const keys = [];
  const next = src.replace(MARKER_RE, (match, indent, key) => {
    const r = resolveRenderer(key);
    if (!r) {
      errors.push(`${rel}: 未知のマーカーキー "${key}"（--list で一覧を確認してください）`);
      return match;
    }
    keys.push(key);
    let lines;
    try {
      lines = r.render(content, { file: rel });
    } catch (e) {
      errors.push(`${rel}: マーカー "${key}" の生成に失敗しました: ${e.message}`);
      return match;
    }
    if (r.inline) {
      return `${indent}<!-- BEGIN:${key} -->${lines.join('')}<!-- END:${key} -->`;
    }
    const body = lines.map((l) => (l === '' ? '' : `${indent}${l}`)).join(eol);
    return [
      `${indent}<!-- BEGIN:${key} -->`,
      ...(body ? [body] : []),
      `${indent}<!-- END:${key} -->`,
    ].join(eol);
  });

  // JSON-LD だけを置いて画面表示が無い＝非表示の構造化データになる。要件で禁止されているので弾く
  for (const [ld, visible] of Object.entries(LD_PAIRS)) {
    if (keys.includes(ld) && !keys.includes(visible)) {
      errors.push(`${rel}: <!-- BEGIN:${ld} --> がありますが、同じページに表示用の <!-- BEGIN:${visible} --> がありません（画面に出していない内容を構造化データに書かないため）`);
    }
  }

  // 途中でエラーが出た場合は一切書き換えない（壊れた状態を書き出さない）
  if (errors.length) return { next: src, keys, errors };
  return { next, keys, errors };
};

/* ==========================================================================
   6. ファイル走査
   ========================================================================== */

const walkHtml = (dir, out = []) => {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      walkHtml(path.join(dir, ent.name), out);
    } else if (ent.isFile() && ent.name.endsWith('.html')) {
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
};

/* ==========================================================================
   7. CLI
   ========================================================================== */

const main = () => {
  const argv = process.argv.slice(2);
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const targets = argv.filter((a) => !a.startsWith('--'));

  // 打ち間違えたフラグ（--chek 等）を黙って無視すると、検証のつもりの実行が書き込みになる。
  // 未知のフラグは安全側に倒して中止する。
  const KNOWN_FLAGS = new Set(['--check', '--dry-run', '--verbose', '--list']);
  const unknown = [...flags].filter((f) => !KNOWN_FLAGS.has(f));
  if (unknown.length) {
    console.error(`error: 不明なオプション: ${unknown.join(', ')}`);
    console.error(`使えるオプション: ${[...KNOWN_FLAGS].join(' ')}`);
    return 1;
  }
  const isCheck = flags.has('--check');
  const isDry = flags.has('--dry-run') || isCheck;
  const verbose = flags.has('--verbose');

  if (flags.has('--list')) {
    console.log('使用できるマーカーキー:\n');
    for (const [k, v] of Object.entries(RENDERERS)) console.log(`  <!-- BEGIN:${k} -->`.padEnd(36) + v.desc);
    console.log(`  ${'<!-- BEGIN:cfg:<dot.path> -->'.padEnd(34)}site.config.json の値をインライン展開（例 cfg:company.tel）`);
    console.log('\n書式:  <!-- BEGIN:キー -->  …生成物…  <!-- END:キー -->');
    return 0;
  }

  const content = loadContent();
  const { errors: vErrors, warnings } = validate(content);
  for (const w of warnings) console.warn(`warn: ${w}`);
  if (vErrors.length) {
    for (const e of vErrors) console.error(`error: ${e}`);
    console.error('\ncontent/ のデータ検証に失敗しました。HTMLは変更していません。');
    return 1;
  }

  const files = targets.length
    ? targets.map((t) => path.resolve(ROOT, t))
    : walkHtml(ROOT);

  const changed = [];
  const errors = [];
  let scanned = 0;
  let withMarkers = 0;

  for (const file of files.sort()) {
    if (!fs.existsSync(file)) { errors.push(`ファイルが存在しません: ${path.relative(ROOT, file)}`); continue; }
    const rel = path.relative(ROOT, file);
    const src = fs.readFileSync(file, 'utf8');
    scanned += 1;
    // マーカーが1つも無いファイルは一切触らない
    if (!hasMarker(src)) {
      if (verbose) console.log(`skip   ${rel} (マーカーなし)`);
      continue;
    }
    withMarkers += 1;
    const { next, keys, errors: fErrors } = injectFile(src, content, rel);
    errors.push(...fErrors);
    if (fErrors.length) continue;
    if (next === src) {
      if (verbose) console.log(`ok     ${rel} (${keys.length} マーカー / 差分なし)`);
      continue;
    }
    changed.push(rel);
    if (!isDry) fs.writeFileSync(file, next, 'utf8');
    console.log(`${isDry ? 'diff  ' : 'update'} ${rel} (${keys.join(', ')})`);
  }

  if (errors.length) {
    for (const e of errors) console.error(`error: ${e}`);
    return 1;
  }

  console.log(`\nHTML ${scanned} 件を走査 / マーカーあり ${withMarkers} 件 / ${isDry ? '差分' : '更新'} ${changed.length} 件`);
  if (isCheck && changed.length) {
    console.error('--check: 生成物とHTMLが同期していません。`node scripts/build-content.mjs` を実行してください。');
    return 1;
  }
  return 0;
};

/**
 * 直接実行されたときだけ CLI として動く（テストから import しても main() は走らない）。
 * import.meta.url は Node がシンボリックリンクを解決した実体パスになるのに対し、
 * process.argv[1] は解決前のパスなので、両方 realpath に揃えてから比較する
 * （macOS の /tmp → /private/tmp のようなリンク越しの実行で無言の no-op にならないように）。
 */
const isSameFile = (a, b) => {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
};
if (process.argv[1] && isSameFile(process.argv[1], fileURLToPath(import.meta.url))) {
  process.exit(main());
}
