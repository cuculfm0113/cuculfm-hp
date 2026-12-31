#!/usr/bin/env node
/** Offline form regression tests. Never sends a live Netlify submission. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const handler = fs.readFileSync(fileURLToPath(new URL('../contact/form-handler.js', import.meta.url)), 'utf8');
const config = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../content/site.config.json', import.meta.url)), 'utf8')).contact;
const page = fs.readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
// The static page is the default: whatever it says must survive when no page context applies.
const staticCopy = {
  heading: page.match(/<h2 class="ct-heading">(.*?)<\/h2>/)[1].replace(/<[^>]+>/g, ''),
  body: [...page.matchAll(/<p class="ct-body">(.*?)<\/p>/g)].map(m => m[1].replace(/<br>/g, '\n')),
  source: page.match(/<input type="hidden" name="source" value="([^"]+)">/)[1],
};

function fixture({ reducedMotion = false, resultRegion = true, support = true, trackThrows = false,
  search = '', referrer = '', contexts = config.contexts } = {}) {
  let focused = null;
  const byId = new Map();
  class Element {
    constructor(tagName = 'div', id = '') {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.hidden = false;
      this.attributes = {};
      this.listeners = {};
      this.className = '';
      this.innerHTML = '';
      this.nodes = [];
      this.text = '';
      this.value = '';
      this.classList = {
        contains: name => this.className.split(' ').includes(name),
        add: name => { if (!this.classList.contains(name)) this.className += ` ${name}`; },
        remove: name => { this.className = this.className.split(' ').filter(c => c !== name).join(' '); },
      };
      if (id) byId.set(id, this);
    }
    get textContent() { return this.nodes.length ? this.nodes.map(n => (n.tagName === 'BR' ? '\n' : n.textContent)).join('') : this.text; }
    set textContent(value) { this.nodes = []; this.text = value; }
    appendChild(node) { this.nodes.push(node); node.parentNode = this; return node; }
    insertBefore(node, before) { this.nodes.splice(this.nodes.indexOf(before), 0, node); node.parentNode = this; return node; }
    removeChild(node) { this.nodes.splice(this.nodes.indexOf(node), 1); return node; }
    querySelectorAll(selector) { return this.nodes.filter(n => n.classList.contains(selector.slice(1))); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(type, callback) { (this.listeners[type] ||= []).push(callback); }
    dispatch(type, event = {}) { return this.listeners[type]?.map(cb => cb({ target: this, ...event }))[0]; }
    focus(options) { focused = this; this.focusOptions = options; }
    scrollIntoView(options) { this.scrollOptions = options; }
  }

  const fields = config.fields.map(f => {
    const el = new Element(['select', 'textarea'].includes(f.type) ? f.type : 'input', f.name);
    Object.assign(el, { name: f.name, type: f.type, required: f.required, checked: true });
    el.value = f.type === 'email' ? 'sample@example.com' : f.type === 'checkbox' ? f.label : 'お問い合わせ & 検証';
    if (f.placeholder) el.setAttribute('placeholder', f.placeholder);
    const err = new Element('p', `err-${f.name}`);
    err.hidden = true;
    return el;
  });
  const formName = Object.assign(new Element('input'), { name: 'form-name', type: 'hidden', value: config.formName });
  const honeypot = Object.assign(new Element('input'), { name: config.honeypot, type: 'text', value: '' });
  const source = Object.assign(new Element('input'), { name: 'source', type: 'hidden', value: staticCopy.source });
  const section = new Element('section', 'contact');
  const heading = section.appendChild(Object.assign(new Element('h2'), { className: 'ct-heading', textContent: staticCopy.heading }));
  staticCopy.body.forEach(text => section.appendChild(Object.assign(new Element('p'), { className: 'ct-body', textContent: text })));
  const call = section.appendChild(Object.assign(new Element('a'), { className: 'btn-call' }));
  const form = new Element('form', 'contactForm');
  form.noValidate = false;
  form.setAttribute('action', '/');
  const button = new Element('button');
  button.className = 'btn-submit';
  button.innerHTML = '相談する <span aria-hidden="true">→</span>';
  const originalButton = button.innerHTML;
  const result = new Element('div');
  result.className = 'form-message';
  result.hidden = true;
  form.children = [...fields, ...(resultRegion ? [result] : []), button];
  form.querySelectorAll = () => [formName, source, honeypot, ...fields];
  form.querySelector = selector => selector === 'input[name="source"]' ? source : form.children.find(el => el.classList.contains(selector.slice(1))) || null;
  form.insertBefore = (child, target) => {
    const index = target ? form.children.indexOf(target) : form.children.length;
    assert(index >= 0);
    form.children.splice(index, 0, child);
  };
  let resets = 0;
  form.reset = () => {
    resets++;
    fields.forEach(f => { f.value = ''; if (f.type === 'checkbox') f.checked = false; });
    source.value = staticCopy.source;
  };
  const configElement = new Element('script', 'contact-config');
  configElement.textContent = JSON.stringify({ formName: config.formName, honeypot: config.honeypot, messages: config.errors, contexts });
  const document = { readyState: 'complete', referrer, getElementById: id => byId.get(id) || null,
    createElement: tag => new Element(tag), createTextNode: text => ({ textContent: text }) };
  const timers = new Map();
  let timerId = 0;
  const requests = [];
  const window = { dataLayer: [], location: { search, origin: 'https://cucul-fm.com' }, matchMedia: () => ({ matches: reducedMotion }) };
  if (trackThrows) window.CUCULFM = { track() { throw new Error('Analytics unavailable'); } };
  const mockFetch = (url, options) => new Promise((resolve, reject) => {
    requests.push({ url, options, resolve, reject });
    options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  vm.runInNewContext(handler, {
    document, window, AbortController: support ? AbortController : undefined,
    fetch: mockFetch,
    FormData: class {
      constructor(source) { this.fields = source.querySelectorAll(); }
      forEach(callback) {
        this.fields.filter(f => f.type !== 'checkbox' || f.checked).forEach(f => callback(f.value, f.name));
      }
    },
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });

  return {
    form, button, fields, byId, source, heading, call, section, requests, timers, originalButton, window,
    get focused() { return focused; },
    get resets() { return resets; },
    get result() { return form.querySelector('.form-message'); },
    submit() {
      let prevented = false;
      const promise = form.dispatch('submit', { preventDefault() { prevented = true; } });
      if (support) assert(prevented);
      return promise;
    },
    events(name) { return window.dataLayer.filter(item => item.event === name); },
    copy() {
      return { heading: heading.textContent, body: section.querySelectorAll('.ct-body').map(p => p.textContent),
        subject: byId.get('subject').value, placeholder: byId.get('message').getAttribute('placeholder'), source: source.value };
    },
    values() { return fields.map(({ name, value, checked }) => ({ name, value, checked })); },
  };
}

const flushFetch = () => Promise.resolve();
function assertIdle(f) {
  assert.equal(f.button.disabled, false);
  assert.equal(f.button.innerHTML, f.originalButton);
  assert.equal(f.form.getAttribute('aria-busy'), null);
  assert.equal(f.timers.size, 0);
}

test('success preserves Netlify fields, announces the result near submit, and resets once', async () => {
  const f = fixture();
  const pending = f.submit();
  assert.equal(f.button.disabled, true);
  assert.equal(f.form.getAttribute('aria-busy'), 'true');
  await flushFetch();
  assert.equal(f.requests.length, 1);
  const request = f.requests[0];
  assert.equal(request.url, '/');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const data = new URLSearchParams(request.options.body);
  assert.equal(data.get('form-name'), config.formName);
  assert.equal(data.get(config.honeypot), '');
  for (const field of f.fields) assert.equal(data.get(field.name), field.value);
  request.resolve({ ok: true });
  await pending;
  assert.equal(f.resets, 1);
  assert.equal(f.result.textContent, config.errors.success);
  assert.equal(f.result.getAttribute('role'), 'status');
  assert.equal(f.result.getAttribute('tabindex'), '-1');
  assert.equal(f.focused, f.result);
  assert.equal(f.result.focusOptions.preventScroll, true);
  assert.equal(f.result.scrollOptions.behavior, 'smooth');
  assert.equal(f.form.children.indexOf(f.result), f.form.children.indexOf(f.button) - 1);
  assert.equal(f.events('contact_form_submit').length, 1);
  assert.equal(f.events('contact_form_success').length, 1);
  assert.equal(f.events('contact_form_error').length, 0);
  assertIdle(f);
});

test('Enter or programmatic duplicate submits make one request and one measurement', async () => {
  const f = fixture();
  const pending = f.submit();
  f.submit();
  await flushFetch();
  f.submit();
  assert.equal(f.requests.length, 1);
  assert.equal(f.events('contact_form_submit').length, 1);
  f.requests[0].resolve({ ok: true });
  await pending;
  assert.equal(f.resets, 1);
  assert.equal(f.events('contact_form_success').length, 1);
  assertIdle(f);
});

test('HTTP rejection keeps input and consent intact, then allows an explicit retry', async () => {
  const f = fixture();
  const before = f.values();
  const pending = f.submit();
  await flushFetch();
  f.requests[0].resolve({ ok: false, status: 503 });
  await pending;
  assert.deepEqual(f.values(), before);
  assert.equal(f.resets, 0);
  assert.equal(f.result.textContent, config.errors.failure);
  assert.equal(f.result.getAttribute('role'), 'alert');
  assert.equal(f.focused, f.result);
  assert.equal(f.events('contact_form_error')[0].error_message, 'HTTP 503');
  assertIdle(f);
  const retry = f.submit();
  assert.equal(f.result.hidden, true);
  await flushFetch();
  assert.equal(f.requests.length, 2);
  f.requests[1].resolve({ ok: true });
  await retry;
  assert.equal(f.events('contact_form_success').length, 1);
});

test('network failure keeps input and never retries automatically', async () => {
  const f = fixture();
  const before = f.values();
  const pending = f.submit();
  await flushFetch();
  f.requests[0].reject(new TypeError('Failed to fetch'));
  await pending;
  assert.deepEqual(f.values(), before);
  assert.equal(f.requests.length, 1);
  assert.equal(f.events('contact_form_error').length, 1);
  assert.equal(f.events('contact_form_success').length, 0);
  assertIdle(f);
});

test('a stalled request aborts at 20 seconds, retains input, and permits manual retry', async () => {
  const f = fixture();
  const before = f.values();
  const pending = f.submit();
  await flushFetch();
  const timer = [...f.timers.values()][0];
  assert.equal(timer.delay, 20000);
  timer.callback();
  await pending;
  assert.equal(f.requests[0].options.signal.aborted, true);
  assert.deepEqual(f.values(), before);
  assert.equal(f.requests.length, 1);
  assert.equal(f.result.textContent, config.errors.failure);
  assert.match(f.events('contact_form_error')[0].error_message, /timed out/);
  assertIdle(f);
  const retry = f.submit();
  await flushFetch();
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].options.signal.aborted, false);
  f.requests[1].resolve({ ok: true });
  await retry;
});

test('required text, invalid email and unchecked consent prevent submission and focus first error', async () => {
  const f = fixture({ reducedMotion: true });
  const name = f.byId.get('name');
  const email = f.byId.get('email');
  const privacy = f.byId.get('privacy');
  name.value = '  ';
  email.value = 'invalid-email';
  privacy.checked = false;
  f.submit();
  await flushFetch();
  assert.equal(f.requests.length, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(f.events('contact_form_submit').length, 0);
  assert.equal(f.focused, name);
  assert.equal(name.scrollOptions.behavior, 'instant');
  for (const field of [name, email, privacy]) assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(f.byId.get('err-name').textContent, config.errors.required);
  assert.equal(f.byId.get('err-email').textContent, config.errors.email);
  assert.equal(f.byId.get('err-privacy').textContent, config.errors.requiredCheck);
  name.value = '山田 太郎';
  name.dispatch('input');
  assert.equal(name.getAttribute('aria-invalid'), null);
  assert.equal(f.byId.get('err-name').hidden, true);
  privacy.checked = true;
  privacy.dispatch('change');
  assert.equal(f.byId.get('err-privacy').hidden, true);
});

test('empty optional fields are accepted and reduced motion applies to the result', async () => {
  const f = fixture({ reducedMotion: true, resultRegion: false });
  f.fields.filter(field => !field.required).forEach(field => { field.value = ''; });
  const pending = f.submit();
  await flushFetch();
  assert.equal(f.requests.length, 1);
  f.requests[0].resolve({ ok: true });
  await pending;
  assert.equal(f.result.scrollOptions.behavior, 'instant');
  assert.equal(f.form.children.indexOf(f.result), f.form.children.indexOf(f.button) - 1);
  assert.equal(f.focused, f.result);
  assertIdle(f);
});

test('analytics failures do not block a successful form submission', async () => {
  const f = fixture({ trackThrows: true });
  const pending = f.submit();
  await flushFetch();
  f.requests[0].resolve({ ok: true });
  await pending;
  assert.equal(f.resets, 1);
  assert.equal(f.result.textContent, config.errors.success);
  assertIdle(f);
});

test('browsers without AbortController retain native validation and form POST', () => {
  const f = fixture({ support: false });
  assert.equal(f.form.noValidate, false);
  assert.equal(f.form.listeners.submit, undefined);
  assert.equal(f.requests.length, 0);
});

/* ---- /?from=KEY#contact: the copy follows the page the visitor came from ---- */
const contextCopy = (x, path = x.path) => ({ heading: x.heading.join('\n'), body: x.body.map(p => p.join('\n')),
  subject: x.subject, placeholder: x.messagePlaceholder, source: `${x.label}（${path}）` });

