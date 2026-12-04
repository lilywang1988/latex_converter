// preview.js — renders LaTeX, Markdown or HTML output into an HTML page for the
// "Preview" view. Math is rendered with KaTeX as MathML (browsers render MathML
// natively, so no fonts or CSS are needed). Markdown is parsed with marked.
// LaTeX has no browser engine, so this file includes a small converter for the
// constructs this extension produces: tabular tables (\hline, |, \multicolumn,
// \multirow, colors, bold/italic, captions), equation/align blocks, inline
// math, sections and lists.
//
// The result is shown in the popup inside a shadow root after sanitizing (see
// renderPreviewInto); buildPreviewDocument() builds a locked-down standalone page.

// ── Helpers ──────────────────────────────────────────────────────────────────

const escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// TeX → MathML via KaTeX. Never throws: bad TeX is shown in red by KaTeX.
function renderTex(tex, display) {
  const src = String(tex).trim();
  if (typeof katex === 'undefined') return `<code>${escapeHtml(src)}</code>`;
  try {
    const html = katex.renderToString(src, { displayMode: !!display, output: 'mathml', throwOnError: false, strict: 'ignore', trust: false });
    return display ? `<div class="math-display">${html}</div>` : html;
  } catch (err) {
    return `<code class="tex-error" title="${escapeHtml(err.message)}">${escapeHtml(src)}</code>`;
  }
}

// Index of the brace that closes the group opening at s[open] ('{' or '['), or -1.
function matchBrace(s, open) {
  const o = s[open], c = o === '{' ? '}' : ']';
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === o) depth++;
    else if (s[i] === c && --depth === 0) return i;
  }
  return -1;
}

// Read `n` brace arguments (skipping optional [..] and whitespace) starting at i.
// Returns { args, opt, end } or null if the arguments are missing.
function readArgs(s, i, n) {
  let opt = null;
  const skipWs = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  skipWs();
  if (s[i] === '[') {
    const e = matchBrace(s, i);
    if (e < 0) return null;
    opt = s.slice(i + 1, e); i = e + 1;
  }
  const args = [];
  for (let k = 0; k < n; k++) {
    skipWs();
    if (s[i] !== '{') {
      // A single token argument, e.g. \textbf x
      if (i < s.length && s[i] !== '}' ) { args.push(s[i]); i++; continue; }
      return null;
    }
    const e = matchBrace(s, i);
    if (e < 0) return null;
    args.push(s.slice(i + 1, e)); i = e + 1;
  }
  return { args, opt, end: i };
}

// Split s on `sep` (a string) at brace depth 0, outside $..$ math, ignoring escaped "\sep".
function splitTop(s, sep) {
  const out = [];
  let depth = 0, inMath = false, last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      if (sep === '\\\\' && s[i + 1] === '\\' && depth === 0 && !inMath) { out.push(s.slice(last, i)); i++; last = i + 1; continue; }
      i++; continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === '$') inMath = !inMath;
    else if (depth === 0 && !inMath && s.startsWith(sep, i) && sep !== '\\\\') { out.push(s.slice(last, i)); last = i + sep.length; i += sep.length - 1; }
  }
  out.push(s.slice(last));
  return out;
}

// xcolor names / [HTML]{..} / [rgb]{..} → a safe CSS color, or null.
const DVIPS_COLORS = {
  forestgreen: '#228b22', olivegreen: '#556b2f', junglegreen: '#29ab87', emerald: '#00a99d', limegreen: '#32cd32',
  navyblue: '#000080', royalblue: '#4169e1', skyblue: '#87ceeb', cerulean: '#007ba7', midnightblue: '#191970',
  brickred: '#b22222', bittersweet: '#c04f17', orangered: '#ff4500', redorange: '#ff5349', mahogany: '#a52a2a',
  goldenrod: '#daa520', dandelion: '#fdbc42', apricot: '#fbb982', peach: '#ffcba4', melon: '#fdbcb4',
  plum: '#8e4585', orchid: '#da70d6', purple: '#800080', violet: '#8f00ff', lavender: '#e6e6fa', magenta: '#ff00ff',
  gray: '#808080', lightgray: '#d3d3d3', darkgray: '#404040', black: '#000', white: '#fff',
  red: '#ff0000', green: '#008000', blue: '#0000ff', cyan: '#00ffff', yellow: '#ffff00', orange: '#ff8000',
  brown: '#a52a2a', lime: '#bfff00', olive: '#808000', pink: '#ffc0cb', teal: '#008080'
};
function cssColor(model, spec) {
  const v = String(spec || '').trim();
  if (!v) return null;
  const m = (model || '').trim().toLowerCase();
  if (m === 'html' && /^[0-9a-f]{6}$/i.test(v)) return '#' + v;
  if ((m === 'rgb' || m === 'rgb255' || m === 'RGB'.toLowerCase()) && /^[\d.\s,]+$/.test(v)) {
    const p = v.split(',').map(Number);
    if (p.length === 3 && p.every(Number.isFinite)) {
      const scale = p.some(x => x > 1) ? 1 : 255;
      return `rgb(${p.map(x => Math.round(Math.min(255, x * scale))).join(',')})`;
    }
  }
  if (m === 'gray' && /^[\d.]+$/.test(v)) { const g = Math.round(Math.min(1, +v) * 255); return `rgb(${g},${g},${g})`; }
  // "red!20" (xcolor tint) → lighter color
  const tint = v.match(/^([a-zA-Z]+)!(\d{1,3})$/);
  if (tint) {
    const base = DVIPS_COLORS[tint[1].toLowerCase()];
    if (base) return `color-mix(in srgb, ${base} ${Math.min(100, +tint[2])}%, white)`;
  }
  if (/^[a-zA-Z]+$/.test(v)) return DVIPS_COLORS[v.toLowerCase()] || v.toLowerCase();
  return null;
}

