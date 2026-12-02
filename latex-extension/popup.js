// popup.js — LaTeX Converter

const $ = id => document.getElementById(id);

const state = {
  // historyId: id of the saved "Recent Requests" entry this conversation belongs to,
  // so follow-up refinements update that entry rather than whichever is newest.
  table:   { base64: null, mediaType: 'image/png', history: [], historyId: null },
  formula: { base64: null, mediaType: 'image/png', history: [], historyId: null }
};
let activeTab = 'table';

const MAX_HISTORY = 3;
const SK = { mathInput: 'saved_mathInput', history: 'saved_requests' };

// ── Style + fidelity rules baked into every prompt ───────────────────────────
// String.raw keeps every backslash literal, so "\leq" reaches the model as \leq.
// (In a plain template string "\leq" becomes "leq" and "\frac" becomes a form feed + "rac".)
const TABLE_STYLE = String.raw`Fidelity rules (highest priority):
- Reproduce EVERY cell value, row, and column exactly as seen in the image — do not skip, merge, or rename any content
- Match the exact number of columns and rows from the image
- Preserve all column alignment (left, center, right) as observed in the image

Math protection rules (apply always):
- Any cell that contains a math symbol, inequality, operator, or numeric expression must be wrapped in $ $
- This includes: inequalities (<=, >=, <, >, \leq, \geq), ranges like (a, b] or [a, b), arithmetic expressions, variables, and any LaTeX math command
- Also convert math symbols into their latex math counterparts.
- Plain text words (e.g. "Sedentary", "Active") must NOT be wrapped in $ $
- Examples: $\leq 305$, $(305, 817]$, $> 1969$, $x^2$, $\frac{a}{b}$

Formatting rules (apply always):
- Use & to separate columns and end every row with \\
- Use \hline for horizontal rules that are present and | for column separators that are present in the image. Note gray color separators in the images are not considered to be present.
  Only black color of table separators are considered to be present.
  Do NOT show the separators of columns or rows if they are not present in the images.
- Ensure that the table structure and font formatting exactly match the input images.
  This includes correctly applying styles such as bold and italic wherever they appear in the original.
- Ensure the colors are matching too. You may import \usepackage[dvipsnames]{xcolor} and add a comment (starting with %)
  that this need to be added to the preamble.
  For example, you may set "red text" in red color following \textcolor{red}{red text}.
- Use \begin{table}[h!]\centering ... \caption{}\end{table} outer wrapper
- Inside the wrapper use \begin{tabular}{...} ... \end{tabular}
- Do NOT use booktabs, longtable, or any non-standard packages`;

const FORMULA_STYLE = String.raw`Fidelity rules (highest priority):
- Reproduce the formula EXACTLY as shown — every symbol, subscript, superscript, operator, and limit must match the image precisely
- Make sure the style and format of the formulas are consistent with the input images.
- Preserve the exact structure: fractions, integrals, sums, products, matrices, etc. must mirror the image layout
- Do not simplify, rearrange, or omit any part of the expression

Math protection rules (apply always):
- All inline math symbols, inequalities, and operators that appear within text or labels must be wrapped in $ $
- This includes standalone inequalities, variables, Greek letters, and any LaTeX math command appearing inline
- Examples: $x$, $\leq 0$, $\alpha$, $f(x) = x^2$

Formatting rules (apply always):
- Wrap standalone display equations in \begin{equation} ... \end{equation}
- Use \begin{align} for multi-line or multiple equations, aligning on & at the = sign
- Use $ ... $ for inline math fragments within text
- Use \begin{cases} for piecewise expressions
- Use standard amsmath environments only; never use bare $$ delimiters for display math`;

// ── Init ──────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  await initKeyManager();
  await restorePersistedInputs();
  await renderHistory();

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      activeTab = tab.dataset.tab;
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      $(`panel-${activeTab}`).classList.add('active');
      restoreTabView(activeTab);
    });
  });

  setupDropzone('tableDropzone', 'tableImageInput', 'tablePreviewWrap', 'tablePreview', 'table');
  $('convertTable').addEventListener('click', convertTable);
  $('clearTableImg').addEventListener('click', () => clearImage('table'));

  setupDropzone('formulaDropzone', 'formulaImageInput', 'formulaPreviewWrap', 'formulaPreview', 'formula');
  $('mathInput').addEventListener('input', () => { updateFormulaBtn(); saveInput(); });
  $('convertFormula').addEventListener('click', convertFormula);
  $('clearFormulaImg').addEventListener('click', () => clearImage('formula'));
  $('clearMathText').addEventListener('click', () => {
    $('mathInput').value = ''; updateFormulaBtn(); saveInput();
  });

  $('clearOutput').addEventListener('click', clearAll);
  $('clearChat').addEventListener('click', clearChatOnly);

  $('sendChat').addEventListener('click', sendChatMessage);
  $('chatInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
  });
  $('chatInput').addEventListener('input', () => {
    const el = $('chatInput');
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 80) + 'px';
  });

  $('copyBtn').addEventListener('click', copyOutput);
  $('historyToggle').addEventListener('click', () => $('historySection').classList.toggle('open'));
  document.addEventListener('paste', handleGlobalPaste);
});

// ── Persist inputs ────────────────────────────────────────────────────────────

async function saveInput() {
  await chrome.storage.local.set({ [SK.mathInput]: $('mathInput').value });
}

async function restorePersistedInputs() {
  const data = await chrome.storage.local.get([SK.mathInput]);
  if (data[SK.mathInput]) { $('mathInput').value = data[SK.mathInput]; updateFormulaBtn(); }
}

// ── History ───────────────────────────────────────────────────────────────────

