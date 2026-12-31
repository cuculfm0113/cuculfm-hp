/* ==========================================================================
   CUCUL FM - 控えめな登場の動き（ライブラリなし）
   ==========================================================================
   見出し・カード・行が画面に入った時に、濃さと 12px の移動で1回だけ出す。
   決まりは docs/redesign/05-design-system.md「4. 操作・レスポンシブ・演出の保護」。

   ・先にまとめて隠さない。画面のすぐ下（NEAR）まで来た物だけを、見えない所で待たせる。
     速いスクロールで飛び越した物は一度も隠れないので、空白が残らない
   ・隠すのは一時停止した element.animate() だけ。クラスや inline style を書かないので、
     このファイルが動かなければ最初から全部見え、終われば :hover の動きも邪魔しない
   ・visibility は触らない（検索・読み上げ・Tab移動の対象に残す）
   ・フォーム・電話・相談ボタン・iframe・動画・横流しの写真・最初の画面は対象にしない
   ========================================================================== */
(function () {
  'use strict';

  /** 動かす物。上の「対象にしない」物は、ここに書かないことで守る */
  var TARGETS = [
    /* トップ（#seq より下。#contact は入れない） */
    '.home-page .fde-in > *',
    '.home-page :is(.biz-head, .chal-head, .rm-head-sec, .uc-head, .news-head, .abt-head, .faq-head) > *',
    '.home-page .biz-sub', '.home-page :is(.biz-card, .news-card, .chal-card, .chal-closing)',
    '.home-page :is(.abt-lead, .abt-body, .spec-table)',
    /* トップと下層で同じ部品 */
    '.step-card', '.rm-item', '.rm-intro', '.uc-item', '.faq-item', '.pillar-card', '.svc-item',
    /* 下層 */
    '.content-section :is(.section-label, .section-title, .section-description, .dog-subhead)',
    '.cta-section :is(.section-label, .cta-title, .cta-text)',
    '.features-grid > .feature-item', '.articles-grid > .article-card', '.gallery-grid > .gallery-item',
    '.video-item', '.equipment-badges', '.puppies-features-bar', '.product-showcase',
    '.pos-card', '.pos-claim', '.philosophy', '.industry-tags', '.industry-why', '.content-section .doc-dl', '.policy-card',
    '.page-fde :is(.rm-head-sec, .uc-head, .faq-head)',
    '.value-item', '.doc-list', '.company-detail .spec-table',
    /* ペットの床 */
    '.pet-floor-lead', '.pet-floor-ba-pane', '.pet-floor-flow > li', '.pet-floor-intro-card',
    '.pet-floor-card', '.pet-floor-worry-item', '.pet-floor-faq > details',
    /* 採用・イベント */
    '.section :is(.eyebrow, .section-title-en, .section-title-ja)', '.target-tags', '.target-list',
    '.job-card', '.appeal-item', '.condition-table',
    '.event-facts', '.event-flyers > figure', '.event-consult h2'
  ].join(',');

  /** これを中に持つ物は動かさない（入口と、動かすと重い物） */
  var KEEP = 'iframe, video, form, a[href^="tel:"], a[href*="#contact"]';

  var NEAR = '0px 0px 25% 0px';          // ここまで近づいたら待たせる
  var SEEN = '100000px 0px -24px 0px';   // 24px 入ったら出す。上は広く取り、飛び越した物も必ず出す
  var FROM = { opacity: 0, transform: 'translateY(12px)', offset: 0 };
  var EASE = 'cubic-bezier(.2,.7,.2,1)';

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  if (!reduce || reduce.matches || !window.IntersectionObserver || !Element.prototype.animate) { return; }
  /** CSS のスクロール連動が使えるなら、つなぎの線は CSS に任せる */
  var cssLine = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: view()'));

  var waiting = new Map();   // 要素 → 出番を待つ（または再生中の）アニメーション

  function show(el) {
    var a = waiting.get(el);
    if (!a) { return; }
    waiting.delete(el);
    a.cancel();
  }

  /** 見出しの下線・つなぎの線を引く。疑似要素が無い所と、非対応の環境では何もしない（線は普通に見える） */
  function draw(host, pseudo, from, origin) {
    try {
      if (!host || /^(none|normal)$/.test(getComputedStyle(host, pseudo).content)) { return; }
      host.animate([{ transform: from, transformOrigin: origin, offset: 0 }, { transform: 'none', transformOrigin: origin }],
        { duration: 600, delay: 160, easing: EASE, fill: 'backwards', pseudoElement: pseudo });
    } catch (err) { /* 線は飾り */ }
  }

  function play(el, order) {
    var a = waiting.get(el);
    if (!a) { return; }
    a.effect.updateTiming({ delay: Math.min(order, 3) * 60 });
    a.onfinish = function () { waiting.delete(el); };
    a.play();
    draw(el.matches('h2') ? el : el.querySelector('h2'), '::after', 'scaleX(0)', 'left');
    if (!cssLine && el.matches('.step-card, .rm-item')) { draw(el, '::before', 'scaleY(0)', 'top'); }
  }

  var near = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) { return; }
      near.unobserve(e.target);
      // もう見えている物と、キー操作で移った先は触らない
      if (e.boundingClientRect.top < window.innerHeight || e.target.contains(document.activeElement)) { return; }
      var a = e.target.animate([FROM], { duration: 450, easing: EASE, fill: 'backwards' });
      a.pause();
      waiting.set(e.target, a);
      seen.observe(e.target);
    });
  }, { rootMargin: NEAR });

  var seen = new IntersectionObserver(function (entries) {
    var order = 0;
    entries.forEach(function (e) {
      if (!e.isIntersecting) { return; }
      seen.unobserve(e.target);
      if (e.boundingClientRect.top < window.innerHeight * 0.5) { show(e.target); }   // 一気に飛んで来た時は待たせない
      else { play(e.target, order++); }
    });
  }, { rootMargin: SEEN });

  function showAll() { Array.from(waiting.keys()).forEach(show); }
  function stop() { near.disconnect(); seen.disconnect(); showAll(); }

  var list = document.querySelectorAll(TARGETS);
  Array.prototype.forEach.call(list, function (el) {
    if (el.parentElement.closest(TARGETS) || el.querySelector(KEEP)) { return; }
    near.observe(el);
  });

  window.addEventListener('beforeprint', stop);
  if (reduce.addEventListener) { reduce.addEventListener('change', stop); }
  document.addEventListener('focusin', function (e) {
    waiting.forEach(function (a, el) { if (el.contains(e.target)) { show(el); } });
  });
  document.addEventListener('click', function (e) {
    if (!e.target.closest) { return; }
    if (e.target.closest('.filter-btn')) { stop(); }             // 記事一覧の絞り込みは自分の動きを持つ
    else if (e.target.closest('a[href*="#"]')) { showAll(); }    // ページ内の移動先を隠したままにしない
  });
})();
