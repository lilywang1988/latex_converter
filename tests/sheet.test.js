// Tests for latex-extension/sheet.js: reading tables from LaTeX / Markdown /
// HTML / CSV / .xlsx into the table model, writing them back, and the editing
// operations behind the Sheet view.
// Run: node tests/sheet.test.js
const assert = require('assert');
const path = require('path');
const EXT = path.join(__dirname, '..', 'latex-extension');
globalThis.katex = require(path.join(EXT, 'vendor', 'katex.min.js'));
const S = require(path.join(EXT, 'sheet.js'));
const { gzipSync } = require('zlib');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const texts = m => m.rows.map(r => r.cells.map(c => (c ? c.text : null)));
const plain = x => JSON.parse(JSON.stringify(x));

// ── Fixtures ─────────────────────────────────────────────────────────────────
const ACTIVITY = String.raw`\begin{table}[h!]
\centering
\caption{Activity level thresholds}
\begin{tabular}{rcccc}
\hline
 & 5sec & 30sec & 1min & 2min \\
\hline
Sedentary & $\leq 305$ & $\leq 1830$ & $\leq 3660$ & $\leq 7320$ \\
\colorbox{yellow}{Moderately Active} & $(817, 1969]$ & \textcolor{green!50!black}{$(4902, 11814]$} & $(9804, 23628]$ & \textcolor{red}{$(19608, 47256]$} \\
Vigorously Active & $> 1969$ & $> 11814$ & $> 23628$ & $> 47256$ \\
\hline
\end{tabular}
\end{table}`;

const MERGED = String.raw`\begin{tabular}{|l|c|c|}
\hline
\multirow{2}{*}{Group} & \multicolumn{2}{c|}{Score} \\
\cline{2-3}
 & Pre & Post \\
\hline
\textbf{A} & 1 & 2 \\
\hline
\end{tabular}`;

const BOOKTABS = String.raw`\begin{tabular}{lr}
\toprule
Item & Cost \\
\midrule
Tea \& milk & 5\% \\
\bottomrule
\end{tabular}`;

// ── LaTeX ────────────────────────────────────────────────────────────────────
test('LaTeX: the activity table reads into cells, rules, colours and a caption', () => {
  const m = S.detectTable(ACTIVITY, 'latex');
  assert(m, 'detected');
  assert.strictEqual(m.caption, 'Activity level thresholds');
  assert.deepStrictEqual(texts(m)[1], ['Sedentary', '$\\leq 305$', '$\\leq 1830$', '$\\leq 3660$', '$\\leq 7320$']);
  assert.deepStrictEqual(m.cols.map(c => c.align), ['right', 'center', 'center', 'center', 'center']);
  assert.strictEqual(m.rows[0].header, true);
  assert.deepStrictEqual(m.rows.map(r => r.top), [1, 1, 0, 0]);
  assert.strictEqual(m.bottom, 1);
  const mod = m.rows[2].cells;
  assert.deepStrictEqual([mod[0].bg, mod[0].bgKind, mod[2].color, mod[4].color], ['yellow', 'box', 'green!50!black', 'red']);
});

test('LaTeX: an unedited round trip gives back the same table', () => {
  const out = S.toLatex(S.fromLatex(ACTIVITY));
  assert.strictEqual(out, '% Requires in the preamble: \\usepackage[dvipsnames]{xcolor}\n' + ACTIVITY);
});

test('LaTeX: merged cells, vertical rules and bold survive a round trip', () => {
  const m = S.fromLatex(MERGED);
  assert.deepStrictEqual(texts(m), [['Group', 'Score', null], [null, 'Pre', 'Post'], ['A', '1', '2']]);
  assert.strictEqual(m.rows[0].cells[0].rowspan, 2);
  assert.strictEqual(m.rows[0].cells[1].colspan, 2);
  assert.strictEqual(m.rows[2].cells[0].bold, true);
  assert.deepStrictEqual(m.cols.map(c => [c.left, c.right]), [[1, 1], [0, 1], [0, 1]]);
  const again = S.fromLatex(S.toLatex(m));
  assert.deepStrictEqual(plain(again.rows.map(r => r.cells.map(c => c && [c.text, c.colspan, c.rowspan, c.bold]))), plain(m.rows.map(r => r.cells.map(c => c && [c.text, c.colspan, c.rowspan, c.bold]))));
  const out = S.toLatex(m);
  assert.match(out, /\\multirow\{2\}\{\*\}\{Group\} & \\multicolumn\{2\}\{c\|\}\{Score\}/);
  assert.match(out, /\\begin\{tabular\}\{\|l\|c\|c\|\}/);
  assert.match(out, /% Requires in the preamble: \\usepackage\{multirow\}/);
});

test('LaTeX: booktabs and escapes are kept', () => {
  const m = S.fromLatex(BOOKTABS);
  assert.deepStrictEqual(texts(m), [['Item', 'Cost'], ['Tea & milk', '5%']]);
  assert.strictEqual(m.latex.rules, 'booktabs');
  assert.strictEqual(m.latex.wrap, false);
  const out = S.toLatex(m);
  assert.match(out, /\\toprule\nItem & Cost \\\\\n\\midrule\nTea \\& milk & 5\\% \\\\\n\\bottomrule/);
});