async function addToHistory(tab, latex, summary) {
  const { [SK.history]: existing = [] } = await chrome.storage.local.get(SK.history);
  const entry = {
    id: Date.now(), tab, latex, summary,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  await chrome.storage.local.set({ [SK.history]: [entry, ...existing].slice(0, MAX_HISTORY) });
  await renderHistory();
  return entry.id;
}

// Update the LaTeX of one saved entry. If it has since been pushed out of the
// list (only MAX_HISTORY are kept), there is nothing to update.
async function updateHistoryEntry(id, latex) {
  if (id == null) return;
  const { [SK.history]: items = [] } = await chrome.storage.local.get(SK.history);
  const entry = items.find(i => i.id === id);
  if (!entry) return;
  entry.latex = latex;
  await chrome.storage.local.set({ [SK.history]: items });
  await renderHistory();
}

async function renderHistory() {
  const { [SK.history]: items = [] } = await chrome.storage.local.get(SK.history);
  const list = $('historyList'), empty = $('historyEmpty');
  Array.from(list.querySelectorAll('.history-item')).forEach(el => el.remove());
  if (!items.length) { empty.style.display = 'block'; return; }
  empty.style.display = 'none';
  items.forEach((item, idx) => {
    const el = document.createElement('div');
    el.className = 'history-item';
    el.innerHTML = `
      <span class="history-num">#${idx + 1}</span>
      <div class="history-item-content">
        <div class="history-tab-label">${item.tab === 'table' ? '⊞ Table' : '∑ Formula'}</div>
        <div class="history-preview">${esc(item.latex.slice(0, 80))}${item.latex.length > 80 ? '…' : ''}</div>
      </div>
      <span class="history-time">${item.time}</span>`;
    el.addEventListener('click', () => {
      activeTab = item.tab;
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      document.querySelector(`[data-tab="${item.tab}"]`).classList.add('active');
      $(`panel-${item.tab}`).classList.add('active');
      showOutput(item.latex);
      showChatSection();
      state[item.tab].history = [
        { role: 'user', content: `Previously converted: ${item.summary}` },
        { role: 'assistant', content: item.latex }
      ];
      state[item.tab].historyId = item.id;
    });
    list.insertBefore(el, empty);
  });
}

// ── Key Manager ───────────────────────────────────────────────────────────────
// Saved key shape: { id, name, value, provider, model }
//   provider — id from providers.js (stored explicitly; never re-guessed)
//   model    — chosen model id; '' means "provider default" (follows future default updates)

const LEGACY_DEFAULT_PROVIDER = 'anthropic';
const CUSTOM_MODEL = '__custom__';

// Form state: which saved key is being edited (null = adding a new key), and
// the live model list fetched from the provider for the current form.
let editingKeyId = null;
let liveModels = { providerId: null, ids: [] };

async function loadKeys() {
  const { apiKeys = [], activeKeyId = null } = await chrome.storage.local.get(['apiKeys', 'activeKeyId']);
  // Migrate keys saved before providers were stored explicitly, and drop
  // anything malformed so one bad entry can't break the popup.
  let changed = false;
  const keys = (Array.isArray(apiKeys) ? apiKeys : []).filter(k => {
    const ok = k && typeof k.id === 'string' && typeof k.value === 'string' && k.value;
    if (!ok) changed = true;
    return ok;
  }).map(k => {
    if (k.provider && getProvider(k.provider)) return k;
    changed = true;
    return { ...k, name: k.name || 'Key', provider: detectProviderId(k.value) || LEGACY_DEFAULT_PROVIDER, model: k.model || '' };
  });
  const active = keys.some(k => k.id === activeKeyId) ? activeKeyId : (keys[0]?.id || null);
  if (changed || active !== activeKeyId) await chrome.storage.local.set({ apiKeys: keys, activeKeyId: active });
  return { keys, activeId: active };
}

async function initKeyManager() {
  const { keys, activeId } = await loadKeys();
  renderKeySelect(keys, activeId);
  updateActivePill(keys, activeId);
  renderProviderSelect();

  $('toggleAddKey').addEventListener('click', () => {
    if ($('addKeyForm').classList.contains('open')) closeAddKeyForm();
    else openKeyForm(null);
  });
  $('editKey').addEventListener('click', async () => {
    const id = $('keySelect').value; if (!id) return;
    const { apiKeys = [] } = await chrome.storage.local.get('apiKeys');
    const key = apiKeys.find(k => k.id === id);
    if (key) openKeyForm(key);
  });
  $('cancelAddKey').addEventListener('click', closeAddKeyForm);
  $('saveNewKey').addEventListener('click', saveKeyForm);
  $('newKeyValue').addEventListener('keydown', e => { if (e.key === 'Enter') saveKeyForm(); });
  $('newKeyModel').addEventListener('keydown', e => { if (e.key === 'Enter') saveKeyForm(); });
  $('newKeyProvider').addEventListener('change', onFormProviderChanged);
  $('newKeyValue').addEventListener('input', () => {
    checkKeyMatchesProvider();
    // With auto-detect, the key decides the provider, which decides the model list.
    if ($('newKeyProvider').value === 'auto') onFormProviderChanged();
  });
  $('newKeyModelSelect').addEventListener('change', onModelSelectChanged);
  $('loadModels').addEventListener('click', loadLiveModels);

  $('keySelect').addEventListener('change', async () => {
    const id = $('keySelect').value; if (!id) return;
    const { apiKeys = [] } = await chrome.storage.local.get('apiKeys');
    await chrome.storage.local.set({ activeKeyId: id });
    updateActivePill(apiKeys, id);
    if ($('addKeyForm').classList.contains('open')) closeAddKeyForm();
    showStatus('Switched to ' + (apiKeys.find(k => k.id === id)?.name || id), 'success');
    setTimeout(hideStatus, 1800);
  });

  $('delKey').addEventListener('click', async () => {
    const id = $('keySelect').value; if (!id) return;
    const { apiKeys = [] } = await chrome.storage.local.get(['apiKeys']);
    const updated = apiKeys.filter(k => k.id !== id);
    await chrome.storage.local.set({ apiKeys: updated, activeKeyId: updated[0]?.id || null });
    if (editingKeyId === id) closeAddKeyForm();
    renderKeySelect(updated, updated[0]?.id || null);
    updateActivePill(updated, updated[0]?.id || null);
    showStatus('Key removed.', 'success'); setTimeout(hideStatus, 1800);
  });
}

// Open the form to add a key (key = null) or edit an existing one.
function openKeyForm(key) {
  editingKeyId = key ? key.id : null;
  liveModels = { providerId: null, ids: [] };
  $('keyFormTitle').textContent = key ? `Edit "${key.name}"` : 'Add API key';
  $('saveNewKey').textContent = key ? 'Save changes' : 'Save';
  $('newKeyProvider').value = key ? key.provider : 'auto';
  $('newKeyName').value = key ? key.name : '';
  $('newKeyValue').value = '';
  $('newKeyValue').placeholder = key ? `Leave blank to keep ${maskKey(key.value)}` : 'Paste API key';
  setFormWarning(''); setModelHint('');
  updateProviderHint();
  renderModelSelect(key ? key.model : '');
  $('addKeyForm').classList.add('open');
  $('toggleAddKey').textContent = '✕ Cancel';
  (key ? $('newKeyValue') : $('newKeyProvider')).focus();
}

function closeAddKeyForm() {
  editingKeyId = null;
  liveModels = { providerId: null, ids: [] };
  $('addKeyForm').classList.remove('open');
  $('toggleAddKey').textContent = '+ Add Key';
  $('keyFormTitle').textContent = 'Add API key';
  $('saveNewKey').textContent = 'Save';
  $('newKeyName').value = ''; $('newKeyValue').value = ''; $('newKeyModel').value = '';
  $('newKeyProvider').value = 'auto';
  updateProviderHint(); renderModelSelect(''); setFormWarning(''); setModelHint('');
}

function renderProviderSelect() {
  const sel = $('newKeyProvider'); sel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = 'auto'; auto.textContent = 'Auto-detect from key prefix';
  sel.appendChild(auto);
  const groups = {};
  for (const p of PROVIDERS) {
    if (!groups[p.group]) {
      groups[p.group] = document.createElement('optgroup');
      groups[p.group].label = p.group;
      sel.appendChild(groups[p.group]);
    }
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.supported ? p.name + (p.vision ? '' : '  (text only)') : p.name + '  (not supported)';
    opt.disabled = !p.supported;
    groups[p.group].appendChild(opt);
  }
  sel.value = 'auto';
  updateProviderHint();
  renderModelSelect('');
}

// The key the form would use: what's typed, or (when editing and left blank) the saved one.
async function formKeyValue() {
  const typed = sanitizeKey($('newKeyValue').value);
  if (typed.value || !editingKeyId) return typed;
  const { apiKeys = [] } = await chrome.storage.local.get('apiKeys');
  const saved = apiKeys.find(k => k.id === editingKeyId);
  return saved ? { value: saved.value, error: null } : typed;
}

// Provider the form currently points at: the explicit choice, or the one detected from the key.
function formProviderId() {
  const chosen = $('newKeyProvider').value;
  if (chosen !== 'auto') return chosen;
  return detectProviderId(sanitizeKey($('newKeyValue').value).value);
}

function onFormProviderChanged() {
  const pid = formProviderId();
  if (liveModels.providerId !== pid) liveModels = { providerId: null, ids: [] };
  updateProviderHint();
  checkKeyMatchesProvider();
  renderModelSelect(currentFormModel());
}

function updateProviderHint() {
  const hint = $('providerHint');
  hint.textContent = '';
  const p = getProvider($('newKeyProvider').value);
  if (!editingKeyId) $('newKeyValue').placeholder = p?.keyHint || 'Paste API key';
  if (!p) {
    hint.textContent = 'Recognises OpenAI, Anthropic, Gemini, xAI, OpenRouter, Fireworks, Hugging Face and Replicate keys. Mistral, Cohere, DeepSeek and Together keys have no prefix — choose them from the list. Only providers with image-capable models are listed.';
    return;
  }
  if (!p.supported) {
    hint.textContent = (p.note || `${p.name} is not supported.`) + ' Choose another provider for this key.';
    return;
  }
  const cap = document.createElement('span');
  cap.className = 'cap ' + (p.vision ? 'yes' : 'no');
  cap.textContent = p.vision ? 'IMAGES + TEXT' : 'TEXT ONLY';
  hint.appendChild(cap);
  if (!p.vision) hint.appendChild(document.createTextNode('Suggested models can\'t read images; formula text works. '));
  const a = document.createElement('a');
  a.href = p.keyUrl; a.target = '_blank'; a.rel = 'noopener noreferrer';
  a.textContent = 'Get a key ↗';
  hint.appendChild(a);
}

// Model currently chosen in the form ('' = provider default).
function currentFormModel() {
  const sel = $('newKeyModelSelect');
  if (sel.value === CUSTOM_MODEL) return $('newKeyModel').value.trim();
  return sel.value || '';
}

// Fill the model dropdown: suggested models (default first), any models loaded
// from the provider, and a "Custom model ID…" escape hatch. `selected` is kept
// if possible; an unknown id switches to the custom field.
function renderModelSelect(selected) {
  const sel = $('newKeyModelSelect');
  sel.innerHTML = '';
  const p = getProvider(formProviderId());
  const custom = $('newKeyModel');
  $('loadModels').disabled = !p || !p.supported || !p.modelsUrl;
  $('loadModels').title = p && !p.modelsUrl ? `${p.name} has no model-list API. Pick a suggestion or enter a custom ID.` : 'Fetch the models this key can use (also checks the key works)';

  if (!p || !p.supported) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = p ? `${p.name} is not supported` : 'Choose a provider (or paste a key) first';
    sel.appendChild(opt); sel.disabled = true; custom.hidden = true;
    return;
  }
  sel.disabled = false;

  const sugg = document.createElement('optgroup');
  sugg.label = 'Suggested';
  p.models.forEach((m, i) => {
    const opt = document.createElement('option');
    // The default is stored as '' so saved keys follow future default updates.
    opt.value = i === 0 ? '' : m.id;
    opt.textContent = m.label + (i === 0 ? '  (default)' : '') + (m.vision ? '' : '  · text only');
    sugg.appendChild(opt);
  });
  sel.appendChild(sugg);

  const suggestedIds = new Set(p.models.map(m => m.id));
  const live = liveModels.providerId === p.id ? liveModels.ids.filter(id => !suggestedIds.has(id)) : [];
  if (live.length) {
    const grp = document.createElement('optgroup');
    grp.label = `From your ${p.name.replace(/\s*\(.*\)$/, '')} account (${live.length})`;
    live.forEach(id => {
      const opt = document.createElement('option');
      opt.value = id; opt.textContent = id;
      grp.appendChild(opt);
    });
    sel.appendChild(grp);
  }

  const other = document.createElement('option');
  other.value = CUSTOM_MODEL; other.textContent = 'Custom model ID…';
  sel.appendChild(other);

  const want = selected === p.model ? '' : (selected || '');
  const known = Array.from(sel.querySelectorAll('option')).some(o => o.value === want);
  if (known) { sel.value = want; custom.hidden = true; }
  else { sel.value = CUSTOM_MODEL; custom.value = want; custom.hidden = false; }
}

