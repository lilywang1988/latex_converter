// Tests for latex-extension/guard.js: pulling the object out of model replies,
// rejecting unusable replies, and spotting content dropped without being asked.
// Run: node tests/guard.test.js
const assert = require('assert');
const path = require('path');
const G = require(path.join(__dirname, '..', 'latex-extension', 'guard.js'));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ── Fixtures ─────────────────────────────────────────────────────────────────
const TABLE = String.raw`\begin{table}[h]
\centering
\caption{Activity level thresholds by time interval}
\begin{tabular}{rcccc}
\toprule
 & 5sec & 30sec & 1min & 2min \\
\midrule
Sedentary & $\leq 305$ & $\leq 1830$ & $\leq 3660$ & $\leq 7320$ \\
Slightly Active & $(305, 817]$ & $(1830, 4902]$ & $(3660, 9804]$ & $(7320, 19608]$ \\
Vigorously Active & $> 1969$ & $> 11814$ & $> 23628$ & $> 47256$ \\
\bottomrule
\end{tabular}
\end{table}`;
const WITH_ROW = TABLE.replace('\\bottomrule', 'New Row & -- & -- & -- & -- \\\\\n\\bottomrule');

// The reply from the bug report: prose, a fenced block, more prose.
const SCREENSHOT_REPLY = `Here's the table with a new row added after "Vigorously Active." The row contains placeholder entries, so you can replace them with your own content:

\`\`\`latex
${WITH_ROW}
\`\`\`

If you meant a different kind of row, such as one inserted in the middle of the table or with specific values, tell me the label and the values and I'll update it.`;

const HTML_TABLE = '<table style="border-collapse: collapse">\n<tr><th>Sedentary</th><td><math><mo>≤</mo><mn>305</mn></math></td></tr>\n</table>';
const MD_TABLE = '| | 5sec |\n|---|---|\n| Sedentary | $\\leq 305$ |';