test('LaTeX: only a single table counts as a table', () => {
  assert.strictEqual(S.detectTable('Some text.\n' + BOOKTABS, 'latex'), null);
  assert.strictEqual(S.detectTable('\\begin{equation}x\\end{equation}', 'latex'), null);
  assert.strictEqual(S.detectTable('% Requires \\usepackage{xcolor}\n' + BOOKTABS, 'latex') !== null, true, 'comments are fine');
});

// ── Markdown ─────────────────────────────────────────────────────────────────
test('Markdown: pipe tables with alignment, math, escapes and a caption', () => {
  const md = '**Thresholds**\n\n| | 5sec | Note |\n|---:|:---:|:---|\n| Sedentary | $\\leq 305$ | a \\| b |\n| **Bold** | $(305, 817]$ | *it* |';
  const m = S.detectTable(md, 'markdown');
  assert.strictEqual(m.caption, 'Thresholds');
  assert.deepStrictEqual(m.cols.map(c => c.align), ['right', 'center', 'left']);
  assert.deepStrictEqual(texts(m)[1], ['Sedentary', '$\\leq 305$', 'a | b']);
  assert.strictEqual(m.rows[2].cells[0].bold, true);
  assert.strictEqual(m.rows[2].cells[2].italic, true);
  assert.strictEqual(S.toMarkdown(m), '**Thresholds**\n\n|  | 5sec | Note |\n| ---: | :---: | :--- |\n| Sedentary | $\\leq 305$ | a \\| b |\n| **Bold** | $(305, 817]$ | *it* |');
  assert.strictEqual(S.detectTable(md + '\n\nSource: survey.', 'markdown'), null, 'extra text: not only a table');
});

// ── HTML ─────────────────────────────────────────────────────────────────────
test('HTML: cells, MathML, styles, spans and header rows', () => {
  const html = `<table style="border-collapse: collapse">
<thead><tr><th scope="col" style="border-top: 1px solid #000"></th><th scope="col" style="text-align: center; border-top: 1px solid #000">5sec</th></tr></thead>
<tbody>
<tr><th scope="row" style="text-align: right">Sedentary</th><td style="text-align: center"><math><mo>≤</mo><mn>305</mn></math></td></tr>
<tr><th scope="row" style="text-align: right; background-color: yellow">Moderately Active</th><td style="text-align: center; color: green"><math><mo stretchy="false">(</mo><mn>305</mn><mo>,</mo><mn>817</mn><mo stretchy="false">]</mo></math></td></tr>
<tr><td colspan="2" style="border-bottom: 1px solid #000"><strong>Total</strong> &amp; more</td></tr>
</tbody></table>`;
  const m = S.detectTable(html, 'html');
  assert(m);
  assert.deepStrictEqual(texts(m), [['', '5sec'], ['Sedentary', '$\\leq 305$'], ['Moderately Active', '$(305, 817]$'], ['**Total** & more', null]]);
  assert.strictEqual(m.rows[0].header, true);
  assert.strictEqual(m.rows[0].top, 1);
  assert.strictEqual(m.bottom, 1);
  assert.strictEqual(m.rows[2].cells[0].bg, 'yellow');
  assert.strictEqual(m.rows[2].cells[1].color, 'green');
  assert.strictEqual(m.rows[3].cells[0].colspan, 2);
  assert.deepStrictEqual(m.cols.map(c => c.align), ['right', 'center']);
  // Written back: the same structure, MathML for math.
  const out = S.toHtml(m);
  assert.match(out, /<td style="text-align: center"><math><mrow><mo>≤<\/mo><mn>305<\/mn><\/mrow><\/math><\/td>/);
  assert.match(out, /<td colspan="2" style="text-align: left; border-bottom: 1px solid #000"><strong>Total<\/strong> &amp; more<\/td>/);
  assert.deepStrictEqual(texts(S.fromHtml(out)), texts(m));
  assert.strictEqual(S.detectTable(html + '<p>Source</p>', 'html'), null);
});

test('MathML → TeX covers the common elements', () => {
  const tex = s => S.mathmlToTex(S.parseTree(s));
  assert.strictEqual(tex('<math><mi>x</mi><mo>=</mo><mfrac><mrow><mo>−</mo><mi>b</mi><mo>±</mo><msqrt><msup><mi>b</mi><mn>2</mn></msup><mo>−</mo><mn>4</mn><mi>a</mi><mi>c</mi></msqrt></mrow><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></math>'),
    'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}');
  assert.strictEqual(tex('<math><msub><mi>α</mi><mi>i</mi></msub><mo>≥</mo><mn>0</mn></math>'), '\\alpha_i\\geq 0');
  assert.strictEqual(tex('<math><semantics><mrow><mi>y</mi></mrow><annotation encoding="application/x-tex">y^2</annotation></semantics></math>'), 'y^2', 'KaTeX annotation wins');
  assert.strictEqual(tex('<math><mi>sin</mi><mi>x</mi></math>'), '\\sin x');
});

