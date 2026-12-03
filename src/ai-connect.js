'use strict';
/* Built-in AI connections: pick a provider, paste a key, done.
 *
 * - Keys are encrypted with the OS keychain (Electron safeStorage / Windows DPAPI) and
 *   never sent to the renderer unless the user clicks "show".
 * - The model is optional: if left blank we read the provider's own model list and pick
 *   a sensible one, so the app doesn't go stale when providers rename models.
 * - Connections form a fallback chain: every call starts at the top and moves down only
 *   when a model can't answer. One that hit its quota (429) is skipped until it cools down,
 *   and only retried if nothing else answers.
 */
const { safeStorage } = require('electron');

const CATALOG = [
  // id, group, name, desc, protocol, baseUrl, keyUrl, needsKey, editableUrl, fallbackModel
  { id: 'gemini', group: 'Native APIs', name: 'Gemini', desc: 'Google AI Studio / Gemini API — has a free tier', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', keyUrl: 'https://aistudio.google.com/apikey', needsKey: true, fallbackModel: 'gemini-3.5-flash-lite' },
  { id: 'openai', group: 'Native APIs', name: 'OpenAI', desc: 'Official OpenAI API', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', needsKey: true, fallbackModel: 'gpt-5.4-mini' },
  { id: 'anthropic', group: 'Native APIs', name: 'Anthropic', desc: 'Claude via the Messages API', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://console.anthropic.com/settings/keys', needsKey: true, fallbackModel: 'claude-haiku-5-5' },
  { id: 'mistral', group: 'Native APIs', name: 'Mistral', desc: 'Mistral AI platform', protocol: 'openai', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys', needsKey: true, fallbackModel: 'mistral-small-latest' },
  { id: 'groq', group: 'Native APIs', name: 'Groq', desc: 'Very fast open models — has a free tier', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', needsKey: true, fallbackModel: 'llama-3.3-70b-versatile' },
  { id: 'deepseek', group: 'Native APIs', name: 'DeepSeek', desc: 'DeepSeek platform', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys', needsKey: true, fallbackModel: 'deepseek-chat' },
  { id: 'xai', group: 'Native APIs', name: 'xAI', desc: 'Grok via the xAI API', protocol: 'openai', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai', needsKey: true, fallbackModel: 'grok-3-mini' },
  { id: 'ollama', group: 'Free & local', name: 'Ollama', desc: 'Free, private, runs on your PC', protocol: 'openai', baseUrl: 'http://localhost:11434/v1', keyUrl: 'https://ollama.com/download', needsKey: false, editableUrl: true, fallbackModel: '' },
  { id: 'lmstudio', group: 'Free & local', name: 'LM Studio', desc: 'Free, private, runs on your PC', protocol: 'openai', baseUrl: 'http://localhost:1234/v1', keyUrl: 'https://lmstudio.ai', needsKey: false, editableUrl: true, fallbackModel: '' },
  { id: 'openrouter', group: 'Gateways & self-hosted', name: 'OpenRouter', desc: 'Hundreds of models with one key', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', needsKey: true, fallbackModel: 'openrouter/auto' },
  { id: 'openai-compatible', group: 'Gateways & self-hosted', name: 'OpenAI Compatible', desc: 'Any server that speaks the OpenAI API', protocol: 'openai', baseUrl: '', needsKey: 'optional', editableUrl: true, fallbackModel: '' },
  { id: 'anthropic-compatible', group: 'Gateways & self-hosted', name: 'Anthropic Compatible', desc: 'Self-hosted proxy that speaks the Anthropic Messages API', protocol: 'anthropic', baseUrl: '', needsKey: 'optional', editableUrl: true, fallbackModel: '' },
];
const providerOf = (id) => CATALOG.find((p) => p.id === id) || null;

/* ---------- key storage ---------- */
function encryptKey(key) {
  if (!key) return null;
  try { if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(key).toString('base64'); } catch (_) {}
  return 'raw:' + Buffer.from(key, 'utf8').toString('base64');
}
function decryptKey(s) {
  if (!s) return '';
  try {
    if (s.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(s.slice(4), 'base64'));
    if (s.startsWith('raw:')) return Buffer.from(s.slice(4), 'base64').toString('utf8');
  } catch (_) {}
  return '';
}

/* ---------- HTTP with friendly errors ---------- */
async function http(url, { method = 'GET', headers = {}, body, timeout = 60000, signal } = {}) {
  let res;
  const sig = signal ? AbortSignal.any([AbortSignal.timeout(timeout), signal]) : AbortSignal.timeout(timeout);
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: sig });
  } catch (e) {
    if (signal && signal.aborted) { const err = new Error('Cancelled.'); err.kind = 'aborted'; throw err; }
    const err = new Error(networkMessage(e, url));
    err.kind = 'network';
    throw err;
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) {}
  if (!res.ok) {
    const raw = String(json?.error?.message || json?.message || json?.error || text || '').slice(0, 300);
    const err = new Error(statusMessage(res.status, raw));
    err.status = res.status;
    err.raw = raw;
    err.retryAfter = Number(res.headers.get('retry-after')) || 0;
    throw err;
  }
  return json ?? text;
}
function networkMessage(e, url) {
  let host = url;
  try { host = new URL(url).host; } catch (_) {}
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'The AI took too long to answer. Try again, or pick a faster model.';
  const code = e?.cause?.code || e?.code || '';
  if (code === 'ECONNREFUSED') return `Couldn’t connect to ${host}. Is it running?`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Couldn’t find ${host}. Check the address and your internet connection.`;
  if (/CERT|SSL|TLS/i.test(code)) return `Secure connection to ${host} failed (${code}).`;
  return `Couldn’t reach ${host}${code ? ` (${code})` : ''}. Check your internet connection.`;
}
function statusMessage(status, raw) {
  const tail = raw ? ` — ${raw}` : '';
  if (status === 401 || status === 403) return `The API key was rejected${tail}`;
  if (status === 404) return `Not found: check the model name or server URL${tail}`;
  if (status === 429) return `Rate limit or quota reached${tail}`;
  if (status === 400) return `The request was rejected${tail}`;
  if (status >= 500) return `The AI service had a problem (${status}). Try again shortly.`;
  return `Request failed (${status})${tail}`;
}

function deepMerge(a, b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' ? deepMerge(a[k], v) : v;
  }
  return out;
}
function parseParams(s) {
  if (!s || !String(s).trim()) return null;
  try { const o = JSON.parse(s); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (_) { return null; }
}
const trimSlash = (u) => String(u || '').trim().replace(/\/+$/, '');

/* ---------- protocol adapters ---------- */
const adapters = {
  openai: {
    headers(c) {
      const h = { 'Content-Type': 'application/json' };
      if (c.key) h.Authorization = `Bearer ${c.key}`;
      if (c.provider === 'openrouter') h['X-Title'] = 'Weekly Plan';
      return h;
    },
    async chat(c, { messages, json, timeout, signal }) {
      const url = `${trimSlash(c.baseUrl)}/chat/completions`;
      let body = deepMerge({ model: c.model, messages, temperature: 0.2, ...(json ? { response_format: { type: 'json_object' } } : {}) }, c.params);
      let data;
      try { data = await http(url, { method: 'POST', headers: this.headers(c), body, timeout, signal }); }
      catch (e) {
        // some models refuse temperature or JSON mode: retry once without them
        if (e.status === 400 && /temperature|response_format|json|unsupported|not support/i.test(e.raw || '')) {
          body = { ...body }; delete body.temperature; delete body.response_format;
          data = await http(url, { method: 'POST', headers: this.headers(c), body, timeout, signal });
        } else throw e;
      }
      const msg = data?.choices?.[0]?.message;
      return typeof msg?.content === 'string' ? msg.content : Array.isArray(msg?.content) ? msg.content.map((p) => p.text || '').join('') : '';
    },
    async models(c) {
      const d = await http(`${trimSlash(c.baseUrl)}/models`, { headers: this.headers(c), timeout: 15000 });
      return (d?.data || d?.models || []).map((m) => m.id || m.name || m.model).filter(Boolean);
    },
  },
  anthropic: {
    headers(c) {
      const h = { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' };
      if (c.key) h['x-api-key'] = c.key;
      return h;
    },
    async chat(c, { messages, timeout, signal }) {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const msgs = [];
      for (const m of messages.filter((x) => x.role !== 'system')) {
        const role = m.role === 'assistant' ? 'assistant' : 'user';
        if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n\n' + m.content;
        else msgs.push({ role, content: m.content });
      }
      let body = deepMerge({ model: c.model, max_tokens: 4096, system, messages: msgs, temperature: 0.2 }, c.params);
      const url = `${trimSlash(c.baseUrl)}/messages`;
      let data;
      try { data = await http(url, { method: 'POST', headers: this.headers(c), body, timeout, signal }); }
      catch (e) {
        if (e.status === 400 && /temperature/i.test(e.raw || '')) { body = { ...body }; delete body.temperature; data = await http(url, { method: 'POST', headers: this.headers(c), body, timeout, signal }); }
        else throw e;
      }
      return (data?.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('');
    },
    async models(c) {
      const d = await http(`${trimSlash(c.baseUrl)}/models?limit=100`, { headers: this.headers(c), timeout: 15000 });
      return (d?.data || []).map((m) => m.id).filter(Boolean);
    },
  },
  gemini: {
    headers(c) { return { 'Content-Type': 'application/json', 'x-goog-api-key': c.key || '' }; },
    async chat(c, { messages, json, timeout, signal }) {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const contents = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      const body = deepMerge({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents,
        generationConfig: { temperature: 0.2, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }, c.params);
      const model = String(c.model).replace(/^models\//, '');
      const data = await http(`${trimSlash(c.baseUrl)}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: this.headers(c), body, timeout, signal });
      const cand = data?.candidates?.[0];
      if (!cand) throw new Error(data?.promptFeedback?.blockReason ? `Blocked by Gemini (${data.promptFeedback.blockReason})` : 'Gemini returned no answer.');
      return (cand.content?.parts || []).map((p) => p.text || '').join('');
    },
    async models(c) {
      const d = await http(`${trimSlash(c.baseUrl)}/models?pageSize=1000`, { headers: this.headers(c), timeout: 15000 });
      return (d?.models || [])
        .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, '')).filter(Boolean);
    },
  },
};