// ── LaTeX inline text ────────────────────────────────────────────────────────

// Commands with brace arguments → HTML. `r` renders an argument recursively.
const INLINE_COMMANDS = {
  textbf: [1, (a, r) => `<strong>${r(a[0])}</strong>`],
  textit: [1, (a, r) => `<em>${r(a[0])}</em>`],
  emph: [1, (a, r) => `<em>${r(a[0])}</em>`],
  textsl: [1, (a, r) => `<em>${r(a[0])}</em>`],
  underline: [1, (a, r) => `<u>${r(a[0])}</u>`],
  texttt: [1, (a, r) => `<code>${r(a[0])}</code>`],
  textsc: [1, (a, r) => `<span style="font-variant:small-caps">${r(a[0])}</span>`],
  textsuperscript: [1, (a, r) => `<sup>${r(a[0])}</sup>`],
  textsubscript: [1, (a, r) => `<sub>${r(a[0])}</sub>`],
  textcolor: [2, (a, r, opt) => { const c = cssColor(opt, a[0]); return c ? `<span style="color:${c}">${r(a[1])}</span>` : r(a[1]); }],
  colorbox: [2, (a, r, opt) => { const c = cssColor(opt, a[0]); return c ? `<span style="background:${c}">${r(a[1])}</span>` : r(a[1]); }],
  href: [2, (a, r) => `<a href="${escapeHtml(a[0])}">${r(a[1])}</a>`],
  url: [1, a => `<a href="${escapeHtml(a[0])}">${escapeHtml(a[0])}</a>`],
  footnote: [1, (a, r) => `<sup title="${escapeHtml(a[0])}">*</sup>`],
  makecell: [1, (a, r) => r(a[0].replace(/\\\\/g, '\u0001BR\u0001'))],
  shortstack: [1, (a, r) => r(a[0].replace(/\\\\/g, '\u0001BR\u0001'))],
  caption: [1, (a, r) => `<div class="caption">${r(a[0])}</div>`],
  section: [1, (a, r) => `<h2>${r(a[0])}</h2>`],
  subsection: [1, (a, r) => `<h3>${r(a[0])}</h3>`],
  subsubsection: [1, (a, r) => `<h4>${r(a[0])}</h4>`],
  paragraph: [1, (a, r) => `<strong>${r(a[0])}</strong> `],
  title: [1, (a, r) => `<h1>${r(a[0])}</h1>`],
  // Layout/metadata commands whose arguments shouldn't be shown.
  label: [1, () => ''], ref: [1, a => `<span class="ref">[${escapeHtml(a[0])}]</span>`], cite: [1, a => `[${escapeHtml(a[0])}]`],
  vspace: [1, () => ''], hspace: [1, () => ' '], usepackage: [1, () => ''], documentclass: [1, () => ''],
  cellcolor: [1, () => ''], rowcolor: [1, () => ''], color: [1, () => ''], arraystretch: [0, () => ''],
  setlength: [2, () => ''], renewcommand: [2, () => ''], definecolor: [3, () => ''], cline: [1, () => ''], cmidrule: [1, () => '']
};
const SYMBOLS = { '%': '%', '&': '&amp;', '_': '_', '#': '#', '$': '$', '{': '{', '}': '}', ',': ' ', ';': ' ', ':': ' ', ' ': ' ', '!': '', '-': '', '/': '' };
const WORD_SYMBOLS = { LaTeX: 'LaTeX', TeX: 'TeX', ldots: '…', dots: '…', textendash: '–', textemdash: '—', textbullet: '•', textdegree: '°', degree: '°', copyright: '©', S: '§', P: '¶', dag: '†', ddag: '‡', textasciitilde: '~', textbackslash: '\\', textless: '&lt;', textgreater: '&gt;', textbar: '|', quad: ' ', qquad: '  ', newline: '<br>', linebreak: '<br>', par: '<br>', today: '' };