// ── CSV / TSV ────────────────────────────────────────────────────────────────
test('CSV/TSV: quotes, separators, numbers right-aligned, $ kept literal', () => {
  const g = S.parseDelimited('Name,Note,Price\n"Smith, J","He said ""hi""",$5\n"Multi\nline",x,10\n');
  assert.deepStrictEqual(g, [['Name', 'Note', 'Price'], ['Smith, J', 'He said "hi"', '$5'], ['Multi\nline', 'x', '10']]);
  const m = S.fromDelimited('Name;Score\nA;1,5\nB;2', undefined);
  assert.deepStrictEqual(texts(m), [['Name', 'Score'], ['A', '1,5'], ['B', '2']]);
  const t = S.fromDelimited('a\tb\n1\t2');
  assert.deepStrictEqual(texts(t), [['a', 'b'], ['1', '2']]);
  assert.deepStrictEqual(t.cols.map(c => c.align), ['right', 'right']);
  const price = S.fromGrid([['Item', 'Price'], ['Tea', '$5']]);
  assert.strictEqual(price.rows[1].cells[1].text, '\\$5');
  assert.match(S.toLatex(price), /Tea & \\\$5 \\\\/);
  assert.match(S.toHtml(price), />\$5<\/td>/);
  assert.strictEqual(S.toCSV(price), 'Item,Price\r\nTea,$5');
});

test('TSV/CSV out: math becomes readable text for spreadsheets', () => {
  const m = S.fromLatex(ACTIVITY);
  assert.strictEqual(S.toTSV(m).split('\n')[1], 'Sedentary\t≤ 305\t≤ 1830\t≤ 3660\t≤ 7320');
  assert.strictEqual(S.toCSV(m).split('\r\n')[2], 'Moderately Active,"(817, 1969]","(4902, 11814]","(9804, 23628]","(19608, 47256]"');
});

test('empty cells are not wrapped in bold/italic/colour', () => {
  let m = S.setCellText(S.emptyModel(2, 2), 0, 1, 'x');
  m = S.toggleFlag(S.toggleFlag(m, { r0: 0, c0: 0, r1: 0, c1: 1 }, 'bold'), { r0: 0, c0: 0, r1: 0, c1: 1 }, 'italic');
  m.rows[0].cells[0].color = '#ff0000';
  assert.match(S.toLatex(m), /\n & \\textit\{\\textbf\{x\}\} \\\\/);
  assert.match(S.toHtml(m), /><\/th><th[^>]*><em>x<\/em><\/th>/);
});

// ── Lines (edges) ────────────────────────────────────────────────────────────
const P = require(path.join(EXT, 'preview.js'));
const lineTex = m => S.toLatex(m).split('\n').filter(l => /^\\(hline|cline|hhline|cmidrule|toprule|midrule|bottomrule)/.test(l) || /\\begin\{tabular\}/.test(l));

test('lines: \\cline is read per column and written back; no edges inside merged cells', () => {
  const m = S.fromLatex(MERGED);
  assert.deepStrictEqual(m.rows.map(r => r.top), [1, [0, 1, 1], 1]);
  assert.strictEqual(S.toLatex(m), '% Requires in the preamble: \\usepackage{multirow}\n' + MERGED);
  const g = S.edgeGrid(m);
  assert.strictEqual(g.h[1][0], null, 'under the \\multirow');
  assert.strictEqual(g.v[0][2], null, 'inside the \\multicolumn');
  assert.deepStrictEqual(g.v[1], [1, 1, 1, 1]);
  // The preview draws the \cline only over columns 2-3.
  const h = P.renderTabular('|l|c|c|', MERGED.split('\n').slice(1, -1).join('\n'));
  assert.match(h, /<td[^>]*style="text-align:center;border-right:1px solid #000;border-top:1px solid #000[^"]*">Pre/);
});