for (const [key, context] of Object.entries(config.contexts)) {
  test(`from=${key} applies its heading, body, subject, placeholder and source`, () => {
    const f = fixture({ search: `?from=${key}` });
    assert.deepEqual(f.copy(), contextCopy(context));
    assert.equal(f.section.nodes.at(-1), f.call, 'The phone button stays below the copy');
    assert(config.subjects.includes(context.subject));
    // Only a context that names a shop gets a second phone button.
    assert.equal(f.section.querySelectorAll('.btn-shop-tel').length, context.shopTel ? 1 : 0);
    assert.equal(f.section.querySelectorAll('.ct-call-note').length, context.callNote ? 1 : 0);
  });
}

test('from=dog puts a tappable shop number under the shop paragraph and names the company call button', () => {
  const x = config.contexts.dog;
  const f = fixture({ search: '?from=dog' });
  const [shop] = f.section.querySelectorAll('.btn-shop-tel');
  const [note] = f.section.querySelectorAll('.ct-call-note');
  const paragraphs = f.section.querySelectorAll('.ct-body');
  assert.equal(shop.tagName, 'A');
  assert.equal(shop.getAttribute('href'), 'tel:0277541311');
  assert.equal(shop.getAttribute('data-ga-event'), 'click_phone');
  assert.equal(shop.textContent, '店に電話する 0277-54-1311');
  assert.match(paragraphs.at(-1).textContent, /お店へ直接お電話ください[\s\S]*協力店・別の事業者/);
  assert.deepEqual(f.section.nodes.slice(-4), [paragraphs.at(-1), shop, note, f.call]);
  assert.equal(note.textContent, x.callNote);
  assert.equal(f.call.getAttribute('aria-describedby'), note.id);
  assert.equal(f.call.className, 'btn-call');
});

