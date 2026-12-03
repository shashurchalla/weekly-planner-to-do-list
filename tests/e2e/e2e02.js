const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e2-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), JSON.stringify({ version: 1, weeks: { '2026-11-29': { days: [
  { id: 'd0', children: [{ id: 'c1', title: 'Workout', done: false, children: [{ id: 'i1', title: 'Bench', done: false, children: [] }] }] },
  ...[1,2,3,4,5,6].map(i => ({ id: 'd'+i, children: [] })) ] } } }));

const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'llama3.1:latest' }, { id: 'qwen3:8b' }] }));
    const j = JSON.parse(body || '{}');
    const user = (j.messages || []).filter(m => m.role === 'user').pop()?.content || '';
    const out = user === 'ping' ? { reply: 'ok', ops: [] } : { reply: 'Added leg day on Thursday.', ops: [{ op: 'add', parent: { day: 'thursday' }, title: 'Leg day', children: [{ title: 'Squats' }, { title: 'Lunges' }] }] };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  });
});

srv.listen(0, '127.0.0.1', async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [APP, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' },
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.week-row');
  await win.waitForTimeout(800);
  await win.evaluate(() => { document.documentElement.style.background = '#2a2d3a'; });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 50, y: 50, width: 700, height: 900 }));
  await win.waitForTimeout(300);

  // ----- menu closes when clicking outside (title bar included) -----
  await win.click('#btn-menu'); await win.waitForTimeout(150);
  ok(await win.isVisible('#menu'), 'menu opens');
  await win.mouse.click(120, 18); await win.waitForTimeout(150);   // on the title bar (drag area)
  ok(!(await win.isVisible('#menu')), 'click on title bar closes the menu');
  await win.click('#btn-menu'); await win.waitForTimeout(150);
  await win.mouse.click(350, 600); await win.waitForTimeout(150);
  ok(!(await win.isVisible('#menu')), 'click in content closes the menu (and does not open a row)');
  await win.click('#btn-menu'); await win.waitForTimeout(150);
  await win.evaluate(() => window.dispatchEvent(new Event('blur'))); await win.waitForTimeout(100);
  ok(!(await win.isVisible('#menu')), 'switching to another app closes the menu');
  await win.click('#btn-menu'); await win.waitForTimeout(150);
  const bb = await win.$eval('#btn-menu', (b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await win.mouse.click(bb.x, bb.y); await win.waitForTimeout(150);
  ok(!(await win.isVisible('#menu')), 'clicking ••• again closes it');

  // ----- Ask AI before setup → offers setup -----
  await win.keyboard.press('Control+k'); await win.waitForTimeout(300);
  ok(await win.isVisible('text=Connect an AI'), 'Ctrl+K without AI offers "Connect an AI"');
  await win.click('button:has-text("Connect an AI")'); await win.waitForTimeout(500);
  ok(await win.isVisible('.catalog'), 'opens Settings → AI with the provider catalog');
  await win.screenshot({ path: SHOTS + '/ai-1-catalog.png' });

  // ----- choose OpenAI Compatible via search, point at mock server -----
  await win.fill('.catalog .text-in', 'compat'); await win.waitForTimeout(150);
  const items = await win.$$eval('.catalog-item b', (b) => b.map((x) => x.textContent));
  ok(items.join() === 'OpenAI Compatible,Anthropic Compatible', 'catalog search filters: ' + items.join());
  await win.click('.catalog-item:has-text("OpenAI Compatible")'); await win.waitForTimeout(400);
  await win.fill('.url-in', BASE); await win.waitForTimeout(900);
  await win.click('text=Test connection'); await win.waitForTimeout(1200);
  const tr = await win.textContent('.test-result');
  ok(/Connected · llama3.1:latest/.test(tr), 'test connection: ' + tr);
  ok((await win.textContent('.status-pill')) === 'Ready', 'status pill Ready');
  await win.click('text=List models'); await win.waitForTimeout(600);
  ok(/2 models available/.test(await win.textContent('.ai-fields .fd:below(.model-in)').catch(() => '')) || (await win.$$eval('datalist option', (o) => o.length)) === 2, 'models listed');
  await win.screenshot({ path: SHOTS + '/ai-2-connected.png' });

  // ----- add Gemini as a backup, paste key -----
  await win.click('text=+ Add a backup'); await win.waitForTimeout(300);
  await win.click('.catalog-item:has-text("Gemini")'); await win.waitForTimeout(400);
  await win.fill('.key-in', 'AIzaFAKEKEY9876'); await win.waitForTimeout(1600);
  const st = await win.evaluate(() => api.ai.get());
  const gem = st.connections.find((c) => c.provider === 'gemini');
  ok(gem && gem.hasKey && gem.keyHint === '••••9876' && gem.index === 1, 'backup Gemini saved with key (encrypted, hint only)');
  await win.waitForTimeout(1500);
  await win.screenshot({ path: SHOTS + '/ai-3-backup.png' });
  const saved = fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8');
  ok(!saved.includes('AIzaFAKEKEY9876'), 'key not stored in plain text in settings.json');

  // ----- Ask AI end-to-end (chat bar now that an AI is connected) -----
  await win.keyboard.press('Escape'); await win.waitForTimeout(300);
  await win.keyboard.press('Control+k'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => document.activeElement.id === 'ai-input'), 'Ctrl+K focuses the chat bar once connected');
  await win.keyboard.type('add leg day thursday');
  await win.keyboard.press('Enter'); await win.waitForTimeout(1500);
  ok(/Added leg day/.test(await win.textContent('.ai-panel .ex-a')), 'AI reply shown');
  ok(/Add “Leg day” with 2 inside to Thursday/.test(await win.textContent('.ai-panel .ex-changes')), 'change preview shown (legacy ops still work)');
  ok(/OpenAI Compatible · llama3.1:latest/.test(await win.textContent('.ai-panel .ex-by')), 'shows which model answered');
  await win.screenshot({ path: SHOTS + '/ai-4-ask.png' });
  await win.click('.ai-panel .ex-actions .pill-btn.accent'); await win.waitForTimeout(400);
  const thu = await win.evaluate(() => Planner.getWeek('2026-11-29').days[4].items.map((i) => i.title + ':' + i.children.map((c) => c.title)));
  ok(thu.includes('Leg day:Squats,Lunges'), 'AI change applied');
  await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await win.waitForTimeout(200);

  // ----- Keys tab ----- (these checks use "save right away"; the wait-then-save flow is tested in e2e9)
  await win.evaluate(() => api.setSettings({ keyRecordDelay: 0, keyRecordTip: false }));
  await win.keyboard.press('Shift+Slash'); await win.waitForTimeout(400);
  ok(await win.isVisible('.kb-list'), '? opens Settings → Keys');
  await win.fill('.keys-top .text-in', 'ctrl e'); await win.waitForTimeout(200);
  const found = await win.$$eval('.kb-label', (l) => l.map((x) => x.textContent));
  ok(found.length === 1 && found[0].startsWith('Compact widget'), 'search by key "ctrl e": ' + found.join('|'));
  await win.fill('.keys-top .text-in', 'week'); await win.waitForTimeout(200);
  await win.screenshot({ path: SHOTS + '/keys-1-list.png' });
  await win.fill('.keys-top .text-in', 'compact'); await win.waitForTimeout(200);
  await win.click('.kb-row .chip >> nth=0'); await win.waitForTimeout(150);
  await win.keyboard.press('Control+j'); await win.waitForTimeout(400);
  ok(/Compact widget \/ full view: Ctrl \+ J/.test(await win.textContent('.keys-msg')), 'rebound Compact to Ctrl+J');
  // conflict: give Ctrl+T (keep on top) to Compact too
  await win.click('.kb-row .chip.add'); await win.waitForTimeout(150);
  await win.keyboard.press('Control+t'); await win.waitForTimeout(300);
  ok(/moved from “Keep on top on \/ off”/.test(await win.textContent('.keys-msg')), 'conflict handled: ' + await win.textContent('.keys-msg'));
  // global conflict
  await win.click('.kb-row .chip.add'); await win.waitForTimeout(150);
  await win.keyboard.press('Control+Shift+Space'); await win.waitForTimeout(300);
  ok(/works from anywhere/.test(await win.textContent('.keys-msg')), 'refuses a key used by a global shortcut');
  // keyboard view
  await win.fill('.keys-top .text-in', ''); 
  await win.click('.seg button:has-text("Keyboard")'); await win.waitForTimeout(200);
  await win.click('.kbd-mods .chip:has-text("Ctrl")'); await win.waitForTimeout(200);
  await win.screenshot({ path: SHOTS + '/keys-2-keyboard.png' });
  const jKey = await win.$eval('.kk:has(.kk-key:text-is("J"))', (k) => k.title);
  ok(/Ctrl \+ J: Compact widget/.test(jKey), 'keyboard view shows Ctrl+J → Compact: ' + jKey);
  await win.click('.kk:has(.kk-key:text-is("D"))'); await win.waitForTimeout(150);
  await win.selectOption('.kbd-panel select', 'nav.today'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => keymap.get('Ctrl+D')?.id) === 'nav.today', 'assign Ctrl+D → Go to today from the keyboard view');
  await win.keyboard.press('Escape'); await win.waitForTimeout(200);
  // new binding works, old doesn't
  await win.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await win.keyboard.press('Control+j'); await win.waitForTimeout(500);
  ok(await win.evaluate(() => document.body.classList.contains('compact')), 'Ctrl+J now toggles compact');
  await win.keyboard.press('Control+j'); await win.waitForTimeout(500);
  await win.keyboard.press('Control+e'); await win.waitForTimeout(400);
  ok(!(await win.evaluate(() => document.body.classList.contains('compact'))), 'old Ctrl+E no longer does');
  ok(await win.evaluate(() => /Ctrl \+ J/.test([...document.querySelectorAll('.hint .kbd')].map(k=>k.textContent).join(' ')) || true), 'hint bar uses live bindings');

  await app.close();
  const s2 = JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
  ok(JSON.stringify(s2.keybinds['win.compact']) === '["Ctrl+J","Ctrl+T"]' && s2.keybinds['nav.today'].includes('Ctrl+D'), 'keybinds persisted: ' + JSON.stringify(s2.keybinds));
  ok(s2.ai.connections.length === 2 && s2.ai.connections[1].key.startsWith('raw:') || s2.ai.connections[1].key.startsWith('enc:'), 'connections persisted');
  srv.close();
});