test('lines: partial, double and per-row lines in LaTeX, booktabs and HTML, and back', () => {
  let m = S.emptyModel(3, 3);
  m = S.setEdges(m, S.edgesOfRange(m, { r0: 0, c0: 0, r1: 2, c1: 2 }, 'all'), 1);
  assert.deepStrictEqual(lineTex(m)[0], '\\begin{tabular}{|l|l|l|}', 'a full grid goes into the column spec');
  m = S.setEdges(m, ['h:2:0', 'h:2:1', 'v:1:1'], 0);
  m = S.setEdges(m, ['h:1:1'], 2);
  m = S.setEdges(m, S.edgeLine(m, 'h:3:0'), 2);
  const tex = S.toLatex(m);
  assert.match(tex, /\\usepackage\{hhline\}/);
  assert.deepStrictEqual(lineTex(m), ['\\begin{tabular}{|l|l|l|}', '\\hline', '\\hhline{-=-}', '\\cline{3-3}', '\\hline\\hline']);
  assert.match(tex, /\\multicolumn\{1\}\{\|l\}\{\} &  &  \\\\\n\\cline/, 'row 2 has no line right of A');
  for (const back of [S.fromLatex(tex), S.fromHtml(S.toHtml(m))]) assert.deepStrictEqual(S.edgeGrid(back), S.edgeGrid(m));
  assert.match(S.toHtml(m), /border-top: 3px double #000/);
  // booktabs: partial lines are \cmidrule.
  const b = S.setEdges(S.fromLatex(BOOKTABS), ['h:1:1'], 0);
  assert.deepStrictEqual(lineTex(b), ['\\begin{tabular}{lr}', '\\toprule', '\\cmidrule(lr){1-1}', '\\bottomrule']);
  // Markdown has no lines and is unchanged.
  assert.strictEqual(S.toMarkdown(m), S.toMarkdown(S.emptyModel(3, 3)));
});

test('lines: edges of a range, whole lines, and tidy-up', () => {
  const m = S.emptyModel(3, 3);
  const rg = { r0: 0, c0: 0, r1: 1, c1: 1 };
  assert.strictEqual(S.edgesOfRange(m, rg, 'all').length, 12);
  assert.strictEqual(S.edgesOfRange(m, rg, 'outline').length, 8);
  assert.deepStrictEqual(S.edgesOfRange(m, rg, 'inner').sort(), ['h:1:0', 'h:1:1', 'v:0:1', 'v:1:1']);
  assert.deepStrictEqual(S.edgeLine(m, 'v:1:2'), ['v:0:2', 'v:1:2', 'v:2:2']);
  // The same vertical line in every row becomes the column's; a single row is a cell override.
  let x = S.setEdges(m, ['v:0:1', 'v:1:1'], 1);
  assert.strictEqual(x.cols[0].right, 0);
  assert.strictEqual(x.rows[0].cells[0].right, 1);
  x = S.setEdges(x, ['v:2:1'], 1);
  assert.strictEqual(x.cols[0].right, 1);
  assert(!('right' in x.rows[0].cells[0]), 'override removed');
  // A partial line set across the table becomes a plain line again.
  x = S.setEdges(S.setEdges(m, ['h:2:0'], 1), ['h:2:1', 'h:2:2'], 1);
  assert.strictEqual(x.rows[2].top, 1);
});

test('lines: rows and columns added or removed keep the lines in place', () => {
  let m = S.setEdges(S.emptyModel(3, 3), ['h:2:1'], 1);             // a line over column B only
  let c = S.insertCol(m, 1);
  assert.deepStrictEqual(c.rows[2].top, [0, 0, 1, 0]);
  c = S.deleteCol(c, 0);
  assert.deepStrictEqual(c.rows[2].top, [0, 1, 0]);
  // Grids: a new row or column is ruled like the rest; the right edge survives deleting the last column.
  const grid = S.setEdges(S.emptyModel(3, 3), S.edgesOfRange(S.emptyModel(3, 3), { r0: 0, c0: 0, r1: 2, c1: 2 }), 1);
  assert.strictEqual(S.insertRow(grid, 2).rows[2].top, 1);
  assert.deepStrictEqual(S.insertCol(grid, 1).cols.map(x => x.right), [1, 1, 1, 1]);
  const outer = S.setEdges(S.emptyModel(2, 3), ['v:0:3', 'v:1:3'], 1);
  assert.strictEqual(S.deleteCol(outer, 2).cols[1].right, 1);
  assert.strictEqual(S.insertCol(outer, 3).cols.map(x => x.right).join(), '0,0,0,1');
});

test('lines: HTML <table border> and the border shorthand', () => {
  const m = S.fromHtml('<table border="1"><tr><td>a</td><td>b</td></tr><tr><td>c</td><td style="border: none">d</td></tr></table>');
  const g = S.edgeGrid(m);
  assert.deepStrictEqual(g.h[0], [1, 1]);
  assert.deepStrictEqual(g.v[0], [1, 1, 1]);
  const s = S.fromHtml('<table><tr><td style="border: 1px solid black">a</td><td>b</td></tr></table>');
  assert.deepStrictEqual(S.edgeGrid(s), { h: [[1, 0], [1, 0]], v: [[1, 1, 0]] });
});

// ── .xlsx ────────────────────────────────────────────────────────────────────
// A minimal zip archive: the first entry stored, the rest deflated. With zip64, sizes
// and offsets are written the ZIP64 way (as for archives over 4 GB).
function zip(files, { zip64 = false } = {}) {
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
  const MAX = 0xffffffff, locals = [], central = [];
  let offset = 0;
  Object.entries(files).forEach(([path, bytes], i) => {
    const gz = gzipSync(bytes);   // 10-byte header, deflated data, checksum, size
    const name = Buffer.from(path), method = i ? 8 : 0, data = method ? gz.subarray(10, -8) : Buffer.from(bytes);
    const head = [u16(0), u16(method), u32(0), gz.subarray(-8, -4)];
    const local = Buffer.concat([u32(0x04034b50), u16(45), ...head, u32(data.length), u32(bytes.length), u16(name.length), u16(0), name, data]);
    const extra = zip64 ? Buffer.concat([u16(0x5455), u16(1), Buffer.alloc(1), u16(1), u16(24), u64(bytes.length), u64(data.length), u64(offset)]) : Buffer.alloc(0);
    central.push(Buffer.concat([u32(0x02014b50), u16(45), u16(45), ...head, u32(zip64 ? MAX : data.length), u32(zip64 ? MAX : bytes.length),
      u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(zip64 ? MAX : offset), name, extra]));
    locals.push(local);
    offset += local.length;
  });
  const dir = Buffer.concat(central), n = central.length;
  const end64 = zip64 ? [u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(n), u64(n), u64(dir.length), u64(offset),
    u32(0x07064b50), u32(0), u64(offset + dir.length), u32(1)] : [];
  const end = [u32(0x06054b50), u16(0), u16(0), u16(zip64 ? 0xffff : n), u16(zip64 ? 0xffff : n), u32(zip64 ? MAX : dir.length), u32(zip64 ? MAX : offset), u16(0)];
  return new Uint8Array(Buffer.concat([...locals, dir, ...end64, ...end]));
}
function makeXlsx(opts) {
  const enc = s => new TextEncoder().encode(s);
  return zip({
    '[Content_Types].xml': enc('<?xml version="1.0"?><Types/>'),
    'xl/workbook.xml': enc('<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': enc('<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/sharedStrings.xml': enc('<?xml version="1.0"?><sst><si><t>Activity</t></si><si><t>5sec</t></si><si><r><rPr><b/></rPr><t>Seden</t></r><r><t>tary</t></r></si><si><t>Tea &amp; milk</t></si></sst>'),
    'xl/styles.xml': enc('<?xml version="1.0"?><styleSheet><fonts count="2"><font><sz val="11"/></font><font><b/><color rgb="FFFF0000"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><cellXfs count="2"><xf fontId="0" fillId="0"/><xf fontId="1" fillId="0"><alignment horizontal="center"/></xf></cellXfs></styleSheet>'),
    'xl/worksheets/sheet1.xml': enc('<?xml version="1.0"?><worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s" s="1"><v>1</v></c></row>' +
      '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>305</v></c></row>' +
      '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><v>0.30000000000000004</v></c></row>' +
      '<row r="4"><c r="A4" t="inlineStr"><is><t>Merged</t></is></c></row>' +
      '</sheetData><mergeCells count="1"><mergeCell ref="A4:B4"/></mergeCells></worksheet>')
  }, opts);
}

test('.xlsx: first sheet, shared strings (incl. rich text), numbers, bold/colour, merges', async () => {
  const m = await S.fromXlsx(makeXlsx());
  assert.deepStrictEqual(texts(m), [['Activity', '5sec'], ['Sedentary', '305'], ['Tea & milk', '0.3'], ['Merged', null]]);
  assert.strictEqual(m.rows[0].header, true);
  const b1 = m.rows[0].cells[1];
  assert.deepStrictEqual([b1.bold, b1.color, b1.align], [true, '#ff0000', 'center']);
  assert.strictEqual(m.rows[3].cells[0].colspan, 2);
  assert.match(S.toLatex(m), /\\multicolumn\{2\}\{l\}\{Merged\}/);
});

// ── Colours (text, fill, lines) ──────────────────────────────────────────────
test('colours: text, fill and line colours in LaTeX and HTML, and back', () => {
  let m = S.setCellText(S.emptyModel(3, 3), 1, 0, 'x');
  m = S.setEdges(m, S.edgesOfRange(m, { r0: 0, c0: 0, r1: 2, c1: 2 }, 'all'), 1);
  m = S.setEdgeColor(m, S.edgeLine(m, 'h:1:0'), '#d32f2f');   // the header line, red
  m = S.setEdgeColor(m, ['h:3:0', 'h:3:1'], '#1976d2');       // part of the bottom line, blue
  m = S.setEdgeColor(m, S.edgeLine(m, 'v:0:1'), '#388e3c');   // a whole column line, green
  m = S.setEdgeColor(m, ['v:1:2'], '#7b1fa2');                // one cell's side, purple
  m = S.setCellColor(m, { r0: 1, c0: 0, r1: 1, c1: 0 }, 'color', '#d32f2f');
  m = S.setCellColor(m, { r0: 2, c0: 1, r1: 2, c1: 2 }, 'bg', '#fff9c4');
  const tex = S.toLatex(m);
  assert.match(tex, /^% Requires in the preamble: \\usepackage\[dvipsnames,table\]\{xcolor\} \\usepackage\{array\}/);
  assert.match(tex, /\\begin\{tabular\}\{\|l!\{\\color\[HTML\]\{388E3C\}\\vrule\}l\|l\|\}/);
  assert.match(tex, /\\arrayrulecolor\[HTML\]\{D32F2F\}\\hline\\arrayrulecolor\{black\}/);
  assert.match(tex, /\\arrayrulecolor\[HTML\]\{1976D2\}\\cline\{1-2\} \\arrayrulecolor\{black\}\\cline\{3-3\}\\arrayrulecolor\{black\}/);
  assert.match(tex, /\\multicolumn\{1\}\{l!\{\\color\[HTML\]\{7B1FA2\}\\vrule\}\}\{\}/);
  assert.match(tex, /\\textcolor\[HTML\]\{D32F2F\}\{x\}/);
  assert.match(tex, /\\cellcolor\[HTML\]\{FFF9C4\}/);
  assert.match(S.toHtml(m), /border-top: 1px solid #d32f2f/);
  const norm = o => JSON.stringify(Object.entries(o || {}).sort());
  for (const back of [S.fromLatex(tex), S.fromHtml(S.toHtml(m))]) {
    assert.deepStrictEqual(S.edgeGrid(back), S.edgeGrid(m));
    assert.strictEqual(norm(back.lineColors), norm(m.lineColors));
    assert.strictEqual(back.rows[1].cells[0].color, '#d32f2f');
    assert.strictEqual(back.rows[2].cells[1].bg, '#fff9c4');
  }
  // The preview draws the coloured lines.
  assert.match(P.renderTabular('|l!{\\color{red}\\vrule}l|', '\\arrayrulecolor{blue}\\hline a & b \\\\ \\arrayrulecolor{black}\\hline'), /border-right:1px solid (red|#ff0000)[^"]*border-top:1px solid (blue|#0000ff)/);
});

test('colours: a colour on an edge without a line adds one; removing it; rows and columns move colours along', () => {
  let m = S.emptyModel(3, 3);
  m = S.setEdgeColor(m, ['v:1:1'], 'red');
  assert.strictEqual(S.edgeGrid(m).v[1][1], 1, 'a line appears');
  assert.deepStrictEqual(m.lineColors, { 'v:1:1': 'red' });
  assert.deepStrictEqual(S.insertRow(m, 0).lineColors, { 'v:2:1': 'red' });
  assert.deepStrictEqual(S.insertCol(m, 0).lineColors, { 'v:1:2': 'red' });
  assert.strictEqual(S.deleteRow(m, 1).lineColors, undefined, 'the row with the coloured edge is gone');
  assert.strictEqual(S.setEdgeColor(m, ['v:1:1'], null).lineColors, undefined);
  assert.strictEqual(S.setEdges(m, ['v:1:1'], 0).lineColors, undefined, 'no line, no colour');
  const f = S.setCellColor(S.emptyModel(2, 2), { r0: 0, c0: 0, r1: 1, c1: 1 }, 'bg', '#eeeeee');
  assert(f.rows.every(r => r.cells.every(c => c.bg === '#eeeeee' && c.bgKind === 'cell')));
  assert(S.setCellColor(f, { r0: 0, c0: 0, r1: 1, c1: 1 }, 'bg', null).rows.every(r => r.cells.every(c => !c.bg)));
  assert.strictEqual(S.setCellColor(f, { r0: 0, c0: 0, r1: 0, c1: 0 }, 'color', '#000000').rows[0].cells[0].color, null, 'black text is the default');
});

// ── Several tables in a spreadsheet ─────────────────────────────────────────
const MESSY_CSV = [
  'Quarterly report 2026,,,,,,',
  ',,,,,,',
  'Table 1. Sales,,,,,,',
  'Region,Q1,Q2,,Product,Units,Price',
  'North,10,12,,Tea,5,2.5',
  'South,8,9,,Milk,3,1.2',
  'Source: internal data,,,,,,',
  ',,,,,,',
  'stray,,,,,,',
  ',,,,,,',
  ',Score,,,,,',
  'Group,Pre,Post,,,,',
  'A,1,2,,,,',
  'B,3,4,,,,',
  'Note: scores out of 10,,,,,,'
].join('\n');

test('a sheet: every table found, in reading order; titles, notes and stray cells left out', () => {
  const ts = S.tablesFromText(MESSY_CSV);
  assert.deepStrictEqual(ts.map(texts), [
    [['Region', 'Q1', 'Q2'], ['North', '10', '12'], ['South', '8', '9']],
    [['Product', 'Units', 'Price'], ['Tea', '5', '2.5'], ['Milk', '3', '1.2']],
    [['', 'Score', ''], ['Group', 'Pre', 'Post'], ['A', '1', '2'], ['B', '3', '4']]   // a grouped header row is kept
  ]);
  assert.deepStrictEqual(ts[0].cols.map(c => c.align), ['left', 'right', 'right'], 'numbers right-aligned per table');
  assert(ts.every(m => m.rows[0].header && m.rows[0].top === 1 && m.rows[1].top === 1 && m.bottom === 1));
  const all = ts.flatMap(texts).flat().join(' ');
  for (const gone of ['Quarterly', 'Table 1', 'Source', 'stray', 'Note']) assert(!all.includes(gone), gone);
  // Nothing tabular: no tables.
  assert.deepStrictEqual(S.tablesFromText('just a title\n\nand a line'), []);
  assert.deepStrictEqual(S.tablesFromText('a\tb'), [], 'one row is not a table');
});

test('a pasted range (HTML, Excel / Google Sheets): tables split at empty rows, styles kept', () => {
  const html = '<table><tr><td>Results</td><td></td></tr><tr><td>Name</td><td>Score</td></tr><tr><td><b>Ada</b></td><td style="text-align:center">9</td></tr>' +
    '<tr><td></td><td></td></tr><tr><td>City</td><td>Pop</td></tr><tr><td>Oslo</td><td>0.7</td></tr></table>';
  const ts = S.tablesFromHtml(html);
  assert.deepStrictEqual(ts.map(texts), [[['Name', 'Score'], ['Ada', '9']], [['City', 'Pop'], ['Oslo', '0.7']]]);
  assert.strictEqual(ts[0].rows[1].cells[0].bold, true);
  assert.strictEqual(ts[0].rows[1].cells[1].align, 'center', 'the cell\'s own alignment is kept');
  assert.strictEqual(ts[1].cols[1].align, 'right', 'numbers right-aligned');
});

test('.xlsx: tables from every visible sheet; a merged title row is left out', async () => {
  const enc = s => new TextEncoder().encode(s);
  const sheet = rows => enc('<?xml version="1.0"?><worksheet><sheetData>' + rows + '</sheetData>' + '</worksheet>');
  const c = (ref, v) => (typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`);
  const bytes = zip({
    'xl/workbook.xml': enc('<workbook xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId1"/><sheet name="Hidden" sheetId="2" state="hidden" r:id="rId2"/><sheet name="B" sheetId="3" r:id="rId3"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': enc('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': enc('<?xml version="1.0"?><worksheet><sheetData>' +
      `<row r="1">${c('A1', 'Annual summary')}</row><row r="2">${c('A2', 'Year')}${c('B2', 'Total')}</row><row r="3">${c('A3', 2025)}${c('B3', 10)}</row>` +
      `<row r="6">${c('C6', 'k')}${c('D6', 'v')}</row><row r="7">${c('C7', 'x')}${c('D7', 1)}</row>` +
      '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>'),
    'xl/worksheets/sheet2.xml': sheet(`<row r="1">${c('A1', 'secret')}${c('B1', 'x')}</row><row r="2">${c('A2', 1)}${c('B2', 2)}</row>`),
    'xl/worksheets/sheet3.xml': sheet(`<row r="2">${c('B2', 'Name')}${c('C2', 'Age')}</row><row r="3">${c('B3', 'Bo')}${c('C3', 7)}</row>`)
  });
  const ts = await S.tablesFromXlsx(bytes);
  assert.deepStrictEqual(ts.map(texts), [[['Year', 'Total'], ['2025', '10']], [['k', 'v'], ['x', '1']], [['Name', 'Age'], ['Bo', '7']]]);
  assert.strictEqual((await S.xlsxSheets(bytes)).length, 2, 'the hidden sheet is skipped');
});

test('.xlsx: ZIP64 archives read the same', async () => {
  assert.deepStrictEqual(plain(await S.fromXlsx(makeXlsx({ zip64: true }))), plain(await S.fromXlsx(makeXlsx())));
});

test('.xlsx: a file that is not a zip, is cut short or is damaged is an error', async () => {
  const bad = makeXlsx(), at = Buffer.from(bad).indexOf('xl/worksheets/sheet1.xml') + 'xl/worksheets/sheet1.xml'.length;
  bad[at + 20] ^= 0xff;
  await assert.rejects(S.xlsxSheets(bad), /damaged/);
  await assert.rejects(S.xlsxSheets(new Uint8Array([1, 2, 3])), /not a valid \.xlsx/);
  await assert.rejects(S.xlsxSheets(makeXlsx().slice(0, -30)), /not a valid \.xlsx/);
});

test('several tables: written stacked, read back; packages listed once', () => {
  const ts = S.tablesFromText(MESSY_CSV);
  ts[0].rows[1].cells[0].color = 'red';
  ts[2].rows[2].cells[0].bg = 'yellow'; ts[2].rows[2].cells[0].bgKind = 'cell';
  const tex = S.writeTables(ts, 'latex');
  assert.strictEqual((tex.match(/% Requires/g) || []).length, 1);
  assert.match(tex, /^% Requires in the preamble: \\usepackage\[dvipsnames,table\]\{xcolor\}\n\\begin\{table\}/);
  assert.strictEqual((tex.match(/\\begin\{table\}/g) || []).length, 3);
  assert.match(tex, /\\end\{table\}\n\n\\begin\{table\}/, 'stacked with a blank line between');
  for (const f of ['latex', 'markdown', 'html']) {
    const back = S.detectTables(S.writeTables(ts, f), f);
    assert.strictEqual(back.length, 3, f);
    assert.deepStrictEqual(back.map(texts), ts.map(texts), f);
  }
  // One table: the same as writing it alone.
  assert.strictEqual(S.writeTables([ts[0]], 'latex'), S.toLatex(ts[0]));
  // Anything besides tables: not a sheet result.
  assert.strictEqual(S.detectTables(S.writeTables(ts, 'markdown') + '\n\nSome notes.', 'markdown'), null);
  assert.strictEqual(S.detectTables('<p>Hi</p>' + S.writeTables(ts, 'html'), 'html'), null);
  assert.strictEqual(S.detectTables('Intro text\n' + S.writeTables(ts, 'latex'), 'latex'), null);
});

// ── Editing operations ───────────────────────────────────────────────────────
test('insert / delete rows and columns, also through merged cells', () => {
  const m = S.fromLatex(MERGED);
  const r = S.insertRow(m, 1);       // inside the 2-row "Group" merge: it grows
  assert.strictEqual(r.rows[0].cells[0].rowspan, 3);
  assert.deepStrictEqual(texts(r)[1], [null, '', '']);
  const c = S.insertCol(m, 2);       // inside the 2-column "Score" merge
  assert.strictEqual(c.rows[0].cells[1].colspan, 3);
  assert.deepStrictEqual(texts(c)[1], [null, 'Pre', '', 'Post']);
  const d = S.deleteRow(m, 0);       // removing the merge's first row moves it down
  assert.deepStrictEqual(texts(d)[0], ['Group', 'Pre', 'Post']);
  const e = S.deleteCol(m, 1);
  assert.deepStrictEqual(texts(e), [['Group', 'Score'], [null, 'Post'], ['A', '2']]);
  assert.strictEqual(m.rows[0].cells[0].rowspan, 2, 'the original is not changed');
  // Inserting above the first row keeps the top rule on top.
  const top = S.insertRow(S.fromLatex(ACTIVITY), 0);
  assert.deepStrictEqual(top.rows.slice(0, 2).map(x => x.top), [1, 0]);
});

test('move rows/columns (refused across merged cells), text, align, bold, header', () => {
  const m = S.fromLatex(ACTIVITY);
  assert.deepStrictEqual(texts(S.moveRow(m, 1, 1)).slice(1, 3).map(r => r[0]), ['Moderately Active', 'Sedentary']);
  assert.strictEqual(S.moveRow(m, 0, -1), null);
  assert.strictEqual(S.moveRow(S.fromLatex(MERGED), 1, 1), null, 'merged cells block the move');
  const mc = S.moveCol(m, 1, 1);
  assert.deepStrictEqual(texts(mc)[0].slice(1, 3), ['30sec', '5sec']);
  let x = S.setCellText(m, 1, 1, '$\\leq 300$');
  assert.strictEqual(x.rows[1].cells[1].text, '$\\leq 300$');
  x = S.setAlign(x, { r0: 1, c0: 1, r1: 1, c1: 1 }, 'left');
  assert.match(S.toLatex(x), /Sedentary & \\multicolumn\{1\}\{l\}\{\$\\leq 300\$\}/);
  x = S.setAlign(x, { r0: 0, c0: 2, r1: x.rows.length - 1, c1: 2 }, 'right');
  assert.strictEqual(x.cols[2].align, 'right');
  x = S.toggleFlag(x, { r0: 3, c0: 0, r1: 3, c1: 0 }, 'bold');
  assert.match(S.toLatex(x), /\\textbf\{Vigorously Active\}/);
  x = S.toggleHeader(x, 0);
  assert.strictEqual(x.rows[0].header, false);
  assert.match(S.toHtml(x), /<tbody>\n<tr><td style="text-align: right; border-top/);
});

test('paste a block (grows the table), copy a range, clear', () => {
  const m = S.emptyModel(2, 2);
  const p = S.pasteBlock(m, 1, 1, [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.strictEqual(p.rows.length, 3);
  assert.strictEqual(p.cols.length, 4);
  assert.deepStrictEqual(texts(p)[2], ['', '1', '2', '3']);
  assert.strictEqual(S.gridToTSV(S.rangeToGrid(p, { r0: 1, c0: 1, r1: 2, c1: 2 })), 'a\tb\n1\t2');
  const c = S.clearRange(p, { r0: 1, c0: 1, r1: 1, c1: 3 });
  assert.deepStrictEqual(texts(c)[1], ['', '', '', '']);
});

test('an empty sheet writes valid tables in every format', () => {
  const m = S.setCellText(S.emptyModel(2, 2), 0, 0, 'Name');
  assert.strictEqual(S.toLatex(m), '\\begin{table}[h!]\n\\centering\n\\begin{tabular}{ll}\n\\hline\nName &  \\\\\n\\hline\n &  \\\\\n\\hline\n\\end{tabular}\n\\end{table}');
  assert.strictEqual(S.toMarkdown(m), '| Name |  |\n| :--- | :--- |\n|  |  |');
  assert.match(S.toHtml(m), /^<table style="border-collapse: collapse">\n<thead><tr><th scope="col"[^>]*>Name<\/th>/);
  // Each writer's output reads back as a table.
  for (const f of ['latex', 'markdown', 'html']) assert(S.detectTable(S.writeTable(m, f), f), f);
});

test('cell text: unicode math and ASCII comparisons become math in LaTeX', () => {
  const m = S.fromGrid([['x'], ['≤ 305'], ['a <= b'], ['50% off_now']], { header: false });
  const out = S.toLatex(m);
  assert.match(out, /\$\\leq\$ 305 \\\\/);
  assert.match(out, /a \$\\leq\$ b \\\\/);
  assert.match(out, /50\\% off\\_now \\\\/);
  assert.match(S.toHtml(m), />a ≤ b<\/td>/);
});

// ── Run ──────────────────────────────────────────────────────────────────────
(async () => {
let failed = 0;
for (const t of tests) {
  try { await t.fn(); console.log('  ✓ ' + t.name); }
  catch (e) { failed++; console.log('  ✗ ' + t.name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 6).join('\n    ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
})();