function onModelSelectChanged() {
  const custom = $('newKeyModel');
  const isCustom = $('newKeyModelSelect').value === CUSTOM_MODEL;
  custom.hidden = !isCustom;
  if (isCustom) custom.focus();
  const p = getProvider(formProviderId());
  const v = p ? modelSupportsVision(p, currentFormModel()) : null;
  setModelHint(v === false ? 'This model is text only: it can convert typed formulas but not images.' : '');
}

async function loadLiveModels() {
  const p = getProvider(formProviderId());
  if (!p) { setModelHint('Choose a provider first.', 'err'); return; }
  const { value, error } = await formKeyValue();
  if (error) { setModelHint(error, 'err'); return; }
  const btn = $('loadModels');
  const keep = currentFormModel();
  btn.disabled = true; btn.textContent = 'Loading…';
  setModelHint('');
  try {
    const ids = await listModels(p, value);
    liveModels = { providerId: p.id, ids };
    renderModelSelect(keep);
    setModelHint(`✓ Key works. ${ids.length} model${ids.length === 1 ? '' : 's'} available.`, 'ok');
  } catch (err) {
    setModelHint(err.message + ' You can still pick a suggestion or enter a custom ID.', 'err');
  } finally {
    btn.textContent = '↻ Load models';
    btn.disabled = !p.modelsUrl;
  }
}