test('other visitors see the call button untouched', () => {
  for (const search of ['', '?from=pet-floor', '?from=zzz']) {
    const f = fixture({ search });
    assert.deepEqual(f.call.attributes, {}, search);
    assert.equal(f.section.querySelectorAll('.btn-shop-tel').length, 0, search);
  }
});

test('no key, an unknown key and prototype names leave every default untouched', () => {
  const untouched = fixture({ contexts: {} }).copy();
  assert.deepEqual({ heading: untouched.heading, body: untouched.body, source: untouched.source }, staticCopy);
  for (const search of ['', '?from=', '?from=zzz', '?from=__proto__', '?from=constructor', '?from=toString', '?from=hasOwnProperty',
    '?from=dog%00', '?from=DOG', '?xfrom=dog', '?from=dog/', '?from=<b>dog</b>']) {
    const f = fixture({ search });
    assert.deepEqual(f.copy(), untouched, search);
    assert.equal(f.heading.nodes.length, 0, search);
  }
});

test('the key is read next to other parameters such as campaign tags', () => {
  for (const search of ['?utm_source=x&from=dog', '?from=dog&utm_source=x']) {
    assert.equal(fixture({ search }).copy().subject, config.contexts.dog.subject);
  }
});

test('source names the page the button was pressed on, and falls back to the service page', () => {
  const x = config.contexts.inspection;
  const open = referrer => fixture({ search: '?from=inspection', referrer }).copy().source;
  assert.equal(open('https://cucul-fm.com/articles/sample.html?a=1#b'), `${x.label}（/articles/sample.html）`);
  for (const referrer of ['', 'https://cucul-fm.com/', 'https://example.com/services/dog/', 'https://cucul-fm.com.example.com/x/']) {
    assert.equal(open(referrer), `${x.label}（${x.path}）`, referrer);
  }
});

