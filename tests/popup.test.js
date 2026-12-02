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
    style: {}, dataset: {}, children: [], parent: null, scrollTop: 0, scrollHeight: 0,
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
    addEventListener() {},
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
const document = {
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
  console, setTimeout, clearTimeout, AbortController, URL, document,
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
    if (p.vision) {
      const iu = b.messages[0].content[0].image_url;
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
  els.chatMessages = fakeEl('chatMessages');
  els.status = fakeEl('status');
  return st[item.tab];
}
const ITEMS = () => [
  { id: 3, tab: 'table', latex: 'NEWEST', summary: 'a', time: '' },
  { id: 2, tab: 'table', latex: 'MIDDLE', summary: 'b', time: '' },
  { id: 1, tab: 'formula', latex: 'OLDEST', summary: 'c', time: '' }
];

test('refining an older history item updates that item, not the newest (item 3)', async () => {
  seedChat(ITEMS(), 2);
  els.chatInput = fakeEl('chatInput'); els.chatInput.value = 'make it bold';
  nextResp = okChat('REFINED');
  await g('sendChatMessage()');
  const byId = Object.fromEntries(store.saved_requests.map(i => [i.id, i.latex]));
  assert.deepStrictEqual(byId, { 3: 'NEWEST', 2: 'REFINED', 1: 'OLDEST' });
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
  calls.length = 0; nextResp = okChat('WITH CAPTION');
  await g('sendChatMessage()');
  const sent = JSON.parse(calls[0].init.body).messages;
  assert.strictEqual(sent.filter(m => m.content === 'add a caption').length, 1);
  assert.strictEqual(st.history.length, 4);
  assert.strictEqual(store.saved_requests[0].latex, 'WITH CAPTION');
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
  assert.strictEqual(b.messages[0].content[0].type, 'image_url');
  assert(b.messages[0].content[0].image_url.url.startsWith('data:image/png;base64,'));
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

// ── Manifest ─────────────────────────────────────────────────────────────────
test('manifest allows every supported provider origin', () => {
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert(m.description.length <= 132, 'manifest description over 132 chars');
  for (const p of g('PROVIDERS').filter(p => p.supported)) {
    assert(m.host_permissions.includes(p.origin + '/*'), p.id + ' host_permissions');
    assert(m.content_security_policy.extension_pages.includes(p.origin), p.id + ' CSP');
  }
});

// ── Run ──────────────────────────────────────────────────────────────────────
(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('  ✓ ' + t.name); }
    catch (e) { failed++; console.log('  ✗ ' + t.name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n    ')); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
