# LaTeX+ Converter

Contact: lilywangcontact25@gmail.com

## Objective
Provide a tool to conveniently convert between images of formulas and tables to latex, which is commonly used in technical writing. 

## LaTeX, Markdown or HTML output
- **Output switch (LaTeX | Markdown | HTML)** under the tabs sets the format for table and formula conversions.
  - **Markdown** uses GitHub-style pipe tables and `$…$` / `$$…$$` math, which render on GitHub, Jupyter, Obsidian and Typora.
  - **HTML** is a self-contained fragment: `<table>` with `colspan`/`rowspan` for merged cells and inline styles for alignment, borders and colors; math is MathML, which Chrome, Firefox and Safari render natively (no MathJax needed).
- **⇄ buttons** on the output convert the current result to either of the other formats; you can keep refining it in the chat afterwards.
- **⇄ Convert tab**: converts any mix of paragraphs, headings, lists, formulas and tables into the format under **To**.
  - **Image:** drop, paste or browse for a picture, such as a screenshot of a page. Everything in it is transcribed in reading order. Pictures and charts inside it are left out, with a note in the chat.
  - **Text:** paste LaTeX, Markdown, HTML, plain text or a mix. The source format is detected automatically; choose **From** to override. If there is also an image, the image is converted; clear it to convert the text.
  - **Files:** `.tex`, `.md`, `.html` and `.txt` files load into the text box. Spreadsheets open on the Table tab.

**Cut-off images.** Rows, columns, lines or formulas cut off by the edge of an image are left out instead of guessed, on every tab. The chat says what was left out.

