// sheet.js — the table model behind the Sheet view, with readers and writers for
// LaTeX, Markdown, HTML, TSV/CSV and .xlsx. Pure functions (no DOM), so they run
// in the popup, the tests and Node alike.
//
// Model
//   { caption, cols: [{ align, left, right }], rows: [{ header, top, bg, cells }],
//     bottom, latex: { wrap, placement, rules } }
//   rows[r].cells[c] is a cell object at the top-left of a cell (its "anchor"),
//   or null where a merged cell covers that slot. A cell:
//   { text, colspan, rowspan, bold, italic, color, bg, bgKind, align, th }
//   - text: plain text with inline $math$ (LaTeX), **bold** and *italic*;
//     a literal $ or * is written \$ or \*
//   - align: null = the column's alignment
//   - color / bg: '#rrggbb' or an xcolor expression such as 'red' or 'green!50!black'
//   - lines have a weight: 0 none, 0.5 thin (\midrule, \cmidrule), 1 a line, 2 double
//   - top: line above the row; bottom: line under the table. A number when it is the
//     same across the table, else an array with one weight per column (\cline, \cmidrule)
//   - cols[].left / right: vertical line at a column's left (first column only) / right
//     edge, for every row; cell.left (first column) / cell.right override it for one cell
//   - lineColors: { edgeId: colour } for lines that are not black (edge ids below)

// Everything is private to this closure except SHEET_API (the scripts share one global scope).
const SHEET_API = (() => {
/* eslint-disable no-use-before-define */
const SheetDeps = (() => {
  if (typeof parseTabular === 'function') {
    return { parseTabular, parseColSpec, readArgs, nextEnv, cssColor, renderTex, stripLatexComments, TABLE_ENVS };
  }
  return require('./preview.js');
})();

/* ── Model helpers ────────────────────────────────────────────────────────── */

const newCell = (text = '') => ({ text, colspan: 1, rowspan: 1, bold: false, italic: false, color: null, bg: null, bgKind: null, align: null, th: false });
const newRow = (n, header = false) => ({ header, top: 0, bg: null, cells: Array.from({ length: n }, () => newCell()) });
const ncols = m => m.cols.length;
const clone = m => JSON.parse(JSON.stringify(m));

function emptyModel(rows = 3, cols = 3) {
  const m = {
    caption: '', bottom: 1,
    cols: Array.from({ length: cols }, () => ({ align: 'left', left: 0, right: 0 })),
    rows: Array.from({ length: rows }, (_, i) => newRow(cols, i === 0)),
    latex: { wrap: true, placement: 'h!', rules: 'hline' }
  };
  m.rows[0].top = 1;
  if (m.rows[1]) m.rows[1].top = 1;
  return m;
}

// For every slot, the [row, col] of the cell covering it.
function ownerMap(m) {
  const own = m.rows.map(() => new Array(ncols(m)).fill(null));
  m.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    if (!cell) return;
    for (let i = 0; i < cell.rowspan; i++) for (let j = 0; j < cell.colspan; j++) {
      if (own[r + i] && c + j < ncols(m)) own[r + i][c + j] = [r, c];
    }
  }));
  // Slots nobody covers (malformed input) get an empty cell.
  own.forEach((row, r) => row.forEach((o, c) => { if (!o) { m.rows[r].cells[c] = newCell(); own[r][c] = [r, c]; } }));
  return own;
}
const anchorOf = (m, r, c) => ownerMap(m)[r]?.[c] || null;

/* ── Lines (the edges between cells) ──────────────────────────────────────── */
// Edge ids: 'h:r:c' is the line above row r (r = rows.length: the bottom line) over
// column c; 'v:r:k' is the vertical line at boundary k (0 … columns) in row r.

const lineAt = (line, c) => (Array.isArray(line) ? line[c] || 0 : line || 0);
const insideRowMerge = (m, own, r, c) => r > 0 && r < m.rows.length && own[r][c][0] < r;

// Every edge's weight; null where a merged cell covers the position (no edge there).
function edgeGrid(model) {
  const m = model, n = ncols(m), R = m.rows.length, own = ownerMap(m);
  const h = [], v = [];
  for (let r = 0; r <= R; r++) {
    const line = r < R ? m.rows[r].top : m.bottom;
    h.push(Array.from({ length: n }, (_, c) => (insideRowMerge(m, own, r, c) ? null : lineAt(line, c))));
  }
  for (let r = 0; r < R; r++) {
    const row = [];
    for (let k = 0; k <= n; k++) {
      const [ar, ac] = own[r][k === 0 ? 0 : k - 1];
      const cell = m.rows[ar].cells[ac];
      if (k === 0) row.push(cell.left ?? m.cols[0].left ?? 0);
      else if (ac + cell.colspan - 1 !== k - 1) row.push(null);
      else row.push(cell.right ?? m.cols[k - 1].right ?? 0);
    }
    v.push(row);
  }
  return { h, v };
}
const parseEdge = id => { const [kind, a, b] = String(id).split(':'); return { kind, r: +a, i: +b }; };

// Set the weight of some edges (0 none, 0.5 thin, 1 line, 2 double).
function setEdges(model, ids, w) {
  const m = clone(model), n = ncols(m), R = m.rows.length, own = ownerMap(m);
  const g = edgeGrid(m);
  for (const id of ids) {
    const { kind, r, i } = parseEdge(id);
    if (kind === 'h') {
      if (g.h[r]?.[i] == null) continue;
      const arr = Array.from({ length: n }, (_, c) => lineAt(r < R ? m.rows[r].top : m.bottom, c));
      arr[i] = w;
      if (r < R) m.rows[r].top = arr; else m.bottom = arr;
    } else if (kind === 'v') {
      if (g.v[r]?.[i] == null) continue;
      const [ar, ac] = own[r][i === 0 ? 0 : i - 1];
      m.rows[ar].cells[ac][i === 0 ? 'left' : 'right'] = w;
    }
  }
  return compactEdges(m);
}

// Tidy the lines: a line that is the same over every column becomes a number, and a
// vertical line that is the same in every row becomes the column's (so LaTeX writes
// it in the column spec, not cell by cell).
function compactEdges(m) {
  const n = ncols(m), R = m.rows.length, own = ownerMap(m);
  const fit = line => {
    if (!Array.isArray(line)) return line || 0;
    const arr = Array.from({ length: n }, (_, c) => line[c] || 0);
    return arr.every(w => w === arr[0]) ? arr[0] : arr;
  };
  m.rows.forEach(row => { row.top = fit(row.top); });
  m.bottom = fit(m.bottom);
  m.rows.forEach(row => row.cells.forEach((cell, c) => { if (cell && c > 0) delete cell.left; }));
  for (let k = 0; k <= n; k++) {
    const key = k === 0 ? 'left' : 'right', col = m.cols[k === 0 ? 0 : k - 1];
    const owners = new Set();
    for (let r = 0; r < R; r++) {
      const [ar, ac] = own[r][k === 0 ? 0 : k - 1];
      const cell = m.rows[ar].cells[ac];
      if (k === 0 || ac + cell.colspan - 1 === k - 1) owners.add(cell);
    }
    const vals = [...owners].map(cell => cell[key] ?? col[key] ?? 0);
    if (vals.length && vals.every(x => x === vals[0])) col[key] = vals[0];
    owners.forEach(cell => { if (cell[key] != null && cell[key] === (col[key] || 0)) delete cell[key]; });
  }
  if (m.lineColors) {
    const g = edgeGrid(m);
    for (const [id, c] of Object.entries(m.lineColors)) {
      const { kind, r, i } = parseEdge(id);
      const w = kind === 'h' ? g.h[r]?.[i] : g.v[r]?.[i];
      if (!w || isBlack(c)) delete m.lineColors[id];
    }
    if (!Object.keys(m.lineColors).length) delete m.lineColors;
  }
  return m;
}

// The edges of a range of cells: 'all', 'outline' or 'inner'.
function edgesOfRange(m, rg, mode = 'all') {
  const g = edgeGrid(m), ids = [];
  const want = outer => mode === 'all' || (mode === 'outline') === outer;
  for (let r = rg.r0; r <= rg.r1 + 1; r++) for (let c = rg.c0; c <= rg.c1; c++) {
    if (g.h[r]?.[c] != null && want(r === rg.r0 || r === rg.r1 + 1)) ids.push(`h:${r}:${c}`);
  }
  for (let r = rg.r0; r <= rg.r1; r++) for (let k = rg.c0; k <= rg.c1 + 1; k++) {
    if (g.v[r]?.[k] != null && want(k === rg.c0 || k === rg.c1 + 1)) ids.push(`v:${r}:${k}`);
  }
  return ids;
}
/* Line colours live in m.lineColors, keyed by edge id. Rows and columns added or
   removed move them along (remapLineColors). */