// Render LaTeX text (no block environments) to HTML. Math ($..$, \(..\),
// \[..\], $$..$$) is rendered with KaTeX.
function latexInline(src) {
  const s = String(src);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    // Math
    if (ch === '$') {
      const display = s[i + 1] === '$';
      const start = i + (display ? 2 : 1);
      const end = display ? s.indexOf('$$', start) : findClosingDollar(s, start);
      if (end > start) { out += renderTex(s.slice(start, end), display); i = end + (display ? 1 : 0); continue; }
      out += '$'; continue;
    }
    if (ch === '\\' && (s[i + 1] === '(' || s[i + 1] === '[')) {
      const close = s[i + 1] === '(' ? '\\)' : '\\]';
      const end = s.indexOf(close, i + 2);
      if (end > 0) { out += renderTex(s.slice(i + 2, end), s[i + 1] === '['); i = end + 1; continue; }
    }
    if (ch === '\\') {
      const next = s[i + 1];
      if (next === '\\') { out += '<br>'; i++; const m = s.slice(i + 1).match(/^\s*\[[^\]]*\]/); if (m) i += m[0].length; continue; }
      if (next in SYMBOLS) { out += SYMBOLS[next]; i++; continue; }
      const m = s.slice(i + 1).match(/^[a-zA-Z]+\*?/);
      if (!m) { i++; continue; }
      const name = m[0].replace(/\*$/, '');
      let j = i + 1 + m[0].length;
      if (name in WORD_SYMBOLS) { out += WORD_SYMBOLS[name]; if (s[j] === '{' && s[j + 1] === '}') j += 2; i = j - 1; continue; }
      const def = INLINE_COMMANDS[name];
      if (def) {
        const got = readArgs(s, j, def[0]);
        if (got) { out += def[1](got.args, latexInline, got.opt); i = got.end - 1; continue; }
      }
      // Unknown command: drop the name, keep a following {group}'s content.
      i = j - 1;
      continue;
    }
    if (ch === '{' || ch === '}') continue;
    if (ch === '~') { out += '&nbsp;'; continue; }
    if (ch === '-' && s.startsWith('---', i)) { out += '—'; i += 2; continue; }
    if (ch === '-' && s.startsWith('--', i)) { out += '–'; i += 1; continue; }
    if (ch === '`' && s[i + 1] === '`') { out += '“'; i++; continue; }
    if (ch === "'" && s[i + 1] === "'") { out += '”'; i++; continue; }
    out += ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch === '"' ? '&quot;' : ch;
  }
  return out.replace(/\u0001BR\u0001/g, '<br>');
}

function findClosingDollar(s, from) {
  for (let k = from; k < s.length; k++) {
    if (s[k] === '\\') { k++; continue; }
    if (s[k] === '$') return k;
  }
  return -1;
}

// ── LaTeX tabular ────────────────────────────────────────────────────────────

// Column spec "|l|c|r|", "p{3cm}", "*{3}{c}", "@{}l@{}" → [{ align, left, right }]
function parseColSpec(spec) {
  let s = String(spec).replace(/\s+/g, '');
  // Expand *{n}{cols}
  for (let guard = 0; guard < 10 && s.includes('*{'); guard++) {
    s = s.replace(/\*\{(\d+)\}\{([^{}]*)\}/, (_, n, c) => c.repeat(Math.min(50, +n)));
  }
  const cols = [];
  let pendingBorder = 0, pendingColor = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '|') { if (cols.length) cols[cols.length - 1].right++; else pendingBorder++; continue; }
    // A coloured line: !{\color{red}\vrule} (two \vrule: a double line).
    if (ch === '!' && s[i + 1] === '{') {
      const end = matchBrace(s, i + 1);
      if (end < 0) break;
      const inner = s.slice(i + 2, end);
      const n = (inner.match(/\\vrule/g) || []).length;
      const cm = inner.match(/\\color(?:\[([^\]]*)\])?\{([^}]*)\}/);
      if (n) {
        const color = cm ? { model: cm[1] || null, spec: cm[2] } : null;
        if (cols.length) { cols[cols.length - 1].right += Math.min(2, n); cols[cols.length - 1].rightColor = color; }
        else { pendingBorder += Math.min(2, n); pendingColor = color; }
      }
      i = end; continue;
    }
    if ((ch === '@' || ch === '>' || ch === '<') && s[i + 1] === '{') { i = matchBrace(s, i + 1); if (i < 0) break; continue; }
    let align = { l: 'left', c: 'center', r: 'right', X: 'left', S: 'center' }[ch];
    if ('pmb'.includes(ch) && s[i + 1] === '{') { align = 'left'; i = matchBrace(s, i + 1); if (i < 0) break; }
    if (!align) continue;
    cols.push({ align, left: pendingBorder, right: 0, leftColor: pendingColor, rightColor: null });
    pendingBorder = 0; pendingColor = null;
  }
  return cols;
}

const RULE_RE = /^\s*(\\(hline|toprule|midrule|bottomrule|hhline\{[^}]*\})|\\(cline|cmidrule)(\([^)]*\))?\{[^}]*\}|\\arrayrulecolor(\[[^\]]*\])?\{[^}]*\})\s*/;

