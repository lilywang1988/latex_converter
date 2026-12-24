// providers.js — single source of truth for every supported AI provider.
//
// Each entry describes how to talk to one provider:
//   id            stable identifier stored with each saved key (never rename)
//   name          label shown in the dropdown
//   group         dropdown <optgroup>
//   format        request adapter: 'anthropic' | 'openai' | 'gemini' | 'replicate'
//   endpoint      full URL of the chat endpoint
//   modelsUrl     URL that lists the models a key can use ('' = provider has none)
//   origin        origin that must be in manifest optional_host_permissions + CSP connect-src
//                 (a new entry in host_permissions would disable the extension on update
//                 until each user accepts it)
//   models        suggested models, smallest/fastest FIRST — models[0] is the default.
//                 { id, label, vision } — vision: accepts images (Table tab needs this)
//   keyPrefixes   known key prefixes (used for auto-detect)
//   keyHint       placeholder text for the key input
//   keyUrl        where the user creates a key
//   maxTokens     output token cap sent with each request
//   supported     false → shown in the dropdown but disabled, with `note` explaining why.
//                 Only providers with at least one image-capable model are supported,
//                 since converting images is the extension's main job.
//
// Model names change often. The suggestions are a starting point: users can load
// the live list from their provider ("Load models") or type any model ID, so a
// renamed or retired model never requires a code change.
// Last reviewed: 2026-12-01.