const lineColor = (m, id) => m.lineColors?.[id] || null;
const isBlack = c => !c || /^(black|#000000|#000)$/i.test(c);

// Colour some edges; an edge without a line gets one (a colour needs a line to show).
function setEdgeColor(model, ids, color) {
  let m = clone(model);
  const g = edgeGrid(m);
  const weight = id => { const { kind, r, i } = parseEdge(id); return kind === 'h' ? g.h[r]?.[i] : g.v[r]?.[i]; };
  const valid = ids.filter(id => weight(id) != null);
  const bare = valid.filter(id => weight(id) === 0);
  if (bare.length && !isBlack(color)) m = setEdges(m, bare, 1);
  m.lineColors = { ...(m.lineColors || {}) };
  for (const id of valid) { if (isBlack(color)) delete m.lineColors[id]; else m.lineColors[id] = color; }
  return compactEdges(m);
}
function remapLineColors(m, fn) {
  if (!m.lineColors) return;
  const out = {};
  for (const [id, c] of Object.entries(m.lineColors)) {
    const { kind, r, i } = parseEdge(id);
    const to = fn(kind, r, i);
    if (to) out[`${kind}:${to[0]}:${to[1]}`] = c;
  }
  if (Object.keys(out).length) m.lineColors = out; else delete m.lineColors;
}

// Text colour ('color') or fill ('bg') of a range of cells; null clears it.
function setCellColor(model, range, key, color) {
  return updateRange(model, range, cell => {
    if (key === 'bg') { cell.bg = color || null; cell.bgKind = color ? 'cell' : null; }
    else cell.color = isBlack(color) ? null : color;
  });
}

// Every edge on the same straight line as one edge (the whole row line or column line).
function edgeLine(m, id) {
  const g = edgeGrid(m), { kind, r, i } = parseEdge(id);
  if (kind === 'h') return g.h[r] ? g.h[r].map((w, c) => (w == null ? null : `h:${r}:${c}`)).filter(Boolean) : [];
  return g.v.map((row, rr) => (row[i] == null ? null : `v:${rr}:${i}`)).filter(Boolean);
}

/* ── Inline text (the cell's $math$ / **bold** / *italic* syntax) ──────────── */

// Split cell text into runs: { t: 'text'|'math'|'bold'|'italic', v }.
function inlineRuns(text) {
  const out = [];
  const re = /\\\$|\\\*|\$([^$]+?)\$|\*\*(.+?)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*/g;
  let last = 0, m;
  const s = String(text ?? '');
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    if (m[0] === '\\$' || m[0] === '\\*') out.push({ t: 'text', v: m[0][1] });
    else if (m[1] != null) out.push({ t: 'math', v: m[1] });
    else if (m[2] != null) out.push({ t: 'bold', v: m[2] });
    else out.push({ t: 'italic', v: m[3] });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}
const escapeInline = s => String(s ?? '').replace(/\$/g, '\\$').replace(/\*/g, '\\*');

const TEX_SYMBOL = { '≤': '\\leq', '≥': '\\geq', '≠': '\\neq', '±': '\\pm', '∓': '\\mp', '×': '\\times', '÷': '\\div', '·': '\\cdot', '−': '-', '→': '\\to', '←': '\\leftarrow', '↔': '\\leftrightarrow', '⇒': '\\Rightarrow', '⇔': '\\Leftrightarrow', '∞': '\\infty', '≈': '\\approx', '∼': '\\sim', '≡': '\\equiv', '∈': '\\in', '∉': '\\notin', '⊂': '\\subset', '⊆': '\\subseteq', '∪': '\\cup', '∩': '\\cap', '∑': '\\sum', '∏': '\\prod', '∫': '\\int', '∂': '\\partial', '∇': '\\nabla', '√': '\\sqrt', '…': '\\ldots', '⋯': '\\cdots', '°': '^\\circ', '′': "'", '∀': '\\forall', '∃': '\\exists', '¬': '\\neg', '∧': '\\land', '∨': '\\lor', '∅': '\\emptyset', '⟨': '\\langle', '⟩': '\\rangle', '{': '\\{', '}': '\\}',
  'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'ε': '\\epsilon', 'ζ': '\\zeta', 'η': '\\eta', 'θ': '\\theta', 'ι': '\\iota', 'κ': '\\kappa', 'λ': '\\lambda', 'μ': '\\mu', 'ν': '\\nu', 'ξ': '\\xi', 'π': '\\pi', 'ρ': '\\rho', 'σ': '\\sigma', 'τ': '\\tau', 'υ': '\\upsilon', 'φ': '\\phi', 'χ': '\\chi', 'ψ': '\\psi', 'ω': '\\omega',
  'Γ': '\\Gamma', 'Δ': '\\Delta', 'Θ': '\\Theta', 'Λ': '\\Lambda', 'Ξ': '\\Xi', 'Π': '\\Pi', 'Σ': '\\Sigma', 'Φ': '\\Phi', 'Ψ': '\\Psi', 'Ω': '\\Omega' };
const PLAIN_SYMBOL = Object.fromEntries(Object.entries(TEX_SYMBOL).filter(([k]) => !'{}−′'.includes(k)).map(([k, v]) => [v, k]));
const MATH_CHARS = /[≤≥≠±∓×÷·→←↔⇒⇔∞≈∼≡∈∉⊂⊆∪∩∑∏∫∂∇√⋯∀∃¬∧∨∅αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΦΨΩ]/;

// Plain-text rendering of TeX for spreadsheets: "\leq 305" → "≤ 305".
function texToPlain(tex) {
  return String(tex)
    .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
    .replace(/\\[a-zA-Z]+/g, cmd => PLAIN_SYMBOL[cmd] ?? (/^\\(sin|cos|tan|log|ln|exp|max|min|lim)$/.test(cmd) ? cmd.slice(1) : cmd))
    .replace(/\^\\circ|\^\{\\circ\}/g, '°')
    .replace(/\\([{}%&#_$ ,;!])/g, (_, ch) => (/[ ,;!]/.test(ch) ? ' ' : ch))
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ').trim();
}

const latexEscape = s => String(s)
  .replace(/\\/g, '\u0000')
  .replace(/([&%#_{}$])/g, '\\$1')
  .replace(/~/g, '\\textasciitilde{}')
  .replace(/\^/g, '\\textasciicircum{}')
  .replace(/\u0000/g, '\\textbackslash{}');

// Plain text → LaTeX text mode. Math characters and ASCII comparisons go into $…$.
function plainToLatex(s) {
  return String(s).split(/(<=|>=|!=|<|>|[≤≥≠±∓×÷·→←↔⇒⇔∞≈∼≡∈∉⊂⊆∪∩∑∏∫∂∇√⋯∀∃¬∧∨∅αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΦΨΩ])/).map((part, i) => {
    if (i % 2 === 0) return latexEscape(part);
    const tex = { '<=': '\\leq', '>=': '\\geq', '!=': '\\neq', '<': '<', '>': '>' }[part] || TEX_SYMBOL[part] || part;
    return `$${tex}$`;
  }).join('').replace(/\$\s*\$/g, ' ');
}
const textToLatex = text => inlineRuns(text).map(r =>
  r.t === 'math' ? `$${fixAsciiOps(r.v)}$` : r.t === 'bold' ? `\\textbf{${textToLatex(r.v)}}` : r.t === 'italic' ? `\\textit{${textToLatex(r.v)}}` : plainToLatex(r.v)
).join('').replace(/\$\s*\$/g, '');
const fixAsciiOps = tex => tex.replace(/<=/g, '\\leq ').replace(/>=/g, '\\geq ').replace(/!=/g, '\\neq ').replace(/ +$/, '').replace(/(\\[lg]eq|\\neq) {2,}/g, '$1 ');

const htmlEscape = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// KaTeX's MathML, without the wrapper span and the TeX annotation (TABLE_HTML_RULES style).
function texToMathml(tex) {
  const html = SheetDeps.renderTex(fixAsciiOps(tex), false);
  const m = html.match(/<math[\s\S]*<\/math>/);
  if (!m) return htmlEscape(texToPlain(tex));
  return m[0]
    .replace(/<annotation[\s\S]*?<\/annotation>/g, '')
    .replace(/<\/?semantics>/g, '')
    .replace(/ xmlns="[^"]*"/, '');
}
const plainToHtml = s => htmlEscape(String(s).replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/!=/g, '≠'));
const textToHtml = text => inlineRuns(text).map(r =>
  r.t === 'math' ? texToMathml(r.v) : r.t === 'bold' ? `<strong>${textToHtml(r.v)}</strong>` : r.t === 'italic' ? `<em>${textToHtml(r.v)}</em>` : plainToHtml(r.v)
).join('');
const textToMarkdown = text => inlineRuns(text).map(r =>
  r.t === 'math' ? `$${fixAsciiOps(r.v)}$` : r.t === 'bold' ? `**${textToMarkdown(r.v)}**` : r.t === 'italic' ? `*${textToMarkdown(r.v)}*` : r.v.replace(/\|/g, '\\|').replace(/\$/g, '\\$')
).join('');
const textToPlain = text => inlineRuns(text).map(r => (r.t === 'math' ? texToPlain(r.v) : r.t === 'text' ? r.v : textToPlain(r.v))).join('');

/* ── Colours ──────────────────────────────────────────────────────────────── */

function normColor(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^#([0-9a-f]{3})$/i);
  if (m) return '#' + m[1].split('').map(ch => ch + ch).join('').toLowerCase();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return '#' + [m[1], m[2], m[3]].map(x => Math.min(255, +x).toString(16).padStart(2, '0')).join('');
  if (/^[a-z]+(?:!\d{1,3}(?:![a-z]+)?)*$/i.test(s)) return s;
  return null;
}
// Model colour → CSS.
function colorCss(c) {
  if (!c) return null;
  if (c.startsWith('#')) return c;
  const mix = c.match(/^([a-z]+)!(\d{1,3})!([a-z]+)$/i);
  if (mix) {
    const a = SheetDeps.cssColor(null, mix[1]), b = SheetDeps.cssColor(null, mix[3]);
    if (a && b) return `color-mix(in srgb, ${a} ${Math.min(100, +mix[2])}%, ${b})`;
  }
  return SheetDeps.cssColor(null, c);
}
// Model colour → xcolor arguments: "[HTML]{FF0000}" or "{red}".
const colorTex = c => (c.startsWith('#') ? `[HTML]{${c.slice(1).toUpperCase()}}` : `{${c}}`);

/* ── LaTeX → model ────────────────────────────────────────────────────────── */

// Whole-cell wrappers become flags; the rest becomes cell text.
function latexCellToCell(src, base = {}) {
  const cell = { ...newCell(), ...base };
  let s = String(src).trim();
  for (let guard = 0; guard < 8; guard++) {
    s = s.trim();
    const w = s.match(/^\\(textbf|textit|emph|textcolor|colorbox|cellcolor|makecell)\b/);
    if (w) {
      const nArgs = w[1] === 'textcolor' || w[1] === 'colorbox' ? 2 : w[1] === 'cellcolor' ? 1 : 1;
      const got = SheetDeps.readArgs(s, w[0].length, nArgs);
      if (got && (w[1] === 'cellcolor' || got.end >= s.trimEnd().length)) {
        if (w[1] === 'textbf') cell.bold = true;
        else if (w[1] === 'textit' || w[1] === 'emph') cell.italic = true;
        else if (w[1] === 'textcolor') cell.color = texColor({ model: got.opt, spec: got.args[0] });
        else if (w[1] === 'colorbox') { cell.bg = texColor({ model: got.opt, spec: got.args[0] }); cell.bgKind = 'box'; }
        else if (w[1] === 'cellcolor') { cell.bg = texColor({ model: got.opt, spec: got.args[0] }); cell.bgKind = 'cell'; s = s.slice(got.end); continue; }
        s = w[1] === 'textcolor' || w[1] === 'colorbox' ? got.args[1] : got.args[0];
        continue;
      }
    }
    const grp = s.match(/^\{\\(bfseries|itshape|bf|it)\b\s*/);
    if (grp && s.endsWith('}')) { if (/bf/.test(grp[1])) cell.bold = true; else cell.italic = true; s = s.slice(grp[0].length, -1); continue; }
    break;
  }
  cell.text = latexInlineToText(s);
  return cell;
}

// LaTeX inline content → cell text (math kept, \textbf → **, escapes undone).
function latexInlineToText(src) {
  let out = '', i = 0;
  const s = String(src);
  while (i < s.length) {
    const ch = s[i];
    if (ch === '$') {
      const dbl = s[i + 1] === '$';
      const end = s.indexOf(dbl ? '$$' : '$', i + (dbl ? 2 : 1));
      if (end > i) { out += `$${s.slice(i + (dbl ? 2 : 1), end).trim()}$`; i = end + (dbl ? 2 : 1); continue; }
    }
    if (ch === '\\') {
      const m = s.slice(i).match(/^\\([a-zA-Z]+)\*?|^\\(.)/);
      if (m && m[2] != null) {
        const sym = m[2];
        out += sym === '\\' ? ' ' : /[ ,;:!]/.test(sym) ? ' ' : sym === '$' ? '\\$' : sym;
        i += 2; continue;
      }
      if (m) {
        const name = m[1];
        i += m[0].length;
        const arg = () => { const got = SheetDeps.readArgs(s, i, 1); if (got) { i = got.end; return got.args[0]; } return ''; };
        if (name === 'textbf' || name === 'mathbf') { const a = latexInlineToText(arg()); out += a ? `**${a}**` : ''; continue; }
        if (name === 'textit' || name === 'emph') { const a = latexInlineToText(arg()); out += a ? `*${a}*` : ''; continue; }
        if (name === 'textcolor' || name === 'colorbox') { arg(); out += latexInlineToText(arg()); continue; }
        if (name === 'ensuremath') { out += `$${arg()}$`; continue; }
        const sym = { ldots: '…', dots: '…', textendash: '–', textemdash: '—', textdegree: '°', degree: '°', textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textless: '<', textgreater: '>', textbar: '|', S: '§', P: '¶', copyright: '©', dag: '†', ddag: '‡', textbullet: '•', quad: ' ', qquad: ' ', newline: ' ', linebreak: ' ', centering: '', hfill: '', par: ' ' }[name];
        if (sym != null) { if (s[i] === '{' && s[i + 1] === '}') i += 2; out += sym; continue; }
        // Unknown command: keep its argument's text.
        if (s[i] === '[') { const e = SheetDeps.readArgs(s, i, 0); if (e) i = e.end; }
        if (s[i] === '{') out += latexInlineToText(arg());
        continue;
      }
    }
    if (ch === '{' || ch === '}') { i++; continue; }
    if (ch === '~') { out += ' '; i++; continue; }
    if (s.startsWith('---', i)) { out += '—'; i += 3; continue; }
    if (s.startsWith('--', i)) { out += '–'; i += 2; continue; }
    if (s.startsWith('``', i)) { out += '“'; i += 2; continue; }
    if (s.startsWith("''", i)) { out += '”'; i += 2; continue; }
    if (ch === '*') { out += '\\*'; i++; continue; }
    out += ch; i++;
  }
  return out.replace(/\s+/g, ' ').trim();
}

// Locate the (single) table in LaTeX source.
function findLatexTable(src) {
  const s = SheetDeps.stripLatexComments(src);
  let env = SheetDeps.nextEnv(s, 0), outer = null;
  while (env && !SheetDeps.TABLE_ENVS.has(env.name) && !/^table\*?$/.test(env.name) && env.name !== 'center') env = SheetDeps.nextEnv(s, env.end);
  if (!env) return null;
  let inner = s, caption = '', placement = null, wrap = false, label = null;
  let range = { start: env.start, end: env.end };
  if (/^table\*?$/.test(env.name) || env.name === 'center') {
    outer = env;
    wrap = env.name !== 'center';
    inner = s.slice(env.bodyStart, env.bodyEnd);
    const pm = inner.match(/^\s*\[([^\]]*)\]/);
    if (pm) { placement = pm[1]; inner = inner.slice(pm[0].length); }
    const ci = inner.search(/\\caption\s*[[{]/);
    if (ci >= 0) { const got = SheetDeps.readArgs(inner, ci + '\\caption'.length, 1); if (got) { caption = latexInlineToText(got.args[0]); inner = inner.slice(0, ci) + inner.slice(got.end); } }
    const lm = inner.match(/\\label\{([^}]*)\}/);
    if (lm) { label = lm[1]; inner = inner.replace(lm[0], ''); }
    env = SheetDeps.nextEnv(inner, 0);
    while (env && !SheetDeps.TABLE_ENVS.has(env.name)) env = SheetDeps.nextEnv(inner, env.end);
    if (!env) return null;
  }
  let b = inner.slice(env.bodyStart, env.bodyEnd);
  if (env.name !== 'tabular' && env.name !== 'array' && env.name !== 'longtable') { const w = SheetDeps.readArgs(b, 0, 1); if (w) b = b.slice(w.end); }
  const spec = SheetDeps.readArgs(b, 0, 1);
  if (!spec) return null;
  // Anything besides the table itself (for "is this only a table?").
  const rest = (outer ? s.slice(0, outer.start) + s.slice(outer.end) + inner.slice(0, env.start) + inner.slice(env.end) : s.slice(0, range.start) + s.slice(range.end))
    .replace(/\\usepackage(\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\(centering|small|footnotesize|scriptsize|normalsize|renewcommand\{\\arraystretch\}\{[\d.]+\}|setlength\{[^}]*\}\{[^}]*\}|vspace\*?\{[^}]*\})/g, '');
  return { spec: spec.args[0], body: b.slice(spec.end), caption, placement, wrap, label, extra: rest.trim(), env: env.name };
}

function fromLatex(src) {
  const t = findLatexTable(src);
  if (!t) return null;
  const parsed = SheetDeps.parseTabular(t.spec, t.body);
  const n = parsed.ncols;
  const m = {
    caption: t.caption, bottom: 0,
    cols: Array.from({ length: n }, (_, i) => ({ align: parsed.cols[i]?.align || 'left', left: parsed.cols[i]?.left || 0, right: parsed.cols[i]?.right || 0 })),
    rows: [],
    latex: { wrap: t.wrap, placement: t.placement || 'h!', rules: /\\(toprule|midrule|bottomrule|cmidrule)/.test(src) ? 'booktabs' : 'hline', label: t.label }
  };
  parsed.rows.forEach(row => {
    const r = { header: false, top: row.topSeg ? row.topSeg.slice(0, n) : row.top || 0, bg: texColor(row.rowColorTex), cells: new Array(n).fill(null) };
    m.rows.push(r);
  });
  const leftBars = [];
  parsed.rows.forEach((row, ri) => {
    row.cells.forEach(pc => {
      const cell = latexCellToCell(pc.content);
      cell.colspan = pc.span; cell.rowspan = pc.rowspan;
      if (pc.align !== m.cols[pc.col].align) cell.align = pc.align;
      if (pc.bgTex && !cell.bg) { cell.bg = texColor(pc.bgTex); cell.bgKind = 'cell'; }
      // Vertical lines a \multicolumn spec sets for this cell only.
      if (pc.col === 0 && (pc.left || 0) !== (m.cols[0].left || 0)) cell.left = pc.left || 0;
      if ((pc.right || 0) !== (m.cols[pc.col + pc.span - 1].right || 0)) cell.right = pc.right || 0;
      if (pc.col > 0 && pc.left) leftBars.push([ri, pc.col, pc.left]);
      // Line colours (!{\color{…}\vrule}) of this cell's sides.
      cell._lc = pc.leftColor ? texColor(pc.leftColor) : null;
      cell._rc = pc.rightColor ? texColor(pc.rightColor) : null;
      m.rows[ri].cells[pc.col] = cell;
    });
  });
  const last = parsed.rows[parsed.rows.length - 1];
  if (last?.bottom) m.bottom = last.bottomSeg ? last.bottomSeg.slice(0, n) : last.bottom;
  if (!m.rows.length) return null;
  const own = ownerMap(m);
  // \multicolumn{1}{|c} away from the first column: the line belongs to the cell on its left.
  for (const [r, c, w] of leftBars) {
    const [ar, ac] = own[r][c - 1];
    const prev = m.rows[ar].cells[ac];
    if (ac + prev.colspan === c) prev.right = Math.max(prev.right ?? m.cols[c - 1].right ?? 0, w);
  }
  // Line colours: \arrayrulecolor before rules, !{\color{…}\vrule} in column specs.
  const colors = {};
  parsed.rows.forEach((row, r) => {
    (row.topColors || []).forEach((c, j) => { if (c) colors[`h:${r}:${j}`] = texColor(c); });
    if (r === parsed.rows.length - 1) (row.bottomColors || []).forEach((c, j) => { if (c) colors[`h:${r + 1}:${j}`] = texColor(c); });
  });
  m.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    if (!cell) return;
    for (let i = r; i < r + cell.rowspan; i++) {
      if (c === 0 && cell._lc) colors[`v:${i}:0`] = cell._lc;
      if (cell._rc) colors[`v:${i}:${c + cell.colspan}`] = cell._rc;
    }
    delete cell._lc; delete cell._rc;
  }));
  if (Object.keys(colors).length) m.lineColors = colors;
  compactEdges(m);
  // Header: a first row ruled off from the rest, or a first row in bold.
  if (m.rows.length > 1 && (m.rows[1].top > 0 || m.rows[0].cells.every(c => !c || c.bold || !c.text))) m.rows[0].header = true;
  return m;
}
// A LaTeX colour { model, spec } → model colour ('#rrggbb' or an xcolor expression).
function texColor(t) {
  if (!t) return null;
  if (/^html$/i.test(t.model || '')) return normColor('#' + t.spec);
  if (/^rgb$/i.test(t.model || '')) { const css = SheetDeps.cssColor(t.model, t.spec); return css ? normColor(css) : null; }
  return normColor(t.spec);
}

/* ── Markdown → model ─────────────────────────────────────────────────────── */

function splitMdRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '', inMath = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '$') inMath = !inMath;
    if (ch === '|' && !inMath) { cells.push(cur); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur);
  return cells.map(c => c.trim());
}
const MD_DELIM = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