/* ---------- model selection ---------- */
const NOT_CHAT = /embed|tts|whisper|dall-e|image|audio|realtime|transcri|moderation|search|computer|codex|sora|veo|lyria|imagen|robotics|live|vision-preview|guard|rerank|ocr|omni|translate/i;
function versionKey(id) { return (String(id).match(/\d+(?:\.\d+)?/g) || []).map(Number); }
function newestFirst(a, b) {
  const va = versionKey(a), vb = versionKey(b);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) { const d = (vb[i] || 0) - (va[i] || 0); if (d) return d; }
  return a.length - b.length;
}
function chatModels(list) { return (list || []).filter((m) => !NOT_CHAT.test(m)); }
/** Pick a cheap, fast, capable default from what the provider actually offers. */
function pickModel(providerId, list) {
  const all = chatModels(list);
  if (!all.length) return '';
  const firstMatch = (...res) => { for (const re of res) { const m = all.filter((x) => re.test(x)).sort(newestFirst); if (m.length) return m[0]; } return ''; };
  switch (providerId) {
    case 'gemini': return firstMatch(/^gemini-[\d.]+-flash-lite$/, /^gemini-[\d.]+-flash$/, /flash/) || all[0];
    case 'openai': return firstMatch(/^gpt-[\d.]+-luna$/, /^gpt-[\d.]+-mini$/, /^gpt-[\d.]+o?-mini$/, /^gpt-/) || all[0];
    case 'anthropic': return firstMatch(/haiku/, /sonnet/) || all[0];
    case 'mistral': return all.includes('mistral-small-latest') ? 'mistral-small-latest' : firstMatch(/small/, /medium/) || all[0];
    case 'groq': return firstMatch(/llama-3\.3-70b-versatile/, /gpt-oss-120b/, /llama/) || all[0];
    case 'deepseek': return all.includes('deepseek-chat') ? 'deepseek-chat' : all[0];
    case 'xai': return firstMatch(/grok.*mini/, /grok.*fast/, /grok/) || all[0];
    case 'openrouter': return all.includes('openrouter/auto') ? 'openrouter/auto' : all[0];
    default: return all[0];
  }
}