// ── extractReply ─────────────────────────────────────────────────────────────
test('the bug-report reply: the table is kept, the prose becomes a note', () => {
  const r = G.extractReply(SCREENSHOT_REPLY);
  assert.strictEqual(r.method, 'fence');
  assert.strictEqual(r.output, WITH_ROW);
  assert.match(r.note, /^Here's the table with a new row/);
  assert.match(r.note, /If you meant a different kind of row/);
  assert.deepStrictEqual(G.validateOutput(r.output, 'latex', 'table'), []);
});

test('<output>/<note> tags: exact object and note', () => {
  const r = G.extractReply(`<output>\n${TABLE}\n</output>\n<note>Added nothing.</note>`);
  assert.strictEqual(r.method, 'tags');
  assert.strictEqual(r.output, TABLE);
  assert.strictEqual(r.note, 'Added nothing.');
});

test('tags with chatter outside and a fence inside', () => {
  const r = G.extractReply(`Sure! Here it is:\n<output>\n\`\`\`html\n${HTML_TABLE}\n\`\`\`\n</output>\nHope this helps.`);
  assert.strictEqual(r.output, HTML_TABLE);
  assert.match(r.note, /Sure! Here it is:/);
  assert.match(r.note, /Hope this helps/);
});

test('unclosed <output> runs to the end', () => {
  assert.strictEqual(G.extractReply(`<output>\n${MD_TABLE}`).output, MD_TABLE);
});

test('a question answered only in a note has no output', () => {
  const r = G.extractReply('<note>\\midrule draws a thinner line between the header and the body.</note>');
  assert.strictEqual(r.method, 'note-only');
  assert.strictEqual(r.output, '');
  assert.match(r.note, /midrule/);
});

test('fences a renderer turned into typographic quotes are still recognised', () => {
  const r = G.extractReply(`Here's the update:\n\n“\`latex\n${TABLE}\n”\`\n\nLet me know if you need more.`);
  assert.strictEqual(r.output, TABLE);
});

test('~~~ and \'\'\' fences, and an unclosed fence', () => {
  assert.strictEqual(G.extractReply(`~~~\n${MD_TABLE}\n~~~`).output, MD_TABLE);
  assert.strictEqual(G.extractReply(`'''\n${MD_TABLE}\n'''`).output, MD_TABLE);
  assert.strictEqual(G.extractReply(`Here you go:\n\`\`\`latex\n${TABLE}`).output, TABLE);
});

test('the largest of several code blocks is the object', () => {
  const r = G.extractReply(`Add this package:\n\`\`\`latex\n\\usepackage{booktabs}\n\`\`\`\nThen:\n\`\`\`latex\n${TABLE}\n\`\`\``);
  assert.strictEqual(r.output, TABLE);
});

test('chatter without fences is trimmed, content is not', () => {
  const r = G.extractReply(`Here's the updated table:\n${HTML_TABLE}\n\nLet me know if you want more changes.`);
  assert.strictEqual(r.method, 'trimmed');
  assert.strictEqual(r.output, HTML_TABLE);
  // A plain reply is untouched.
  assert.deepStrictEqual(G.extractReply(MD_TABLE), { output: MD_TABLE, note: '', method: 'plain', removed: [] });
});

test('a paragraph that starts like chatter but holds code is kept', () => {
  const text = `This table uses booktabs.\n\\begin{tabular}{c}\na \\\\\n\\end{tabular}`;
  assert.strictEqual(G.trimChatter(text).text, text);
});

// ── validateOutput ───────────────────────────────────────────────────────────
test('valid objects pass in every format', () => {
  assert.deepStrictEqual(G.validateOutput(TABLE, 'latex', 'table'), []);
  assert.deepStrictEqual(G.validateOutput(HTML_TABLE, 'html', 'table'), []);
  assert.deepStrictEqual(G.validateOutput(MD_TABLE, 'markdown', 'table'), []);
  assert.deepStrictEqual(G.validateOutput('\\begin{equation}\nx^2\n\\end{equation}', 'latex', 'formula'), []);
  assert.deepStrictEqual(G.validateOutput('<math display="block"><mi>x</mi></math>', 'html', 'formula'), []);
  assert.deepStrictEqual(G.validateOutput('$$x^2$$', 'markdown', 'formula'), []);
  assert.deepStrictEqual(G.validateOutput('# Title\n\nSome **text**.', 'markdown', 'convert'), []);
});

test('prose, fences and wrong formats are rejected', () => {
  const bad = (s, f, k, re) => assert(G.validateOutput(s, f, k).some(p => re.test(p)), `${f}/${k}: ${JSON.stringify(G.validateOutput(s, f, k))}`);
  bad(SCREENSHOT_REPLY, 'latex', 'table', /code fences|explanation/);
  bad('', 'latex', 'table', /no table/);
  bad('Sure, I can help with that.', 'latex', 'table', /not a LaTeX tabular|explanation/);
  bad(TABLE.replace('\\end{tabular}', ''), 'latex', 'table', /don't match/);
  bad(HTML_TABLE, 'latex', 'table', /HTML instead of LaTeX|not a LaTeX tabular/);
  bad(`Here is the table: ${HTML_TABLE}`, 'html', 'table', /explanation|outside the HTML/);
  bad(`${HTML_TABLE} Hope this helps!`, 'html', 'table', /outside the HTML/);
  bad(`<style>td{}</style>${HTML_TABLE}`, 'html', 'table', /<script>, <style>/);
  bad(TABLE, 'html', 'table', /not HTML|no <table>/);
  bad(TABLE, 'markdown', 'table', /not a Markdown table|LaTeX tabular instead/);
  bad(`<output>${MD_TABLE}</output>`, 'markdown', 'table', /<output>\/<note> tags/);
});

// ── missingContent ───────────────────────────────────────────────────────────
test('adding a row keeps everything: nothing missing', () => {
  assert.deepStrictEqual(G.missingContent(TABLE, WITH_ROW, 'latex', 'add a row after Vigorously Active'), []);
});

test('content dropped without being asked is reported', () => {
  const dropped = TABLE.replace(/Slightly Active.*\n/, '');
  const missing = G.missingContent(TABLE, dropped, 'latex', 'add a caption');
  assert(missing.includes('slightly') && missing.includes('4902'), JSON.stringify(missing));
  // HTML and Markdown too.
  assert.deepStrictEqual(G.missingContent(HTML_TABLE, '<table><tr><th>Sedentary</th><td></td></tr></table>', 'html', 'make it bold'), ['305']);
  assert.deepStrictEqual(G.missingContent(MD_TABLE, '| | 5sec |\n|---|---|', 'markdown', 'add a border'), ['sedentary', '305']);
});

test('requests that remove or change content are not flagged', () => {
  const dropped = TABLE.replace(/Slightly Active.*\n/, '');
  for (const req of ['remove the Slightly Active row', 'delete row 2', 'replace 305 with 300', 'round the numbers', 'keep just three rows'])
    assert.deepStrictEqual(G.missingContent(TABLE, dropped, 'latex', req), [], req);
});

test('style-only LaTeX changes do not count as missing content', () => {
  const restyled = TABLE.replace('\\toprule', '\\specialrule{1.5pt}{0pt}{0pt}').replace('\\centering', '\\centering\\small');
  assert.deepStrictEqual(G.missingContent(TABLE, restyled, 'latex', 'add a thicker top line'), []);
});

// ── Change summary ───────────────────────────────────────────────────────────
test('summaries count rows in each format', () => {
  assert.strictEqual(G.summarizeChange(TABLE, WITH_ROW, 'latex', 'latex'), 'Updated · +1 row');
  assert.strictEqual(G.summarizeChange(WITH_ROW, TABLE, 'latex', 'latex'), 'Updated · −1 row');
  assert.strictEqual(G.summarizeChange(TABLE, TABLE, 'latex', 'latex'), 'No change');
  assert.strictEqual(G.summarizeChange(TABLE, TABLE.replace('Sedentary', '\\textbf{Sedentary}'), 'latex', 'latex'), 'Updated');
  assert.strictEqual(G.summarizeChange(HTML_TABLE, HTML_TABLE.replace('</table>', '<tr><td>x</td></tr><tr><td>y</td></tr></table>'), 'html', 'html'), 'Updated · +2 rows');
  assert.strictEqual(G.summarizeChange(MD_TABLE, MD_TABLE + '\n| Light | 1 |', 'markdown', 'markdown'), 'Updated · +1 row');
  assert.strictEqual(G.summarizeChange(TABLE, HTML_TABLE, 'latex', 'html'), 'Converted to HTML');
});

// ── Run ──────────────────────────────────────────────────────────────────────
let failed = 0;
for (const t of tests) {
  try { t.fn(); console.log('  ✓ ' + t.name); }
  catch (e) { failed++; console.log('  ✗ ' + t.name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 4).join('\n    ')); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
