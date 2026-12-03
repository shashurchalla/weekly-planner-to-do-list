const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e5-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
const prompts = [];
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    const j = JSON.parse(body || '{}');
    prompts.push(j.messages[0].content);
    const user = (j.messages || []).filter((m) => m.role === 'user').pop()?.content || '';
    const out = /achilles/i.test(user)
      ? { reply: 'Built beginner workouts that go easy on your left Achilles.', ops: [{ add: ['Isometric calf hold 3x30s', 'Glute bridge 3x12'], to: 'Workout', days: 'mon,wed,fri' }], remember: ['Health: Achilles tendinitis in left leg', 'Fitness: Beginner', 'Preferences: Wants detailed workouts with sets, reps and variations'] }
      : /water/.test(user) ? { reply: 'Added water.', ops: [{ add: 'Drink 2 L water', to: 'Hydration', days: 'all' }] }
      : { reply: 'Okay.', ops: [] };
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] })), 400);
  });
});
async function launch() {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  await win.waitForSelector('#content .view'); await win.waitForTimeout(600);
  return { app, win };
}
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  let { app, win } = await launch();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 40, width: 640, height: 820 }));
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });

  // ----- title bar -----
  const order = await win.$$eval('.tb-buttons > *', (b) => b.map((x) => x.id));
  ok(order.join() === 'btn-menu,btn-settings,btn-min,btn-max,btn-close', 'settings button right after ••• : ' + order.join());
  const dots = await win.$$eval('#btn-menu circle', (c) => c.map((x) => x.getBoundingClientRect().left));
  ok(dots.length === 3 && Math.abs((dots[1] - dots[0]) - (dots[2] - dots[1])) < 0.01, 'three evenly spaced dots: ' + dots.map((d) => d.toFixed(2)).join(', '));
  await win.click('#btn-settings'); await win.waitForTimeout(400);
  ok(await win.isVisible('#settings-panel'), 'gear opens Settings');
  await win.keyboard.press('Escape'); await win.waitForTimeout(200);
  await win.screenshot({ path: SHOTS + '/r6-titlebar.png', clip: { x: 380, y: 0, width: 260, height: 44 } });

  // ----- connect, memory request -----
  await win.evaluate(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await win.waitForTimeout(200);
  await win.fill('#ai-input', 'I want detailed beginner workouts, I have achilles tendinitis in my left leg');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(150);
  const spin = await win.evaluate(() => { const g = document.querySelector('.cc-glyph'); const cs = getComputedStyle(g); return { color: cs.color, anim: cs.animationName, svg: !!g.querySelector('svg') }; });
  ok(spin.color === 'rgb(255, 255, 255)' && spin.anim === 'sparkle' && spin.svg, 'spinner is our own white sparkle: ' + JSON.stringify(spin));
  await win.screenshot({ path: SHOTS + '/r6-spinner.png', clip: { x: 0, y: 60, width: 640, height: 200 } });
  await win.waitForTimeout(2200);
  const memText = await win.textContent('.ex-mem').catch(() => '');
  ok(/Remembered: Achilles tendinitis in left leg/.test(memText), 'reply shows what the AI remembered');
  const md = fs.readFileSync(path.join(DATA, 'ai-memory.md'), 'utf8');
  ok(/## Health\n- Achilles tendinitis in left leg/.test(md) && /## Fitness\n- Beginner/.test(md), 'ai-memory.md written with sections');
  await win.screenshot({ path: SHOTS + '/r6-memory-reply.png' });

  // ----- Review: pending stays open; Apply then auto-closes -----
  await win.waitForTimeout(5000);
  ok(await win.isVisible('#ai-panel'), 'Review mode: waits for Apply (does not close by itself)');
  await win.click('#ai-panel .ex-actions .pill-btn.accent');
  await win.mouse.move(600, 790); await win.waitForTimeout(3000);
  ok(!(await win.isVisible('#ai-panel')), 'after Apply it closes by itself');
  ok(/AI: 1 change applied/.test(await win.textContent('#toast')) && await win.isVisible('#toast button'), 'Undo handed to a toast');

  // ----- next prompt includes memory -----
  await win.click('#ai-mode'); await win.waitForTimeout(200); // Auto
  await win.fill('#ai-input', 'add water'); await win.keyboard.press('Enter');
  await win.waitForTimeout(1200);
  ok(/What you remember about the user:[\s\S]*## Health\n- Achilles/.test(prompts.at(-1)), 'memory is sent with the next request');
  ok(/What you remember about the user:\n## Preferences\n- Add my plans directly to my schedule/.test(prompts.at(-1)), 'memory starts with the default: add plans to the schedule, not to memory');
  ok(/Plans never go into memory/.test(prompts.at(-1)), 'and the AI is told plans go into the plan');
  ok(await win.isVisible('#ai-panel'), 'Auto: shows the result first…');
  // hover pauses
  const pb = await win.$eval('#ai-panel', (p) => { const r = p.getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20 }; });
  for (let i = 0; i < 14; i++) { await win.mouse.move(pb.x + (i % 2) * 30, pb.y + (i % 3) * 5); await win.waitForTimeout(400); }
  ok(await win.isVisible('#ai-panel'), '…stays open while you move the mouse over it…');
  await win.mouse.move(600, 790); await win.waitForTimeout(2200);
  ok(!(await win.isVisible('#ai-panel')), '…then closes by itself');

  // ----- memory editor in Settings → AI -----
  await win.evaluate(() => { aiMemoryOpen = true; settingsModal('ai'); }); await win.waitForTimeout(700);
  await win.evaluate(() => document.querySelector('.mem-ta').scrollIntoView());
  ok(/(4 facts)/.test(await win.textContent('.disc.mem-details > .disc-sum')), 'Settings → AI → memory shows 4 facts (3 learned + the default one)');
  await win.screenshot({ path: SHOTS + '/r6-memory-settings.png' });
  await win.click('.mem-ta'); await win.keyboard.press('Control+End'); await win.keyboard.type('\n\n## Diet\n- Vegetarian');
  await win.waitForTimeout(1000);
  ok(/- Vegetarian/.test(fs.readFileSync(path.join(DATA, 'ai-memory.md'), 'utf8')), 'edits save to ai-memory.md');
  // turn memory off → not sent
  await win.evaluate(() => api.setSettings({ aiMemory: false }));
  await win.keyboard.press('Escape'); await win.waitForTimeout(300);
  await win.fill('#ai-input', 'hello'); await win.keyboard.press('Enter'); await win.waitForTimeout(1200);
  ok(!/remember/i.test(prompts.at(-1)), 'memory off → nothing about memory in the prompt');
  await win.evaluate(() => api.setSettings({ aiMemory: true }));
  const hist = await win.evaluate(() => api.ai.history('list'));
  ok(hist.some((h) => (h.memory || []).some((m) => /Achilles/.test(m))), 'chat history records memory updates');

  // ----- stays on the same screen when you click away -----
  await win.evaluate(() => showPath('thu'));
  await win.waitForTimeout(300);
  const send = (v) => app.evaluate(({ BrowserWindow }, v) => BrowserWindow.getAllWindows()[0].webContents.send('win:focus', v), v);
  await send(false); await win.waitForTimeout(100); await send(true); await win.waitForTimeout(300);
  ok(await win.evaluate(() => curWeek().days.indexOf(resolve().nodes[0])) === 4, 'clicking away and back keeps Thursday open');
  await win.evaluate(() => api.cmd('compact')); await win.waitForTimeout(500);
  ok(await win.evaluate(() => curWeek().days.indexOf(resolve().nodes[0])) === 4, 'switching to the widget keeps Thursday too');
  await win.evaluate(() => api.cmd('compact')); await win.waitForTimeout(500);
  await win.evaluate(() => { settings.jumpToToday = true; return api.setSettings({ jumpToToday: true }); });
  await send(false); await win.waitForTimeout(100); await send(true); await win.waitForTimeout(300);
  ok(await win.evaluate(() => curWeek().days.indexOf(resolve().nodes[0])) === new Date().getDay(), 'with "Jump to today" on, coming back shows today');
  await win.evaluate(() => { settings.jumpToToday = false; return api.setSettings({ jumpToToday: false }); });
  await win.evaluate(() => showPath('fri/Study session')); await win.waitForTimeout(300);
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();

  // ----- reopens where you left off -----
  ({ app, win } = await launch());
  const v = await win.evaluate(() => [curWeek().days.indexOf(resolve().nodes[0]), resolve().nodes.at(-1)?.title]);
  ok(v[0] === 5 && v[1] === 'Study session', 'relaunch opens the screen you left: ' + JSON.stringify(v));
  await app.close();
  srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
