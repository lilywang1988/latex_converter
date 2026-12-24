// Tests for the extension popup, run with plain Node (no dependencies):
//   node tests/popup.test.js
//
// providers.js + popup.js are loaded into a VM sandbox with a mocked
// chrome.storage, fetch, and a minimal fake DOM. No network calls are made.

const vm = require('vm');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const EXT = path.join(__dirname, '..', 'latex-extension');

// ── Minimal fake DOM ─────────────────────────────────────────────────────────
function fakeEl(id, tagName = 'div') {
  const el = {
    id, tagName: tagName.toUpperCase(), value: '', hidden: false, label: '', textContent: '', placeholder: '', disabled: false,
    style: { setProperty(k, v) { this[k] = v; } }, dataset: {}, children: [], listeners: {}, parent: null, scrollTop: 0, scrollHeight: 0,
    classList: {
      _s: new Set(),
      add(...c) { c.forEach(x => this._s.add(x)); },
      remove(...c) { c.forEach(x => this._s.delete(x)); },
      toggle(c, on) { (on ?? !this._s.has(c)) ? this._s.add(c) : this._s.delete(c); },
      contains(c) { return this._s.has(c); }
    },
    appendChild(c) { c.parent = el; el.children.push(c); return c; },
    set innerHTML(v) { el._html = v; if (v === '') el.children = []; },
    get innerHTML() { return el._html || ''; },
    insertBefore(c) { return el.appendChild(c); },
    remove() { if (el.parent) el.parent.children = el.parent.children.filter(x => x !== el); },
    addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
    fire(type, ev = {}) { (el.listeners[type] || []).forEach(fn => fn({ preventDefault() {}, ...ev })); },
    setPointerCapture() {},
    querySelector() { return fakeEl(); },
    // Only tag selectors (e.g. 'option') are needed by the code under test.
    querySelectorAll(sel) {
      const out = [], tag = /^[a-z]+$/i.test(sel) ? sel.toUpperCase() : null;
      const walk = n => n.children.forEach(c => { if (tag && c.tagName === tag) out.push(c); walk(c); });
      walk(el); return out;
    },
    focus() {}
  };
  return el;
}
const els = {};
const memoryStorage = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};
const document = {
  compatMode: 'CSS1Compat', // popup.html has <!DOCTYPE html>; KaTeX checks this
  documentElement: fakeEl('html', 'html'),
  body: fakeEl('body', 'body'),
  addEventListener() {},
  getElementById: id => (els[id] ||= fakeEl(id)),
  createElement: tag => fakeEl(undefined, tag),
  createTextNode: t => ({ textContent: t }),
  querySelector: () => fakeEl(),
  querySelectorAll: () => []
};

// ── Mocked chrome.storage + fetch ────────────────────────────────────────────
let store = {};
const calls = [];
let nextResp = null;
const sandbox = {
  console, setTimeout, clearTimeout, AbortController, URL, document, localStorage: memoryStorage(),
  navigator: { clipboard: { writeText: async () => {} } },
  chrome: { storage: { local: {
    get: async k => { const o = {}; (Array.isArray(k) ? k : [k]).forEach(x => { if (x in store) o[x] = structuredClone(store[x]); }); return o; },
    set: async o => { Object.assign(store, structuredClone(o)); }
  } } },
  fetch: async (url, init) => {
    calls.push({ url, init });
    const r = typeof nextResp === 'function' ? nextResp(url, init) : nextResp;
    if (r instanceof Error) throw r;
    return { ok: r.status < 400, status: r.status, text: async () => typeof r.body === 'string' ? r.body : JSON.stringify(r.body) };
  }
};
vm.createContext(sandbox);
// Vendored libraries + preview renderer, loaded the way popup.html loads them.
for (const f of ['vendor/katex.min.js', 'vendor/marked.umd.js', 'preview.js', 'guard.js', 'sheet.js', 'sheet-ui.js']) {
  vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), sandbox, { filename: f });
}
vm.runInContext(
  fs.readFileSync(path.join(EXT, 'providers.js'), 'utf8') + '\n' +
  fs.readFileSync(path.join(EXT, 'popup.js'), 'utf8') +
  '\n;globalThis.__state = state; globalThis.__setTab = t => { activeTab = t; };',
  sandbox
);
const g = s => vm.runInContext(s, sandbox);

// ── Tiny runner ──────────────────────────────────────────────────────────────
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const IMG = { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'go' }] };
const call = (provider, model, msgs) => g('callAI')({ value: 'k', provider, model }, msgs);
const okChat = content => ({ status: 200, body: { choices: [{ message: { content } }] } });

// ── Prompts (review items 1 & 2) ─────────────────────────────────────────────
test('prompts keep LaTeX backslashes intact', () => {
  const all = g('TABLE_STYLE') + g('FORMULA_STYLE');
  assert(!/[\f\v\b]/.test(all), 'prompt contains control characters (e.g. \\f from "\\frac")');
  for (const cmd of ['\\leq', '\\geq', '\\frac{a}{b}', '\\alpha', '\\hline', '\\usepackage', '\\textcolor', '\\begin{tabular}', '\\begin{equation}', '\\begin{cases}']) {
    assert(all.includes(cmd), `missing ${cmd}`);
  }
  assert(!/\\\\(hline|usepackage|begin|textcolor|centering)/.test(all), 'double backslash before a command');
});

test('table prompt uses & for columns and \\\\ for rows', () => {
  const t = g('TABLE_STYLE');
  assert(t.includes('Use & to separate columns and end every row with \\\\'));
  assert(!/rows and columns\./.test(t));
});

// ── Provider detection & key handling ────────────────────────────────────────
test('detectProviderId recognises prefixes', () => {
  const cases = { 'sk-ant-api03-x': 'anthropic', 'sk-proj-x': 'openai', 'sk-abc': 'openai', 'sk-or-v1-x': 'openrouter', 'AIzaX': 'gemini', 'xai-1': 'xai', 'gsk_1': 'groq', 'hf_x': 'huggingface', 'r8_x': 'replicate', 'fw_x': 'fireworks', 'tgp_v1_x': 'together', 'abcdef': null };
  for (const [k, v] of Object.entries(cases)) assert.strictEqual(g('detectProviderId')(k), v, k);
});

test('sanitizeKey cleans pasted keys and rejects bad ones', () => {
  const S = g('sanitizeKey');
  assert.strictEqual(S('  Bearer sk-ant-abcdefghijklmnop\n').value, 'sk-ant-abcdefghijklmnop');
  assert.strictEqual(S('"sk-ant-abcdefghijklmnop"').value, 'sk-ant-abcdefghijklmnop');
  assert(S('sk-ant-abcdefghij”klmnop').error);
  assert(S('short').error);
  assert(S('').error);
});

test('legacy keys are migrated with an explicit provider', async () => {
  store = { apiKeys: [{ id: 'a', name: 'Old', value: 'sk-ant-zzzzzzzzzzzzzzzz' }, { id: 'b', name: 'O2', value: 'sk-proj-zzzzzzzzzzzz' }, { bad: 1 }], activeKeyId: 'gone' };
  const r = await g('loadKeys()');
  assert.deepStrictEqual(r.keys.map(k => k.provider), ['anthropic', 'openai']);
  assert.strictEqual(r.activeId, 'a');
  assert.strictEqual(store.apiKeys.length, 2);
});

// ── Adapters ─────────────────────────────────────────────────────────────────
test('every OpenAI-compatible provider gets the right request shape', async () => {
  for (const p of g('PROVIDERS').filter(p => p.supported && p.format === 'openai')) {
    calls.length = 0; nextResp = okChat('```latex\n\\x\n```');
    assert.strictEqual(await call(p.id, '', p.vision ? [IMG] : [{ role: 'user', content: 'hi' }]), '\\x', p.id);
    const c = calls[0], b = JSON.parse(c.init.body);
    assert.strictEqual(c.url, p.endpoint);
    assert.strictEqual(c.init.headers.Authorization, 'Bearer k');
    assert.strictEqual(b.model, p.model);
    if (p.id === 'openai') assert(b.max_completion_tokens && !b.max_tokens);
    else assert(b.max_tokens && !b.max_completion_tokens);
    assert.strictEqual(b.messages[0].role, 'system', p.id + ': system prompt first');
    assert.match(b.messages[0].content, /<output>/);
    if (p.vision) {
      const iu = b.messages[1].content[0].image_url;
      if (p.imageUrlAsString) assert.strictEqual(typeof iu, 'string');
      else assert(iu.url.startsWith('data:image/png'));
    }
  }
});

test('Anthropic adapter', async () => {
  calls.length = 0; nextResp = { status: 200, body: { content: [{ type: 'text', text: 'A' }] } };
  assert.strictEqual(await call('anthropic', '', [IMG]), 'A');
  assert.strictEqual(calls[0].init.headers['x-api-key'], 'k');
});

test('Gemini adapter sends key in header and honours model override', async () => {
  calls.length = 0; nextResp = { status: 200, body: { candidates: [{ content: { parts: [{ text: 'G' }] } }] } };
  assert.strictEqual(await call('gemini', 'models/gemini-x', [IMG]), 'G');
  assert(calls[0].url.includes('/models/gemini-x:generateContent'));
  assert(!calls[0].url.includes('key='));
  assert.strictEqual(calls[0].init.headers['x-goog-api-key'], 'k');
  nextResp = { status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } };
  await assert.rejects(call('gemini', '', [IMG]), /SAFETY/);
});

test('Replicate adapter polls and supports versioned models', async () => {
  calls.length = 0; let n = 0;
  nextResp = () => ++n === 1
    ? { status: 201, body: { status: 'processing', urls: { get: 'https://api.replicate.com/v1/predictions/p1' } } }
    : { status: 200, body: { status: 'succeeded', output: ['R', '1'] } };
  assert.strictEqual(await call('replicate', '', [IMG]), 'R1');
  assert.strictEqual(calls[0].url, 'https://api.replicate.com/v1/models/anthropic/claude-4-sonnet/predictions');
  assert(JSON.parse(calls[0].init.body).input.image.startsWith('data:image/png'));

  calls.length = 0; nextResp = { status: 201, body: { status: 'succeeded', output: 'V' } };
  await call('replicate', 'owner/m:abc123', [{ role: 'user', content: 't' }]);
  assert.strictEqual(calls[0].url, 'https://api.replicate.com/v1/predictions');
  assert.strictEqual(JSON.parse(calls[0].init.body).version, 'abc123');
});

test('Replicate 422 explains the input-schema mismatch (review item 5)', async () => {
  nextResp = { status: 422, body: { title: 'Input validation failed', detail: '- input: image is not allowed' } };
  await assert.rejects(call('replicate', 'someone/other-model', [IMG]), err => {
    assert.match(err.message, /doesn't accept this extension's inputs/);
    assert.match(err.message, /someone\/other-model/);
    assert.match(err.message, /image is not allowed/);
    return true;
  });
});

// ── Vision guard ─────────────────────────────────────────────────────────────
// No supported provider suggests a text-only model, but the guard still matters
// (e.g. if one is added later), so register one temporarily to exercise it.
function withTextOnlyModel(providerId, fn) {
  const models = g('getProvider')(providerId).models;
  models.push({ id: 'text-only-test-model', label: 'T', vision: false });
  return Promise.resolve(fn()).finally(() => models.pop());
}

