# Latex Converter

Contact: lilywangcontact25@gmail.com

## Objective
Provide a tool to conveniently convert between images of formulas and tables to latex, which is commonly used in technical writing. 

## Support APIs
We try to support as many possible API options as possible. 
Pick the provider from the **Provider** dropdown when adding a key (or leave it on *Auto-detect* for keys with a recognisable prefix). Each key can optionally override the default model.

| Provider | Images (table/formula) | Text formulas | Auto-detected prefix |
|---|---|---|---|
| Anthropic (Claude) | ✅ | ✅ | `sk-ant-` |
| OpenAI (GPT) | ✅ | ✅ | `sk-proj-`, `sk-` |
| Google (Gemini) | ✅ | ✅ | `AIza` |
| Mistral AI | ✅ | ✅ | — (choose manually) |
| xAI (Grok) | ✅ | ✅ | `xai-` |
| Cohere | ✅ | ✅ | — (choose manually) |
| DeepSeek | ❌ text only | ✅ | — (choose manually) |
| AI21 Labs (Jamba) | ❌ text only | ✅ | — (choose manually) |
| OpenRouter | ✅ | ✅ | `sk-or-` |
| Groq | ✅ | ✅ | `gsk_` |
| Together AI | ✅ | ✅ | `tgp_v1_` |
| Fireworks AI | ✅ | ✅ | `fw_` |
| Hugging Face | ✅ | ✅ | `hf_` |
| Replicate | ✅ | ✅ | `r8_` |
| Stability AI | not supported (image generation only) | | |

To add a provider, add an entry to `latex-extension/providers.js` and add its origin to `host_permissions` and the CSP `connect-src` in `manifest.json`.

## Tests
Run `node tests/popup.test.js` (Node 18+, no dependencies). The tests use mocked storage and network calls, so no API keys are needed.
