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

The preview runs in a fully sandboxed frame (no scripts, network requests, forms or popups), so rendered output can't do anything in the extension. Both libraries are bundled in `latex-extension/vendor/` (MIT licensed) because Chrome extensions can't load remote code.

Markdown has no merged cells, colors or border lines, so those are simplified when converting a table to Markdown. HTML is only ever rendered inside the sandboxed preview.

## Resizing the popup
Drag either bottom corner of the popup to resize it, from 340 × 420 up to Chrome's limit of 800 × 600 (double-click a corner to reset; arrow keys work when a corner is focused). The size is remembered. At 640 px wide and above, the popup switches to two columns, inputs on the left and output, chat and history on the right, and the output and chat areas grow with the popup's height.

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
Run `node tests/popup.test.js` (Node 18+, no dependencies). The tests use mocked storage and network calls, so no API keys are needed.
