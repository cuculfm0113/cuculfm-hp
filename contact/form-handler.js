/* ==========================================================================
   CUCUL FM - お問い合わせフォーム送信（Netlify Forms）
   ==========================================================================

   送信先の設定はこのファイルには無い。
   ・フォームの検出とひも付けは静的HTML側の
       <form name="contact" data-netlify="true" netlify-honeypot="bot-field">
       + <input type="hidden" name="form-name" value="contact">
     が担う（Netlify はデプロイ時にHTMLを解析してフォームを登録する）
   ・通知先メールアドレスは Netlify 管理画面 → Forms → Form notifications で設定する
     （content/site.config.json の contact.notifyEmail が正。手順は docs/redesign/07-update-guide.md）

   画面に出す文言・フォーム名・honeypot 名は、HTML 内の
     <script type="application/json" id="contact-config">
   から読む。中身は content/site.config.json から build-content.mjs が生成する。
   見つからない場合は下の DEFAULTS で動く。

   相談元ごとの文面:
   ・各ページの「相談する」は /?from=キー#contact で来る。キーが contact.contexts に
     あるときだけ、見出し・例文・ご相談の種類・入力例を差し替える
   ・from が無い・知らないキーのときは、文面を何も変えない
   ・hidden の source には、どのページから来たかを入れる（通知メールに載る）。
     from が無くても、サイト内のページから来たことが分かればそのパスを入れる。
     直接来た人は、静的HTMLの初期値「トップ（事業の指定なし）」のまま

   検証の方針:
   ・HTML には required / type="email" を残してある = JS 無効でもブラウザが検証する
   ・JS が動くときは noValidate を立てて、この中の検証とインライン表示に切り替える
     （alert は使わない）
   ========================================================================== */