// The rules before a row → { top, seg }: top is the heaviest (0 none, 0.5 thin
// \midrule/\cmidrule, 1 \hline/\toprule, 2 double \hline\hline); seg is the weight
// per column when the line is not the same across the table (\cline, \cmidrule,
// \hhline), otherwise null.
// Colours: \arrayrulecolor{…} applies to the rules after it (it carries over rows),
// so `color` comes in and the colour in force at the end goes out; segColor has
// the colour of each column's line ({ model, spec } or null = black).
function readRules(chunk, ncols, color = null) {
  let full = 0, hlines = 0, fullColor = null;
  const seg = new Array(ncols).fill(0), segColor = new Array(ncols).fill(null);
  let partial = false;
  for (let m; (m = chunk.match(RULE_RE));) {
    const r = m[0].trim();
    const ac = r.match(/^\\arrayrulecolor(?:\[([^\]]*)\])?\{([^}]*)\}/);
    if (ac) { color = /^black$/i.test(ac[2]) && !ac[1] ? null : { model: ac[1] || null, spec: ac[2] }; chunk = chunk.slice(m[0].length); continue; }
    if (/^\\(hline|toprule|bottomrule|midrule)/.test(r)) fullColor = color;
    if (/^\\hline/.test(r)) { hlines++; full = Math.max(full, Math.min(2, hlines)); }
    else if (/^\\(toprule|bottomrule)/.test(r)) full = Math.max(full, 1);
    else if (/^\\midrule/.test(r)) full = Math.max(full, 0.5);
    else if (/^\\hhline/.test(r)) {
      partial = true;
      let c = 0;
      for (const ch of r.slice(r.indexOf('{') + 1, -1)) {
        if (ch === '-' || ch === '=' || ch === '~') { if (c < ncols) seg[c] = Math.max(seg[c], ch === '=' ? 2 : ch === '-' ? 1 : 0); c++; }
      }
    } else {
      const g = r.match(/\{(\d+)\s*-\s*(\d+)\}/);
      // \cline is as heavy as \hline; \cmidrule as light as \midrule.
      const wt = /^\\cline/.test(r) ? 1 : 0.5;
      if (g) { partial = true; for (let c = +g[1] - 1; c < Math.min(ncols, +g[2]); c++) if (c >= 0) { seg[c] = Math.max(seg[c], wt); segColor[c] = color; } }
    }
    chunk = chunk.slice(m[0].length);
  }
  const merged = seg.map(w => Math.max(w, full));
  const top = Math.max(full, ...seg);
  const uniform = merged.every(w => w === merged[0]);
  const colors = segColor.map((c, i) => (seg[i] > 0 && seg[i] >= full ? c : full ? fullColor : null));
  return { rest: chunk, top, seg: partial && !uniform ? merged : null, colors: colors.some(Boolean) ? colors : null, color };
}
// Combine two rule readings (e.g. a rule line under the last row).
function maxRules(a, b, ncols) {
  const segA = a.seg || new Array(ncols).fill(a.top || 0), segB = b.seg || new Array(ncols).fill(b.top || 0);
  const seg = segA.map((w, i) => Math.max(w, segB[i]));
  const colors = seg.map((_, i) => (segB[i] >= segA[i] && segB[i] ? b.colors?.[i] : a.colors?.[i]) || null);
  return { top: Math.max(a.top || 0, b.top || 0), seg: seg.every(w => w === seg[0]) ? null : seg, colors: colors.some(Boolean) ? colors : null };
}
// The weight of a line along columns c … c+span-1 (the heaviest, for a merged cell).
function ruleAt(top, seg, c, span) {
  if (!seg) return top || 0;
  return Math.max(0, ...seg.slice(c, c + span));
}
function ruleCss(w, color) {
  const c = (color && cssColor(color.model, color.spec)) || '#000';
  return w >= 2 ? `3px double ${c}` : w >= 1 ? `1px solid ${c}` : `0.5px solid ${c}`;
}
const colorAt = (colors, c, span) => (colors ? colors.slice(c, c + span).find(Boolean) || null : null);