function setModelHint(msg, kind) {
  const el = $('modelHint');
  el.textContent = msg;
  el.className = 'provider-hint' + (kind ? ' ' + kind : '');
}

function setFormWarning(msg) {
  const el = $('keyFormWarning');
  el.textContent = msg; el.classList.toggle('visible', !!msg);
}

// Warn (without blocking) when a key's prefix belongs to a different provider.
function checkKeyMatchesProvider() {
  const chosen = $('newKeyProvider').value;
  const { value } = sanitizeKey($('newKeyValue').value);
  const detected = detectProviderId(value);
  if (!value) { setFormWarning(''); return; }
  if (chosen === 'auto') {
    setFormWarning(detected ? 'Detected: ' + getProvider(detected).name : 'Prefix not recognised. Please choose the provider from the list.');
    return;
  }
  // Bare "sk-" also matches DeepSeek, so only warn on a distinctive prefix.
  const distinctive = detected && !(detected === 'openai' && chosen === 'deepseek');
  if (distinctive && detected !== chosen) {
    setFormWarning('This looks like a ' + getProvider(detected).name + ' key, not ' + getProvider(chosen).name + '.');
  } else {
    setFormWarning('');
  }
}

async function saveKeyForm() {
  const { value, error } = await formKeyValue();
  if (error) { showStatus(error, 'error'); return; }

  let providerId = $('newKeyProvider').value;
  if (providerId === 'auto') {
    providerId = detectProviderId(value);
    if (!providerId) { showStatus('Could not detect the provider from this key. Please choose it from the Provider list.', 'error'); return; }
  }
  const provider = getProvider(providerId);
  if (!provider) { showStatus('Unknown provider.', 'error'); return; }
  if (!provider.supported) { showStatus(provider.note || provider.name + ' is not supported.', 'error'); return; }

  let model = currentFormModel();
  if ($('newKeyModelSelect').value === CUSTOM_MODEL && !model) { showStatus('Enter a model ID, or pick one from the list.', 'error'); return; }
  if (/\s/.test(model)) { showStatus('Model names cannot contain spaces.', 'error'); return; }
  if (model === provider.model) model = '';

  const { apiKeys = [], activeKeyId = null } = await chrome.storage.local.get(['apiKeys', 'activeKeyId']);
  const dup = apiKeys.find(k => k.id !== editingKeyId && k.value === value && k.provider === providerId && (k.model || '') === model);
  if (dup) { showStatus(`This key and model are already saved as "${dup.name}".`, 'error'); return; }

  const name = $('newKeyName').value.trim() || provider.name.replace(/\s*\(.*\)$/, '');
  let updated, activeId, verb;
  if (editingKeyId && apiKeys.some(k => k.id === editingKeyId)) {
    updated = apiKeys.map(k => k.id === editingKeyId ? { ...k, name, value, provider: providerId, model } : k);
    activeId = activeKeyId || editingKeyId;
    verb = 'updated';
  } else {
    const id = 'key_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    updated = [...apiKeys, { id, name, value, provider: providerId, model }];
    activeId = id;
    verb = 'saved and active';
  }
  await chrome.storage.local.set({ apiKeys: updated, activeKeyId: activeId });
  renderKeySelect(updated, activeId); updateActivePill(updated, activeId);
  closeAddKeyForm();
  showStatus(`"${name}" (${provider.name} · ${model || provider.model}) ${verb}.`, 'success'); setTimeout(hideStatus, 2400);
}

function providerLabel(k) {
  const p = getProvider(k.provider);
  return p ? p.name.replace(/\s*\(.*\)$/, '') : 'Unknown';
}

function maskKey(v) {
  return v.length <= 12 ? v.slice(0, 4) + '…' : v.slice(0, 8) + '…' + v.slice(-4);
}

function renderKeySelect(keys, activeId) {
  const sel = $('keySelect'); sel.innerHTML = '';
  $('editKey').disabled = !keys.length;
  $('delKey').disabled = !keys.length;
  if (!keys.length) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = '— no keys saved —';
    sel.appendChild(opt); return;
  }
  keys.forEach(k => {
    const opt = document.createElement('option');
    opt.value = k.id;
    const p = getProvider(k.provider);
    opt.textContent = p?.supported
      ? `${k.name} [${providerLabel(k)} · ${k.model || p.model}] (${maskKey(k.value)})`
      : `⚠ ${k.name} [${providerLabel(k)} — not supported] (${maskKey(k.value)})`;
    if (k.id === activeId) opt.selected = true;
    sel.appendChild(opt);
  });
}