function mdCellToCell(src) {
  const cell = newCell();
  let s = src.trim();
  let m;
  if ((m = s.match(/^\*\*(.+)\*\*$/)) && !m[1].includes('**')) { cell.bold = true; s = m[1]; }
  if ((m = s.match(/^\*([^*].*)\*$/)) || (m = s.match(/^_([^_].*)_$/))) { cell.italic = true; s = m[1]; }
  cell.text = s.replace(/<br\s*\/?>/gi, ' ');
  return cell;
}

function fromMarkdown(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const di = lines.findIndex((l, i) => i > 0 && MD_DELIM.test(l) && lines[i - 1].includes('|'));
  if (di < 0) return null;
  const head = splitMdRow(lines[di - 1]);
  const aligns = splitMdRow(lines[di]).map(d => (d.startsWith(':') && d.endsWith(':') ? 'center' : d.endsWith(':') ? 'right' : 'left'));
  let end = di + 1;
  while (end < lines.length && lines[end].trim() && lines[end].includes('|')) end++;
  const body = lines.slice(di + 1, end).map(splitMdRow);
  const n = Math.max(head.length, ...body.map(r => r.length));
  const toRow = (cells, header) => ({ header, top: 0, bg: null, cells: Array.from({ length: n }, (_, i) => mdCellToCell(cells[i] ?? '')) });
  // A bold line just above the table is its caption.
  let caption = '', start = di - 1;
  for (let k = di - 2; k >= 0; k--) {
    if (!lines[k].trim()) continue;
    const cm = lines[k].trim().match(/^\*\*(.+)\*\*$/);
    if (cm) { caption = cm[1]; start = k; }
    break;
  }
  const m = {
    caption, bottom: 0,
    cols: Array.from({ length: n }, (_, i) => ({ align: aligns[i] || 'left', left: 0, right: 0 })),
    rows: [toRow(head, true), ...body.map(r => toRow(r, false))],
    latex: { wrap: true, placement: 'h!', rules: 'hline' }
  };
  m.rows[0].top = 1;
  if (m.rows[1]) m.rows[1].top = 1;
  m.bottom = 1;
  m._extra = [...lines.slice(0, start), ...lines.slice(end)].join('\n').trim();
  return m;
}

/* ── HTML / XML tree ──────────────────────────────────────────────────────── */

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'col', 'mspace', 'mprescripts', 'none', 'malignmark']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', minus: '−', le: '≤', ge: '≥', ne: '≠', plusmn: '±', times: '×', divide: '÷', middot: '·', hellip: '…', ndash: '–', mdash: '—', deg: '°', infin: '∞', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', pi: 'π', sigma: 'σ', mu: 'μ', lambda: 'λ', theta: 'θ' };
const decodeEntities = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); return Number.isFinite(cp) ? String.fromCodePoint(cp) : m; }
  return ENTITIES[e.toLowerCase()] ?? m;
});

