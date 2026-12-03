#!/usr/bin/env node
'use strict';
/* Runs the test suites: the unit tests, then every end-to-end test in tests/e2e (each one starts the real app
 * with its own throw-away data folder, drives it with Playwright, and prints PASS / FAIL lines).
 *
 *   npm run test:e2e            all of them
 *   npm run test:e2e -- 05 17   just e2e05.js and e2e17.js
 *
 * On Linux they need a display: if `xvfb-run` is installed it's used automatically. On Windows the app windows
 * open on your screen while the tests run — leave the mouse alone until they finish. Screenshots some tests take go
 * to your temp folder (or set SHOTS=/some/folder). */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const here = __dirname;
const only = process.argv.slice(2);
const unit = fs.readdirSync(path.join(here, 'unit')).filter((f) => f.endsWith('.js')).map((f) => path.join('unit', f));
const e2e = fs.readdirSync(path.join(here, 'e2e')).filter((f) => /^e2e\d+\.js$/.test(f)).sort().map((f) => path.join('e2e', f));
const files = [...unit, ...e2e].filter((f) => !only.length || only.some((o) => f.includes(o)));

const hasXvfb = process.platform === 'linux' && !process.env.DISPLAY && spawnSync('which', ['xvfb-run']).status === 0;
let pass = 0, fail = 0;
const failed = [];
for (const f of files) {
  const full = path.join(here, f);
  const cmd = hasXvfb && f.startsWith('e2e') ? 'xvfb-run' : process.execPath;
  const args = hasXvfb && f.startsWith('e2e') ? ['-a', process.execPath, full] : [full];
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 10 * 60 * 1000, env: process.env });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const p = (out.match(/^PASS /gm) || []).length;
  const x = (out.match(/^FAIL /gm) || []).length + (r.status && !/^FAIL /m.test(out) ? 1 : 0);
  pass += p; fail += x;
  console.log(`${x ? '✗' : '✓'} ${f.padEnd(24)} ${String(p).padStart(3)} passed${x ? `, ${x} failed` : ''}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  if (x) { failed.push(f); out.split('\n').filter((l) => /^FAIL |Error/.test(l)).slice(0, 8).forEach((l) => console.log('    ' + l)); }
}
console.log(`\n${pass} passed, ${fail} failed${failed.length ? ` (in ${failed.join(', ')})` : ''}`);
process.exit(fail ? 1 : 0);