function updateActivePill(keys, activeId) {
  const key = keys.find(k => k.id === activeId);
  if (key) {
    const p = getProvider(key.provider);
    $('activeKeyName').textContent = key.name + ' · ' + providerLabel(key) + ' · ' + (p?.supported ? (key.model || p.model) : 'not supported, click ✎ to change');
    $('activeKeyPill').style.display = 'flex';
  } else {
    $('activeKeyPill').style.display = 'none';
  }
}

async function getActiveApiKey() {
  const { apiKeys = [], activeKeyId } = await chrome.storage.local.get(['apiKeys', 'activeKeyId']);
  const key = apiKeys.find(k => k.id === activeKeyId);
  if (!key) return null;
  return {
    value: key.value,
    provider: key.provider || detectProviderId(key.value) || LEGACY_DEFAULT_PROVIDER,
    model: key.model || ''
  };
}

// Returns an error string if the active key's model is known not to read images, else null.
// Models we don't know about (custom or live-listed) are allowed; the API decides.
function visionError(keyObj) {
  const p = getProvider(keyObj.provider);
  if (!p) return null;
  const model = keyObj.model || p.model;
  if (modelSupportsVision(p, model) !== false) return null;
  return `${model} (${p.name}) can't read images. Click ✎ to pick a vision model for this key, or switch to another key.`;
}

// ── Dropzone ──────────────────────────────────────────────────────────────────

function setupDropzone(dzId, inputId, wrapId, previewId, tabKey) {
  const dz = $(dzId);
  $(inputId).addEventListener('change', e => { if (e.target.files[0]) loadImageFile(e.target.files[0], wrapId, previewId, tabKey); });
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', e => {
    e.preventDefault(); dz.classList.remove('dragover');
    const f = e.dataTransfer.files[0];
    if (f?.type.startsWith('image/')) loadImageFile(f, wrapId, previewId, tabKey);
  });
}

function loadImageFile(file, wrapId, previewId, tabKey) {
  state[tabKey].mediaType = file.type || 'image/png';
  const reader = new FileReader();
  reader.onload = ev => {
    state[tabKey].base64 = ev.target.result.split(',')[1];
    $(previewId).src = ev.target.result;
    $(wrapId).classList.add('visible');
    state[tabKey].history = [];
    hideOutput(); hideStatus(); hideChatSection(); updateBtns();
  };
  reader.readAsDataURL(file);
}

function clearImage(tabKey) {
  state[tabKey].base64 = null;
  const prefix = tabKey === 'table' ? 'table' : 'formula';
  $(`${prefix}Preview`).src = '';
  $(`${prefix}PreviewWrap`).classList.remove('visible');
  $(`${prefix}ImageInput`).value = '';
  state[tabKey].history = [];
  hideOutput(); hideChatSection(); hideStatus(); updateBtns();
}

function handleGlobalPaste(e) {
  if (document.activeElement === $('mathInput') || document.activeElement === $('chatInput')) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile(); if (!file) continue;
      if (activeTab === 'table') { loadImageFile(file, 'tablePreviewWrap', 'tablePreview', 'table'); flash('tableDropzone'); }
      else { loadImageFile(file, 'formulaPreviewWrap', 'formulaPreview', 'formula'); flash('formulaDropzone'); }
      break;
    }
  }
}

function flash(dzId) { const dz = $(dzId); dz.classList.add('dragover'); setTimeout(() => dz.classList.remove('dragover'), 450); }

function updateBtns() { $('convertTable').disabled = !state.table.base64; updateFormulaBtn(); }
function updateFormulaBtn() { $('convertFormula').disabled = !(state.formula.base64 || $('mathInput').value.trim()); }

// ── Convert: Table ────────────────────────────────────────────────────────────

async function convertTable() {
  const apiKey = await getActiveApiKey();
  if (!apiKey) { showStatus('Please add and select an API key first.', 'error'); return; }
  if (!state.table.base64) { showStatus('Please provide a table image.', 'error'); return; }
  const vErr = visionError(apiKey);
  if (vErr) { showStatus(vErr, 'error'); return; }

  setLoading('convertTable', true);
  hideOutput(); hideStatus(); hideChatSection();
  state.table.history = [];
  state.table.historyId = null;

  try {
    const userContent = [
      { type: 'image', source: { type: 'base64', media_type: state.table.mediaType, data: state.table.base64 } },
      { type: 'text', text: `Convert this table image into a complete, compilable LaTeX tabular environment.\nYour output must be a pixel-perfect faithful reproduction of the table in the image — same structure, same content, same visual style.\n${TABLE_STYLE}\nReturn ONLY the LaTeX code — no explanation, no markdown fences.` }
    ];
    state.table.history = [{ role: 'user', content: userContent }];
    const latex = await callAI(apiKey, state.table.history);
    state.table.history.push({ role: 'assistant', content: latex });
    showOutput(latex); showChatSection();
    state.table.historyId = await addToHistory('table', latex, 'table image');
  } catch (err) {
    showStatus('Error: ' + err.message, 'error');
  } finally {
    setLoading('convertTable', false);
  }
}

// ── Convert: Formula ──────────────────────────────────────────────────────────

