// providers.js — single source of truth for every supported AI provider.
//
// Each entry describes how to talk to one provider:
//   id            stable identifier stored with each saved key (never rename)
//   name          label shown in the dropdown
//   group         dropdown <optgroup>
//   format        request adapter: 'anthropic' | 'openai' | 'gemini' | 'replicate'
//   endpoint      full URL of the chat endpoint
//   origin        origin that must be in manifest host_permissions + CSP connect-src
//   model         default model (user can override per key)
//   vision        whether the default model accepts images (Table tab needs this)
//   keyPrefixes   known key prefixes, most specific first (used for auto-detect)
//   keyHint       placeholder text for the key input
//   keyUrl        where the user creates a key
//   maxTokens     output token cap sent with each request
//   supported     false → shown in the dropdown but disabled, with `note` explaining why
//
// Model names change often. Defaults are best-effort; every key can carry its own
// model override, so a renamed/retired model never requires a code change.

const PROVIDERS = [
  // ── Model labs ─────────────────────────────────────────────────────────────
  {
    id: 'anthropic', name: 'Anthropic (Claude)', group: 'Model providers',
    format: 'anthropic',
    endpoint: 'https://api.anthropic.com/v1/messages',
    origin: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514', vision: true,
    keyPrefixes: ['sk-ant-'], keyHint: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'openai', name: 'OpenAI (GPT)', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    origin: 'https://api.openai.com',
    model: 'gpt-4o', vision: true,
    keyPrefixes: ['sk-proj-', 'sk-svcacct-', 'sk-admin-'], keyHint: 'sk-proj-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    maxTokens: 16384, supported: true
  },
  {
    id: 'gemini', name: 'Google (Gemini)', group: 'Model providers',
    format: 'gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent',
    origin: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash', vision: true,
    keyPrefixes: ['AIza'], keyHint: 'AIza…',
    keyUrl: 'https://aistudio.google.com/apikey',
    maxTokens: 8192, supported: true
  },
  {
    id: 'mistral', name: 'Mistral AI', group: 'Model providers',
    format: 'openai', imageUrlAsString: true,
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    origin: 'https://api.mistral.ai',
    model: 'mistral-medium-latest', vision: true,
    keyPrefixes: [], keyHint: '32-character key',
    keyUrl: 'https://console.mistral.ai/api-keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'xai', name: 'xAI (Grok)', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.x.ai/v1/chat/completions',
    origin: 'https://api.x.ai',
    model: 'grok-4', vision: true,
    keyPrefixes: ['xai-'], keyHint: 'xai-…',
    keyUrl: 'https://console.x.ai',
    maxTokens: 8192, supported: true
  },
  {
    id: 'cohere', name: 'Cohere', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.cohere.ai/compatibility/v1/chat/completions',
    origin: 'https://api.cohere.ai',
    model: 'command-a-vision-07-2025', vision: true,
    keyPrefixes: [], keyHint: '40-character key',
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'deepseek', name: 'DeepSeek', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.deepseek.com/chat/completions',
    origin: 'https://api.deepseek.com',
    model: 'deepseek-chat', vision: false,
    keyPrefixes: [], keyHint: 'sk-…',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'ai21', name: 'AI21 Labs (Jamba)', group: 'Model providers',
    format: 'openai',
    endpoint: 'https://api.ai21.com/studio/v1/chat/completions',
    origin: 'https://api.ai21.com',
    model: 'jamba-large', vision: false,
    keyPrefixes: [], keyHint: 'API key',
    keyUrl: 'https://studio.ai21.com/account/api-key',
    maxTokens: 4096, supported: true
  },

  // ── Hosts & aggregators ────────────────────────────────────────────────────
  {
    id: 'openrouter', name: 'OpenRouter', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    origin: 'https://openrouter.ai',
    model: 'openai/gpt-4o', vision: true,
    extraHeaders: { 'X-Title': 'LaTeX Converter' },
    keyPrefixes: ['sk-or-'], keyHint: 'sk-or-v1-…',
    keyUrl: 'https://openrouter.ai/keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'groq', name: 'Groq', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    origin: 'https://api.groq.com',
    model: 'meta-llama/llama-4-scout-17b-16e-instruct', vision: true,
    keyPrefixes: ['gsk_'], keyHint: 'gsk_…',
    keyUrl: 'https://console.groq.com/keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'together', name: 'Together AI', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://api.together.xyz/v1/chat/completions',
    origin: 'https://api.together.xyz',
    model: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8', vision: true,
    keyPrefixes: ['tgp_v1_'], keyHint: 'tgp_v1_… or 64-char hex',
    keyUrl: 'https://api.together.ai/settings/api-keys',
    maxTokens: 8192, supported: true
  },
  {
    id: 'fireworks', name: 'Fireworks AI', group: 'Hosts & aggregators',
    format: 'openai',
    endpoint: 'https://api.fireworks.ai/inference/v1/chat/completions',
    origin: 'https://api.fireworks.ai',
    model: 'accounts/fireworks/models/llama4-maverick-instruct-basic', vision: true,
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
    model: 'Qwen/Qwen2.5-VL-72B-Instruct', vision: true,
    keyPrefixes: ['hf_'], keyHint: 'hf_… (access token)',
    keyUrl: 'https://huggingface.co/settings/tokens',
    maxTokens: 4096, supported: true
  },
  {
    id: 'replicate', name: 'Replicate', group: 'Hosts & aggregators',
    format: 'replicate',
    endpoint: 'https://api.replicate.com/v1/models/{model}/predictions',
    origin: 'https://api.replicate.com',
    model: 'anthropic/claude-4-sonnet', vision: true,
    keyPrefixes: ['r8_'], keyHint: 'r8_… (API token)',
    keyUrl: 'https://replicate.com/account/api-tokens',
    maxTokens: 8192, supported: true
  },

  // ── Listed for clarity, not usable for LaTeX ───────────────────────────────
  {
    id: 'stability', name: 'Stability AI', group: 'Not supported',
    keyPrefixes: [], origin: null,
    keyUrl: 'https://platform.stability.ai/account/keys',
    supported: false,
    note: 'Stability AI only generates images, so it cannot produce LaTeX.'
  }
];

const PROVIDER_BY_ID = Object.fromEntries(PROVIDERS.map(p => [p.id, p]));

function getProvider(id) { return PROVIDER_BY_ID[id] || null; }

// Guess the provider from a key's prefix. Returns an id, or null when the key
// has no recognisable prefix (Mistral, Cohere, AI21 and older Together keys
// are plain random strings — the user must pick those explicitly).
// Longer prefixes are checked first so 'sk-ant-' / 'sk-or-' win over 'sk-'.
function detectProviderId(key) {
  if (!key) return null;
  const candidates = [];
  for (const p of PROVIDERS) {
    if (!p.supported) continue;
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
  module.exports = { PROVIDERS, getProvider, detectProviderId, sanitizeKey };
}
