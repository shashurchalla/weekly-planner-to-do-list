// AI memory defaults: a new memory starts with "add my plans to the schedule"; an older one gets it added once;
// clearing the memory afterwards is respected.
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = path.resolve(__dirname, '..', '..');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const launch = (DATA) => _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
const settingsOf = (DATA) => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
(async () => {
  // a brand-new install
  const A = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e19a-'));
  fs.writeFileSync(path.join(A, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true }));
  let app = await launch(A); let win = await app.firstWindow(); await win.waitForSelector('#content .view'); await win.waitForTimeout(800);
  const md = fs.readFileSync(path.join(A, 'ai-memory.md'), 'utf8');
  ok(/## Preferences\n- Add my plans directly to my schedule instead of saving them to memory or my profile/.test(md), 'new install: the memory starts with “add my plans directly to my schedule”');
  await app.close(); await new Promise((r) => setTimeout(r, 400));
  ok(settingsOf(A).memDefaults === 1, '(done once)');

  // an existing memory gets the line added, keeping what was there
  const B = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e19b-'));
  fs.writeFileSync(path.join(B, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true }));
  fs.writeFileSync(path.join(B, 'ai-memory.md'), '# About me\n\n## Health\n- Bad left knee\n');
  app = await launch(B); win = await app.firstWindow(); await win.waitForSelector('#content .view'); await win.waitForTimeout(800);
  const md2 = fs.readFileSync(path.join(B, 'ai-memory.md'), 'utf8');
  ok(/- Bad left knee/.test(md2) && /- Add my plans directly to my schedule/.test(md2), 'existing memory: kept, and the default added');
  // clear it → it stays cleared after a restart
  await win.evaluate(() => api.ai.memory('clear'));
  await app.close(); await new Promise((r) => setTimeout(r, 400));
  app = await launch(B); win = await app.firstWindow(); await win.waitForSelector('#content .view'); await win.waitForTimeout(800);
  ok(!fs.readFileSync(path.join(B, 'ai-memory.md'), 'utf8').trim(), 'clearing the memory is respected (the default doesn’t come back)');
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