async function convertFormula() {
  const apiKey = await getActiveApiKey();
  if (!apiKey) { showStatus('Please add and select an API key first.', 'error'); return; }
  const hasImage = !!state.formula.base64;
  const textInput = $('mathInput').value.trim();
  if (!hasImage && !textInput) { showStatus('Please provide an image or text.', 'error'); return; }
  if (hasImage) {
    const vErr = visionError(apiKey);
    if (vErr) { showStatus(vErr + (textInput ? ' Or clear the image to convert the typed text only.' : ''), 'error'); return; }
  }

  setLoading('convertFormula', true);
  hideOutput(); hideStatus(); hideChatSection();
  state.formula.history = [];
  state.formula.historyId = null;

  try {
    let userContent;
    if (hasImage) {
      const hint = textInput ? `\nAdditional context: "${textInput}"` : '';
      userContent = [
        { type: 'image', source: { type: 'base64', media_type: state.formula.mediaType, data: state.formula.base64 } },
        { type: 'text', text: `Convert this mathematical formula image into clean, compilable LaTeX.${hint}\nYour output must faithfully and exactly reproduce every symbol, structure, and notation visible in the image.\n${FORMULA_STYLE}\nReturn ONLY the LaTeX code — no explanation, no markdown fences.` }
      ];
    } else {
      userContent = `Convert the following mathematical description into clean, compilable LaTeX, producing output that exactly matches what would be expected for the described expression.\n${FORMULA_STYLE}\nReturn ONLY the LaTeX code — no explanation, no markdown fences.\n\nDescription: ${textInput}`;
    }
    state.formula.history = [{ role: 'user', content: userContent }];
    const latex = await callAI(apiKey, state.formula.history);
    state.formula.history.push({ role: 'assistant', content: latex });
    showOutput(latex); showChatSection();
    state.formula.historyId = await addToHistory('formula', latex, hasImage ? 'formula image' : textInput.slice(0, 50));
  } catch (err) {
    showStatus('Error: ' + err.message, 'error');
  } finally {
    setLoading('convertFormula', false);
  }
}

// ── Chat ──────────────────────────────────────────────────────────────────────

async function sendChatMessage() {
  const apiKey = await getActiveApiKey();
  if (!apiKey) { showStatus('Please add and select an API key first.', 'error'); return; }
  const input = $('chatInput').value.trim();
  if (!input) return;
  // Capture which conversation this message belongs to before awaiting, in case
  // the user switches tabs or opens another history item while it's in flight.
  const tab = activeTab;
  const history = state[tab].history;
  const historyId = state[tab].historyId;
  if (!history.length) return;

  const userMsg = { role: 'user', content: input };
  history.push(userMsg);
  const userBubble = appendBubble('user', input);
  $('chatInput').value = ''; $('chatInput').style.height = 'auto';
  $('sendChat').disabled = true;
  hideStatus();
  const typing = appendTyping();
  try {
    const refined = await callAI(apiKey, history);
    history.push({ role: 'assistant', content: refined });
    typing.remove();
    if (state[tab].history === history && activeTab === tab) { appendBubble('assistant', refined); showOutput(refined); }
    await updateHistoryEntry(historyId, refined);
  } catch (err) {
    typing.remove();
    // Roll back the unanswered message so a retry doesn't send it twice,
    // and give the text back to the user.
    const i = history.lastIndexOf(userMsg);
    if (i !== -1) history.splice(i, 1);
    userBubble.remove();
    if (!$('chatInput').value) $('chatInput').value = input;
    showStatus('Error: ' + err.message, 'error');
  } finally {
    $('sendChat').disabled = false;
  }
}

function appendBubble(role, text) {
  const box = $('chatMessages');
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  const copyFooter = role === 'assistant'
    ? `<div class="msg-footer"><button class="btn-copy-bubble" title="Copy">Copy</button></div>`
    : '';
  el.innerHTML = `<span class="msg-label">${role === 'user' ? 'You' : 'AI'}</span><div class="msg-bubble">${esc(text)}</div>${copyFooter}`;
  if (role === 'assistant') {
    el.querySelector('.btn-copy-bubble').addEventListener('click', async function() {
      const btn = this;
      try { await navigator.clipboard.writeText(text); }
      catch (_) {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(ta); ta.focus(); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
      }
      btn.textContent = '✓ Copied'; btn.classList.add('copied');
      setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
    });
  }
  box.appendChild(el); box.scrollTop = box.scrollHeight; return el;
}

function appendTyping() {
  const box = $('chatMessages');
  const el = document.createElement('div');
  el.className = 'msg assistant typing';
  el.innerHTML = `<span class="msg-label">AI</span><div class="msg-bubble"><span class="dot"></span><span class="dot"></span><span class="dot"></span></div>`;
  box.appendChild(el); box.scrollTop = box.scrollHeight; return el;
}

const esc = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

// ── API routing ───────────────────────────────────────────────────────────────
// Internal message format is Anthropic-style:
//   { role: 'user'|'assistant', content: string | [{type:'text',text}|{type:'image',source:{type:'base64',media_type,data}}] }
// Each adapter translates that into its provider's wire format.

const REQUEST_TIMEOUT_MS = 120000;