// A small, forgiving HTML/XML parser → { tag, attrs, children } / { text }.
function parseTree(src) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[!?][^>]*>|<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|</g;
  let m;
  const s = String(src);
  while ((m = re.exec(s))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) { top.children.push({ text: m[1] }); continue; }
    if (m[6] != null) { top.children.push({ text: decodeEntities(m[6]) }); continue; }
    if (m[0] === '<') { top.children.push({ text: '<' }); continue; }
    if (!m[3]) continue; // comment / doctype
    const tag = m[3].toLowerCase().replace(/^.*:/, '');
    if (m[2]) {
      const i = stack.map(n => n.tag).lastIndexOf(tag);
      if (i > 0) stack.length = i;
      continue;
    }
    const attrs = {};
    for (const a of m[4].matchAll(/([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) {
      attrs[a[1].toLowerCase().replace(/^.*:/, '')] = a[2] != null ? decodeEntities(a[2].replace(/^["']|["']$/g, '')) : '';
    }
    const node = { tag, attrs, children: [] };
    // Implied closes for table structure.
    if (/^(tr|thead|tbody|tfoot)$/.test(tag)) { const i = stack.findLastIndex(n => n.tag === 'table'); if (i > 0) { const j = stack.findLastIndex(n => /^(tr|td|th)$/.test(n.tag)); if (j > i) stack.length = j; } }
    if (/^(td|th)$/.test(tag)) { const j = stack.findLastIndex(n => /^(td|th)$/.test(n.tag)); const t = stack.findLastIndex(n => n.tag === 'tr'); if (j > t && t >= 0) stack.length = j; }
    top.children.push(node);
    if (!m[5] && !VOID_TAGS.has(tag)) stack.push(node);
    else node.children = [];
  }
  return root;
}
const findAll = (node, pred, out = []) => { for (const ch of node.children || []) { if (ch.tag && pred(ch)) out.push(ch); if (ch.tag) findAll(ch, pred, out); } return out; };
const findFirst = (node, pred) => { for (const ch of node.children || []) { if (!ch.tag) continue; if (pred(ch)) return ch; const f = findFirst(ch, pred); if (f) return f; } return null; };
const textOf = node => (node.text != null ? node.text : (node.children || []).map(textOf).join(''));
const parseStyle = s => Object.fromEntries(String(s || '').split(';').map(d => d.split(':')).filter(p => p.length >= 2).map(([k, ...v]) => [k.trim().toLowerCase(), v.join(':').trim()]));

/* ── MathML → TeX ─────────────────────────────────────────────────────────── */

const FUNCS = /^(sin|cos|tan|cot|sec|csc|log|ln|exp|lim|max|min|sup|inf|det|arg|deg|dim|gcd|sinh|cosh|tanh)$/;
function mathmlToTex(node) {
  const kids = (node.children || []).filter(ch => ch.tag);
  const arg = k => { const t = mathmlToTex(kids[k] || { children: [] }); return t.length === 1 ? t : `{${t}}`; };
  const join = list => list.reduce((acc, t) => {
    if (!t) return acc;
    if (/\\[a-zA-Z]+$/.test(acc) && /^[A-Za-z0-9]/.test(t)) return acc + ' ' + t;
    return acc + t;
  }, '');
  const sym = t => (t === ',' ? ', ' : TEX_SYMBOL[t] ?? t);
  switch (node.tag) {
    case '#root': case 'math': case 'mrow': case 'mstyle': case 'mpadded': case 'mphantom': case 'menclose': case 'merror':
      return join(kids.map(mathmlToTex));
    case 'semantics': {
      const ann = kids.find(k => k.tag === 'annotation' && /tex/i.test(k.attrs.encoding || ''));
      return ann ? textOf(ann).trim() : mathmlToTex(kids[0] || { children: [] });
    }
    case 'annotation': case 'annotation-xml': return '';
    case 'mi': { const t = textOf(node).trim(); if (t.length === 1) return TEX_SYMBOL[t] ?? t; return FUNCS.test(t) ? `\\${t}` : `\\mathrm{${t}}`; }
    case 'mn': return textOf(node).trim();
    case 'mo': { const t = textOf(node).trim(); return [...t].map(sym).join(''); }
    case 'mtext': { const t = textOf(node); return t.trim() ? `\\text{${t}}` : ' '; }
    case 'mspace': return '\\,';
    case 'msup': return `${mathmlToTex(kids[0] || { children: [] })}^${arg(1)}`;
    case 'msub': return `${mathmlToTex(kids[0] || { children: [] })}_${arg(1)}`;
    case 'msubsup': return `${mathmlToTex(kids[0] || { children: [] })}_${arg(1)}^${arg(2)}`;
    case 'munder': return `${mathmlToTex(kids[0] || { children: [] })}_${arg(1)}`;
    case 'mover': return `${mathmlToTex(kids[0] || { children: [] })}^${arg(1)}`;
    case 'munderover': return `${mathmlToTex(kids[0] || { children: [] })}_${arg(1)}^${arg(2)}`;
    case 'mfrac': return `\\frac{${mathmlToTex(kids[0] || { children: [] })}}{${mathmlToTex(kids[1] || { children: [] })}}`;
    case 'msqrt': return `\\sqrt{${join(kids.map(mathmlToTex))}}`;
    case 'mroot': return `\\sqrt[${mathmlToTex(kids[1] || { children: [] })}]{${mathmlToTex(kids[0] || { children: [] })}}`;
    case 'mfenced': return `${node.attrs.open ?? '('}${kids.map(mathmlToTex).join(node.attrs.separators ?? ',')}${node.attrs.close ?? ')'}`;
    case 'mtable': return `\\begin{matrix}${kids.map(tr => (tr.children || []).filter(k => k.tag).map(mathmlToTex).join(' & ')).join(' \\\\ ')}\\end{matrix}`;
    case 'mtr': case 'mtd': return join(kids.map(mathmlToTex));
    default: return join(kids.map(mathmlToTex)) || textOf(node);
  }
}

/* ── HTML → model ─────────────────────────────────────────────────────────── */

// Cell content → text, with whole-cell bold / italic / colour as flags.
function htmlNodeToText(node) {
  if (node.text != null) return escapeInline(node.text.replace(/\s+/g, ' '));
  const inner = () => (node.children || []).map(htmlNodeToText).join('');
  switch (node.tag) {
    case 'math': return `$${mathmlToTex(node).trim()}$`;
    case 'br': return ' ';
    case 'strong': case 'b': { const t = inner().trim(); return t ? `**${t}**` : ''; }
    case 'em': case 'i': { const t = inner().trim(); return t ? `*${t}*` : ''; }
    case 'sup': return `$^{${textOf(node).trim()}}$`;
    case 'sub': return `$_{${textOf(node).trim()}}$`;
    case 'script': case 'style': return '';
    default: return inner();
  }
}
function htmlCellToCell(td) {
  const cell = newCell();
  const st = parseStyle(td.attrs.style);
  cell.th = td.tag === 'th';
  if (st['text-align']) cell.align = st['text-align'].replace(/^(start|justify)$/, 'left').replace(/^end$/, 'right');
  if (st.color) cell.color = normColor(st.color);
  const bg = st['background-color'] || st.background;
  if (bg) { cell.bg = normColor(bg.split(/\s+/)[0]); cell.bgKind = 'cell'; }
  if (/bold|[6-9]00/.test(st['font-weight'] || '')) cell.bold = true;
  if (/italic/.test(st['font-style'] || '')) cell.italic = true;
  cell.colspan = Math.max(1, parseInt(td.attrs.colspan, 10) || 1);
  cell.rowspan = Math.max(1, parseInt(td.attrs.rowspan, 10) || 1);
  // Unwrap whole-content wrappers: <strong>, <em>, <span style="color: …">.
  let kids = (td.children || []).filter(k => k.tag || k.text.trim());
  for (let guard = 0; guard < 6 && kids.length === 1 && kids[0].tag; guard++) {
    const k = kids[0], ks = parseStyle(k.attrs.style);
    if (k.tag === 'strong' || k.tag === 'b') cell.bold = true;
    else if (k.tag === 'em' || k.tag === 'i') cell.italic = true;
    else if (k.tag === 'span' || k.tag === 'font' || k.tag === 'div' || k.tag === 'p') {
      if (ks.color || k.attrs.color) cell.color = normColor(ks.color || k.attrs.color);
      const kb = ks['background-color'] || ks.background;
      if (kb) { cell.bg = normColor(kb.split(/\s+/)[0]); cell.bgKind = cell.bgKind || 'box'; }
      if (/bold|[6-9]00/.test(ks['font-weight'] || '')) cell.bold = true;
      if (/italic/.test(ks['font-style'] || '')) cell.italic = true;
    } else break;
    kids = (k.children || []).filter(x => x.tag || x.text.trim());
  }
  cell.text = kids.map(htmlNodeToText).join('').replace(/\s+/g, ' ').trim();
  return cell;
}

function fromHtml(src) {
  const tree = parseTree(src);
  const table = findFirst(tree, n => n.tag === 'table');
  if (!table) return null;
  const cap = findFirst(table, n => n.tag === 'caption');
  const trs = [];
  const collect = node => { for (const ch of node.children || []) { if (!ch.tag) continue; if (ch.tag === 'tr') trs.push({ tr: ch, head: node.tag === 'thead' }); else if (/^(thead|tbody|tfoot)$/.test(ch.tag)) collect(ch); } };
  collect(table);
  if (!trs.length) return null;
  // Place cells, honouring rowspan from rows above.
  const grid = [];
  const placed = [];
  trs.forEach(({ tr }, r) => {
    grid[r] = grid[r] || [];
    let c = 0;
    for (const td of (tr.children || []).filter(k => k.tag === 'td' || k.tag === 'th')) {
      while (grid[r][c]) c++;
      const cell = htmlCellToCell(td);
      placed.push({ r, c, cell, td });
      for (let i = 0; i < cell.rowspan; i++) for (let j = 0; j < cell.colspan; j++) { grid[r + i] = grid[r + i] || []; grid[r + i][c + j] = i || j ? 'x' : cell; }
      c += cell.colspan;
    }
  });
  const nr = trs.length;
  const n = Math.max(1, ...grid.slice(0, nr).map(row => row.length));
  const m = {
    caption: cap ? htmlNodeToText(cap).replace(/\s+/g, ' ').trim() : '', bottom: 0,
    cols: Array.from({ length: n }, () => ({ align: 'left', left: 0, right: 0 })),
    rows: trs.map(({ tr, head }) => ({ header: head, top: 0, bg: normColor(parseStyle(tr.attrs.style)['background-color'] || parseStyle(tr.attrs.style).background), cells: new Array(n).fill(null) })),
    latex: { wrap: true, placement: 'h!', rules: 'hline' }
  };
  // Lines: cell borders (border, border-top, …) or <table border="1">.
  const H = Array.from({ length: nr + 1 }, () => new Array(n).fill(0));
  const V = Array.from({ length: nr }, () => new Array(n + 1).fill(0));
  const all = +(table.attrs.border || 0) > 0 ? 1 : 0;
  const w = v => (v == null ? null : /(^|\s)(none|hidden|0)(\s|$)/.test(v) || !v.trim() ? 0 : /double/.test(v) ? 2 : /(^|\s)0?\.\d+px/.test(v) ? 0.5 : 1);
  // The colour in a border value ("1px solid #c00"), if any.
  const bc = v => {
    if (!v) return null;
    const parts = String(v).match(/rgba?\([^)]*\)|#[0-9a-f]{3,6}\b|[a-z]+/gi) || [];
    const c = parts.find(t => !/^(none|hidden|solid|double|dashed|dotted|groove|ridge|inset|outset|thin|medium|thick|px|pt)$/i.test(t));
    return c ? normColor(c) : null;
  };
  const colors = {};
  for (const p of placed) {
    p.cell.rowspan = Math.min(p.cell.rowspan, nr - p.r);
    p.cell.colspan = Math.min(p.cell.colspan, n - p.c);
    m.rows[p.r].cells[p.c] = p.cell;
    const st = parseStyle(p.td.attrs.style);
    const side = k => w(st['border-' + k]) ?? w(st.border) ?? all;
    const sideColor = k => bc(st['border-' + k] ?? st.border);
    const { r, c } = p, { rowspan, colspan } = p.cell;
    const put = (id, k) => { const col = sideColor(k); if (col && !isBlack(col) && side(k)) colors[id] = col; };
    for (let j = c; j < c + colspan; j++) {
      H[r][j] = Math.max(H[r][j], side('top')); put(`h:${r}:${j}`, 'top');
      H[r + rowspan][j] = Math.max(H[r + rowspan][j], side('bottom')); put(`h:${r + rowspan}:${j}`, 'bottom');
    }
    for (let i = r; i < r + rowspan; i++) {
      V[i][c] = Math.max(V[i][c], side('left')); put(`v:${i}:${c}`, 'left');
      V[i][c + colspan] = Math.max(V[i][c + colspan], side('right')); put(`v:${i}:${c + colspan}`, 'right');
    }
  }
  const own = ownerMap(m);
  m.rows.forEach((row, r) => { row.top = H[r]; });
  m.bottom = H[nr];
  for (let r = 0; r < nr; r++) for (let k = 0; k <= n; k++) {
    const [ar, ac] = own[r][k === 0 ? 0 : k - 1];
    const cell = m.rows[ar].cells[ac];
    if (k > 0 && ac + cell.colspan !== k) continue;
    const key = k === 0 ? 'left' : 'right';
    cell[key] = Math.max(cell[key] ?? 0, V[r][k]);
  }
  if (Object.keys(colors).length) m.lineColors = colors;
  compactEdges(m);
  // Header rows: in <thead>, or every cell a <th scope="col">.
  m.rows.forEach((row, r) => { if (!row.header && r === 0 && row.cells.every(c => !c || (c.th && !/row/.test(placed.find(p => p.cell === c)?.td.attrs.scope || '')))) row.header = true; });
  // Cells without text-align show as the browser does (<th> centred, <td> left).
  m.rows.forEach(row => row.cells.forEach(cell => { if (cell && !cell.align) cell.align = cell.th || row.header ? 'center' : 'left'; }));
  // Column alignment: the most common cell alignment; cells that differ keep their own.
  m.cols.forEach((col, c) => {
    const counts = {};
    m.rows.forEach(row => { const cell = row.cells[c]; if (cell && cell.colspan === 1) counts[cell.align || 'left'] = (counts[cell.align || 'left'] || 0) + 1; });
    col.align = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'left';
    m.rows.forEach(row => { const cell = row.cells[c]; if (cell && (cell.align || 'left') === col.align) cell.align = null; });
  });
  return m;
}

/* ── TSV / CSV → model ────────────────────────────────────────────────────── */

function parseDelimited(text, sep) {
  const s = String(text).replace(/\r\n?/g, '\n');
  if (sep == null) {
    const first = s.split('\n')[0];
    sep = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  }
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
      continue;
    }
    if (ch === '"' && cur === '') { q = true; continue; }
    if (ch === sep) { row.push(cur); cur = ''; continue; }
    if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; continue; }
    cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  while (rows.length && rows[rows.length - 1].every(c => !c.trim())) rows.pop();
  return rows;
}

// A grid of plain strings → model (first row as header).
function fromGrid(grid, { header = true } = {}) {
  const n = Math.max(1, ...grid.map(r => r.length));
  const m = emptyModel(Math.max(1, grid.length), n);
  m.rows.forEach((row, r) => {
    row.header = header && r === 0;
    row.cells = Array.from({ length: n }, (_, c) => newCell(escapeInline(String(grid[r]?.[c] ?? '').replace(/\s*\n\s*/g, ' ').trim())));
  });
  if (!header && m.rows[1]) m.rows[1].top = 0;
  // Numbers right-aligned, like a spreadsheet.
  m.cols.forEach((col, c) => {
    const vals = grid.slice(header ? 1 : 0).map(r => String(r[c] ?? '').trim()).filter(Boolean);
    if (vals.length && vals.every(v => /^[-+]?[\d,]*\.?\d+(e[-+]?\d+)?%?$/i.test(v))) col.align = 'right';
  });
  return m;
}
const fromDelimited = (text, sep) => { const g = parseDelimited(text, sep); return g.length ? fromGrid(g) : null; };

/* ── .xlsx → model ────────────────────────────────────────────────────────── */

const colIndex = ref => { const letters = ref.match(/^[A-Z]+/i)[0].toUpperCase(); let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const refPos = ref => ({ r: parseInt(ref.match(/\d+$/)[0], 10) - 1, c: colIndex(ref) });

// The XML parts of a zip archive (.xlsx) → { path: text }. Entries come from the
// central directory at the end of the file; the browser does the decompression.
// ZIP64 archives keep sizes and offsets that don't fit 32 bits in extra records.
async function unzipXml(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u16 = i => view.getUint16(i, true), u32 = i => view.getUint32(i, true), u64 = i => Number(view.getBigUint64(i, true));
  let end = buf.length - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a valid .xlsx file.');
  let count = u16(end + 10), at = u32(end + 16);
  if (end >= 20 && u32(end - 20) === 0x07064b50) {   // ZIP64: the real values are in a second end record
    const end64 = u64(end - 12);
    count = u64(end64 + 32); at = u64(end64 + 48);
  }
  const files = {};
  for (; count > 0; count--) {
    if (u32(at) !== 0x02014b50) throw new Error('the .xlsx file is damaged.');
    const method = u16(at + 10), crc = u32(at + 16), extra = at + 46 + u16(at + 28), next = extra + u16(at + 30);
    const name = await new Response(buf.subarray(at + 46, extra)).text();
    // ZIP64 extra field (id 1): 64-bit values, in this order, for those marked 0xffffffff.
    let wide = extra;
    while (wide < next && u16(wide) !== 1) wide += 4 + u16(wide + 2);
    wide += 4;
    const [fullSize, size, local] = [24, 20, 42].map(field => {
      const v = u32(at + field);
      if (v !== 0xffffffff || wide + 8 > next) return v;
      wide += 8;
      return u64(wide - 8);
    });
    at = next + u16(at + 32);
    if (!/\.(xml|rels)$/i.test(name)) continue;
    if (method !== 0 && method !== 8) throw new Error('the .xlsx file uses an unsupported compression.');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = buf.subarray(start, start + size);
    if (!method) { files[name] = await new Response(data).text(); continue; }
    // Wrapped as gzip (header, data, checksum + size), which also verifies the checksum.
    const tail = new DataView(new ArrayBuffer(8));
    tail.setUint32(0, crc, true); tail.setUint32(4, fullSize, true);
    const gzip = new Blob([new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]), data, tail]);
    files[name] = await new Response(gzip.stream().pipeThrough(new DecompressionStream('gzip'))).text()
      .catch(() => { throw new Error('the .xlsx file is damaged.'); });
  }
  return files;
}

// .xlsx: the visible worksheets, in workbook order → [{ name, model }].
// Cell text, shared strings (incl. rich text), bold / italic / colour / fill /
// alignment from the styles, and merged cells. Lines (borders) are not read.
async function xlsxSheets(bytes) {
  const files = await unzipXml(bytes);
  const read = p => files[p] || null;
  const wb = parseTree(read('xl/workbook.xml') || '');
  const relsTree = parseTree(read('xl/_rels/workbook.xml.rels') || '');
  const pathOf = sheet => {
    const rel = findFirst(relsTree, n => n.tag === 'relationship' && n.attrs.id === sheet.attrs.id);
    return rel ? 'xl/' + rel.attrs.target.replace(/^\/?xl\//, '').replace(/^\//, '') : null;
  };
  let sheets = findAll(wb, n => n.tag === 'sheet')
    .filter(sh => !/hidden/i.test(sh.attrs.state || ''))
    .map(sh => ({ name: sh.attrs.name || '', path: pathOf(sh) }))
    .filter(sh => sh.path && read(sh.path));
  if (!sheets.length && read('xl/worksheets/sheet1.xml')) sheets = [{ name: 'Sheet1', path: 'xl/worksheets/sheet1.xml' }];
  if (!sheets.length) throw new Error('No worksheet found in this .xlsx file.');
  // Shared strings: <si><t>…</t></si> or rich text <si><r><t>…</t></r>…</si> (phonetic <rPh> skipped).
  const shared = findAll(parseTree(read('xl/sharedStrings.xml') || ''), n => n.tag === 'si').map(si =>
    (si.children || []).filter(k => k.tag === 't' || k.tag === 'r')
      .map(k => (k.tag === 't' ? textOf(k) : (k.children || []).filter(x => x.tag === 't').map(textOf).join(''))).join(''));
  // Styles: cellXfs → font bold / italic / colour, horizontal alignment.
  const styles = parseTree(read('xl/styles.xml') || '');
  const fontsNode = findFirst(styles, n => n.tag === 'fonts');
  const fonts = fontsNode ? (fontsNode.children || []).filter(k => k.tag === 'font').map(f => ({
    bold: !!findFirst(f, k => k.tag === 'b' && k.attrs.val !== '0'),
    italic: !!findFirst(f, k => k.tag === 'i' && k.attrs.val !== '0'),
    color: (() => { const c = findFirst(f, k => k.tag === 'color' && k.attrs.rgb); return c ? normColor('#' + c.attrs.rgb.slice(-6)) : null; })()
  })) : [];
  const fillsNode = findFirst(styles, n => n.tag === 'fills');
  const fills = fillsNode ? (fillsNode.children || []).filter(k => k.tag === 'fill').map(f => {
    const pf = findFirst(f, k => k.tag === 'patternfill');
    if (!pf || pf.attrs.patterntype !== 'solid') return null;
    const fg = findFirst(pf, k => k.tag === 'fgcolor' && k.attrs.rgb);
    return fg ? normColor('#' + fg.attrs.rgb.slice(-6)) : null;
  }) : [];
  const xfsNode = findFirst(styles, n => n.tag === 'cellxfs');
  const xfs = xfsNode ? (xfsNode.children || []).filter(k => k.tag === 'xf').map(xf => ({
    font: fonts[+xf.attrs.fontid || 0] || {}, fill: fills[+xf.attrs.fillid || 0] || null,
    align: (findFirst(xf, k => k.tag === 'alignment') || { attrs: {} }).attrs.horizontal || null
  })) : [];
  return sheets.map(sh => ({ name: sh.name, model: xlsxSheetModel(parseTree(read(sh.path)), shared, xfs) }));
}

function xlsxSheetModel(sheet, shared, xfs) {
  const cells = findAll(sheet, n => n.tag === 'c');
  const grid = [], fmt = [];
  for (const c of cells) {
    const { r, c: col } = refPos(c.attrs.r);
    const v = findFirst(c, n => n.tag === 'v');
    let val = '';
    if (c.attrs.t === 's') val = shared[+textOf(v || { text: '' })] ?? '';
    else if (/^inlinestr$/i.test(c.attrs.t || '')) val = findAll(c, n => n.tag === 't').map(textOf).join('');
    else if (c.attrs.t === 'b') val = textOf(v || { text: '' }) === '1' ? 'TRUE' : 'FALSE';
    else val = v ? textOf(v) : '';
    if (/^-?\d+\.\d{10,}$/.test(val)) val = String(+(+val).toPrecision(12));
    (grid[r] = grid[r] || [])[col] = val;
    if (c.attrs.s) (fmt[r] = fmt[r] || [])[col] = xfs[+c.attrs.s];
  }
  const nr = grid.length;
  if (!nr) return emptyModel();
  for (let r = 0; r < nr; r++) grid[r] = grid[r] || [];
  const m = fromGrid(grid, { header: true });
  m.rows.forEach((row, r) => row.cells.forEach((cell, c) => {
    const f = fmt[r]?.[c];
    if (!f || !cell) return;
    if (f.font.bold) cell.bold = true;
    if (f.font.italic) cell.italic = true;
    if (f.font.color && !/^#000000$/.test(f.font.color)) cell.color = f.font.color;
    if (f.fill && f.fill !== '#ffffff') { cell.bg = f.fill; cell.bgKind = 'cell'; }
    if (f.align && /^(left|center|right)$/.test(f.align)) cell.align = f.align;
  }));
  // Merged cells.
  for (const mc of findAll(sheet, n => n.tag === 'mergecell')) {
    const [a, b] = mc.attrs.ref.split(':');
    if (!b) continue;
    const p = refPos(a), q = refPos(b);
    if (!m.rows[p.r]?.cells[p.c]) continue;
    const cell = m.rows[p.r].cells[p.c];
    cell.rowspan = Math.min(q.r - p.r + 1, m.rows.length - p.r);
    cell.colspan = Math.min(q.c - p.c + 1, ncols(m) - p.c);
    for (let i = 0; i < cell.rowspan; i++) for (let j = 0; j < cell.colspan; j++) if (i || j) m.rows[p.r + i].cells[p.c + j] = null;
  }
  // A cell alignment equal to its column's is the column's.
  m.rows.forEach(row => row.cells.forEach((cell, c) => { if (cell && cell.align === m.cols[c].align) cell.align = null; }));
  return m;
}
// The first worksheet as one model (everything on it).
const fromXlsx = async bytes => (await xlsxSheets(bytes))[0].model;

/* ── Finding the tables in a spreadsheet ─────────────────────────────────── */
// A sheet (or a pasted range) can hold several tables, with titles, notes and
// stray cells around them. A table is a block of filled cells bounded by empty
// rows and columns (Excel's "current region"), at least 2 × 2. A one-cell row
// right above a block (a title) or under it (a note, "Source: …") is left out.

const isNumberText = t => /^[-+]?[\d,]*\.?\d+(e[-+]?\d+)?%?$/i.test(String(t).replace(/\\([$*%])/g, '$1').trim());
const NOTE_TEXT = /^(note|notes|source|sources|data|\*|†|‡|§|\(?[a-z]\)|\d+\)|n\s*=)/i;

function findTables(model, { keepLines = false, keepAlign = false } = {}) {
  const m = clone(model);
  if (!m?.rows?.length || !ncols(m)) return [];
  const R = m.rows.length, C = ncols(m), own = ownerMap(m);
  const anchor = (r, c) => { const [ar, ac] = own[r][c]; return { r: ar, c: ac, cell: m.rows[ar].cells[ac] }; };
  const filled = (r, c) => r >= 0 && c >= 0 && r < R && c < C && !!String(anchor(r, c).cell.text || '').trim();

  // 1. Blocks: grow a rectangle while any cell around it (diagonals too) is filled.
  const taken = m.rows.map(() => new Array(C).fill(false));
  let rects = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    if (taken[r][c] || !filled(r, c)) continue;
    const rc = { r0: r, r1: r, c0: c, c1: c };
    for (let grew = true; grew;) {
      grew = false;
      for (let i = rc.r0 - 1; i <= rc.r1 + 1; i++) for (let j = rc.c0 - 1; j <= rc.c1 + 1; j++) {
        const ring = i < rc.r0 || i > rc.r1 || j < rc.c0 || j > rc.c1;
        if (!ring || !filled(i, j)) continue;
        const a = anchor(i, j);
        rc.r0 = Math.min(rc.r0, a.r); rc.r1 = Math.max(rc.r1, i, a.r + a.cell.rowspan - 1);
        rc.c0 = Math.min(rc.c0, a.c); rc.c1 = Math.max(rc.c1, j, a.c + a.cell.colspan - 1);
        grew = true;
      }
    }
    for (let i = rc.r0; i <= rc.r1; i++) for (let j = rc.c0; j <= rc.c1; j++) taken[i][j] = true;
    rects.push(rc);
  }
  // Blocks that overlap (L-shapes) are one.
  const overlap = (a, b) => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    if (!overlap(rects[i], rects[j])) continue;
    const a = rects[i], b = rects.splice(j, 1)[0];
    Object.assign(a, { r0: Math.min(a.r0, b.r0), r1: Math.max(a.r1, b.r1), c0: Math.min(a.c0, b.c0), c1: Math.max(a.c1, b.c1) });
    i = -1; break;
  }

  // 2. Leave out titles and notes, then empty edge rows and columns.
  const rowAnchors = (r, rc) => {
    const seen = new Map();
    for (let c = rc.c0; c <= rc.c1; c++) if (filled(r, c)) { const a = anchor(r, c); seen.set(a.cell, a); }
    return [...seen.values()];
  };
  const loneCell = (r, rc) => {
    const as = rowAnchors(r, rc);
    if (as.length !== 1) return null;
    const a = as[0];
    const wide = a.c <= rc.c0 && a.c + a.cell.colspan - 1 >= rc.c1;
    return a.r === r && a.cell.rowspan === 1 && (a.c === rc.c0 || wide) ? a : null;
  };
  const trim = rc => {
    for (let changed = true; changed;) {
      changed = false;
      const w = rc.c1 - rc.c0 + 1;
      if (rc.r1 > rc.r0 + 1 && w >= 2 && loneCell(rc.r0, rc) && rowAnchors(rc.r0 + 1, rc).length >= 2) { rc.r0++; changed = true; continue; }
      const note = rc.r1 > rc.r0 + 1 && loneCell(rc.r1, rc);
      if (note && rowAnchors(rc.r1 - 1, rc).length >= 2 && (w >= 3 || NOTE_TEXT.test(note.cell.text.trim()) || note.cell.text.length > 40)) { rc.r1--; changed = true; continue; }
      const emptyRow = r => rowAnchors(r, rc).length === 0;
      const emptyCol = c => { for (let r = rc.r0; r <= rc.r1; r++) if (filled(r, c)) return false; return true; };
      if (rc.r1 > rc.r0 && emptyRow(rc.r0)) { rc.r0++; changed = true; } else if (rc.r1 > rc.r0 && emptyRow(rc.r1)) { rc.r1--; changed = true; }
      else if (rc.c1 > rc.c0 && emptyCol(rc.c0)) { rc.c0++; changed = true; } else if (rc.c1 > rc.c0 && emptyCol(rc.c1)) { rc.c1--; changed = true; }
    }
    return rc;
  };
  rects = rects.map(trim).filter(rc => rc.r1 > rc.r0 && rc.c1 > rc.c0);
  rects.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);

  // 3. Each block as its own table.
  const g = keepLines ? edgeGrid(m) : null;
  return rects.map(rc => {
    const h = rc.r1 - rc.r0 + 1, w = rc.c1 - rc.c0 + 1;
    let t = {
      caption: '', bottom: 0,
      cols: Array.from({ length: w }, (_, j) => ({ align: m.cols[rc.c0 + j].align || 'left', left: 0, right: 0 })),
      rows: Array.from({ length: h }, (_, i) => ({ header: i === 0, top: 0, bg: m.rows[rc.r0 + i].bg || null, cells: new Array(w).fill(null) })),
      latex: { wrap: true, placement: m.latex?.placement || 'h!', rules: m.latex?.rules || 'hline' }
    };
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
      const a = anchor(rc.r0 + i, rc.c0 + j);
      if (a.r !== rc.r0 + i || a.c !== rc.c0 + j) continue;
      const cell = clone(a.cell);
      delete cell.left; delete cell.right;
      cell.rowspan = Math.min(cell.rowspan, h - i); cell.colspan = Math.min(cell.colspan, w - j);
      t.rows[i].cells[j] = cell;
    }
    ownerMap(t);
    // Alignment: numbers right-aligned (as in a spreadsheet), the rest as given.
    t.cols.forEach((col, j) => {
      const body = t.rows.slice(1).map(row => row.cells[j]).filter(cell => cell && cell.colspan === 1 && String(cell.text).trim());
      const numeric = body.length > 0 && body.every(cell => isNumberText(cell.text));
      if (numeric) col.align = keepAlign && col.align !== 'left' ? col.align : 'right';
      else if (!keepAlign) col.align = 'left';
      t.rows.forEach(row => { const cell = row.cells[j]; if (cell && cell.align === col.align) cell.align = null; });
    });
    // Lines: the source's (HTML), or a top line, one under the header and one at the bottom.
    const byWeight = new Map();
    if (g) {
      for (let r = rc.r0; r <= rc.r1 + 1; r++) for (let c = rc.c0; c <= rc.c1; c++) {
        const wt = g.h[r]?.[c]; if (wt) (byWeight.get(wt) || byWeight.set(wt, []).get(wt)).push(`h:${r - rc.r0}:${c - rc.c0}`);
      }
      for (let r = rc.r0; r <= rc.r1; r++) for (let k = rc.c0; k <= rc.c1 + 1; k++) {
        const wt = g.v[r]?.[k]; if (wt) (byWeight.get(wt) || byWeight.set(wt, []).get(wt)).push(`v:${r - rc.r0}:${k - rc.c0}`);
      }
    }
    if (byWeight.size) {
      for (const [wt, ids] of byWeight) t = setEdges(t, ids, wt);
      const cols = {};
      for (const [id, c] of Object.entries(m.lineColors || {})) {
        const { kind, r, i } = parseEdge(id);
        if (kind === 'h' && r >= rc.r0 && r <= rc.r1 + 1 && i >= rc.c0 && i <= rc.c1) cols[`h:${r - rc.r0}:${i - rc.c0}`] = c;
        if (kind === 'v' && r >= rc.r0 && r <= rc.r1 && i >= rc.c0 && i <= rc.c1 + 1) cols[`v:${r - rc.r0}:${i - rc.c0}`] = c;
      }
      if (Object.keys(cols).length) t.lineColors = cols;
    }
    else { t.rows[0].top = 1; if (t.rows[1]) t.rows[1].top = 1; t.bottom = 1; }
    return normalize(t);
  });
}

