// guard.js — keeps model replies to "the object only" (a table, formula or
// converted text), and checks each reply before it replaces the user's result.
//
// Reply protocol (asked for in every request): the complete object inside
// <output>…</output>, and any remark for the user inside <note>…</note>.
// Replies that ignore the protocol are cleaned up as a fallback: the largest
// code block is taken, or chatty sentences around the object are cut off.
//
// Pure functions only (no DOM), so they run in the popup, the tests and the
// live evaluation script alike.

/* ── Extraction ───────────────────────────────────────────────────────────── */

// Opening/closing code fences, including ones a renderer or the model turned
// into typographic quotes (“` … ”`, ''' …).
const FENCE_LINE = /^[ \t]*(?:`{3,}|~{3,}|'{3}|[“”‘’]`{1,2}|`{1,2}[“”‘’])[ \t]*([A-Za-z0-9_+-]*)[ \t]*$/;

// Sentences models put around the object.
const CHATTER = /^(?:here(?:'s| is| are)\b|sure\b|certainly\b|of course\b|okay\b|ok\b|absolutely\b|below\b|i(?:'ve| have| added| updated| changed| made)\b|this (?:table|version|formula|code)\b|the (?:updated|revised|new|modified|corrected) |if you\b|let me know\b|feel free\b|hope\b|note:|i hope\b|you can\b|this (?:adds|keeps|uses|replaces|removes)\b|changes?:|summary:)/i;

function splitByFences(text) {
  const lines = text.split('\n');
  const blocks = [];
  let open = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!FENCE_LINE.test(lines[i])) continue;
    if (open === -1) open = i;
    else { blocks.push({ start: open, end: i, body: lines.slice(open + 1, i).join('\n') }); open = -1; }
  }
  // An unclosed fence runs to the end.
  if (open !== -1) blocks.push({ start: open, end: lines.length, body: lines.slice(open + 1).join('\n') });
  return { lines, blocks };
}

// Drop chatty paragraphs at the start and end. Only whole paragraphs that read
// like conversation are dropped, so real content is never cut mid-way.
function trimChatter(text) {
  const paras = text.split(/\n[ \t]*\n/);
  const removed = [];
  const isChat = p => CHATTER.test(p.trim()) && !/^[ \t]*(?:\\|<|\||\$|#)/m.test(p);
  while (paras.length > 1 && isChat(paras[0])) removed.push(paras.shift().trim());
  while (paras.length > 1 && isChat(paras[paras.length - 1])) removed.push(paras.pop().trim());
  // A single leading line ending in ":" ("Here's the updated table:") directly above the object.
  if (paras.length) {
    const first = paras[0].split('\n');
    if (first.length > 1 && CHATTER.test(first[0].trim()) && /:\s*$/.test(first[0])) removed.push(first.shift().trim());
    paras[0] = first.join('\n');
  }
  return { text: paras.join('\n\n').trim(), removed };
}

/**
 * Pull the object out of a model reply.
 * @returns {{ output: string, note: string, method: 'tags'|'note-only'|'fence'|'trimmed'|'plain', removed: string[] }}
 *   output: the object ('' when the reply only answers in a note)
 *   note:   remark for the user (from <note>, or prose found around the object)
 */
function extractReply(raw) {
  let text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  const notes = [];
  text = text.replace(/<note>([\s\S]*?)(?:<\/note>|$)/gi, (_, n) => { if (n.trim()) notes.push(n.trim()); return ''; }).trim();

  const open = text.search(/<output>/i);
  if (open !== -1) {
    const after = text.slice(open + '<output>'.length);
    const close = after.search(/<\/output>/i);
    let output = (close === -1 ? after : after.slice(0, close));
    const outside = (text.slice(0, open) + '\n' + (close === -1 ? '' : after.slice(close + '</output>'.length))).trim();
    if (outside) notes.push(outside);
    // A fenced object inside the tags: unwrap it.
    const inner = splitByFences(output.trim());
    if (inner.blocks.length === 1 && inner.blocks[0].start === 0 && inner.blocks[0].end >= inner.lines.length - 1) output = inner.blocks[0].body;
    return { output: output.trim(), note: notes.join('\n\n'), method: 'tags', removed: outside ? [outside] : [] };
  }

  if (!text) return { output: '', note: notes.join('\n\n'), method: notes.length ? 'note-only' : 'plain', removed: [] };
  if (notes.length && !/[\\<|$]/.test(text) && CHATTER.test(text)) {
    // Prose next to a note and nothing that looks like code: the note answers a question.
    return { output: '', note: [...notes, text].join('\n\n'), method: 'note-only', removed: [] };
  }

  const { lines, blocks } = splitByFences(text);
  if (blocks.length) {
    const best = blocks.reduce((a, b) => (b.body.length > a.body.length ? b : a));
    const before = lines.slice(0, best.start).join('\n').trim();
    const after = lines.slice(best.end + 1).join('\n').trim();
    const removed = [before, after].filter(Boolean);
    return { output: best.body.trim(), note: [...notes, ...removed].join('\n\n'), method: 'fence', removed };
  }

  const t = trimChatter(text);
  return { output: t.text, note: [...notes, ...t.removed].join('\n\n'), method: t.removed.length ? 'trimmed' : 'plain', removed: t.removed };
}

/* ── Validation ───────────────────────────────────────────────────────────── */

const looksLatexTable = s => /\\begin\{(?:tabular|tabularx|tabular\*|longtable|array|table)\}/.test(s);
const looksHtml = s => /<(?:table|math|tr|td|p|div|span|mrow|mi|mn)\b/i.test(s);
const looksMdTable = s => /^\s*\|.*\|\s*$/m.test(s) && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/m.test(s);

/**
 * Problems that make a reply unusable as the object (empty = fine).
 * kind: 'table' | 'formula' | 'convert' (convert holds free text, so only the basics are checked).
 */
function validateOutput(output, format, kind) {
  const s = String(output || '').trim();
  const problems = [];
  if (!s) return ['the reply contained no ' + (kind === 'convert' ? 'converted text' : kind)];
  if (/^[ \t]*(?:`{3,}|~{3,})/m.test(s)) problems.push('it still contains ``` code fences');
  if (/<\/?(?:output|note)>/i.test(s)) problems.push('it contains <output>/<note> tags inside the object');

  const firstLine = s.split('\n')[0].trim(), lastLine = s.split('\n').pop().trim();
  if (kind !== 'convert' && (CHATTER.test(firstLine) || CHATTER.test(lastLine))) problems.push('it has explanation text before or after the ' + kind);

  if (format === 'latex') {
    const begins = {}, ends = {};
    for (const [, env] of s.matchAll(/\\begin\{([^}]+)\}/g)) begins[env] = (begins[env] || 0) + 1;
    for (const [, env] of s.matchAll(/\\end\{([^}]+)\}/g)) ends[env] = (ends[env] || 0) + 1;
    for (const env of new Set([...Object.keys(begins), ...Object.keys(ends)])) {
      if ((begins[env] || 0) !== (ends[env] || 0)) problems.push(`\\begin{${env}} and \\end{${env}} don't match`);
    }
    if (kind === 'table' && !looksLatexTable(s)) problems.push('it is not a LaTeX tabular');
    if (/<(?:table|tr|td|math)\b/i.test(s)) problems.push('it contains HTML instead of LaTeX');
  } else if (format === 'html') {
    if (kind !== 'convert' && !looksHtml(s)) problems.push('it is not HTML');
    if (kind === 'table' && !/<table\b/i.test(s)) problems.push('it has no <table>');
    if (/<(?:script|style|html|head|body)\b/i.test(s)) problems.push('it contains <script>, <style> or page-level tags');
    if (kind !== 'convert') {
      // Text outside any element ("Here's…<table>…</table> Hope this helps").
      const outside = (s.slice(0, s.indexOf('<')) + ' ' + s.slice(s.lastIndexOf('>') + 1)).trim();
      if (outside) problems.push('it has text outside the HTML elements');
      if (kind === 'table' && looksLatexTable(s)) problems.push('it contains LaTeX instead of HTML');
    }
  } else if (format === 'markdown') {
    if (kind === 'table' && !looksMdTable(s)) problems.push('it is not a Markdown table');
    if (kind !== 'convert' && looksLatexTable(s)) problems.push('it contains a LaTeX tabular instead of Markdown');
    if (kind !== 'convert' && /<table\b/i.test(s)) problems.push('it contains HTML instead of Markdown');
  }
  return problems;
}

