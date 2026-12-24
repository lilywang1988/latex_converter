# LaTeX+ Converter

A Chrome extension that turns images of tables, formulas and whole pages into **LaTeX, Markdown or HTML**. Paste a screenshot, get code you can copy, then edit it as a spreadsheet or by asking for changes in plain English.

![A table imported from a spreadsheet, open in the Sheet view](docs/images/sheet-view.png)

## What it does

| You have | Use this tab | You get |
|---|---|---|
| An image of a table | **⊞ Table** | The table as code, with alignment, colors and merged cells |
| An Excel, CSV or Google Sheets table | **⊞ Table** | The same, without using AI |
| An image of a formula, or a description such as "sum of k squared from 1 to n" | **∑ Formula** | The formula as code |
| A page that mixes text, formulas and tables, or existing LaTeX, Markdown or HTML | **⇄ Convert** | Everything converted, in reading order |

## Install

You need Chrome 116 or newer. Install the current version from this repository:

1. Download this repository (**Code → Download ZIP**, then unzip it) or clone it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `latex-extension` folder.
4. Optional: click the puzzle icon in Chrome's toolbar and pin **LaTeX+ Converter**.

To update, download the new version over the old one and click **↻** on the extension's card.

**Chrome Web Store:** an older version (1.1.0) is [on the store](https://chromewebstore.google.com/detail/kpggficamenbingmoeholbpbolchigpc) as *LaTeX Converter — Table & Formula*. It converts to LaTeX only. The version described here hasn't been uploaded yet.

## Get started

**1. Add an API key.** Images are read by an AI model, so you need a key from one [supported provider](#supported-ai-providers). The provider may charge you for what you use.

- Click the extension's icon, then **+ Add Key**.
- Choose the provider, paste the key and click **Save**.
- If Chrome asks whether the extension may contact the provider's site, choose **Allow**. Anthropic, OpenAI and Google don't need this step.

You can skip this step if you only import spreadsheets.

**2. Convert something.**

- Pick a tab, then paste (Ctrl/⌘+V), drop or browse for your image.
- Choose LaTeX, Markdown or HTML.
- Click the **Convert** button.

**3. Check and refine the result.**

- **Preview** shows how it will look.
- **Sheet** opens a table as a spreadsheet you can edit.
- **Refine with follow-up** takes requests such as "add a caption" or "make the header bold".
- **⇄** switches the result to another format, and **↶ / ↷** undo and redo.

**4. Click Copy** and paste the code into your document.

Always compare the result with the original, because AI models can misread an image.

## Tips

- **Use sharp, complete screenshots.** The AI is told to leave out rows, lines or formulas cut off by the edge of an image rather than guess them, and to say so in the chat.
- **Long pages:** if you see a "cut off" error, convert a smaller part or pick another model.
- **PDFs:** take a screenshot of the page. PDF files can't be opened directly.
- **LaTeX packages:** if the code needs extra packages, look for them in the comment at the top.
- **Prefer a popup to a window?** Right-click the extension's icon and untick **Open as a floating window**.

## Supported AI providers

Anthropic (Claude), OpenAI (GPT), Google (Gemini), Mistral AI, xAI (Grok), Cohere, DeepSeek, OpenRouter, Together AI, Fireworks AI, Hugging Face and Replicate.

See [Providers and models](docs/providers.md) for choosing a model, editing keys and the providers that don't work.

## Privacy

- Your images and text go directly from your browser to the AI provider you chose, and nowhere else. The provider's own privacy terms apply.
- The extension can contact Anthropic, OpenAI and Google from the start. It can contact any other provider only after you allow it in Chrome.
- API keys are stored in Chrome's local storage on your computer. They are not encrypted, so don't save keys on a shared computer.
- Spreadsheets are read on your computer. Their contents are sent to the provider only if you then ask the AI for a change.
- Your current work is cleared when Chrome quits. Your three most recent results, and text typed into the Formula and Convert boxes, stay until they are replaced or you remove the extension.

The [privacy policy](https://docs.google.com/document/d/1pyMi7fEJtGaeAQ9jkw9QhbvjzEk144ND/edit) describes the version in this repository (1.2.0).

## More documentation

- [User guide](docs/user-guide.md): formats, the Convert tab, preview, follow-ups and the window
- [Sheet view](docs/sheet-view.md): editing tables, lines and colors, and importing spreadsheets
- [Providers and models](docs/providers.md): keys, models and the full provider list
- [Development](docs/development.md): code layout, tests and adding a provider

## Contact

Questions or problems: lilywangcontact25@gmail.com
