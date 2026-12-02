# Latex Converter

Contact: lilywangcontact25@gmail.com

## Objective
Provide a tool to conveniently convert between images of formulas and tables to latex, which is commonly used in technical writing. 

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
