// 1.10.1: the AI guide — plays the first time Settings → AI opens; API-key and on-this-PC (Ollama) paths
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e18-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, startupAsked: true, animations: false, tutorialDone: true }));
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message)); win.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::/.test(m.text())) errs.push('console: ' + m.text()); });
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 200, y: 20, width: 760, height: 780 })); await win.waitForTimeout(400);
  const J = (f, a) => win.evaluate(f, a);
  const title = () => J(() => (tour ? document.querySelector('.tour-title').textContent : ''));
  const step = () => J(() => (tour ? tour.i : -1));
  const advanced = async (from, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const s = await step(); if (s !== from) { await win.waitForTimeout(350); return s; } await win.waitForTimeout(80); } return await step(); };
  const conns = () => J(async () => (await api.ai.get()).connections.map((c) => c.provider));

  ok(!(await J(() => !!tour)), 'no tutorial on its own when the app opens (it has been done)');
  await J(() => settingsModal('general')); await win.waitForTimeout(500);
  ok(!(await J(() => !!tour)), 'opening other Settings tabs: no AI guide');
  await win.click('#settings-panel .seg.tabs button:has-text("AI")'); await win.waitForTimeout(900);
  ok(await J(() => !!tour && tour.kind === 'ai') && /Connect an AI/.test(await title()), 'the first time the AI tab opens, the AI guide plays');
  ok((await win.$$('.tour-choice')).length === 2 && /API key/.test(await win.textContent('.tour-choice >> nth=0')) && /On this PC/.test(await win.textContent('.tour-choice >> nth=1')), 'two ways: with an API key, or on this PC (Ollama / LM Studio)');
  ok(!(await win.isVisible('.tour-next')), '(you pick one instead of pressing Next)');
  await win.screenshot({ path: SHOTS + '/r22-ai-intro.png' });
  await win.keyboard.press('Escape'); await win.waitForTimeout(250);
  ok(await J(() => settingsOpen && !!tour), 'Esc doesn’t close Settings in the middle of it');

  /* ===== with an API key ===== */
  await win.click('.tour-choice >> nth=0'); let s = await advanced(0);
  ok(/Find your provider/.test(await title()) && await J(() => { const r = document.querySelector('.tour-ring').getBoundingClientRect(), q = document.querySelector('#settings-panel .catalog .text-in').getBoundingClientRect(); return Math.abs(r.top - (q.top - 6)) < 4; }), 'API key → the spotlight is on the provider search');
  await win.click('#settings-panel .catalog .text-in'); await win.keyboard.type('gem'); await win.waitForTimeout(250);
  ok((await win.$$('#settings-panel .catalog-item')).length === 1, 'you can search right there (“gem” → Gemini)');
  await win.click('.tour-next'); s = await advanced(s);
  ok(/Pick it/.test(await title()), '“Pick it”');
  await win.click('#settings-panel .seg.tabs button:has-text("Look")').catch(() => {}); await win.waitForTimeout(250);
  ok(await J(() => settingsTab === 'ai'), 'other tabs can’t be clicked meanwhile');
  await win.click('#settings-panel .catalog-item:has-text("Gemini")'); s = await advanced(s);
  ok(/Get a key/.test(await title()) && (await conns()).join() === 'gemini', 'clicking Gemini connects it and the guide moves on to “Get a key”');
  ok(await J(() => { const r = document.querySelector('.tour-ring').getBoundingClientRect(); const b = [...document.querySelectorAll('#settings-panel .key-row .pill-btn')].find((x) => x.textContent === 'Get a key').getBoundingClientRect(); return Math.abs(r.left - (b.left - 6)) < 4; }), 'the spotlight is on “Get a key”');
  ok(/Gemini/.test(await win.textContent('.tour-body')), '…and it names the provider you picked');
  await win.screenshot({ path: SHOTS + '/r22-get-key.png' });
  await win.click('.tour-next'); s = await advanced(s);
  ok(/Paste it/.test(await title()), '“Paste it here”');
  await win.click('#settings-panel .key-in'); await win.keyboard.type('AIzaFAKEKEY-for-the-guide-1234'); s = await advanced(s, 5000);
  ok(/model/i.test(await title()), 'pasting a key saves it and the guide moves on');
  await win.screenshot({ path: SHOTS + '/r22-model.png' });
  await win.click('.tour-next'); s = await advanced(s);
  ok(/Test it/.test(await title()) && await J(() => !!document.querySelector('#settings-panel .test-row')), '“Test it” points at Test connection');
  await win.click('.tour-next'); s = await advanced(s);
  ok(/connected/.test(await title()) && /chat bar/.test(await win.textContent('.tour-body')), 'the end: how to use it (chat bar, Review/Auto, backups, memory)');
  await win.screenshot({ path: SHOTS + '/r22-done.png' });
  await win.click('.tour-next'); await win.waitForTimeout(700);
  ok(!(await J(() => !!tour)) && await J(() => settingsOpen), 'Done → the guide closes, Settings stays open');
  await win.waitForTimeout(500);
  ok(saved().aiTourDone === true, 'it won’t play by itself again');
  await J(() => closeSettings()); await win.waitForTimeout(200);
  await J(() => settingsModal('ai')); await win.waitForTimeout(900);
  ok(!(await J(() => !!tour)), 'next time you open the AI tab: no guide');

  /* ===== on this PC (Ollama) — from “Show me how”; your main AI isn't touched ===== */
  ok(await win.isVisible('#settings-panel .ai-how'), '“Show me how” at the top of the AI tab');
  await win.click('#settings-panel .ai-how'); await win.waitForTimeout(400);
  ok(await J(() => !!tour && tour.kind === 'ai'), '…plays it again');
  await win.click('.tour-choice >> nth=1'); s = await advanced(0);
  ok(/Ollama/.test(await title()) && /ollama pull/.test(await win.textContent('.tour-cmd code')), 'On this PC → how to get Ollama, with the command to run');
  await win.click('.tc-copy'); await win.waitForTimeout(150);
  ok(/Copied/.test(await win.textContent('.tc-copy')), 'the command can be copied');
  await win.screenshot({ path: SHOTS + '/r22-ollama-install.png' });
  await win.click('.tour-next'); s = await advanced(s); await win.waitForTimeout(400);
  ok(/Pick Ollama/.test(await title()) && /New backup/.test(await win.textContent('#settings-panel .section-label')), 'pick Ollama — added as a backup, since you already have an AI');
  ok(await J(() => { const r = document.querySelector('.tour-ring').getBoundingClientRect(); const o = [...document.querySelectorAll('#settings-panel .catalog-item')].find((b) => /Ollama/.test(b.textContent)).getBoundingClientRect(); return Math.abs(r.top - (o.top - 6)) < 4; }), 'the spotlight is on Ollama');
  await win.click('#settings-panel .catalog-item:has-text("Ollama")'); s = await advanced(s);
  ok(/No key needed/.test(await title()), 'no key for a local AI');
  ok(JSON.stringify(await conns()) === JSON.stringify(['gemini', 'ollama']), 'Gemini is still your main AI; Ollama is the backup');
  await win.click('.tour-next'); s = await advanced(s);
  ok(/address/.test(await title()) && await J(() => document.querySelector('#settings-panel .url-in').value.includes('11434')), 'its address on this PC (already filled in)');
  await win.click('.tour-next'); s = await advanced(s);
  ok(/model/i.test(await title()) && /List models/.test(await win.textContent('.tour-body')), 'pick the model you downloaded');
  await win.click('.tour-next'); s = await advanced(s); await win.click('.tour-next'); s = await advanced(s);
  await win.click('.tour-next'); await win.waitForTimeout(600);
  ok(!(await J(() => !!tour)), 'finished');

  /* ===== Skip ===== */
  await win.click('#settings-panel .ai-how'); await win.waitForTimeout(400);
  await win.click('.tour-skip'); await win.waitForTimeout(600);
  ok(!(await J(() => !!tour)) && await J(() => settingsOpen), 'Skip closes the guide (Settings stays)');

  /* ===== in the separate Settings window ===== */
  await J(() => closeSettings()); await J(async () => { await api.setSettings({ aiTourDone: false }); });
  const wp = app.waitForEvent('window');
  await J(() => api.settingsWin.open({ tab: 'ai', x: 40, y: 40, width: 560, height: 720 }));
  const sw = await wp; await sw.waitForSelector('#settings-panel .ai-head'); await sw.waitForTimeout(1000);
  ok(await sw.evaluate(() => !!tour && tour.kind === 'ai') && await sw.isVisible('.tour-card'), 'it plays in the Settings window too');
  await sw.screenshot({ path: SHOTS + '/r22-window.png' });
  await sw.click('.tour-skip'); await sw.waitForTimeout(600);
  ok(!(await sw.evaluate(() => !!tour)), 'and can be skipped there');
  const c2 = new Promise((r) => sw.on('close', r)); await sw.click('#settings-panel .sp-close'); await c2;

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