// Parse a tabular body into rows of positioned cells (shared by the preview and
// the Sheet view). Cells keep their raw LaTeX content.
// → { cols, ncols, rows: [{ top, topSeg, bottom, bottomSeg, rowColor, rowColorTex, cells: [{ content, col, span, rowspan, align, left, right, bg, bgTex }] }] }
//   (bg / rowColor are CSS; bgTex / rowColorTex keep the LaTeX { model, spec };
//   topSeg / bottomSeg: per-column weights of a partial line, see readRules.)
function parseTabular(spec, body) {
  const cols = parseColSpec(spec);
  const ncols = Math.max(1, cols.length);
  // Rows split on \\ (top level); leading rules belong to the row they precede.
  const chunks = splitTop(body, '\\\\').map(c => c.replace(/^\s*\[[^\]]*\]/, ''));
  const rows = [];
  let pending = null, ruleColor = null;
  for (const raw of chunks) {
    const rules = readRules(raw, ncols, ruleColor);
    ruleColor = rules.color;
    let chunk = rules.rest;
    let line = pending ? maxRules(pending, rules, ncols) : rules;
    pending = null;
    let rowColor = null, rowColorTex = null;
    const rc = chunk.match(/^\s*\\rowcolor(\[[^\]]*\])?\{([^}]*)\}/);
    if (rc) { rowColor = cssColor(rc[1]?.slice(1, -1), rc[2]); rowColorTex = { model: rc[1]?.slice(1, -1) || null, spec: rc[2] }; chunk = chunk.slice(rc[0].length); }
    if (!chunk.trim()) {
      // Only rules: a border under the previous row (e.g. final \hline).
      if (rows.length) {
        const last = rows[rows.length - 1];
        const b = maxRules({ top: last.bottom || 0, seg: last.bottomSeg || null, colors: last.bottomColors || null }, line, ncols);
        last.bottom = b.top; last.bottomSeg = b.seg; last.bottomColors = b.colors;
      } else pending = line;
      continue;
    }
    rows.push({ cells: splitTop(chunk, '&'), top: line.top, topSeg: line.seg, topColors: line.colors, rowColor, rowColorTex });
  }

  // Lay out cells, honouring \multicolumn (colspan) and \multirow (rowspan).
  const covered = new Array(ncols).fill(0); // rows still covered by a multirow above
  const out = rows.map((row, ri) => {
    const cells = [];
    let col = 0;
    for (const rawCell of row.cells) {
      // Under a \multirow, LaTeX still has a (normally empty) cell for that
      // column; HTML must not, because the rowspan already fills it.
      if (col < ncols && covered[col] > 0) {
        // The placeholder may itself be a \multicolumn{n}{..}{} spanning n columns.
        const ph = rawCell.trim().match(/^\\multicolumn\s*\{(\d+)\}/);
        const n = Math.max(1, Math.min(ncols - col, ph ? +ph[1] : 1));
        for (let k = 0; k < n; k++) if (covered[col + k] > 0) covered[col + k]--;
        col += n;
        continue;
      }
      if (col >= ncols) break;
      let cell = rawCell.trim(), span = 1, rowspan = 1, align = cols[col]?.align || 'left';
      let left = cols[col]?.left || 0, right = 0, bg = null, bgTex = null;
      let leftColor = cols[col]?.leftColor || null, rightColor = null;
      // \multicolumn{n}{spec}{text}; the spec may nest braces (!{\color[HTML]{…}\vrule}).
      const mch = cell.match(/^\\multicolumn\s*/);
      const mc = mch && readArgs(cell, mch[0].length, 3);
      if (mc) {
        span = Math.max(1, Math.min(ncols - col, +mc.args[0] || 1));
        const c2 = parseColSpec(mc.args[1])[0];
        if (c2) { align = c2.align; left = c2.left; right = c2.right; leftColor = c2.leftColor; rightColor = c2.rightColor; }
        cell = mc.args[2];
      } else {
        right = cols[col + span - 1]?.right || 0;
        rightColor = cols[col + span - 1]?.rightColor || null;
      }
      const mr = cell.trim().match(/^\\multirow\s*(\[[^\]]*\])?\s*\{(-?\d+)\}/);
      if (mr) {
        const got = readArgs(cell.trim(), mr[0].length, 1); // {width}
        const got2 = got && readArgs(cell.trim(), got.end, 1); // {content}
        rowspan = Math.max(1, Math.min(rows.length - ri, Math.abs(+mr[2]) || 1));
        cell = got2 ? got2.args[0] : '';
        for (let k = 0; k < span; k++) if (col + k < ncols) covered[col + k] = rowspan - 1;
      }
      const cc = cell.match(/\\cellcolor(\[[^\]]*\])?\{([^}]*)\}/);
      if (cc) { bg = cssColor(cc[1]?.slice(1, -1), cc[2]); bgTex = { model: cc[1]?.slice(1, -1) || null, spec: cc[2] }; cell = cell.replace(cc[0], ''); }
      cells.push({ content: cell, col, span, rowspan, align, left, right, leftColor, rightColor, bg, bgTex });
      col += span;
    }
    // Columns at the end of the row still covered by a multirow.
    for (; col < ncols; col++) if (covered[col] > 0) covered[col]--;
    return { top: row.top, topSeg: row.topSeg || null, topColors: row.topColors || null, bottom: row.bottom || 0, bottomSeg: row.bottomSeg || null, bottomColors: row.bottomColors || null, rowColor: row.rowColor, rowColorTex: row.rowColorTex, cells };
  });
  return { cols, ncols, rows: out };
}

function renderTabular(spec, body, caption) {
  const { rows } = parseTabular(spec, body);
  let html = '<table class="latex-table">';
  if (caption) html += `<caption>${latexInline(caption)}</caption>`;
  rows.forEach((row, ri) => {
    html += `<tr${row.rowColor ? ` style="background:${row.rowColor}"` : ''}>`;
    for (const c of row.cells) {
      const styles = [`text-align:${c.align}`];
      if (c.left) styles.push(`border-left:${ruleCss(c.left > 1 ? 2 : 1, c.leftColor)}`);
      if (c.right) styles.push(`border-right:${ruleCss(c.right > 1 ? 2 : 1, c.rightColor)}`);
      const top = ruleAt(row.top, row.topSeg, c.col, c.span);
      if (top) styles.push(`border-top:${ruleCss(top, colorAt(row.topColors, c.col, c.span))}`);
      const last = rows[ri + c.rowspan - 1];
      const bottom = last ? ruleAt(last.bottom, last.bottomSeg, c.col, c.span) : 0;
      if (bottom) styles.push(`border-bottom:${ruleCss(bottom >= 2 ? 2 : 1, colorAt(last.bottomColors, c.col, c.span))}`);
      if (c.bg) styles.push(`background:${c.bg}`);
      html += `<td${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''} style="${styles.join(';')}">${latexInline(c.content)}</td>`;
    }
    html += '</tr>';
  });
  return html + '</table>';
}

// ── LaTeX blocks ─────────────────────────────────────────────────────────────

