// popup.js — LaTeX Converter

const $ = id => document.getElementById(id);

const state = {
  table:   { base64: null, mediaType: 'image/png', history: [] },
  formula: { base64: null, mediaType: 'image/png', history: [] }
};
let activeTab = 'table';

const MAX_HISTORY = 3;
const SK = { mathInput: 'saved_mathInput', history: 'saved_requests' };

// ── Style + fidelity rules baked into every prompt ───────────────────────────
const TABLE_STYLE = `Fidelity rules (highest priority):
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
- Use \\\\ to separate rows and columns.
- Use \\hline for horizontal rules that are present and | for column separators that are present in the image. Note gray color separators in the images are not considered to be present. 
  Only black color of table separators are considered to be present.
  Do NOT show the separators of columns or rows if they are not present in the images.
- Ensure that the table structure and font formatting exactly match the input images. 
  This includes correctly applying styles such as bold and italic wherever they appear in the original.
- Ensure the colors are matching too. You may import \\usepackage[dvipsnames]{xcolor} and add a comment (starting with \%)
  that this need to be added to the preamble.
  For example, you may set "red text" in red color following \\textcolor{red}{red text}.
- Use \\begin{table}[h!]\\centering ... \\caption{}\\end{table} outer wrapper
- Inside the wrapper use \\begin{tabular}{...} ... \\end{tabular}
- Do NOT use booktabs, longtable, or any non-standard packages`;