**Preview.** Switch the output between **Code** and **Preview** to see the rendered result:
- LaTeX tables (`tabular` with `\hline`, `|` borders, `\multicolumn`, `\multirow`, colors, captions), equation/align blocks, sections and lists are rendered by a built-in converter. It covers what this extension produces; it is not a full LaTeX engine.
- Markdown is rendered GitHub-style with [marked](https://marked.js.org); math in all formats is rendered with [KaTeX](https://katex.org) as MathML.
- HTML is shown as-is.

The preview is drawn inside the popup in an isolated shadow root. Before it is shown, scripts, embedded frames, forms, event handlers, remote images and non-web links are removed, and the extension's CSP blocks inline scripts as well, so rendered output can't do anything in the extension. Web and mail links stay clickable and open in a new browser tab; an address without `https://` (`www.example.com`, `example.com/page`) is opened as https, and `name@example.com` as mail. Both libraries are bundled in `latex-extension/vendor/` (MIT licensed) because Chrome extensions can't load remote code.

Markdown has no merged cells, colors or border lines, so those are simplified when converting a table to Markdown. HTML is only ever rendered inside the cleaned preview.

**Formula examples.** In the formula text box, press Tab to fill in the example shown, and Tab again for the next one. If you have typed the start of an example, Tab completes it. Otherwise Tab moves to the next control as usual.

## Refining with follow-ups
Type a change in **Refine with follow-up** ("add a row", "make the header bold", "add a caption"). Guardrails keep the result to the table or formula only:
- Every request carries a system prompt, and each follow-up is wrapped with "change only what was asked, return the complete object". Replies put the object in `<output>` and any remark in `<note>`. Remarks are shown in the chat, never in the output.
- Replies that ignore this are cleaned up: the code block is taken, or sentences before and after the object are cut off.
- Each reply is checked for its format: LaTeX environments balanced, an HTML `<table>`/`<math>` with no stray text, a Markdown table, no code fences, no chat text. A failed reply is retried once with what was wrong. If the retry fails too, your result is kept and the reply is shown in the chat as "Not applied".
- Values and labels that disappear without being asked for are flagged in a warning.
- A question ("what does `\midrule` do?") is answered in the chat and leaves the result unchanged.
- **↶ / ↷** step through versions: the first result, each accepted revision and each ⇄ switch. The next follow-up edits the version on screen.

The checks live in `latex-extension/guard.js`.

## Editing tables in the Sheet view
On the Table tab, a result made only of tables can be opened as a spreadsheet: switch the output from **Code | Preview** to **Sheet**. With several tables, the Sheet view has a tab per table (**Table 1**, **Table 2**, …); an edit rewrites only that table's part of the code. Formulas and mixed output (a table with notes around it) stay in Code and Preview.

- **Edit cells directly.** Click a cell and type, or press Enter / F2 / double-click to edit; Enter or Tab saves and moves on, Esc cancels, Delete clears. Arrow keys move; Shift+arrows or dragging select a range. While a cell is being edited it has a green frame, a light-yellow field and a text (I-beam) cursor, and the line under the grid says which cell you are editing.
- **Lines (cell edges).** Click any edge between cells to select it. Each further click adds or removes an edge, dragging along edges selects all of them, and a double-click takes the whole row or column line. Then choose **None**, **─ Line** or **═ Double** in the *Lines* bar (Delete removes the lines). **▦ All**, **□ Outline** and **┼ Inside** select the edges of the selected cells. With no edge selected, the line buttons apply to every edge of the selected cells. Esc or a click on a cell finishes. In LaTeX, a line across the table is `\hline` (or `\toprule`/`\midrule`/`\bottomrule` in booktabs tables), a partial one `\cline` / `\cmidrule`, a partial double one `\hhline`, a vertical line in every row goes in the column spec, and in some rows only through `\multicolumn{1}{…|}`. HTML uses cell borders. Markdown has no lines; they are kept and come back when you switch to LaTeX or HTML.
- **Toolbar:** insert a row above/below or a column left/right, delete or move rows and columns, toggle the header row, align left/centre/right, **B**old and *I*talic (also ⌘/Ctrl+B and ⌘/Ctrl+I), and the caption.
- **Cell text:** write math as `$\leq 305$`, bold as `**text**` and italic as `*text*`. Use `\$` and `\*` for a literal `$` or `*`.
- **Colours.** Three buttons in the toolbar, **A▾** (text), **▧▾** (fill) and **─▾** (lines), each show the colour of what is selected and open a small palette of 12 colours. **More…** adds 8 more and a field for any `#rrggbb` (press Enter). **✕ Black** / **✕ No fill** goes back to the default. Esc or a click elsewhere closes the palette. **─▾** colours the selected edges, or every edge of the selected cells when no edge is selected. Colouring an edge that has no line draws a line there. In LaTeX, text and fill use `\textcolor` / `\cellcolor`, horizontal lines `\arrayrulecolor`, and vertical lines `!{\color{…}\vrule}` in the column spec. The packages they need (`xcolor` with the `table` option, `array`) are listed in the comment at the top. HTML uses inline colours. Markdown has no colours; they are kept and come back when you switch to LaTeX or HTML.
- **Merged cells** from the original table are shown and kept, but can't be edited in the sheet yet (ask a follow-up for those).
- Each edit rewrites the code in the current format and becomes a version, so **↶ / ↷** (or ⌘/Ctrl+Z / ⌘/Ctrl+Y in the sheet) undo it. Edits made in the sheet and by follow-ups mix freely. Opening the Sheet view on its own never rewrites the AI's code.
- **⇄ LaTeX / Markdown / HTML** converts table results locally from the sheet: instantly, with no API request. Output the sheet can't read still goes through the AI.

**Tables from a spreadsheet (no AI needed):** drop an `.xlsx`, `.csv` or `.tsv` file on the Table tab's dropzone (or click it to browse), or copy cells in Excel, Numbers or Google Sheets and paste them anywhere in the Table tab (cells win over the picture Excel also puts on the clipboard). For Google Sheets, copy the cells or use *File → Download → .xlsx / .csv*. Old `.xls` and `.ods` files can't be read: save them as `.xlsx` or `.csv`.
- **Every table is found.** A table is a block of filled cells bounded by empty rows and columns (like Excel's "current region"), at least 2 rows × 2 columns, on any visible worksheet. Several tables are stacked one under another in reading order (sheet by sheet, top to bottom, left to right); LaTeX lists the packages they need once at the top.
- **Only the tables.** Titles directly above a table (one cell in the first column, or merged across it), notes under it ("Source: …", "Note: …"), stray cells and single rows are left out. A grouped header (such as *Score* over *Pre / Post*) stays.
- The first row of each table is its header, number columns are right-aligned, and bold, italic, colours, alignment and merged cells are kept (pasted cells also keep their borders). Tables without lines get a line above, under the header and at the bottom.
- Each import or paste starts a result with its own Recent Requests entry, so follow-ups, ⇄ and history work as usual.

**Getting the data out:** **Copy cells** copies tab-separated cells that paste straight into Excel or Google Sheets (⌘/Ctrl+C copies the selected range), and **Download .csv** saves the table as a CSV file. **Copy** still copies the code.

The table model, readers and writers are in `latex-extension/sheet.js`, and the grid in `latex-extension/sheet-ui.js`. Excel files are unzipped with the browser's built-in `DecompressionStream`.

## Floating window
Clicking the toolbar icon opens the converter in its own floating window. Drag it by its title bar to move it, and drag its edges to resize it to any size. It stays open when you click elsewhere, and the size and position are remembered. Clicking the icon again brings it back to the front.

**Prefer the popup attached to the toolbar?** Right-click the extension icon and untick **Open as a floating window**. Drag either bottom corner of the popup to resize it, from 340 × 420 up to Chrome's limit of 800 × 600 (double-click a corner to reset; arrow keys work when a corner is focused). **⧉** moves your work from the popup to the floating window.

At 640 px wide and above, the converter switches to two columns, inputs on the left and output, chat and history on the right, and the boxes (output, preview, image, text boxes, chat, history) grow with the height.

**Your work carries over.** The current images, results, follow-up chat, tab and unsent text are kept in Chrome's session storage. They survive closing the window or popup, and move along when you click ⧉. They are cleared when Chrome quits and are never synced.

## Support APIs
We try to support as many possible API options as possible. 
Pick the provider from the **Provider** dropdown when adding a key (or leave it on *Auto-detect* for keys with a recognisable prefix).

**Models.** Each provider defaults to its small, fast model (e.g. Claude Haiku 5.5, GPT-5.4 mini, Gemini Flash, DeepSeek Flash). The **Model** dropdown also suggests bigger models, **↻ Load models** fetches the live list of models your key can use (and confirms the key works), and **Custom model ID…** accepts any model name.

**Editing keys.** Click **✎** next to a saved key to change its name, model, provider or the key itself (leave the key field blank to keep the current key).

| Provider | Images (table/formula) | Text formulas | Auto-detected prefix |
|---|---|---|---|
| Anthropic (Claude) | ✅ | ✅ | `sk-ant-` |
| OpenAI (GPT) | ✅ | ✅ | `sk-proj-`, `sk-` |
| Google (Gemini) | ✅ | ✅ | `AIza` |
| Mistral AI | ✅ | ✅ | — (choose manually) |
| xAI (Grok) | ✅ | ✅ | `xai-` |
| Cohere | ✅ | ✅ | — (choose manually) |
| DeepSeek (`deepseek-flash`) | ✅ | ✅ | — (choose manually) |
| OpenRouter | ✅ | ✅ | `sk-or-` |
| Together AI | ✅ | ✅ | `tgp_v1_` |
| Fireworks AI | ✅ | ✅ | `fw_` |
| Hugging Face | ✅ | ✅ | `hf_` |
| Replicate | ✅ | ✅ | `r8_` |
| Stability AI | not supported (image generation only) | | |
| AI21 Labs | not supported (Jamba models are text only) | | |
| Groq | not supported (its only vision model was retired on 2026-07-17) | | |

Only providers with an image-capable model are supported, since converting images is the extension's main job.

To add a provider, add an entry to `latex-extension/providers.js` and add its origin to `host_permissions` and the CSP `connect-src` in `manifest.json`.

## Tests
Run `node tests/popup.test.js`, `node tests/guard.test.js` and `node tests/sheet.test.js` (Node 18+, no dependencies). The tests use mocked storage and network calls, so no API keys are needed. `guard.test.js` includes real-world chatty replies as regression cases. `sheet.test.js` round-trips tables through the sheet model (LaTeX, Markdown, HTML, CSV/TSV and a generated .xlsx), including lines and colours, and covers the editing operations.

**Live follow-up evaluation** (optional, uses your API credits, ≈ 45 requests for a full run):

```
ANTHROPIC_API_KEY=… node tests/eval-followups.js [--provider anthropic] [--model …] [--formats latex,html] [--only add-row,question] [--repeat 3] [--judge] [--out results.json]
```

It runs about a dozen follow-ups through the extension's own code path, in each format, for a table and a formula. They include add/remove a row, a caption, bold, colour, a value change, a question, a vague request and injection attempts. It grades each reply: valid object, nothing dropped, the change made, a question leaving the object unchanged. `--judge` adds a model-graded "only the requested change" check. The summary shows the pass rate, how often the first reply was already clean, and how often the retry was needed, per format.