/* ---------- the connection store (lives in settings.ai) ---------- */
class AIConnections {
  constructor({ store, save, log }) {
    this.store = store;     // () => settings.ai  ({ connections: [] })
    this.save = save;       // () => persist settings
    this.log = log || (() => {});
    this.runtime = new Map(); // id -> { status, lastError, cooldownUntil, lastModel, lastOkAt }
  }

  list() { return this.store().connections; }
  rt(id) { if (!this.runtime.has(id)) this.runtime.set(id, { status: 'untested' }); return this.runtime.get(id); }

  isConfigured(c) {
    const p = providerOf(c.provider);
    if (!p) return false;
    if (!trimSlash(c.baseUrl || p.baseUrl)) return false;
    if (p.needsKey === true && !c.key) return false;
    return true;
  }

  publicConn(c, i) {
    const r = this.rt(c.id);
    const key = c.key ? decryptKey(c.key) : '';
    return {
      id: c.id, index: i, provider: c.provider, name: c.name, baseUrl: c.baseUrl || '', model: c.model || '',
      autoModel: c.autoModel || '', params: c.params || '', hasKey: !!key, keyHint: key ? '••••' + key.slice(-4) : '',
      configured: this.isConfigured(c),
      status: !this.isConfigured(c) ? 'incomplete' : r.status, lastError: r.lastError || '',
      cooling: (r.cooldownUntil || 0) > Date.now(),
    };
  }