function stripFences(text) {
  return String(text || '').trim().replace(/^```[a-zA-Z]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
}

const hasImages = messages => messages.some(m => Array.isArray(m.content) && m.content.some(b => b.type === 'image'));

// Replace images with a text marker (used when continuing a chat on a text-only key).
function withoutImages(messages) {
  return messages.map(m => !Array.isArray(m.content) ? m : {
    ...m, content: m.content.map(b => b.type === 'image' ? { type: 'text', text: '[image omitted]' } : b)
  });
}

async function callAI(keyObj, messages) {
  const provider = getProvider(keyObj.provider);
  if (!provider) throw new Error(`Provider "${keyObj.provider}" is not recognised. Click ✎ to choose a provider for this key, or delete it.`);
  if (!provider.supported) throw new Error(`${provider.note || provider.name + ' is not supported.'} Click ✎ to move this key to another provider, or delete it.`);
  const model = keyObj.model || provider.model;

  if (hasImages(messages) && visionError(keyObj)) {
    // A fresh image conversion can't proceed; a follow-up chat can, since the
    // LaTeX from the first turn is already in the history.
    if (messages.length <= 1) throw new Error(visionError(keyObj));
    messages = withoutImages(messages);
  }

  const ctx = { provider, model, apiKey: keyObj.value };
  let text;
  switch (provider.format) {
    case 'anthropic': text = await callAnthropic(ctx, messages); break;
    case 'openai':    text = await callOpenAICompatible(ctx, messages); break;
    case 'gemini':    text = await callGemini(ctx, messages); break;
    case 'replicate': text = await callReplicate(ctx, messages); break;
    default: throw new Error(`No adapter for format "${provider.format}".`);
  }
  const out = stripFences(text);
  if (!out) throw new Error(`${provider.name} returned an empty response. Try again, or try a different model.`);
  return out;
}

// fetch with timeout + uniform, human-readable errors.
async function request(ctx, url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`${ctx.provider.name} did not respond within ${REQUEST_TIMEOUT_MS / 1000}s.`);
    throw new Error(`Could not reach ${ctx.provider.name}. Check your internet connection. (${err.message})`);
  } finally {
    clearTimeout(timer);
  }
  const raw = await res.text();
  let body = null;
  try { body = raw ? JSON.parse(raw) : null; } catch (_) { /* non-JSON body */ }
  if (!res.ok) throw new Error(describeHttpError(ctx, res.status, body, raw));
  if (body === null) throw new Error(`${ctx.provider.name} returned an unreadable response.`);
  return body;
}

function extractErrorMessage(body, raw) {
  if (body) {
    const e = body.error;
    if (typeof e === 'string') return e;
    if (e?.message) return e.message;
    if (body.message) return body.message;
    if (typeof body.detail === 'string') return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map(d => d.msg || JSON.stringify(d)).join('; ');
    if (body.title) return body.title;
    if (Array.isArray(body) && body[0]?.error?.message) return body[0].error.message;
  }
  return String(raw || '').slice(0, 200);
}

function describeHttpError(ctx, status, body, raw) {
  const name = ctx.provider.name;
  const detail = extractErrorMessage(body, raw);
  const suffix = detail ? ` — ${detail}` : '';
  if (status === 401 || status === 403) return `${name} rejected the API key (${status}). Make sure this is a valid ${name} key with access to "${ctx.model}"${suffix}`;
  if (status === 402) return `${name}: insufficient credits or billing not set up (402)${suffix}`;
  if (status === 404) return `${name} could not find model "${ctx.model}" (404). Click ✎ next to the key to choose a current model${suffix}`;
  if (status === 422 && ctx.provider.format === 'replicate') {
    return `Replicate model "${ctx.model}" doesn't accept this extension's inputs (prompt, image, max_tokens). ` +
      `Each Replicate model defines its own inputs; use a chat model that takes these, or leave the model blank for the default (${ctx.provider.model})${suffix}`;
  }
  if (status === 413) return `${name}: the image is too large (413). Try a smaller or cropped screenshot.`;
  if (status === 429) return `${name}: rate limit or quota exceeded (429). Wait a moment, or check your plan${suffix}`;
  if (status >= 500) return `${name} is having server problems (${status}). Please try again shortly${suffix}`;
  return `${name} error ${status}${suffix}`;
}

// ── Live model list ──────────────────────────────────────────────────────────
// Fetches the models a key can use. Doubles as a key check: a bad key fails here
// with the same readable 401 message as a conversion would.

// Non-chat models that show up in provider model lists.
const NON_CHAT_MODEL = /embed|tts|whisper|dall-e|moderation|transcri|realtime|audio|rerank|sora|gpt-image|imagen|veo-|davinci|babbage/i;

async function listModels(provider, apiKey) {
  if (!provider.modelsUrl) throw new Error(`${provider.name} has no model-list API.`);
  const ctx = { provider, model: '(model list)', apiKey };
  let headers;
  if (provider.format === 'anthropic') {
    headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  } else if (provider.format === 'gemini') {
    headers = { 'x-goog-api-key': apiKey };
  } else {
    headers = { 'Authorization': `Bearer ${apiKey}`, ...(provider.extraHeaders || {}) };
  }

  let data;
  try {
    data = await request(ctx, provider.modelsUrl, { headers });
  } catch (err) {
    if (/\(404\)/.test(err.message)) throw new Error(`${provider.name} didn't return a model list.`);
    throw err;
  }

  let items;
  if (provider.format === 'gemini') {
    items = (data.models || [])
      .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map(m => String(m.name || '').replace(/^models\//, ''));
  } else {
    const arr = Array.isArray(data) ? data : (data.data || data.models || []);
    items = arr
      // Together tags each model with a type; keep only text-generation ones.
      .filter(m => typeof m !== 'object' || !m.type || ['chat', 'language', 'code', 'model'].includes(m.type))
      .map(m => typeof m === 'string' ? m : (m.id || m.name));
  }
  const ids = [...new Set(items.filter(id => id && !NON_CHAT_MODEL.test(id)))].sort((a, b) => a.localeCompare(b));
  if (!ids.length) throw new Error(`${provider.name} returned no chat models for this key.`);
  return ids;
}

// ── Anthropic ────────────────────────────────────────────────────────────────
async function callAnthropic(ctx, messages) {
  const data = await request(ctx, ctx.provider.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ctx.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    },
    body: JSON.stringify({ model: ctx.model, max_tokens: ctx.provider.maxTokens, messages })
  });
  return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
}

// ── OpenAI and every OpenAI-compatible provider ──────────────────────────────
function toOpenAIMessages(messages, imageUrlAsString) {
  return messages.map(m => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    if (!Array.isArray(m.content)) return { role: m.role, content: String(m.content ?? '') };
    // Assistant turns must be plain strings for several providers.
    if (m.role === 'assistant') return { role: m.role, content: m.content.filter(b => b.type === 'text').map(b => b.text).join('') };
    return {
      role: m.role,
      content: m.content.map(b => {
        if (b.type === 'text') return { type: 'text', text: b.text };
        if (b.type === 'image' && b.source?.type === 'base64') {
          const url = `data:${b.source.media_type};base64,${b.source.data}`;
          return { type: 'image_url', image_url: imageUrlAsString ? url : { url } };
        }
        return null;
      }).filter(Boolean)
    };
  });
}

