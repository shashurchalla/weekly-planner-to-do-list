'use strict';
/* AI provider plugin for any OpenAI-compatible chat API.
 *   Ollama (default):  baseUrl http://localhost:11434/v1, model e.g. "llama3.1", no key
 *   OpenAI:            baseUrl https://api.openai.com/v1, model e.g. "gpt-4o-mini", apiKey "sk-..."
 *   LM Studio:         baseUrl http://localhost:1234/v1
 * Edit config.json, or use ••• > Plugins > "Set up AI assistant…". */
const fs = require('fs');
const path = require('path');

module.exports.activate = (ctx) => {
  const fileCfg = () => { try { return JSON.parse(fs.readFileSync(path.join(ctx.dir, 'config.json'), 'utf8')); } catch (_) { return {}; } };
  const cfg = () => ({ ...fileCfg(), ...ctx.storage.get('config', {}) });

  ctx.ai.registerProvider({
    id: 'openai-compatible',
    name: cfg().name || 'AI assistant',
    chat: async ({ messages, json }) => {
      const c = cfg();
      if (!c.baseUrl || !c.model) throw new Error('AI assistant is not set up: ••• > Plugins > Set up AI assistant…');
      const body = { model: c.model, messages, temperature: 0.2 };
      if (json) body.response_format = { type: 'json_object' };
      const res = await fetch(c.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      return data?.choices?.[0]?.message?.content || '';
    },
  });

  ctx.commands.register({
    id: 'setup',
    title: 'Set up AI assistant…',
    run: async () => {
      const c = cfg();
      const baseUrl = await ctx.ui.prompt({ title: 'AI server URL', message: 'Ollama: http://localhost:11434/v1   ·   OpenAI: https://api.openai.com/v1', value: c.baseUrl || '' });
      if (baseUrl == null) return;
      const model = await ctx.ui.prompt({ title: 'Model name', message: 'e.g. llama3.1 (Ollama) or gpt-4o-mini (OpenAI)', value: c.model || '' });
      if (model == null) return;
      const apiKey = await ctx.ui.prompt({ title: 'API key (optional)', message: 'Leave empty for Ollama / LM Studio. Stored in this plugin’s folder on your PC.', value: c.apiKey || '' });
      if (apiKey == null) return;
      ctx.storage.set('config', { ...ctx.storage.get('config', {}), baseUrl: baseUrl.trim(), model: model.trim(), apiKey: apiKey.trim() });
      ctx.ui.toast('AI assistant saved. Press Ctrl+K to ask.');
    },
  });
};