const PROVIDERS = [
  // ── Model labs ─────────────────────────────────────────────────────────────
  {
    id: 'anthropic', name: 'Anthropic (Claude)', group: 'Model providers',
    format: 'anthropic',
    endpoint: 'https://api.anthropic.com/v1/messages',
    modelsUrl: 'https://api.anthropic.com/v1/models?limit=1000',
    origin: 'https://api.anthropic.com',
    models: [
      { id: 'claude-haiku-5-5',  label: 'Claude Haiku 5.5 — fast',  vision: true },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5',        vision: true },
      { id: 'claude-opus-5-5',   label: 'Claude Opus 5.5 — most capable', vision: true }
    ],
    keyPrefixes: ['sk-ant-'], keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    // Current Claude models think before answering; thinking counts toward this cap.
    maxTokens: 16000, supported: true
  },
  {
    id: 'openai', name: 'OpenAI (GPT)', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    origin: 'https://api.openai.com',
    models: [
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini — fast', vision: true },
      { id: 'gpt-5.4',      label: 'GPT-5.4',             vision: true },
      { id: 'gpt-5.4-nano', label: 'GPT-5.4 nano — cheapest', vision: true }
    ],
    keyPrefixes: ['sk-proj-', 'sk-svcacct-', 'sk-admin-'], keyHint: 'sk-proj-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    maxTokens: 16384, supported: true
  },
  {
    id: 'gemini', name: 'Google (Gemini)', group: 'Model providers',
    format: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    origin: 'https://generativelanguage.googleapis.com',
    // "-latest" aliases always point at Google's newest model in that tier.
    models: [
      { id: 'gemini-flash-latest',      label: 'Gemini Flash (latest) — fast', vision: true },
      { id: 'gemini-pro-latest',        label: 'Gemini Pro (latest)',          vision: true },
      { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite (latest) — cheapest', vision: true }
    ],
    keyPrefixes: ['AIza'], keyHint: 'AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
    maxTokens: 16000, supported: true
  },
  {
    id: 'mistral', name: 'Mistral AI', group: 'Model providers',
    format: 'openai', imageUrlAsString: true,
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    origin: 'https://api.mistral.ai',
    models: [
      { id: 'mistral-small-latest',  label: 'Mistral Small (latest) — fast', vision: true },
      { id: 'mistral-medium-latest', label: 'Mistral Medium (latest)',       vision: true },
      { id: 'mistral-large-latest',  label: 'Mistral Large (latest)',        vision: true }
    ],
    keyPrefixes: [], keyHint: '32-character key',
    keyUrl: 'https://console.mistral.ai/api-keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'xai', name: 'xAI (Grok)', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.x.ai/v1/chat/completions',
    origin: 'https://api.x.ai',
    models: [
      { id: 'grok-4-1-fast', label: 'Grok 4.1 Fast — fast', vision: true },
      { id: 'grok-4',        label: 'Grok 4',               vision: true }
    ],
    keyPrefixes: ['xai-'], keyHint: 'xai-…',
    keyUrl: 'https://console.x.ai',
    maxTokens: 8192, supported: true
  },
  {
    id: 'cohere', name: 'Cohere', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.cohere.ai/compatibility/v1/chat/completions',
    modelsUrl: 'https://api.cohere.ai/v1/models?endpoint=chat',
    origin: 'https://api.cohere.ai',
    models: [
      { id: 'command-a-vision-07-2025', label: 'Command A Vision', vision: true }
    ],
    keyPrefixes: [], keyHint: '40-character key',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'deepseek', name: 'DeepSeek', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.deepseek.com/chat/completions',
    origin: 'https://api.deepseek.com',
    // deepseek-flash (V4.1 Flash) is DeepSeek's only image-capable model;
    // deepseek-v4-pro is text only, so it isn't offered.
    models: [
      { id: 'deepseek-flash', label: 'DeepSeek Flash (V4.1)', vision: true }
    ],
    keyPrefixes: [], keyHint: 'sk-…',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    maxTokens: 8192, supported: true
  },
  // ── Hosts & aggregators ────────────────────────────────────────────────────
  {
    id: 'openrouter', name: 'OpenRouter', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    origin: 'https://openrouter.ai',
    models: [
      { id: 'google/gemini-flash-latest', label: 'Gemini Flash (latest) — fast', vision: true },
      { id: 'openai/gpt-5.4-mini',        label: 'GPT-5.4 mini',                 vision: true },
      { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5',           vision: true }
    ],
    extraHeaders: { 'X-Title': 'LaTeX+ Converter' },
    keyPrefixes: ['sk-or-'], keyHint: 'sk-or-v1-…',
    keyUrl: 'https://openrouter.ai/keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'together', name: 'Together AI', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://api.together.xyz/v1/chat/completions',
    origin: 'https://api.together.xyz',
    models: [
      { id: 'meta-llama/Llama-4-Scout-17B-16E-Instruct',         label: 'Llama 4 Scout — fast', vision: true },
      { id: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8', label: 'Llama 4 Maverick',     vision: true },
      { id: 'Qwen/Qwen2.5-VL-72B-Instruct',                      label: 'Qwen2.5-VL 72B',       vision: true }
    ],
    keyPrefixes: ['tgp_v1_'], keyHint: 'tgp_v1_… or 64-char hex',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'fireworks', name: 'Fireworks AI', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://api.fireworks.ai/inference/v1/chat/completions',
    origin: 'https://api.fireworks.ai',
    models: [
      { id: 'accounts/fireworks/models/llama4-scout-instruct-basic',    label: 'Llama 4 Scout — fast', vision: true },
      { id: 'accounts/fireworks/models/llama4-maverick-instruct-basic', label: 'Llama 4 Maverick',     vision: true }
    ],
    keyPrefixes: ['fw_'], keyHint: 'fw_…',
    keyUrl: 'https://fireworks.ai/account/api-keys',
    // Fireworks rejects max_tokens > 4096 on non-streaming requests.
    maxTokens: 4096, supported: true
  },
  {
    id: 'huggingface', name: 'Hugging Face', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://router.huggingface.co/v1/chat/completions',
    origin: 'https://router.huggingface.co',
    models: [
      { id: 'Qwen/Qwen2.5-VL-7B-Instruct',  label: 'Qwen2.5-VL 7B — fast', vision: true },
      { id: 'Qwen/Qwen2.5-VL-72B-Instruct', label: 'Qwen2.5-VL 72B',       vision: true }
    ],
    keyPrefixes: ['hf_'], keyHint: 'hf_… (access token)',
    keyUrl: 'https://huggingface.co/settings/tokens',
    maxTokens: 4096, supported: true
  },
  {
    id: 'replicate', name: 'Replicate', group: 'Hosts & aggregators',
    format: 'replicate',
    endpoint: 'https://api.replicate.com/v1/models/{model}/predictions',
    modelsUrl: '',
    origin: 'https://api.replicate.com',
    models: [
      { id: 'anthropic/claude-4-sonnet', label: 'Claude 4 Sonnet', vision: true }
    ],
    keyPrefixes: ['r8_'], keyHint: 'r8_… (API token)',
    keyUrl: 'https://replicate.com/account/api-tokens',
    maxTokens: 8192, supported: true
  },

  // ── Listed for clarity, not usable for LaTeX ───────────────────────────────
  {
    id: 'stability', name: 'Stability AI', group: 'Not supported',
    keyPrefixes: [], origin: null, models: [],
    keyUrl: 'https://platform.stability.ai/account/keys',
    supported: false,
    note: 'Stability AI only generates images, so it cannot produce LaTeX.'
  },
  {
    id: 'ai21', name: 'AI21 Labs (Jamba)', group: 'Not supported',
    keyPrefixes: [], origin: null, models: [],
    keyUrl: 'https://studio.ai21.com/account/api-key',
    supported: false,
    note: 'AI21 Labs is not supported: its Jamba models are text only and cannot read table or formula images.'
  },
  {
    id: 'groq', name: 'Groq', group: 'Not supported',
    keyPrefixes: ['gsk_'], origin: null, models: [],
    keyUrl: 'https://console.groq.com/keys',
    supported: false,
    note: 'Groq is not supported: it retired its only vision model (Llama 4 Scout) on 2026-07-17, so it cannot read table or formula images.'
  }
];

// Derived fields:
//   model     — the default model id (first suggestion)
//   vision    — whether ANY suggested model reads images (drives "(text only)" label)
//   modelsUrl — OpenAI-compatible APIs list models at <base>/models
for (const p of PROVIDERS) {
  p.model = p.models[0]?.id || '';
  p.vision = p.models.some(m => m.vision);
  if (p.modelsUrl === undefined && p.format === 'openai') p.modelsUrl = p.endpoint.replace(/\/chat\/completions$/, '/models');
}

const PROVIDER_BY_ID = Object.fromEntries(PROVIDERS.map(p => [p.id, p]));

function getProvider(id) { return PROVIDER_BY_ID[id] || null; }

// Does this model accept images? true/false for suggested models, null if unknown
// (a custom or live-listed model — we let the provider's API decide).
function modelSupportsVision(provider, modelId) {
  const m = provider?.models.find(x => x.id === (modelId || provider.model));
  return m ? m.vision : null;
}

// Guess the provider from a key's prefix. Returns an id, or null when the key
// has no recognisable prefix (Mistral, Cohere, DeepSeek and older Together keys
// are plain random strings — the user must pick those explicitly).
// Longer prefixes are checked first so 'sk-ant-' / 'sk-or-' win over 'sk-'.
function detectProviderId(key) {
  if (!key) return null;
  const candidates = [];
  // Unsupported providers are included so their keys get a clear explanation
  // instead of being mistaken for another provider's.
  for (const p of PROVIDERS) {
    for (const pre of p.keyPrefixes) candidates.push([pre, p.id]);
  }
  candidates.sort((a, b) => b[0].length - a[0].length);
  for (const [pre, id] of candidates) if (key.startsWith(pre)) return id;
  // Bare "sk-" is shared by legacy OpenAI keys and DeepSeek; OpenAI is the
  // historical default (matches the extension's original behaviour).
  if (key.startsWith('sk-')) return 'openai';
  return null;
}

// Normalise what a user pastes: strip whitespace/newlines, a leading
// "Bearer ", and surrounding quotes. Returns { value, error }.
function sanitizeKey(raw) {
  let v = String(raw || '').replace(/\s+/g, '');
  v = v.replace(/^bearer/i, '');
  v = v.replace(/^["'`]+|["'`]+$/g, '');
  if (!v) return { value: '', error: 'Enter an API key value.' };
  // HTTP headers reject non-Latin-1 characters; fetch would throw an opaque TypeError.
  if (/[^\x21-\x7e]/.test(v)) return { value: v, error: 'The key contains invalid characters (smart quotes, spaces or non-ASCII). Re-copy it from the provider console.' };
  if (v.length < 16) return { value: v, error: 'That key looks too short. Make sure you copied the whole key.' };
  return { value: v, error: null };
}

if (typeof module !== 'undefined') {
  module.exports = { PROVIDERS, getProvider, detectProviderId, sanitizeKey, modelSupportsVision };
}