  state() {
    const list = this.list();
    const conns = list.map((c, i) => this.publicConn(c, i));
    const usable = conns.filter((c) => c.configured);
    let overall = 'none';
    if (usable.length) overall = usable.some((c) => c.status !== 'error') ? 'ready' : 'error';
    else if (conns.length) overall = 'incomplete';
    return { catalog: CATALOG, connections: conns, overall, encrypted: (() => { try { return safeStorage.isEncryptionAvailable(); } catch (_) { return false; } })() };
  }

  upsert(draft) {
    const list = this.list();
    let c = draft.id ? list.find((x) => x.id === draft.id) : null;
    const p = providerOf(draft.provider || (c && c.provider));
    if (!p) throw new Error('Unknown provider');
    if (!c) {
      c = { id: Math.random().toString(36).slice(2, 10), provider: p.id, name: p.name, baseUrl: p.baseUrl, model: '', params: '', key: null };
      list.push(c);
    }
    if (c.provider !== p.id) { // switching provider: the old key/model don't apply
      const customName = c.name && c.name !== providerOf(c.provider)?.name;
      c.provider = p.id; c.key = null; c.model = ''; c.autoModel = ''; c.baseUrl = p.baseUrl;
      if (!customName) c.name = p.name;
      this.runtime.delete(c.id);
    }
    if (typeof draft.name === 'string') c.name = draft.name.trim().slice(0, 60) || p.name;
    if (typeof draft.baseUrl === 'string' && p.editableUrl) c.baseUrl = draft.baseUrl.trim().slice(0, 300);
    if (!p.editableUrl) c.baseUrl = p.baseUrl;
    if (typeof draft.model === 'string' && draft.model.trim() !== (c.model || '')) { c.model = draft.model.trim().slice(0, 200); this.rt(c.id).status = 'untested'; }
    if (typeof draft.params === 'string') c.params = draft.params.slice(0, 4000);
    if (typeof draft.key === 'string') {
      const k = draft.key.trim();
      c.key = k ? encryptKey(k) : null;
      c.autoModel = '';
      this.rt(c.id).status = 'untested';
      this.rt(c.id).lastError = '';
    }
    this.save();
    return c.id;
  }

  remove(id) {
    const list = this.list();
    const i = list.findIndex((c) => c.id === id);
    if (i >= 0) list.splice(i, 1);
    this.runtime.delete(id);
    this.save();
  }