async function callOpenAICompatible(ctx, messages) {
  const p = ctx.provider;
  const body = { model: ctx.model, messages: toOpenAIMessages(messages, p.imageUrlAsString) };
  // OpenAI's newer models only accept max_completion_tokens; others expect max_tokens.
  if (p.id === 'openai') body.max_completion_tokens = p.maxTokens;
  else body.max_tokens = p.maxTokens;

  const data = await request(ctx, p.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${ctx.apiKey}`, ...(p.extraHeaders || {}) },
    body: JSON.stringify(body)
  });
  // Some gateways return 200 with an error object.
  if (data.error) throw new Error(`${p.name}: ${extractErrorMessage(data)}`);
  const content = data.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map(c => (typeof c === 'string' ? c : c.text || '')).join('');
  return content || '';
}

// ── Google Gemini ────────────────────────────────────────────────────────────
async function callGemini(ctx, messages) {
  const contents = messages.map(m => {
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (typeof m.content === 'string') return { role, parts: [{ text: m.content }] };
    if (!Array.isArray(m.content)) return { role, parts: [{ text: String(m.content ?? '') }] };
    return { role, parts: m.content.map(b => {
      if (b.type === 'text') return { text: b.text };
      if (b.type === 'image' && b.source?.type === 'base64') return { inline_data: { mime_type: b.source.media_type, data: b.source.data } };
      return null;
    }).filter(Boolean) };
  });
  const modelPath = encodeURIComponent(ctx.model.replace(/^models\//, ''));
  const data = await request(ctx, ctx.provider.endpoint.replace('{model}', modelPath), {
    method: 'POST',
    // Key goes in a header rather than the URL so it never lands in logs/history.
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ctx.apiKey },
    body: JSON.stringify({ contents, generationConfig: { maxOutputTokens: ctx.provider.maxTokens } })
  });
  const cand = data.candidates?.[0];
  if (!cand) {
    const reason = data.promptFeedback?.blockReason;
    throw new Error(reason ? `Gemini blocked the request (${reason}).` : 'Gemini returned no candidates.');
  }
  return (cand.content?.parts || []).map(p => p.text || '').join('');
}

// ── Replicate ────────────────────────────────────────────────────────────────
// Replicate runs arbitrary models with per-model input schemas. We send
// { prompt, image, max_tokens }, which the default model accepts; a model with a
// different schema is rejected with 422, which describeHttpError explains.
// The conversation is flattened into one prompt; the first image is sent as a data URI.
async function callReplicate(ctx, messages) {
  const textOf = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n') : String(c ?? ''));
  let image = null;
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    const img = m.content.find(b => b.type === 'image' && b.source?.type === 'base64');
    if (img) { image = `data:${img.source.media_type};base64,${img.source.data}`; break; }
  }
  const prompt = messages.length === 1
    ? textOf(messages[0].content)
    : messages.slice(0, -1).map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${textOf(m.content)}`).join('\n\n')
      + `\n\nUser: ${textOf(messages[messages.length - 1].content)}\n\nRespond to the last user message.`;

  const input = { prompt, max_tokens: ctx.provider.maxTokens };
  if (image) input.image = image;

  // "owner/name" → official-model endpoint; "owner/name:version" → versioned endpoint.
  const [modelName, version] = ctx.model.split(':');
  const url = version ? 'https://api.replicate.com/v1/predictions' : ctx.provider.endpoint.replace('{model}', modelName);
  const payload = version ? { version, input } : { input };
  const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${ctx.apiKey}`, 'Prefer': 'wait=60' };

  let pred = await request(ctx, url, { method: 'POST', headers, body: JSON.stringify(payload) });
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;
  while (['starting', 'processing'].includes(pred.status)) {
    if (Date.now() > deadline) throw new Error(`Replicate did not finish within ${REQUEST_TIMEOUT_MS / 1000}s.`);
    if (!pred.urls?.get) throw new Error('Replicate returned an unfinished prediction without a status URL.');
    await new Promise(r => setTimeout(r, 1500));
    pred = await request(ctx, pred.urls.get, { headers: { 'Authorization': `Bearer ${ctx.apiKey}` } });
  }
  if (pred.status !== 'succeeded') throw new Error(`Replicate prediction ${pred.status || 'failed'}${pred.error ? ': ' + pred.error : ''}`);
  const out = pred.output;
  return Array.isArray(out) ? out.join('') : String(out ?? '');
}

// ── UI ────────────────────────────────────────────────────────────────────────

function showOutput(latex) {
  $('outputCode').textContent = latex;
  $('outputSection').classList.add('visible');
  hideStatus();
}

function hideOutput() { $('outputSection').classList.remove('visible'); }
function showChatSection() { $('chatMessages').innerHTML = ''; $('chatSection').classList.add('visible'); }
function hideChatSection() { $('chatSection').classList.remove('visible'); $('chatMessages').innerHTML = ''; }

function clearAll() {
  hideOutput(); hideChatSection();
  state[activeTab].history = [];
}

function clearChatOnly() {
  $('chatMessages').innerHTML = '';
  if (state[activeTab].history.length > 2) state[activeTab].history = state[activeTab].history.slice(0, 2);
}

function restoreTabView(tab) {
  hideStatus();
  const history = state[tab].history;
  if (!history.length) { hideOutput(); hideChatSection(); return; }
  const last = [...history].reverse().find(m => m.role === 'assistant');
  if (last) {
    showOutput(typeof last.content === 'string' ? last.content : '');
    showChatSection();
    history.slice(2).forEach(m => appendBubble(m.role, typeof m.content === 'string' ? m.content : '[image]'));
  }
}

function showStatus(msg, type) { const s = $('status'); s.textContent = msg; s.className = `status ${type}`; }
function hideStatus() { $('status').className = 'status'; }

function setLoading(btnId, loading) {
  const btn = $(btnId);
  btn.disabled = loading;
  if (loading) { btn.dataset.orig = btn.textContent; btn.textContent = 'Converting…'; btn.classList.add('loading'); }
  else { btn.textContent = btn.dataset.orig || btn.textContent; btn.classList.remove('loading'); updateBtns(); }
}

// Copy without clipboardWrite permission — uses execCommand fallback
async function copyOutput() {
  const code = $('outputCode').textContent;
  let success = false;
  try {
    await navigator.clipboard.writeText(code);
    success = true;
  } catch (_) {
    // Fallback: create a temporary textarea and use execCommand
    const ta = document.createElement('textarea');
    ta.value = code;
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    try { success = document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
  }
  if (success) {
    $('copyBtn').textContent = '✓ Copied!';
    setTimeout(() => { $('copyBtn').textContent = 'Copy'; }, 2000);
  }
}