const MATH_ENVS = {
  equation: 'plain', 'equation*': 'plain', displaymath: 'plain', math: 'inline',
  align: 'aligned', 'align*': 'aligned', alignat: 'aligned', 'alignat*': 'aligned', flalign: 'aligned', 'flalign*': 'aligned', eqnarray: 'aligned', 'eqnarray*': 'aligned',
  gather: 'gathered', 'gather*': 'gathered', multline: 'gathered', 'multline*': 'gathered'
};
const TABLE_ENVS = new Set(['tabular', 'tabular*', 'tabularx', 'longtable', 'tabulary', 'array']);
const LIST_ENVS = { itemize: 'ul', enumerate: 'ol', description: 'dl' };

// Find the next \begin{env} at or after `from`, with its matching \end{env}.
function nextEnv(s, from) {
  const re = /\\begin\s*\{([a-zA-Z*]+)\}/g;
  re.lastIndex = from;
  const m = re.exec(s);
  if (!m) return null;
  const name = m[1];
  const esc = name.replace(/\*/g, '\\*');
  const tok = new RegExp(`\\\\(begin|end)\\s*\\{${esc}\\}`, 'g');
  tok.lastIndex = m.index + m[0].length;
  let depth = 1, t;
  while ((t = tok.exec(s))) {
    depth += t[1] === 'begin' ? 1 : -1;
    if (depth === 0) return { name, start: m.index, bodyStart: m.index + m[0].length, bodyEnd: t.index, end: t.index + t[0].length };
  }
  return { name, start: m.index, bodyStart: m.index + m[0].length, bodyEnd: s.length, end: s.length };
}

function stripLatexComments(s) {
  return String(s).split('\n').map(line => line.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
}

function latexToHtml(src) {
  let s = stripLatexComments(src)
    .replace(/\\documentclass(\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\usepackage(\[[^\]]*\])?\{[^}]*\}/g, '')
    .replace(/\\(begin|end)\{document\}/g, '')
    .replace(/\\(maketitle|centering|raggedright|raggedleft|noindent|small|footnotesize|scriptsize|tiny|large|Large|LARGE|huge|Huge|normalsize|clearpage|newpage|tableofcontents)\b/g, '');
  return latexBlocks(s);
}

function latexBlocks(s) {
  let out = '', i = 0;
  for (let env; (env = nextEnv(s, i));) {
    out += latexParagraphs(s.slice(i, env.start));
    out += renderEnv(env.name, s.slice(env.bodyStart, env.bodyEnd));
    i = env.end;
  }
  return out + latexParagraphs(s.slice(i));
}

function renderEnv(name, body) {
  if (name in MATH_ENVS) {
    const kind = MATH_ENVS[name];
    let tex = body.replace(/\\(label|tag\*?)\{[^}]*\}/g, '').replace(/\\(nonumber|notag)\b/g, '');
    if (name.startsWith('alignat')) tex = tex.replace(/^\s*\{\d+\}/, '');
    if (kind === 'aligned') tex = `\\begin{aligned}${tex}\\end{aligned}`;
    if (kind === 'gathered') tex = `\\begin{gathered}${tex}\\end{gathered}`;
    return renderTex(tex, kind !== 'inline');
  }
  if (TABLE_ENVS.has(name)) {
    let b = body;
    if (name === 'tabular*' || name === 'tabularx' || name === 'tabulary') { const w = readArgs(b, 0, 1); if (w) b = b.slice(w.end); }
    const spec = readArgs(b, 0, 1);
    if (!spec) return `<pre>${escapeHtml(body)}</pre>`;
    return renderTabular(spec.args[0], b.slice(spec.end), null);
  }
  if (name === 'table' || name === 'table*' || name === 'figure' || name === 'figure*') {
    let inner = body.replace(/^\s*\[[^\]]*\]/, '');
    // Move \caption{..} into the first tabular's <caption>.
    let caption = null;
    const ci = inner.search(/\\caption\s*[[{]/);
    if (ci >= 0) {
      const got = readArgs(inner, ci + '\\caption'.length, 1);
      if (got) { caption = got.args[0]; inner = inner.slice(0, ci) + inner.slice(got.end); }
    }
    const tab = nextEnv(inner, 0);
    if (caption && tab && TABLE_ENVS.has(tab.name)) {
      let b = inner.slice(tab.bodyStart, tab.bodyEnd);
      if (tab.name !== 'tabular' && tab.name !== 'array' && tab.name !== 'longtable') { const w = readArgs(b, 0, 1); if (w) b = b.slice(w.end); }
      const spec = readArgs(b, 0, 1);
      const table = spec ? renderTabular(spec.args[0], b.slice(spec.end), caption) : '';
      return `<figure>${latexBlocks(inner.slice(0, tab.start))}${table}${latexBlocks(inner.slice(tab.end))}</figure>`;
    }
    return `<figure>${latexBlocks(inner)}${caption ? `<figcaption>${latexInline(caption)}</figcaption>` : ''}</figure>`;
  }
  if (name in LIST_ENVS) {
    const tag = LIST_ENVS[name];
    const items = body.split(/\\item\b/).slice(1);
    if (tag === 'dl') {
      return `<dl>${items.map(it => {
        const m = it.match(/^\s*\[([^\]]*)\]/);
        return `<dt>${m ? latexInline(m[1]) : ''}</dt><dd>${latexBlocks(m ? it.slice(m[0].length) : it)}</dd>`;
      }).join('')}</dl>`;
    }
    return `<${tag}>${items.map(it => `<li>${latexBlocks(it.replace(/^\s*\[[^\]]*\]/, ''))}</li>`).join('')}</${tag}>`;
  }
  if (name === 'center' || name === 'flushleft' || name === 'flushright') {
    const align = { center: 'center', flushleft: 'left', flushright: 'right' }[name];
    return `<div style="text-align:${align}">${latexBlocks(body)}</div>`;
  }
  if (name === 'quote' || name === 'quotation') return `<blockquote>${latexBlocks(body)}</blockquote>`;
  if (name === 'verbatim' || name === 'lstlisting') return `<pre>${escapeHtml(body.replace(/^\n/, ''))}</pre>`;
  if (name === 'abstract') return `<div class="abstract"><strong>Abstract.</strong> ${latexBlocks(body)}</div>`;
  // A bare math environment outside math mode (e.g. cases, pmatrix): render as display math.
  if (/^(cases|[pbBvV]?matrix|aligned|gathered|split|subequations)$/.test(name)) {
    return renderTex(`\\begin{${name}}${body}\\end{${name}}`, true);
  }
  return latexBlocks(body);
}