// The tables in a file or a paste, in reading order (sheet by sheet, top to bottom).
async function tablesFromXlsx(bytes) { return (await xlsxSheets(bytes)).flatMap(sh => findTables(sh.model)); }
function tablesFromText(text, sep) {
  const grid = parseDelimited(String(text || '').replace(/\n+$/, ''), sep);
  if (!grid.length) return [];
  const n = Math.max(1, ...grid.map(r => r.length));
  const m = fromGrid(grid.map(r => Array.from({ length: n }, (_, c) => r[c] ?? '')), { header: false });
  return findTables(m);
}
function tablesFromHtml(html) {
  const m = fromHtml(html);
  return m ? findTables(m, { keepLines: true, keepAlign: true }) : [];
}

/* ── Writers ──────────────────────────────────────────────────────────────── */

const effAlign = (m, cell, c) => cell.align || m.cols[c].align || 'left';
const ALIGN_LETTER = { left: 'l', center: 'c', right: 'r' };

const bars = w => '|'.repeat(w >= 2 ? 2 : w > 0 ? 1 : 0);
// A vertical line in a column spec; a coloured one is !{\color{…}\vrule} (array + xcolor).
const barTex = (w, color) => (!w ? '' : isBlack(color) ? bars(w) : `!{\\color${colorTex(color)}\\vrule${w >= 2 ? '\\hskip\\doublerulesep\\vrule' : ''}}`);
const ruleCss = (w, color) => `${w >= 2 ? '3px double' : w >= 1 ? '1px solid' : '0.5px solid'} ${isBlack(color) ? '#000' : colorCss(color) || color}`;
// The heaviest weight of a line along columns c … c+span-1.
const lineOver = (line, c, span) => Math.max(0, ...Array.from({ length: span }, (_, j) => lineAt(line, c + j)));
// The colour of vertical boundary k when it is the same in every row (else null:
// the cells with a coloured line there say so themselves).
function boundaryColor(m, k) {
  const g = edgeGrid(m), cs = new Set();
  g.v.forEach((row, r) => { if (row[k]) cs.add(lineColor(m, `v:${r}:${k}`) || ''); });
  return cs.size === 1 ? [...cs][0] || null : null;
}
// A cell whose vertical lines differ from its column's (written with \multicolumn).
const ownBars = (m, cell, c, r) => (c === 0 && cell.left != null && cell.left !== (m.cols[0].left || 0)) ||
  (cell.right != null && cell.right !== (m.cols[c + cell.colspan - 1].right || 0)) ||
  (r != null && m.lineColors && ((c === 0 && (lineColor(m, `v:${r}:0`) || null) !== boundaryColor(m, 0)) ||
    (lineColor(m, `v:${r}:${c + cell.colspan}`) || null) !== boundaryColor(m, c + cell.colspan)));