/* ── Keeping what wasn't asked to change ─────────────────────────────────── */

// Words in a request that make losing earlier content expected.
const CHANGING_REQUEST = /\b(?:remove|delet|drop|replac|chang|renam|swap|fix|correct|round|updat|edit|modif|rewrit|merg|split|translat|instead|only|simplif|shorten|combin|transpos|reorder|sort|abbreviat|shrink|trim|cut|clear|empty|blank|keep just|without|undo|revert|redo|redraw|restructur|reformat|convert|turn into)/i;
const isChangingRequest = req => CHANGING_REQUEST.test(String(req || ''));

// Visible content tokens: numbers and words, with markup removed.
function contentTokens(text, format) {
  let s = String(text || '');
  if (format === 'html') s = s.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
  if (format === 'latex' || format === 'markdown') {
    s = s.replace(/%[^\n]*/g, ' ')                                   // comments
         .replace(/\\(?:begin|end)\{[^}]*\}(?:\{[^}]*\})?/g, ' ')    // environments and their column spec
         .replace(/\\(?:textcolor|color|cellcolor|rowcolor)\{[^}]*\}/g, ' ')
         .replace(/\\(?:specialrule|arrayrulewidth|cmidrule|cline|hspace|vspace|setlength)\{[^}]*\}(?:\{[^}]*\})*/g, ' ')
         .replace(/\\[a-zA-Z]+\*?/g, ' ');
  }
  return new Set((s.match(/[A-Za-z]{3,}|\d+(?:\.\d+)?/g) || []).map(t => t.toLowerCase()));
}