// Text between environments: paragraphs on blank lines; display math stays block-level.
function latexParagraphs(text) {
  if (!text.trim()) return '';
  return text.split(/\n\s*\n/).map(p => {
    const t = p.trim();
    if (!t) return '';
    // Headings, captions and display math are block-level; wrap the text around them in <p>.
    return latexInline(t)
      .split(/(<h\d>[\s\S]*?<\/h\d>|<div class="(?:math-display|caption)">[\s\S]*?<\/div>)/)
      .map(part => (/^<(h\d|div)/.test(part) ? part : part.trim() ? `<p>${part.trim()}</p>` : ''))
      .join('');
  }).join('');
}

// ── Markdown ─────────────────────────────────────────────────────────────────

// Math is pulled out before marked runs (so marked doesn't mangle _ and *), and
// code spans/blocks are protected so a "$" in code isn't treated as math.
function markdownToHtml(src) {
  const code = [], math = [];
  let s = String(src)
    .replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2[^\n]*(?=\n|$)/g, m => `${m.startsWith('\n') ? '\n' : ''}MDCODEBLOCK${code.push(m.replace(/^\n/, '')) - 1}Z`)
    .replace(/(`+)([^`\n]|[^`\n][\s\S]*?[^`\n])\1(?!`)/g, m => `MDCODESPAN${code.push(m) - 1}Z`);
  const keep = (tex, display) => `MDMATH${math.push({ tex, display }) - 1}Z`;
  s = s
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => keep(t, true))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => keep(t, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => keep(t, false))
    .replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, pre, t) => pre + keep(t, false));
  s = s.replace(/MDCODE(?:BLOCK|SPAN)(\d+)Z/g, (_, n) => code[+n]);
  let html = typeof marked !== 'undefined'
    ? marked.parse(s, { gfm: true, breaks: false, async: false })
    : `<pre>${escapeHtml(s)}</pre>`;
  // Display math alone in a paragraph: drop the <p> wrapper.
  html = html.replace(/<p>\s*(MDMATH\d+Z)\s*<\/p>/g, (m, tok) => (math[+tok.slice(6, -1)]?.display ? tok : m));
  return html.replace(/MDMATH(\d+)Z/g, (_, n) => {
    const m = math[+n];
    // Inside a table cell marked escapes \| to |; undo nothing else.
    return m ? renderTex(m.tex.replace(/\\\|/g, '|'), m.display) : '';
  });
}

// ── Page ─────────────────────────────────────────────────────────────────────

function renderPreviewBody(content, format) {
  try {
    if (format === 'markdown') return markdownToHtml(content);
    if (format === 'latex') return latexToHtml(content);
    return String(content);
  } catch (err) {
    return `<p class="preview-error">Couldn't render a preview: ${escapeHtml(err.message)}</p><pre>${escapeHtml(content)}</pre>`;
  }
}

const PREVIEW_CSS = `
  :root { color-scheme: light; }
  body { margin: 0; padding: 14px 16px; background: #fff; color: #1f2328;
    font: 14px/1.55 -apple-system, "Segoe UI", system-ui, sans-serif; overflow-wrap: anywhere; }
  table { border-collapse: collapse; margin: 6px auto; }
  td, th { padding: 4px 10px; vertical-align: middle; }
  caption, .caption, figcaption { caption-side: top; padding: 4px 0 8px; font-weight: 600; text-align: center; }
  figure { margin: 8px 0; }
  /* Stacked tables (several tables in one result) are kept apart. */
  table + table, figure + figure, figure + table, table + figure { margin-top: 18px; }
  .fmt-markdown table { margin-left: 0; }
  .fmt-markdown table th, .fmt-markdown table td { border: 1px solid #d0d7de; }
  .fmt-markdown table th { background: #f6f8fa; }
  .fmt-markdown table tr:nth-child(2n) td { background: #f6f8fa; }
  math { font-size: 1.08em; }
  .math-display { margin: 0.7em 0; overflow-x: auto; overflow-y: hidden; }
  .math-display math[display="block"] { width: fit-content; margin-inline: auto; }
  pre, code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; background: #f6f8fa; border-radius: 4px; }
  code { padding: 1px 4px; } pre { padding: 8px 10px; overflow-x: auto; }
  pre code { padding: 0; background: none; }
  blockquote { margin: 0.5em 0; padding-left: 12px; border-left: 3px solid #d0d7de; color: #57606a; }
  h1, h2, h3, h4 { margin: 0.6em 0 0.35em; line-height: 1.3; }
  p { margin: 0.45em 0; }
  a { color: #0969da; }
  .tex-error, .katex-error, .preview-error { color: #cf222e; }
  img { max-width: 100%; }
`;