function cellToLatex(cell) {
  let s = textToLatex(cell.text);
  // Empty cells are not wrapped (\textbf{} adds nothing).
  if (s && cell.bold) s = `\\textbf{${s}}`;
  if (s && cell.italic) s = `\\textit{${s}}`;
  if (s && cell.color) s = `\\textcolor${colorTex(cell.color)}{${s}}`;
  if (cell.bg && cell.bgKind === 'box') s = `\\colorbox${colorTex(cell.bg)}{${s}}`;
  if (cell.bg && cell.bgKind !== 'box') s = `\\cellcolor${colorTex(cell.bg)}${s ? ' ' + s : ''}`;
  return s;
}

function toLatex(m) {
  const n = ncols(m);
  const own = ownerMap(m);
  const booktabs = m.latex?.rules === 'booktabs';
  const uses = { xcolor: false, colortbl: false, multirow: false, booktabs, hhline: false };
  m.rows.forEach(row => { if (row.bg) uses.colortbl = true; row.cells.forEach(cell => { if (!cell) return; if (cell.color || cell.bg) uses.xcolor = true; if (cell.bg && cell.bgKind !== 'box') uses.colortbl = true; if (cell.rowspan > 1) uses.multirow = true; }); });
  const pk = [];
  if (uses.xcolor || uses.colortbl) pk.push(`\\usepackage[dvipsnames${uses.colortbl ? ',table' : ''}]{xcolor}`);
  if (uses.multirow) pk.push('\\usepackage{multirow}');
  const hasLineColor = !!(m.lineColors && Object.keys(m.lineColors).length);
  if (hasLineColor) {
    // \arrayrulecolor needs colortbl (xcolor's table option); !{…} needs array.
    if (!pk.length || !/xcolor/.test(pk[0])) pk.unshift('\\usepackage[dvipsnames,table]{xcolor}');
    else pk[0] = '\\usepackage[dvipsnames,table]{xcolor}';
  }
  const bcol = Array.from({ length: n + 1 }, (_, k) => (hasLineColor ? boundaryColor(m, k) : null));
  if (bcol.some(Boolean)) pk.push('\\usepackage{array}');
  const spec = m.cols.map((col, c) => barTex(c === 0 ? col.left : 0, bcol[0]) + (ALIGN_LETTER[col.align] || 'l') + barTex(col.right, bcol[c + 1])).join('');
  const rule = (r, last) => (booktabs ? (r === 0 ? '\\toprule' : last ? '\\bottomrule' : '\\midrule') : '\\hline');
  // A line above row r (r = rows: the bottom line), full or over some columns.
  const ruleLine = (line, r) => {
    const last = r === m.rows.length;
    const cols = Array.from({ length: n }, (_, c) => lineColor(m, `h:${r}:${c}`));
    if (cols.some(Boolean)) {
      // Coloured: \arrayrulecolor before each run of one colour, black again after.
      const seg = Array.from({ length: n }, (_, c) => (insideRowMerge(m, own, r, c) ? 0 : lineAt(line, c)));
      const ct = c => `\\arrayrulecolor${colorTex(c || 'black')}`;
      if (seg.every(w => w && w === seg[0]) && cols.every(c => c === cols[0])) {
        return `${ct(cols[0])}${!booktabs && seg[0] >= 2 ? '\\hline\\hline' : rule(r, last)}${ct(null)}`;
      }
      const runs = [];
      seg.forEach((w, c) => { if (!w) return; const lr = runs[runs.length - 1]; if (lr && lr.b === c - 1 && lr.color === cols[c]) lr.b = c; else runs.push({ a: c, b: c, color: cols[c] }); });
      return runs.map(({ a, b, color }) => `${ct(color)}${booktabs ? `\\cmidrule(lr){${a + 1}-${b + 1}}` : `\\cline{${a + 1}-${b + 1}}`}`).join(' ') + ct(null);
    }
    if (!Array.isArray(line)) return line ? (!booktabs && line >= 2 ? '\\hline\\hline' : rule(r, last)) : '';
    // Not through the text of a cell merged across rows.
    const seg = line.map((w, c) => (insideRowMerge(m, own, r, c) ? 0 : w || 0));
    if (!booktabs && seg.some(w => w >= 2)) { uses.hhline = true; return `\\hhline{${seg.map(w => (w >= 2 ? '=' : w > 0 ? '-' : '~')).join('')}}`; }
    const runs = [];
    seg.forEach((w, c) => { if (!w) return; const last = runs[runs.length - 1]; if (last && last[1] === c - 1) last[1] = c; else runs.push([c, c]); });
    return runs.map(([a, b]) => (booktabs ? `\\cmidrule(lr){${a + 1}-${b + 1}}` : `\\cline{${a + 1}-${b + 1}}`)).join(' ');
  };
  const lines = [];
  m.rows.forEach((row, r) => {
    const rl = ruleLine(row.top, r);
    if (rl) lines.push(rl);
    const parts = [];
    for (let c = 0; c < n;) {
      const [ar, ac] = own[r][c];
      const anchor = m.rows[ar].cells[ac];
      if (ar !== r) {
        // Under a \multirow: an empty placeholder (spanning the same columns).
        parts.push(anchor.colspan > 1 || ownBars(m, anchor, ac, r) ? `\\multicolumn{${anchor.colspan}}{${multiSpec(m, anchor, ac, r)}}{}` : '');
        c += anchor.colspan; continue;
      }
      let s = cellToLatex(anchor);
      if (anchor.rowspan > 1) s = `\\multirow{${anchor.rowspan}}{*}{${s}}`;
      const align = effAlign(m, anchor, c);
      if (anchor.colspan > 1 || align !== m.cols[c].align || ownBars(m, anchor, c, r)) s = `\\multicolumn{${anchor.colspan}}{${multiSpec(m, anchor, c, r)}}{${s}}`;
      parts.push(s);
      c += anchor.colspan;
    }
    lines.push((row.bg ? `\\rowcolor${colorTex(row.bg)} ` : '') + parts.join(' & ') + ' \\\\');
  });
  const bl = ruleLine(m.bottom, m.rows.length);
  if (bl) lines.push(bl);
  if (uses.booktabs) pk.push('\\usepackage{booktabs}');
  if (uses.hhline) pk.push('\\usepackage{hhline}');
  const tab = [`\\begin{tabular}{${spec}}`, ...lines, '\\end{tabular}'];
  const out = [];
  if (pk.length) out.push(`% Requires in the preamble: ${pk.join(' ')}`);
  if (m.latex?.wrap !== false) {
    out.push(`\\begin{table}[${m.latex?.placement || 'h!'}]`, '\\centering');
    if (m.caption) out.push(`\\caption{${textToLatex(m.caption)}}`);
    if (m.latex?.label) out.push(`\\label{${m.latex.label}}`);
    out.push(...tab, '\\end{table}');
  } else {
    if (m.caption) out.push(`% Caption: ${m.caption}`);
    out.push(...tab);
  }
  return out.join('\n');
}
function multiSpec(m, cell, c, r = null) {
  const col = k => (r == null ? null : lineColor(m, `v:${r}:${k}`));
  const first = c === 0 ? barTex(cell.left ?? m.cols[0].left, col(0)) : '';
  return first + (ALIGN_LETTER[effAlign(m, cell, c)] || 'l') + barTex(cell.right ?? m.cols[c + cell.colspan - 1].right, col(c + cell.colspan));
}