// Earlier content missing from the new version (same format only; [] when the request explains it).
function missingContent(prev, next, format, request) {
  if (!prev || isChangingRequest(request)) return [];
  const before = contentTokens(prev, format), after = contentTokens(next, format);
  return [...before].filter(t => !after.has(t));
}

/* ── Change summary ───────────────────────────────────────────────────────── */

function countRows(text, format) {
  const s = String(text || '');
  if (format === 'html') return (s.match(/<tr\b/gi) || []).length;
  if (format === 'markdown') return s.split('\n').filter(l => /^\s*\|/.test(l) && !/^\s*\|?\s*:?-{3,}/.test(l)).length;
  const body = s.match(/\\begin\{(?:tabular\*?|tabularx|longtable|array)\}[\s\S]*?\\end\{(?:tabular\*?|tabularx|longtable|array)\}/);
  return body ? (body[0].match(/\\\\/g) || []).length : 0;
}

// One short line for the chat bubble and the output badge.
function summarizeChange(prev, next, prevFormat, nextFormat) {
  if (prevFormat && nextFormat && prevFormat !== nextFormat) return `Converted to ${{ latex: 'LaTeX', markdown: 'Markdown', html: 'HTML' }[nextFormat] || nextFormat}`;
  if (String(prev || '').trim() === String(next || '').trim()) return 'No change';
  const d = countRows(next, nextFormat) - countRows(prev, prevFormat);
  if (d > 0) return `Updated · +${d} row${d === 1 ? '' : 's'}`;
  if (d < 0) return `Updated · −${-d} row${d === -1 ? '' : 's'}`;
  return 'Updated';
}

if (typeof module !== 'undefined') {
  module.exports = { extractReply, validateOutput, missingContent, contentTokens, isChangingRequest, countRows, summarizeChange, trimChatter, CHATTER };
}
