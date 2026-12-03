# LaTeX+ Converter

Contact: lilywangcontact25@gmail.com

## Objective
Provide a tool to conveniently convert between images of formulas and tables to latex, which is commonly used in technical writing. 

## LaTeX, Markdown or HTML output
- **Output switch (LaTeX | Markdown | HTML)** under the tabs sets the format for table and formula conversions.
  - **Markdown** uses GitHub-style pipe tables and `$…$` / `$$…$$` math, which render on GitHub, Jupyter, Obsidian and Typora.
  - **HTML** is a self-contained fragment: `<table>` with `colspan`/`rowspan` for merged cells and inline styles for alignment, borders and colors; math is MathML, which Chrome, Firefox and Safari render natively (no MathJax needed).
- **⇄ buttons** on the output convert the current result to either of the other formats; you can keep refining it in the chat afterwards.
- **⇄ Convert tab**: paste LaTeX, Markdown or HTML (a table, formulas or a document snippet) and convert it. The source format is detected automatically; choose **From** / **To** to override.

**Preview.** Switch the output between **Code** and **Preview** to see the rendered result:
- LaTeX tables (`tabular` with `\hline`, `|` borders, `\multicolumn`, `\multirow`, colors, captions), equation/align blocks, sections and lists are rendered by a built-in converter. It covers what this extension produces; it is not a full LaTeX engine.
- Markdown is rendered GitHub-style with [marked](https://marked.js.org); math in all formats is rendered with [KaTeX](https://katex.org) as MathML.
- HTML is shown as-is.

The preview is drawn inside the popup in an isolated shadow root. Before it is shown, scripts, embedded frames, forms, event handlers, remote images and non-web links are removed, and the extension's CSP blocks inline scripts as well, so rendered output can't do anything in the extension. Both libraries are bundled in `latex-extension/vendor/` (MIT licensed) because Chrome extensions can't load remote code.

Markdown has no merged cells, colors or border lines, so those are simplified when converting a table to Markdown. HTML is only ever rendered inside the cleaned preview.

## Refining with follow-ups
Type a change in **Refine with follow-up** ("add a row", "make the header bold", "add a caption"). Guardrails keep the result to the table or formula only:
- Every request carries a system prompt, and each follow-up is wrapped with "change only what was asked, return the complete object". Replies put the object in `<output>` and any remark in `<note>`. Remarks are shown in the chat, never in the output.
- Replies that ignore this are cleaned up: the code block is taken, or sentences before and after the object are cut off.
- Each reply is checked for its format: LaTeX environments balanced, an HTML `<table>`/`<math>` with no stray text, a Markdown table, no code fences, no chat text. A failed reply is retried once with what was wrong. If the retry fails too, your result is kept and the reply is shown in the chat as "Not applied".
- Values and labels that disappear without being asked for are flagged in a warning.
- A question ("what does `\midrule` do?") is answered in the chat and leaves the result unchanged.
- **↶ / ↷** step through versions: the first result, each accepted revision and each ⇄ switch. The next follow-up edits the version on screen.

The checks live in `latex-extension/guard.js`.

## Resizing the popup
Drag either bottom corner of the popup to resize it, from 340 × 420 up to Chrome's limit of 800 × 600 (double-click a corner to reset; arrow keys work when a corner is focused). The size is remembered. At 640 px wide and above, the popup switches to two columns, inputs on the left and output, chat and history on the right, and the boxes (output, preview, image, text boxes, chat, history) grow with the popup's height.

**⧉ Open in its own window** (top right) opens the converter in a normal window that can be any size, beyond the popup's 800 × 600 limit. The window size is remembered, and clicking ⧉ again brings the window back to the front.

**Your work carries over.** The current images, results, follow-up chat, tab and unsent text are kept in Chrome's session storage. They survive the popup closing and move to the window when you click ⧉. They are cleared when Chrome quits and are never synced.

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
Run `node tests/popup.test.js` and `node tests/guard.test.js` (Node 18+, no dependencies). The tests use mocked storage and network calls, so no API keys are needed. `guard.test.js` includes real-world chatty replies as regression cases.

**Live follow-up evaluation** (optional, uses your API credits, ≈ 45 requests for a full run):

```
ANTHROPIC_API_KEY=… node tests/eval-followups.js [--provider anthropic] [--model …] [--formats latex,html] [--only add-row,question] [--repeat 3] [--judge] [--out results.json]
```

It runs about a dozen follow-ups through the extension's own code path, in each format, for a table and a formula. They include add/remove a row, a caption, bold, colour, a value change, a question, a vague request and injection attempts. It grades each reply: valid object, nothing dropped, the change made, a question leaving the object unchanged. `--judge` adds a model-graded "only the requested change" check. The summary shows the pass rate, how often the first reply was already clean, and how often the retry was needed, per format.
