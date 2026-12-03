const http = require('http');
const { AIConnections, adapters } = require(require('path').join(__dirname, '..', '..', 'src', 'ai-connect.js'));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const seen = [];
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    const j = body ? JSON.parse(body) : null; seen.push({ url: req.url, headers: req.headers, body: j });
    const send = (code, obj, h = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(obj)); };
    if (req.url.startsWith('/limited/')) return send(429, { error: { message: 'quota exceeded' } }, { 'retry-after': '30' });
    if (req.url === '/oa/v1/models') return send(200, { data: [{ id: 'llama3.1:latest' }, { id: 'nomic-embed-text' }] });
    if (req.url === '/oa/v1/chat/completions') {
      if (j.temperature !== undefined && j.model === 'strict') return send(400, { error: { message: 'Unsupported parameter: temperature' } });
      return send(200, { choices: [{ message: { content: JSON.stringify({ reply: 'hi from ' + j.model, ops: [], seenTemp: j.temperature, extra: j.reasoning_effort }) } }] });
    }
    if (req.url === '/an/v1/models?limit=100') return send(200, { data: [{ id: 'claude-haiku-5-5' }, { id: 'claude-sonnet-5-5' }] });
    if (req.url === '/an/v1/messages') return send(200, { content: [{ type: 'text', text: JSON.stringify({ reply: 'claude ' + j.model, sys: j.system.slice(0, 10), roles: j.messages.map((m) => m.role) }) }] });
    if (req.url.startsWith('/gm/v1beta/models?')) return send(200, { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }, { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }] });
    if (req.url.startsWith('/gm/v1beta/models/') && req.url.endsWith(':generateContent')) return send(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: 'gemini', key: req.headers['x-goog-api-key'], mime: j.generationConfig.responseMimeType, sys: !!j.systemInstruction, roles: j.contents.map((c) => c.role) }) }] } }] });
    send(404, { error: { message: 'no route ' + req.url } });
  });
});
srv.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${srv.address().port}`;
  const msgs = [{ role: 'system', content: 'SYSTEM PROMPT' }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }];
  // adapters
  const g = JSON.parse(await adapters.gemini.chat({ baseUrl: base + '/gm/v1beta', key: 'K1', model: 'gemini-3.5-flash-lite' }, { messages: msgs, json: true }));
  ok(g.key === 'K1' && g.mime === 'application/json' && g.sys && g.roles.join() === 'user,model,user', 'gemini adapter: key header, JSON mode, system + roles');
  ok((await adapters.gemini.models({ baseUrl: base + '/gm/v1beta', key: 'K1' })).join() === 'gemini-3.5-flash-lite', 'gemini models list filters to generateContent');
  const a = JSON.parse(await adapters.anthropic.chat({ baseUrl: base + '/an/v1', key: 'K2', model: 'claude-haiku-5-5' }, { messages: msgs }));
  ok(a.sys === 'SYSTEM PRO' && a.roles.join() === 'user,assistant,user', 'anthropic adapter: system split out, roles kept');
  ok(seen.at(-1).headers['x-api-key'] === 'K2' && seen.at(-1).headers['anthropic-version'], 'anthropic headers');
  const o = JSON.parse(await adapters.openai.chat({ baseUrl: base + '/oa/v1', key: '', model: 'strict', params: { reasoning_effort: 'low' } }, { messages: msgs, json: true }));
  ok(o.seenTemp === undefined && o.extra === 'low', 'openai adapter: retries without temperature; custom params merged');

  // store + chain
  const store = { connections: [] };
  const conns = new AIConnections({ store: () => store, save: () => {} });
  const id1 = conns.upsert({ provider: 'openai-compatible' });
  conns.upsert({ id: id1, baseUrl: base + '/limited/v1', name: 'Limited' });
  const id2 = conns.upsert({ provider: 'openai-compatible' });
  conns.upsert({ id: id2, baseUrl: base + '/oa/v1', name: 'Local' });
  ok(conns.state().connections.map((c) => c.name).join() === 'Limited,Local', 'two connections in order');
  const r = await conns.chat({ messages: msgs, json: true });
  ok(r.used.name === 'Local' && r.fellBack && JSON.parse(r.text).reply === 'hi from llama3.1:latest', 'fallback: 429 → next connection answers, auto-picked model');
  const st = conns.state().connections;
  ok(st[0].status === 'error' && st[0].cooling && st[1].status === 'ready', 'limited one cooling down, local ready');
  const before = seen.length;
  await conns.chat({ messages: msgs, json: true });
  ok(!seen.slice(before).some((s) => s.url.startsWith('/limited/')), 'cooling connection skipped on next call');
  // key handling
  const id3 = conns.upsert({ provider: 'gemini' });
  ok(conns.state().connections.find((c) => c.id === id3).status === 'incomplete', 'gemini without key = incomplete');
  conns.upsert({ id: id3, key: '  AIzaTEST1234  ' });
  const pc = conns.state().connections.find((c) => c.id === id3);
  ok(pc.hasKey && pc.keyHint === '••••1234' && conns.revealKey(id3) === 'AIzaTEST1234' && !JSON.stringify(conns.state()).includes('AIzaTEST'), 'key saved, trimmed, never in public state');
  conns.upsert({ id: id3, provider: 'anthropic' });
  ok(!conns.state().connections.find((c) => c.id === id3).hasKey, 'switching provider clears the key');
  conns.move(id2, -1);
  ok(conns.state().connections[0].name === 'Local', 'reorder');
  const t = await conns.test(id2);
  ok(t.ok && t.model === 'llama3.1:latest', 'test connection ok');
  conns.remove(id1);
  ok(conns.state().connections.length === 2, 'remove');
  // friendly errors
  const bad = new AIConnections({ store: () => ({ connections: [{ id: 'x', provider: 'openai-compatible', name: 'Off', baseUrl: 'http://127.0.0.1:59999/v1', model: 'm', key: null }] }), save: () => {} });
  const tb = await bad.test('x');
  ok(!tb.ok && /Couldn’t connect to 127.0.0.1:59999/.test(tb.error), 'offline server → friendly message: ' + tb.error);
  srv.close();
});