  move(id, dir) {
    const list = this.list();
    const i = list.findIndex((c) => c.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.save();
  }

  revealKey(id) { const c = this.list().find((x) => x.id === id); return c ? decryptKey(c.key) : ''; }

  live(c) {
    const p = providerOf(c.provider);
    return { provider: c.provider, baseUrl: trimSlash(c.baseUrl || p.baseUrl), key: decryptKey(c.key), model: c.model || c.autoModel || '', params: parseParams(c.params) };
  }

  async models(id) {
    const c = this.list().find((x) => x.id === id);
    if (!c) throw new Error('Connection not found');
    const p = providerOf(c.provider);
    const all = await adapters[p.protocol].models(this.live(c));
    const chat = chatModels(all);
    return { models: (chat.length ? chat : all).sort((a, b) => a.localeCompare(b)), suggested: pickModel(c.provider, all) };
  }

  async resolveModel(c) {
    if (c.model) return c.model;
    if (c.autoModel) return c.autoModel;
    const p = providerOf(c.provider);
    let picked = '';
    try { picked = pickModel(c.provider, await adapters[p.protocol].models(this.live(c))); }
    catch (e) {
      // a server without a model list (404/405) is fine; offline, bad key or quota is the real answer
      if (e.kind === 'network' || (e.status && e.status !== 404 && e.status !== 405)) throw e;
    }
    picked = picked || p.fallbackModel;
    if (!picked) throw new Error(`No model chosen for ${c.name}. Pick one in Settings → AI (is a model installed?).`);
    c.autoModel = picked;
    this.save();
    return picked;
  }

  async callOne(c, req) {
    const p = providerOf(c.provider);
    const model = await this.resolveModel(c);
    const text = await adapters[p.protocol].chat({ ...this.live(c), model }, req);
    if (!String(text).trim()) throw new Error(`${c.name} returned an empty answer.`);
    return { text, model };
  }

  /** Try connections top to bottom; skip ones cooling down from a quota error unless nothing else answers. */
  async chat(req) {
    const now = Date.now();
    const usable = this.list().filter((c) => this.isConfigured(c));
    if (!usable.length) throw new Error('No AI connected yet. Open Settings → AI to connect one.');
    const order = [...usable.filter((c) => !((this.rt(c.id).cooldownUntil || 0) > now)), ...usable.filter((c) => (this.rt(c.id).cooldownUntil || 0) > now)];
    const errors = [];
    for (const c of order) {
      const r = this.rt(c.id);
      try {
        const out = await this.callOne(c, req);
        Object.assign(r, { status: 'ready', lastError: '', cooldownUntil: 0, lastModel: out.model, lastOkAt: Date.now() });
        return { text: out.text, used: { id: c.id, name: c.name, model: out.model }, fellBack: errors.length > 0 };
      } catch (e) {
        if (e.kind === 'aborted' || (req.signal && req.signal.aborted)) throw Object.assign(new Error('Cancelled.'), { kind: 'aborted' });
        r.status = 'error';
        r.lastError = e.message;
        if (e.status === 429) r.cooldownUntil = Date.now() + (e.retryAfter ? e.retryAfter * 1000 : 60000);
        errors.push(`${c.name}: ${e.message}`);
        this.log('[ai]', `${c.name}: ${e.message}`);
      }
    }
    throw new Error(errors.length > 1 ? `None of your AI connections answered.\n${errors.join('\n')}` : errors[0]);
  }

  async test(id) {
    const c = this.list().find((x) => x.id === id);
    if (!c) throw new Error('Connection not found');
    const r = this.rt(c.id);
    const t0 = Date.now();
    try {
      const out = await this.callOne(c, {
        messages: [
          { role: 'system', content: 'You are a connection test. Reply with exactly this JSON: {"reply":"ok","ops":[]}' },
          { role: 'user', content: 'ping' },
        ],
        json: true,
        timeout: 45000,
      });
      Object.assign(r, { status: 'ready', lastError: '', cooldownUntil: 0, lastModel: out.model, lastOkAt: Date.now() });
      return { ok: true, model: out.model, ms: Date.now() - t0 };
    } catch (e) {
      r.status = 'error';
      r.lastError = e.message;
      if (e.status === 429) r.cooldownUntil = Date.now() + (e.retryAfter ? e.retryAfter * 1000 : 60000);
      return { ok: false, error: e.message };
    }
  }
}

function sanitizeAI(raw) {
  const out = { connections: [] };
  const list = Array.isArray(raw?.connections) ? raw.connections : [];
  for (const c of list.slice(0, 12)) {
    if (!c || !providerOf(c.provider)) continue;
    out.connections.push({
      id: String(c.id || Math.random().toString(36).slice(2, 10)),
      provider: c.provider,
      name: String(c.name || providerOf(c.provider).name).slice(0, 60),
      baseUrl: String(c.baseUrl || providerOf(c.provider).baseUrl || ''),
      model: String(c.model || ''),
      autoModel: String(c.autoModel || ''),
      params: String(c.params || ''),
      key: typeof c.key === 'string' && /^(enc|raw):/.test(c.key) ? c.key : null,
    });
  }
  return out;
}

module.exports = { CATALOG, providerOf, AIConnections, sanitizeAI, pickModel, chatModels, parseParams, deepMerge, adapters };