test('without a key, source still names the page on this site the visitor came from', () => {
  const open = (referrer, search = '') => fixture({ search, referrer }).copy();
  for (const path of ['/fde/', '/about/', '/insights/', '/event/', '/blog/ai-guide/cursor-2026-09']) {
    const got = open(`https://cucul-fm.com${path}`);
    assert.equal(got.source, `事業の指定なし（${path}）`);
    assert.deepEqual({ ...got, source: staticCopy.source }, open(''), 'Only the source changes');
  }
  assert.equal(open('https://cucul-fm.com/fde/?from=x&y=1#top').source, '事業の指定なし（/fde/）');
  assert.equal(open('https://cucul-fm.com/fde/', '?from=zzz').source, '事業の指定なし（/fde/）');
});

test('direct, top-page, external and malformed referrers keep the static source', () => {
  for (const referrer of ['', undefined, null, 'https://cucul-fm.com', 'https://cucul-fm.com/', 'https://cucul-fm.com/?a=/fde/', 'https://cucul-fm.com/#contact',
    'https://cucul-fm.com/index.html', 'http://cucul-fm.com/fde/', 'https://www.google.com/', 'https://cucul-fm.com.example.com/fde/',
    'https://cucul-fm.com@example.com/fde/', 'https://example.com/?u=https://cucul-fm.com/fde/', 'about:blank', 'android-app://com.google.android.gm/', '%E0%A4%A']) {
    assert.equal(fixture({ referrer }).copy().source, staticCopy.source, String(referrer));
  }
});