function toHtml(m) {
  const n = ncols(m);
  const own = ownerMap(m);
  const headCount = m.rows.findIndex(r => !r.header);
  const nHead = headCount === -1 ? m.rows.length : headCount;
  const out = ['<table style="border-collapse: collapse">'];
  if (m.caption) out.push(`<caption>${textToHtml(m.caption)}</caption>`);
  const rowHtml = (row, r) => {
    const cells = [];
    row.cells.forEach((cell, c) => {
      if (!cell || own[r][c][0] !== r || own[r][c][1] !== c) return;
      const st = [`text-align: ${effAlign(m, cell, c)}`];
      const hcol = rr => Array.from({ length: cell.colspan }, (_, j) => lineColor(m, `h:${rr}:${c + j}`)).find(Boolean) || null;
      const top = lineOver(row.top, c, cell.colspan);
      if (top) st.push(`border-top: ${ruleCss(top, hcol(r))}`);
      const below = r + cell.rowspan;
      const bottom = lineOver(below === m.rows.length ? m.bottom : m.rows[below].top, c, cell.colspan);
      if (bottom) st.push(`border-bottom: ${ruleCss(bottom, hcol(below))}`);
      const left = c === 0 ? cell.left ?? m.cols[0].left : 0, right = cell.right ?? m.cols[c + cell.colspan - 1].right;
      if (left) st.push(`border-left: ${ruleCss(left >= 2 ? 2 : 1, lineColor(m, `v:${r}:0`))}`);
      if (right) st.push(`border-right: ${ruleCss(right >= 2 ? 2 : 1, lineColor(m, `v:${r}:${c + cell.colspan}`))}`);
      if (cell.color) st.push(`color: ${colorCss(cell.color) || cell.color}`);
      if (cell.bg) st.push(`background-color: ${colorCss(cell.bg) || cell.bg}`);
      const tag = row.header ? 'th' : cell.th ? 'th' : 'td';
      const scope = row.header ? ' scope="col"' : cell.th ? ' scope="row"' : '';
      let inner = textToHtml(cell.text);
      if (inner && cell.bold && !(row.header && tag === 'th')) inner = `<strong>${inner}</strong>`;
      if (inner && cell.italic) inner = `<em>${inner}</em>`;
      cells.push(`<${tag}${scope}${cell.colspan > 1 ? ` colspan="${cell.colspan}"` : ''}${cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ''} style="${st.join('; ')}">${inner}</${tag}>`);
    });
    return `<tr${row.bg ? ` style="background-color: ${colorCss(row.bg) || row.bg}"` : ''}>${cells.join('')}</tr>`;
  };
  if (nHead) out.push(`<thead>${m.rows.slice(0, nHead).map((row, r) => rowHtml(row, r)).join('\n')}</thead>`);
  if (nHead < m.rows.length) out.push(`<tbody>\n${m.rows.slice(nHead).map((row, i) => rowHtml(row, i + nHead)).join('\n')}\n</tbody>`);
  out.push('</table>');
  return out.join('\n');
}

function toMarkdown(m) {
  const n = ncols(m);
  const own = ownerMap(m);
  const cellMd = (r, c) => {
    const [ar, ac] = own[r][c];
    if (ar !== r || ac !== c) return '';
    const cell = m.rows[r].cells[c];
    let s = textToMarkdown(cell.text);
    if (s && cell.bold && !m.rows[r].header) s = `**${s}**`;
    if (s && cell.italic) s = `*${s}*`;
    return s;
  };
  const line = cells => `| ${cells.join(' | ')} |`;
  const headIdx = m.rows[0]?.header ? 0 : -1;
  const head = headIdx === 0 ? Array.from({ length: n }, (_, c) => cellMd(0, c)) : Array.from({ length: n }, (_, c) => cellMd(0, c));
  const delim = m.cols.map(col => (col.align === 'center' ? ':---:' : col.align === 'right' ? '---:' : ':---'));
  const body = m.rows.slice(1).map((row, i) => line(Array.from({ length: n }, (_, c) => cellMd(i + 1, c))));
  const out = [];
  if (m.caption) out.push(`**${textToMarkdown(m.caption)}**`, '');
  out.push(line(head), line(delim), ...body);
  return out.join('\n');
}

function toDelimited(m, sep) {
  const own = ownerMap(m);
  const q = v => (sep === ',' ? (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v) : (/[\t"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v));
  return m.rows.map((row, r) => row.cells.map((_, c) => {
    const [ar, ac] = own[r][c];
    return ar === r && ac === c ? q(textToPlain(m.rows[r].cells[c].text)) : '';
  }).join(sep)).join(sep === ',' ? '\r\n' : '\n');
}
const toTSV = m => toDelimited(m, '\t');
const toCSV = m => toDelimited(m, ',');

const WRITERS = { latex: toLatex, markdown: toMarkdown, html: toHtml };
const writeTable = (m, format) => WRITERS[format](m);
// Several tables, stacked (one after another, separated by a blank line). LaTeX
// lists the packages they need once, at the top.
function writeTables(models, format) {
  const list = Array.isArray(models) ? models : [models];
  if (format !== 'latex') return list.map(m => WRITERS[format](m)).join('\n\n');
  const pkgs = new Map();
  const bodies = list.map(m => {
    const t = toLatex(m);
    const head = t.match(/^% Requires in the preamble: (.*)\n/);
    if (!head) return t;
    for (const [, opts, name] of head[1].matchAll(/\\usepackage(?:\[([^\]]*)\])?\{([^}]+)\}/g)) {
      const set = pkgs.get(name) || new Set();
      (opts ? opts.split(',') : []).forEach(o => set.add(o));
      pkgs.set(name, set);
    }
    return t.slice(head[0].length);
  });
  const pre = pkgs.size ? `% Requires in the preamble: ${[...pkgs].map(([name, o]) => `\\usepackage${o.size ? `[${[...o].join(',')}]` : ''}{${name}}`).join(' ')}\n` : '';
  return pre + bodies.join('\n\n');
}
function parseTable(code, format) {
  try {
    if (format === 'latex') return fromLatex(code);
    if (format === 'markdown') return fromMarkdown(code);
    if (format === 'html') return fromHtml(code);
  } catch (_) { /* unreadable: no sheet */ }
  return null;
}

// The output is one or more tables and nothing else (that a rewrite would lose)
// → their models, in order; otherwise null.
function detectTables(code, format) {
  const src = String(code || '').trim();
  if (!src) return null;
  const pieces = [];
  if (format === 'latex') {
    const s = SheetDeps.stripLatexComments(src);
    let pos = 0, env;
    while ((env = SheetDeps.nextEnv(s, pos))) {
      const gap = s.slice(pos, env.start).replace(/\\usepackage(\[[^\]]*\])?\{[^}]*\}/g, '').replace(/\\(centering|medskip|bigskip|smallskip|par|noindent|vspace\*?\{[^}]*\})/g, '');
      if (gap.trim()) return null;
      pieces.push(s.slice(env.start, env.end));
      pos = env.end;
    }
    if (s.slice(pos).trim() || !pieces.length) return null;
  } else if (format === 'markdown') {
    const lines = src.replace(/\r\n?/g, '\n').split('\n');
    let i = 0;
    while (i < lines.length) {
      if (!lines[i].trim()) { i++; continue; }
      const start = i;
      if (/^\s*\*\*.+\*\*\s*$/.test(lines[i])) { i++; while (i < lines.length && !lines[i].trim()) i++; }
      if (!(lines[i]?.includes('|') && MD_DELIM.test(lines[i + 1] || ''))) return null;
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) i++;
      pieces.push(lines.slice(start, i).join('\n'));
    }
    if (!pieces.length) return null;
  } else if (format === 'html') {
    let pos = 0;
    const open = /<table\b/gi;
    for (let m; (m = (open.lastIndex = pos, open.exec(src)));) {
      if (src.slice(pos, m.index).replace(/<br\s*\/?>/gi, '').trim()) return null;
      const close = src.toLowerCase().indexOf('</table>', m.index);
      if (close < 0) return null;
      const piece = src.slice(m.index, close + 8);
      if (/<table\b/i.test(piece.slice(6))) return null; // a table inside a table
      pieces.push(piece);
      pos = close + 8;
    }
    if (src.slice(pos).replace(/<br\s*\/?>/gi, '').trim() || !pieces.length) return null;
  } else return null;
  const models = pieces.map(p => detectTable(p, format));
  return models.every(Boolean) ? models : null;
}