const FORMULA_STYLE = `Fidelity rules (highest priority):
- Reproduce the formula EXACTLY as shown — every symbol, subscript, superscript, operator, and limit must match the image precisely
- - Make sure the style and format of the formulas are consistent with the input images.
- Preserve the exact structure: fractions, integrals, sums, products, matrices, etc. must mirror the image layout
- Do not simplify, rearrange, or omit any part of the expression

Math protection rules (apply always):
- All inline math symbols, inequalities, and operators that appear within text or labels must be wrapped in $ $
- This includes standalone inequalities, variables, Greek letters, and any LaTeX math command appearing inline
- Examples: $x$, $\leq 0$, $\alpha$, $f(x) = x^2$

Formatting rules (apply always):
- Wrap standalone display equations in \\begin{equation} ... \\end{equation}
- Use \\begin{align} for multi-line or multiple equations, aligning on & at the = sign
- Use $ ... $ for inline math fragments within text
- Use \\begin{cases} for piecewise expressions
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
    });
    list.insertBefore(el, empty);
  });
}

// ── Key Manager ───────────────────────────────────────────────────────────────

async function initKeyManager() {
  const { apiKeys = [], activeKeyId = null } = await chrome.storage.local.get(['apiKeys', 'activeKeyId']);
  renderKeySelect(apiKeys, activeKeyId);
  updateActivePill(apiKeys, activeKeyId);

  $('toggleAddKey').addEventListener('click', () => {
    const form = $('addKeyForm'), isOpen = form.classList.contains('open');
    form.classList.toggle('open', !isOpen);
    $('toggleAddKey').textContent = isOpen ? '+ Add Key' : '✕ Cancel';
    if (!isOpen) $('newKeyName').focus();
  });
  $('cancelAddKey').addEventListener('click', () => {
    $('addKeyForm').classList.remove('open');
    $('toggleAddKey').textContent = '+ Add Key';
    $('newKeyName').value = ''; $('newKeyValue').value = '';
  });
  $('saveNewKey').addEventListener('click', saveNewKey);
  $('newKeyValue').addEventListener('keydown', e => { if (e.key === 'Enter') saveNewKey(); });

  $('keySelect').addEventListener('change', async () => {
    const id = $('keySelect').value; if (!id) return;
    const { apiKeys = [] } = await chrome.storage.local.get('apiKeys');
    await chrome.storage.local.set({ activeKeyId: id });
    updateActivePill(apiKeys, id);
    showStatus('Switched to ' + (apiKeys.find(k => k.id === id)?.name || id), 'success');
    setTimeout(hideStatus, 1800);
  });

  $('delKey').addEventListener('click', async () => {
    const id = $('keySelect').value; if (!id) return;
    const { apiKeys = [] } = await chrome.storage.local.get(['apiKeys']);
    const updated = apiKeys.filter(k => k.id !== id);
    await chrome.storage.local.set({ apiKeys: updated, activeKeyId: updated[0]?.id || null });
    renderKeySelect(updated, updated[0]?.id || null);
    updateActivePill(updated, updated[0]?.id || null);
    showStatus('Key removed.', 'success'); setTimeout(hideStatus, 1800);
  });
}

async function saveNewKey() {
  const name = $('newKeyName').value.trim() || 'Key ' + Date.now();
  const value = $('newKeyValue').value.trim();
  if (!value) { showStatus('Enter an API key value.', 'error'); return; }
  const { apiKeys = [] } = await chrome.storage.local.get('apiKeys');
  const id = 'key_' + Date.now();
  const updated = [...apiKeys, { id, name, value }];
  await chrome.storage.local.set({ apiKeys: updated, activeKeyId: id });
  renderKeySelect(updated, id); updateActivePill(updated, id);
  $('addKeyForm').classList.remove('open'); $('toggleAddKey').textContent = '+ Add Key';
  $('newKeyName').value = ''; $('newKeyValue').value = '';
  showStatus(`"${name}" saved and active.`, 'success'); setTimeout(hideStatus, 2000);
}

function providerLabel(v) {
  if (!v) return 'Anthropic';
  if (v.startsWith('AIza')) return 'Gemini';
  if (v.startsWith('sk-proj-') || (v.startsWith('sk-') && !v.startsWith('sk-ant-'))) return 'OpenAI';
  return 'Anthropic';
}

function renderKeySelect(keys, activeId) {
  const sel = $('keySelect'); sel.innerHTML = '';
  if (!keys.length) { sel.innerHTML = '<option value="">— no keys saved —</option>'; return; }
  keys.forEach(k => {
    const opt = document.createElement('option');
    opt.value = k.id;
    opt.textContent = k.name + ' [' + providerLabel(k.value) + '] (' + k.value.slice(0, 10) + '…)';
    if (k.id === activeId) opt.selected = true;
    sel.appendChild(opt);
  });
}

function updateActivePill(keys, activeId) {
  const key = keys.find(k => k.id === activeId);
  if (key) {
    $('activeKeyName').textContent = key.name + ' · ' + providerLabel(key.value);
    $('activeKeyPill').style.display = 'flex';
  } else {
    $('activeKeyPill').style.display = 'none';
  }
}

async function getActiveApiKey() {
  const { apiKeys = [], activeKeyId } = await chrome.storage.local.get(['apiKeys', 'activeKeyId']);
  const key = apiKeys.find(k => k.id === activeKeyId);
  if (!key) return null;
  return { value: key.value, provider: detectProvider(key.value) };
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

  setLoading('convertTable', true);
  hideOutput(); hideStatus(); hideChatSection();
  state.table.history = [];

  try {
    const userContent = [
      { type: 'image', source: { type: 'base64', media_type: state.table.mediaType, data: state.table.base64 } },
      { type: 'text', text: `Convert this table image into a complete, compilable LaTeX tabular environment.\nYour output must be a pixel-perfect faithful reproduction of the table in the image — same structure, same content, same visual style.\n${TABLE_STYLE}\nReturn ONLY the LaTeX code — no explanation, no markdown fences.` }
    ];
    state.table.history = [{ role: 'user', content: userContent }];
    const latex = await callAI(apiKey, state.table.history);
    state.table.history.push({ role: 'assistant', content: latex });
    showOutput(latex); showChatSection();
    await addToHistory('table', latex, 'table image');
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

  setLoading('convertFormula', true);
  hideOutput(); hideStatus(); hideChatSection();
  state.formula.history = [];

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
    await addToHistory('formula', latex, hasImage ? 'formula image' : textInput.slice(0, 50));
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
  const history = state[activeTab].history;
  if (!history.length) return;

  history.push({ role: 'user', content: input });
  appendBubble('user', input);
  $('chatInput').value = ''; $('chatInput').style.height = 'auto';
  $('sendChat').disabled = true;
  const typing = appendTyping();
  try {
    const refined = await callAI(apiKey, history);
    history.push({ role: 'assistant', content: refined });
    typing.remove(); appendBubble('assistant', refined); showOutput(refined);
    const { [SK.history]: items = [] } = await chrome.storage.local.get(SK.history);
    if (items.length > 0) { items[0].latex = refined; await chrome.storage.local.set({ [SK.history]: items }); await renderHistory(); }
  } catch (err) {
    typing.remove(); appendBubble('assistant', '⚠ ' + err.message);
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

function detectProvider(v) {
  if (!v) return 'anthropic';
  if (v.startsWith('AIza')) return 'gemini';
  if (v.startsWith('sk-proj-') || (v.startsWith('sk-') && !v.startsWith('sk-ant-'))) return 'openai';
  return 'anthropic';
}

function stripFences(text) { return text.replace(/^```(?:latex)?\n?/i, '').replace(/\n?```$/i, '').trim(); }

async function callAI(keyObj, messages) {
  const apiKey = typeof keyObj === 'string' ? keyObj : keyObj.value;
  const provider = typeof keyObj === 'object' && keyObj.provider ? keyObj.provider : detectProvider(apiKey);
  if (provider === 'openai') return callOpenAI(apiKey, messages);
  if (provider === 'gemini') return callGemini(apiKey, messages);
  return callAnthropic(apiKey, messages);
}

async function callAnthropic(apiKey, messages) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({ model: 'claude-sonnet-4-20250514', max_tokens: 8192, messages })
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e?.error?.message || `Anthropic error ${res.status}`); }
  return stripFences((await res.json()).content.filter(b => b.type === 'text').map(b => b.text).join(''));
}

async function callOpenAI(apiKey, messages) {
  const oaiMessages = messages.map(m => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    if (!Array.isArray(m.content)) return { role: m.role, content: String(m.content) };
    return { role: m.role, content: m.content.map(b => {
      if (b.type === 'text') return { type: 'text', text: b.text };
      if (b.type === 'image' && b.source?.type === 'base64') return { type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } };
      return null;
    }).filter(Boolean) };
  });
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({ model: 'gpt-4o', max_tokens: 16384, messages: oaiMessages })
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e?.error?.message || `OpenAI error ${res.status}`); }
  return stripFences((await res.json()).choices?.[0]?.message?.content || '');
}

async function callGemini(apiKey, messages) {
  const contents = messages.map(m => {
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (typeof m.content === 'string') return { role, parts: [{ text: m.content }] };
    if (!Array.isArray(m.content)) return { role, parts: [{ text: String(m.content) }] };
    return { role, parts: m.content.map(b => {
      if (b.type === 'text') return { text: b.text };
      if (b.type === 'image' && b.source?.type === 'base64') return { inline_data: { mime_type: b.source.media_type, data: b.source.data } };
      return null;
    }).filter(Boolean) };
  });
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents, generationConfig: { maxOutputTokens: 8192 } })
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e?.error?.message || `Gemini error ${res.status}`); }
  return stripFences((await res.json()).candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '');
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