test('a visit from another page posts its source and keeps it after the reset', async () => {
  const f = fixture({ referrer: 'https://cucul-fm.com/fde/' });
  for (let i = 0; i < 2; i++) {
    f.fields.forEach(field => { field.value ||= 'sample@example.com'; field.checked = true; });
    const pending = f.submit();
    await flushFetch();
    assert.equal(new URLSearchParams(f.requests[i].options.body).get('source'), '事業の指定なし（/fde/）');
    f.requests[i].resolve({ ok: true });
    await pending;
    assert.equal(f.resets, i + 1);
  }
  assert.equal(f.source.value, '事業の指定なし（/fde/）');
  assert.equal('form_context' in f.events('contact_form_submit')[0], false);
});

test('context copy is inserted as text, never as markup', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const f = fixture({ search: '?from=dog', contexts: { dog: { ...config.contexts.dog, heading: [hostile, 'b'], body: [[hostile]],
    shopTel: { label: hostile, href: 'tel:0' }, callNote: hostile } } });
  assert.equal(f.copy().heading, `${hostile}\nb`);
  assert.deepEqual(f.copy().body, [hostile]);
  for (const el of f.section.nodes) assert.equal(el.innerHTML, '');
});

test('submitting from a service page posts its source and re-applies the choice after reset', async () => {
  const x = config.contexts.construction;
  const f = fixture({ search: '?from=construction' });
  f.byId.get('message').value = '川口市内の外構工事';
  const pending = f.submit();
  await flushFetch();
  const data = new URLSearchParams(f.requests[0].options.body);
  assert.equal(data.get('source'), `${x.label}（${x.path}）`);
  assert.equal(data.get('subject'), x.subject);
  assert.equal(data.get('form-name'), 'contact');
  assert.equal(data.get('bot-field'), '');
  f.requests[0].resolve({ ok: true });
  await pending;
  assert.equal(f.resets, 1);
  assert.equal(f.byId.get('message').value, '');
  assert.deepEqual(f.copy(), contextCopy(x));
  for (const name of ['contact_form_submit', 'contact_form_success']) {
    assert.deepEqual({ ...f.events(name)[0] }, { event: name, form_name: 'contact', form_context: 'construction' });
  }
});

test('submitting without a page context posts the static source and no form_context', async () => {
  const f = fixture();
  const pending = f.submit();
  await flushFetch();
  assert.equal(new URLSearchParams(f.requests[0].options.body).get('source'), staticCopy.source);
  f.requests[0].resolve({ ok: true });
  await pending;
  assert.equal(f.byId.get('subject').value, '');
  assert.deepEqual({ ...f.events('contact_form_submit')[0] }, { event: 'contact_form_submit', form_name: 'contact' });
});

test('a visitor can still pick another subject; only the reset brings the preset back', async () => {
  const f = fixture({ search: '?from=dog' });
  f.byId.get('subject').value = 'その他';
  const pending = f.submit();
  await flushFetch();
  assert.equal(new URLSearchParams(f.requests[0].options.body).get('subject'), 'その他');
  f.requests[0].resolve({ ok: false, status: 500 });
  await pending;
  assert.equal(f.byId.get('subject').value, 'その他');
});

test('the page context applies even where fetch or AbortController is missing', () => {
  const f = fixture({ support: false, search: '?from=pet-floor' });
  assert.deepEqual(f.copy(), contextCopy(config.contexts['pet-floor']));
  assert.equal(f.form.noValidate, false);
  assert.equal(f.form.listeners.submit, undefined);
});
