# Development

[← Back to the README](../README.md)

The extension is plain JavaScript with no build step. Edit the files in `latex-extension/`, then click **↻** on its card in `chrome://extensions`.

## Code layout

| File | What it does |
|---|---|
| `manifest.json` | Permissions, allowed API addresses and content security policy |
| `background.js` | Opens the window or popup when the icon is clicked |
| `popup.html`, `popup.js` | The interface, prompts and API calls |
| `providers.js` | Provider and model list |
| `guard.js` | Extracts and checks AI replies |
| `preview.js` | Renders and cleans the preview |
| `sheet.js` | Table model, and readers and writers for each format |
| `sheet-ui.js` | The Sheet view's grid |
| `vendor/` | Bundled [KaTeX and marked](../latex-extension/vendor/README.md), unmodified |

Libraries are bundled because Chrome extensions can't load remote code. `.xlsx` files are unzipped with the browser's own `DecompressionStream`.

## How replies are handled

1. Every request carries a system prompt. The model puts the result in `<output>` and any remark in `<note>`.
2. `guard.js` extracts the result. If the model ignored the format, it takes the code block or trims the sentences around the result.
3. The result is checked: balanced LaTeX environments, a real table where one is expected, no code fences or chat text. The Convert tab holds free text, so it gets only the basic checks, plus one for replies that were cut off.
4. A result that fails the checks is retried once, with the problems listed. If that fails too, the user's existing result is kept.

## Run the tests

You need Node 18 or newer. There is nothing to install, and no API key is needed because storage and network calls are mocked.

```
node tests/popup.test.js
node tests/guard.test.js
node tests/sheet.test.js
```

## Evaluate follow-ups with a real model

This optional check **uses your API credits**, about 45 requests for a full run:

```
ANTHROPIC_API_KEY=… node tests/eval-followups.js
```

It sends about a dozen follow-ups for a table and a formula in each format, including questions, vague requests and injection attempts. It then grades each reply and prints the pass rate per format.

| Option | Effect |
|---|---|
| `--provider anthropic` | Provider ID from `providers.js`; the key is read from `<PROVIDER>_API_KEY` or `EVAL_API_KEY` |
| `--model …` | Model to test |
| `--formats latex,html` | Only these formats |
| `--only add-row,question` | Only these scenarios |
| `--repeat 3` | Run each case several times |
| `--judge` | Also have the model judge whether only the requested change was made |
| `--out results.json` | Save every reply and grade |

## Add a provider

1. Add an entry to `latex-extension/providers.js`. The fields are described at the top of the file.
2. In `manifest.json`, add its address to both `optional_host_permissions` and `connect-src`. Don't add it to `host_permissions`: Chrome would turn the extension off for existing users until they accept the new permission.
3. Run the tests. They check that the manifest allows every supported provider.
4. Add it to the lists in the [README](../README.md) and [Providers and models](providers.md).