test('known text-only model: image conversion blocked, follow-up strips image, unknown model allowed', () =>
  withTextOnlyModel('deepseek', async () => {
    calls.length = 0;
    await assert.rejects(call('deepseek', 'text-only-test-model', [IMG]), /can't read images/);
    assert.strictEqual(calls.length, 0);

    nextResp = okChat('ok');
    await call('deepseek', 'text-only-test-model', [IMG, { role: 'assistant', content: 'x' }, { role: 'user', content: 'more' }]);
    assert(calls[0].init.body.includes('[image omitted]'));

    calls.length = 0; await call('deepseek', 'some-new-model', [IMG]);
    assert.strictEqual(calls.length, 1);
  }));

// ── Error handling ───────────────────────────────────────────────────────────
test('HTTP and network errors are readable', async () => {
  nextResp = { status: 401, body: { error: { message: 'invalid x-api-key' } } };
  await assert.rejects(call('anthropic', '', [IMG]), /rejected the API key.*invalid x-api-key/);
  nextResp = { status: 404, body: { detail: 'nope' } };
  await assert.rejects(call('mistral', '', [IMG]), /could not find model/);
  nextResp = { status: 502, body: '<html>bad gateway</html>' };
  await assert.rejects(call('together', '', [IMG]), /server problems.*bad gateway/);
  nextResp = { status: 200, body: { error: { message: 'upstream' } } };
  await assert.rejects(call('openrouter', '', [IMG]), /upstream/);
  nextResp = okChat('');
  await assert.rejects(call('openai', '', [IMG]), /empty response/);
  nextResp = new TypeError('Failed to fetch');
  await assert.rejects(call('openai', '', [IMG]), /Could not reach/);
  await assert.rejects(call('stability', '', [IMG]), /cannot produce LaTeX/);
});

// ── Chat + history (review items 3 & 4) ──────────────────────────────────────
function seedChat(historyItems, loadId) {
  store = {
    apiKeys: [{ id: 'k1', name: 'K', value: 'sk-proj-zzzzzzzzzzzzzzzz', provider: 'openai', model: '' }],
    activeKeyId: 'k1',
    saved_requests: historyItems
  };
  const item = historyItems.find(i => i.id === loadId);
  const st = g('__state');
  g('__setTab')(item.tab);
  st[item.tab].history = [{ role: 'user', content: 'Previously converted: x' }, { role: 'assistant', content: item.latex }];
  st[item.tab].historyId = item.id;
  st[item.tab].versions = []; st[item.tab].vi = -1;
  els.chatMessages = fakeEl('chatMessages');
  els.status = fakeEl('status');
  return st[item.tab];
}
// A small valid LaTeX table (replies must pass the checks in guard.js).
const TAB = x => `\\begin{tabular}{c}\n${x} \\\\\n\\end{tabular}`;
const ITEMS = () => [
  { id: 3, tab: 'table', latex: 'NEWEST', summary: 'a', time: '' },
  { id: 2, tab: 'table', latex: 'MIDDLE', summary: 'b', time: '' },
  { id: 1, tab: 'formula', latex: 'OLDEST', summary: 'c', time: '' }
];

test('refining an older history item updates that item, not the newest (item 3)', async () => {
  seedChat(ITEMS(), 2);
  els.chatInput = fakeEl('chatInput'); els.chatInput.value = 'make it bold';
  nextResp = okChat(TAB('REFINED'));
  await g('sendChatMessage()');
  const byId = Object.fromEntries(store.saved_requests.map(i => [i.id, i.latex]));
  assert.deepStrictEqual(byId, { 3: 'NEWEST', 2: TAB('REFINED'), 1: 'OLDEST' });
});

test('refining an entry that was pushed out of history changes nothing', async () => {
  const items = ITEMS();
  seedChat(items, 1);
  store.saved_requests = items.filter(i => i.id !== 1); // evicted meanwhile
  els.chatInput = fakeEl('chatInput'); els.chatInput.value = 'tweak';
  nextResp = okChat('REFINED');
  await g('sendChatMessage()');
  assert.deepStrictEqual(store.saved_requests.map(i => i.latex), ['NEWEST', 'MIDDLE']);
});

test('a failed follow-up is rolled back and its text restored (item 4)', async () => {
  const st = seedChat(ITEMS(), 3);
  els.chatInput = fakeEl('chatInput'); els.chatInput.value = 'add a caption';
  nextResp = { status: 500, body: { error: { message: 'boom' } } };
  await g('sendChatMessage()');
  assert.strictEqual(st.history.length, 2, 'failed user message left in history');
  assert.strictEqual(els.chatMessages.children.length, 0, 'bubbles left on screen');
  assert.strictEqual(els.chatInput.value, 'add a caption');
  assert.match(els.status.textContent, /boom/);
  assert.strictEqual(store.saved_requests[0].latex, 'NEWEST');

  // Retry succeeds and history has exactly one copy of the message.
  calls.length = 0; nextResp = okChat(TAB('WITH CAPTION'));
  await g('sendChatMessage()');
  const sent = JSON.parse(calls[0].init.body).messages;
  assert.strictEqual(sent.filter(m => typeof m.content === 'string' && m.content.includes('<request>\nadd a caption\n</request>')).length, 1);
  assert.strictEqual(st.history.length, 4);
  assert.strictEqual(store.saved_requests[0].latex, TAB('WITH CAPTION'));
});

// ── Default models & vision per model ────────────────────────────────────────
test('each provider defaults to its first (small/fast) suggested model', () => {
  for (const p of g('PROVIDERS').filter(p => p.supported)) {
    assert(p.models.length >= 1, p.id + ' has no models');
    assert.strictEqual(p.model, p.models[0].id, p.id);
  }
  assert.strictEqual(g('getProvider')('anthropic').model, 'claude-haiku-5-5');
  assert.strictEqual(g('getProvider')('gemini').model, 'gemini-flash-latest');
  assert.strictEqual(g('getProvider')('mistral').model, 'mistral-small-latest');
});

test('vision is decided per model; unknown models are left to the API', () => {
  const V = g('visionError');
  assert.strictEqual(V({ provider: 'anthropic', model: '' }), null);
  assert.strictEqual(V({ provider: 'anthropic', model: 'claude-opus-5-5' }), null);
  assert.strictEqual(V({ provider: 'deepseek', model: '' }), null);
  assert.strictEqual(V({ provider: 'cohere', model: '' }), null);
  assert.strictEqual(V({ provider: 'mistral', model: 'some/new-model' }), null);
  return withTextOnlyModel('mistral', () => {
    assert.match(V({ provider: 'mistral', model: 'text-only-test-model' }), /can't read images/);
  });
});

test('every supported provider suggests only image-capable models', () => {
  for (const p of g('PROVIDERS').filter(p => p.supported)) {
    for (const m of p.models) assert.strictEqual(m.vision, true, `${p.id}: ${m.id} is text only`);
  }
  for (const id of ['ai21', 'groq', 'stability']) {
    const p = g('getProvider')(id);
    assert.strictEqual(p.supported, false, id);
    assert(p.note, id + ' needs a note explaining why');
  }
});

test('DeepSeek uses deepseek-flash and sends images as image_url objects', async () => {
  calls.length = 0; nextResp = okChat('\\x');
  await call('deepseek', '', [IMG]);
  const b = JSON.parse(calls[0].init.body);
  assert.strictEqual(calls[0].url, 'https://api.deepseek.com/chat/completions');
  assert.strictEqual(b.model, 'deepseek-flash');
  assert.strictEqual(b.messages[1].content[0].type, 'image_url');
  assert(b.messages[1].content[0].image_url.url.startsWith('data:image/png;base64,'));
});

test('Groq/AI21 keys: detected, refused on save with a reason, old saved keys kept and explained', async () => {
  assert.strictEqual(g('detectProviderId')('gsk_abcdefghijklmnop'), 'groq');

  freshForm(); store = { apiKeys: [], activeKeyId: null };
  g('openKeyForm(null)');
  els.newKeyValue.value = 'gsk_abcdefghijklmnopqrstu';
  await g('saveKeyForm()');
  assert.strictEqual(store.apiKeys.length, 0);
  assert.match(els.status.textContent, /Groq is not supported.*vision/);

  // A Groq key saved by an earlier version stays a Groq key (not re-guessed as another provider).
  store = { apiKeys: [{ id: 'g1', name: 'Old Groq', value: 'gsk_abcdefghijklmnopqrstu', provider: 'groq', model: '' }], activeKeyId: 'g1' };
  const r = await g('loadKeys()');
  assert.strictEqual(r.keys[0].provider, 'groq');
  calls.length = 0;
  await assert.rejects(call('groq', '', [IMG]), /Groq is not supported.*Click ✎/);
  await assert.rejects(call('ai21', '', [{ role: 'user', content: 'x' }]), /AI21 Labs is not supported/);
  assert.strictEqual(calls.length, 0);
});

test('saved key with no model uses the provider default in requests', async () => {
  calls.length = 0; nextResp = { status: 200, body: { content: [{ type: 'text', text: 'A' }] } };
  await call('anthropic', '', [IMG]);
  assert.strictEqual(JSON.parse(calls[0].init.body).model, 'claude-haiku-5-5');
  calls.length = 0;
  await call('anthropic', 'claude-opus-5-5', [IMG]);
  assert.strictEqual(JSON.parse(calls[0].init.body).model, 'claude-opus-5-5');
});

// ── Live model list ──────────────────────────────────────────────────────────
test('listModels: OpenAI-compatible list, filtered and sorted', async () => {
  calls.length = 0;
  nextResp = { status: 200, body: { data: [{ id: 'gpt-5.4' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'gpt-5.4-mini' }, { id: 'gpt-5.4' }] } };
  const ids = await g('listModels')(g('getProvider')('openai'), 'k');
  assert.deepStrictEqual([...ids], ['gpt-5.4', 'gpt-5.4-mini']);
  assert.strictEqual(calls[0].url, 'https://api.openai.com/v1/models');
  assert.strictEqual(calls[0].init.headers.Authorization, 'Bearer k');
});

test('listModels: Anthropic, Gemini, Cohere and Together response shapes', async () => {
  calls.length = 0; nextResp = { status: 200, body: { data: [{ id: 'claude-haiku-5-5' }, { id: 'claude-opus-5-5' }] } };
  assert.deepStrictEqual([...await g('listModels')(g('getProvider')('anthropic'), 'k')], ['claude-haiku-5-5', 'claude-opus-5-5']);
  assert.strictEqual(calls[0].init.headers['x-api-key'], 'k');

  calls.length = 0; nextResp = { status: 200, body: { models: [
    { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }] } };
  assert.deepStrictEqual([...await g('listModels')(g('getProvider')('gemini'), 'k')], ['gemini-flash-latest']);
  assert.strictEqual(calls[0].init.headers['x-goog-api-key'], 'k');
  assert(!calls[0].url.includes('key='));

  calls.length = 0; nextResp = { status: 200, body: { models: [{ name: 'command-a-vision-07-2025' }, { name: 'embed-v4.0' }] } };
  assert.deepStrictEqual([...await g('listModels')(g('getProvider')('cohere'), 'k')], ['command-a-vision-07-2025']);
  assert.strictEqual(calls[0].url, 'https://api.cohere.ai/v1/models?endpoint=chat');

  nextResp = { status: 200, body: [{ id: 'meta-llama/A', type: 'chat' }, { id: 'BAAI/bge', type: 'embedding' }, { id: 'flux', type: 'image' }] };
  assert.deepStrictEqual([...await g('listModels')(g('getProvider')('together'), 'k')], ['meta-llama/A']);
});

test('listModels: bad key, missing endpoint, empty list, no list API', async () => {
  nextResp = { status: 401, body: { error: { message: 'Incorrect API key' } } };
  await assert.rejects(g('listModels')(g('getProvider')('openai'), 'k'), /rejected the API key.*Incorrect API key/);
  nextResp = { status: 404, body: {} };
  await assert.rejects(g('listModels')(g('getProvider')('xai'), 'k'), /didn't return a model list/);
  nextResp = { status: 200, body: { data: [{ id: 'text-embedding-3-large' }] } };
  await assert.rejects(g('listModels')(g('getProvider')('openai'), 'k'), /no chat models/);
  await assert.rejects(g('listModels')(g('getProvider')('replicate'), 'k'), /no model-list API/);
});

// ── Add / edit key form ──────────────────────────────────────────────────────
function freshForm() {
  for (const id of ['newKeyProvider', 'newKeyName', 'newKeyValue', 'newKeyModel', 'newKeyModelSelect', 'addKeyForm',
    'toggleAddKey', 'keyFormTitle', 'saveNewKey', 'providerHint', 'modelHint', 'keyFormWarning', 'loadModels',
    'keySelect', 'editKey', 'delKey', 'activeKeyPill', 'activeKeyName', 'status']) els[id] = fakeEl(id, /Select$|Provider$/.test(id) ? 'select' : 'div');
}

test('adding a key with the default model stores model as "" (follows future defaults)', async () => {
  freshForm(); store = { apiKeys: [], activeKeyId: null };
  g('openKeyForm(null)');
  els.newKeyProvider.value = 'anthropic'; g('onFormProviderChanged()');
  els.newKeyValue.value = 'sk-ant-api03-aaaaaaaaaaaaaaaa';
  assert.strictEqual(els.newKeyModelSelect.value, '', 'default should be preselected');
  await g('saveKeyForm()');
  assert.strictEqual(store.apiKeys.length, 1);
  assert.strictEqual(store.apiKeys[0].model, '');
  assert.strictEqual(store.apiKeys[0].provider, 'anthropic');
});

test('adding a key with a bigger suggested model or a custom model', async () => {
  freshForm(); store = { apiKeys: [], activeKeyId: null };
  g('openKeyForm(null)');
  els.newKeyProvider.value = 'anthropic'; g('onFormProviderChanged()');
  els.newKeyValue.value = 'sk-ant-api03-bbbbbbbbbbbbbbbb';
  els.newKeyModelSelect.value = 'claude-opus-5-5';
  await g('saveKeyForm()');
  assert.strictEqual(store.apiKeys[0].model, 'claude-opus-5-5');

  freshForm(); g('openKeyForm(null)');
  els.newKeyProvider.value = 'openai'; g('onFormProviderChanged()');
  els.newKeyValue.value = 'sk-proj-cccccccccccccccc';
  els.newKeyModelSelect.value = '__custom__'; g('onModelSelectChanged()');
  assert.strictEqual(els.newKeyModel.hidden, false);
  els.newKeyModel.value = 'gpt-7-preview';
  await g('saveKeyForm()');
  assert.strictEqual(store.apiKeys[1].model, 'gpt-7-preview');
});

test('editing a key: blank key field keeps the saved key; model and name change in place', async () => {
  freshForm();
  store = { apiKeys: [
    { id: 'k1', name: 'Work', value: 'sk-ant-api03-oldoldoldoldold1', provider: 'anthropic', model: '' },
    { id: 'k2', name: 'Other', value: 'sk-proj-zzzzzzzzzzzzzzzz', provider: 'openai', model: '' }], activeKeyId: 'k1' };
  g('openKeyForm')(store.apiKeys[0]);
  assert.match(els.keyFormTitle.textContent, /Edit "Work"/);
  assert.match(els.newKeyValue.placeholder, /Leave blank to keep/);
  assert.strictEqual(els.newKeyProvider.value, 'anthropic');
  els.newKeyName.value = 'Work (Sonnet)';
  els.newKeyModelSelect.value = 'claude-sonnet-5-5';
  await g('saveKeyForm()');
  assert.deepStrictEqual(store.apiKeys.map(k => k.id), ['k1', 'k2'], 'order/ids preserved, no new entry');
  assert.strictEqual(store.apiKeys[0].value, 'sk-ant-api03-oldoldoldoldold1');
  assert.strictEqual(store.apiKeys[0].model, 'claude-sonnet-5-5');
  assert.strictEqual(store.apiKeys[0].name, 'Work (Sonnet)');
  assert.strictEqual(store.activeKeyId, 'k1');
});

test('editing a key: replace the key value (e.g. after rotating it)', async () => {
  freshForm();
  store = { apiKeys: [{ id: 'k1', name: 'Work', value: 'sk-ant-api03-oldoldoldoldold1', provider: 'anthropic', model: 'claude-opus-5-5' }], activeKeyId: 'k1' };
  g('openKeyForm')(store.apiKeys[0]);
  assert.strictEqual(els.newKeyModelSelect.value, 'claude-opus-5-5', 'saved model preselected');
  els.newKeyValue.value = '  sk-ant-api03-newnewnewnewnew2 ';
  await g('saveKeyForm()');
  assert.strictEqual(store.apiKeys.length, 1);
  assert.strictEqual(store.apiKeys[0].value, 'sk-ant-api03-newnewnewnewnew2');
  assert.strictEqual(store.apiKeys[0].model, 'claude-opus-5-5');
});

test('editing a key whose saved model is no longer suggested shows it as custom', () => {
  freshForm();
  g('openKeyForm')({ id: 'k1', name: 'Old', value: 'sk-proj-zzzzzzzzzzzzzzzz', provider: 'openai', model: 'gpt-4o' });
  assert.strictEqual(els.newKeyModelSelect.value, '__custom__');
  assert.strictEqual(els.newKeyModel.value, 'gpt-4o');
  assert.strictEqual(els.newKeyModel.hidden, false);
});

test('editing cannot create a duplicate of another saved key', async () => {
  freshForm();
  store = { apiKeys: [
    { id: 'k1', name: 'A', value: 'sk-ant-api03-aaaaaaaaaaaaaaaa', provider: 'anthropic', model: '' },
    { id: 'k2', name: 'B', value: 'sk-ant-api03-bbbbbbbbbbbbbbbb', provider: 'anthropic', model: '' }], activeKeyId: 'k1' };
  g('openKeyForm')(store.apiKeys[1]);
  els.newKeyValue.value = 'sk-ant-api03-aaaaaaaaaaaaaaaa';
  await g('saveKeyForm()');
  assert.match(els.status.textContent, /already saved as "A"/);
  assert.strictEqual(store.apiKeys[1].value, 'sk-ant-api03-bbbbbbbbbbbbbbbb');
});

test('loaded models appear in the dropdown and can be chosen', async () => {
  freshForm(); store = { apiKeys: [], activeKeyId: null };
  g('openKeyForm(null)');
  els.newKeyProvider.value = 'openai'; g('onFormProviderChanged()');
  els.newKeyValue.value = 'sk-proj-dddddddddddddddd';
  nextResp = { status: 200, body: { data: [{ id: 'gpt-5.4-mini' }, { id: 'gpt-6-astra' }] } };
  await g('loadLiveModels()');
  assert.match(els.modelHint.textContent, /Key works\. 2 models/);
  const values = els.newKeyModelSelect.querySelectorAll('option').map(o => o.value);
  assert(values.includes('gpt-6-astra'));
  assert.strictEqual(values.filter(v => v === 'gpt-5.4-mini').length, 0, 'default listed once, as ""');
  els.newKeyModelSelect.value = 'gpt-6-astra';
  await g('saveKeyForm()');
  assert.strictEqual(store.apiKeys[0].model, 'gpt-6-astra');
});

// ── LaTeX ⇄ Markdown ─────────────────────────────────────────────────────────
const ANTHROPIC_KEY = { id: 'k1', name: 'K', value: 'sk-ant-api03-zzzzzzzzzzzzzzzz', provider: 'anthropic', model: '' };
const anthropicReply = text => ({ status: 200, body: { content: [{ type: 'text', text }] } });
const lastPrompt = () => {
  const msgs = JSON.parse(calls[calls.length - 1].init.body).messages;
  const c = msgs[msgs.length - 1].content;
  return typeof c === 'string' ? c : c.filter(b => b.type === 'text').map(b => b.text).join('');
};
function freshUI() {
  freshForm();
  for (const id of ['outputCode', 'outputLabel', 'outputSection', 'swapGroup', 'chatMessages', 'chatSection', 'chatInput', 'sendChat',
    'convertTable', 'convertFormula', 'convertText', 'convertInput', 'convertFrom', 'convertTo', 'convertDetect', 'mathInput', 'formatRow',
    'historyList', 'historyEmpty']) els[id] = fakeEl(id);
  store = { apiKeys: [ANTHROPIC_KEY], activeKeyId: 'k1', saved_requests: [] };
  const st = g('__state');
  for (const tab of ['table', 'formula', 'convert']) { st[tab].history = []; st[tab].historyId = null; st[tab].versions = []; st[tab].vi = -1; }
  st.table.base64 = 'AAAA'; st.formula.base64 = null;
  g('setOutputFormat')('latex', { save: false });
  vm.runInContext("convertSource = 'auto'; convertTarget = 'markdown'; convertTargetPinned = false;", sandbox);
  return st;
}
const swapLabels = () => els.swapGroup.children.map(b => b.textContent);

test('prompts for each format ask for the right syntax', () => {
  const md = g('tablePrompt')('markdown'), tex = g('tablePrompt')('latex');
  assert.match(md, /GitHub-Flavored Markdown pipe table/);
  assert.match(md, /Reproduce EVERY cell value/);
  assert(!md.includes('\\begin{tabular}'));
  assert.match(tex, /\\begin\{tabular\}/);
  assert(!tex.includes('pipe table'));
  const fmd = g('formulaTextPrompt')('markdown', 'x squared');
  assert.match(fmd, /\$\$ block/); assert.match(fmd, /\\begin\{aligned\}/); assert.match(fmd, /Description: x squared/);
  const html = g('tablePrompt')('html'), fhtml = g('formulaTextPrompt')('html', 'x squared');
  assert.match(html, /into an HTML table/); assert.match(html, /colspan and rowspan/); assert.match(html, /MathML/);
  assert.match(fhtml, /MathML Core/); assert.match(fhtml, /<math display="block">/);
  assert(!html.includes('pipe table') && !html.includes('\\begin{tabular}'));
  for (const s of [md, tex, fmd, html, fhtml, g('switchFormatPrompt')('table', 'latex', 'markdown'),
    g('textConversionPrompt')('latex', 'markdown', 'x'), g('textConversionPrompt')('html', 'latex', 'x')]) {
    assert(!/[\f\v\b]/.test(s), 'control character in prompt');
    assert(!/\\`/.test(s), 'stray \\` in prompt');
  }
});

test('detectSourceFormat recognises LaTeX and Markdown', () => {
  const D = g('detectSourceFormat');
  assert.strictEqual(D('\\begin{tabular}{cc}\na & b \\\\ \\hline\n\\end{tabular}'), 'latex');
  assert.strictEqual(D('\\begin{equation} E = mc^2 \\end{equation}'), 'latex');
  assert.strictEqual(D('| a | b |\n|:---|---:|\n| 1 | 2 |'), 'markdown');
  assert.strictEqual(D('## Results\n\nSome **bold** text'), 'markdown');
  assert.strictEqual(D('$$\nx^2\n$$'), 'markdown');
  assert.strictEqual(D('<table><tr><th>a</th><td>1</td></tr></table>'), 'html');
  assert.strictEqual(D('<p>Energy: <math><mi>E</mi><mo>=</mo><mi>m</mi><msup><mi>c</mi><mn>2</mn></msup></math></p>'), 'html');
  assert.strictEqual(D('if a < b and c > d'), null, 'comparison signs are not tags');
  assert.strictEqual(D('just some words'), null);
  assert.strictEqual(D(''), null);
});

test('Markdown output: table conversion uses the Markdown prompt and records the format', async () => {
  const st = freshUI();
  g('setOutputFormat')('markdown', { save: false });
  assert.strictEqual(els.convertTable.textContent, 'Convert Table → Markdown');
  calls.length = 0; nextResp = anthropicReply('| a | b |\n|---|---|\n| 1 | 2 |');
  await g('convertTable()');
  assert.match(lastPrompt(), /Convert this table image into a Markdown table/);
  assert.strictEqual(els.outputLabel.textContent, 'Markdown Output');
  assert.deepStrictEqual(swapLabels(), ['⇄ LaTeX', '⇄ HTML']);
  assert.strictEqual(st.table.format, 'markdown');
  assert.strictEqual(store.saved_requests[0].format, 'markdown');
});

// Tables with something besides the table (here a source line) can't be rebuilt
// from the sheet, so ⇄ asks the AI.
const TEX_NOTE = '\\begin{tabular}{cc} a & b \\\\ \\end{tabular}\n\nSource: survey data.';
const MD_NOTE = '| a | b |\n|---|---|\n\nSource: survey data.';
const HTML_NOTE = '<table><tr><td>a</td><td>b</td></tr></table>\n<p>Source: survey data.</p>';

test('⇄ switch asks the AI for tables the sheet cannot rebuild, keeping the conversation', async () => {
  const st = freshUI();
  g('__setTab')('table');
  calls.length = 0; nextResp = anthropicReply(TEX_NOTE);
  await g('convertTable()');
  assert.strictEqual(st.table.format, 'latex');
  assert.deepStrictEqual(swapLabels(), ['⇄ Markdown', '⇄ HTML']);

  nextResp = anthropicReply(MD_NOTE);
  await g('switchOutputFormat')('markdown');
  const body = JSON.parse(calls[calls.length - 1].init.body);
  assert.strictEqual(body.messages.length, 3, 'image turn + LaTeX answer + switch request');
  assert(body.messages.every(m => Object.keys(m).sort().join() === 'content,role'), 'UI-only fields leaked to the API');
  assert.match(lastPrompt(), /Convert your previous LaTeX answer into Markdown/);
  assert.strictEqual(st.table.format, 'markdown');
  assert.strictEqual(els.outputCode.textContent, MD_NOTE);
  assert.strictEqual(els.outputLabel.textContent, 'Markdown Output');
  assert.strictEqual(store.saved_requests[0].format, 'markdown');
  assert.strictEqual(store.saved_requests[0].latex, MD_NOTE);
  assert.strictEqual(st.table.history[2].display, '⇄ Convert to Markdown');

  // On to HTML, then back to LaTeX.
  nextResp = anthropicReply(HTML_NOTE);
  await g('switchOutputFormat')('html');
  assert.match(lastPrompt(), /Convert your previous Markdown answer into HTML/);
  assert.match(lastPrompt(), /colspan and rowspan/);
  assert.strictEqual(st.table.format, 'html');
  assert.strictEqual(els.outputLabel.textContent, 'HTML Output');
  assert.deepStrictEqual(swapLabels(), ['⇄ LaTeX', '⇄ Markdown']);

  nextResp = anthropicReply(TEX_NOTE);
  await g('switchOutputFormat')('latex');
  assert.match(lastPrompt(), /Convert your previous HTML answer into LaTeX/);
  assert.strictEqual(st.table.format, 'latex');
  assert.strictEqual(store.saved_requests[0].format, 'latex');
});

test('a failed ⇄ switch leaves the output and format unchanged', async () => {
  const st = freshUI();
  g('__setTab')('table');
  nextResp = anthropicReply(TEX_NOTE);
  await g('convertTable()');
  nextResp = { status: 500, body: { error: { message: 'boom' } } };
  await g('switchOutputFormat')('html');
  assert.strictEqual(st.table.format, 'latex');
  assert.strictEqual(st.table.history.length, 2);
  assert.strictEqual(els.outputCode.textContent, TEX_NOTE);
  assert.match(els.status.textContent, /boom/);
  assert.deepStrictEqual(swapLabels(), ['⇄ Markdown', '⇄ HTML']);
  assert(els.swapGroup.children.every(b => !b.disabled), 'swap buttons re-enabled');
});

test('Convert tab: pasted LaTeX is detected and converted to Markdown', async () => {
  const st = freshUI();
  g('__setTab')('convert');
  els.convertInput.value = '\\begin{tabular}{cc}\na & b \\\\ \\hline\n\\end{tabular}';
  g('onConvertInputChanged()');
  assert.strictEqual(els.convertTo.value, 'markdown');
  assert.strictEqual(els.convertText.textContent, 'Convert to Markdown');
  assert.match(els.convertDetect.textContent, /Detected LaTeX/);
  calls.length = 0; nextResp = anthropicReply('| a | b |\n|---|---|');
  await g('convertText()');
  const p = lastPrompt();
  assert.match(p, /Convert the following LaTeX into Markdown/);
  assert(p.includes('a & b'), 'pasted text missing from prompt');
  assert.strictEqual(st.convert.format, 'markdown');
  assert.strictEqual(store.saved_requests[0].tab, 'convert');
  assert.strictEqual(store.saved_requests[0].summary, 'LaTeX → Markdown');
});

test('Convert tab: Markdown is detected and converted to LaTeX; a manual choice wins', async () => {
  freshUI();
  g('__setTab')('convert');
  els.convertInput.value = '| a | b |\n|---|---|\n| 1 | 2 |';
  g('onConvertInputChanged()');
  assert.strictEqual(els.convertTo.value, 'latex');
  calls.length = 0; nextResp = anthropicReply('\\begin{tabular}{cc}\\end{tabular}');
  await g('convertText()');
  assert.match(lastPrompt(), /Convert the following Markdown into LaTeX/);

  // User pins the target; typing more text doesn't change it.
  vm.runInContext("convertTarget = 'markdown'; convertTargetPinned = true;", sandbox);
  els.convertInput.value = '| a | b |\n|---|---|';
  g('onConvertInputChanged()');
  assert.strictEqual(els.convertTo.value, 'markdown');
  assert.match(els.convertDetect.textContent, /cleaned up as Markdown/);
  vm.runInContext("convertTargetPinned = false;", sandbox);
});

test('HTML output: table and formula conversions use the HTML prompts', async () => {
  const st = freshUI();
  g('setOutputFormat')('html', { save: false });
  assert.strictEqual(els.convertTable.textContent, 'Convert Table → HTML');
  assert.strictEqual(els.convertFormula.textContent, 'Convert Formula → HTML');
  calls.length = 0; nextResp = anthropicReply('```html\n<table><tr><td>1</td></tr></table>\n```');
  await g('convertTable()');
  assert.match(lastPrompt(), /Convert this table image into an HTML table/);
  assert.strictEqual(els.outputCode.textContent, '<table><tr><td>1</td></tr></table>', 'html fences stripped');
  assert.strictEqual(els.outputLabel.textContent, 'HTML Output');
  assert.strictEqual(st.table.format, 'html');
  assert.strictEqual(store.saved_requests[0].format, 'html');

  els.mathInput.value = 'x squared';
  nextResp = anthropicReply('<math display="block"><msup><mi>x</mi><mn>2</mn></msup></math>');
  await g('convertFormula()');
  assert.match(lastPrompt(), /into clean HTML with MathML/);
  assert.strictEqual(st.formula.format, 'html');
});

test('Convert tab: HTML is detected and defaults to LaTeX; "From" overrides detection', async () => {
  freshUI();
  g('__setTab')('convert');
  els.convertInput.value = '<table><tr><th>a</th></tr><tr><td>1</td></tr></table>';
  g('onConvertInputChanged()');
  assert.match(els.convertDetect.textContent, /Detected HTML/);
  assert.strictEqual(els.convertTo.value, 'latex');
  calls.length = 0; nextResp = anthropicReply('\\begin{tabular}{c}\\end{tabular}');
  await g('convertText()');
  assert.match(lastPrompt(), /Convert the following HTML into LaTeX/);
  assert.strictEqual(store.saved_requests[0].summary, 'HTML → LaTeX');

  // Text that can't be detected: the user says it's Markdown and wants HTML.
  els.convertInput.value = 'E = mc^2 is famous';
  vm.runInContext("convertSource = 'markdown'; convertTarget = 'html'; convertTargetPinned = true;", sandbox);
  g('onConvertInputChanged()');
  assert.strictEqual(els.convertFrom.value, 'markdown');
  assert.strictEqual(els.convertTo.value, 'html');
  await g('convertText()');
  assert.match(lastPrompt(), /Convert the following Markdown into HTML/);
  assert.match(lastPrompt(), /<h2>\/<h3>/);
});

test('Convert tab: plain or mixed text is converted as such', async () => {
  freshUI();
  els.convertInput.value = 'just words';
  g('onConvertInputChanged()');
  assert.match(els.convertDetect.textContent, /Plain text or a mix of formats/);
  nextResp = anthropicReply('<output>just words</output>');
  await g('convertText()');
  assert.match(lastPrompt(), /Convert the following text into Markdown\. It may be plain text, or mix/);
  assert.strictEqual(store.saved_requests[0].summary, 'Text → Markdown');
});

const convertUI = () => {
  const st = freshUI();
  for (const id of ['convertPreview', 'convertPreviewWrap', 'convertImageInput', 'convertDropzone', 'status']) els[id] = fakeEl(id);
  g('__setTab')('convert');
  st.convert.base64 = null;
  return st;
};

test('Convert tab: an image is converted whole, before any text; clearing it goes back to the text', async () => {
  const st = convertUI();
  st.convert.base64 = 'QUJD'; st.convert.mediaType = 'image/jpeg';
  els.convertInput.value = '<p>old text</p>';
  g('onConvertInputChanged()');
  assert.strictEqual(els.convertText.disabled, false);
  assert.strictEqual(els.convertFrom.disabled, true);
  assert.strictEqual(els.convertTo.value, 'markdown', 'the ignored text does not change the target');
  assert.match(els.convertDetect.textContent, /Everything in the image.*Clear the image to convert the text instead/);
  nextResp = anthropicReply('<output>## Title\n\nText with $x^2$.</output><note>A photo was left out.</note>');
  await g('convertText()');
  const content = JSON.parse(calls.at(-1).init.body).messages[0].content;
  assert.deepStrictEqual(content[0].source, { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' });
  assert.match(lastPrompt(), /Convert everything in this image into Markdown/);
  for (const part of [/reading order/, /pipe table/, /\$\$ block/, /Other markup: headings/]) assert.match(lastPrompt(), part);
  assert(!lastPrompt().includes('old text'));
  assert.strictEqual(els.outputCode.textContent, '## Title\n\nText with $x^2$.');
  assert.strictEqual(els.chatMessages.children.length, 1, 'the note is shown');
  assert.strictEqual(store.saved_requests[0].summary, 'Image → Markdown');
  for (const f of ['latex', 'markdown', 'html']) assert(!/[\f\v\b]/.test(g('mixedImagePrompt')(f)), 'control character in prompt');

  g('clearImage')('convert');
  assert.strictEqual(els.convertFrom.disabled, false);
  assert.match(els.convertDetect.textContent, /Detected HTML/);
});

test('images: cut-off parts are to be left out, and the note about them is shown', async () => {
  for (const f of ['latex', 'markdown', 'html']) {
    for (const p of [g('tablePrompt')(f), g('formulaImagePrompt')(f, ''), g('mixedImagePrompt')(f)]) {
      assert.strictEqual(p.split('Leave out anything cut off by an edge').length, 2);
      assert(!/[\f\v\b]/.test(p), 'control character in prompt');
    }
    assert(!/cut off by an edge/.test(g('formulaTextPrompt')(f, 'x') + g('textConversionPrompt')('latex', f, 'x')), 'image rule only');
  }
  const st = freshUI();
  g('__setTab')('table');
  nextResp = anthropicReply('<output>\\begin{tabular}{c}a\\end{tabular}</output><note>Left out the last row.</note>');
  await g('convertTable()');
  assert.strictEqual(els.chatMessages.children.length, 1);
  st.table.base64 = null; st.formula.base64 = 'QUJD';
  g('__setTab')('formula');
  nextResp = anthropicReply('<output>$x$</output><note>Left out the second formula.</note>');
  await g('convertFormula()');
  assert.strictEqual(els.chatMessages.children.length, 1);
  st.formula.base64 = null;
});

test('Convert tab: a reply cut off by the length limit is an error, not a result', async () => {
  const st = convertUI();
  st.convert.base64 = 'QUJD';
  calls.length = 0; nextResp = anthropicReply('<output>Half a pa');
  await g('convertText()');
  assert.match(els.status.textContent, /cut off/);
  assert.strictEqual(calls.length, 1, 'no pointless retry');
  assert.strictEqual(store.saved_requests.length, 0);
  st.convert.base64 = null;
});

test('output format choice is saved and restored', async () => {
  freshUI();
  g('setOutputFormat')('markdown');
  assert.strictEqual(store.saved_outputFormat, 'markdown');
  g('setOutputFormat')('latex', { save: false });
  await g('restorePersistedInputs()');
  assert.strictEqual(g('outputFormat'), 'markdown');
  g('setOutputFormat')('bogus');
  assert.strictEqual(g('outputFormat'), 'markdown', 'invalid format ignored');
  g('setOutputFormat')('latex');
});

test('only one follow-up runs at a time', async () => {
  const st = freshUI();
  g('__setTab')('table');
  nextResp = anthropicReply(TEX_NOTE);   // not a pure table, so ⇄ goes to the AI
  await g('convertTable()');
  let release;
  nextResp = () => ({ status: 200, body: { content: [{ type: 'text', text: MD_NOTE } ] } });
  const origFetch = sandbox.fetch;
  sandbox.fetch = (url, init) => new Promise(r => { release = () => r(origFetch(url, init)); });
  const first = g('switchOutputFormat')('markdown');
  await new Promise(r => setTimeout(r, 0));
  els.chatInput.value = 'make it bold';
  await g('sendChatMessage()');
  assert.match(els.status.textContent, /wait for the current reply/);
  assert.strictEqual(els.chatInput.value, 'make it bold', 'text returned for retry');
  release(); await first;
  sandbox.fetch = origFetch;
  assert.strictEqual(st.table.history.length, 4);
  assert.strictEqual(st.table.format, 'markdown');
});

// ── Follow-up guardrails: object only, checked, retried, undoable ───────────
const T2 = String.raw`\begin{tabular}{rc}
\toprule
 & 5sec \\
\midrule
Sedentary & $\leq 305$ \\
Vigorously Active & $> 1969$ \\
\bottomrule
\end{tabular}`;
const T3 = T2.replace('\\bottomrule', 'New Row & -- \\\\\n\\bottomrule');
const bodyOf = i => JSON.parse(calls[i].init.body);
async function startTable(output = T2) {
  const st = freshUI();
  for (const id of ['undoBtn', 'redoBtn', 'outputBadge', 'status']) els[id] = fakeEl(id);
  g('__setTab')('table');
  nextResp = anthropicReply(output);
  await g('convertTable()');
  calls.length = 0;
  return st;
}
const follow = async (text, ...replies) => {
  let i = 0;
  nextResp = () => anthropicReply(replies[Math.min(i++, replies.length - 1)]);
  els.chatInput.value = text;
  await g('sendChatMessage()');
};
const bubbles = () => els.chatMessages.children.map(c => c._html || '');

test('every request carries the system prompt (Anthropic, Gemini, Gemma, Replicate)', async () => {
  calls.length = 0; nextResp = anthropicReply('x');
  await call('anthropic', '', [IMG]);
  assert.match(bodyOf(0).system, /only the requested object/);
  calls.length = 0; nextResp = { status: 200, body: { candidates: [{ content: { parts: [{ text: 'G' }] } }] } };
  await call('gemini', 'gemini-x', [IMG]);
  assert.match(bodyOf(0).systemInstruction.parts[0].text, /<output>/);
  calls.length = 0;
  await call('gemini', 'gemma-3-27b-it', [IMG]);
  assert.strictEqual(bodyOf(0).systemInstruction, undefined, 'Gemma: no systemInstruction');
  assert.match(bodyOf(0).contents[0].parts[0].text, /<output>/, 'Gemma: rules in the first turn');
});

test('first conversion asks for <output> tags and strips a chatty reply', async () => {
  const st = await startTable(`Here's the table:\n\n\`\`\`latex\n${T2}\n\`\`\`\n\nLet me know!`);
  assert.strictEqual(els.outputCode.textContent, T2);
  assert.strictEqual(st.table.history[1].content, T2, 'history holds the clean object');
  assert.deepStrictEqual([...st.table.versions.map(v => v.output)], [T2]);
});

test('the bug report: a chatty follow-up reply only puts the table in the output', async () => {
  const st = await startTable();
  await follow('add an additional row', `Here's the table with a new row added after "Vigorously Active." The row contains placeholder entries:\n\n\`\`\`latex\n${T3}\n\`\`\`\n\nIf you meant a different kind of row, tell me the label and the values.`);
  assert.strictEqual(calls.length, 1, 'clean extraction needs no retry');
  assert.strictEqual(els.outputCode.textContent, T3);
  assert.strictEqual(st.table.history[3].content, T3);
  // Sent wrapped, with the rules and the tag protocol.
  const sent = lastPrompt();
  assert.match(sent, /<request>\nadd an additional row\n<\/request>/);
  assert.match(sent, /Change only what the request asks for/);
  assert.match(sent, /inside <output><\/output>/);
  // Chat bubble: summary + the model's note, not the code; Copy copies the table.
  const b = bubbles();
  assert.match(b[1], /Updated · \+1 row/);
  assert.match(b[1], /placeholder entries/);
  assert(!b[1].includes('\\begin{tabular}'), 'bubble does not repeat the code');
  assert.match(els.outputBadge.textContent, /\+1 row/);
  assert.strictEqual(st.table.versions.length, 2);
});

test('an unusable reply is retried once with what was wrong', async () => {
  const st = await startTable();
  await follow('add a row', 'Sure, I can add a row. Which values should it have?', `<output>\n${T3}\n</output>`);
  assert.strictEqual(calls.length, 2);
  const retry = bodyOf(1).messages;
  assert.match(retry[retry.length - 1].content, /can't be used: .*Reply again/);
  assert.strictEqual(retry[retry.length - 2].role, 'assistant', 'the bad reply is shown to the model');
  assert.strictEqual(els.outputCode.textContent, T3);
  assert.strictEqual(st.table.history.length, 4, 'the retry exchange is not kept in history');
});

test('when the retry also fails, the result is kept and nothing is saved', async () => {
  const st = await startTable();
  store.saved_requests[0].latex = T2;
  await follow('add a row', 'Sure! What should the row contain?');
  assert.strictEqual(calls.length, 2);
  assert.strictEqual(els.outputCode.textContent, T2, 'output unchanged');
  assert.strictEqual(st.table.history.length, 2, 'history unchanged');
  assert.strictEqual(st.table.versions.length, 1);
  assert.strictEqual(store.saved_requests[0].latex, T2);
  assert.match(els.status.textContent, /couldn't be used.*kept/);
  assert.match(bubbles()[1], /Not applied/);
  assert.match(bubbles()[1], /What should the row contain/);
});

test('a question is answered in a note and the table is left alone', async () => {
  const st = await startTable();
  await follow('what does \\midrule do?', '<note>It draws the thinner rule between the header and the body.</note>');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(els.outputCode.textContent, T2);
  assert.match(bubbles()[1], /No change[\s\S]*thinner rule/);
  assert.strictEqual(st.table.versions.length, 1, 'no new version');
});

test('content dropped without being asked is flagged (and kept undoable)', async () => {
  const st = await startTable();
  await follow('make the header bold', `<output>\n${T2.replace(/Sedentary.*\n/, '').replace('5sec', '\\textbf{5sec}')}\n</output>`);
  assert.match(els.status.textContent, /sedentary, 305 from the previous version are missing.*undo/i);
  assert.match(bubbles()[1], /Check this/);
  assert.strictEqual(st.table.versions.length, 2);
  // Asked-for removals are not flagged.
  await follow('remove the Vigorously Active row', `<output>\n${T2.replace(/Sedentary.*\n/, '').replace(/Vigorously.*\n/, '')}\n</output>`);
  assert.strictEqual(els.status.className, 'status', 'no warning shown');
});

test('Undo/Redo move through versions, and the next edit starts from the shown one', async () => {
  const st = await startTable();
  assert.strictEqual(els.undoBtn.disabled, true);
  await follow('add a row', `<output>\n${T3}\n</output>`);
  assert.strictEqual(els.undoBtn.disabled, false);
  assert.strictEqual(els.redoBtn.disabled, true);

  g('stepVersion')(-1);
  assert.strictEqual(els.outputCode.textContent, T2);
  assert.strictEqual(els.redoBtn.disabled, false);
  assert.match(els.outputBadge.textContent, /Undone · version 1 of 2/);
  await new Promise(r => setTimeout(r, 0));
  assert.strictEqual(store.saved_requests[0].latex, T2, 'saved entry follows Undo');
  g('stepVersion')(+1);
  assert.strictEqual(els.outputCode.textContent, T3);
  g('stepVersion')(-1);

  // Edit after Undo: the model is told which version to edit; the redo branch is dropped.
  calls.length = 0;
  await follow('add a caption', `<output>\n\\begin{table}\n\\caption{C}\n${T2}\n\\end{table}\n</output>`);
  const sent = lastPrompt();
  assert.match(sent, /went back to this version[\s\S]*<current>\n\\begin\{tabular\}[\s\S]*Sedentary[\s\S]*<\/current>/);
  assert(!sent.split('<current>')[1].split('</current>')[0].includes('New Row'), 'current = the undone version');
  assert.strictEqual(st.table.versions.length, 2, 'redo branch replaced');
  assert.match(els.outputCode.textContent, /\\caption\{C\}/);
  assert.strictEqual(els.redoBtn.disabled, true);
});

test('⇄ on a table converts locally, as a version, with no request', async () => {
  const st = await startTable();
  await g('switchOutputFormat')('html');
  assert.strictEqual(calls.length, 0, 'no API call');
  const html = els.outputCode.textContent;
  assert.match(html, /^<table style="border-collapse: collapse">/);
  assert.match(html, /<td[^>]*>Sedentary<\/td><td[^>]*><math><mrow><mo>≤<\/mo><mn>305<\/mn><\/mrow><\/math><\/td>/);
  assert.match(html, /<th scope="col"[^>]*>5sec<\/th>/);
  assert.strictEqual(st.table.format, 'html');
  assert.match(bubbles()[1], /Converted to HTML \(locally/);
  assert.deepStrictEqual([...st.table.versions.map(v => v.format)], ['latex', 'html']);
  g('stepVersion')(-1);
  assert.strictEqual(st.table.format, 'latex');
  assert.strictEqual(els.outputCode.textContent, T2);
});

// ── Sheet view (editable table) ─────────────────────────────────────────────
const SHEET = () => g('SHEET_API');
function sheetUI() {
  const st = freshUI();
  for (const id of ['undoBtn', 'redoBtn', 'outputBadge', 'status', 'outputSheet', 'outputPreview', 'viewSwitch']) els[id] = fakeEl(id);
  return st;
}

test('Sheet view is offered only for a result that is a single table, on the Table tab', async () => {
  const st = sheetUI();
  g('__setTab')('table');
  nextResp = anthropicReply(T2);
  await g('convertTable()');
  assert.strictEqual(g('sheetAvailable()'), true);
  g('setOutputView')('sheet');
  assert.strictEqual(els.outputSheet.hidden, false);
  assert.strictEqual(els.outputCode.hidden, true);
  assert(st.table.versions[0].model, 'model kept with the version');
  assert.strictEqual(els.outputCode.textContent, T2, 'opening the sheet does not rewrite the code');

  // Not a single table: the code is shown instead (the choice is kept).
  nextResp = anthropicReply(TEX_NOTE);
  await g('convertTable()');
  assert.strictEqual(g('sheetAvailable()'), false);
  assert.strictEqual(els.outputSheet.hidden, true);
  assert.strictEqual(els.outputCode.hidden, false);
  assert.strictEqual(g('outputView'), 'sheet');
  g('setOutputView')('code', { save: false });
});

test('an edit in the sheet rewrites the code, becomes a version and updates the saved entry', async () => {
  const st = sheetUI();
  g('__setTab')('table');
  nextResp = anthropicReply(T2);
  await g('convertTable()');
  calls.length = 0;
  const m = g('currentSheetModel()');
  const edited = SHEET().setCellText(SHEET().insertRow(m, 2), 2, 0, 'Light');
  g('onSheetEdit')(edited, 'Inserted a row');
  assert.strictEqual(calls.length, 0, 'no API call');
  assert.match(els.outputCode.textContent, /Sedentary & \$\\leq 305\$ \\\\\nLight &  \\\\\nVigorously/);
  assert.strictEqual(st.table.versions.length, 2);
  assert.strictEqual(els.outputBadge.textContent, 'Inserted a row');
  await new Promise(r => setTimeout(r, 0));
  assert.strictEqual(store.saved_requests[0].latex, els.outputCode.textContent);
  // Undo goes back to the AI's code exactly.
  g('stepVersion')(-1);
  assert.strictEqual(els.outputCode.textContent, T2);
  // The next AI follow-up edits the version on screen (after Undo: the AI's own).
  g('stepVersion')(+1);
  calls.length = 0;
  nextResp = anthropicReply(`<output>\n${els.outputCode.textContent.replace('Light', 'Light Activity')}\n</output>`);
  els.chatInput.value = 'rename Light';
  await g('sendChatMessage()');
  assert.match(lastPrompt(), /<current>[\s\S]*Light &/, 'the sheet edit is sent as the current version');
});

test('⇄ from the sheet keeps edits and converts in every direction locally', async () => {
  const st = sheetUI();
  g('__setTab')('table');
  nextResp = anthropicReply(T2);
  await g('convertTable()');
  g('onSheetEdit')(SHEET().toggleFlag(g('currentSheetModel()'), { r0: 1, c0: 0, r1: 1, c1: 0 }, 'bold'), 'Bold');
  calls.length = 0;
  await g('switchOutputFormat')('markdown');
  assert.match(els.outputCode.textContent, /\| \*\*Sedentary\*\* \| \$\\leq 305\$ \|/);
  await g('switchOutputFormat')('html');
  assert.match(els.outputCode.textContent, /<strong>Sedentary<\/strong>/);
  await g('switchOutputFormat')('latex');
  assert.match(els.outputCode.textContent, /\\textbf\{Sedentary\}/);
  assert.strictEqual(calls.length, 0);
  assert.deepStrictEqual([...st.table.versions.map(v => v.format)], ['latex', 'latex', 'markdown', 'html', 'latex']);
});

test('start an empty sheet / import a CSV: a result with a conversation and a Recent Requests entry', async () => {
  const st = sheetUI();
  g('__setTab')('table');
  g('setOutputFormat')('markdown', { save: false });
  await g('startSheetResult')(SHEET().emptyModel(2, 2), 'empty sheet');
  assert.strictEqual(els.outputCode.textContent, '|  |  |\n| :--- | :--- |\n|  |  |');
  assert.strictEqual(st.table.format, 'markdown');
  assert.strictEqual(st.table.history.length, 2);
  assert.strictEqual(store.saved_requests[0].summary, 'empty sheet');
  assert.strictEqual(g('outputView'), 'sheet');
  assert.strictEqual(els.outputSheet.hidden, false);

  await g('importSheetFile')({ name: 'scores.csv', type: 'text/csv', text: async () => 'Name,Score\nAda,9\n' });
  assert.strictEqual(els.outputCode.textContent, '| Name | Score |\n| :--- | ---: |\n| Ada | 9 |');
  assert.strictEqual(store.saved_requests[0].summary, 'scores.csv');
  await g('importSheetFile')({ name: 'bad.xlsx', type: '', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
  assert.match(els.status.textContent, /Couldn't open bad\.xlsx/);
  g('setOutputFormat')('latex', { save: false });
  g('setOutputView')('code', { save: false });
});

test('pasting cells from Excel/Sheets on the Table tab starts a sheet; an image still goes to the dropzone', async () => {
  sheetUI();
  g('__setTab')('table');
  g('setOutputFormat')('html', { save: false });
  let prevented = false;
  const clip = (types, files = []) => ({ getData: t => types[t] || '', items: files });
  g('handleGlobalPaste')({ clipboardData: clip({ 'text/plain': 'a\tb\n1\t2' }), preventDefault: () => { prevented = true; } });
  await new Promise(r => setTimeout(r, 0));
  assert(prevented);
  assert.match(els.outputCode.textContent, /^<table style="border-collapse: collapse">[\s\S]*<th scope="col"[^>]*>a<\/th>[\s\S]*<td[^>]*>1<\/td>/);
  assert.strictEqual(store.saved_requests[0].summary, 'pasted cells');
  // Google Sheets: an HTML table (bold kept).
  g('handleGlobalPaste')({ clipboardData: clip({ 'text/html': '<table><tr><td>Name</td><td>Score</td></tr><tr><td><b>X</b></td><td>2</td></tr></table>', 'text/plain': 'Name\tScore\nX\t2' }), preventDefault() {} });
  await new Promise(r => setTimeout(r, 0));
  assert.match(els.outputCode.textContent, /<strong>X<\/strong>/);
  // Plain prose is not cells.
  assert.strictEqual(g('clipboardHasCells')(clip({ 'text/plain': 'just some words' })), false);
  g('setOutputFormat')('latex', { save: false });
  g('setOutputView')('code', { save: false });
});

test('lines set in the sheet survive ⇄ through Markdown (which cannot show them)', async () => {
  sheetUI();
  g('__setTab')('table');
  nextResp = anthropicReply(T2);
  await g('convertTable()');
  const m = g('currentSheetModel()');
  g('onSheetEdit')(SHEET().setEdges(m, SHEET().edgeLine(m, 'v:0:1'), 1), 'Lines');
  assert.match(els.outputCode.textContent, /\\begin\{tabular\}\{r\|c\}/);
  calls.length = 0;
  await g('switchOutputFormat')('markdown');
  assert(!/\|\|/.test(els.outputCode.textContent));
  await g('switchOutputFormat')('latex');
  assert.match(els.outputCode.textContent, /\\begin\{tabular\}\{r\|c\}/, 'the line comes back from the kept model');
  assert.strictEqual(calls.length, 0);
});

test('a spreadsheet file in the Table dropzone: every table, stacked; a tab per table in the Sheet view', async () => {
  const st = sheetUI();
  g('__setTab')('table');
  g('setOutputFormat')('markdown', { save: false });
  assert.strictEqual(g('isSpreadsheetFile')({ name: 'Book.XLSX', type: '' }), true);
  assert.strictEqual(g('isSpreadsheetFile')({ name: 'shot.png', type: 'image/png' }), false);
  const csv = 'Sales,,,\nRegion,Q1,,Item,Units\nNorth,10,,Tea,5\nNote: draft,,,\n';
  await g('importSheetFile')({ name: 'report.csv', type: 'text/csv', text: async () => csv });
  assert.strictEqual(els.outputCode.textContent, '| Region | Q1 |\n| :--- | ---: |\n| North | 10 |\n\n| Item | Units |\n| :--- | ---: |\n| Tea | 5 |');
  assert.strictEqual(store.saved_requests[0].summary, 'report.csv · 2 tables');
  assert.strictEqual(g('currentSheetModels()').length, 2);
  // Editing table 2 rewrites only its part of the code.
  g('eval')('sheetIndex = 1');
  const t2 = g('currentSheetModel()');
  g('onSheetEdit')(SHEET().setCellText(t2, 1, 0, 'Milk'), 'Edited A2');
  assert.match(els.outputCode.textContent, /\| North \| 10 \|\n\n\| Item \| Units \|\n\| :--- \| ---: \|\n\| Milk \| 5 \|$/);
  assert.strictEqual(els.outputBadge.textContent, 'Table 2: Edited A2');
  // ⇄ converts every table locally.
  calls.length = 0;
  await g('switchOutputFormat')('latex');
  assert.strictEqual((els.outputCode.textContent.match(/\\begin\{tabular\}/g) || []).length, 2);
  assert.match(els.outputCode.textContent, /Milk & 5/);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(st.table.versions.length, 3);
  // Old formats and files with no table.
  await g('importSheetFile')({ name: 'old.xls', type: 'application/vnd.ms-excel', arrayBuffer: async () => new ArrayBuffer(4) });
  assert.match(els.status.textContent, /Couldn't open old\.xls: .*Save it as \.xlsx or \.csv/);
  await g('importSheetFile')({ name: 'list.csv', type: 'text/csv', text: async () => 'just one line\n' });
  assert.match(els.status.textContent, /no table found/);
  g('setOutputFormat')('latex', { save: false });
  g('setOutputView')('code', { save: false });
});

test('an AI result with several tables also opens in the Sheet view', async () => {
  sheetUI();
  g('__setTab')('table');
  nextResp = anthropicReply(`<output>\n${T2}\n\n${T2.replace('Sedentary', 'Resting')}\n</output>`);
  await g('convertTable()');
  assert.strictEqual(g('currentSheetModels()').length, 2);
  assert.strictEqual(g('sheetAvailable()'), true);
});

test('the session keeps the sheet versions and their models', async () => {
  const st = sheetUI();
  for (const id of ['tablePreview', 'tablePreviewWrap', 'formulaPreview', 'formulaPreviewWrap']) els[id] = fakeEl(id);
  g('__setTab')('table');
  nextResp = anthropicReply(T2);
  await g('convertTable()');
  g('onSheetEdit')(SHEET().setCellText(g('currentSheetModel()'), 1, 0, 'Resting'), 'Edited A2');
  const snap = JSON.parse(JSON.stringify(g('sessionSnapshot()')));
  st.table.versions = []; st.table.vi = -1; st.table.history = [];
  assert.strictEqual(g('applySession')(snap), true);
  assert.strictEqual(st.table.versions.length, 2);
  assert.strictEqual(st.table.versions[1].model[0].rows[1].cells[0].text, 'Resting');
  assert.match(els.outputCode.textContent, /Resting & /);
});

// ── Math operators (≤ ≥ ≠) ───────────────────────────────────────────────────
test('prompts tell every format to turn <=, >=, != into real symbols', () => {
  const html = g('tablePrompt')('html');
  assert.match(html, /<math><mo>≤<\/mo><mn>305<\/mn><\/math>/);
  assert.match(html, /<mo stretchy="false">\(<\/mo><mn>305<\/mn>/);
  assert.match(html, /NEVER write <=, >=/);
  assert.match(html, /exactly the cells LaTeX would wrap in \$ \$/);
  assert(!/Simple symbols and ranges can be plain text/.test(html), 'old loose rule removed');
  assert.match(g('tablePrompt')('markdown'), /<= → \\leq/);
  assert.match(g('tablePrompt')('latex'), /write <= as \\leq/);
  assert.match(g('formulaTextPrompt')('html', 'x'), /never <=, >=/);
  assert.match(g('formulaTextPrompt')('markdown', 'x'), /Write <= as \\leq/);
  assert.match(g('formulaTextPrompt')('latex', 'x'), /Write <= as \\leq/);
});

test('fixMathOperators: HTML text and MathML', () => {
  const F = s => g('fixMathOperators')(s, 'html');
  assert.strictEqual(F('<td>&lt;= 305</td><td>&gt;= 7</td>'), '<td>≤ 305</td><td>≥ 7</td>');
  assert.strictEqual(F('<td><= 1830</td><td>a >= b</td><td>x != y</td>'), '<td>≤ 1830</td><td>a ≥ b</td><td>x ≠ y</td>');
  assert.strictEqual(F('<math><mo>&lt;=</mo><mn>305</mn></math>'), '<math><mo>≤</mo><mn>305</mn></math>');
  // A tag followed by text starting with "=" is left alone; attributes are untouched.
  assert.strictEqual(F('<td>=5</td><td style="a!=b">>= 9</td>'), '<td>=5</td><td style="a!=b">≥ 9</td>');
  assert.strictEqual(F('<td>&gt; 1969</td><td>(305, 817]</td>'), '<td>&gt; 1969</td><td>(305, 817]</td>');
});

test('fixMathOperators: Markdown and LaTeX, inside math only', () => {
  const F = (s, f) => g('fixMathOperators')(s, f);
  assert.strictEqual(F('| Sedentary | $<= 305$ | $(305, 817]$ |', 'markdown'), '| Sedentary | $\\leq 305$ | $(305, 817]$ |');
  assert.strictEqual(F('$$\nx >= 0, y != 1\n$$', 'markdown'), '$$\nx \\geq 0, y \\neq 1\n$$');
  assert.strictEqual(F('Sedentary & $<=305$ & $\\leq 1830$ \\\\', 'latex'), 'Sedentary & $\\leq 305$ & $\\leq 1830$ \\\\');
  assert.strictEqual(F('plain <= text outside math', 'markdown'), 'plain <= text outside math');
  assert.strictEqual(F('$a <= b$', 'markdown'), '$a \\leq b$');
});

test('conversions apply the operator fix to the model output', async () => {
  freshUI();
  g('setOutputFormat')('html', { save: false });
  nextResp = anthropicReply('<table><tr><td>Sedentary</td><td>&lt;= 305</td></tr></table>');
  await g('convertTable()');
  assert.strictEqual(els.outputCode.textContent, '<table><tr><td>Sedentary</td><td>≤ 305</td></tr></table>');
  assert.strictEqual(store.saved_requests[0].latex, els.outputCode.textContent);

  // AI follow-ups (⇄ for a result that isn't only a table) are fixed too, in the new format.
  nextResp = anthropicReply('<table><tr><td>Sedentary</td><td>305</td></tr></table>\n<p>Source: survey.</p>');
  await g('convertTable()');
  nextResp = anthropicReply('| Sedentary | $<= 305$ |\n|---|---|\n\nSource: survey.');
  await g('switchOutputFormat')('markdown');
  assert.strictEqual(els.outputCode.textContent, '| Sedentary | $\\leq 305$ |\n|---|---|\n\nSource: survey.');
});

// ── Preview (rendered output) ────────────────────────────────────────────────
const USER_TABLE = String.raw`\begin{table}[h!]
\centering
% Add \usepackage[dvipsnames]{xcolor} to the preamble
\begin{tabular}{|r|c|c|}
\hline
 & \textbf{5sec} & \textbf{30sec} \\
\hline
\textbf{Sedentary} & $\leq 305$ & $\leq 1830$ \\
\hline
\cellcolor{yellow}\textbf{Moderately Active} & $(817, 1969]$ & \textcolor{ForestGreen}{$(4902, 11814]$} \\
\hline
\textbf{Vigorously Active} & $> 1969$ & \textcolor[HTML]{FF0000}{$> 11814$} \\
\hline
\end{tabular}
\caption{Activity Level Thresholds by Time Window}
\end{table}`;
const P = (c, f) => g('renderPreviewBody')(c, f);

test('preview: LaTeX table renders as an HTML table with MathML and styles', () => {
  const h = P(USER_TABLE, 'latex');
  assert.strictEqual((h.match(/<table/g) || []).length, 1);
  assert.strictEqual((h.match(/<tr/g) || []).length, 4);
  assert.match(h, /<caption>Activity Level Thresholds by Time Window<\/caption>/);
  assert.match(h, /<strong>Sedentary<\/strong>/);
  assert.match(h, /<math[^>]*>[\s\S]*?<mo>≤<\/mo>[\s\S]*?<mn>305<\/mn>/);
  assert.match(h, /background:#ffff00/, 'cellcolor');
  assert.match(h, /color:#228b22/, 'dvipsnames ForestGreen');
  assert.match(h, /color:#FF0000/, '[HTML] color');
  assert.match(h, /text-align:right/, 'column spec r');
  assert.match(h, /border-left:1px solid/); assert.match(h, /border-top:1px solid/); assert.match(h, /border-bottom:1px solid/);
  const text = h.replace(/<math[\s\S]*?<\/math>/g, '').replace(/<[^>]+>/g, '');
  assert(!/\\[a-zA-Z]/.test(text), 'no raw LaTeX commands left: ' + text.match(/\\[a-zA-Z]+/g));
  assert(!/preamble/.test(text), 'comments removed');
});

test('preview: \\multicolumn and \\multirow become colspan/rowspan', () => {
  const h = P(String.raw`\begin{tabular}{|c|c|c|c|}\hline
\multicolumn{2}{|c|}{\multirow{2}{*}{merged}} & a & b \\ \cline{3-4}
\multicolumn{2}{|c|}{} & c & d \\ \hline
x & \multicolumn{3}{r|}{wide} \\ \hline
\end{tabular}`, 'latex');
  assert.match(h, /<td colspan="2" rowspan="2"[^>]*>merged<\/td><td[^>]*>a<\/td><td[^>]*>b<\/td>/);
  assert.match(h, /<tr><td[^>]*>c<\/td><td[^>]*>d<\/td><\/tr>/, 'placeholder under multirow is skipped');
  assert.match(h, /<td[^>]*>x<\/td><td colspan="3" style="text-align:right/);
});

test('preview: LaTeX equations, align, sections and lists', () => {
  const h = P(String.raw`\section{Results}
Energy is $E = mc^2$ and \emph{important}.

\begin{align}
f(x) &= x^2 \label{eq:1} \\
     &= \frac{a}{b} \nonumber
\end{align}
\begin{itemize}\item one \item two\end{itemize}`, 'latex');
  assert.match(h, /<h2>Results<\/h2>/);
  assert.match(h, /<p>Energy is <span class="katex"><math/);
  assert.match(h, /<em>important<\/em>/);
  assert.match(h, /<div class="math-display">[\s\S]*display="block"[\s\S]*<mfrac>/);
  assert(!/eq:1/.test(h.replace(/<annotation[\s\S]*?<\/annotation>/g, '')), '\\label removed');
  assert.match(h, /<ul><li>\s*<p>one<\/p>\s*<\/li><li>\s*<p>two<\/p>\s*<\/li><\/ul>|<ul><li>[\s\S]*one[\s\S]*<\/li><li>[\s\S]*two[\s\S]*<\/li><\/ul>/);
});

test('preview: Markdown tables and math (incl. | inside math, code spans, money)', () => {
  const h = P('**Table 1**\n\n| | 5sec |\n|:---|:---:|\n| **Sedentary** | $\\leq 305$ |\n| Abs | $|x| \\leq 2$ |\n\nCode `$x$` and prices $5 and $10.\n\n$$\\sum_{k=1}^n k$$', 'markdown');
  assert.match(h, /<table>/);
  assert.strictEqual((h.match(/<tr>/g) || []).length, 3, 'pipes inside math did not split cells');
  assert.match(h, /<td align="center"><span class="katex"><math[\s\S]*?<mo>≤<\/mo>/);
  assert.match(h, /<code>\$x\$<\/code>/);
  assert.match(h, /prices \$5 and \$10/);
  assert.match(h, /<div class="math-display">[\s\S]*<munderover>|<div class="math-display">[\s\S]*<msubsup>/);
});

test('preview: HTML is passed through; bad input never throws', () => {
  const html = '<table><tr><td><math><mo>≤</mo><mn>305</mn></math></td></tr></table>';
  assert.strictEqual(P(html, 'html'), html);
  for (const [c, f] of [['\\begin{tabular}{', 'latex'], ['$\\frac{$', 'markdown'], ['\\begin{equation} \\badcommand{ \\end{equation}', 'latex'], ['', 'latex'], ['', 'markdown']]) {
    assert.doesNotThrow(() => P(c, f), `${f}: ${c}`);
  }
  assert.match(P('$\\frac{a}{$', 'latex'), /katex-error|tex-error|<math|\$/);
});

test('preview links: bare addresses become https, unsafe ones are dropped', () => {
  const n = g('normalizeHref');
  assert.strictEqual(n('www.we-muggles.com'), 'https://www.we-muggles.com');
  assert.strictEqual(n('arxiv.org/abs/1234'), 'https://arxiv.org/abs/1234');
  assert.strictEqual(n('//cdn.example.com/x'), 'https://cdn.example.com/x');
  assert.strictEqual(n('me@example.com'), 'mailto:me@example.com');
  assert.strictEqual(n('https://a.org'), 'https://a.org');
  assert.strictEqual(n('#results'), '#results');
  for (const bad of ['javascript:alert(1)', ' JavaScript:x', 'data:text/html,x', '../x', 'notes.txt', 'file:///etc/passwd']) assert.strictEqual(n(bad), null, bad);
});

test('preview document is locked down (CSP: no scripts, network or remote images)', () => {
  const doc = g('buildPreviewDocument')('<img src="https://evil.example/x.png"><script>alert(1)</script><a href="https://x">x</a>', 'html');
  assert.match(doc, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">/);
  assert.match(doc, /<base target="_blank">/);
  assert.match(doc, /<body class="fmt-html">/);
  const html = fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8');
  assert.match(html, /<div class="output-preview" id="outputPreview"/, 'preview box (shadow DOM)');
  // Shadow-DOM CSS is the page CSS scoped to the wrapper.
  const css = g('PREVIEW_SHADOW_CSS');
  assert.match(css, /:host \{ color-scheme: light; display: block; \}/);
  assert.match(css, /\.preview-root \{ margin: 0;/);
  assert.match(css, /\.preview-root\.fmt-markdown table th/);
  assert.doesNotMatch(css, /\bbody \{/);
  const at = f => html.indexOf(`<script src="${f}">`);
  assert(at('vendor/katex.min.js') >= 0 && at('vendor/katex.min.js') < at('preview.js') && at('vendor/marked.umd.js') < at('preview.js') && at('preview.js') < at('popup.js'), 'script order');
});

test('Code / Preview switch renders the shown output in its format and is remembered', async () => {
  freshUI();
  for (const id of ['outputPreview', 'viewSwitch']) els[id] = fakeEl(id);
  // No real DOM here: record what would be rendered into the shadow root.
  const realRender = g('renderPreviewInto');
  g('renderPreviewInto = (host, c, f) => { host.srcdoc = `<body class="fmt-${f}">` + renderPreviewBody(c, f); }');
  g('setOutputFormat')('markdown', { save: false });
  nextResp = anthropicReply('| a | b |\n|---|---|\n| $\\leq 1$ | 2 |');
  await g('convertTable()');
  assert.strictEqual(els.outputPreview.srcdoc, undefined, 'not rendered while in code view');
  g('setOutputView')('preview');
  assert.strictEqual(els.outputCode.hidden, true);
  assert.strictEqual(els.outputPreview.hidden, false);
  assert.match(els.outputPreview.srcdoc, /<body class="fmt-markdown"><table>/);
  assert.match(els.outputPreview.srcdoc, /<mo>≤<\/mo>/);
  assert.strictEqual(sandbox.localStorage.getItem('outputView'), 'preview');

  // New output while previewing re-renders in the new format (tables convert locally).
  calls.length = 0;
  await g('switchOutputFormat')('html');
  assert.strictEqual(calls.length, 0, 'no request for a table');
  assert.match(els.outputPreview.srcdoc, /<body class="fmt-html"><table style="border-collapse: collapse">[\s\S]*<th scope="col"[^>]*>a<\/th>/);

  g('setOutputView')('code');
  assert.strictEqual(els.outputCode.hidden, false);
  assert.strictEqual(els.outputPreview.hidden, true);
  assert.strictEqual(g('loadOutputView')(), 'code');
  sandbox.renderPreviewInto = realRender;
});

// ── Popup size ───────────────────────────────────────────────────────────────
test('clampPopupSize keeps the popup within Chrome limits', () => {
  const C = (w, h) => ({ ...g('clampPopupSize')(w, h) });
  assert.deepStrictEqual(C(500, 500), { w: 500, h: 500 });
  assert.deepStrictEqual(C(100, 100), { w: 340, h: 420 });
  assert.deepStrictEqual(C(5000, 5000), { w: 800, h: 600 });
  assert.deepStrictEqual(C(NaN, undefined), { w: 440, h: 580 });
  assert.deepStrictEqual(C(500.6, 450.2), { w: 501, h: 450 });
});

test('applyPopupSize sets the CSS size and switches to two columns when wide', () => {
  g('applyPopupSize')({ w: 700, h: 560 });
  assert.strictEqual(document.documentElement.style['--popup-w'], '700px');
  assert.strictEqual(document.documentElement.style['--popup-h'], '560px');
  assert(document.body.classList.contains('wide'));
  g('applyPopupSize')({ w: 639, h: 560 });
  assert(!document.body.classList.contains('wide'));
  g('applyPopupSize')({ w: 640, h: 560 });
  assert(document.body.classList.contains('wide'));
  g('applyPopupSize')({ w: 440, h: 580 });
});

test('dragging the grips resizes and remembers the size', () => {
  for (const id of ['resizeGripLeft', 'resizeGripRight', 'sizeBadge']) els[id] = fakeEl(id);
  g('applyPopupSize')({ w: 440, h: 500 });
  g('initPopupResize()');
  const right = els.resizeGripRight, left = els.resizeGripLeft;

  right.fire('pointerdown', { button: 0, screenX: 1000, screenY: 300, pointerId: 1 });
  right.fire('pointermove', { screenX: 1120, screenY: 360 });
  assert.deepStrictEqual({ ...g('popupSize') }, { w: 560, h: 560 });
  assert.strictEqual(els.sizeBadge.hidden, false);
  assert.strictEqual(els.sizeBadge.textContent, '560 × 560');
  right.fire('pointerup');
  assert.strictEqual(els.sizeBadge.hidden, true);
  assert.deepStrictEqual(JSON.parse(sandbox.localStorage.getItem('popupSize')), { w: 560, h: 560 });

  // Left grip: dragging left widens.
  left.fire('pointerdown', { button: 0, screenX: 500, screenY: 300 });
  left.fire('pointermove', { screenX: 400, screenY: 300 });
  left.fire('pointerup');
  assert.strictEqual(g('popupSize').w, 660);
  assert(document.body.classList.contains('wide'));

  // Past the limits it stops at Chrome's maximum.
  right.fire('pointerdown', { button: 0, screenX: 0, screenY: 0 });
  right.fire('pointermove', { screenX: 2000, screenY: 2000 });
  right.fire('pointerup');
  assert.deepStrictEqual({ ...g('popupSize') }, { w: 800, h: 600 });

  // Moving without pressing does nothing; right-click doesn't start a drag.
  right.fire('pointermove', { screenX: 0, screenY: 0 });
  right.fire('pointerdown', { button: 2, screenX: 0, screenY: 0 });
  right.fire('pointermove', { screenX: -500, screenY: -500 });
  assert.deepStrictEqual({ ...g('popupSize') }, { w: 800, h: 600 });

  // Double-click resets.
  right.fire('dblclick');
  assert.deepStrictEqual({ ...g('popupSize') }, { w: 440, h: 580 });
  assert.deepStrictEqual(JSON.parse(sandbox.localStorage.getItem('popupSize')), { w: 440, h: 580 });
});

test('⧉ in the toolbar popup hands its session to the window and closes', async () => {
  const sent = [], area = {};
  let closed = 0, reply = { ok: true };
  sandbox.chrome.runtime = { sendMessage: async m => { sent.push(m.type); return reply; } };
  sandbox.chrome.storage.session = { set: async o => { Object.assign(area, o); } };
  sandbox.window = { close: () => { closed++; } };
  await g('openInWindow()');
  assert.deepStrictEqual(sent, ['openWindow']);
  assert(area.sessionHandoff.from, 'an open window is told to take over');
  assert.strictEqual(closed, 1);
  reply = { error: 'nope' };
  await assert.rejects(g('openInWindow()'), /nope/);
  assert.strictEqual(closed, 1, 'stays open when the window could not be opened');
  delete sandbox.window; delete sandbox.chrome.storage.session; delete sandbox.chrome.runtime;
});

test('toolbar icon: floating window by default, reused, reopened in place; the menu switches to the popup', async () => {
  const on = {}, listen = k => ({ addListener: f => { on[k] = f; } });
  const local = {}, created = [], updated = [], popups = [], menus = [];
  let open = [], offScreen = false;
  const chrome = {
    storage: { local: { get: async k => (k in local ? { [k]: local[k] } : {}), set: async o => { Object.assign(local, o); } } },
    runtime: { getURL: p => 'chrome-extension://id/' + p, getContexts: async () => open,
      onInstalled: listen('installed'), onStartup: listen('startup'), onMessage: listen('message') },
    action: { setPopup: async o => { popups.push(o.popup); }, onClicked: listen('click') },
    contextMenus: { removeAll: async () => {}, create: o => { menus.push(o); }, onClicked: listen('menu') },
    windows: {
      create: async o => { if (offScreen && 'left' in o) throw new Error('Invalid value for bounds'); created.push({ ...o }); },
      update: async (id, o) => { updated.push([id, { ...o }]); }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8'), { chrome });
  await on.installed();
  assert.strictEqual(popups.at(-1), '', 'no attached popup, so the click opens the window');
  assert.strictEqual(menus[0].checked, true);

  const base = { url: 'chrome-extension://id/popup.html?window', type: 'popup', focused: true };
  await Promise.all([on.click(), on.click()]);
  assert.deepStrictEqual(created, [{ ...base, width: 1000, height: 760 }], 'a double click opens one window');

  open = [{ windowId: 7 }];
  await on.click();
  assert.strictEqual(created.length, 1);
  assert.deepStrictEqual(updated, [[7, { state: 'normal', focused: true }]]);

  open = []; local.windowBounds = { width: 700, height: 500, left: 30, top: 40 };
  await on.click();
  assert.deepStrictEqual(created[1], { ...base, ...local.windowBounds });
  offScreen = true;
  await on.click();
  assert.deepStrictEqual(created[2], { ...base, width: 1000, height: 760 }, 'a spot on a missing display is dropped');

  await on.menu({ menuItemId: 'floatingWindow', checked: false });
  assert.strictEqual(popups.at(-1), 'popup.html');
  await on.startup();
  assert.strictEqual(popups.at(-1), 'popup.html', 'the choice is kept');
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.action.default_popup, undefined);
  assert(manifest.permissions.includes('contextMenus'));
});

test('Tab in the formula box fills in or completes an example, else moves on', () => {
  const html = fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8');
  const placeholder = html.match(/id="mathInput"[^>]*placeholder="([^"]*)"/)[1].replace(/&#10;/g, '\n');
  const [a, b] = ['integral from 0 to infinity of e^(-x^2) dx', 'sum of k squared from 1 to n'];
  const next = t => g('exampleFor')(t, placeholder);
  assert.deepStrictEqual(['', a, b, 'Sum of', 'my own text'].map(next), [a, b, null, b, null]);
});

test('session snapshot carries images, results, chat and tab, storing each image once', () => {
  freshUI();
  for (const id of ['tablePreview', 'tablePreviewWrap', 'formulaPreview', 'formulaPreviewWrap', 'chatInput', 'convertFrom', 'convertTo']) els[id] = fakeEl(id);
  const st = sandbox.__state;
  const img = 'QUJD'.repeat(50);
  st.table.base64 = img; st.table.mediaType = 'image/jpeg'; st.table.format = 'html';
  st.table.history = [
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } }, { type: 'text', text: 'convert' }] },
    { role: 'assistant', content: '<table><tr><td>A</td></tr></table>' },
    { role: 'user', content: 'add caption', display: 'add caption' },
    { role: 'assistant', content: '<table><caption>T</caption></table>' }
  ];
  els.chatInput.value = 'draft';
  g("convertSource = 'markdown'; convertTarget = 'html'; convertTargetPinned = true;");
  sandbox.__setTab('table');

  const snap = JSON.parse(JSON.stringify(g('sessionSnapshot()')));
  assert.strictEqual(JSON.stringify(snap).split(img).length - 1, 1, 'image stored once');
  assert.strictEqual(snap.tabs.table.history[0].content[0].source.data, null);

  // A fresh view applies it.
  st.table.base64 = null; st.table.history = []; els.chatInput.value = '';
  g("convertSource = 'auto'; convertTarget = 'markdown'; convertTargetPinned = false;");
  els.tablePreviewWrap.classList.remove('visible');
  assert.strictEqual(g('applySession')(snap), true);
  const t = sandbox.__state.table;
  assert.strictEqual(t.base64, img);
  assert.strictEqual(t.history[0].content[0].source.data, img, 'image put back into the conversation');
  assert.strictEqual(t.history.length, 4);
  assert.strictEqual(els.tablePreview.src, 'data:image/jpeg;base64,' + img);
  assert(els.tablePreviewWrap.classList.contains('visible'));
  assert.strictEqual(els.outputCode.textContent, '<table><caption>T</caption></table>', 'latest result shown');
  assert.strictEqual(els.chatInput.value, 'draft');
  assert.deepStrictEqual([g('convertSource'), g('convertTarget'), g('convertTargetPinned')], ['markdown', 'html', true]);
  assert.strictEqual(g('applySession')({ v: 99 }), false, 'unknown snapshot ignored');
  st.table.base64 = null; st.table.history = [];
});

test('own-window mode sizes the layout from the window, beyond 800×600', () => {
  sandbox.window = { innerWidth: 1400, innerHeight: 950 };
  assert.deepStrictEqual({ ...g('applyWindowSize()') }, { w: 1400, h: 950 });
  assert(document.body.classList.contains('wide'));
  sandbox.window = { innerWidth: 200, innerHeight: 200 };
  assert.deepStrictEqual({ ...g('applyWindowSize()') }, { w: 340, h: 420 }, 'same minimums as the popup');
  delete sandbox.window;
  g('applyPopupSize')({ w: 440, h: 580 });
  assert.strictEqual(g('IS_WINDOW'), false, 'the toolbar popup is not in window mode');
  const html = fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8');
  assert.match(html, /id="openWindowBtn"/);
  assert.match(html, /html body\.windowed \{ width: 100vw; height: 100vh; max-width: none; max-height: none; \}/);
});

test('grips can be adjusted with the keyboard', () => {
  for (const id of ['resizeGripLeft', 'resizeGripRight', 'sizeBadge']) els[id] = fakeEl(id);
  g('applyPopupSize')({ w: 440, h: 500 });
  g('initPopupResize()');
  els.resizeGripRight.fire('keydown', { key: 'ArrowRight' });
  els.resizeGripRight.fire('keydown', { key: 'ArrowDown' });
  assert.deepStrictEqual({ ...g('popupSize') }, { w: 460, h: 520 });
  els.resizeGripLeft.fire('keydown', { key: 'ArrowLeft' });
  assert.strictEqual(g('popupSize').w, 480, 'left grip: ArrowLeft widens');
  els.resizeGripRight.fire('keydown', { key: 'Home' });
  assert.deepStrictEqual({ ...g('popupSize') }, { w: 440, h: 580 });
});

test('saved size is read back, and bad or missing data falls back to the default', () => {
  sandbox.localStorage.setItem('popupSize', JSON.stringify({ w: 720, h: 590 }));
  assert.deepStrictEqual({ ...g('loadPopupSize')() }, { w: 720, h: 590 });
  sandbox.localStorage.setItem('popupSize', 'not json');
  assert.deepStrictEqual({ ...g('loadPopupSize')() }, { w: 440, h: 580 });
  sandbox.localStorage.removeItem('popupSize');
  assert.deepStrictEqual({ ...g('loadPopupSize')() }, { w: 440, h: 580 });
});

test('popup.html has the grips, columns and size-driven CSS', () => {
  const html = fs.readFileSync(path.join(EXT, 'popup.html'), 'utf8');
  for (const id of ['resizeGripLeft', 'resizeGripRight', 'sizeBadge']) assert(html.includes(`id="${id}"`), id);
  assert(html.includes('class="col col-input"') && html.includes('class="col col-output"'));
  assert(/body\.wide \.content \{[^}]*grid-template-columns/.test(html));
  assert(/height: var\(--popup-h\)/.test(html));
  assert(!/resize: both/.test(html), 'native body resize removed');
});

// ── Manifest ─────────────────────────────────────────────────────────────────
test('manifest allows every supported provider origin', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert(m.description.length <= 132, 'manifest description over 132 chars');
  for (const p of g('PROVIDERS').filter(p => p.supported)) {
    const hosts = [...m.host_permissions, ...m.optional_host_permissions];
    assert.strictEqual(hosts.filter(h => h === p.origin + '/*').length, 1, p.id + ' host permission');
    assert(m.content_security_policy.extension_pages.includes(p.origin), p.id + ' CSP');
  }
});

// A new required host would disable the extension for 1.1.0 users until they accept it.
test('only the hosts of version 1.1.0 are required; the rest are optional', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.deepStrictEqual(m.host_permissions, ['https://api.anthropic.com/*', 'https://api.openai.com/*', 'https://generativelanguage.googleapis.com/*']);
  assert.strictEqual(m.optional_host_permissions.length, 9);
});

// ── Optional site access ─────────────────────────────────────────────────────
async function withPermissions({ granted = [], answer = true }, fn) {
  const asked = [];
  sandbox.chrome.permissions = {
    contains: async ({ origins }) => origins.every(o => granted.includes(o)),
    request: async ({ origins }) => {
      asked.push(...origins);
      if (answer instanceof Error) throw answer;
      if (answer) granted.push(...origins);
      return answer;
    }
  };
  try { await fn(asked); } finally { delete sandbox.chrome.permissions; }
}

test('site access: asked once per provider, before anything is sent', () =>
  withPermissions({ granted: ['https://api.openai.com/*'] }, async asked => {
    nextResp = okChat('ok');
    await call('openai', '', [IMG]);
    assert.deepStrictEqual(asked, [], 'required host: no question');
    await call('mistral', '', [IMG]);
    await call('mistral', '', [IMG]);
    assert.deepStrictEqual(asked, ['https://api.mistral.ai/*']);
  }));

test('site access: declined or impossible to ask means nothing is sent', async () => {
  for (const answer of [false, new Error('must be called during a user gesture')]) {
    await withPermissions({ answer }, async () => {
      calls.length = 0; nextResp = okChat('ok');
      await assert.rejects(call('mistral', '', [IMG]), /Chrome needs your permission to contact Mistral AI/);
      await assert.rejects(g('listModels')(g('getProvider')('mistral'), 'k'), /Chrome needs your permission/);
      assert.strictEqual(calls.length, 0);
    });
  }
});

test('site access: the key is saved before Chrome asks, and kept when declined', async () => {
  store = { apiKeys: [], activeKeyId: null };
  await withPermissions({ answer: false }, async asked => {
    const request = sandbox.chrome.permissions.request;
    let savedFirst = false;
    sandbox.chrome.permissions.request = o => { savedFirst = store.apiKeys.length === 1; return request(o); };
    g('openKeyForm')(null);
    els.newKeyProvider.value = 'mistral'; els.newKeyValue.value = 'abcdefghijklmnopqrstuvwxyz123456';
    els.newKeyModelSelect.value = '';
    await g('saveKeyForm()');
    assert(savedFirst, 'popup may close when Chrome asks');
    assert.deepStrictEqual(asked, ['https://api.mistral.ai/*']);
    assert.strictEqual(store.apiKeys[0].provider, 'mistral');
    assert.match(els.status.textContent, /Chrome needs your permission to contact Mistral AI/);
  });
});

test('site access: after declining, every action asks again, and works once allowed', async () => {
  const table = okChat(TAB('OK')), formula = okChat('\\begin{equation}\nx\n\\end{equation}');
  const seed = tab => {
    seedChat([{ id: 1, tab, latex: tab === 'formula' ? '\\begin{equation}\ny\n\\end{equation}' : TAB('OLD'), summary: 's', time: '' }], 1);
    g('__state')[tab].format = 'latex';
  };
  const actions = {
    'convert table': [table, () => { seed('table'); Object.assign(g('__state').table, { base64: 'AAAA', mediaType: 'image/png' }); }, 'convertTable()'],
    'convert formula': [formula, () => { seed('formula'); g('__state').formula.base64 = null; els.mathInput.value = 'x'; }, 'convertFormula()'],
    'convert text': [okChat('hello'), () => { seed('convert'); g('__state').convert.base64 = null; els.convertInput.value = 'hello'; }, 'convertText()'],
    'follow-up': [table, () => { seed('table'); els.chatInput.value = 'make it bold'; }, 'sendChatMessage()'],
    'format switch': [okChat('$$x$$'), () => seed('formula'), "switchOutputFormat('markdown')"]
  };
  for (const [name, [reply, setup, run]] of Object.entries(actions)) {
    const opts = { answer: false };
    await withPermissions(opts, async asked => {
      setup();
      store.apiKeys = [{ id: 'k1', name: 'M', value: 'abcdefghijklmnopqrstuvwxyz', provider: 'mistral', model: '' }];
      nextResp = reply; calls.length = 0;
      for (const n of [1, 2]) {
        await g(run);
        assert.strictEqual(asked.length, n, `${name}: asked on try ${n}`);
        assert.match(els.status.textContent, /Chrome needs your permission to contact Mistral AI/, name);
      }
      assert.strictEqual(calls.length, 0, name + ': nothing sent while declined');
      const request = sandbox.chrome.permissions.request;
      sandbox.chrome.permissions.request = async o => { await request(o); return true; };
      await g(run);
      assert.strictEqual(asked.length, 3, name + ': asked on try 3');
      assert(calls.length >= 1 && calls[0].url.startsWith('https://api.mistral.ai/'), name + ': sent once allowed');
    });
  }
  g('__state').table.base64 = null; els.mathInput.value = ''; els.convertInput.value = ''; els.chatInput.value = '';
});

// ── Run ──────────────────────────────────────────────────────────────────────
(async () => {
  let failed = 0;
  for (const t of tests) {
    const t0 = Date.now();
    try { await t.fn(); const ms = Date.now() - t0; console.log('  ✓ ' + t.name + (ms > 1000 ? `  (slow: ${ms} ms)` : '')); }
    catch (e) { failed++; console.log('  ✗ ' + t.name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n    ')); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