// The output is a single table (and nothing else that a rewrite would lose).
function detectTable(code, format) {
  const s = String(code || '').trim();
  if (!s) return null;
  if (format === 'latex') {
    const t = findLatexTable(s);
    if (!t || t.extra) return null;
    if (SheetDeps.nextEnv(t.body, 0)) return null; // nested environments (e.g. a minipage): leave to the AI
    return fromLatex(s);
  }
  if (format === 'markdown') {
    const m = fromMarkdown(s);
    return m && !m._extra ? (delete m._extra, m) : null;
  }
  if (format === 'html') {
    const tree = parseTree(s);
    const top = tree.children.filter(k => k.tag || k.text.trim());
    if (top.length !== 1 || top[0].tag !== 'table') return null;
    if (findAll(top[0], n => n.tag === 'table').length) return null;
    return fromHtml(s);
  }
  return null;
}

/* ── Editing operations (all return the new model; the input is not changed) ─ */

function insertRow(model, at, { header } = {}) {
  const m = clone(model), n = ncols(m), own = ownerMap(m);
  const row = newRow(n, header ?? false);
  if (at > 0 && at < m.rows.length) {
    // Inside a vertical merge: grow it instead of adding a cell there.
    for (let c = 0; c < n;) {
      const [ar, ac] = own[at][c];
      const a = m.rows[ar].cells[ac];
      if (ar < at) { a.rowspan++; for (let j = 0; j < a.colspan; j++) row.cells[c + j] = null; }
      c += a.colspan;
    }
  }
  remapLineColors(m, (k, r, i) => (k === 'h' ? [r > at || (r === at && at > 0) ? r + 1 : r, i] : [r >= at ? r + 1 : r, i]));
  if (at === 0 && m.rows[0]) { row.top = m.rows[0].top; m.rows[0].top = 0; }
  else {
    // A table ruled between every row gets a line above the new row too.
    const inner = m.rows.slice(1).map(x => JSON.stringify(x.top || 0));
    if (inner.length && inner.every(x => x === inner[0]) && inner[0] !== '0') row.top = JSON.parse(inner[0]);
  }
  m.rows.splice(at, 0, row);
  return m;
}

const compactLine = arr => (arr.every(w => w === arr[0]) ? arr[0] : arr);

function deleteRow(model, at) {
  const m = clone(model), own = ownerMap(m);
  if (m.rows.length <= 1) return m;
  const n = ncols(m);
  for (let c = 0; c < n;) {
    const [ar, ac] = own[at][c];
    const a = m.rows[ar].cells[ac];
    if (ar < at) a.rowspan--;
    else if (a.rowspan > 1) { a.rowspan--; m.rows[at + 1].cells[c] = a; }
    c += a.colspan;
  }
  remapLineColors(m, (k, r, i) => (k === 'h' ? [r > at ? r - 1 : r, i] : r === at ? null : [r > at ? r - 1 : r, i]));
  const gone = m.rows.splice(at, 1)[0];
  // The line above the deleted row is kept (the heavier of the two, per column).
  if (m.rows[at]) m.rows[at].top = compactLine(Array.from({ length: n }, (_, c) => Math.max(lineAt(gone.top, c), lineAt(m.rows[at].top, c))));
  return m;
}

function insertCol(model, at) {
  const m = clone(model), own = ownerMap(m), n = ncols(m);
  // Vertical lines: a table ruled between every column gets one for the new column too.
  const rights = m.cols.map(col => col.right || 0);
  const uniform = rights.every(x => x === rights[0]);
  const fresh = { align: m.cols[Math.min(at, n - 1)]?.align || 'left', left: 0, right: uniform ? rights[0] : 0 };
  if (at === n && n) { fresh.right = m.cols[n - 1].right || 0; if (!uniform) m.cols[n - 1].right = 0; }
  m.cols.splice(at, 0, fresh);
  remapLineColors(m, (k, r, i) => (k === 'h' ? [r, i >= at ? i + 1 : i] : [r, i > at || (at === n && i === n) ? i + 1 : i]));
  if (at === 0) { m.cols[0].left = m.cols[1]?.left || 0; if (m.cols[1]) m.cols[1].left = 0; }
  // Lines over columns: the new column continues a line running through that spot.
  const grow = line => {
    if (!Array.isArray(line)) return line;
    const v = at === 0 ? line[0] : at === n ? line[n - 1] : (line[at - 1] === line[at] ? line[at] : 0);
    const out = line.slice(); out.splice(at, 0, v || 0); return out;
  };
  m.rows.forEach(row => { row.top = grow(row.top); });
  m.bottom = grow(m.bottom);
  m.rows.forEach((row, r) => {
    let slot = newCell();
    if (at > 0 && at < n) {
      const [ar, ac] = own[r][at];
      if (ac < at) { slot = null; if (ar === r) m.rows[ar].cells[ac].colspan++; }
    }
    row.cells.splice(at, 0, slot);
  });
  return m;
}

function deleteCol(model, at) {
  const m = clone(model), own = ownerMap(m);
  if (ncols(m) <= 1) return m;
  m.rows.forEach((row, r) => {
    const [ar, ac] = own[r][at];
    const a = m.rows[ar].cells[ac];
    if (ar === r) {
      if (ac < at) a.colspan--;
      else if (a.colspan > 1) { a.colspan--; row.cells[at + 1] = a; }
    }
  });
  m.rows.forEach(row => row.cells.splice(at, 1));
  const last = at === ncols(m) - 1; // (the column is still in m.cols here)
  remapLineColors(m, (k, r, i) => (k === 'h' ? (i === at ? null : [r, i > at ? i - 1 : i])
    : i === at + 1 ? (last ? [r, at] : null) : i === at && last ? null : [r, i > at + 1 ? i - 1 : i]));
  const shrink = line => (Array.isArray(line) ? compactLine(line.filter((_, c) => c !== at)) : line);
  m.rows.forEach(row => { row.top = shrink(row.top); });
  m.bottom = shrink(m.bottom);
  const gone = m.cols.splice(at, 1)[0];
  if (at === 0 && m.cols[0]) m.cols[0].left = gone.left;
  // Deleting the last column keeps the table's right edge.
  if (at === m.cols.length && at > 0) m.cols[at - 1].right = gone.right;
  return m;
}

// Merged cells crossing the boundary between rows a and b (or columns) block a move.
const isPlainRow = (m, r) => m.rows[r] && m.rows[r].cells.every(c => c && c.rowspan === 1) && !ownerMap(m)[r].some(([ar]) => ar !== r);
const isPlainCol = (m, c) => m.rows.every((row, r) => { const [ar, ac] = ownerMap(m)[r][c]; const a = m.rows[ar].cells[ac]; return ac === c && a.colspan === 1; });

function moveRow(model, r, d) {
  const to = r + d;
  if (to < 0 || to >= model.rows.length || !isPlainRow(model, r) || !isPlainRow(model, to)) return null;
  const m = clone(model);
  const [a, b] = [m.rows[r], m.rows[to]];
  [a.cells, b.cells] = [b.cells, a.cells];
  [a.header, b.header] = [b.header, a.header];
  [a.bg, b.bg] = [b.bg, a.bg];
  return m;
}

function moveCol(model, c, d) {
  const to = c + d;
  if (to < 0 || to >= ncols(model) || !isPlainCol(model, c) || !isPlainCol(model, to)) return null;
  const m = clone(model);
  m.rows.forEach(row => { [row.cells[c], row.cells[to]] = [row.cells[to], row.cells[c]]; });
  [m.cols[c].align, m.cols[to].align] = [m.cols[to].align, m.cols[c].align];
  return m;
}

function setCellText(model, r, c, text) {
  const m = clone(model);
  const [ar, ac] = ownerMap(m)[r][c];
  m.rows[ar].cells[ac].text = String(text).replace(/\s*\n\s*/g, ' ');
  return m;
}

// Apply fn(cell) to every anchor cell in a range { r0, c0, r1, c1 }.
function updateRange(model, range, fn) {
  const m = clone(model), own = ownerMap(m), seen = new Set();
  for (let r = range.r0; r <= range.r1; r++) for (let c = range.c0; c <= range.c1; c++) {
    const [ar, ac] = own[r][c];
    const key = ar + ',' + ac;
    if (seen.has(key)) continue;
    seen.add(key);
    fn(m.rows[ar].cells[ac], ar, ac);
  }
  return m;
}
const rangeCells = (m, range) => { const out = []; updateRange(m, range, cell => out.push(cell)); return out; };

function setAlign(model, range, align) {
  const full = range.r0 === 0 && range.r1 === model.rows.length - 1;
  let m = updateRange(model, range, cell => { cell.align = null; });
  if (full) { for (let c = range.c0; c <= range.c1; c++) m.cols[c].align = align; return m; }
  return updateRange(m, range, (cell, r, c) => { cell.align = align === m.cols[c].align ? null : align; });
}
function toggleFlag(model, range, flag) {
  const on = !rangeCells(model, range).every(c => c[flag]);
  return updateRange(model, range, cell => { cell[flag] = on; });
}
const clearRange = (model, range) => updateRange(model, range, cell => { cell.text = ''; });

function toggleHeader(model, r) {
  const m = clone(model);
  m.rows[r].header = !m.rows[r].header;
  return m;
}

// Paste a grid of texts (or a model) at r, c, growing the table when needed.
function pasteBlock(model, r, c, block) {
  let m = clone(model);
  const grid = Array.isArray(block) ? block.map(row => row.map(v => ({ ...newCell(escapeInline(String(v ?? '').trim())) }))) : block.rows.map(row => row.cells.map(cell => (cell ? { ...cell, colspan: 1, rowspan: 1 } : newCell())));
  const h = grid.length, w = Math.max(0, ...grid.map(row => row.length));
  while (m.rows.length < r + h) m = insertRow(m, m.rows.length);
  while (ncols(m) < c + w) m = insertCol(m, ncols(m));
  const own = ownerMap(m);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) {
    const src = grid[i][j];
    if (!src) continue;
    const [ar, ac] = own[r + i][c + j];
    const dst = m.rows[ar].cells[ac];
    Object.assign(dst, { text: src.text, bold: src.bold, italic: src.italic, color: src.color, bg: src.bg, bgKind: src.bgKind });
  }
  return m;
}
const rangeToGrid = (m, range) => {
  const own = ownerMap(m), out = [];
  for (let r = range.r0; r <= range.r1; r++) {
    const row = [];
    for (let c = range.c0; c <= range.c1; c++) { const [ar, ac] = own[r][c]; row.push(ar === r && ac === c ? textToPlain(m.rows[r].cells[c].text) : ''); }
    out.push(row);
  }
  return out;
};
const gridToTSV = grid => grid.map(row => row.map(v => (/[\t"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\t')).join('\n');

// Make a table read from anywhere a reasonable sheet (at least one row and column).
function normalize(m) {
  if (!m || !m.rows.length || !ncols(m)) return emptyModel();
  ownerMap(m);
  const n = ncols(m);
  const fix = line => (Array.isArray(line) ? Array.from({ length: n }, (_, c) => line[c] || 0) : line || 0);
  m.rows.forEach(row => { row.top = fix(row.top); });
  m.bottom = fix(m.bottom);
  return compactEdges(m);
}

return {
  emptyModel, normalize, ownerMap, anchorOf, inlineRuns, textToHtml, textToLatex, textToMarkdown, textToPlain, texToPlain, colorCss,
  fromLatex, fromMarkdown, fromHtml, fromDelimited, parseDelimited, fromGrid, fromXlsx, xlsxSheets, parseTree, mathmlToTex,
  findTables, tablesFromXlsx, tablesFromText, tablesFromHtml,
  toLatex, toMarkdown, toHtml, toTSV, toCSV, writeTable, writeTables, parseTable, detectTable, detectTables,
  insertRow, deleteRow, insertCol, deleteCol, moveRow, moveCol, setCellText, setAlign, toggleFlag, clearRange, toggleHeader,
  edgeGrid, setEdges, compactEdges, edgesOfRange, edgeLine, setEdgeColor, setCellColor,
  pasteBlock, rangeToGrid, gridToTSV, rangeCells, escapeInline
};
})();

if (typeof module !== 'undefined') module.exports = SHEET_API;