// Complete document for the sandboxed preview iframe. The CSP blocks scripts,
// network requests and remote images; <base target="_blank"> plus the iframe's
// sandbox (no allow-popups) makes links inert.
function buildPreviewDocument(content, format) {
  const body = renderPreviewBody(content, format);
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<base target="_blank"><style>${PREVIEW_CSS}</style></head>
<body class="fmt-${escapeHtml(format)}">${body}</body></html>`;
}

// Shadow-DOM version: the same CSS, scoped to a wrapper div instead of <body>.
const PREVIEW_SHADOW_CSS = PREVIEW_CSS
  .replace(':root { color-scheme: light; }', ':host { color-scheme: light; display: block; }')
  .replace('body {', '.preview-root {')
  .replace(/\.fmt-markdown /g, '.preview-root.fmt-markdown ');

const DROP_TAGS = 'script,style,link,meta,base,iframe,frame,frameset,object,embed,applet,form,input,button,textarea,select,video,audio,source,track,svg,canvas,template,title,noscript';

// A link target the preview can open: web and mail links, with "www.example.com",
// "example.com/page" and "//example.com" read as https and "name@example.com" as
// mail. Anything else (javascript:, data:, relative paths) → null.
function normalizeHref(raw) {
  const v = String(raw || '').trim();
  if (!v) return null;
  if (/^(https?:|mailto:)/i.test(v) || v.startsWith('#')) return v;
  if (/^\/\/[^/\s]/.test(v)) return 'https:' + v;
  if (/^[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}$/i.test(v)) return 'mailto:' + v;
  // A file name ("notes.txt", "data.csv") is not a website.
  if (!/^www\./i.test(v) && /^[^/?#]+\.(txt|pdf|png|jpe?g|gif|svg|csv|tsv|xlsx?|docx?|pptx?|html?|md|tex|bib|js|css|json|zip)$/i.test(v)) return null;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#]\S*)?$/i.test(v)) return 'https://' + v;
  return null;
}

// Strip anything active or network-reaching from rendered HTML. DOMParser
// documents are inert, so nothing runs or loads while it is cleaned.
function sanitizePreviewHtml(html) {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  d.body.querySelectorAll(DROP_TAGS).forEach(n => n.remove());
  for (const el of d.body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase(), v = a.value.trim().toLowerCase();
      if (name.startsWith('on') || ['srcset', 'formaction', 'background', 'ping'].includes(name)) el.removeAttribute(a.name);
      else if ((name === 'src' || name === 'poster') && !v.startsWith('data:image/')) el.removeAttribute(a.name);
      else if (name === 'href' || name === 'xlink:href') {
        const href = normalizeHref(a.value);
        if (href) el.setAttribute(a.name, href); else el.removeAttribute(a.name);
      }
      else if (name === 'style' && /url\s*\(|expression\s*\(|@import/i.test(a.value)) el.removeAttribute(a.name);
    }
    if (el.tagName === 'A') {
      el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer');
      if (el.hasAttribute('href') && !el.getAttribute('href').startsWith('#')) el.setAttribute('title', el.getAttribute('href') + ' (opens in a new tab)');
    }
  }
  return [...document.importNode(d.body, true).childNodes];
}

// Render into `host` (an element in the popup) through a shadow root, so the
// preview's styles and the popup's styles don't leak into each other.
function renderPreviewInto(host, content, format) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = PREVIEW_SHADOW_CSS;
  const wrap = document.createElement('div');
  wrap.className = `preview-root fmt-${format}`;
  wrap.append(...sanitizePreviewHtml(renderPreviewBody(content, format)));
  root.replaceChildren(style, wrap);
  if (!root.__links) {
    // Links open in a new browser tab (the popup itself never navigates away).
    root.__links = true;
    root.addEventListener('click', e => {
      const a = e.target.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (href.startsWith('#')) return;
      e.preventDefault();
      openLink(href);
    });
  }
}
function openLink(url) {
  if (!normalizeHref(url)) return;
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) chrome.tabs.create({ url, active: true });
  else window.open(url, '_blank', 'noopener');
}

if (typeof module !== 'undefined') {
  module.exports = {
    parseTabular, parseColSpec, splitTop, readArgs, matchBrace, nextEnv, cssColor, renderTex, latexInline, stripLatexComments, TABLE_ENVS,
    renderPreviewInto, sanitizePreviewHtml, normalizeHref, PREVIEW_SHADOW_CSS, buildPreviewDocument, renderPreviewBody, latexToHtml, markdownToHtml, renderTabular
  };
}
