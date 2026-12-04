// sheet-ui.js — the spreadsheet grid of the Sheet view. It edits the table model
// from sheet.js and reports every change with onChange(model, label); popup.js
// turns that into code, a version (Undo/Redo) and a saved session.
//
// Keys: arrows move (Shift extends), Enter/F2 or typing edits, Enter/Tab save
// and move, Esc cancels, Delete clears, Cmd/Ctrl+C/X/V copy/cut/paste cells
// (tab-separated, so Excel and Google Sheets understand them), Cmd/Ctrl+B/I,
// Cmd/Ctrl+Z / Shift+Cmd/Ctrl+Z undo/redo.
//
// Lines: every edge between cells is a thin strip over the grid (.sheet-edge).
// Clicking one selects it; further clicks (or dragging along edges) add or remove
// edges, a double-click takes the whole line, Esc or a click on a cell finishes.
// The Lines bar sets the selected edges to none / a line / a double line.

/* global SHEET_API */
// The colour palette: [hex, name]. A row of strong colours (text, lines), a row of light ones (fills),
// and more behind "More…".
const SHEET_SWATCHES = [
  ['#000000', 'Black'], ['#d32f2f', 'Red'], ['#f57c00', 'Orange'], ['#388e3c', 'Green'], ['#1976d2', 'Blue'], ['#7b1fa2', 'Purple'],
  ['#eeeeee', 'Light grey'], ['#ffcdd2', 'Light red'], ['#fff9c4', 'Light yellow'], ['#c8e6c9', 'Light green'], ['#bbdefb', 'Light blue'], ['#e1bee7', 'Light purple']
];
const SHEET_SWATCHES_MORE = [
  ['#595959', 'Dark grey'], ['#a6a6a6', 'Grey'], ['#c49000', 'Gold'], ['#00897b', 'Teal'], ['#283593', 'Navy'], ['#c2185b', 'Pink'],
  ['#6d4c41', 'Brown'], ['#ffe0b2', 'Light orange']
];
const SHEET_COLOR_TARGETS = { color: 'Text colour', bg: 'Fill colour', lines: 'Line colour' };
function createSheetView(host, { onChange, onStatus = () => {}, onUndo = () => {}, onRedo = () => {}, getFormat = () => '', onTab = () => {} }) {
  const S = typeof SHEET_API !== 'undefined' ? SHEET_API : require('./sheet.js');
  let model = S.emptyModel();
  let sel = { r0: 0, c0: 0, r1: 0, c1: 0, fr: 0, fc: 0 };   // range + focus (anchor of the selection)
  let editing = null;                                       // { r, c, input, original }
  let dragging = false;
  let edgeSel = new Set();                                  // selected edge ids ('h:r:c', 'v:r:k')
  let edgeDrag = null;
  let lastEdgesHtml = '';
  let colorTarget = 'color';                                // 'color' (text) | 'bg' (fill) | 'lines'
  let lastDown = null;                                      // the cell of the last click (for double-clicks)                                      // 'add' | 'remove' while dragging along edges

  host.classList.add('sheet');
  host.innerHTML = `
    <div class="sheet-tabs" role="tablist" aria-label="Tables" hidden></div>
    <div class="sheet-toolbar" role="toolbar" aria-label="Sheet tools">
      <span class="sheet-group">
        <button data-act="row-above" title="Insert row above">+ Row ↑</button>
        <button data-act="row-below" title="Insert row below">+ Row ↓</button>
        <button data-act="col-left" title="Insert column left">+ Col ←</button>
        <button data-act="col-right" title="Insert column right">+ Col →</button>
      </span>
      <span class="sheet-group">
        <button data-act="del-row" title="Delete selected rows">− Row</button>
        <button data-act="del-col" title="Delete selected columns">− Col</button>
      </span>
      <span class="sheet-group">
        <button data-act="move-up" title="Move row up">↑</button>
        <button data-act="move-down" title="Move row down">↓</button>
        <button data-act="move-left" title="Move column left">←</button>
        <button data-act="move-right" title="Move column right">→</button>
      </span>
      <span class="sheet-group">
        <button data-act="header" title="Header row on/off">Header</button>
        <button data-act="bold" title="Bold (Ctrl/Cmd+B)"><b>B</b></button>
        <button data-act="italic" title="Italic (Ctrl/Cmd+I)"><i>I</i></button>
        <button data-act="align-left" title="Align left">⟸</button>
        <button data-act="align-center" title="Align center">≡</button>
        <button data-act="align-right" title="Align right">⟹</button>
      </span>
      <span class="sheet-group sheet-colors">
        <button class="sheet-cbtn" data-pal="color" title="Text colour of the selected cells" aria-haspopup="true"><span class="sheet-cstack"><span class="sheet-cic">A</span><span class="sheet-cbar"></span></span><span class="sheet-caret">▾</span></button>
        <button class="sheet-cbtn" data-pal="bg" title="Fill colour of the selected cells" aria-haspopup="true"><span class="sheet-cstack"><span class="sheet-cic">▧</span><span class="sheet-cbar"></span></span><span class="sheet-caret">▾</span></button>
        <button class="sheet-cbtn" data-pal="lines" title="Line colour of the selected edges (with no edge selected: every edge of the selected cells)" aria-haspopup="true"><span class="sheet-cstack"><span class="sheet-cic">─</span><span class="sheet-cbar"></span></span><span class="sheet-caret">▾</span></button>
      </span>
    </div>
    <div class="sheet-toolbar sheet-edgebar" role="toolbar" aria-label="Lines">
      <span class="sheet-label">Lines</span>
      <span class="sheet-group">
        <button data-act="line-0" title="No line on the selected edges">None</button>
        <button data-act="line-1" title="A line on the selected edges">─ Line</button>
        <button data-act="line-2" title="A double line on the selected edges">═ Double</button>
      </span>
      <span class="sheet-group">
        <button data-act="edges-all" title="Select every edge of the selected cells">▦ All</button>
        <button data-act="edges-outline" title="Select the outer edges of the selected cells">□ Outline</button>
        <button data-act="edges-inner" title="Select the edges inside the selected cells">┼ Inside</button>
      </span>
    </div>
    <div class="sheet-palette" role="dialog" aria-label="Colour" hidden>
      <div class="sheet-label sheet-palette-title"></div>
      <div class="sheet-swatches">${SHEET_SWATCHES.map(([hex, nm]) => `<button class="sheet-swatch" data-color="${hex}" title="${nm} (${hex})" style="background:${hex}"></button>`).join('')}</div>
      <div class="sheet-palette-more" hidden>
        <div class="sheet-swatches">${SHEET_SWATCHES_MORE.map(([hex, nm]) => `<button class="sheet-swatch" data-color="${hex}" title="${nm} (${hex})" style="background:${hex}"></button>`).join('')}</div>
        <input class="sheet-hex" type="text" maxlength="7" placeholder="#rrggbb" spellcheck="false" title="Any colour as #rrggbb, then Enter" aria-label="Colour (hex)">
      </div>
      <div class="sheet-palette-foot">
        <button data-color="" class="sheet-nocolor"></button>
        <button data-more title="More colours and a #rrggbb field">More…</button>
      </div>
    </div>
    <label class="sheet-caption">Caption <input type="text" placeholder="(none)" spellcheck="false"></label>
    <div class="sheet-scroll" tabindex="0" aria-label="Table cells"><div class="sheet-canvas"><table class="sheet-grid"></table><div class="sheet-edges"></div></div></div>
    <div class="sheet-foot">
      <span class="sheet-hint"></span>
      <span class="sheet-group">
        <button data-act="copy-cells" title="Copy all cells as tab-separated text (paste into Excel or Google Sheets)">Copy cells</button>
        <button data-act="download-csv" title="Download the table as a .csv file">Download .csv</button>
      </span>
    </div>`;
  const grid = host.querySelector('.sheet-grid');
  const scroll = host.querySelector('.sheet-scroll');
  const caption = host.querySelector('.sheet-caption input');
  const edgesLayer = host.querySelector('.sheet-edges');
  const canvas = host.querySelector('.sheet-canvas');
  const palette = host.querySelector('.sheet-palette');
  const hexInput = palette.querySelector('.sheet-hex');
  const paletteMore = palette.querySelector('.sheet-palette-more');
  const hint = host.querySelector('.sheet-hint');
  const tabsBar = host.querySelector('.sheet-tabs');
  let tabKey = '';
  tabsBar.addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (b && !b.classList.contains('on')) { if (editing) finishEdit(true); onTab(+b.dataset.tab); }
  });

  const n = () => model.cols.length;
  const clampSel = () => {
    const R = model.rows.length - 1, C = n() - 1;
    const cl = (v, hi) => Math.max(0, Math.min(hi, v));
    sel = { r0: cl(sel.r0, R), r1: cl(sel.r1, R), c0: cl(sel.c0, C), c1: cl(sel.c1, C), fr: cl(sel.fr, R), fc: cl(sel.fc, C) };
  };
  const range = () => ({ r0: Math.min(sel.r0, sel.r1), r1: Math.max(sel.r0, sel.r1), c0: Math.min(sel.c0, sel.c1), c1: Math.max(sel.c0, sel.c1) });
  const colName = c => { let s = ''; c++; while (c > 0) { const k = (c - 1) % 26; s = String.fromCharCode(65 + k) + s; c = Math.floor((c - 1) / 26); } return s; };

  function commit(next, label) {
    if (!next) return false;
    model = S.normalize(next);
    clampSel();
    render();
    onChange(model, label);
    return true;
  }

  function render() {
    const own = S.ownerMap(model);
    const rg = range();
    let html = `<thead><tr><th class="sheet-corner" data-all="1" title="Select all"></th>${model.cols.map((col, c) =>
      `<th class="sheet-colhead${c >= rg.c0 && c <= rg.c1 ? ' on' : ''}" data-c="${c}" title="Column ${colName(c)} · ${col.align}">${colName(c)}</th>`).join('')}</tr></thead><tbody>`;
    model.rows.forEach((row, r) => {
      html += `<tr class="${row.header ? 'hdr' : ''}"><th class="sheet-rowhead${r >= rg.r0 && r <= rg.r1 ? ' on' : ''}" data-r="${r}" title="${row.header ? 'Header row' : 'Row ' + (r + 1)}">${r + 1}${row.header ? '<sup>H</sup>' : ''}</th>`;
      row.cells.forEach((cell, c) => {
        if (!cell || own[r][c][0] !== r || own[r][c][1] !== c) return;
        const st = [`text-align:${cell.align || model.cols[c].align || 'left'}`];
        if (cell.color) st.push(`color:${S.colorCss(cell.color) || cell.color}`);
        const bg = cell.bg || row.bg;
        if (bg) st.push(`background:${S.colorCss(bg) || bg}`);
        if (cell.bold || row.header) st.push('font-weight:700');
        if (cell.italic) st.push('font-style:italic');
        const inSel = r <= rg.r1 && r + cell.rowspan - 1 >= rg.r0 && c <= rg.c1 && c + cell.colspan - 1 >= rg.c0;
        const cur = own[sel.fr][sel.fc][0] === r && own[sel.fr][sel.fc][1] === c;
        html += `<td data-r="${r}" data-c="${c}"${cell.colspan > 1 ? ` colspan="${cell.colspan}"` : ''}${cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ''} class="${inSel ? 'sel' : ''}${cur ? ' cur' : ''}" style="${st.join(';')}">${S.textToHtml(cell.text) || ''}</td>`;
      });
      html += '</tr>';
    });
    grid.innerHTML = html + '</tbody>';
    if (document.activeElement !== caption) caption.value = model.caption || '';
    host.classList.toggle('edge-mode', edgeSel.size > 0);
    renderEdges();
    watchSizes();
    updateToolbar();
    const curEl = grid.querySelector('td.cur');
    if (curEl && typeof curEl.scrollIntoView === 'function') curEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function updateToolbar() {
    const rg = range();
    const single = rg.r0 === rg.r1, singleC = rg.c0 === rg.c1;
    const btn = a => host.querySelector(`[data-act="${a}"]`);
    btn('del-row').disabled = model.rows.length <= rg.r1 - rg.r0 + 1;
    btn('del-col').disabled = n() <= rg.c1 - rg.c0 + 1;
    btn('move-up').disabled = !single || rg.r0 === 0;
    btn('move-down').disabled = !single || rg.r0 === model.rows.length - 1;
    btn('move-left').disabled = !singleC || rg.c0 === 0;
    btn('move-right').disabled = !singleC || rg.c0 === n() - 1;
    const cells = S.rangeCells(model, rg);
    btn('bold').classList.toggle('on', cells.length > 0 && cells.every(c => c.bold));
    btn('italic').classList.toggle('on', cells.length > 0 && cells.every(c => c.italic));
    btn('header').classList.toggle('on', model.rows.slice(rg.r0, rg.r1 + 1).every(r => r.header));
    updateEdgeBar();
  }

  // ── Lines (edges) ────────────────────────────────────────────────────────
  // Strips over the grid, placed from the row and column headers' positions.
  function renderEdges() {
    const g = S.edgeGrid(model);
    // Forget selected edges that no longer exist (a merge, a deleted row …).
    for (const id of [...edgeSel]) {
      const [k, a, b] = id.split(':');
      if ((k === 'h' ? g.h[+a]?.[+b] : g.v[+a]?.[+b]) == null) edgeSel.delete(id);
    }
    const heads = [...grid.querySelectorAll('thead th[data-c]')], rowHeads = [...grid.querySelectorAll('tbody th[data-r]')];
    if (!heads.length || !rowHeads.length || typeof canvas.getBoundingClientRect !== 'function') { edgesLayer.innerHTML = lastEdgesHtml = ''; return; }
    const base = canvas.getBoundingClientRect();
    const xs = heads.map(th => th.getBoundingClientRect().left - base.left);
    xs.push(heads[heads.length - 1].getBoundingClientRect().right - base.left);
    const ys = rowHeads.map(th => th.getBoundingClientRect().top - base.top);
    ys.push(rowHeads[rowHeads.length - 1].getBoundingClientRect().bottom - base.top);
    const cls = w => (w >= 2 ? 'w2' : w >= 1 ? 'w1' : w > 0 ? 'w05' : 'w0');
    const lc = id => { const c = model.lineColors?.[id]; return c ? `;--lc:${S.colorCss(c) || c}` : ''; };
    const name = w => (w >= 2 ? 'double line' : w > 0 ? 'line' : 'no line');
    let html = '';
    g.h.forEach((row, r) => row.forEach((w, c) => {
      if (w == null) return;
      const id = `h:${r}:${c}`;
      html += `<div class="sheet-edge h ${cls(w)}${edgeSel.has(id) ? ' picked' : ''}" data-edge="${id}" title="Edge above ${r < model.rows.length ? 'row ' + (r + 1) : 'the table bottom'}, column ${colName(c)} · ${name(w)}" style="left:${xs[c] + 3}px;top:${ys[r] - 3}px;width:${Math.max(4, xs[c + 1] - xs[c] - 6)}px${lc(id)}"></div>`;
    }));
    g.v.forEach((row, r) => row.forEach((w, k) => {
      if (w == null) return;
      const id = `v:${r}:${k}`;
      html += `<div class="sheet-edge v ${cls(w)}${edgeSel.has(id) ? ' picked' : ''}" data-edge="${id}" title="Edge ${k === 0 ? 'left of column A' : 'right of column ' + colName(k - 1)}, row ${r + 1} · ${name(w)}" style="left:${xs[k] - 3}px;top:${ys[r] + 3}px;height:${Math.max(4, ys[r + 1] - ys[r] - 6)}px${lc(id)}"></div>`;
    }));
    // Only when something moved (hovered strips stay put otherwise).
    if (html !== lastEdgesHtml) { edgesLayer.innerHTML = html; lastEdgesHtml = html; }
  }
  let hadEdges = false;
  function paintEdgeSel() {
    edgesLayer.querySelectorAll('.sheet-edge').forEach(el => el.classList.toggle('picked', edgeSel.has(el.dataset.edge)));
    host.classList.toggle('edge-mode', edgeSel.size > 0);
    if (hadEdges !== edgeSel.size > 0) closePalette();
    hadEdges = edgeSel.size > 0;
    updateEdgeBar();
  }
  // Each colour button shows the colour of what is selected (the focused cell, or the first selected edge).
  function currentColor(target) {
    if (target === 'lines') {
      const id = edgeSel.size ? [...edgeSel][0] : null;
      return id ? (model.lineColors && model.lineColors[id]) || null : null;
    }
    const cell = model.rows[sel.fr] && model.rows[sel.fr].cells[sel.fc];
    return cell ? cell[target] || null : null;
  }
  function updateColorBar() {
    host.querySelectorAll('.sheet-cbtn').forEach(b => {
      const c = currentColor(b.dataset.pal);
      b.querySelector('.sheet-cbar').style.background = c || (b.dataset.pal === 'bg' ? 'transparent' : '#000');
      b.classList.toggle('on', b.dataset.pal === 'lines' && edgeSel.size > 0 || (!palette.hidden && b.dataset.pal === colorTarget));
    });
  }
  function applyColor(color) {
    if (editing) finishEdit(true);
    const c = color || null;
    if (colorTarget === 'lines') {
      const ids = edgeSel.size ? [...edgeSel] : S.edgesOfRange(model, range(), 'all');
      if (ids.length) commit(S.setEdgeColor(model, ids, c), `${c ? 'Line colour' : 'Line colour removed'} · ${ids.length} edge${ids.length === 1 ? '' : 's'}`);
    } else {
      commit(S.setCellColor(model, range(), colorTarget, c), colorTarget === 'bg' ? (c ? 'Fill' : 'Fill removed') : (c ? 'Text colour' : 'Text colour removed'));
    }
    closePalette();
    if (!edgeSel.size) scroll.focus({ preventScroll: true });
  }
  function setEdgeSel(ids) { edgeSel = new Set(ids); paintEdgeSel(); }
  function clearEdges() { if (!edgeSel.size) return; edgeSel.clear(); paintEdgeSel(); }
  function updateEdgeBar() {
    updateColorBar();
    const n = edgeSel.size;
    // With no edge selected, the buttons set every edge of the selected cells.
    const what = { 'line-0': 'No line', 'line-1': 'A line', 'line-2': 'A double line' };
    for (const a in what) {
      const b = host.querySelector(`[data-act="${a}"]`);
      if (b) b.title = `${what[a]} on ${n ? 'the selected edges' : 'every edge of the selected cells'}`;
    }
    updateHint();
  }
  function updateHint() {
    host.classList.toggle('is-editing', !!editing);
    if (editing) { hint.textContent = `✎ Editing ${colName(editing.c)}${editing.r + 1} — Enter to save · Tab for the next cell · Esc to cancel`; return; }
    if (edgeSel.size) {
      // In the footer, under the grid: a changing count up here would move the edges mid-click.
      const n = edgeSel.size;
      hint.textContent = `${n} edge${n === 1 ? '' : 's'} selected · click more edges to add or remove them · drag along edges · double-click for the whole line · Esc to finish` +
        (getFormat() === 'markdown' ? ' · Markdown tables have no lines: they show in LaTeX and HTML' : '');
      return;
    }
    hint.textContent = 'Double-click or type to edit · click a cell edge to change its line · math as $\\leq 305$ · paste cells from Excel/Sheets';
  }
  function applyLine(w) {
    const ids = edgeSel.size ? [...edgeSel] : S.edgesOfRange(model, range(), 'all');
    if (!ids.length) return;
    const what = w >= 2 ? 'Double lines' : w > 0 ? 'Lines' : 'No lines';
    commit(S.setEdges(model, ids, w), `${what} · ${ids.length} edge${ids.length === 1 ? '' : 's'}`);
  }

  function select(r, c, extend = false) {
    edgeSel.clear();
    const own = S.ownerMap(model);
    const [ar, ac] = own[Math.max(0, Math.min(model.rows.length - 1, r))][Math.max(0, Math.min(n() - 1, c))];
    if (extend) { sel.r1 = ar; sel.c1 = ac; }
    else sel = { r0: ar, c0: ac, r1: ar, c1: ac, fr: ar, fc: ac };
    // A selection always covers whole merged cells.
    const cell = model.rows[ar].cells[ac];
    if (!extend) { sel.r1 = ar + cell.rowspan - 1; sel.c1 = ac + cell.colspan - 1; }
    render();
  }

  function move(dr, dc, extend) {
    const own = S.ownerMap(model);
    const baseR = extend ? sel.r1 : sel.fr, baseC = extend ? sel.c1 : sel.fc;
    const [ar, ac] = own[baseR][baseC];
    const cell = model.rows[ar].cells[ac];
    let r = baseR + dr, c = baseC + dc;
    if (dr > 0) r = ar + cell.rowspan; if (dc > 0) c = ac + cell.colspan;
    r = Math.max(0, Math.min(model.rows.length - 1, r)); c = Math.max(0, Math.min(n() - 1, c));
    if (extend) { sel.r1 = r; sel.c1 = c; render(); } else select(r, c);
  }

  // ── Editing a cell ───────────────────────────────────────────────────────
  function startEdit(initial = null) {
    const own = S.ownerMap(model);
    const [r, c] = own[sel.fr][sel.fc];
    const td = grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
    if (!td) return;
    const cell = model.rows[r].cells[c];
    const input = document.createElement('input');
    input.className = 'sheet-input';
    input.spellcheck = false;
    input.value = initial != null ? initial : cell.text;
    td.textContent = '';
    td.appendChild(input);
    td.classList.add('editing');
    editing = { r, c, input, original: cell.text };
    edgeSel.clear(); paintEdgeSel();
    renderEdges();
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); move(e.shiftKey ? -1 : 1, 0); }
      else if (e.key === 'Tab') { e.preventDefault(); finishEdit(true); move(0, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
      e.stopPropagation();
    });
    input.addEventListener('blur', () => { if (editing && editing.input === input) finishEdit(true); });
  }

  function finishEdit(save) {
    if (!editing) return;
    const { r, c, input, original } = editing;
    editing = null;
    updateHint();
    const text = input.value;
    if (save && text !== original) commit(S.setCellText(model, r, c, text), `Edited ${colName(c)}${r + 1}`);
    else render();
    scroll.focus({ preventScroll: true });
  }

  // ── Actions ──────────────────────────────────────────────────────────────
  function act(name) {
    if (editing) finishEdit(true);
    const rg = range();
    let next = null, label = '';
    switch (name) {
      case 'row-above': next = S.insertRow(model, rg.r0); label = 'Inserted a row'; break;
      case 'row-below': next = S.insertRow(model, rg.r1 + 1); label = 'Inserted a row'; sel.r0 = sel.r1 = sel.fr = rg.r1 + 1; break;
      case 'col-left': next = S.insertCol(model, rg.c0); label = 'Inserted a column'; break;
      case 'col-right': next = S.insertCol(model, rg.c1 + 1); label = 'Inserted a column'; sel.c0 = sel.c1 = sel.fc = rg.c1 + 1; break;
      case 'del-row': next = model; for (let r = rg.r1; r >= rg.r0; r--) next = S.deleteRow(next, r); label = rg.r1 > rg.r0 ? `Deleted ${rg.r1 - rg.r0 + 1} rows` : 'Deleted a row'; break;
      case 'del-col': next = model; for (let c = rg.c1; c >= rg.c0; c--) next = S.deleteCol(next, c); label = rg.c1 > rg.c0 ? `Deleted ${rg.c1 - rg.c0 + 1} columns` : 'Deleted a column'; break;
      case 'move-up': case 'move-down': {
        const d = name === 'move-up' ? -1 : 1;
        next = S.moveRow(model, rg.r0, d);
        if (!next) { onStatus("Rows with merged cells can't be moved.", 'error'); return; }
        sel.r0 = sel.r1 = sel.fr = rg.r0 + d; label = 'Moved a row'; break;
      }
      case 'move-left': case 'move-right': {
        const d = name === 'move-left' ? -1 : 1;
        next = S.moveCol(model, rg.c0, d);
        if (!next) { onStatus("Columns with merged cells can't be moved.", 'error'); return; }
        sel.c0 = sel.c1 = sel.fc = rg.c0 + d; label = 'Moved a column'; break;
      }
      case 'header': {
        const on = !model.rows.slice(rg.r0, rg.r1 + 1).every(r => r.header);
        next = JSON.parse(JSON.stringify(model));
        for (let r = rg.r0; r <= rg.r1; r++) next.rows[r].header = on;
        label = on ? 'Header row on' : 'Header row off'; break;
      }
      case 'bold': next = S.toggleFlag(model, rg, 'bold'); label = 'Bold'; break;
      case 'italic': next = S.toggleFlag(model, rg, 'italic'); label = 'Italic'; break;
      case 'align-left': case 'align-center': case 'align-right': next = S.setAlign(model, rg, name.slice(6)); label = `Aligned ${name.slice(6)}`; break;
      case 'line-0': case 'line-1': case 'line-2': applyLine(+name.slice(5)); scroll.focus({ preventScroll: true }); return;
      case 'edges-all': case 'edges-outline': case 'edges-inner': {
        const ids = S.edgesOfRange(model, rg, name.slice(6));
        if (!ids.length) { onStatus('The selected cells have no inside edges.', 'error'); return; }
        setEdgeSel(ids); scroll.focus({ preventScroll: true }); return;
      }
      case 'copy-cells': copyText(S.toTSV(model)).then(ok => onStatus(ok ? 'Cells copied: paste them into Excel or Google Sheets.' : "Couldn't copy the cells.", ok ? 'success' : 'error')); return;
      case 'download-csv': download(); return;
      default: return;
    }
    commit(next, label);
    scroll.focus({ preventScroll: true });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy'); ta.remove(); return ok;
      } catch (__) { return false; }
    }
  }

  function download() {
    // BOM so Excel opens UTF-8 (≤, ü, …) correctly.
    const blob = new Blob(['﻿' + S.toCSV(model)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (model.caption || 'table').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    onStatus('Downloaded ' + a.download, 'success');
  }

  // ── Events ───────────────────────────────────────────────────────────────
  host.querySelector('.sheet-toolbar').addEventListener('mousedown', e => e.preventDefault()); // keep the cell selection
  // ── Colour: ▾ buttons in the toolbar open one shared palette ──
  function openPalette(btn) {
    colorTarget = btn.dataset.pal;
    palette.querySelector('.sheet-palette-title').textContent = SHEET_COLOR_TARGETS[colorTarget];
    palette.querySelector('.sheet-nocolor').textContent = colorTarget === 'bg' ? '✕ No fill' : '✕ Black';
    palette.querySelector('.sheet-nocolor').title = colorTarget === 'bg' ? 'Remove the fill' : colorTarget === 'lines' ? 'Black lines (the default)' : 'Black text (the default)';
    const cur = currentColor(colorTarget);
    palette.querySelectorAll('.sheet-swatch').forEach(s => s.classList.toggle('on', s.dataset.color === cur));
    hexInput.value = cur && /^#/.test(cur) ? cur : '';
    palette.hidden = false;
    // Under the button, kept inside the window.
    const r = btn.getBoundingClientRect(), w = palette.offsetWidth, h = palette.offsetHeight;
    const left = Math.max(4, Math.min(r.left, window.innerWidth - w - 4));
    const top = r.bottom + 3 + h > window.innerHeight - 4 ? Math.max(4, r.top - h - 3) : r.bottom + 3;
    palette.style.left = left + 'px'; palette.style.top = top + 'px';
    updateColorBar();
  }
  function closePalette() {
    if (palette.hidden) return;
    palette.hidden = true;
    updateColorBar();
  }
  host.querySelectorAll('.sheet-cbtn').forEach(b => b.addEventListener('click', () => {
    if (!palette.hidden && colorTarget === b.dataset.pal) closePalette(); else openPalette(b);
  }));
  palette.addEventListener('mousedown', e => { if (e.target !== hexInput) e.preventDefault(); });
  palette.addEventListener('click', e => {
    if (e.target.closest('[data-more]')) {
      paletteMore.hidden = !paletteMore.hidden;
      e.target.closest('[data-more]').textContent = paletteMore.hidden ? 'More…' : 'Fewer';
      if (!paletteMore.hidden) hexInput.focus();
      const btn = host.querySelector(`.sheet-cbtn[data-pal="${colorTarget}"]`);
      if (btn) openPalette(btn);   // re-place it at its new height
      return;
    }
    const sw = e.target.closest('[data-color]');
    if (sw) applyColor(sw.dataset.color);
  });
  // Esc or a click elsewhere closes it.
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !palette.hidden) { e.preventDefault(); e.stopPropagation(); closePalette(); if (!edgeSel.size) scroll.focus({ preventScroll: true }); }
  }, true);
  document.addEventListener('mousedown', e => {
    if (!palette.hidden && !palette.contains(e.target) && !e.target.closest('.sheet-cbtn')) closePalette();
  }, true);
  if (typeof window !== 'undefined') window.addEventListener('resize', closePalette);
  scroll.addEventListener('scroll', closePalette);
  hexInput.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = hexInput.value.trim().replace(/^#?/, '#');
    if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) { onStatus('Type a colour as #rrggbb (for example #1976d2).', 'error'); return; }
    applyColor(v.length === 4 ? '#' + [...v.slice(1)].map(ch => ch + ch).join('') : v.toLowerCase());
  });
  host.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b && !b.disabled) act(b.dataset.act); });

  grid.addEventListener('mousedown', e => {
    if (e.target.closest('.sheet-input')) return;
    const td = e.target.closest('td[data-r]'), rh = e.target.closest('th[data-r]'), ch = e.target.closest('th[data-c]'), all = e.target.closest('th[data-all]');
    if (editing) finishEdit(true);
    if (td || rh || ch || all) edgeSel.clear();
    // A double-click edits. (The first click re-renders the grid, so the browser's
    // dblclick event would not reach the new cell: count the clicks here.)
    if (td && e.detail >= 2 && !e.shiftKey && lastDown === td.dataset.r + ',' + td.dataset.c) { e.preventDefault(); startEdit(); return; }
    lastDown = td ? td.dataset.r + ',' + td.dataset.c : null;
    if (td) { select(+td.dataset.r, +td.dataset.c, e.shiftKey); dragging = true; }
    else if (rh) { const r = +rh.dataset.r; if (e.shiftKey) { sel.r1 = r; sel.c0 = 0; sel.c1 = n() - 1; } else sel = { r0: r, r1: r, c0: 0, c1: n() - 1, fr: r, fc: 0 }; render(); }
    else if (ch) { const c = +ch.dataset.c; if (e.shiftKey) { sel.c1 = c; sel.r0 = 0; sel.r1 = model.rows.length - 1; } else sel = { r0: 0, r1: model.rows.length - 1, c0: c, c1: c, fr: 0, fc: c }; render(); }
    else if (all) { sel = { r0: 0, c0: 0, r1: model.rows.length - 1, c1: n() - 1, fr: 0, fc: 0 }; render(); }
    else return;
    e.preventDefault();
    scroll.focus({ preventScroll: true });
  });
  grid.addEventListener('mouseover', e => {
    if (!dragging || !(e.buttons & 1)) { dragging = false; return; }
    const td = e.target.closest('td[data-r]');
    if (td && (sel.r1 !== +td.dataset.r || sel.c1 !== +td.dataset.c)) { sel.r1 = +td.dataset.r; sel.c1 = +td.dataset.c; render(); }
  });
  document.addEventListener('mouseup', () => { dragging = false; edgeDrag = null; });

  // Edges: the first click selects, the next ones add or remove; dragging paints.
  edgesLayer.addEventListener('mousedown', e => {
    const el = e.target.closest('.sheet-edge');
    if (!el) return;
    e.preventDefault();
    if (editing) finishEdit(true);
    const id = el.dataset.edge;
    lastDown = null;
    if (e.detail >= 2) return; // the double-click handler takes the whole line
    if (edgeSel.has(id) && edgeSel.size) { edgeSel.delete(id); edgeDrag = 'remove'; }
    else { edgeSel.add(id); edgeDrag = 'add'; }
    paintEdgeSel();
    scroll.focus({ preventScroll: true });
  });
  edgesLayer.addEventListener('mouseover', e => {
    if (!edgeDrag || !(e.buttons & 1)) { edgeDrag = null; return; }
    const el = e.target.closest('.sheet-edge');
    if (!el) return;
    if (edgeDrag === 'add') edgeSel.add(el.dataset.edge); else edgeSel.delete(el.dataset.edge);
    paintEdgeSel();
  });
  edgesLayer.addEventListener('dblclick', e => {
    const el = e.target.closest('.sheet-edge');
    if (!el) return;
    e.preventDefault();
    S.edgeLine(model, el.dataset.edge).forEach(id => edgeSel.add(id));
    paintEdgeSel();
  });
  // Column widths change while typing or when the popup resizes: move the strips along.
  // (Watch every header: columns can trade width without the table changing size.)
  const resizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => renderEdges()) : null;
  function watchSizes() {
    if (!resizeWatch) return;
    resizeWatch.disconnect();
    grid.querySelectorAll('thead th[data-c], tbody th[data-r]').forEach(th => resizeWatch.observe(th));
  }

  scroll.addEventListener('keydown', e => {
    if (editing) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    if (edgeSel.size && !mod) {
      if (k === 'Escape') { e.preventDefault(); clearEdges(); return; }
      if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); applyLine(0); return; }
      if (k === 'Shift' || k === 'Alt') return;
      clearEdges(); // any other key goes back to the cells
    }
    if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); (e.shiftKey ? onRedo : onUndo)(); return; }
    if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); onRedo(); return; }
    if (mod && (k === 'b' || k === 'B')) { e.preventDefault(); act('bold'); return; }
    if (mod && (k === 'i' || k === 'I')) { e.preventDefault(); act('italic'); return; }
    if (mod && (k === 'a' || k === 'A')) { e.preventDefault(); sel = { r0: 0, c0: 0, r1: model.rows.length - 1, c1: n() - 1, fr: 0, fc: 0 }; render(); return; }
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[k]) { e.preventDefault(); move(...arrows[k], e.shiftKey); return; }
    if (k === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); return; }
    if (k === 'Enter' || k === 'F2') { e.preventDefault(); startEdit(); return; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); commit(S.clearRange(model, range()), 'Cleared cells'); return; }
    if (k.length === 1 && !mod && !e.altKey) { e.preventDefault(); startEdit(k); }
  });

  scroll.addEventListener('copy', e => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', S.gridToTSV(S.rangeToGrid(model, range())));
  });
  scroll.addEventListener('cut', e => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', S.gridToTSV(S.rangeToGrid(model, range())));
    commit(S.clearRange(model, range()), 'Cut cells');
  });
  scroll.addEventListener('paste', e => {
    if (editing) return;
    e.preventDefault();
    e.stopPropagation();
    const block = clipboardBlock(e.clipboardData);
    if (!block) return;
    const rg = range();
    const h = Array.isArray(block) ? block.length : block.rows.length;
    const w = Array.isArray(block) ? Math.max(...block.map(r => r.length)) : block.cols.length;
    commit(S.pasteBlock(model, rg.r0, rg.c0, block), `Pasted ${h}×${w} cells`);
    sel = { r0: rg.r0, c0: rg.c0, r1: rg.r0 + h - 1, c1: rg.c0 + w - 1, fr: rg.r0, fc: rg.c0 };
    clampSel(); render();
  });

  caption.addEventListener('change', () => {
    const next = JSON.parse(JSON.stringify(model));
    next.caption = caption.value.trim();
    if (next.caption !== (model.caption || '')) commit(next, next.caption ? 'Caption' : 'Removed caption');
  });
  caption.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); caption.blur(); scroll.focus(); } e.stopPropagation(); });

  return {
    // Show a model (a new result, Undo/Redo, an AI edit). The selection is kept where possible.
    render(next) { if (editing) { editing = null; } model = S.normalize(JSON.parse(JSON.stringify(next))); clampSel(); render(); updateHint(); },
    get model() { return model; },
    focus() { scroll.focus({ preventScroll: true }); },
    get edges() { return [...edgeSel]; },
    // One tab per table when the result has several ({ label, title } each). Switching
    // tables starts at the first cell.
    setTabs(tabs, active) {
      const key = tabs.length + ':' + active;
      if (key !== tabKey) { sel = { r0: 0, c0: 0, r1: 0, c1: 0, fr: 0, fc: 0 }; edgeSel.clear(); tabKey = key; }
      tabsBar.hidden = tabs.length < 2;
      tabsBar.innerHTML = tabs.length < 2 ? '' : tabs.map((t, i) =>
        `<button type="button" role="tab" data-tab="${i}" class="${i === active ? 'on' : ''}" aria-selected="${i === active}" title="${String(t.title || '').replace(/"/g, '&quot;')}">${String(t.label).replace(/</g, '&lt;')}</button>`).join('');
    },
    selectEdges: ids => setEdgeSel(ids),
    act
  };
}

// Cells from the clipboard: an HTML table (Google Sheets, Excel, web pages) keeps
// bold/colours; otherwise tab- or comma-separated text. null = nothing tabular.
function clipboardBlock(data) {
  const S = typeof SHEET_API !== 'undefined' ? SHEET_API : require('./sheet.js');
  const html = data?.getData?.('text/html') || '';
  if (/<table[\s>]/i.test(html)) { const m = S.fromHtml(html); if (m) return m; }
  const text = data?.getData?.('text/plain') || '';
  if (!text.trim()) return null;
  return S.parseDelimited(text.replace(/\n$/, ''), text.includes('\t') ? '\t' : '\u0001');
}
// Does the clipboard hold cells (rather than an image or plain prose)?
function clipboardHasCells(data) {
  const html = data?.getData?.('text/html') || '';
  if (/<table[\s>]/i.test(html)) return true;
  const text = data?.getData?.('text/plain') || '';
  return /\t/.test(text);
}

if (typeof module !== 'undefined') module.exports = { createSheetView, clipboardBlock, clipboardHasCells };
