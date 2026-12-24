# Providers and models

[← Back to the README](../README.md)

## Add a key

1. Click **+ Add Key**. The form links to the page where each provider issues keys.
2. Choose the provider. **Auto-detect** works for keys whose beginning is listed below; choose the others yourself.
3. Paste the key, pick a model if you like, and click **Save**.
4. For providers other than Anthropic, OpenAI and Google, Chrome asks whether the extension may contact the provider's site. Choose **Allow**. If you decline, Chrome asks again the next time you use the key.

DeepSeek keys start with `sk-`, like older OpenAI keys, so always choose DeepSeek yourself.

You can save several keys and switch between them in the menu. Click **✎** to change a key's name, model, provider or value (leave the key field blank to keep the current key), and **✕** to remove it.

## Choose a model

Each provider starts with a small, fast model. If results aren't accurate enough, try a bigger one:

- The **Model** menu suggests a few.
- **↻ Load models** fetches the models your key can use, which also confirms that the key works.
- **Custom model ID…** accepts any model name.

The model must be able to read images.

## Supported providers

All of these convert both images and text.

| Provider | Keys that are auto-detected |
|---|---|
| Anthropic (Claude) | `sk-ant-` |
| OpenAI (GPT) | `sk-proj-`, `sk-` |
| Google (Gemini) | `AIza` |
| Mistral AI | Choose manually |
| xAI (Grok) | `xai-` |
| Cohere | Choose manually |
| DeepSeek | Choose manually |
| OpenRouter | `sk-or-` |
| Together AI | `tgp_v1_` |
| Fireworks AI | `fw_` |
| Hugging Face | `hf_` |
| Replicate | `r8_` |

## Not supported

Only providers with a model that can read images are included.

| Provider | Reason |
|---|---|
| Stability AI | Generates images only |
| AI21 Labs | Its Jamba models are text only |
| Groq | Retired its only image-reading model on 2026-07-17 |