(function () {
    'use strict';

    var DEFAULTS = {
        formName: 'contact',
        honeypot: 'bot-field',
        contexts: {},
        messages: {
            required: '入力してください',
            requiredSelect: '選択してください',
            requiredCheck: '同意が必要です',
            email: 'メールアドレスの形式が正しくありません',
            submitting: '送信中...',
            success: 'お問い合わせを受け付けました。担当者より折り返しご連絡いたします。',
            failure: '送信に失敗しました。お手数ですが、お電話でご連絡ください。'
        }
    };

    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    var REQUEST_TIMEOUT_MS = 20000;
    var inFlight = false;

    var CFG = readConfig();
    var contextKey = readContextKey();

    /* ----------------------------------------------------------------------
       設定の読み込み
       ---------------------------------------------------------------------- */
    function readConfig() {
        var el = document.getElementById('contact-config');
        if (!el) { return DEFAULTS; }
        try {
            var raw = JSON.parse(el.textContent);
            var messages = {};
            var k;
            for (k in DEFAULTS.messages) {
                if (Object.prototype.hasOwnProperty.call(DEFAULTS.messages, k)) {
                    messages[k] = (raw.messages && raw.messages[k]) || DEFAULTS.messages[k];
                }
            }
            return {
                formName: raw.formName || DEFAULTS.formName,
                honeypot: raw.honeypot || DEFAULTS.honeypot,
                messages: messages,
                contexts: raw.contexts || DEFAULTS.contexts
            };
        } catch (e) {
            return DEFAULTS;
        }
    }

    /* ----------------------------------------------------------------------
       相談元ごとの文面（/?from=キー#contact）
       ---------------------------------------------------------------------- */
    /** URL の from。contexts に自前で持つキーだけを通す（__proto__ や toString は無視） */
    function readContextKey() {
        var m = /[?&]from=([a-z0-9-]+)(?:&|$)/.exec(window.location.search);
        return m && Object.prototype.hasOwnProperty.call(CFG.contexts, m[1]) ? m[1] : '';
    }

    /** 直前に見ていたサイト内のページのパス。トップ・外部サイト・不明のときは空 */
    function referrerPath() {
        var origin = window.location.origin + '/';
        var ref = document.referrer || '';
        var path = ref.indexOf(origin) === 0 ? ref.slice(origin.length - 1).split(/[?#]/)[0] : '';
        return path === '/' || path === '/index.html' ? '' : path;
    }

    /**
     * どのページからの相談か。実際に押されたページ（記事など）が分かればそのパス、
     * 分からなければその事業のページ。事業の指定も無ければ静的HTMLの初期値のまま
     */
    function applySource(form, context) {
        var source = form.querySelector('input[name="source"]');
        var path = referrerPath() || (context ? context.path : '');
        if (source && path) { source.value = (context ? context.label : '事業の指定なし') + '（' + path + '）'; }
    }

    /** 行の配列を、文字のまま（HTML として解釈させずに）改行つきで入れる */
    function setLines(el, lines) {
        el.textContent = '';
        lines.forEach(function (line, i) {
            if (i) { el.appendChild(document.createElement('br')); }
            el.appendChild(document.createTextNode(line));
        });
    }

    function applyContextCopy(context) {
        var section = document.getElementById('contact');
        var heading = section && section.querySelector('.ct-heading');
        var olds = section ? section.querySelectorAll('.ct-body') : [];
        if (!heading || !olds.length) { return; }
        setLines(heading, context.heading);
        context.body.forEach(function (lines) {
            var p = document.createElement('p');
            p.className = 'ct-body';
            setLines(p, lines);
            olds[0].parentNode.insertBefore(p, olds[0]);
        });
        if (context.shopTel) { olds[0].parentNode.insertBefore(shopTelLink(context.shopTel), olds[0]); }
        Array.prototype.forEach.call(olds, function (el) { el.parentNode.removeChild(el); });
        if (context.callNote) { addCallNote(section, context.callNote); }
    }

    /** 店（協力店）へ電話するボタン。本文の最後の段落＝店の案内のすぐ下に置く */
    function shopTelLink(tel) {
        var a = document.createElement('a');
        a.className = 'btn-shop-tel';
        a.setAttribute('href', tel.href);
        a.setAttribute('data-ga-event', 'click_phone');
        a.textContent = tel.label;
        return a;
    }

    /** 店の電話と並ぶときだけ、もとからある CALL ボタンが会社の番号だと分かる一言を上に添える */
    function addCallNote(section, text) {
        var call = section.querySelector('.btn-call');
        if (!call) { return; }
        var note = document.createElement('p');
        note.id = 'ct-call-note';
        note.className = 'ct-call-note';
        note.textContent = text;
        call.setAttribute('aria-describedby', note.id);
        call.parentNode.insertBefore(note, call);
    }

    /** 入力欄の側。送信後の reset で初期値へ戻るので、そのたびに入れ直す */
    function applyFields(form) {
        var context = contextKey ? CFG.contexts[contextKey] : null;
        var subject = document.getElementById('subject');
        var message = document.getElementById('message');
        applySource(form, context);
        if (!context) { return; }
        if (subject) { subject.value = context.subject; }
        if (message) { message.setAttribute('placeholder', context.messagePlaceholder); }
    }

    /** フォーム系イベントの共通パラメータ。相談元が分かるときだけ form_context を足す */
    function formParams(extra) {
        var params = { form_name: CFG.formName };
        if (contextKey) { params.form_context = contextKey; }
        for (var k in extra) {
            if (Object.prototype.hasOwnProperty.call(extra, k)) { params[k] = extra[k]; }
        }
        return params;
    }

    /* ----------------------------------------------------------------------
       計測（js/analytics.js があればそちらへ、無ければ直接 dataLayer へ）
       ---------------------------------------------------------------------- */
    function track(name, params) {
        try {
            if (window.CUCULFM && typeof window.CUCULFM.track === 'function') {
                window.CUCULFM.track(name, params);
                return;
            }
            window.dataLayer = window.dataLayer || [];
            var payload = { event: name };
            var k;
            for (k in params) {
                if (Object.prototype.hasOwnProperty.call(params, k)) { payload[k] = params[k]; }
            }
            window.dataLayer.push(payload);
        } catch (e) { /* 計測の失敗で送信を止めない */ }
    }

    /* ----------------------------------------------------------------------
       項目ごとのエラー表示（alert は使わない）
       ---------------------------------------------------------------------- */
    function errorBox(field) {
        return document.getElementById('err-' + field.name);
    }

    function setError(field, message) {
        var box = errorBox(field);
        field.setAttribute('aria-invalid', 'true');
        field.classList.add('is-invalid');
        if (box) {
            box.textContent = message;
            box.hidden = false;
        }
    }

    function clearError(field) {
        var box = errorBox(field);
        field.removeAttribute('aria-invalid');
        field.classList.remove('is-invalid');
        if (box) {
            box.textContent = '';
            box.hidden = true;
        }
    }

    /** 検証対象の入力欄（hidden と honeypot は除く） */
    function controlsOf(form) {
        var all = form.querySelectorAll('input[name], select[name], textarea[name]');
        var out = [];
        Array.prototype.forEach.call(all, function (el) {
            if (el.type === 'hidden') { return; }
            if (el.name === CFG.honeypot) { return; }
            out.push(el);
        });
        return out;
    }

    /** @returns {Array} 問題のあった入力欄（空なら検証通過） */
    function validate(form) {
        var msgs = CFG.messages;
        var invalid = [];
        controlsOf(form).forEach(function (el) {
            clearError(el);
            var value = el.type === 'checkbox' ? '' : String(el.value || '').trim();

            if (el.required) {
                var empty = el.type === 'checkbox' ? !el.checked : !value;
                if (empty) {
                    setError(el, el.type === 'checkbox' ? msgs.requiredCheck
                        : el.tagName === 'SELECT' ? msgs.requiredSelect
                            : msgs.required);
                    invalid.push(el);
                    return;
                }
            }
            /* 任意項目でも、入っているなら形式は確かめる */
            if (el.type === 'email' && value && !EMAIL_RE.test(value)) {
                setError(el, msgs.email);
                invalid.push(el);
            }
        });
        return invalid;
    }

    /* ----------------------------------------------------------------------
       エラー項目・送信結果へ移動（動きを減らす設定では即座に移動）
       ---------------------------------------------------------------------- */
    function focusAndReveal(el) {
        el.focus({ preventScroll: true });
        if (typeof el.scrollIntoView === 'function') {
            var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            el.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
        }
    }

    /* 送信結果は送信ボタンの近くに残し、読み上げ・キーボードにも通知する。 */
    function showMessage(form, type, message) {
        var el = form.querySelector('.form-message');
        if (!el) {
            el = document.createElement('div');
            form.insertBefore(el, form.querySelector('.btn-submit'));
        }
        el.className = 'form-message ' + type;
        el.setAttribute('role', type === 'error' ? 'alert' : 'status');
        el.setAttribute('tabindex', '-1');
        el.textContent = message;
        el.hidden = false;
        focusAndReveal(el);
        return el;
    }

    /* ----------------------------------------------------------------------
       送信（application/x-www-form-urlencoded で Netlify へ POST）
       ---------------------------------------------------------------------- */
    function encodeForm(form) {
        var data = new FormData(form);
        var pairs = [];
        data.forEach(function (value, key) {
            pairs.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
        });
        return pairs.join('&');
    }

    function handleSubmit(e) {
        e.preventDefault();
        // ボタンの無効化だけでは Enter や requestSubmit による再送を防げない。
        if (inFlight) { return; }

        var form = e.target;
        var msgs = CFG.messages;

        var invalid = validate(form);
        if (invalid.length) {
            /* 画面内のどこが悪いのかはインライン表示が伝えるので、
               ここでは最初の項目へ移動するだけにする */
            focusAndReveal(invalid[0]);
            return;
        }

        inFlight = true;
        form.setAttribute('aria-busy', 'true');
        var previousMessage = form.querySelector('.form-message');
        if (previousMessage) { previousMessage.hidden = true; }
        var button = form.querySelector('.btn-submit');
        var original = button ? button.innerHTML : '';
        if (button) {
            button.disabled = true;
            button.textContent = msgs.submitting;
        }

        track('contact_form_submit', formParams());

        var controller = new AbortController();
        var timedOut = false;
        var timer = setTimeout(function () {
            timedOut = true;
            controller.abort();
        }, REQUEST_TIMEOUT_MS);
        function finishRequest() {
            clearTimeout(timer);
            inFlight = false;
            form.removeAttribute('aria-busy');
            if (button) {
                button.disabled = false;
                button.innerHTML = original;
            }
        }

        // Promise 内で組み立てることで、同期的な送信エラーでも入力とボタンを復帰する。
        return Promise.resolve().then(function () {
            return fetch(form.getAttribute('action') || '/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: encodeForm(form),
                signal: controller.signal
            });
        }).then(function (res) {
            if (!res.ok) { throw new Error('HTTP ' + res.status); }
            finishRequest();
            form.reset();
            applyFields(form);
            controlsOf(form).forEach(clearError);
            showMessage(form, 'success', msgs.success);
            track('contact_form_success', formParams());
        }).catch(function (err) {
            finishRequest();
            // 通信エラー・タイムアウトでは入力を残す。自動再送はしない。
            showMessage(form, 'error', msgs.failure);
            track('contact_form_error', formParams({
                error_message: timedOut ? 'Request timed out after 20000ms' : String((err && err.message) || err)
            }));
        });
    }

    /* ----------------------------------------------------------------------
       初期化
       ---------------------------------------------------------------------- */
    function initContactForm() {
        var form = document.getElementById('contactForm');
        if (!form) { return; }
        // 文面の差し替えは送信方法に関係ないので、下の古いブラウザの分岐より先に行う。
        if (contextKey) { applyContextCopy(CFG.contexts[contextKey]); }
        applyFields(form);
        // 古いブラウザでは静的HTMLの標準POST・標準バリデーションを維持する。
        if (typeof fetch !== 'function' || typeof AbortController !== 'function') { return; }

        /* JS が動くのでブラウザ標準のバブル表示は止め、こちらの表示に一本化する */
        form.noValidate = true;

        form.addEventListener('submit', handleSubmit);

        /* 一度エラーになった項目は、直したそばから消す */
        controlsOf(form).forEach(function (el) {
            var event = (el.tagName === 'SELECT' || el.type === 'checkbox') ? 'change' : 'input';
            el.addEventListener(event, function () {
                if (el.classList.contains('is-invalid')) { clearError(el); }
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initContactForm);
    } else {
        initContactForm();
    }
}());
