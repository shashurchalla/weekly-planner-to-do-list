'use strict';
/* Weekly Plan — renderer
 * Data model:
 *   db.weeks[YYYY-MM-DD of Sunday] = { days: [Node x7] }
 *   Node = { id, title, done, children: Node[] }   (day nodes have no title)
 * A view shows one "container": the week (children = days) or any node.
 * Its children render as headings, grandchildren as rows beneath them.
 *
 * Planner (below) is the public data API: the UI, plugins and the AI assistant all
 * change data through ops ({op:'add'|'update'|'remove'|'move'|'clear'|'copyWeek'}).
 */

const api = window.native || makeBrowserApi();
// The same page runs the app ("main") and the popped-out Settings window ("settings").
const HASH_VIEW = /^#settings(?:\/([\w-]+))?/.exec(location.hash || '');
const VIEW = HASH_VIEW ? 'settings' : (new URLSearchParams(location.search).get('view') || 'main');
const IS_SETTINGS_WIN = VIEW === 'settings';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MON_L = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const $ = (s) => document.querySelector(s);
const headEl = $('#head');
const tbLeft = $('#tb-left');
const content = $('#content');
const pageEl = $('#page');
/** What scrolls right now: the plan, or (in a short window) the whole page */
const scroller = () => (document.body.classList.contains('page-scroll') ? pageEl : content);
const hintEl = $('#hint');
const menuEl = $('#menu');
const modalEl = $('#modal');
const toastEl = $('#toast');
const scrimEl = $('#scrim');
/** The AI bar docked in the title bar (see "AI bar ⇄ title bar") */
const dock = { on: false, anim: 0, collapse: 0, barH: 0, cur: null, lastSt: 0, pendingUp: false, recheck: false, flyingTo: null };

let db = { version: 2, weeks: {}, series: {} };
let settings = null;      // full settings snapshot (for the settings modal)
let pluginsInfo = { plugins: [], commands: [], providers: [], dir: '' };

const nav = { weekKey: keyOf(startOfWeek(new Date())), path: [] };
const lastChild = {};     // containerKey -> child id last visited (so Shift+→ returns there)
const lastItemOf = {};    // head id -> item id last selected (so → returns there)
let selId = null;
let rows = [];            // [{id, el, kind:'head'|'item', group, depth}]
let editing = null;       // {id, isNew}
let lastViewKey = '';
let undoStack = [];
let redoStack = [];
const winState = {
  alwaysOnTop: true, fullscreen: false, compact: false, clickThrough: false, ctxFade: false,
  glass: 'frosted', bgOpacity: 0.5, inactiveOpacity: 0.7, clickThroughOpacity: 0.45,
  minSize: { width: 320, height: 240 }, hotkey: 'Control+Shift+Space', clickThroughHotkey: 'Control+Alt+Space',
  displays: 1, layouts: [null, null, null, null],
};

/* ================= colours & text size (Settings → Look) =================
 * Everything colourful in styles.css reads a few "r, g, b" variables (--acc, --tint, --fg, --kind-*, …).
 * Here we work those out from the six colours you can pick, plus --fs for the text size. */
const THEME_DEFAULTS = { accent: '#aab2ff', tint: '#1a1c2a', text: '#ffffff', temp: '#ffc86e', repeat: '#78c8ff', remind: '#ff8cc8' };
const THEME_ROWS = [
  ['accent', 'Accent', 'Selection, focus rings, the check mark, highlights.'],
  ['tint', 'Glass tint', 'The colour of the glass behind everything.'],
  ['text', 'Text', 'The colour of all the writing.'],
  ['temp', 'Temporary', 'Tint for “this week only” items.'],
  ['repeat', 'Repeating', 'Tint for items that come back every week.'],
  ['remind', 'Reminder', 'Tint for reminders.'],
];
const COLOR_PRESETS = ['#aab2ff', '#7cc4ff', '#6fe3c8', '#9be36f', '#ffd36f', '#ffa66f', '#ff7d9c', '#d48bff', '#ffffff', '#1a1c2a', '#24323f', '#3a2440'];
function hexToRgb(h) { const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim()); if (!m) return null; const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(c) { return '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join(''); }
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, Math.min(1, s), l];
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
function rgbToHsv([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const h = !d ? 0 : mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx];
}
function hsvToRgb(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
const mixRgb = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const tripOf = (c) => c.map((v) => Math.round(Math.max(0, Math.min(255, v)))).join(', ');
/** Your colours, with defaults filled in. */
function themeOf(st) {
  const t = (st && st.theme) || {};
  const o = { ...THEME_DEFAULTS };
  for (const k of Object.keys(THEME_DEFAULTS)) if (hexToRgb(t[k])) o[k] = t[k].toLowerCase();
  return o;
}
/** The CSS variables for a theme. */
function themeVars(t, fontScale = 1) {
  const acc = hexToRgb(t.accent), tint = hexToRgb(t.tint), fg = hexToRgb(t.text);
  const [ah, as, al] = rgbToHsl(acc);
  const v = {
    '--acc': tripOf(acc),
    '--acc-hi': tripOf(hslToRgb(ah, as, Math.min(0.95, al + 0.06))),
    '--acc-lo': tripOf(hslToRgb(ah, as * 0.84, Math.max(0.05, al - 0.07))),
    '--fg': tripOf(fg),
    '--fg2': tripOf(mixRgb(fg, acc, 0.235)),
    '--tint': tripOf(tint),
    '--tint-lo': tripOf(mixRgb(tint, [0, 0, 0], 0.46)),
    '--tint-mid': tripOf(mixRgb(tint, [0, 0, 0], 0.21)),
    '--tint-hi': tripOf(mixRgb(tint, [255, 255, 255], 0.035)),
    '--tint-hi2': tripOf(mixRgb(tint, [255, 255, 255], 0.06)),
    '--tint-solid': tripOf(mixRgb(tint, [0, 0, 0], 0.12)),
    '--kind-temp': tripOf(hexToRgb(t.temp)),
    '--kind-repeat': tripOf(hexToRgb(t.repeat)),
    '--kind-remind': tripOf(hexToRgb(t.remind)),
    '--fs': String(Math.min(1.5, Math.max(0.8, Number(fontScale) || 1))),
  };
  // Solid glass's soft colour washes follow the tint's hue (the defaults are exactly the original ones)
  if (t.tint === THEME_DEFAULTS.tint) Object.assign(v, { '--blob-1': '70, 82, 150', '--blob-2': '43, 90, 99', '--blob-3': '90, 63, 120' });
  else {
    const [th, ts, tl] = rgbToHsl(tint);
    const sf = Math.min(1.6, ts / 0.24);
    v['--blob-1'] = tripOf(hslToRgb(th, 0.36 * sf, Math.min(0.9, tl + 0.30)));
    v['--blob-2'] = tripOf(hslToRgb(th - 42, 0.39 * sf, Math.min(0.9, tl + 0.15)));
    v['--blob-3'] = tripOf(hslToRgb(th + 36, 0.31 * sf, Math.min(0.9, tl + 0.23)));
  }
  return v;
}
function applyThemeVars(vars) {
  const r = document.documentElement.style;
  for (const [k, val] of Object.entries(vars || {})) if (/^--[a-z0-9-]+$/.test(k) && typeof val === 'string' && /^[0-9., ]+$/.test(val)) r.setProperty(k, val);
}
/** Apply the colours and text size from settings (and remember them, so the next start doesn't flash the defaults). */
function applyTheme() {
  const vars = themeVars(themeOf(settings), settings && settings.fontScale);
  applyThemeVars(vars);
  try { localStorage.setItem('wp-theme', JSON.stringify(vars)); } catch (_) {}
}
try { applyThemeVars(JSON.parse(localStorage.getItem('wp-theme') || 'null')); } catch (_) {}

/* ================= utilities ================= */
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function pad(n) { return String(n).padStart(2, '0'); }
function keyOf(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function dateOfKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(d, n) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
function startOfWeek(d) { return addDays(d, -d.getDay()); }
function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
function fmtTime(d) { let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${pad(d.getMinutes())} ${ap}`; }
function fmtRange(key) {
  const a = dateOfKey(key), b = addDays(a, 6);
  if (a.getFullYear() !== b.getFullYear()) return `${MON_S[a.getMonth()]} ${a.getDate()}, ${a.getFullYear()} – ${MON_S[b.getMonth()]} ${b.getDate()}, ${b.getFullYear()}`;
  return `${MON_S[a.getMonth()]} ${a.getDate()} – ${MON_S[b.getMonth()]} ${b.getDate()}, ${b.getFullYear()}`;
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
/** A text box that wraps onto more lines as you type (instead of scrolling sideways), but stays one line of text:
 *  Enter never adds a line break and pasted line breaks become spaces. Grows up to maxLines, then scrolls. */
const wrapRO = new ResizeObserver((entries) => {
  for (const e of entries) {
    const ta = e.target;
    if (!ta.isConnected) { wrapRO.unobserve(ta); continue; }
    const w = Math.round(e.contentRect.width);
    if (ta._wrapW !== w) { ta._wrapW = w; fitWrap(ta); }
  }
});
function wrapInput(cls, maxLines = 8) {
  const ta = el('textarea', (cls ? cls + ' ' : '') + 'wrap-in');
  ta.rows = 1;
  ta.dataset.maxLines = String(maxLines);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) e.preventDefault(); });
  ta.addEventListener('input', () => {
    if (/[\r\n]/.test(ta.value)) { const p = ta.selectionStart; ta.value = ta.value.replace(/\r?\n/g, ' '); ta.setSelectionRange(p, p); }
    fitWrap(ta);
  });
  wrapRO.observe(ta);
  return ta;
}
function fitWrap(ta) {
  if (!ta || !ta.isConnected) return;
  const cs = getComputedStyle(ta);
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
  const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const bord = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  const keep = ta.scrollTop;
  ta.style.height = '0px';
  const need = ta.scrollHeight;
  const max = lh * (Number(ta.dataset.maxLines) || 8) + pad;
  ta.style.height = `${Math.ceil(Math.min(need, max) + bord)}px`;
  ta.style.overflowY = need > max + 1 ? 'auto' : 'hidden';
  ta.scrollTop = keep;
}
/** Suggestions under a wrapping text box, taken from a <datalist> (a textarea can't use one by itself). */
function suggestFrom(ta, getList) {
  let box = null, items = [], hi = -1;
  const close = () => { if (box) { box.remove(); box = null; } hi = -1; };
  const pick = (v) => { ta.value = v; fitWrap(ta); ta.dispatchEvent(new Event('input', { bubbles: true })); close(); };
  const open = () => {
    const dl = getList();
    const q = ta.value.trim().toLowerCase();
    const all = dl ? [...dl.options].map((o) => o.value).filter(Boolean) : [];
    items = all.filter((v) => !q || v.toLowerCase().includes(q)).slice(0, 8);
    if (!items.length || (items.length === 1 && items[0] === ta.value) || document.activeElement !== ta) { close(); return; }
    if (!box) { box = el('div', 'suggest glass-pop app-glass'); document.body.appendChild(box); }
    box.replaceChildren(...items.map((v, i) => {
      const b = el('button', 'mi' + (i === hi ? ' on' : ''), v);
      b.addEventListener('mousedown', (e) => { e.preventDefault(); pick(v); });
      return b;
    }));
    const r = ta.getBoundingClientRect();
    box.style.left = `${r.left}px`;
    box.style.width = `${r.width}px`;
    const below = r.bottom + 4;
    box.style.top = `${below + box.offsetHeight > innerHeight - 6 ? Math.max(6, r.top - 4 - box.offsetHeight) : below}px`;
  };
  ta.addEventListener('focus', open);
  ta.addEventListener('input', () => { hi = -1; open(); });
  ta.addEventListener('blur', () => setTimeout(close, 0));
  ta.addEventListener('keydown', (e) => {
    if (!box) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; open(); }
    else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); pick(items[hi]); }
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
}
function newNode(title = '') { return { id: uid(), title, done: false, children: [] }; }
const isValidDateKey = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k) && !Number.isNaN(dateOfKey(k).getTime());

/* ================= archetypes: normal · temporary · repeating · reminder =================
 * Every category / task has a type ("kind"):
 *   normal  – what it always was
 *   temp    – this week only: never copied into another week (or day)
 *   repeat  – shows up on the same day every week. Del removes this week's copy only; Shift+Del removes it everywhere
 *   remind  – a temporary task with a time ("at", HH:MM): Windows notifies you then
 * Repeating items are kept as a "series" (db.series[sid]): what it looks like and where it lives. Each week gets
 * its own copy (an "instance", node.sid = sid) when the week is first shown, so it can be ticked off per week. */
const KINDS = ['normal', 'temp', 'repeat', 'remind'];
const KIND_INFO = {
  normal: { name: 'Normal', chip: 'Normal', tip: 'Normal' , more: 'stays put and is copied with the week' },
  temp: { name: 'Temporary', chip: 'This week', tip: 'Temporary', more: 'only this week — never copied to another week' },
  repeat: { name: 'Repeating', chip: 'Weekly', tip: 'Repeats weekly', more: 'on this day every week · Del removes this week’s, Shift+Del every week’s' },
  remind: { name: 'Reminder', chip: 'Reminder', tip: 'Reminder', more: 'this week only, with a Windows notification at its time' },
};
const kindOf = (n) => (n && KINDS.includes(n.kind) ? n.kind : 'normal');
const isTransientKind = (k) => k === 'temp' || k === 'remind';
const validAt = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
/** "9", "9:30", "9:30pm", "21:05", "930" → "HH:MM" (24 h) or null */
function parseTime(input) {
  const s = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/\./g, ':');
  const m = /^(\d{1,2})(?::?(\d{2}))?(a|am|p|pm)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] || 0);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3][0] === 'p' ? 12 : 0); }
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}
function fmtAt(at) { if (!validAt(at)) return ''; const [h, m] = at.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`; }
function kindLabel(n) { const k = kindOf(n); return k === 'remind' ? (fmtAt(n.at) || 'Reminder') : KIND_INFO[k].chip; }

/** A plain copy (new ids, not done). Keeps the type; a copied repeating item starts its own series. */
function cloneNode(n) {
  const c = { id: uid(), title: n.title, done: false, children: n.children.map(cloneNode) };
  const k = kindOf(n);
  if (k !== 'normal') c.kind = k;
  if (k === 'remind' && validAt(n.at)) c.at = n.at;
  return c;
}
/** Copy for "copy last week / day": temporary items and reminders stay behind; repeating ones are left to
 *  their series (skipRepeat) so they aren't doubled. Returns null for something that isn't copied. */
function copyClone(n, skipRepeat = true) {
  const k = kindOf(n);
  if (isTransientKind(k)) return null;
  if (skipRepeat && (k === 'repeat' || n.sid)) return null;
  const c = { id: uid(), title: n.title, done: false, children: n.children.map((x) => copyClone(x, skipRepeat)).filter(Boolean) };
  if (k === 'repeat') c.kind = 'repeat';
  return c;
}
const copyList = (list, skipRepeat = true) => list.map((n) => copyClone(n, skipRepeat)).filter(Boolean);
/** When a day's contents are replaced (copy last week / day), keep that day's own repeating items where they were. */
function withRepeatsKept(oldChildren, fresh) {
  const day = { children: fresh };
  const keep = [];
  const walk = (list, path) => list.forEach((n) => { if (n.sid) keep.push({ n, path }); else walk(n.children, path.concat(n.title)); });
  walk(oldChildren, []);
  for (const { n, path } of keep) {
    let p = day;
    for (const t of path) { let c = p.children.find((x) => normTitle(x.title) === normTitle(t)); if (!c) { c = newNode(t); p.children.push(c); } p = c; }
    p.children.push(n);
  }
  return day.children;
}

/* ----- repeating series ----- */
function tplOf(n) { return { title: n.title, children: n.children.filter((c) => !isTransientKind(kindOf(c))).map(tplOf) }; }
// short fingerprint of how a repeating item looks + where it lives; each weekly copy remembers the one it had
// (node.rs), so only a copy that was actually edited since then counts as a change
function hashStr(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
const sigOf = (tpl, day, path) => hashStr(JSON.stringify([tpl, day, path]));
function fromTpl(t) { return { id: uid(), title: t.title, done: false, children: (t.children || []).map(fromTpl) }; }
/** Rebuild an instance from the template, keeping what still matches (ids, ticks) and its temporary extras. */
function mergeTpl(old, t) {
  const n = { id: old ? old.id : uid(), title: t.title, done: old ? !!old.done : false, children: [] };
  const used = new Set();
  for (const ct of t.children || []) {
    const m = old && old.children.find((c) => !used.has(c) && !isTransientKind(kindOf(c)) && normTitle(c.title) === normTitle(ct.title));
    if (m) used.add(m);
    n.children.push(mergeTpl(m || null, ct));
  }
  if (old) for (const c of old.children) if (isTransientKind(kindOf(c))) n.children.push(c);
  return n;
}
/** Every node in a week, with where it sits: [{node, list, index, day, path (titles under the day), underRepeat}] */
function walkWeek(wk, fn) {
  wk.days.forEach((d, di) => {
    const go = (list, path, under) => {
      list.slice().forEach((node) => {
        const index = list.indexOf(node);
        fn({ node, list, index, day: di, path, underRepeat: under });
        if (list.includes(node)) go(node.children, path.concat(node.title), under || kindOf(node) === 'repeat');
      });
    };
    go(d.children, [], false);
  });
}
function findSid(wk, sid) { let hit = null; walkWeek(wk, (x) => { if (!hit && x.node.sid === sid) hit = x; }); return hit; }
function placeFor(wk, s) {
  let node = wk.days[s.day];
  for (const t of s.path) {
    let c = node.children.find((x) => normTitle(x.title) === normTitle(t));
    if (!c) { c = newNode(t); node.children.push(c); }
    node = c;
  }
  return node;
}
/** Put this week's copy of every repeating series into week `key` (if it isn't there and wasn't removed). */
function materializeInto(weeks, key, record) {
  const S = db.series || {};
  const wk = weeks[key];
  if (!wk) return false;
  let changed = false;
  const have = new Set();
  walkWeek(wk, (x) => { if (x.node.sid) have.add(x.node.sid); });
  for (const [sid, s] of Object.entries(S)) {
    if (have.has(sid) || key < s.start || (s.end && key > s.end) || s.skip.includes(key)) continue;
    const parent = placeFor(wk, s);
    const n = fromTpl(s.tpl);
    n.kind = 'repeat'; n.sid = sid; n.rs = s.sig;
    parent.children.splice(Math.min(s.pos ?? parent.children.length, parent.children.length), 0, n);
    if (record && !s.seen.includes(key)) s.seen.push(key);
    changed = true;
  }
  return changed;
}
function removeSidEverywhere(sid, fromKey) { // fromKey: only weeks after it
  for (const k of Object.keys(db.weeks)) {
    if (fromKey && k <= fromKey) continue;
    walkWeek(db.weeks[k], (x) => { if (x.node.sid === sid) x.list.splice(x.list.indexOf(x.node), 1); });
  }
}
/** Keep series and their weekly copies in step with whatever changed (UI, AI, plugins, undo…). Runs on every save. */
function reconcileSeries() {
  const S = db.series || (db.series = {});
  const keys = Object.keys(db.weeks).sort();
  const found = {};
  const stop = (sid, key) => { // no longer repeating from week `key` on
    removeSidEverywhere(sid, key);
    for (const k of Object.keys(db.weeks)) if (k <= key) walkWeek(db.weeks[k], (x) => { if (x.node.sid === sid) { delete x.node.sid; delete x.node.rs; } });
    delete S[sid];
  };
  for (const key of keys) {
    walkWeek(db.weeks[key], (x) => {
      const n = x.node;
      if (n.sid) {
        if (!S[n.sid]) { delete n.sid; }
        else if (kindOf(n) !== 'repeat' || x.underRepeat) { const sid = n.sid; if (x.underRepeat) delete n.kind; stop(sid, key); return; }
        else { (found[n.sid] = found[n.sid] || []).push({ key, ...x }); if (!S[n.sid].seen.includes(key)) S[n.sid].seen.push(key); return; }
      }
      if (kindOf(n) === 'repeat' && !n.sid) {
        if (x.underRepeat) { delete n.kind; return; } // already repeats with its category
        const sid = 's' + uid();
        const tpl = tplOf(n);
        S[sid] = { start: key, end: null, skip: [], seen: [key], day: x.day, path: x.path, pos: x.index, tpl, sig: sigOf(tpl, x.day, x.path) };
        n.sid = sid; n.rs = S[sid].sig;
        (found[sid] = found[sid] || []).push({ key, ...x });
      }
    });
  }
  for (const [sid, s] of Object.entries(S)) {
    // removed from a week it was in → stays removed there
    for (const k of s.seen) if (db.weeks[k] && k >= s.start && !s.skip.includes(k) && !(found[sid] || []).some((f) => f.key === k)) s.skip.push(k);
    // edited (renamed, items added, moved…) → that's how it looks from that week on
    for (const inst of (found[sid] || []).sort((a, b) => (a.key < b.key ? -1 : 1))) {
      const tpl = tplOf(inst.node);
      const sig = sigOf(tpl, inst.day, inst.path);
      if (!inst.node.rs) inst.node.rs = sig;
      if (sig === inst.node.rs) { if (inst.index !== s.pos && inst.key === nav.weekKey && sig === s.sig) s.pos = inst.index; continue; }
      // this week's copy was edited: that's the series from this week on
      inst.node.rs = sig;
      const moved = inst.day !== s.day || JSON.stringify(inst.path) !== JSON.stringify(s.path);
      Object.assign(s, { tpl, sig, day: inst.day, path: inst.path, pos: inst.index });
      for (const later of found[sid].filter((f) => f.key > inst.key)) {
        const fresh = mergeTpl(later.node, tpl);
        Object.assign(fresh, { kind: 'repeat', sid, rs: sig });
        const at = later.list.indexOf(later.node);
        if (at < 0) continue;
        if (moved) { later.list.splice(at, 1); const p = placeFor(db.weeks[later.key], s); p.children.splice(Math.min(s.pos, p.children.length), 0, fresh); }
        else later.list.splice(at, 1, fresh);
        later.node = fresh;
      }
    }
  }
}
/** Shift+Del on a repeating item: gone from every week. */
function deleteSeries(sid) {
  removeSidEverywhere(sid, null);
  if (db.series) delete db.series[sid];
}
/** The repeating item this node belongs to (itself or a category above it), or null. */
function repeatingAncestor(wk, id) {
  const loc = findIn(wk, id);
  if (!loc) return null;
  let list = wk.days, best = null;
  for (const pid of loc.path) { const n = list.find((c) => c.id === pid); if (!n) break; if (kindOf(n) === 'repeat') { best = n; break; } list = n.children; }
  return best;
}

/* ================= data ================= */
function emptyWeek() { return { days: DAY_NAMES.map(() => ({ id: uid(), children: [] })) }; }
function ensureWeek(key) {
  if (!db.weeks[key]) db.weeks[key] = emptyWeek();
  if (materializeInto(db.weeks, key, true)) save(); // this week's copies of repeating items
  return db.weeks[key];
}
function curWeek() { return ensureWeek(nav.weekKey); }
function weekHasContent(w) { return !!w && w.days.some((d) => d.children.length); }

function sanitizeNode(n, isDay, depth = 0) {
  const out = { id: typeof n?.id === 'string' ? n.id : uid(), children: [] };
  if (!isDay) {
    out.title = typeof n?.title === 'string' ? n.title : ''; out.done = !!n?.done;
    if (KINDS.includes(n?.kind) && n.kind !== 'normal') out.kind = n.kind;
    if (out.kind === 'remind' && validAt(n?.at)) out.at = n.at;
    if (out.kind === 'repeat' && typeof n?.sid === 'string') { out.sid = n.sid; if (typeof n.rs === 'string') out.rs = n.rs; }
  }
  if (Array.isArray(n?.children) && depth < 40) out.children = n.children.map((c) => sanitizeNode(c, false, depth + 1));
  return out;
}
function sanitizeWeeks(weeks) {
  const out = {};
  if (!weeks || typeof weeks !== 'object') return out;
  for (const k of Object.keys(weeks)) {
    if (!isValidDateKey(k)) continue;
    const days = Array.isArray(weeks[k]?.days) ? weeks[k].days : [];
    out[k] = { days: DAY_NAMES.map((_, i) => sanitizeNode(days[i] || {}, true)) };
  }
  return out;
}
function sanitizeSeries(S) {
  const out = {};
  if (!S || typeof S !== 'object') return out;
  const tplOk = (t, d = 0) => t && typeof t.title === 'string' && Array.isArray(t.children) && d < 40 && t.children.every((c) => tplOk(c, d + 1));
  for (const [sid, s] of Object.entries(S)) {
    if (!s || !isValidDateKey(s.start) || !Number.isInteger(s.day) || s.day < 0 || s.day > 6 || !tplOk(s.tpl)) continue;
    const keys = (a) => (Array.isArray(a) ? a.filter(isValidDateKey) : []);
    const path = Array.isArray(s.path) ? s.path.filter((x) => typeof x === 'string') : [];
    out[sid] = { start: s.start, end: isValidDateKey(s.end) ? s.end : null, skip: keys(s.skip), seen: keys(s.seen), day: s.day, path, pos: Number.isInteger(s.pos) ? s.pos : 0, tpl: s.tpl, sig: typeof s.sig === 'string' ? s.sig : sigOf(s.tpl, s.day, path) };
  }
  return out;
}
function serialize() {
  const src = sandbox || db; // during the tutorial, your real plan (the practice week is never saved)
  const weeks = {};
  for (const k of Object.keys(src.weeks)) if (weekHasContent(src.weeks[k])) weeks[k] = src.weeks[k];
  return { version: 2, weeks, series: src.series || {} };
}

let saveTimer = null;
let changeTimer = null;
function save() {
  if (IS_SETTINGS_WIN) return; // only the main window owns the plan
  try { reconcileSeries(); } catch (e) { console.error('series', e); }
  if (sandbox) return; // the tutorial's practice week isn't kept
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api.save(serialize()), 250);
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => { try { api.plannerChanged({ week: nav.weekKey }); } catch (_) {} }, 400);
}
window.addEventListener('beforeunload', () => { if (IS_SETTINGS_WIN) return; clearTimeout(saveTimer); try { api.saveSync(serialize()); } catch (_) {} });

// undo steps hold the weeks and the repeating series together
const stateJSON = (weeks = db.weeks) => JSON.stringify({ w: weeks, s: db.series || {} });
function restoreState(json) { const st = JSON.parse(json); if (st && st.w) { db.weeks = st.w; db.series = st.s || {}; } else db.weeks = st; }
function snapshot() {
  undoStack.push(stateJSON());
  if (undoStack.length > 200) undoStack.shift();
  redoStack = [];
}
function undo() {
  if (!undoStack.length) return showToast('Nothing to undo');
  redoStack.push(stateJSON());
  restoreState(undoStack.pop());
  editing = null; save(); render();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(stateJSON());
  restoreState(redoStack.pop());
  editing = null; save(); render();
}

/* ================= tree helpers ================= */
function resolve() {
  const wk = curWeek();
  const nodes = [];
  let list = wk.days;
  for (const id of nav.path) {
    const n = list.find((c) => c.id === id);
    if (!n) break;
    nodes.push(n);
    list = n.children;
  }
  if (nodes.length !== nav.path.length) nav.path = nav.path.slice(0, nodes.length);
  return { wk, nodes };
}
function containerKey(path = nav.path, weekKey = nav.weekKey) { return path.length ? path[path.length - 1] : 'w:' + weekKey; }

// DFS within one week: {node, list, index, depth, path, parent}
function findIn(wk, id) {
  function walk(list, depth, path, parent) {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const p = path.concat(n.id);
      if (n.id === id) return { node: n, list, index: i, depth, path: p, parent };
      const r = walk(n.children, depth + 1, p, n);
      if (r) return r;
    }
    return null;
  }
  return walk(wk.days, 0, [], null);
}
function locate(id) { return findIn(curWeek(), id); }
const isCheckable = (depth) => depth >= 2;
const isDayDepth = (depth) => depth === 0;
function doneCount(n) { return n.children.filter((c) => c.done).length; }

/* =====================================================================
 * Planner API — used by plugins and the AI assistant (and safe for UI use).
 * Every apply() is validated on a copy first, then committed as ONE undo step.
 * ===================================================================== */
function normWeek(w) {
  if (w == null || w === '') return nav.weekKey;
  if (!isValidDateKey(w)) throw new Error(`Invalid week "${w}" (use YYYY-MM-DD)`);
  return keyOf(startOfWeek(dateOfKey(w)));
}
function parseDay(d) {
  if (typeof d === 'number' && d >= 0 && d <= 6) return Math.floor(d);
  if (typeof d === 'string') {
    const s = d.trim().toLowerCase();
    if (/^[0-6]$/.test(s)) return Number(s);
    const i = DAY_NAMES.findIndex((n) => n.toLowerCase().startsWith(s.slice(0, 3)) && s.length >= 2);
    if (i >= 0) return i;
  }
  throw new Error(`Invalid day "${d}"`);
}
function exportNode(n, withIds = true) {
  const o = withIds ? { id: n.id, title: n.title, done: !!n.done } : { title: n.title };
  if (!withIds && n.done) o.done = true;
  if (kindOf(n) !== 'normal') o.type = kindOf(n);
  if (kindOf(n) === 'remind' && n.at) o.at = n.at;
  if (n.children.length || withIds) o.children = n.children.map((c) => exportNode(c, withIds));
  return o;
}
function exportWeek(key, wk, withIds = true) {
  const start = dateOfKey(key);
  return {
    week: key,
    range: fmtRange(key),
    days: wk.days.map((d, i) => {
      const o = { day: i, name: DAY_NAMES[i], date: keyOf(addDays(start, i)), items: d.children.map((c) => exportNode(c, withIds)) };
      if (withIds) o.id = d.id;
      return o;
    }),
  };
}
function resolveRef(W, ref) {
  const ensureIn = (k) => (W[k] || (W[k] = emptyWeek()));
  if (typeof ref === 'string') {
    for (const k of Object.keys(W)) {
      const r = findIn(W[k], ref);
      if (r) return { ...r, weekKey: k };
    }
    throw new Error(`Item not found: ${ref}`);
  }
  if (!ref || typeof ref !== 'object') throw new Error('Missing reference');
  let weekKey, day;
  if (ref.date) {
    if (!isValidDateKey(ref.date)) throw new Error(`Invalid date "${ref.date}"`);
    const dt = dateOfKey(ref.date);
    weekKey = keyOf(startOfWeek(dt)); day = dt.getDay();
  } else if (typeof ref.day === 'string' && ref.day.trim().toLowerCase() === 'today') {
    const now = new Date();
    weekKey = ref.week ? normWeek(ref.week) : keyOf(startOfWeek(now)); day = now.getDay();
  } else {
    weekKey = normWeek(ref.week); day = parseDay(ref.day);
  }
  const wk = ensureIn(weekKey);
  let node = wk.days[day], list = wk.days, index = day, depth = 0, parent = null;
  for (const t of Array.isArray(ref.path) ? ref.path : []) {
    const want = String(t).trim().toLowerCase();
    const i = node.children.findIndex((c) => c.title.trim().toLowerCase() === want);
    if (i < 0) throw new Error(`“${t}” not found under ${depth === 0 ? DAY_NAMES[day] : `“${node.title}”`}`);
    parent = node; list = node.children; index = i; node = node.children[i]; depth++;
  }
  return { node, list, index, depth, parent, weekKey, day };
}
function buildNode(spec, depth = 0) {
  const title = String(spec?.title ?? '').trim().slice(0, 300);
  if (!title) throw new Error('Every new item needs a title');
  if (depth > 30) throw new Error('Too deeply nested');
  const kids = Array.isArray(spec.children) ? spec.children : [];
  const n = { id: uid(), title, done: !!spec.done, children: kids.map((c) => buildNode(c, depth + 1)) };
  applyKindSpec(n, spec);
  return n;
}
/** {type:"temp"|"repeat"|"reminder"|"normal", at:"18:30"} on a new or existing node (AI / plugins) */
function normKind(t) {
  const s = String(t ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^(normal|regular|default|plain)/.test(s)) return 'normal';
  if (/^(temp|temporary|once|one[- ]?off|this ?week|today)/.test(s)) return 'temp';
  if (/^(repeat|repeating|weekly|recurring|every ?week)/.test(s)) return 'repeat';
  if (/^(remind|reminder|timed|alarm|notify|notification)/.test(s)) return 'remind';
  throw new Error(`unknown type "${t}" (use normal, temp, repeat or reminder)`);
}
function applyKindSpec(n, spec) {
  const k = normKind(spec.type ?? spec.kind ?? (spec.at ? 'remind' : null));
  if (!k) return;
  if (k === 'normal') { delete n.kind; delete n.at; return; }
  n.kind = k;
  if (k === 'remind') {
    const at = spec.at != null ? parseTime(spec.at) : (n.at || null);
    if (!at) throw new Error('a reminder needs a time, e.g. "at":"18:30"');
    n.at = at;
  } else delete n.at;
}
function containsNode(root, target) { return root === target || root.children.some((c) => containsNode(c, target)); }

function applyOpsTo(W, ops) {
  if (!Array.isArray(ops)) throw new Error('ops must be an array');
  if (ops.length > 500) throw new Error('Too many changes at once');
  const ids = [];
  ops.forEach((op, i) => {
    const where = `Change ${i + 1}`;
    try {
      switch (op?.op) {
        case 'add': {
          const p = resolveRef(W, op.parent);
          const n = buildNode(op);
          const idx = Number.isInteger(op.index) ? Math.max(0, Math.min(op.index, p.node.children.length)) : p.node.children.length;
          p.node.children.splice(idx, 0, n);
          ids.push(n.id);
          break;
        }
        case 'update': {
          const t = resolveRef(W, op.target);
          if (t.depth === 0) throw new Error('Days can’t be renamed');
          if ('title' in op) {
            const title = String(op.title ?? '').trim();
            if (!title) throw new Error('Title can’t be empty');
            t.node.title = title.slice(0, 300);
          }
          if ('done' in op) t.node.done = !!op.done;
          if ('type' in op || 'kind' in op || 'at' in op) applyKindSpec(t.node, op);
          ids.push(t.node.id);
          break;
        }
        case 'remove': {
          const t = resolveRef(W, op.target);
          if (t.depth === 0) throw new Error('Days can’t be removed (use clear)');
          t.list.splice(t.index, 1);
          break;
        }
        case 'move': {
          const t = resolveRef(W, op.target);
          if (t.depth === 0) throw new Error('Days can’t be moved');
          const dest = op.parent != null ? resolveRef(W, op.parent).node : (t.parent || (() => { throw new Error('No parent'); })());
          if (containsNode(t.node, dest)) throw new Error('Can’t move an item inside itself');
          t.list.splice(t.index, 1);
          const idx = Number.isInteger(op.index) ? Math.max(0, Math.min(op.index, dest.children.length)) : dest.children.length;
          dest.children.splice(idx, 0, t.node);
          ids.push(t.node.id);
          break;
        }
        case 'clear': {
          const t = resolveRef(W, op.target);
          t.node.children = [];
          break;
        }
        case 'copyWeek': {
          const from = normWeek(op.from), to = normWeek(op.to);
          if (!W[from]) throw new Error(`Week ${from} has nothing to copy`);
          const dst = W[to] || (W[to] = emptyWeek());
          const append = op.mode === 'append';
          dst.days.forEach((d, di) => {
            const copies = copyList(W[from].days[di].children); // temporary items & reminders stay behind; repeating ones come by themselves
            d.children = append ? d.children.concat(copies) : withRepeatsKept(d.children, copies);
          });
          break;
        }
        default: throw new Error(`Unknown op "${op?.op}"`);
      }
    } catch (e) { throw new Error(`${where}: ${e.message}`); }
  });
  return ids;
}

function applyOps(ops, label) {
  const W = JSON.parse(JSON.stringify(db.weeks));
  const ids = applyOpsTo(W, ops); // throws on any problem: nothing is changed
  snapshot();
  db.weeks = W;
  save(); render();
  if (ops.length) showToast(`${label ? label + ': ' : ''}${ops.length} change${ops.length === 1 ? '' : 's'} applied`, 'Undo', undo);
  return { ok: true, applied: ops.length, ids };
}

const Planner = {
  getWeek: (week) => { const k = normWeek(week); return exportWeek(k, db.weeks[k] || emptyWeek()); },
  getToday: () => { const now = new Date(); return { week: keyOf(startOfWeek(now)), day: now.getDay(), dayName: DAY_NAMES[now.getDay()], date: keyOf(now) }; },
  apply: applyOps,
};
let aiKeysSticky = false; // the current request is about shortcuts (kept for the automatic retry)
function aiSnapshot(text) {
  const now = new Date();
  const snap = { now: `${DAY_NAMES[now.getDay()]} ${keyOf(now)} ${fmtTime(now)}`, today: keyOf(now), todayName: DAY_NAMES[now.getDay()], context: aiOutline() };
  if (aiKeysSticky || KEYS_TALK.test(String(text || ''))) snap.keys = aiKeysOutline();
  return snap;
}
function refLabel(ref) {
  try {
    if (typeof ref === 'string') {
      for (const k of Object.keys(db.weeks)) {
        const r = findIn(db.weeks[k], ref);
        if (r) {
          const names = [];
          let list = db.weeks[k].days;
          r.path.forEach((id, i) => {
            const n = list.find((x) => x.id === id);
            names.push(i === 0 ? DAY_NAMES[db.weeks[k].days.indexOf(n)] : n.title);
            list = n.children;
          });
          return names.join(' › ');
        }
      }
      return 'an item';
    }
    let dayName;
    if (ref.date) dayName = `${DAY_NAMES[dateOfKey(ref.date).getDay()]} ${ref.date}`;
    else if (String(ref.day).toLowerCase() === 'today') dayName = 'Today';
    else dayName = DAY_NAMES[parseDay(ref.day)] + (ref.week && normWeek(ref.week) !== nav.weekKey ? ` (week of ${normWeek(ref.week)})` : '');
    return [dayName, ...(Array.isArray(ref.path) ? ref.path : [])].join(' › ');
  } catch (_) { return 'an item'; }
}
function describeOp(op) {
  switch (op?.op) {
    case 'add': {
      const n = Array.isArray(op.children) && op.children.length ? ` with ${op.children.length} inside` : '';
      return `Add “${op.title}”${n} to ${refLabel(op.parent)}`;
    }
    case 'update': {
      const parts = [];
      if ('title' in op) parts.push(`rename to “${op.title}”`);
      if ('done' in op) parts.push(op.done ? 'mark done' : 'mark not done');
      return `${refLabel(op.target)}: ${parts.join(', ') || 'no change'}`;
    }
    case 'remove': return `Remove ${refLabel(op.target)}`;
    case 'move': return `Move ${refLabel(op.target)}${op.parent ? ` into ${refLabel(op.parent)}` : ''}${Number.isInteger(op.index) ? ` (position ${op.index + 1})` : ''}`;
    case 'clear': return `Clear everything under ${refLabel(op.target)}`;
    case 'copyWeek': return `Copy the week of ${op.from} into the week of ${op.to}${op.mode === 'append' ? ' (append)' : ''}`;
    default: return `Unknown change (${op?.op})`;
  }
}

/* =====================================================================
 * AI commands — intent-level, forgiving, cheap on tokens.
 * One command can cover many days; categories in "to" are created when missing;
 * names match case-/plural-insensitively; items already there are skipped.
 *   {"add":"1 chicken breast","to":"Meals","days":"all except tue,sat"}
 * Commands run on a copy first (dry run → preview), then commit as ONE undo step.
 * ===================================================================== */
const CMD_KINDS = ['add', 'check', 'uncheck', 'rename', 'remove', 'move', 'clear', 'copy', 'show', 'keybind', 'set', 'resolve'];
const DAY_WORDS = [['sun', 'sunday', 'su'], ['mon', 'monday', 'mo'], ['tue', 'tues', 'tuesday', 'tu'], ['wed', 'weds', 'wednesday', 'we'], ['thu', 'thur', 'thurs', 'thursday', 'th'], ['fri', 'friday', 'fr'], ['sat', 'saturday', 'sa']];
function dayIndexOf(tok) {
  const t = String(tok).toLowerCase().replace(/[^a-z]/g, '');
  if (!t) return -1;
  let i = DAY_WORDS.findIndex((w) => w.includes(t));
  if (i < 0 && t.endsWith('s')) i = DAY_WORDS.findIndex((w) => w.includes(t.slice(0, -1))); // "mondays"
  return i;
}
const isDayToken = (s) => dayIndexOf(s) >= 0;
function normTitle(s) {
  return String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .split(' ').map((w) => (w.length > 3 ? w.replace(/([^s])s$/, '$1') : w)).join(' ');
}
const splitPath = (p) => String(p ?? '').split(/\s*(?:\/|›|>)\s*/).map((x) => x.trim()).filter(Boolean);

function weekSpecToKey(spec, base) {
  if (spec == null || spec === '') return base;
  const s = String(spec).trim().toLowerCase();
  const nowWk = keyOf(startOfWeek(new Date()));
  if (/^(this|current)( week)?$/.test(s)) return nowWk;
  if (/^next( week)?$/.test(s)) return keyOf(addDays(dateOfKey(nowWk), 7));
  if (/^(last|previous|prev)( week)?$/.test(s)) return keyOf(addDays(dateOfKey(nowWk), -7));
  if (isValidDateKey(s)) return keyOf(startOfWeek(dateOfKey(s)));
  throw new Error(`unknown week "${spec}"`);
}

/** "all except tue,sat" / "mon-fri" / "weekdays" / ["mon","wed"] / "today" → [{wk, d}] */
function parseDays(spec, baseWk) {
  const ref = (date) => ({ wk: keyOf(startOfWeek(date)), d: date.getDay() });
  const all = () => [0, 1, 2, 3, 4, 5, 6].map((d) => ({ wk: baseWk, d }));
  let text = (Array.isArray(spec) ? spec.join(',') : String(spec)).toLowerCase();
  text = text.replace(/\b(but not|but|except for|except|excluding|without|apart from|other than|besides|skip|not)\b/g, ' ! ');
  text = text.replace(/(^|[\s,])[-!]\s*(?=[a-z])/g, ' ! ');
  text = text.replace(/([a-z]+)\s*(?:-|–|to|through|thru|until)\s*([a-z]+)/g, (m, a, b) => (isDayToken(a) && isDayToken(b) ? `${a}~${b}` : m));
  const unknown = [];
  const toRefs = (t) => {
    const out = [];
    let wantAll = false;
    for (const raw of t.split(/[\s,;&+]+/)) {
      const tok = raw.trim();
      if (!tok || ['and', 'every', 'each', 'on', 'the', 'of', 'in', 'this', 'other', 'for', 'at', 'also'].includes(tok)) continue;
      if (['all', 'everyday', 'daily', 'alldays', 'whole', 'entire'].includes(tok)) { out.push(...all()); continue; }
      if (['day', 'days', 'week', 'weeks'].includes(tok)) { wantAll = true; continue; }
      if (['weekday', 'weekdays', 'workday', 'workdays'].includes(tok)) { [1, 2, 3, 4, 5].forEach((d) => out.push({ wk: baseWk, d })); continue; }
      if (['weekend', 'weekends'].includes(tok)) { out.push({ wk: baseWk, d: 0 }, { wk: baseWk, d: 6 }); continue; }
      if (tok === 'today' || tok === 'tonight') { out.push(ref(new Date())); continue; }
      if (tok === 'tomorrow') { out.push(ref(addDays(new Date(), 1))); continue; }
      if (tok === 'yesterday') { out.push(ref(addDays(new Date(), -1))); continue; }
      if (tok.includes('~')) {
        const [a, b] = tok.split('~').map(dayIndexOf);
        for (let i = a, n = 0; n < 7; i = (i + 1) % 7, n++) { out.push({ wk: baseWk, d: i }); if (i === b) break; }
        continue;
      }
      if (isValidDateKey(tok)) { out.push(ref(dateOfKey(tok))); continue; }
      if (/^[0-6]$/.test(tok)) { out.push({ wk: baseWk, d: Number(tok) }); continue; }
      const di = dayIndexOf(tok);
      if (di >= 0) { out.push({ wk: baseWk, d: di }); continue; }
      unknown.push(tok);
    }
    if (wantAll && !out.length) out.push(...all());
    return out;
  };
  const segs = text.split('!');
  let inc = toRefs(segs[0]);
  const exc = segs.slice(1).flatMap(toRefs);
  if (!inc.length && exc.length) inc = all();
  const ex = new Set(exc.map((r) => `${r.wk}|${r.d}`));
  const seen = new Set();
  const refs = inc.filter((r) => { const k = `${r.wk}|${r.d}`; if (ex.has(k) || seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.wk === b.wk ? a.d - b.d : a.wk < b.wk ? -1 : 1));
  if (!refs.length && unknown.length) throw new Error(`couldn’t read days "${spec}"`);
  return refs;
}

function findChild(node, title, fuzzy = true) {
  const q = normTitle(title);
  if (!q) return null;
  const exact = node.children.find((c) => normTitle(c.title) === q);
  if (exact || !fuzzy) return exact || null;
  const loose = node.children.filter((c) => { const t = normTitle(c.title); return t.includes(q) || q.includes(t); });
  return loose.length === 1 ? loose[0] : null;
}
function findPathIn(day, segs) {
  let parent = null, node = day;
  const titles = [];
  for (const s of segs) { const c = findChild(node, s); if (!c) return null; parent = node; node = c; titles.push(c.title); }
  return { node, parent, titles };
}
function ensurePathIn(day, segs) {
  let node = day;
  const created = [];
  const titles = [];
  for (const s of segs) {
    let c = findChild(node, s, false);
    if (!c) { c = newNode(s.slice(0, 300)); node.children.push(c); created.push(s); }
    node = c;
    titles.push(c.title);
  }
  return { node, created, titles };
}
// "Meals/*" → every item in Meals. Returns { list: [{node, parent}], label } (label uses the real names)
function findTargets(day, segs) {
  if (segs.length && segs[segs.length - 1] === '*') {
    const p = segs.length > 1 ? findPathIn(day, segs.slice(0, -1)) : { node: day, titles: [] };
    if (!p) return { list: [], label: '' };
    return { list: p.node.children.map((n) => ({ node: n, parent: p.node })), label: p.titles.length ? `everything in “${p.titles.join(' › ')}”` : 'everything' };
  }
  const f = segs.length ? findPathIn(day, segs) : null;
  return f ? { list: [f], label: `“${f.titles.join(' › ')}”` } : { list: [], label: '' };
}
function mergeInto(parent, node) {
  const same = findChild(parent, node.title, false);
  if (!same) { parent.children.push(node); return; }
  node.children.forEach((c) => mergeInto(same, c));
}

function runCommands(W, cmds) {
  const res = { lines: [], notes: [], show: null, changed: false, effects: [], seriesDeletes: [] };
  const wkOf = (k) => { if (!W[k]) W[k] = emptyWeek(); materializeInto(W, k, false); return W[k]; }; // incl. that week's repeating items
  const dayLabel = (r) => (r.wk === nav.weekKey ? DAY_SHORT[r.d] : `${DAY_SHORT[r.d]} ${keyOf(addDays(dateOfKey(r.wk), r.d)).slice(5).replace('-', '/')}`);
  const daysLabel = (refs) => (refs.length === 7 && refs.every((r) => r.wk === refs[0].wk) ? 'every day' : refs.map(dayLabel).join(', '));
  const q = (s) => `“${s}”`;
  const defaultRefs = () => {
    const { wk, nodes } = resolve();
    if (nodes.length) return [{ wk: nav.weekKey, d: wk.days.indexOf(nodes[0]) }];
    const now = new Date();
    return keyOf(startOfWeek(now)) === nav.weekKey ? [{ wk: nav.weekKey, d: now.getDay() }] : null;
  };

  (Array.isArray(cmds) ? cmds : []).forEach((cmd, i) => {
    try {
      if (!cmd || typeof cmd !== 'object') throw new Error('not a command');
      if (typeof cmd.op === 'string') { applyOpsTo(W, [cmd]); res.lines.push(describeOp(cmd)); res.changed = true; return; }
      const kind = 'keybind' in cmd ? 'keybind' : CMD_KINDS.find((k) => k in cmd); // {"keybind":…,"add":…} is a shortcut, not an item
      if (!kind) throw new Error(`unknown command ${JSON.stringify(cmd).slice(0, 60)}`);
      if (kind === 'show') { res.show = String(cmd.show || 'week'); return; }
      if (kind === 'keybind') { planKeybind(cmd, res); return; }
      const baseWk = weekSpecToKey(cmd.week, nav.weekKey);

      // ----- copy a whole week -----
      if (kind === 'copy' && (/week/i.test(String(cmd.copy)) || isValidDateKey(String(cmd.copy)))) {
        const s = String(cmd.copy).toLowerCase();
        const from = isValidDateKey(s) ? keyOf(startOfWeek(dateOfKey(s)))
          : /next/.test(s) ? keyOf(addDays(dateOfKey(baseWk), 7)) : keyOf(addDays(dateOfKey(baseWk), -7));
        if (!W[from] || !weekHasContent(W[from])) throw new Error(`the week of ${from} is empty`);
        const dst = wkOf(baseWk);
        const append = !!cmd.append || cmd.mode === 'append';
        dst.days.forEach((d, di) => { const copies = copyList(W[from].days[di].children); d.children = append ? d.children.concat(copies) : withRepeatsKept(d.children, copies); });
        res.lines.push(`Copy the week of ${fmtRange(from)} into ${baseWk === nav.weekKey ? 'this week' : fmtRange(baseWk)}${append ? ' (added to what’s there)' : ''}`);
        res.changed = true;
        return;
      }

      // ----- path + days -----
      let pathStr = kind === 'add' ? (cmd.to ?? cmd.in ?? cmd.under ?? cmd.category ?? '') : cmd[kind];
      if (kind === 'clear' && (pathStr === true || pathStr == null)) pathStr = '';
      let segs = splitPath(pathStr);
      let days = cmd.days ?? cmd.day ?? cmd.on ?? cmd.date ?? null;
      let srcRef = null;
      if (kind === 'copy') {
        if (!segs.length) throw new Error('copy needs a source like "Mon/Meals"');
        const first = segs[0];
        if (isValidDateKey(first)) srcRef = { wk: keyOf(startOfWeek(dateOfKey(first))), d: dateOfKey(first).getDay() };
        else if (isDayToken(first)) srcRef = { wk: baseWk, d: dayIndexOf(first) };
        else throw new Error(`copy source must start with a day, e.g. "Mon/${first}"`);
        segs = segs.slice(1);
      } else if (segs.length > 1 && isDayToken(segs[0]) && days == null) { days = segs[0]; segs = segs.slice(1); }
      const refs = days != null ? parseDays(days, baseWk) : defaultRefs();
      if (!refs || !refs.length) throw new Error('which days? (add "days", e.g. "mon,wed" or "all")');
      const where = segs.length ? segs.join(' › ') : 'the day';
      const missing = [];

      if (kind === 'add') {
        const items = [].concat(cmd.add).map((x) => (typeof x === 'string' ? { title: x } : x)).filter((x) => x && String(x.title || '').trim());
        if (!items.length) throw new Error('nothing to add');
        const addedOn = items.map(() => []), dupeOn = items.map(() => []), made = [];
        let realPath = null;
        for (const r of refs) {
          const day = wkOf(r.wk).days[r.d];
          const { node, created, titles } = ensurePathIn(day, segs);
          if (!realPath) realPath = titles;
          if (created.length) { made.push(r); res.changed = true; }
          items.forEach((it, k) => {
            if (findChild(node, it.title, false)) { dupeOn[k].push(r); return; }
            node.children.push(buildNode({ ...it, type: it.type ?? cmd.type ?? cmd.kind, at: it.at ?? cmd.at }));
            addedOn[k].push(r);
            res.changed = true;
          });
        }
        const to = realPath && realPath.length ? ` to ${realPath.join(' › ')}` : '';
        // group items that landed on the same days into one line
        const groups = new Map();
        items.forEach((it, k) => { if (!addedOn[k].length) return; const key = daysLabel(addedOn[k]); groups.set(key, [...(groups.get(key) || []), q(String(it.title).trim())]); });
        const tk = normKind(cmd.type ?? cmd.kind ?? (cmd.at ? 'remind' : null));
        const typeNote = tk && tk !== 'normal' ? ` (${tk === 'remind' ? `reminder at ${fmtAt(parseTime(cmd.at))}` : tk === 'repeat' ? 'repeats every week' : 'this week only'})` : '';
        for (const [days, names] of groups) res.lines.push(`Add ${names.join(', ')}${to} on ${days}${typeNote}`);
        if (made.length) res.lines.push(`  · new ${q(segs[segs.length - 1])}${segs.length > 1 ? ` (in ${segs.slice(0, -1).join(' › ')})` : ''} on ${daysLabel(made)}`);
        items.forEach((it, k) => { if (dupeOn[k].length) res.notes.push(`${q(String(it.title).trim())} is already on ${daysLabel(dupeOn[k])}`); });
        return;
      }

      if (kind === 'copy') {
        const srcDay = wkOf(srcRef.wk).days[srcRef.d];
        const src = segs.length ? findPathIn(srcDay, segs) : { node: srcDay };
        if (!src) throw new Error(`${q(where)} not found on ${dayLabel(srcRef)}`);
        const targets = refs.filter((r) => !(r.wk === srcRef.wk && r.d === srcRef.d));
        for (const r of targets) {
          const day = wkOf(r.wk).days[r.d];
          // copying onto other days: temporary items & reminders stay; a repeating one repeats on its new day too
          if (!segs.length) copyList(src.node.children, false).forEach((c) => mergeInto(day, c));
          else { const c = copyClone(src.node, false); if (c) mergeInto(ensurePathIn(day, segs.slice(0, -1)).node, c); }
        }
        if (targets.length) { res.changed = true; res.lines.push(`Copy ${segs.length ? q(where) : 'everything'} from ${dayLabel(srcRef)} to ${daysLabel(targets)}`); }
        return;
      }

      const hit = [];
      let everywhereHits = 0;
      let label = segs.length ? '' : 'everything';
      for (const r of refs) {
        const day = wkOf(r.wk).days[r.d];
        if (kind === 'clear' && !segs.length) { if (day.children.length) { day.children = []; hit.push(r); } continue; }
        const found = findTargets(day, segs);
        const targets = found.list;
        if (!targets.length) { missing.push(r); continue; }
        if (!label) label = found.label;
        for (const t of targets) {
          switch (kind) {
            case 'check': case 'uncheck': t.node.done = kind === 'check'; break;
            case 'rename': {
              const to = String(cmd.as ?? cmd.to ?? cmd.title ?? '').trim();
              if (!to) throw new Error('rename needs "as"');
              t.node.title = to.slice(0, 300);
              break;
            }
            case 'remove':
              if ((cmd.everywhere || cmd.all_weeks || cmd.allWeeks) && t.node.sid) { // a repeating one: from every week
                const sid = t.node.sid;
                for (const k of Object.keys(W)) walkWeek(W[k], (x) => { if (x.node.sid === sid) x.list.splice(x.list.indexOf(x.node), 1); });
                if (!res.seriesDeletes.includes(sid)) res.seriesDeletes.push(sid);
                everywhereHits++;
              } else t.parent.children.splice(t.parent.children.indexOf(t.node), 1);
              break;
            case 'set': {
              const k = normKind(cmd.type ?? cmd.kind ?? cmd.to ?? cmd.as);
              if (!k) throw new Error('set needs "type" (normal, temp, repeat or reminder)');
              if (k === 'repeat') { const ra = repeatingAncestor(W[r.wk], t.node.id); if (ra && ra !== t.node) throw new Error(`“${t.node.title}” already repeats with “${ra.title}”`); }
              applyKindSpec(t.node, { type: k, at: cmd.at });
              break;
            }
            case 'resolve': {
              if (resolveMode() === 'remove') { t.parent.children.splice(t.parent.children.indexOf(t.node), 1); break; }
              const setAll = (x) => { x.done = true; x.children.forEach(setAll); };
              setAll(t.node);
              break;
            }
            case 'clear': t.node.children = []; break;
            case 'move': {
              const destSegs = splitPath(cmd.to ?? cmd.into ?? '');
              const dest = destSegs.length ? ensurePathIn(day, destSegs).node : day;
              if (containsNode(t.node, dest)) throw new Error('can’t move an item inside itself');
              t.parent.children.splice(t.parent.children.indexOf(t.node), 1);
              mergeInto(dest, t.node);
              break;
            }
            default: break;
          }
        }
        hit.push(r);
      }
      if (hit.length && everywhereHits) { res.changed = true; res.lines.push(`Remove ${label || q(where)} from every week`); }
      else if (hit.length) {
        res.changed = true;
        const setK = kind === 'set' ? normKind(cmd.type ?? cmd.kind ?? cmd.to ?? cmd.as) : null;
        const verb = { check: 'Mark done:', uncheck: 'Mark not done:', rename: 'Rename', remove: 'Remove', clear: kind === 'clear' && segs.length ? 'Empty' : 'Clear', move: 'Move', set: 'Make', resolve: resolveMode() === 'remove' ? 'Resolve (remove)' : 'Resolve (check off everything in)' }[kind];
        const extra = kind === 'rename' ? ` to ${q(String(cmd.as ?? cmd.to ?? cmd.title))}` : kind === 'move' ? ` into ${q(splitPath(cmd.to ?? cmd.into ?? '').join(' › ') || 'the day')}`
          : kind === 'set' ? ` ${{ normal: 'normal', temp: 'temporary (this week only)', repeat: 'repeat every week', remind: `a reminder at ${fmtAt(parseTime(cmd.at)) || 'its time'}` }[setK]}` : '';
        res.lines.push(`${verb} ${label || q(where)}${extra} on ${daysLabel(hit)}`);
      }
      if (missing.length) res.notes.push(`${q(where)} not found on ${daysLabel(missing)}`);
    } catch (e) {
      res.notes.push(`Command ${i + 1}: ${e.message}`);
    }
  });
  return res;
}
function dryRunCommands(cmds) { return runCommands(JSON.parse(JSON.stringify(db.weeks)), cmds); }
function applyCommands(cmds) {
  const before = JSON.stringify(db.weeks);
  const W = JSON.parse(before);
  const res = runCommands(W, cmds);
  res.dataChanged = res.changed && JSON.stringify(W) !== before;
  if (res.dataChanged) { snapshot(); db.weeks = W; for (const sid of res.seriesDeletes) if (db.series) delete db.series[sid]; save(); render(); }
  if (res.effects.length) {
    // shortcut changes aren't part of the planner's undo history: keep what they replaced so "Undo" can put it back
    const prevKeys = JSON.parse(JSON.stringify(keyOverrides));
    const prevGlobal = Object.fromEntries(GLOBAL_ACTIONS.map((g) => [g.id, winState[g.setting]]));
    res.undoKeys = async () => {
      keyOverrides = prevKeys;
      saveKeybinds();
      for (const g of GLOBAL_ACTIONS) {
        if (winState[g.setting] === prevGlobal[g.id] || !prevGlobal[g.id]) continue;
        const r = await api.setHotkey(g.which, prevGlobal[g.id]);
        if (r && r.ok) { winState[g.setting] = prevGlobal[g.id]; if (settings) settings[g.setting] = prevGlobal[g.id]; }
      }
      refreshKeysPage();
    };
    for (const fx of res.effects) { try { const p = fx(); if (p && p.then) p.then(refreshKeysPage); } catch (e) { showToast(e.message); } }
    refreshKeysPage();
  }
  if (res.show) showPath(res.show);
  return res;
}
function refreshKeysPage() { if (settingsOpen && settingsTab === 'keys' && settingsDraw) settingsDraw(); }
/** Undo an applied AI exchange: planner changes via the undo stack, shortcut changes by restoring the old keys. */
const canUndoExchange = (ex) => !!(ex && ex.applied && ex.result && !ex.undone
  && ((ex.result.dataChanged && undoStack.length === ex.undoAt) || ex.result.undoKeys));
function undoExchange(ex) {
  if (!canUndoExchange(ex)) return;
  if (ex.result.dataChanged && undoStack.length === ex.undoAt) undo();
  if (ex.result.undoKeys) ex.result.undoKeys();
  ex.undone = true;
  updateHistory(ex);
}

/* ----- shortcuts via AI: {"keybind":"win.compact","set":"Ctrl+J"} / "add" / "reset" ----- */
const KEY_ALIASES = {
  left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown',
  '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown', esc: 'Escape', escape: 'Escape', del: 'Delete', delete: 'Delete',
  space: 'Space', spacebar: 'Space', enter: 'Enter', return: 'Enter', backspace: 'Backspace', tab: 'Tab', home: 'Home', end: 'End',
  pageup: 'PageUp', pgup: 'PageUp', pagedown: 'PageDown', pgdn: 'PageDown', insert: 'Insert', ins: 'Insert', menu: 'ContextMenu', contextmenu: 'ContextMenu',
  comma: ',', period: '.', dot: '.', slash: '/', backslash: '\\', minus: '-', dash: '-', equal: '=', equals: '=', semicolon: ';', quote: "'", backquote: '`', backtick: '`',
  bracketleft: '[', bracketright: ']',
};
const MOD_ALIASES = { ctrl: 'Ctrl', control: 'Ctrl', ctl: 'Ctrl', cmd: 'Ctrl', command: 'Ctrl', alt: 'Alt', option: 'Alt', opt: 'Alt', shift: 'Shift', win: 'Win', windows: 'Win', meta: 'Win', super: 'Win' };
/** "ctrl + j" / "Control+Left" / "esc" / "?" → our combo format ("Ctrl+J", "Ctrl+ArrowLeft", "Escape", "Shift+/") */
function normalizeCombo(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const parts = raw.split(/\s*\+\s*/).filter(Boolean);
  const mods = new Set();
  let key = null;
  for (const p of parts) { const m = MOD_ALIASES[p.toLowerCase()]; if (m) mods.add(m); else key = p; }
  if (!key) return null;
  const k = key.toLowerCase().replace(/\s+/g, '');
  let name = null;
  if (key === '?') { mods.add('Shift'); name = '/'; }
  else if (k in KEY_ALIASES) name = KEY_ALIASES[k];
  else if (/^f([1-9]|1\d|2[0-4])$/.test(k)) name = k.toUpperCase();
  else if (/^[a-z0-9]$/.test(k)) name = k.toUpperCase();
  else if (/^num(pad)?\d$/.test(k)) name = 'Num' + k.slice(-1);
  else if (key.length === 1 && Object.values(KEY_NAMES).includes(key)) name = key;
  if (!name) return null;
  return [...MOD_ORDER.filter((m) => mods.has(m)), name].join('+');
}
function resolveActionId(ref) {
  const q = String(ref ?? '').trim();
  if (!q) return null;
  const all = [...GLOBAL_ACTIONS, ...ACTIONS];
  const byId = all.find((a) => a.id.toLowerCase() === q.toLowerCase());
  if (byId) return byId.id;
  const nq = normTitle(q);
  const byLabel = all.filter((a) => normTitle(a.label).includes(nq));
  return byLabel.length === 1 ? byLabel[0].id : null;
}
function planKeybind(cmd, res) {
  const id = resolveActionId(cmd.keybind);
  if (!id) throw new Error(`unknown shortcut "${cmd.keybind}"`);
  const g = GLOBAL_ACTIONS.find((x) => x.id === id);
  const label = (g || actionById(id)).label;
  const q = (x) => `“${x}”`;
  if (cmd.reset) {
    if (g) throw new Error('use "set" for shortcuts that work from anywhere');
    res.lines.push(`Shortcut for ${q(label)}: back to ${actionById(id).keys.map(prettyCombo).join(', ') || 'none'}`);
    res.effects.push(() => { delete keyOverrides[id]; saveKeybinds(); });
    res.changed = true;
    return;
  }
  const isSet = 'set' in cmd;
  const raw = [].concat(isSet ? cmd.set : (cmd.add ?? [])).filter((x) => String(x ?? '').trim() !== '');
  const combos = raw.map((x) => { const c = normalizeCombo(x); if (!c) throw new Error(`couldn’t read the key "${x}"`); return c; });
  if (!isSet && !combos.length) throw new Error('keybind needs "set", "add" or "reset"');
  if (g) {
    if (combos.length !== 1) throw new Error('a shortcut that works from anywhere takes exactly one key');
    if (!/^(Ctrl|Alt|Shift|Win)\+/.test(combos[0]) && !/^F\d+$/.test(combos[0])) throw new Error('shortcuts that work from anywhere need Ctrl, Alt, Shift or Win');
    res.lines.push(`Shortcut for ${q(label)} (from anywhere): ${prettyCombo(combos[0])}`);
    res.effects.push(() => assignCombo(id, combos[0]).then((r) => { if (r && r.error) showToast(r.error); }));
    res.changed = true;
    return;
  }
  const moved = [];
  for (const c of combos) {
    const gl = GLOBAL_ACTIONS.find((x) => globalCombo(x) === c);
    if (gl) throw new Error(`${prettyCombo(c)} is the ${q(gl.label)} shortcut that works from anywhere`);
    const holder = keymap.get(c);
    if (holder && holder.id !== id) moved.push(`${prettyCombo(c)} moved from ${q(holder.label)}`);
  }
  const final = isSet ? [...new Set(combos)].slice(0, 4) : [...new Set([...bindingsOf(id), ...combos])].slice(0, 4);
  res.lines.push(isSet
    ? (combos.length ? `Shortcut for ${q(label)}: ${combos.map(prettyCombo).join(', ')}` : `Remove the shortcuts for ${q(label)}`)
    : `Add ${combos.map(prettyCombo).join(', ')} to ${q(label)}`);
  if (moved.length) res.lines.push(`  · ${moved.join(' · ')}`);
  res.effects.push(() => {
    for (const c of combos) { const h = keymap.get(c); if (h && h.id !== id) keyOverrides[h.id] = bindingsOf(h.id).filter((x) => x !== c); }
    keyOverrides[id] = final;
    saveKeybinds();
  });
  res.changed = true;
}
/** Shortcut list for the AI (only sent when the message is about keys). */
const KEYS_TALK = /\b(key|keys|keybind|keybinds|keyboard|shortcut|shortcuts|hotkey|hotkeys|bind|binding|bindings|press|ctrl|control|alt|shift|esc|escape|f\d{1,2})\b/i;
function aiKeysOutline() {
  const lines = [];
  for (const g of GLOBAL_ACTIONS) lines.push(`${g.id}: ${globalCombo(g) || 'none'} — ${g.label} (anywhere)`);
  for (const a of ACTIONS) lines.push(`${a.id}: ${bindingsOf(a.id).join(', ') || 'none'} — ${a.label}`);
  return lines.join('\n');
}
/** Open a view by name: "week", "thu", "Thu/Workout". */
function showPath(spec) {
  const segs = splitPath(spec);
  if (!segs.length || /^week$/i.test(segs[0])) { goWeek(); return; }
  let d = isValidDateKey(segs[0]) ? dateOfKey(segs[0]).getDay() : dayIndexOf(segs[0]);
  if (isValidDateKey(segs[0])) nav.weekKey = keyOf(startOfWeek(dateOfKey(segs[0])));
  if (d < 0) d = new Date().getDay();
  const day = curWeek().days[d];
  const path = [day.id];
  let node = day;
  for (const s of segs.slice(1)) { const c = findChild(node, s); if (!c) break; path.push(c.id); node = c; }
  nav.path = path; selId = null; pendingAnim = 'in';
  render();
}

/** Compact text outline of the shown week for the AI (much smaller than JSON). */
function aiOutline() {
  const now = new Date();
  const { wk, nodes } = resolve();
  const start = dateOfKey(nav.weekKey);
  const tag = (n) => ({ temp: '{this week}', repeat: '{weekly}', remind: `{reminder ${n.at || '?'}}` }[kindOf(n)] || '');
  const item = (n, depth) => {
    let s = n.title + tag(n) + (n.done ? '✓' : '');
    if (n.children.length) s += depth >= 2 ? `(${n.children.length})` : `[${n.children.map((c) => item(c, depth + 1)).join(', ')}]`;
    return s;
  };
  const lines = [];
  lines.push(`Now: ${DAY_SHORT[now.getDay()]} ${keyOf(now)} ${fmtTime(now)}. Shown: week of ${fmtRange(nav.weekKey)}${nodes.length ? `, viewing ${[DAY_NAMES[wk.days.indexOf(nodes[0])], ...nodes.slice(1).map((n) => n.title)].join(' / ')}` : ''}.`);
  wk.days.forEach((d, i) => {
    const date = addDays(start, i);
    let s = d.children.map((c) => item(c, 1)).join('; ') || '—';
    if (s.length > 700) s = s.slice(0, 700) + '…';
    lines.push(`${DAY_SHORT[i]} ${pad(date.getMonth() + 1)}/${pad(date.getDate())}${sameDay(date, now) ? ' (today)' : ''}: ${s}`);
  });
  // category names used in other weeks, so the AI reuses them instead of inventing new ones
  const counts = new Map();
  const here = new Set(wk.days.flatMap((d) => d.children.map((c) => normTitle(c.title))));
  for (const k of Object.keys(db.weeks)) for (const d of db.weeks[k].days) for (const c of d.children) {
    const n = normTitle(c.title);
    if (!here.has(n)) counts.set(c.title, (counts.get(c.title) || 0) + 1);
  }
  const other = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t]) => t);
  if (other.length) lines.push(`Other categories you use: ${other.join(', ')}`);
  return lines.join('\n');
}

/* ================= navigation ================= */
let pendingAnim = null;     // how the next view arrives: 'fwd' | 'back' (next/previous) · 'in' (into something) · 'out' (back up)
let prevRowState = null;    // id → done, for the rows on screen (render animates what changed)
const uiAnims = () => (!settings || settings.uiAnims !== false) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
/* Removing: the row (or its whole card) fades, shrinks and folds away first, then it's really removed. */
let outPending = null;
function flushOut() { if (!outPending) return; const p = outPending; outPending = null; clearTimeout(p.t); p.then(); }
function animateOut(ids, then, delay = 0) {
  flushOut();
  if (!uiAnims()) return false;
  const boxes = ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean)
    .map((r) => (r.el.classList.contains('card-head') ? r.el.closest('.card') || r.el : r.el))
    .filter((b) => b.isConnected && b.getClientRects().length);
  if (!boxes.length) return false;
  const go = () => {
    for (const b of boxes) {
      b.style.height = `${b.offsetHeight}px`;
      b.getBoundingClientRect(); // (start from its real height)
      b.classList.add('row-out');
      b.style.height = '0px';
    }
  };
  if (delay) setTimeout(go, delay); else go();
  const p = { then, t: 0 };
  p.t = setTimeout(() => { if (outPending === p) flushOut(); }, delay + 210);
  outPending = p;
  return true;
}
/** Draw the strikethrough on a row that's on screen right now (before it's removed). */
function strikeNow(id) {
  const r = rows.find((x) => x.id === id);
  if (!r || !uiAnims()) return;
  const box = r.el.classList.contains('card-head') ? r.el.closest('.card') || r.el : r.el;
  box.classList.add('strike-in', 'striking');
}
function open(id) {
  const loc = locate(id);
  if (!loc) return;
  closeMenu();
  lastChild[containerKey([])] = loc.path[0];
  for (let i = 0; i < loc.path.length - 1; i++) lastChild[containerKey(loc.path.slice(0, i + 1))] = loc.path[i + 1];
  nav.path = loc.path;
  selId = null;
  pendingAnim = 'in';
  render();
}
function goUp() {
  if (!nav.path.length) return;
  const child = nav.path.pop();
  lastChild[containerKey()] = child;
  selId = child;
  pendingAnim = 'out';
  render();
}
function goWeek() {
  if (!nav.path.length) return;
  const day = nav.path[0];
  nav.path = [];
  lastChild[containerKey()] = day;
  selId = day;
  pendingAnim = 'out';
  render();
}
function goForward() {
  if (selId && rows.some((r) => r.id === selId)) return open(selId);
  const lc = lastChild[containerKey()];
  if (lc && locate(lc)) open(lc);
}
function shiftWeek(n) {
  nav.weekKey = keyOf(addDays(dateOfKey(nav.weekKey), 7 * n));
  nav.path = [];
  selId = null;
  pendingAnim = n > 0 ? 'fwd' : 'back';
  render();
}
// Ctrl+←/→: jump a week but stay at the same level (week view stays week view, a day stays that weekday)
function shiftWeekKeepLevel(n) {
  const { wk, nodes } = resolve();
  if (!nodes.length) return shiftWeek(n);
  const idx = wk.days.indexOf(nodes[0]);
  nav.weekKey = keyOf(addDays(dateOfKey(nav.weekKey), 7 * n));
  nav.path = [curWeek().days[idx].id];
  selId = null;
  pendingAnim = n > 0 ? 'fwd' : 'back';
  render();
}
function shiftDay(n) {
  const { wk, nodes } = resolve();
  if (!nodes.length) return shiftWeek(n);
  let idx = wk.days.indexOf(nodes[0]) + n;
  let key = nav.weekKey;
  if (idx < 0) { key = keyOf(addDays(dateOfKey(key), -7)); idx = 6; }
  if (idx > 6) { key = keyOf(addDays(dateOfKey(key), 7)); idx = 0; }
  nav.weekKey = key;
  nav.path = [ensureWeek(key).days[idx].id];
  selId = null;
  pendingAnim = n > 0 ? 'fwd' : 'back';
  render();
}
function goToday(forceDay) {
  const now = new Date();
  const inWeekView = !nav.path.length && !forceDay;
  const from = (() => { const { wk, nodes } = resolve(); return nodes.length ? addDays(dateOfKey(nav.weekKey), wk.days.indexOf(nodes[0])) : dateOfKey(nav.weekKey); })();
  const dir = keyOf(from) === keyOf(now) ? 'in' : from < now ? 'fwd' : 'back';
  nav.weekKey = keyOf(startOfWeek(now));
  if (inWeekView) { nav.path = []; selId = curWeek().days[now.getDay()].id; }
  else { nav.path = [curWeek().days[now.getDay()].id]; selId = null; }
  pendingAnim = dir;
  render();
}
function goToCategory(value) {
  const now = new Date();
  nav.weekKey = keyOf(startOfWeek(now));
  const day = curWeek().days[now.getDay()];
  const q = String(value || '').trim().toLowerCase();
  const cat = q ? day.children.find((c) => c.title.toLowerCase().includes(q)) : null;
  nav.path = cat ? [day.id, cat.id] : [day.id];
  selId = null;
  pendingAnim = 'in';
  render();
}

/* ================= UI mutations ================= */
function addChild(parent, index, title = '') {
  snapshot();
  const n = newNode(title);
  if (index == null || index > parent.children.length) parent.children.push(n);
  else parent.children.splice(index, 0, n);
  editing = { id: n.id, isNew: true };
  selId = n.id;
  render();
  return n;
}
function addInside(id) { const loc = locate(id); if (loc) addChild(loc.node); }
function addBelow(id) {
  const loc = locate(id);
  if (!loc || isDayDepth(loc.depth)) return;
  snapshot();
  const n = newNode();
  loc.list.splice(loc.index + 1, 0, n);
  editing = { id: n.id, isNew: true };
  selId = n.id;
  render();
}
function addHeading() {
  const { nodes } = resolve();
  if (!nodes.length) return;
  addChild(nodes[nodes.length - 1]);
}
function startRename(id) {
  const loc = locate(id);
  if (!loc || isDayDepth(loc.depth)) return;
  editing = { id, isNew: false };
  render();
}
function toggleDone(id) {
  const loc = locate(id);
  if (!loc || !isCheckable(loc.depth)) return;
  snapshot();
  loc.node.done = !loc.node.done;
  save(); render();
}
/** Del: remove it (a repeating one only from this week). Shift+Del (everywhere): a repeating one from every week. */
function removeNode(id, everywhere, msg, opts = {}) {
  const loc = locate(id);
  if (!loc || isDayDepth(loc.depth)) return;
  if (!opts.now && animateOut([id], () => removeNode(id, everywhere, msg, { now: true }), opts.delay || 0)) return;
  const n = loc.node;
  const name = n.title || 'Untitled';
  snapshot();
  const idx = rows.findIndex((r) => r.id === id);
  const next = rows[idx + 1] && !n.children.some((c) => c.id === rows[idx + 1].id) ? rows[idx + 1] : rows[idx - 1];
  if (everywhere && n.sid) deleteSeries(n.sid);
  else loc.list.splice(loc.index, 1);
  selId = next ? next.id : null;
  if (nav.path.includes(id)) nav.path = nav.path.slice(0, nav.path.indexOf(id));
  save(); render();
  if (msg) showToast(msg, 'Undo', undo);
  else if (everywhere && n.sid) showToast(`Deleted “${name}” from every week`, 'Undo', undo);
  else if (kindOf(n) === 'repeat') showToast(`Removed “${name}” from this week · ${keyLabel('edit.deleteAll') || 'Shift + Del'} removes it from every week`, 'Undo', undo, 4500);
  else showToast(`Deleted “${name}”`, 'Undo', undo);
}
function clearDay(id) {
  const loc = locate(id);
  if (!loc || !loc.node.children.length) return;
  snapshot();
  loc.node.children = [];
  save(); render();
  showToast('Day cleared', 'Undo', undo);
}
function moveNode(id, dir) {
  const loc = locate(id);
  if (!loc || isDayDepth(loc.depth)) return;
  const j = loc.index + dir;
  if (j < 0 || j >= loc.list.length) return;
  snapshot();
  const [n] = loc.list.splice(loc.index, 1);
  loc.list.splice(j, 0, n);
  save(); render();
}
function prevWeekKeyWithContent(key) {
  const ks = Object.keys(db.weeks).filter((k) => k < key && weekHasContent(db.weeks[k])).sort();
  return ks.pop() || null;
}
function copyPreviousWeek(force) {
  const src = prevWeekKeyWithContent(nav.weekKey);
  if (!src) return showToast('No earlier week to copy');
  if (weekHasContent(curWeek()) && !force) {
    return confirmModal('Replace this week?', 'This week already has items. Copying will replace them with the plan from ' + fmtRange(src) + '.', 'Replace', () => copyPreviousWeek(true));
  }
  applyOps([{ op: 'copyWeek', from: src, to: nav.weekKey, mode: 'replace' }], 'Copied ' + fmtRange(src));
}
function copyPreviousDay(dayId) {
  const wk = curWeek();
  const idx = wk.days.findIndex((d) => d.id === dayId);
  if (idx < 0) return;
  const ks = Object.keys(db.weeks).filter((k) => k < nav.weekKey && db.weeks[k].days[idx].children.length).sort();
  const src = ks.pop();
  if (!src) return showToast(`No earlier ${DAY_NAMES[idx]} to copy`);
  snapshot();
  wk.days[idx].children = withRepeatsKept(wk.days[idx].children, copyList(db.weeks[src].days[idx].children)); // keep this week's repeating ones
  save(); render();
}

/* ================= inline editing ================= */
function makeLabel(node, placeholder) {
  if (editing && editing.id === node.id) {
    const inp = wrapInput('edit', 10);
    inp.value = node.title || '';
    inp.placeholder = (placeholder || 'Untitled') + '  ·  Alt+1–4 sets the type';
    inp.spellcheck = false;
    let finished = false;
    const finish = (chain) => { if (finished) return; finished = true; commitEdit(node.id, inp.value, chain); };
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.altKey && !e.ctrlKey && /^[1-4]$/.test(e.key)) { e.preventDefault(); setKind(node.id, KINDS[Number(e.key) - 1]); return; } // type while adding
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => { if (inp.isConnected && !rendering) finish(false); }); // (a re-render swapping the box isn't you leaving it)
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    return inp;
  }
  const lab = el('span', 'label');
  lab.appendChild(el('span', 'lt', node.title || 'Untitled')); // (the strikethrough is drawn on this, so it can animate)
  return lab;
}
function commitEdit(id, value, chain) {
  const cur = editing;
  editing = null;
  const loc = locate(id);
  const val = value.trim();
  if (!loc) { render(); return; }
  if (!val) {
    if (cur && cur.isNew) {
      loc.list.splice(loc.index, 1);
      undoStack.pop(); // creation never happened
      const idx = rows.findIndex((r) => r.id === id);
      selId = rows[idx - 1]?.id || rows[idx + 1]?.id || null;
    }
    render();
    return;
  }
  if (val !== loc.node.title) {
    if (!(cur && cur.isNew)) snapshot();
    loc.node.title = val;
  }
  save();
  if (chain && cur && cur.isNew) {
    const n = newNode();
    loc.list.splice(loc.index + 1, 0, n);
    undoStack.push(stateJSON(withoutNode(n.id))); // cancelling this new row pops cleanly
    redoStack = [];
    editing = { id: n.id, isNew: true };
    selId = n.id;
  } else {
    selId = id;
  }
  render();
}
function withoutNode(id) {
  const copy = JSON.parse(JSON.stringify(db.weeks));
  const strip = (list) => {
    const i = list.findIndex((n) => n.id === id);
    if (i >= 0) { list.splice(i, 1); return true; }
    return list.some((n) => strip(n.children));
  };
  for (const k of Object.keys(copy)) if (copy[k].days.some((d) => strip(d.children))) break;
  return copy;
}

/* ================= archetype UI: tint, chip, 1–4 / scroll to switch, tooltip, reminder time ================= */
const kindCls = (n) => (kindOf(n) === 'normal' ? '' : ' k-' + kindOf(n));
let hoverRowId = null;
content.addEventListener('pointerover', (e) => { const r = e.target.closest && e.target.closest('[data-id]'); hoverRowId = r && content.contains(r) ? r.dataset.id : null; });
content.addEventListener('pointerleave', () => { hoverRowId = null; });
/** The row a type key (1–4) applies to: the one under the mouse, otherwise the selected one. */
const kindTarget = () => (hoverRowId && rows.some((r) => r.id === hoverRowId) ? hoverRowId : selId);

function kindChip(node) {
  const k = kindOf(node);
  const c = el('button', 'kind-chip k-' + k, kindLabel(node));
  c.type = 'button';
  c.tabIndex = -1;
  c.title = `${KIND_INFO[k].name}${k === 'remind' && node.at ? ' at ' + fmtAt(node.at) : ''} — click or scroll to change the type (keys 1–4)${k === 'remind' ? '. Right-click to change the time' : ''}`;
  c.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); }); // keeps typing focus when you set the type while adding
  c.addEventListener('click', (e) => { e.stopPropagation(); cycleKind(node.id, 1); });
  c.addEventListener('contextmenu', (e) => { if (kindOf(node) === 'remind') { e.preventDefault(); e.stopPropagation(); openTimePop(node.id); } });
  let lastWheel = 0;
  c.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (Date.now() - lastWheel < 140) return; // one step per wheel notch
    lastWheel = Date.now();
    cycleKind(node.id, e.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  return c;
}
function cycleKind(id, dir) {
  const loc = locate(id);
  if (!loc) return;
  const i = KINDS.indexOf(kindOf(loc.node));
  setKind(id, KINDS[(i + dir + KINDS.length) % KINDS.length], { quietTime: true });
}
function defaultAt(loc) {
  const { wk } = resolve();
  const di = wk.days.indexOf(findIn(curWeek(), loc.path[0]) ? curWeek().days.find((d) => d.id === loc.path[0]) : null);
  const date = addDays(dateOfKey(nav.weekKey), di < 0 ? 0 : di);
  const now = new Date();
  if (sameDay(date, now)) { const h = Math.min(23, now.getHours() + 1); return `${pad(h)}:00`; }
  return '09:00';
}
/** Change a category's / task's type. Keeps whatever you were typing if it's being added right now. */
function setKind(id, k, opts = {}) {
  const loc = locate(id);
  if (!loc || isDayDepth(loc.depth) || !KINDS.includes(k)) return;
  const n = loc.node;
  if (k === 'repeat') {
    const ra = repeatingAncestor(curWeek(), id);
    if (ra && ra !== n) { kindTip(id, null, `Already repeats with “${ra.title || 'Untitled'}”`); return; }
  }
  const typing = editing && editing.id === id ? content.querySelector('.edit') || headEl.querySelector('.edit') : null;
  if (kindOf(n) !== k) {
    if (!typing) snapshot();
    if (k === 'normal') { delete n.kind; delete n.at; }
    else { n.kind = k; if (k === 'remind') n.at = validAt(n.at) ? n.at : defaultAt(loc); else delete n.at; }
    if (typing) { // being typed right now: just restyle the row, so nothing you typed is touched (it saves with the title)
      const row = rows.find((r) => r.id === id);
      if (row) {
        for (const x of [row.el, row.el.closest('.card')]) if (x && (x === row.el || x.dataset.cid === id)) { x.classList.remove('k-temp', 'k-repeat', 'k-remind'); if (k !== 'normal') x.classList.add('k-' + k); }
        const old = row.el.querySelector(':scope > .kind-chip');
        if (old) old.replaceWith(kindChip(n));
      }
    } else { save(); selId = id; render(); }
  }
  kindTip(id, k);
  if (k === 'remind' && !opts.quietTime && !typing) openTimePop(id);
}
/** Short note next to the row saying which type it is now. */
function kindTip(id, k, text) {
  document.querySelectorAll('.kind-tip').forEach((t) => t.remove());
  const row = rows.find((r) => r.id === id);
  if (!row) return;
  const loc = locate(id);
  const t = el('div', 'kind-tip' + (k ? ' k-' + k : ''));
  if (text) t.textContent = text;
  else {
    const info = KIND_INFO[k];
    t.append(el('b', null, k === 'remind' && loc && loc.node.at ? `Reminder · ${fmtAt(loc.node.at)}` : info.tip), document.createTextNode(' — ' + info.more));
  }
  document.body.appendChild(t);
  const anchor = row.el.querySelector('.kind-chip') || row.el;
  const a = anchor.getBoundingClientRect();
  const w = t.getBoundingClientRect().width;
  t.style.left = Math.max(8, Math.min(innerWidth - w - 8, a.right - w)) + 'px';
  t.style.top = (a.bottom + 6 + 40 > innerHeight ? a.top - 6 - t.offsetHeight : a.bottom + 6) + 'px';
  setTimeout(() => { t.classList.add('leaving'); setTimeout(() => t.remove(), 220); }, 1700);
}
/** "Remind me at …" box for a reminder. */
function openTimePop(id) {
  document.querySelectorAll('.time-pop').forEach((p) => p.remove());
  const loc = locate(id);
  const row = rows.find((r) => r.id === id);
  if (!loc || !row || kindOf(loc.node) !== 'remind') return;
  const pop = el('div', 'time-pop glass-pop');
  pop.appendChild(el('div', 'tp-title', 'Remind me at'));
  const inp = wrapInput('text-in', 3);
  inp.value = fmtAt(loc.node.at);
  inp.placeholder = 'e.g. 9:30 am or 18:00';
  const hint = el('div', 'fd', `${DAY_NAMES[curWeek().days.findIndex((d) => d.id === loc.path[0])] || ''} · Windows shows a notification then`);
  const okb = el('button', 'pill-btn accent', 'Set');
  const rowEl = el('div', 'tp-row'); rowEl.append(inp, okb);
  pop.append(rowEl, hint);
  document.body.appendChild(pop);
  const a = (row.el.querySelector('.kind-chip') || row.el).getBoundingClientRect();
  const pw = pop.getBoundingClientRect().width;
  pop.style.left = Math.max(8, Math.min(innerWidth - pw - 8, a.right - pw)) + 'px';
  pop.style.top = (a.bottom + 8 + pop.offsetHeight > innerHeight ? Math.max(8, a.top - 8 - pop.offsetHeight) : a.bottom + 8) + 'px';
  const close = () => { pop.remove(); document.removeEventListener('mousedown', outside, true); };
  const commit = () => {
    const at = parseTime(inp.value);
    if (!at) { pop.classList.remove('bad'); void pop.offsetWidth; pop.classList.add('bad'); inp.focus(); return; }
    const l = locate(id);
    if (l && l.node.at !== at) { snapshot(); l.node.at = at; save(); render(); }
    close();
    kindTip(id, 'remind');
  };
  okb.onclick = commit;
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
  const outside = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
  inp.focus(); inp.select();
}
function typeMenuItems(id) {
  const loc = locate(id);
  if (!loc) return [];
  const cur = kindOf(loc.node);
  const out = KINDS.map((k, i) => ({ label: KIND_INFO[k].name + (k === 'remind' && cur === 'remind' && loc.node.at ? ` · ${fmtAt(loc.node.at)}` : ''), sc: keyLabel('kind.' + k), current: cur === k, action: () => setKind(id, k) }));
  if (cur === 'remind') out.push('sep', { label: 'Change the time…', action: () => openTimePop(id) });
  return out;
}

/* ----- Resolve all: check off (or remove) a section and everything in it ----- */
const resolveMode = () => (settings && settings.resolveMode === 'remove' ? 'remove' : 'check');
const allDone = (n) => !!n.done && n.children.every(allDone);
function resolveLabel(node) { return allDone(node) ? 'Unresolve all' : 'Resolve all'; }
function resolveButton(node, extraCls) {
  const b = el('button', 'resolve-btn' + (extraCls ? ' ' + extraCls : ''), resolveLabel(node));
  b.type = 'button';
  const name = `“${node.title || 'Untitled'}”`;
  b.title = allDone(node) ? `Un-check ${name} and everything in it` : resolveMode() === 'remove' ? `Remove ${name} and everything in it` : `Check off ${name} and everything in it`;
  b.addEventListener('mousedown', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => { e.stopPropagation(); resolveNode(node.id); });
  return b;
}
/** Resolve a section (and everything in it): check it all off, or remove it (setting). Already resolved → un-check it all. */
function resolveNode(id) {
  const loc = locate(id);
  if (!loc || isDayDepth(loc.depth)) return;
  const n = loc.node;
  const v = !allDone(n);
  if (v && resolveMode() === 'remove') { strikeNow(id); removeNode(id, false, `Resolved “${n.title || 'Untitled'}”`, { delay: uiAnims() ? 260 : 0 }); return; } // the line draws, then it folds away
  snapshot();
  const setAll = (x) => { x.done = v; x.children.forEach(setAll); };
  setAll(n);
  save(); render();
  showToast(v ? `Resolved “${n.title || 'Untitled'}”` : `Unresolved “${n.title || 'Untitled'}”`, 'Undo', undo);
}

/* ================= drag & drop =================
 * Grab a task by its circle (or bullet) and drop it in any category of the view; in the week view grab a category
 * by its bullet and drop it on any day. Hold Shift while dropping to copy it instead of moving it. Esc cancels. */
let dnd = null;
let dndEndedAt = 0;
function dragHandle(handle, id, mode) {
  handle.classList.add('drag-handle');
  handle.title = 'Drag to move · Shift + drag to copy';
  handle.addEventListener('mousedown', (e) => { if (e.button === 0) e.preventDefault(); }); // a drag from here never selects text
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || editing) return;
    const sx = e.clientX, sy = e.clientY;
    let last = e;
    const move = (ev) => {
      last = ev;
      if (!dnd) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return; startDrag(id, mode, handle, ev); }
      dragMove(ev);
    };
    const up = (ev) => { done(); if (dnd) dragDrop(ev); };
    const key = (ev) => {
      if (!dnd) return;
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); done(); dragEnd(); return; }
      if (ev.key === 'Shift') { ev.preventDefault(); dragMove({ clientX: last.clientX, clientY: last.clientY, shiftKey: ev.type === 'keydown' }); }
    };
    const done = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
  });
}
function startDrag(id, mode, handle, ev) {
  const src = handle.closest('.row');
  const r = src.getBoundingClientRect();
  const ghost = src.cloneNode(true);
  ghost.classList.add('drag-ghost');
  ghost.classList.remove('sel');
  ghost.style.width = r.width + 'px';
  const badge = el('span', 'drag-badge', 'Copy');
  ghost.appendChild(badge);
  document.body.appendChild(ghost);
  const line = el('div', 'drop-line');
  document.body.appendChild(line);
  src.classList.add('drag-src');
  document.body.classList.add('dragging-row');
  window.getSelection().removeAllRanges();
  dnd = { id, mode, src, ghost, line, badge, dx: ev.clientX - r.left, dy: ev.clientY - r.top, target: null, scroll: 0 };
  dnd.timer = setInterval(() => { if (dnd && dnd.scroll) { scroller().scrollTop += dnd.scroll; dragMove(dnd.lastEv); } }, 30);
}
/** Where a drop at this point would go: { parentId, index, lineRect } */
function dropTarget(x, y) {
  const wk = curWeek();
  if (dnd.mode === 'cat') { // week view: any day
    for (const wr of content.querySelectorAll('.week-row')) {
      const b = wr.getBoundingClientRect();
      if (y < b.top - 4 || y > b.bottom + 4) continue;
      const day = wk.days[Number(wr.dataset.day)];
      const items = [...wr.querySelectorAll('.week-list > .row')].filter((r) => r.dataset.id !== dnd.id);
      const list = wr.querySelector('.week-list') || wr.querySelector('.week-empty') || wr;
      const lb = list.getBoundingClientRect();
      let index = items.length, ref = null, after = true;
      for (let i = 0; i < items.length; i++) { const ib = items[i].getBoundingClientRect(); if (y < ib.top + ib.height / 2) { index = i; ref = items[i]; after = false; break; } }
      if (!ref && items.length) ref = items[items.length - 1];
      const rb = ref ? ref.getBoundingClientRect() : lb;
      const real = ref ? day.children.findIndex((c) => c.id === ref.dataset.id) + (after ? 1 : 0) : 0;
      return { parentId: day.id, index: real < 0 ? index : real, line: { x: lb.left, w: Math.max(80, lb.width), y: ref ? (after ? rb.bottom : rb.top) : lb.top + lb.height / 2 } };
    }
    return null;
  }
  // day / item view: any category card
  for (const card of content.querySelectorAll('.card')) {
    const b = card.getBoundingClientRect();
    if (y < b.top - 6 || y > b.bottom + 6 || x < b.left - 30 || x > b.right + 30) continue;
    const pid = card.dataset.cid;
    if (pid === dnd.id) return null; // not into itself
    const head = findIn(wk, pid);
    if (!head || containsNode(findIn(wk, dnd.id).node, head.node)) return null;
    const items = [...card.querySelectorAll('.card-body > .row')].filter((r) => r.dataset.id !== dnd.id);
    const hb = card.querySelector('.card-head').getBoundingClientRect();
    let ref = null, after = true;
    if (y > hb.bottom - 2) for (let i = 0; i < items.length; i++) { const ib = items[i].getBoundingClientRect(); if (y < ib.top + ib.height / 2) { ref = items[i]; after = false; break; } }
    if (y <= hb.bottom - 2 && items.length) { ref = items[0]; after = false; } // on the heading → first
    else if (!ref && items.length) ref = items[items.length - 1];
    const real = ref ? head.node.children.findIndex((c) => c.id === ref.dataset.id) + (after ? 1 : 0) : head.node.children.length;
    const rb = ref ? ref.getBoundingClientRect() : hb;
    return { parentId: pid, index: real, line: { x: b.left + 12, w: b.width - 24, y: ref ? (after ? rb.bottom : rb.top) : hb.bottom } };
  }
  return null;
}
function dragMove(ev) {
  if (!dnd) return;
  dnd.lastEv = { clientX: ev.clientX, clientY: ev.clientY, shiftKey: ev.shiftKey };
  dnd.ghost.style.transform = `translate(${ev.clientX - dnd.dx}px, ${ev.clientY - dnd.dy}px)`;
  dnd.copy = !!ev.shiftKey;
  dnd.ghost.classList.toggle('copy', dnd.copy);
  const cb = scroller().getBoundingClientRect();
  const top = stickyAIH() ? aiBarEl.getBoundingClientRect().bottom : cb.top;
  dnd.scroll = ev.clientY < top + 36 ? -10 : ev.clientY > cb.bottom - 36 ? 10 : 0;
  dnd.target = dropTarget(ev.clientX, ev.clientY);
  const L = dnd.line;
  if (dnd.target) { L.hidden = false; L.style.left = dnd.target.line.x + 'px'; L.style.width = dnd.target.line.w + 'px'; L.style.top = dnd.target.line.y - 1 + 'px'; }
  else L.hidden = true;
}
function dragEnd() {
  if (!dnd) return;
  clearInterval(dnd.timer);
  dnd.ghost.remove(); dnd.line.remove();
  dnd.src.classList.remove('drag-src');
  document.body.classList.remove('dragging-row');
  dnd = null;
  dndEndedAt = Date.now();
}
function dragDrop(ev) {
  const d = dnd;
  const copy = !!ev.shiftKey;
  dragEnd();
  if (!d.target) return;
  const wk = curWeek();
  const loc = findIn(wk, d.id);
  const destNode = wk.days.find((x) => x.id === d.target.parentId) || (findIn(wk, d.target.parentId) || {}).node;
  if (!loc || !destNode) return;
  let idx = Math.max(0, Math.min(d.target.index, destNode.children.length));
  if (copy) {
    snapshot();
    const c = cloneNode(loc.node);
    destNode.children.splice(idx, 0, c);
    selId = c.id;
    save(); render();
    showToast(`Copied “${loc.node.title || 'Untitled'}”${kindOf(loc.node) === 'repeat' ? ' · the copy repeats on its own' : ''}`, 'Undo', undo);
    return;
  }
  if (containsNode(loc.node, destNode)) return;
  if (loc.list === destNode.children) { if (loc.index < idx) idx--; if (idx === loc.index) return; }
  snapshot();
  loc.list.splice(loc.index, 1);
  destNode.children.splice(idx, 0, loc.node);
  selId = d.id;
  save(); render();
  const row = rows.find((r) => r.id === d.id);
  if (row) { row.el.classList.remove('flash'); void row.el.offsetWidth; row.el.classList.add('flash'); }
}

/* ----- clicking a task / category resolves it; double-clicking opens it ----- */
const DBL_MS = 450;
let clickResolved = null; // { id, at, undoLen } — undone again if that click turns out to be a double-click
const CLICK_MS = 190; // a click resolves after this tiny pause, so a double-click opens without flashing the strikethrough
function cancelPendingClick(id) { const t = pendingRemove.get(id); if (t) { clearTimeout(t); pendingRemove.delete(id); } }
function clickToResolve(rowEl, id) {
  rowEl.addEventListener('mousedown', (e) => { if (e.detail > 1) { e.preventDefault(); cancelPendingClick(id); } }); // 2nd press: it's a double-click (and don't select a word)
  rowEl.addEventListener('click', (e) => {
    if (e.detail !== 1) return; // 2nd click of a double-click
    const loc = locate(id);
    if (!loc) return;
    cancelPendingClick(id);
    clickResolved = null; // a new click: only *its* resolve may be taken back by a double-click
    // removing can't be taken back mid-double-click, so it waits the full double-click time; resolving waits just a moment
    const removing = !allDone(loc.node) && resolveMode() === 'remove';
    const t = setTimeout(() => {
      pendingRemove.delete(id);
      if (removing) { resolveNode(id); return; }
      const undoLen = undoStack.length;
      resolveNode(id);
      clickResolved = { id, at: Date.now(), undoLen };
    }, removing ? DBL_MS : CLICK_MS);
    pendingRemove.set(id, t);
  });
  rowEl.addEventListener('dblclick', (e) => {
    e.preventDefault();
    cancelPendingClick(id);
    if (clickResolved && clickResolved.id === id && Date.now() - clickResolved.at < 1500 && undoStack.length === clickResolved.undoLen + 1) {
      restoreState(undoStack.pop()); // take back the first click's resolve
      save(); hideToast();
    }
    clickResolved = null;
    open(id);
  });
}
const pendingRemove = new Map();

/* ================= rendering ================= */
function addRow(id, elm, kind, group, depth) {
  rows.push({ id, el: elm, kind, group, depth });
  elm.dataset.id = id;
  elm.addEventListener('mousedown', () => { selId = id; });
  elm.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    selId = id; applySel(false);
    rowMenu(id, e.clientX, e.clientY);
  });
}

function rememberView() {
  try { localStorage.setItem('wp-last-view', JSON.stringify({ weekKey: nav.weekKey, path: nav.path })); } catch (_) {}
}
let rendering = false;
function render() {
  rendering = true;
  try { renderNow(); } finally { rendering = false; }
}
function renderNow() {
  if (IS_SETTINGS_WIN) return;
  const { wk, nodes } = resolve();
  rememberView();
  const viewKey = nav.weekKey + '/' + nav.path.join('/');
  const sameView = viewKey === lastViewKey;
  const scroll = scroller().scrollTop;
  const before = sameView ? prevRowState : null; // what was on screen, to animate what changed
  rows = [];

  renderHead(wk, nodes);
  renderTitlebarLeft(wk, nodes);
  const wrap = el('div', 'view');
  if (!nodes.length) renderWeek(wrap, wk);
  else renderNodeView(wrap, wk, nodes);
  content.replaceChildren(wrap);

  if (!sameView && pendingAnim && uiAnims()) {
    // going somewhere: next/previous slide in from that side, into something zooms in, back out zooms out
    wrap.classList.add('view-enter', pendingAnim);
    headEl.querySelector('.titles')?.classList.add('h-enter', pendingAnim);
  }
  pendingAnim = null;
  if (before && uiAnims()) {
    for (const r of rows) {
      const was = before.get(r.id);
      const done = r.el.classList.contains('done');
      const box = r.el.classList.contains('card-head') ? r.el.closest('.card') || r.el : r.el;
      if (was === undefined) box.classList.add('row-in');               // just added: pops in
      else if (!was && done) r.el.classList.add('strike-in');           // just resolved: the line draws across
      else if (was && !done) r.el.classList.add('unstrike-in');         // un-resolved: the line goes away
    }
  }
  prevRowState = new Map(rows.map((r) => [r.id, r.el.classList.contains('done')]));
  scroller().scrollTop = sameView ? scroll : 0;
  lastViewKey = viewKey;
  if (!sameView) { dock.lastSt = content.scrollTop; requestAnimationFrame(() => evalDock('view')); } // a new view starts at the top, AI bar in place

  if (!selId || !rows.some((r) => r.id === selId)) {
    const lc = lastChild[containerKey()];
    selId = rows.some((r) => r.id === lc) ? lc : rows[0]?.id || null;
  }
  autoFit();
  applySel(true);
  renderHint(nodes);

  const inp = content.querySelector('.edit') || headEl.querySelector('.edit');
  if (inp) { inp.focus({ preventScroll: true }); inp.select(); if (content.contains(inp)) revealRow(inp.closest('.row') || inp); }
  else if (document.activeElement === document.body || !document.activeElement) content.focus({ preventScroll: true });
}

function applySel(scroll) {
  for (const r of rows) r.el.classList.toggle('sel', r.id === selId);
  if (scroll) {
    const r = rows.find((x) => x.id === selId);
    if (r && document.body.classList.contains('kb')) revealRow(r.el);
  }
}
// Bring a row into view. In small-window page mode the AI bar sticks to the top
// of the scroll area, so the row has to land below it, not underneath it.
function revealRow(el) {
  if (!el) return;
  if (!document.body.classList.contains('page-scroll')) { el.scrollIntoView({ block: 'nearest' }); return; }
  const pr = pageEl.getBoundingClientRect();
  const top = pr.top + stickyAIH() + 6;
  const bottom = pr.bottom - 6;
  const r = el.getBoundingClientRect();
  if (r.top < top) pageEl.scrollTop -= top - r.top;
  else if (r.bottom > bottom) pageEl.scrollTop += Math.min(r.bottom - bottom, r.top - top);
}

function navButtons(prevTitle, nextTitle, onPrev, onNext) {
  const box = el('div', 'h-actions');
  const p = el('button', 'pill-btn round'); p.title = prevTitle; p.appendChild(el('span', 'chev l')); p.onclick = onPrev;
  const t = el('button', 'pill-btn', 'Today'); t.onclick = () => goToday();
  const n = el('button', 'pill-btn round'); n.title = nextTitle; n.appendChild(el('span', 'chev r')); n.onclick = onNext;
  box.append(p, t, n);
  return box;
}

function renderHead(wk, nodes) {
  headEl.replaceChildren();
  const titles = el('div', 'titles');
  const now = new Date();
  if (!nodes.length) {
    titles.append(el('div', 'h-title', 'Weekly Plan'), el('div', 'h-sub', fmtRange(nav.weekKey)));
    headEl.append(titles, navButtons(`Previous week  ${keyLabel('nav.prevWeek')}`, `Next week  ${keyLabel('nav.nextWeek')}`, () => shiftWeek(-1), () => shiftWeek(1)));
    return;
  }
  const dayIdx = wk.days.indexOf(nodes[0]);
  const date = addDays(dateOfKey(nav.weekKey), dayIdx);

  const crumbs = el('div', 'crumbs');
  const trail = [{ label: 'Weekly Plan', path: [] }];
  nodes.slice(0, -1).forEach((n, i) => trail.push({ label: i === 0 ? DAY_NAMES[dayIdx] : (n.title || 'Untitled'), path: nav.path.slice(0, i + 1) }));
  trail.forEach((t, i) => {
    if (i) crumbs.appendChild(el('span', 'sep', '/'));
    const b = el('button', null, t.label);
    b.onclick = () => {
      const child = nav.path[t.path.length];
      nav.path = t.path.slice();
      lastChild[containerKey()] = child;
      selId = child;
      pendingAnim = 'out';
      render();
    };
    crumbs.appendChild(b);
  });
  titles.appendChild(crumbs);

  const sub = el('div', 'h-sub');
  // the clock only makes sense on today's page; other days just show their date
  const isToday = keyOf(date) === keyOf(now);
  const withTime = (text) => (isToday ? [`${text}  ·  `, el('span', 'time', fmtTime(now))] : [text]);
  if (nodes.length === 1) {
    titles.appendChild(el('div', 'h-title', DAY_NAMES[dayIdx]));
    sub.append(...withTime(`${MON_L[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`));
  } else {
    const cur = nodes[nodes.length - 1];
    const t = el('div', 'h-title');
    t.dataset.editable = '1';
    t.title = 'Double-click to rename';
    t.appendChild(makeLabel(cur));
    t.addEventListener('dblclick', () => startRename(cur.id));
    titles.appendChild(t);
    sub.append(...withTime(`${DAY_NAMES[dayIdx]}, ${MON_L[date.getMonth()]} ${date.getDate()}`));
  }
  titles.appendChild(sub);
  headEl.append(titles, navButtons(`Previous day  ${keyLabel('nav.prevDay')}`, `Next day  ${keyLabel('nav.nextDay')}`, () => shiftDay(-1), () => shiftDay(1)));
}

// Compact widget: a one-line header lives in the title bar
// Top-left: a Back button (one level up — like Shift+←) in any view below the week. In compact mode, also a one-line header.
function renderTitlebarLeft(wk, nodes) {
  tbLeft.replaceChildren();
  if (nodes.length) {
    const back = el('button', 'tb-back');
    const parent = nodes.length > 1 ? `“${nodes[nodes.length - 2].title || DAY_NAMES[wk.days.indexOf(nodes[0])] || 'Untitled'}”` : 'the week';
    back.title = `Back to ${parent}${keyLabel('nav.back') ? `  ${keyLabel('nav.back')}` : ''}`;
    back.append(el('span', 'chev l'), el('span', 'tb-back-label', 'Back'));
    back.onclick = goUp;
    tbLeft.appendChild(back);
  }
  if (!winState.compact) return;
  const t = el('div', 'tb-text');
  if (!nodes.length) {
    t.append(el('b', null, 'Week'), ` ${fmtRange(nav.weekKey).replace(/, \d{4}$/, '')}`);
  } else {
    const dayIdx = wk.days.indexOf(nodes[0]);
    const date = addDays(dateOfKey(nav.weekKey), dayIdx);
    if (nodes.length === 1) {
      t.append(el('b', null, `${DAY_SHORT[dayIdx]}, ${MON_S[date.getMonth()]} ${date.getDate()}`));
      if (keyOf(date) === keyOf(new Date())) t.append('  ·  ', el('span', 'time', fmtTime(new Date()))); // clock on today only
    } else {
      t.append(el('b', null, nodes[nodes.length - 1].title || 'Untitled'), `  ·  ${DAY_SHORT[dayIdx]}`);
    }
  }
  tbLeft.appendChild(t);
}

function renderWeek(wrap, wk) {
  const today = new Date();
  const start = dateOfKey(nav.weekKey);

  if (!weekHasContent(wk) && prevWeekKeyWithContent(nav.weekKey)) {
    const b = el('div', 'banner');
    b.appendChild(el('span', null, 'This week is empty.'));
    const btn = el('button', 'pill-btn accent', 'Copy last week');
    btn.onclick = () => copyPreviousWeek();
    b.appendChild(btn);
    wrap.appendChild(b);
  }

  const week = el('div', 'week');
  wk.days.forEach((day, i) => {
    const date = addDays(start, i);
    const isToday = sameDay(date, today);
    const row = el('div', 'week-row');
    row.dataset.day = String(i);

    const name = el('div', 'day-name' + (isToday ? ' today' : ''), DAY_NAMES[i]);
    name.onclick = () => open(day.id);
    addRow(day.id, name, 'head', day.id, 0);

    const dt = el('div', 'week-date' + (isToday ? ' today' : ''), `${MON_S[date.getMonth()]} ${date.getDate()}`);
    row.append(name, dt, el('div', 'vdiv'));

    if (day.children.length) {
      const list = el('div', 'week-list');
      for (const cat of day.children) {
        const r = el('div', 'row' + kindCls(cat) + (cat.done ? ' done' : ''));
        const dot = el('span', 'dot');
        r.appendChild(dot);
        r.appendChild(makeLabel(cat, 'Category name'));
        r.appendChild(kindChip(cat));
        dragHandle(dot, cat.id, 'cat');
        if (!(editing && editing.id === cat.id)) clickToResolve(r, cat.id);
        addRow(cat.id, r, 'item', day.id, 1);
        list.appendChild(r);
      }
      row.appendChild(list);
    } else {
      const e = el('div', 'week-empty', 'Add category');
      e.onclick = () => addChild(day);
      row.appendChild(e);
    }
    week.appendChild(row);
  });
  wrap.appendChild(week);
}

function renderNodeView(wrap, wk, nodes) {
  const container = nodes[nodes.length - 1];
  const depth = nodes.length - 1; // 0 = day
  const headDepth = depth + 1;
  const itemDepth = depth + 2;
  const isDay = depth === 0;
  const headNoun = isDay ? 'category' : 'item';

  if (!container.children.length) {
    const es = el('div', 'empty-state');
    es.appendChild(el('div', 'big', isDay ? `Nothing planned for ${DAY_NAMES[wk.days.indexOf(container)]}` : 'No items yet'));
    es.appendChild(el('div', 'small', isDay ? 'Add a category like Workout or Meals, then list what goes under it.' : 'Add items to break this down further.'));
    const a = el('div', 'actions');
    const add = el('button', 'pill-btn accent', isDay ? 'Add category' : 'Add item');
    add.onclick = () => addChild(container);
    a.appendChild(add);
    if (isDay) {
      const idx = wk.days.indexOf(container);
      const has = Object.keys(db.weeks).some((k) => k < nav.weekKey && db.weeks[k].days[idx].children.length);
      if (has) {
        const cp = el('button', 'pill-btn', `Copy last ${DAY_NAMES[idx]}`);
        cp.onclick = () => copyPreviousDay(container.id);
        a.appendChild(cp);
      }
    }
    es.appendChild(a);
    wrap.appendChild(es);
    return;
  }

  const cards = el('div', 'cards');
  for (const head of container.children) {
    const card = el('div', 'card' + kindCls(head));
    card.dataset.cid = head.id;
    const hr = el('div', 'row card-head' + kindCls(head) + (head.done ? ' done' : '') + (isDay || head.children.length ? ' colon' : ''));
    if (isCheckable(headDepth)) { const cb = checkbox(head); hr.appendChild(cb); dragHandle(cb, head.id, 'item'); }
    hr.appendChild(makeLabel(head, isDay ? 'Category name' : 'Item'));
    hr.appendChild(kindChip(head));
    if (head.children.length) {
      hr.appendChild(el('span', 'meta', isCheckable(itemDepth) ? `${doneCount(head)}/${head.children.length}` : String(head.children.length)));
    }
    if (!(editing && editing.id === head.id)) clickToResolve(hr, head.id);
    addRow(head.id, hr, 'head', head.id, headDepth);
    card.appendChild(hr);

    const body = el('div', 'card-body');
    for (const item of head.children) {
      const r = el('div', 'row' + kindCls(item) + (item.done ? ' done' : ''));
      const handle = isCheckable(itemDepth) ? checkbox(item) : el('span', 'dot');
      r.appendChild(handle);
      dragHandle(handle, item.id, 'item');
      r.appendChild(makeLabel(item, 'Item'));
      r.appendChild(kindChip(item));
      if (item.children.length) {
        r.appendChild(el('span', 'meta', `${doneCount(item)}/${item.children.length}`));
        r.appendChild(el('span', 'more'));
      }
      if (!(editing && editing.id === item.id)) clickToResolve(r, item.id);
      addRow(item.id, r, 'item', head.id, itemDepth);
      body.appendChild(r);
    }
    // leaf items stay a compact single line; add sub-items via N, right-click, or by opening them
    if (head.children.length || !isCheckable(headDepth)) {
      const foot = el('div', 'card-foot');
      const g = el('div', 'ghost' + (head.children.length ? '' : ' always'));
      g.append(el('span', 'plus'), el('span', null, 'Add item'));
      g.onclick = () => addChild(head);
      foot.appendChild(g);
      foot.appendChild(resolveButton(head)); // under every section
      body.appendChild(foot);
    } else hr.insertBefore(resolveButton(head, 'inline'), hr.querySelector('.kind-chip'));
    if (body.children.length) card.appendChild(body);
    else card.classList.add('leaf');
    cards.appendChild(card);
  }
  wrap.appendChild(cards);

  const addCat = el('div', 'ghost add-cat');
  addCat.append(el('span', 'plus'), el('span', null, `Add ${headNoun}`));
  addCat.onclick = () => addChild(container);
  if (isDay) wrap.appendChild(addCat);
  else { const f = el('div', 'view-foot'); f.append(addCat, resolveButton(container)); wrap.appendChild(f); }
}

function checkbox(node) {
  const c = el('span', 'check' + (node.done ? ' on' : ''));
  c.setAttribute('role', 'checkbox');
  c.setAttribute('aria-checked', node.done ? 'true' : 'false');
  c.addEventListener('click', (e) => { e.stopPropagation(); toggleDone(node.id); });
  return c;
}

function renderHint(nodes) {
  const show = !settings || settings.showHints !== false;
  hintEl.hidden = !show;
  if (!show) return;
  const parts = [['↑↓←→', 'Move']];
  const add = (id, d) => { const k = keyLabel(id); if (k) parts.push([k, d]); };
  add('nav.open', 'Open'); add('nav.back', 'Back'); add('nav.nextWeek', 'Week'); add('edit.add', 'Add');
  if (nodes.length) add('edit.toggle', 'Done');
  add('win.hide', 'Hide'); add('app.keys', 'Keys');
  parts.push(['Click', 'Resolve'], ['2 clicks', 'Open']);
  const x = el('button', 'hint-x', '×');
  x.type = 'button';
  x.title = 'Hide the key hints (Settings → General brings them back)';
  x.onclick = () => setShowHints(false, true);
  hintEl.replaceChildren(...parts.map(([k, d]) => {
    const s = el('span');
    s.append(el('span', 'kbd', k), d);
    return s;
  }), x);
}
function setShowHints(v, fromX) {
  if (settings) settings.showHints = v;
  api.setSettings({ showHints: v });
  const { nodes } = resolve();
  renderHint(nodes);
  autoFit();
  if (settingsOpen && settingsTab === 'general' && settingsDraw) settingsDraw();
  if (fromX) showToast('Key hints hidden', 'Show again', () => setShowHints(true));
}

/* ================= spatial keyboard navigation ================= */
function selectRow(r) { if (!r) return; selId = r.id; applySel(true); }
function curRow() { return rows.find((r) => r.id === selId) || null; }
function moveVertical(d) {
  if (!rows.length) return;
  const cur = curRow();
  if (!cur) return selectRow(rows[0]);
  // week view is a grid: ↑/↓ stays in its column (days, or categories)
  const col = nav.path.length ? rows : rows.filter((r) => r.kind === cur.kind);
  const i = col.indexOf(cur) + d;
  if (i >= 0 && i < col.length) selectRow(col[i]);
}
function moveHorizontal(d) {
  const cur = curRow();
  if (!cur) return selectRow(rows[0]);
  if (d < 0 && cur.kind === 'item') {
    lastItemOf[cur.group] = cur.id;
    selectRow(rows.find((r) => r.id === cur.group));
  } else if (d > 0 && cur.kind === 'head') {
    const items = rows.filter((r) => r.kind === 'item' && r.group === cur.id);
    if (!items.length) return;
    selectRow(items.find((r) => r.id === lastItemOf[cur.id]) || items[0]);
  }
}

/* ================= fitting ================= */
// shrink text so the whole view fits the window (scroll only as a last resort)
/** Short window? Then the whole page scrolls (header scrolls away, AI bar sticks) instead of squeezing the plan
 *  into a sliver under a header that can't move. */
function updatePageScroll() {
  if (IS_SETTINGS_WIN) return;
  const b = document.body.classList;
  const ai = aiBarEl.hidden ? 0 : aiBarEl.offsetHeight;
  const fixed = (headEl.offsetParent ? headEl.offsetHeight : 0) + ai + 1;
  const room = pageEl.clientHeight - fixed; // what the plan would get with the header in place
  const want = !winState.compact && (b.contains('page-scroll') ? room < 250 : room < 200); // (a little slack so it doesn't flicker)
  if (want !== b.contains('page-scroll')) {
    const y = scroller().scrollTop;
    b.toggle('page-scroll', want);
    // docked AI bar: its empty place is closed in the normal layout, kept in the page layout
    if (dock.on && !dock.anim) setCollapse(want ? 0 : dock.barH);
    scroller().scrollTop = want ? y + (y ? fixed : 0) : Math.max(0, y - fixed);
    dock.lastSt = content.scrollTop;
    requestAnimationFrame(() => evalDock('mode'));
  }
  syncStickyVar();
}
function autoFit() {
  const view = content.querySelector('.view');
  if (!view) return;
  updatePageScroll();
  const baseMin = winState.compact ? 0.72 : nav.path.length ? 0.8 : 0.62;
  // with bigger text chosen in Settings, squeezing to fit gives way to scrolling, so the text really gets bigger
  const fsUp = Math.max(0, Math.min(1, ((settings && settings.fontScale) || 1) - 1) / 0.1);
  const minFit = baseMin + (0.96 - baseMin) * Math.min(1, fsUp);
  const cs = getComputedStyle(content);
  const pageMode = document.body.classList.contains('page-scroll');
  // in a short window the plan gets the page's height under the sticky AI bar (and scrolls with the page)
  // (the room a docked AI bar frees up doesn't count — so docking it never changes the plan's size)
  const avail = (pageMode ? pageEl.clientHeight - (aiBarEl.hidden ? 0 : aiBarEl.offsetHeight) : content.clientHeight - dock.collapse) - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  let fit = 1;
  content.style.setProperty('--fit', '1');
  document.body.classList.add('measure-view');
  for (let i = 0; i < 4; i++) {
    const need = view.getBoundingClientRect().height;
    if (need <= avail + 0.5) break;
    const next = Math.max(minFit, fit * (avail / need) * 0.995);
    if (Math.abs(next - fit) < 0.004) break;
    fit = next;
    content.style.setProperty('--fit', fit.toFixed(4));
    if (fit === minFit) break;
  }
  document.body.classList.remove('measure-view');
  placeDocked();
}
let fitRaf = 0;
new ResizeObserver(() => {
  if (fitRaf) return;
  fitRaf = requestAnimationFrame(() => { fitRaf = 0; autoFit(); });
}).observe(pageEl);

// resize the window's height to hug what's on screen
async function fitToContent() {
  resetDock(); // measure with the AI bar in its place
  for (let pass = 0; pass < 3; pass++) {
    content.style.setProperty('--fit', '1');
    document.body.classList.add('measure');
    let h = 0;
    for (const c of $('#shell').children) {
      const cs = getComputedStyle(c);
      if (cs.display === 'none') continue;
      h += c.getBoundingClientRect().height + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
    }
    document.body.classList.remove('measure');
    h = Math.ceil(h) + 2;
    if (Math.abs(h - innerHeight) <= 2) break;
    await api.cmd('fitHeight', h);
    await new Promise((r) => setTimeout(r, 140));
  }
  autoFit();
}

/* ================= menus ================= */
let menuItems = [];
let menuHot = -1;
let menuStack = [];
function showMenu(items, x, y, keepStack) {
  if (!keepStack) menuStack = [];
  menuEl.replaceChildren();
  menuItems = [];
  menuHot = -1;
  for (const it of items) {
    if (it === 'sep') { menuEl.appendChild(el('div', 'msep')); continue; }
    if (it.header) { menuEl.appendChild(el('div', 'mh', it.header)); continue; }
    const b = el('button', 'mi' + (it.danger ? ' danger' : '') + (it.sub ? ' has-sub' : '') + (it.current ? ' current' : ''));
    b.appendChild(el('span', null, it.label));
    if (it.sc) b.appendChild(el('span', 'sc' + (it.on ? ' on' : ''), it.sc));
    else if (it.sub) b.appendChild(el('span', 'sc', '›'));
    if (it.disabled) b.disabled = true;
    b.onclick = (e) => {
      e.stopPropagation();
      if (it.sub) { menuStack.push({ items, x, y }); showMenu([{ label: '‹  Back', back: true, action: menuBack }, 'sep', ...it.sub()], x, y, true); return; }
      if (it.back) return menuBack();
      if (!it.keepOpen) closeMenu();
      it.action && it.action();
    };
    b._item = it;
    menuItems.push(b);
    menuEl.appendChild(b);
  }
  menuEl.hidden = false;
  scrimEl.hidden = false;
  menuEl.style.left = '0px'; menuEl.style.top = '0px';
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.max(6, Math.min(x, innerWidth - r.width - 6)) + 'px';
  menuEl.style.top = Math.max(6, Math.min(y, innerHeight - r.height - 6)) + 'px';
}
function menuBack() {
  const prev = menuStack.pop();
  if (prev) showMenu(prev.items, prev.x, prev.y, true); else closeMenu();
}
function closeMenu() { menuEl.hidden = true; scrimEl.hidden = true; menuItems = []; menuStack = []; }
// Clicking anywhere outside the menu closes it — including the title bar (a drag area that
// normally swallows clicks), so a transparent no-drag layer sits under the open menu.
scrimEl.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); closeMenu(); });
scrimEl.addEventListener('contextmenu', (e) => { e.preventDefault(); closeMenu(); });
window.addEventListener('blur', () => closeMenu());
document.addEventListener('mousedown', (e) => { if (!menuEl.hidden && !menuEl.contains(e.target)) closeMenu(); });

function rowMenu(id, x, y) {
  const loc = locate(id);
  if (!loc) return;
  if (isDayDepth(loc.depth)) {
    showMenu([
      { label: 'Open', sc: keyLabel('nav.open'), action: () => open(id) },
      { label: 'Add category', sc: keyLabel('edit.add'), action: () => addInside(id) },
      { label: `Copy last ${DAY_NAMES[curWeek().days.indexOf(loc.node)]}`, action: () => copyPreviousDay(id), disabled: !!loc.node.children.length },
      'sep',
      { label: 'Clear day', danger: true, action: () => clearDay(id), disabled: !loc.node.children.length },
    ], x, y);
    return;
  }
  const noun = loc.depth === 1 ? 'category' : 'item';
  const kind = rows.find((r) => r.id === id)?.kind;
  const items = [
    { label: 'Open', sc: keyLabel('nav.open'), action: () => open(id) },
    { label: 'Rename', sc: keyLabel('edit.rename'), action: () => startRename(id) },
    { label: `Type: ${KIND_INFO[kindOf(loc.node)].name}`, sub: () => typeMenuItems(id) },
    { label: 'Add item inside', sc: kind === 'head' ? keyLabel('edit.add') : '', action: () => addInside(id) },
    { label: `Add ${noun} below`, sc: kind === 'item' ? keyLabel('edit.add') : '', action: () => addBelow(id) },
  ];
  if (isCheckable(loc.depth)) items.push({ label: loc.node.done ? 'Mark not done' : 'Mark done', sc: keyLabel('edit.toggle'), action: () => toggleDone(id) });
  items.push(
    'sep',
    { label: 'Move up', sc: keyLabel('edit.moveUp'), action: () => moveNode(id, -1), disabled: loc.index === 0 },
    { label: 'Move down', sc: keyLabel('edit.moveDown'), action: () => moveNode(id, 1), disabled: loc.index === loc.list.length - 1 },
    { label: resolveLabel(loc.node), sc: keyLabel('edit.resolve'), action: () => resolveNode(id) },
    'sep',
  );
  if (kindOf(loc.node) === 'repeat') items.push(
    { label: 'Delete from this week', sc: keyLabel('edit.delete'), danger: true, action: () => removeNode(id) },
    { label: 'Delete from every week', sc: keyLabel('edit.deleteAll'), danger: true, action: () => removeNode(id, true) },
  );
  else items.push({ label: 'Delete', sc: keyLabel('edit.delete'), danger: true, action: () => removeNode(id) });
  showMenu(items, x, y);
}

const ANCHOR_LABELS = [
  ['top-left', 'Top left'], ['top', 'Top'], ['top-right', 'Top right'],
  ['left', 'Left'], ['center', 'Center'], ['right', 'Right'],
  ['bottom-left', 'Bottom left'], ['bottom', 'Bottom'], ['bottom-right', 'Bottom right'],
  ['left-side', 'Left side, full height'], ['right-side', 'Right side, full height'],
];
function positionItems() {
  return [
    ...ANCHOR_LABELS.map(([a, label]) => ({ label, action: () => api.cmd('anchor', a) })),
    'sep',
    { label: 'Move to next display', sc: keyLabel('win.nextDisplay'), disabled: winState.displays < 2, action: () => api.cmd('nextDisplay') },
    { label: 'Fit window to content', disabled: winState.fullscreen, action: fitToContent },
  ];
}
function layoutItems() {
  const out = [];
  winState.layouts.forEach((l, i) => {
    out.push({ label: l ? `${l.name}  ·  ${l.mode === 'compact' ? 'compact' : 'full'}` : `Layout ${i + 1}  ·  empty`, sc: keyLabel(`layout.apply${i + 1}`), disabled: !l, action: () => applyLayout(i) });
  });
  out.push('sep', { header: 'Save current position as' });
  winState.layouts.forEach((l, i) => out.push({ label: `Layout ${i + 1}${l ? ' (replace)' : ''}`, sc: keyLabel(`layout.save${i + 1}`), action: () => saveLayout(i) }));
  return out;
}
function pluginItems() {
  const out = pluginsInfo.commands.map((c) => ({ label: c.title, action: () => runPluginCommand(c.id) }));
  if (!out.length) out.push({ label: 'No plugin commands', disabled: true });
  out.push('sep',
    { label: 'Open plugins folder', action: () => api.openPluginsFolder() },
    { label: 'Reload plugins', action: async () => { pluginsInfo = await api.reloadPlugins() || pluginsInfo; showToast(`${pluginsInfo.plugins.filter((p) => p.status === 'active').length} plugin(s) loaded`); } });
  return out;
}
function mainMenu() {
  const b = $('#btn-menu').getBoundingClientRect();
  const items = [
    { label: winState.compact ? 'Expand to full view' : 'Compact widget', sc: keyLabel('win.compact'), action: () => api.cmd('compact') },
    { label: winState.fullscreen ? 'Exit full screen' : 'Full screen', sc: keyLabel('win.fullscreen'), action: () => api.cmd('fullscreen') },
    { label: 'Keep on top', sc: winState.alwaysOnTop ? 'On' : 'Off', on: winState.alwaysOnTop, keepOpen: false, action: toggleOnTop },
    { label: 'Click-through', sc: prettyCombo(accelToCombo(winState.clickThroughHotkey)), action: () => api.cmd('clickThrough') },
    { label: 'Position', sub: positionItems },
    { label: 'Layouts', sub: layoutItems },
    'sep',
  ];
  items.push({ label: 'Ask AI…', sc: keyLabel('app.askAI'), action: askAIModal });
  items.push({ label: 'AI memory…', action: openMemoryEditor });
  items.push({ label: 'Plugins', sub: pluginItems }, 'sep',
    { label: 'Copy last week', action: () => copyPreviousWeek(), disabled: !prevWeekKeyWithContent(nav.weekKey) },
    { label: 'Go to today', sc: keyLabel('nav.today'), action: () => goToday() },
    'sep',
    { label: 'Keyboard shortcuts', sc: keyLabel('app.keys'), action: () => settingsModal('keys') },
    { label: 'Tutorial', action: () => startTour() },
    { label: 'Settings', sc: keyLabel('app.settings'), action: () => settingsModal() },
    'sep',
    { label: 'Export backup…', action: async () => { if (await api.exportData(serialize())) showToast('Backup saved'); } },
    { label: 'Import backup…', action: importBackup });
  showMenu(items, b.right - 240, b.bottom + 6);
}

async function applyLayout(i) {
  if (!winState.layouts[i]) return showToast(`Layout ${i + 1} is empty${keyLabel(`layout.save${i + 1}`) ? ` — save one with ${keyLabel(`layout.save${i + 1}`)}` : ''}`);
  await api.cmd('layoutApply', i);
}
async function saveLayout(i) {
  await api.cmd('layoutSave', i);
  showToast(`Saved as Layout ${i + 1}${keyLabel(`layout.apply${i + 1}`) ? `  ·  ${keyLabel(`layout.apply${i + 1}`)} to restore` : ''}`);
}
async function runPluginCommand(id) {
  const r = await api.runPluginCommand(id);
  if (r && !r.ok) showToast('Plugin error: ' + (r.error || 'failed'));
}
async function importBackup() {
  const d = await api.importData();
  if (!d) return;
  if (d.error || !d.weeks) return showToast('That file is not a Weekly Plan backup');
  snapshot();
  db.weeks = sanitizeWeeks(d.weeks);
  db.series = sanitizeSeries(d.series);
  nav.path = [];
  save(); render();
  showToast('Backup imported', 'Undo', undo);
}

/* ================= toasts & modals ================= */
let toastTimer = null;
function showToast(msg, actionLabel, action, ms = 5000) {
  toastEl.replaceChildren(el('span', null, msg));
  toastEl.classList.toggle('plain', !actionLabel);
  if (actionLabel) {
    const b = el('button', null, actionLabel);
    b.onclick = () => { hideToast(); action(); };
    toastEl.appendChild(b);
  }
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}
function hideToast() { toastEl.hidden = true; }

let modalOnClose = null;
function openModal(node, onClose) {
  closeModal(true);
  closeMenu();
  modalEl.replaceChildren(node);
  modalEl.hidden = false;
  document.body.classList.add('modal-open'); // no window-drag areas under a dialog
  modalOnClose = onClose || null;
}
function closeModal(silent) {
  if (modalEl.hidden) return;
  modalEl.hidden = true;
  modalEl.replaceChildren();
  document.body.classList.remove('modal-open');
  const f = modalOnClose; modalOnClose = null;
  if (f) f();
  if (!silent) content.focus({ preventScroll: true });
}
modalEl.addEventListener('mousedown', (e) => { if (e.target === modalEl) closeModal(); });
const isModalOpen = () => !modalEl.hidden;

function confirmModal(title, text, okLabel, onOk, onCancel) {
  const m = el('div', 'modal glass-pop');
  m.append(el('h2', null, title), el('div', 'sub', text));
  const f = el('div', 'modal-foot');
  let decided = false;
  const c = el('button', 'pill-btn', 'Cancel'); c.onclick = () => closeModal();
  const ok = el('button', 'pill-btn accent', okLabel); ok.onclick = () => { decided = true; closeModal(); onOk(); };
  f.append(c, ok);
  m.appendChild(f);
  openModal(m, () => { if (!decided && onCancel) onCancel(); });
  ok.focus();
}
function confirmAsync(o) {
  return new Promise((resolve) => confirmModal(String(o.title || 'Are you sure?'), String(o.message || ''), String(o.okLabel || 'OK'), () => resolve(true), () => resolve(false)));
}
function promptModal(o = {}) {
  return new Promise((resolve) => {
    const m = el('div', 'modal glass-pop');
    m.append(el('h2', null, String(o.title || 'Enter a value')));
    if (o.message) m.appendChild(el('div', 'sub', String(o.message)));
    const inp = wrapInput('text-in', 6);
    inp.value = String(o.value || ''); inp.placeholder = String(o.placeholder || '');
    m.appendChild(inp);
    const f = el('div', 'modal-foot');
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); closeModal(); };
    const c = el('button', 'pill-btn', 'Cancel'); c.onclick = () => finish(null);
    const ok = el('button', 'pill-btn accent', String(o.okLabel || 'OK')); ok.onclick = () => finish(inp.value);
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(inp.value); if (e.key === 'Escape') finish(null); });
    f.append(c, ok);
    m.appendChild(f);
    openModal(m, () => { if (!done) { done = true; resolve(null); } });
    inp.focus(); inp.select();
  });
}

function shortcutsModal() { settingsModal('keys'); }

/* ----- Ask AI: the chat bar when it's visible, otherwise this dialog (compact mode) ----- */
async function askAIModal() {
  if (!aiAvailable) await refreshAIAvailability();
  if (!aiAvailable) {
    const m = el('div', 'modal glass-pop ai');
    m.appendChild(el('h2', null, 'Ask AI'));
    m.appendChild(el('div', 'sub', 'Connect an AI once and you can change your plan by just asking, e.g. “add 1 chicken breast every day except Tue and Sat”. It takes about a minute: pick a provider and paste a key, or use Ollama for free on your PC.'));
    const f = el('div', 'modal-foot');
    const later = el('button', 'pill-btn', 'Not now'); later.onclick = () => closeModal();
    const go = el('button', 'pill-btn accent', 'Connect an AI'); go.onclick = () => settingsModal('ai');
    f.append(later, go);
    m.appendChild(f);
    openModal(m);
    go.focus();
    return;
  }
  if (!aiBarEl.hidden) { focusChat(); return; }
  const m = el('div', 'modal glass-pop ai');
  m.appendChild(el('h2', null, 'Ask AI'));
  const thread = el('div', 'ai-thread');
  const ta = el('textarea', 'text-in grow');
  ta.rows = 1; ta.placeholder = 'e.g. add 1 chicken breast every day except Tue and Sat';
  ta.addEventListener('input', () => autosize(ta, 140));
  const mode = el('button', 'ai-mode' + (aiAuto() ? ' auto' : ''), aiAuto() ? 'Auto' : 'Review');
  mode.title = 'Switch between reviewing AI changes and applying them automatically';
  mode.onclick = async () => { await setAIAuto(!aiAuto()); mode.textContent = aiAuto() ? 'Auto' : 'Review'; mode.classList.toggle('auto', aiAuto()); ta.focus(); };
  const f = el('div', 'modal-foot');
  const setup = el('button', 'pill-btn', 'AI settings'); setup.onclick = () => settingsModal('ai');
  const close = el('button', 'pill-btn', 'Close'); close.onclick = () => closeModal();
  const ask = el('button', 'pill-btn accent', 'Ask');
  const go = () => { const v = ta.value; if (v.trim() && !aiBusy) { ta.value = ''; autosize(ta, 140); sendAI(v); } ta.focus(); };
  ask.onclick = go;
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (cancelAI()) { e.preventDefault(); e.stopPropagation(); } return; }
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); }
  });
  f.append(mode, el('span', 'flex1'), setup, close, ask);
  m.append(thread, ta, f);
  m.addEventListener('pointermove', (e) => { if (e.movementX || e.movementY) aiPointerAt = Date.now(); });
  openModal(m);
  drawCurrent();
  ta.focus();
}

/* ----- settings ----- */
function prettyAccel(a) {
  return (a || '').split('+').map((p) => ({ Control: 'Ctrl', CommandOrControl: 'Ctrl', Super: 'Win', Meta: 'Win' }[p] || p)).join(' + ');
}
function accelFromEvent(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  const c = e.code;
  let key = null;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  else if (/^F\d{1,2}$/.test(c)) key = c;
  else if (/^Numpad\d$/.test(c)) key = 'num' + c.slice(6);
  else {
    key = {
      Space: 'Space', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
      Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', ArrowUp: 'Up', ArrowDown: 'Down',
      ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
      Insert: 'Insert', Delete: 'Delete', Enter: 'Return', Tab: 'Tab',
    }[c] || null;
  }
  if (!key) return null;
  if (!mods.length && !/^F\d/.test(key)) return { error: 'Use at least one of Ctrl, Alt, Shift or Win.' };
  return { accel: [...mods, key].join('+') };
}

const ui = {
  field(label, desc, control) {
    const f = el('div', 'field');
    const l = el('div');
    l.appendChild(el('div', 'fl', label));
    if (desc) l.appendChild(el('div', 'fd', desc));
    f.append(l);
    if (control) f.append(control);
    return { f, l };
  },
  toggle(on, onChange) {
    const t = el('button', 'toggle' + (on ? ' on' : ''));
    t.onclick = async () => { const v = !t.classList.contains('on'); t.classList.toggle('on', v); await onChange(v); };
    return t;
  },
  seg(options, value, onChange) {
    const s = el('div', 'seg');
    const btns = options.map(([v, label, disabled]) => {
      const b = el('button', v === value ? 'on' : null, label);
      if (disabled) b.disabled = true;
      b.onclick = async () => { btns.forEach((x) => x.classList.remove('on')); b.classList.add('on'); await onChange(v); };
      return b;
    });
    s.append(...btns);
    return s;
  },
  /** Our own slider (not <input type=range>): looks and lines up the same everywhere. Drag, click, or use the arrow keys. */
  slider(value, min, onInput, opts = {}) {
    // default: value 0–1 shown as min–100 %. opts: { max, scale, fmt } for other units (e.g. seconds 0–10)
    const max = opts.max ?? 100, scale = opts.scale ?? 100, fmt = opts.fmt || ((n) => n + '%');
    const box = el('div', 'slider');
    const track = el('div', 'sl-track');
    track.tabIndex = 0;
    track.setAttribute('role', 'slider');
    track.setAttribute('aria-valuemin', String(min));
    track.setAttribute('aria-valuemax', String(max));
    const rail = el('div', 'sl-rail');
    const fill = el('div', 'sl-fill');
    const thumb = el('div', 'sl-thumb');
    rail.append(fill, thumb);
    track.appendChild(rail);
    const v = el('span', 'val');
    let cur = Math.max(min, Math.min(max, Math.round(value * scale)));
    let off = false;
    Object.defineProperty(track, 'disabled', {
      get: () => off,
      set: (d) => { off = !!d; box.classList.toggle('disabled', off); track.setAttribute('aria-disabled', String(off)); track.tabIndex = off ? -1 : 0; },
    });
    const show = () => {
      const pct = ((cur - min) / (max - min)) * 100;
      fill.style.width = pct + '%';
      thumb.style.left = pct + '%';
      v.textContent = fmt(cur);
      track.setAttribute('aria-valuenow', String(cur));
    };
    const set = (n, commit) => {
      n = Math.max(min, Math.min(max, Math.round(n)));
      if (n !== cur) { cur = n; show(); onInput(cur / scale, false); }
      if (commit) onInput(cur / scale, true);
    };
    const fromX = (x) => { const r = rail.getBoundingClientRect(); return min + ((x - r.left) / Math.max(1, r.width)) * (max - min); };
    track.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || off) return;
      e.preventDefault();
      track.focus({ preventScroll: true });
      track.setPointerCapture(e.pointerId);
      track.classList.add('dragging');
      set(fromX(e.clientX), false);
      const move = (ev) => set(fromX(ev.clientX), false);
      const up = () => {
        track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up);
        track.classList.remove('dragging');
        set(cur, true);
      };
      track.addEventListener('pointermove', move);
      track.addEventListener('pointerup', up);
      track.addEventListener('pointercancel', up);
    });
    track.addEventListener('keydown', (e) => {
      if (off) return;
      const big = Math.max(1, Math.round((max - min) / 10));
      const step = e.shiftKey ? big : 1;
      const k = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -big, PageUp: big }[e.key];
      if (k != null) { e.preventDefault(); e.stopPropagation(); set(cur + k, true); }
      else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); set(min, true); }
      else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); set(max, true); }
    });
    show();
    box.append(track, v);
    return { box, r: track };
  },
  /** A collapsible section (instead of <details>, whose built-in look isn't reliable everywhere).
   *  det.open works like <details>.open and fires "toggle"; everything after the header shows only when open. */
  disclosure(cls, text) {
    const det = el('div', 'disc' + (cls ? ' ' + cls : ''));
    const sum = el('button', 'disc-sum', text);
    sum.type = 'button';
    sum.setAttribute('aria-expanded', 'false');
    let open = false;
    Object.defineProperty(det, 'open', {
      get: () => open,
      set: (v) => {
        v = !!v;
        if (v === open) return;
        open = v;
        det.classList.toggle('open', v);
        sum.setAttribute('aria-expanded', String(v));
        setTimeout(() => det.dispatchEvent(new Event('toggle')), 0);
      },
    });
    sum.onclick = () => { det.open = !det.open; };
    det.appendChild(sum);
    return { det, sum };
  },
  select(options, value, onChange) {
    const s = el('select', 'select');
    for (const [v, label] of options) { const o = el('option', null, label); o.value = v; if (v === value) o.selected = true; s.appendChild(o); }
    s.onchange = () => onChange(s.value);
    return s;
  },
};

function hotkeyRecorder(which) {
  const box = el('div');
  const accelNow = () => (which === 'click' ? settings.clickThroughHotkey : settings.hotkey);
  const active = which === 'click' ? settings.clickThroughHotkeyActive : settings.hotkeyActive;
  const btn = el('button', 'hotkey-box', prettyAccel(accelNow()));
  const err = el('div', 'err');
  if (!active) err.textContent = 'In use by another app. Pick a different one.';
  let recording = false;
  const onRec = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey) return stop(null);
    const r = accelFromEvent(e);
    if (!r) {
      const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win'].filter(Boolean);
      btn.textContent = mods.length ? mods.join(' + ') + ' + …' : 'Press keys…';
      return;
    }
    if (r.error) { err.textContent = r.error; return; }
    stop(r.accel);
  };
  const stop = async (accel) => {
    recording = false;
    btn.classList.remove('rec');
    window.removeEventListener('keydown', onRec, true);
    if (accel) {
      const r = await api.setHotkey(which, accel);
      if (r.ok) { if (which === 'click') settings.clickThroughHotkey = accel; else settings.hotkey = accel; err.textContent = ''; }
      else err.textContent = r.reason === 'same' ? 'That’s already used by the other shortcut.' : 'In use by another app. Try another.';
    } else await api.pauseHotkey(false);
    btn.textContent = prettyAccel(accelNow());
  };
  btn.onclick = async () => {
    if (recording) return;
    recording = true; err.textContent = '';
    btn.classList.add('rec'); btn.textContent = 'Press keys…';
    await api.pauseHotkey(true);
    window.addEventListener('keydown', onRec, true);
  };
  box.append(btn, err);
  box.cancel = () => { if (recording) stop(null); };
  return box;
}

const CTX_ACTIONS = [
  ['hide', 'Hide the overlay'], ['show', 'Show the overlay'], ['fade', 'Fade it out'],
  ['clickthrough', 'Make it click-through'], ['compact', 'Switch to compact widget'], ['category', 'Show today’s category…'],
];
/* ================= Settings: a floating, resizable panel in the app — or its own window ================= */
const spEl = $('#settings-panel');
const spBody = spEl.querySelector('.sp-body');
const spHead = spEl.querySelector('.sp-head');
let settingsTab = (HASH_VIEW && HASH_VIEW[1]) || new URLSearchParams(location.search).get('tab') || 'general';
let settingsOpen = false;
let settingsCleanup = [];
let settingsDraw = null;      // redraw the current tab (used when something else changes its data)
let settingsPopped = false;   // Settings currently live in their own window
const SP_MIN_W = 360, SP_MIN_H = 300;
const CAN_POP = !!window.native; // a separate window needs the desktop app
if (!CAN_POP) spEl.querySelector('.sp-pop').style.display = 'none';
const SETTINGS_TABS = [['general', 'General'], ['look', 'Look'], ['position', 'Position'], ['context', 'Context'], ['ai', 'AI'], ['keys', 'Keys'], ['plugins', 'Plugins']];
const isSettingsFocused = () => settingsOpen && spEl.contains(document.activeElement);

async function settingsModal(tab, opts = {}) {
  if (tab) settingsTab = tab;
  closeMenu();
  if (!IS_SETTINGS_WIN && !settingsOpen) {
    // already a window, or was one last time you used it → (re)open the window
    if (CAN_POP && (settingsPopped || (!opts.inApp && settingsWhere() === 'window'))) {
      if (isModalOpen()) closeModal(true);
      api.settingsWin.open({ tab: aiMemoryScroll ? 'ai-memory' : settingsTab }); // "ai-memory": open the memory editor there
      aiMemoryScroll = false;
      return;
    }
    // never open cut off: if it can't sit fully inside the app where you left it, it opens as its own window there
    if (CAN_POP && !roomForPanel()) { if (opts.inApp) showToast('The app is too small to hold Settings, so it stays in its own window', null, null, 3200); if (isModalOpen()) closeModal(true); popOutSettings(); return; }
    const g = loadGeom();
    if (CAN_POP && !opts.inApp && overhang(g) > EDGE_GIVE) { if (isModalOpen()) closeModal(true); popOutSettings(toScreen(g)); return; } // (Dock = put it inside, moved fully in)
    setSettingsWhere('app');
  }
  settings = await api.getSettings();
  if (isModalOpen()) closeModal(true); // e.g. "Connect an AI" from the Ask AI dialog
  if (!settingsOpen) {
    settingsOpen = true;
    spEl.hidden = false;
    spEl.classList.remove('popping');
    if (!IS_SETTINGS_WIN) { placePanel(loadGeom()); saveGeom(); }
  }
  buildSettings();
}
function buildSettings() {
  settingsCleanup.forEach((f) => f()); settingsCleanup = [];
  const tabBar = ui.seg(SETTINGS_TABS, settingsTab, (v) => { settingsTab = v; draw(); body.scrollTop = 0; });
  tabBar.classList.add('tabs');
  const body = el('div', 'tab-body');
  spBody.replaceChildren(tabBar, body); // tabs stay put; only the page under them scrolls
  const fns = { general: tabGeneral, look: tabLook, position: tabPosition, context: tabContext, ai: tabAI, keys: tabKeys, plugins: tabPlugins };
  const draw = () => {
    settingsCleanup.forEach((f) => f()); settingsCleanup = [];
    if (recActive) recActive.cancel(); // a key being recorded on the old page
    body.replaceChildren();
    (fns[settingsTab] || tabGeneral)(body, settingsCleanup);
  };
  settingsDraw = () => { tabBar.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', SETTINGS_TABS[i][0] === settingsTab)); draw(); };
  draw();
}
function closeSettings(quiet) {
  if (!settingsOpen) return;
  if (recActive) recActive.cancel();
  document.querySelectorAll('.kb-tip, .kb-note').forEach((n) => n.remove());
  settingsCleanup.forEach((f) => f()); settingsCleanup = [];
  settingsDraw = null;
  settingsOpen = false;
  spEl.hidden = true;
  spBody.replaceChildren();
  if (IS_SETTINGS_WIN) { api.cmd('close'); return; }
  refreshAIAvailability();
  if (!quiet) content.focus({ preventScroll: true });
}

/* ----- position & size (in-app). The panel is never cut off by the app's edges:
 * it rests against an edge, and if you keep pulling (or it can't fit), it becomes its own window. ----- */
const SP_M = 6;          // gap kept between the panel and the app's edges
const EDGE_GIVE = 40;    // how far past an edge you pull before it tears off into its own window
const roomForPanel = () => innerWidth >= SP_MIN_W + 2 * SP_M && innerHeight >= SP_MIN_H + 2 * SP_M;
const overhang = (g) => Math.max(0, SP_M - g.x, SP_M - g.y, g.x + g.w - (innerWidth - SP_M), g.y + g.h - (innerHeight - SP_M));
const settingsWhere = () => { try { return localStorage.getItem('wp-settings-where') || 'app'; } catch (_) { return 'app'; } };
const setSettingsWhere = (v) => { try { localStorage.setItem('wp-settings-where', v); } catch (_) {} };
function loadGeom() {
  try { const g = JSON.parse(localStorage.getItem('wp-settings-geom') || 'null'); if (g && g.w > 0 && g.h > 0) return g; } catch (_) {}
  const w = Math.min(640, innerWidth - 2 * SP_M - 16), h = Math.min(innerHeight - 52 - SP_M, 760);
  return { x: Math.round((innerWidth - w) / 2), y: 52, w, h };
}
function setPanelRect(g) { Object.assign(spEl.style, { left: Math.round(g.x) + 'px', top: Math.round(g.y) + 'px', width: Math.round(g.w) + 'px', height: Math.round(g.h) + 'px' }); }
/** Put the panel at g, shrunk and moved as needed so all of it is inside the app. */
function placePanel(g) {
  const w = Math.max(Math.min(SP_MIN_W, innerWidth - 2 * SP_M), Math.min(innerWidth - 2 * SP_M, g.w));
  const h = Math.max(Math.min(SP_MIN_H, innerHeight - 2 * SP_M), Math.min(innerHeight - 2 * SP_M, g.h));
  setPanelRect({ x: Math.min(Math.max(g.x, SP_M), innerWidth - SP_M - w), y: Math.min(Math.max(g.y, SP_M), innerHeight - SP_M - h), w, h });
}
const curGeom = () => { const r = spEl.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const toScreen = (g) => ({ x: Math.round(window.screenX + g.x), y: Math.round(window.screenY + g.y), width: Math.round(g.w), height: Math.round(g.h) });
function saveGeom() { try { localStorage.setItem('wp-settings-geom', JSON.stringify(curGeom())); } catch (_) {} }
/** Open Settings as its own window (at a screen rect, or where it was last / next to the app). */
function popOutSettings(rect, extra) {
  const tab = aiMemoryScroll ? 'ai-memory' : settingsTab;
  aiMemoryScroll = false;
  if (settingsOpen) closeSettings(true);
  flushMemory(); // the new window reads memory from disk
  setSettingsWhere('window');
  return api.settingsWin.open({ ...(rect || {}), tab, ...(extra || {}) });
}
window.addEventListener('resize', () => {
  if (!settingsOpen || IS_SETTINGS_WIN || spEl.classList.contains('dragging')) return;
  if (!roomForPanel() && CAN_POP) popOutSettings(); // e.g. the app became the compact widget: give Settings its own window
  else placePanel(curGeom());
});

/* ----- drag the header to move; pull it past the app's edge to pop it out into its own window ----- */
spHead.addEventListener('pointerdown', (e) => {
  if (IS_SETTINGS_WIN || e.button !== 0 || e.target.closest('button')) return;
  e.preventDefault();
  spHead.setPointerCapture(e.pointerId);
  const r = spEl.getBoundingClientRect();
  const ox = e.clientX - r.left, oy = e.clientY - r.top;
  let popped = false;
  spEl.classList.add('dragging');
  const move = (ev) => {
    const sx = Math.round(ev.screenX - ox), sy = Math.round(ev.screenY - oy);
    if (popped) { api.settingsWin.move({ x: sx, y: sy }); return; }
    const g = { x: ev.clientX - ox, y: ev.clientY - oy, w: r.width, h: r.height };
    if (CAN_POP && overhang(g) > EDGE_GIVE) {
      popped = true;
      saveGeom();
      spEl.classList.add('popping'); // fade out here while the real window follows the mouse
      flushMemory();
      setSettingsWhere('window');
      api.settingsWin.open({ x: sx, y: sy, width: Math.round(r.width), height: Math.round(r.height), tab: settingsTab, dragging: true });
      return;
    }
    placePanel(g); // rests against the edge until you pull further
  };
  const up = () => {
    spHead.removeEventListener('pointermove', move);
    spHead.removeEventListener('pointerup', up);
    spHead.removeEventListener('pointercancel', up);
    spEl.classList.remove('dragging');
    if (popped) { closeSettings(true); api.settingsWin.focus(true); } else saveGeom();
  };
  spHead.addEventListener('pointermove', move);
  spHead.addEventListener('pointerup', up);
  spHead.addEventListener('pointercancel', up);
});
/* ----- resize from any edge or corner (in-app), never past the app's edges ----- */
spEl.querySelectorAll('.sp-rz').forEach((h) => {
  h.addEventListener('pointerdown', (e) => {
    if (IS_SETTINGS_WIN || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    h.setPointerCapture(e.pointerId);
    const edge = h.dataset.edge;
    const g0 = curGeom();
    const sx = e.clientX, sy = e.clientY;
    const move = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      let { x, y, w, h: hh } = g0;
      if (edge.includes('e')) w = Math.min(innerWidth - SP_M - g0.x, Math.max(SP_MIN_W, g0.w + dx));
      if (edge.includes('s')) hh = Math.min(innerHeight - SP_M - g0.y, Math.max(SP_MIN_H, g0.h + dy));
      if (edge.includes('w')) { x = Math.max(SP_M, Math.min(g0.x + g0.w - SP_MIN_W, g0.x + dx)); w = g0.x + g0.w - x; }
      if (edge.includes('n')) { y = Math.max(SP_M, Math.min(g0.y + g0.h - SP_MIN_H, g0.y + dy)); hh = g0.y + g0.h - y; }
      setPanelRect({ x, y, w, h: hh });
    };
    const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); saveGeom(); };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
});
spEl.querySelector('.sp-close').onclick = () => closeSettings();
spEl.querySelector('.sp-pop').onclick = () => popOutSettings(toScreen(curGeom()));
spEl.querySelector('.sp-dock').onclick = () => api.settingsWin.dock(settingsTab);

/** Re-read settings pushed from the other window (or main) and refresh whatever shows them. */
function onSettingsChanged(s) {
  if (!s) return;
  const keysBefore = JSON.stringify(keyOverrides);
  const replay = !IS_SETTINGS_WIN && settings && settings.tutorialDone && !s.tutorialDone; // "Replay tutorial" in the Settings window
  settings = s;
  applyTheme();
  if (replay && !tour) setTimeout(startTour, 300);
  keyOverrides = s.keybinds || {};
  rebuildKeymap();
  updateModeBtn();
  if (!IS_SETTINGS_WIN) { if (!editing && !dnd) render(); else { const { nodes } = resolve(); renderHint(nodes); } autoFit(); evalDock('settings'); }
  if (settingsOpen && settingsTab === 'keys' && keysBefore !== JSON.stringify(keyOverrides) && settingsDraw) settingsDraw();
}

function tabGeneral(body, cleanup) {
  const h1 = hotkeyRecorder('main');
  const h2 = hotkeyRecorder('click');
  cleanup.push(() => h1.cancel(), () => h2.cancel());
  const replay = el('button', 'pill-btn', 'Replay tutorial');
  replay.onclick = async () => {
    if (IS_SETTINGS_WIN) { await api.setSettings({ tutorialDone: false }); closeSettings(); return; } // the app starts it
    closeSettings(true); startTour();
  };
  body.append(
    ui.field('Tutorial', 'A short guided tour of categories, tasks, types and reminders, the AI and the keys — on a practice week, so your plan isn’t touched.', replay).f,
    ui.field('Show / hide shortcut', 'Works from any app. Hides to the taskbar; press again to bring it back. Esc also hides it.', h1).f,
    ui.field('Click-through shortcut', 'Lets clicks pass through the overlay to the app underneath. Press again to use the overlay.', h2).f,
    ui.field('Keep on top', 'Float above other apps. Also Ctrl+T or the ••• menu.', ui.toggle(settings.alwaysOnTop, async (v) => { await api.setSettings({ alwaysOnTop: v }); })).f,
    ui.field('Compact widget', 'A small today-only view. Switch any time with Ctrl+E.', ui.toggle(winState.compact, (v) => api.cmd('compact', v))).f,
    ui.field('Open on the display with the mouse', 'When summoned with the shortcut, jump to the screen you’re working on.', ui.toggle(settings.followMouse, (v) => api.setSettings({ followMouse: v }))).f,
    ui.field('Jump to today when you come back', 'Off: the app stays on whatever screen you left it on. On: switching back to it (or to the widget) shows today.', ui.toggle(!!settings.jumpToToday, (v) => { settings.jumpToToday = v; api.setSettings({ jumpToToday: v }); })).f,
    ui.field('Key hints at the bottom', 'The bar of basic keys along the bottom. You can also close it with its ×.', ui.toggle(settings.showHints !== false, (v) => { if (IS_SETTINGS_WIN) { settings.showHints = v; return api.setSettings({ showHints: v }); } setShowHints(v); })).f,
    ui.field('AI bar moves into the title bar', 'When you scroll the plan, the AI chat bar slides up next to the window buttons so the plan gets more room. Scroll back to the top to bring it down. (Only when an AI is connected.)', ui.toggle(settings.aiDock !== false, (v) => { settings.aiDock = v; const r = api.setSettings({ aiDock: v }); if (!IS_SETTINGS_WIN) evalDock('settings'); return r; })).f,
  );
  if (settings.startupSupported) {
    const how = ui.seg([['show', 'Show it'], ['hidden', 'Start hidden']], settings.startHidden ? 'hidden' : 'show', (v) => { settings.startHidden = v === 'hidden'; return api.setSettings({ startHidden: settings.startHidden }); });
    const howRow = ui.field('When it starts with Windows', 'Start hidden: it waits in the taskbar — bring it up with the shortcut or by clicking it.', how).f;
    howRow.classList.add('sub-field');
    howRow.hidden = !settings.startWithWindows;
    const sw = ui.toggle(!!settings.startWithWindows, async (v) => { settings = await api.setSettings({ startWithWindows: v }); howRow.hidden = !v; });
    const swRow = ui.field('Start with Windows', 'Opens Weekly Plan when you sign in. If you move the app file, open it once from its new spot.', sw).f;
    swRow.classList.add('start-win');
    body.append(swRow, howRow);
  }
  const rm = ui.seg([['check', 'Check everything off'], ['remove', 'Remove it']], resolveMode(), (v) => { settings.resolveMode = v; render(); return api.setSettings({ resolveMode: v }); });
  body.append(ui.field('“Resolve all” button', 'Under every section: tick it and everything in it off (strike-through), or remove it.', rm).f);
  const next = el('div', 'fd next-rem');
  api.nextReminder && api.nextReminder().then((n) => { next.textContent = n ? `Next reminder: ${n.title} · ${n.where.split(' · ')[0]} ${n.at}` : 'No upcoming reminders.'; }).catch(() => {});
  const remBox = el('div', 'rem-box');
  const test = el('button', 'pill-btn', 'Test notification');
  const testMsg = el('div', 'fd');
  test.onclick = async () => {
    test.disabled = true; testMsg.textContent = 'Sending…';
    const r = api.testNotification ? await api.testNotification() : 'unsupported';
    test.disabled = false;
    testMsg.textContent = { shown: 'Sent — it should be on your screen now.', 'no-reply': 'Sent. If nothing popped up, check Windows Settings → System → Notifications (Weekly Plan on, Do not disturb off).', failed: 'Windows refused it — check Windows Settings → System → Notifications → Weekly Plan.', unsupported: 'Notifications aren’t available here.' }[r] || String(r);
  };
  remBox.append(next, test, testMsg);
  body.append(ui.field('Reminders', 'Reminder tasks pop up as Windows notifications at their time (while Weekly Plan is running — “Start with Windows” helps).', remBox).f);
  // where your data lives — only on this PC
  const where = el('div', 'privacy');
  where.append(
    el('div', 'fl', 'Your data'),
    el('div', 'fd', 'Everything you type is stored only on this PC, in your user folder — never inside the app file, and never uploaded. If you use the AI, only your request and the shown plan go to the AI provider you connected, and only when you ask.'),
    el('div', 'path', settings.dataPath ? settings.dataPath.replace(/[\\/][^\\/]+$/, '') : ''),
  );
  const ob = el('button', 'pill-btn', 'Open data folder');
  ob.onclick = () => api.openDataFolder && api.openDataFolder();
  where.appendChild(ob);
  body.append(where);
}

// In the separate Settings window, slider changes go to the app while you drag (a few times a second), not just on release.
let livePatchT = 0, livePatchNext = null;
function livePatch(patch) {
  livePatchNext = { ...(livePatchNext || {}), ...patch };
  if (livePatchT) return;
  livePatchT = setTimeout(() => { livePatchT = 0; const p = livePatchNext; livePatchNext = null; if (p) api.setSettings(p); }, 90);
}
const lookSet = (key, x, commit) => {
  winState[key] = x; applyOpacityVars();
  if (commit) { clearTimeout(livePatchT); livePatchT = 0; livePatchNext = null; api.setSettings({ [key]: x }); }
  else if (IS_SETTINGS_WIN) livePatch({ [key]: x });
};
/* ---------- colour picker: drag around the colour field and the hue rail; drag the picker by its top bar ---------- */
let colorPick = null;
function closeColorPicker() { if (colorPick) colorPick.close(); }
const clamp01 = (n) => Math.max(0, Math.min(1, n));
function openColorPicker(anchor, { title, value, def, onChange }) {
  closeColorPicker();
  def = def.toLowerCase();
  const startHex = (hexToRgb(value) ? value : def).toLowerCase();
  let [h, s, v] = rgbToHsv(hexToRgb(startHex));
  let hex = startHex, dirty = false, raf = 0;
  const pop = el('div', 'cpick glass-pop app-glass');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', `${title} colour`);
  const head = el('div', 'cp-head');
  head.title = 'Drag to move';
  const x = el('button', 'cp-x', '×');
  x.title = 'Close (Esc)';
  head.append(el('span', 'cp-grip'), el('span', 'cp-title', title), x);
  const area = el('div', 'cp-area');
  area.tabIndex = 0;
  area.setAttribute('aria-label', 'Colour — drag around, or use the arrow keys');
  const knob = el('div', 'cp-knob');
  area.appendChild(knob);
  const hue = el('div', 'cp-hue');
  hue.tabIndex = 0;
  hue.setAttribute('aria-label', 'Hue — drag, or use the arrow keys');
  const hk = el('div', 'cp-hknob');
  hue.appendChild(hk);
  const row = el('div', 'cp-row');
  const sw = el('div', 'cp-sw');
  const swOld = el('button', 'old'); swOld.title = 'Before — click to go back to it';
  const swNew = el('i', 'new');
  sw.append(swOld, swNew);
  swOld.style.background = startHex;
  const hexIn = el('input', 'cp-hex');
  hexIn.spellcheck = false; hexIn.maxLength = 7; hexIn.setAttribute('aria-label', 'Hex colour');
  const reset = el('button', 'pill-btn cp-reset', 'Default');
  reset.title = `Back to the default (${def})`;
  row.append(sw, hexIn, reset);
  const presets = el('div', 'cp-presets');
  for (const c of COLOR_PRESETS) {
    const b = el('button', 'cp-pre');
    b.style.setProperty('--c', c);
    b.title = c;
    b.onclick = () => setHex(c, true);
    presets.appendChild(b);
  }
  pop.append(head, area, hue, row, presets);
  document.body.appendChild(pop);

  // live while you drag (once a frame), saved when you let go
  const emit = (commit) => {
    if (commit) { cancelAnimationFrame(raf); raf = 0; dirty = false; onChange(hex, true, hex === def); return; }
    dirty = true;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; onChange(hex, false, hex === def); });
  };
  const draw = (fromInput) => {
    const pure = rgbToHex(hsvToRgb(h, 1, 1));
    area.style.setProperty('--hue', pure);
    knob.style.left = `${s * 100}%`;
    knob.style.top = `${(1 - v) * 100}%`;
    knob.style.setProperty('--c', hex);
    hk.style.left = `${(h / 360) * 100}%`;
    hk.style.setProperty('--c', pure);
    swNew.style.background = hex;
    if (!fromInput) hexIn.value = hex;
    reset.disabled = hex === def;
    presets.querySelectorAll('.cp-pre').forEach((b) => b.classList.toggle('on', b.title === hex));
  };
  const setHSV = (nh, ns, nv, commit) => { h = nh; s = ns; v = nv; hex = rgbToHex(hsvToRgb(h, s, v)); draw(); emit(commit); };
  function setHex(c, commit, fromInput) {
    const rgb = hexToRgb(c);
    if (!rgb) return;
    hex = rgbToHex(rgb);
    const [nh, ns, nv] = rgbToHsv(rgb);
    if (ns > 0.001 && nv > 0.001) h = nh; // greys keep the hue you were on
    s = ns; v = nv;
    draw(fromInput);
    emit(commit);
  }
  const dragOn = (target, fn) => target.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    target.focus({ preventScroll: true });
    target.setPointerCapture(e.pointerId);
    target.classList.add('dragging');
    fn(e);
    const mv = (ev) => fn(ev);
    const up = () => {
      target.removeEventListener('pointermove', mv); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up);
      target.classList.remove('dragging');
      emit(true);
    };
    target.addEventListener('pointermove', mv);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  });
  dragOn(area, (e) => { const r = area.getBoundingClientRect(); setHSV(h, clamp01((e.clientX - r.left) / r.width), 1 - clamp01((e.clientY - r.top) / r.height), false); });
  dragOn(hue, (e) => { const r = hue.getBoundingClientRect(); setHSV(clamp01((e.clientX - r.left) / r.width) * 359.9, s, v, false); });
  area.addEventListener('keydown', (e) => {
    const st = e.shiftKey ? 0.1 : 0.02;
    const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    setHSV(h, clamp01(s + d[0]), clamp01(v + d[1]), true);
  });
  hue.addEventListener('keydown', (e) => {
    const st = e.shiftKey ? 20 : 3;
    const d = { ArrowLeft: -st, ArrowDown: -st, ArrowRight: st, ArrowUp: st }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    setHSV((h + d + 360) % 360, s, v, true);
  });
  hexIn.addEventListener('input', () => { const t = hexIn.value.trim(); setHex(t.startsWith('#') ? t : '#' + t, false, true); });
  hexIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); hexIn.value = hex; emit(true); } });
  hexIn.addEventListener('blur', () => { hexIn.value = hex; if (dirty) emit(true); });
  swOld.onclick = () => setHex(startHex, true);
  reset.onclick = () => setHex(def, true);
  // move the picker around by its top bar
  const place = (lx, ly) => {
    pop.style.left = `${Math.round(Math.max(6, Math.min(innerWidth - pop.offsetWidth - 6, lx)))}px`;
    pop.style.top = `${Math.round(Math.max(6, Math.min(innerHeight - pop.offsetHeight - 6, ly)))}px`;
  };
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target === x) return;
    e.preventDefault();
    head.setPointerCapture(e.pointerId);
    const r = pop.getBoundingClientRect();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    pop.classList.add('moving');
    const mv = (ev) => place(ev.clientX - ox, ev.clientY - oy);
    const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); head.removeEventListener('pointercancel', up); pop.classList.remove('moving'); };
    head.addEventListener('pointermove', mv);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  });
  // opens next to its swatch, inside the window
  const ar = anchor.getBoundingClientRect();
  let left = ar.right - pop.offsetWidth;
  if (left < 6) left = ar.left;
  let top = ar.bottom + 8;
  if (top + pop.offsetHeight > innerHeight - 6) top = ar.top - pop.offsetHeight - 8;
  place(left, top);
  const onDown = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  function close() {
    if (colorPick !== api0) return;
    colorPick = null;
    if (dirty) emit(true);
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    anchor.classList.remove('open');
    pop.classList.add('closing');
    setTimeout(() => pop.remove(), 150);
  }
  x.onclick = close;
  anchor.classList.add('open');
  draw();
  area.focus({ preventScroll: true });
  const api0 = { close, pop, anchor, setHex };
  colorPick = api0;
  return api0;
}
function themeSet(key, hex, commit) {
  const t = { ...((settings && settings.theme) || {}) };
  if (hex && hex.toLowerCase() !== THEME_DEFAULTS[key]) t[key] = hex.toLowerCase(); else delete t[key];
  settings.theme = t;
  applyTheme();
  if (commit) { clearTimeout(livePatchT); livePatchT = 0; livePatchNext = null; api.setSettings({ theme: t }); }
  else if (IS_SETTINGS_WIN) livePatch({ theme: t });
}
function fontSet(x, commit) {
  settings.fontScale = x;
  applyTheme();
  if (!IS_SETTINGS_WIN) autoFit(); // the plan re-fits as the text grows or shrinks
  if (commit) { clearTimeout(livePatchT); livePatchT = 0; livePatchNext = null; api.setSettings({ fontScale: x }); }
  else if (IS_SETTINGS_WIN) livePatch({ fontScale: x });
}
function colorRows(cleanup) {
  cleanup.push(closeColorPicker);
  const box = el('div', 'color-list');
  const swatches = [];
  const paint = () => { const t = themeOf(settings); swatches.forEach(([k, b]) => { b.style.setProperty('--c', t[k]); b.querySelector('.hex').textContent = t[k]; b.classList.toggle('custom', !!(settings.theme && settings.theme[k])); }); };
  for (const [key, label, desc] of THEME_ROWS) {
    const b = el('button', 'swatch');
    b.append(el('i'), el('span', 'hex'));
    b.title = `Change the ${label.toLowerCase()} colour`;
    b.onclick = () => {
      if (colorPick && colorPick.anchor === b) { closeColorPicker(); return; }
      openColorPicker(b, { title: label, value: themeOf(settings)[key], def: THEME_DEFAULTS[key], onChange: (hex, commit, isDef) => { themeSet(key, isDef ? null : hex, commit); paint(); } });
    };
    swatches.push([key, b]);
    box.appendChild(ui.field(label, desc, b).f);
  }
  paint();
  const resetAll = el('button', 'pill-btn', 'Reset colours');
  resetAll.onclick = () => { closeColorPicker(); settings.theme = {}; applyTheme(); api.setSettings({ theme: {} }); paint(); };
  return { box, resetAll, paint };
}
function tabLook(body, cleanup = []) {
  const note = el('div', 'fd');
  const noteFor = (eff, want) => (want === 'frosted' && eff !== 'frosted') ? 'Blur isn’t available on this PC, so it’s shown as Clear.'
    : ({ frosted: 'See-through with a soft blur. Stays transparent when not in focus.', clear: 'See-through, no blur.', solid: 'Opaque background, easiest to read.' }[eff] || '');
  note.textContent = noteFor(settings.effectiveGlass, settings.glass);
  const bg = ui.slider(settings.bgOpacity, 0, (x, commit) => lookSet('bgOpacity', x, commit));
  bg.r.disabled = settings.effectiveGlass === 'solid';
  const glass = ui.seg([['frosted', 'Frosted'], ['clear', 'Clear'], ['solid', 'Solid']], settings.glass, async (v) => {
    settings = await api.setSettings({ glass: v });
    note.textContent = noteFor(settings.effectiveGlass, v);
    bg.r.disabled = settings.effectiveGlass === 'solid';
  });
  const gf = ui.field('Glass', null, glass); gf.l.appendChild(note);
  const tx = ui.slider(settings.textOpacity ?? 1, 10, (x, commit) => lookSet('textOpacity', x, commit));
  const link = ui.toggle(settings.textLinked !== false, (v) => { settings.textLinked = v; winState.textLinked = v; applyOpacityVars(); return api.setSettings({ textLinked: v }); });
  const txRow = ui.field('Text opacity', 'How solid the text and everything on the glass is.', tx.box).f;
  const linkRow = ui.field('Fade text with the app', 'On: when the app fades (not in focus, click-through), the text fades with it. Off: the text keeps its own opacity while only the glass fades.', link).f;
  const uiAnimRow = ui.field('Small animations', 'New things pop in, removed things fade away, a line draws through what you resolve, and the view slides or zooms as you move between days, weeks and sections.',
    ui.toggle(settings.uiAnims !== false, (v) => { settings.uiAnims = v; return api.setSettings({ uiAnims: v }); })).f;
  const animRow = ui.field('Open and close animation', 'Grows out of the taskbar when it opens and shrinks back into it when you hide or close it.',
    ui.toggle(settings.animations !== false, (v) => { settings.animations = v; return api.setSettings({ animations: v }); })).f;
  animRow.classList.add('anim-row');
  const ina = ui.slider(settings.inactiveOpacity, 15, (x, commit) => lookSet('inactiveOpacity', x, commit));
  const ct = ui.slider(settings.clickThroughOpacity, 1, (x, commit) => lookSet('clickThroughOpacity', x, commit)); // down to 1%
  const fsl = ui.slider(settings.fontScale ?? 1, 80, (x, commit) => fontSet(x, commit), { max: 150 });
  const colors = colorRows(cleanup);
  const colorsHead = el('div', 'sub-head');
  colorsHead.append(el('span', null, 'Colours'), colors.resetAll);
  const fsRow = ui.field('Text size', 'Makes the writing in the plan, the header and the AI bar bigger or smaller — live as you drag.', fsl.box).f;
  fsRow.classList.add('fs-row');
  body.append(
    fsRow,
    colorsHead,
    colors.box,
    el('div', 'sub-head', 'Glass'),
    gf.f,
    ui.field('Background darkness', 'Lower is more see-through.', bg.box).f,
    ui.field('Opacity when not in focus', 'Fades to this when you click away.', ina.box).f,
    ui.field('Opacity in click-through', 'How visible it stays while clicks pass through.', ct.box).f,
    txRow,
    linkRow,
    el('div', 'sub-head', 'Motion'),
    uiAnimRow,
    animRow,
  );
}

function tabPosition(body) {
  const grid = el('div', 'anchor-grid');
  for (const [a, label] of ANCHOR_LABELS.slice(0, 9)) {
    const b = el('button', 'cell' + (settings.anchor === a ? ' on' : ''));
    b.title = label;
    b.appendChild(el('i'));
    b.onclick = async () => { await api.cmd('anchor', a); settings = await api.getSettings(); grid.querySelectorAll('.cell').forEach((c) => c.classList.remove('on')); if (settings.anchor === a) b.classList.add('on'); };
    grid.appendChild(b);
  }
  const sides = el('div', 'anchor-sides');
  for (const [a, label] of [['left-side', 'Left side'], ['right-side', 'Right side']]) {
    const b = el('button', 'pill-btn', label);
    b.onclick = () => api.cmd('anchor', a);
    sides.appendChild(b);
  }
  const anchorBox = el('div', 'anchor-box'); anchorBox.append(grid, sides);
  const next = el('button', 'pill-btn', 'Move to next display');
  next.disabled = settings.displays < 2;
  next.onclick = () => api.cmd('nextDisplay');
  const fit = el('button', 'pill-btn', 'Fit to content');
  fit.onclick = () => (IS_SETTINGS_WIN ? api.cmd('fitContent') : fitToContent());
  const btns = el('div', 'btn-row'); btns.append(next, fit);

  const lay = el('div', 'layouts');
  const drawLayouts = () => {
    lay.replaceChildren();
    settings.layouts.forEach((l, i) => {
      const r = el('div', 'layout-row');
      const name = el('div', 'ln', l ? l.name : `Layout ${i + 1}`);
      name.appendChild(el('span', 'lm', l ? (l.mode === 'compact' ? 'compact' : 'full view') : 'empty'));
      if (l) { name.title = 'Click to rename'; name.style.cursor = 'text'; name.onclick = async () => { const v = await promptModal({ title: 'Rename layout', value: l.name }); if (v) { await api.cmd('layoutRename', { index: i, name: v }); } settingsModal('position'); }; }
      const apply = el('button', 'pill-btn', 'Use'); apply.disabled = !l; apply.onclick = () => applyLayout(i);
      const saveB = el('button', 'pill-btn', l ? 'Replace' : 'Save'); saveB.onclick = async () => { await saveLayout(i); settings = await api.getSettings(); drawLayouts(); };
      const clear = el('button', 'pill-btn', 'Clear'); clear.disabled = !l; clear.onclick = async () => { await api.cmd('layoutClear', i); settings = await api.getSettings(); drawLayouts(); };
      r.append(name, apply, saveB, clear);
      lay.appendChild(r);
    });
  };
  drawLayouts();

  body.append(
    ui.field('Snap to screen edges', 'Snaps flush to edges and corners, keeps clear of the taskbar, and remembers the corner when screens change.', ui.toggle(settings.snapToEdges, (v) => api.setSettings({ snapToEdges: v }))).f,
    ui.field('Anchor', 'Pin to a corner or side of the current screen.', anchorBox).f,
    ui.field(settings.displays > 1 ? `Displays (${settings.displays})` : 'Displays', null, btns).f,
    ui.field('Layouts', 'Save position, size and compact/full view. Ctrl+1–4 restores, Ctrl+Shift+1–4 saves.', null).f,
    lay,
  );
}

function tabContext(body, cleanup) {
  const c = JSON.parse(JSON.stringify(settings.context));
  let t = null;
  const push = () => { clearTimeout(t); t = setTimeout(async () => { settings = await api.setSettings({ context: c }); }, 350); };
  if (!settings.contextSupported) {
    body.appendChild(el('div', 'note', 'Context awareness needs Windows. Rules below are saved but won’t run here.'));
  }
  const now = el('div', 'ctx-now');
  const showNow = (info) => {
    now.replaceChildren(el('span', 'fd', 'Right now: '));
    if (!info) { now.appendChild(el('span', 'fd', 'switch to another app to see it here')); return; }
    now.append(el('b', null, info.app || 'unknown app'), el('span', 'fd', info.title ? `  —  ${info.title.slice(0, 70)}` : ''), info.fullscreen ? el('span', 'tag', 'fullscreen') : '');
  };
  showNow(settings.currentContext);
  ctxListener = showNow;
  api.liveContext(true).then((info) => { if (info) showNow(info); });
  cleanup.push(() => { ctxListener = null; api.liveContext(false); clearTimeout(t); });

  const rulesBox = el('div', 'rules');
  const drawRules = () => {
    rulesBox.replaceChildren();
    if (!c.rules.length) rulesBox.appendChild(el('div', 'fd', 'No rules yet. Example: when “code” is active, show today’s “Project Work”.'));
    c.rules.forEach((r, i) => {
      const row = el('div', 'ctx-rule');
      const match = wrapInput('text-in sm', 4); match.value = r.match; match.placeholder = 'App or window title, e.g. chrome';
      match.oninput = () => { r.match = match.value; push(); };
      const act = ui.select(CTX_ACTIONS, r.action, (v) => { r.action = v; push(); drawRules(); });
      row.append(el('span', 'fd', 'When'), match, el('span', 'fd', 'is active:'), act);
      if (r.action === 'category') {
        const val = wrapInput('text-in sm', 4); val.value = r.value; val.placeholder = 'Category, e.g. Workout';
        val.oninput = () => { r.value = val.value; push(); };
        row.appendChild(val);
      }
      const rm = el('button', 'pill-btn', 'Remove'); rm.onclick = () => { c.rules.splice(i, 1); push(); drawRules(); };
      row.appendChild(rm);
      rulesBox.appendChild(row);
    });
  };
  drawRules();
  const add = el('button', 'pill-btn', 'Add rule');
  add.onclick = () => { c.rules.push({ id: uid(), match: '', action: 'fade', value: '' }); drawRules(); rulesBox.querySelector('.ctx-rule:last-child input')?.focus(); };

  body.append(
    ui.field('Adapt to the active app', 'Change how the overlay behaves depending on what you’re using.', ui.toggle(c.enabled, (v) => { c.enabled = v; push(); })).f,
    ui.field('When a fullscreen app or game is in front', null, ui.select([['none', 'Do nothing'], ['fade', 'Fade it out'], ['clickthrough', 'Make it click-through'], ['hide', 'Hide the overlay'], ['compact', 'Switch to compact widget']], c.fullscreenAction, (v) => { c.fullscreenAction = v; push(); })).f,
    ui.field('Rules', 'First matching rule wins. Matches the app name (e.g. chrome, code) or text in the window title.', add).f,
    rulesBox, now,
  );
}
let ctxListener = null;

/* ----- Settings → AI: pick a provider, paste a key, done ----- */
// text fields keep their keys to themselves, except Esc (closes the dialog)
const keepKeys = (e) => { if (e.key !== 'Escape') e.stopPropagation(); };
let aiEditId = null;       // connection being edited
let aiCatalogOpen = false;
let aiAdding = false;      // choosing a provider for a new backup
const aiModels = {};       // connection id -> [model ids]
const aiTestResult = {};   // connection id -> { ok, text }
let aiHistoryOpen = false; // Settings → AI → AI chat history expanded?
let aiMemoryOpen = false;  // Settings → AI → memory editor expanded?
let memDraft = null;       // memory text typed but not saved yet (survives redraws / tab switches)
let memSaveTimer = null;
let memEditorReload = null;
let memBase = null;        // memory version the editor's text is based on (lets the app merge in what the AI added meanwhile)
let memApplyMerged = null; // editor hook: the saved text had the AI's newer lines merged in
const countMemFacts = (t) => String(t || '').split('\n').filter((l) => /^\s*[-*]\s+/.test(l)).length;
function flushMemory() {
  clearTimeout(memSaveTimer);
  if (memDraft === null) return Promise.resolve();
  const t = memDraft;
  return api.ai.memory('set', t, memBase).then((r) => {
    if (r && Number.isFinite(r.version)) memBase = r.version;
    if (memDraft === t) { memDraft = null; if (r && r.merged && memApplyMerged) memApplyMerged(r); }
    return r;
  });
}
let aiMemoryScroll = false; // scroll the memory editor into view when Settings opens
function openMemoryEditor() { aiMemoryOpen = true; aiMemoryScroll = true; settingsModal('ai'); }
async function tabAI(body, cleanup) {
  let st = await api.ai.get();
  if (settingsTab !== 'ai' || !body.isConnected) return;
  let alive = true;
  cleanup.push(() => { alive = false; });
  const timers = {};
  const debounce = (k, fn, ms) => { clearTimeout(timers[k]); timers[k] = setTimeout(fn, ms); };
  cleanup.push(() => Object.values(timers).forEach(clearTimeout));

  const conn = () => st.connections.find((c) => c.id === aiEditId) || null;
  const prov = (c) => st.catalog.find((p) => p.id === c?.provider) || null;
  if (aiEditId && !conn()) aiEditId = null;
  if (!aiEditId && st.connections.length && !aiAdding) aiEditId = st.connections[0].id;
  if (!st.connections.length) aiCatalogOpen = true;

  const pill = el('span', 'status-pill');
  const updatePill = () => {
    const map = { ready: ['Ready', 'ok'], error: ['Check connection', 'bad'], incomplete: ['Needs a key', 'warn'], none: ['Not connected', ''] };
    const [t, cls] = map[st.overall] || map.none;
    pill.textContent = t; pill.className = 'status-pill ' + cls;
    setAIAvailable(st.overall === 'ready' || st.overall === 'error' || pluginsInfo.providers.length > 0);
  };

  const draw = () => {
    if (!alive) return;
    body.replaceChildren();
    updatePill();
    const head = el('div', 'ai-head');
    const how = el('button', 'link-btn ai-how', 'Show me how');
    how.title = 'A short guide to connecting an AI';
    how.onclick = () => startAITour();
    head.append(el('div', 'fl big', 'AI assistant'), how, pill);
    body.append(head, el('div', 'fd', `Type what you want in the bar under the title (${keyLabel('app.askAI') || 'Ask AI'}). Your key is stored encrypted on this PC and only sent to the provider you choose.`));
    body.appendChild(ui.field('Ask before applying changes', 'Show what the AI will change and wait for Apply. Turn off to apply right away (you can still Undo).', ui.toggle(settings ? settings.aiConfirm !== false : true, (v) => { if (settings) settings.aiConfirm = v; api.setSettings({ aiConfirm: v }); updateModeBtn(); })).f);

    const c = conn();
    const p = prov(c);
    const label = aiAdding ? 'New backup' : c ? (c.index === 0 ? 'Main AI' : `Backup ${c.index}`) : 'Choose your AI';
    body.appendChild(el('div', 'section-label', label));

    // provider card
    const card = el('button', 'provider-card');
    const ct = el('div');
    if (p && !aiAdding) ct.append(el('b', null, p.name), el('div', 'fd', `${p.group} · ${p.desc}`));
    else ct.append(el('b', null, 'Choose a provider'), el('div', 'fd', 'Gemini and Groq have free tiers. Ollama is free and runs on your PC.'));
    card.append(ct, el('span', 'pc-action', aiCatalogOpen ? 'Hide' : (p && !aiAdding ? 'Change' : 'Choose')));
    card.onclick = () => { aiCatalogOpen = !aiCatalogOpen; if (!aiCatalogOpen && aiAdding && st.connections.length) { aiAdding = false; aiEditId = aiEditId || st.connections[0].id; } draw(); };
    body.appendChild(card);

    if (aiCatalogOpen) { body.appendChild(catalogPanel(c && !aiAdding ? c.provider : null)); }
    else if (c && p && !aiAdding) body.appendChild(fields(c, p));

    if (st.connections.length) body.appendChild(chainPanel());
    body.appendChild(memoryPanel());
    body.appendChild(historyPanel());
  };

  const memoryPanel = () => {
    const box = el('div', 'chain');
    box.appendChild(el('div', 'section-label', 'AI memory'));
    box.appendChild(ui.field('Let the AI remember things about you', 'Injuries, diet, classes, goals, how much detail you like — whatever you mention. It’s sent with each request so answers fit you, and stored only on this PC.',
      ui.toggle(settings ? settings.aiMemory !== false : true, (v) => { if (settings) settings.aiMemory = v; api.setSettings({ aiMemory: v }); })).f);
    const { det, sum } = ui.disclosure('adv mem-details', 'View and edit memory');
    det.open = aiMemoryOpen;
    const inner = el('div', 'mem-edit');
    det.append(sum, inner);
    const label = (n) => { sum.textContent = `View and edit memory${n ? ` (${n} fact${n === 1 ? '' : 's'})` : ''}`; };
    let started = false; // opening <details> from code also fires "toggle" later — load once, not twice
    const load = async () => {
      started = true;
      const m = await api.ai.memory('get');
      if (!alive) return;
      if (memDraft === null) memBase = m.version;
      const ta = el('textarea', 'text-in mono mem-ta');
      // an unsaved draft always wins over the file, so nothing you typed is ever reset
      ta.value = memDraft !== null ? memDraft : (m.md || '');
      label(memDraft !== null ? countMemFacts(memDraft) : m.facts);
      ta.rows = 12;
      ta.placeholder = '## Health\n- Achilles tendinitis in left leg\n\n## Preferences\n- Detailed workouts with sets, reps and variations';
      ta.addEventListener('keydown', keepKeys);
      const status = el('span', 'fd mem-status', memDraft !== null ? 'Unsaved changes' : '');
      ta.oninput = () => {
        memDraft = ta.value;
        status.textContent = 'Saving…';
        clearTimeout(memSaveTimer);
        memSaveTimer = setTimeout(async () => {
          const r = await flushMemory();
          if (!alive || !r) return;
          if (memDraft === null) status.textContent = 'Saved';
          label(r.facts);
        }, 400);
      };
      ta.addEventListener('blur', () => flushMemory().then(() => { if (alive && memDraft === null) status.textContent = 'Saved'; }));
      // the AI remembered something while you were typing: your text was kept and its new lines were added in
      memApplyMerged = (r) => {
        if (!alive || memDraft !== null) return;
        const a = ta.selectionStart, b = ta.selectionEnd;
        ta.value = r.md || '';
        ta.setSelectionRange(Math.min(a, ta.value.length), Math.min(b, ta.value.length));
        label(r.facts);
      };
      cleanup.push(() => { flushMemory(); memEditorReload = null; memApplyMerged = null; });
      // the AI added something while this is open (and you're not typing): show it
      memEditorReload = async () => {
        if (memDraft !== null || document.activeElement === ta) return;
        const m2 = await api.ai.memory('get');
        if (alive && memDraft === null && document.activeElement !== ta) { ta.value = m2.md || ''; memBase = m2.version; label(m2.facts); }
      };
      const clr = el('button', 'pill-btn', 'Clear memory');
      let armed = false;
      clr.onclick = async () => {
        if (!armed) { armed = true; clr.textContent = 'Click again to clear'; setTimeout(() => { armed = false; clr.textContent = 'Clear memory'; }, 3000); return; }
        clearTimeout(memSaveTimer); memDraft = null;
        const r = await api.ai.memory('clear');
        memBase = r.version;
        ta.value = ''; label(0); status.textContent = 'Cleared';
        armed = false; clr.textContent = 'Clear memory';
      };
      const row = el('div', 'btn-row'); row.append(clr, status);
      inner.replaceChildren(el('div', 'fd', 'Plain text. One fact per line under a heading — edit or delete anything. The AI follows this and may add to it.'), ta, row);
      if (aiMemoryScroll) { aiMemoryScroll = false; det.scrollIntoView({ block: 'start' }); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    };
    det.addEventListener('toggle', () => { aiMemoryOpen = det.open; if (!det.open) started = false; else if (!started) load(); });
    if (det.open) load(); else api.ai.memory('get').then((m) => { if (alive) label(m.facts); });
    box.appendChild(det);
    return box;
  };

  const historyPanel = () => {
    const box = el('div', 'chain');
    const { det, sum } = ui.disclosure('adv history', 'AI chat history');
    det.open = aiHistoryOpen;
    const inner = el('div', 'hist');
    det.append(sum, inner);
    const label = (n) => { sum.textContent = `AI chat history${n ? ` (${n})` : ''}`; };
    let started = false;
    const load = async () => {
      started = true;
      const list = await api.ai.history('list');
      if (!alive) return;
      label(list.length);
      inner.replaceChildren(el('div', 'fd', 'Everything you’ve asked the AI, newest first. Kept only on this PC (last 200).'));
      if (!list.length) { inner.appendChild(el('div', 'fd hist-empty', 'Nothing yet.')); return; }
      const clr = el('button', 'pill-btn', 'Clear history');
      let armed = false;
      clr.onclick = async () => {
        if (!armed) { armed = true; clr.textContent = 'Click again to clear'; setTimeout(() => { armed = false; clr.textContent = 'Clear history'; }, 3000); return; }
        await api.ai.history('clear');
        aiHistory = [];
        load();
      };
      const bar = el('div', 'btn-row'); bar.appendChild(clr);
      inner.appendChild(bar);
      for (const h of list) {
        const it = el('div', 'hist-item');
        const top = el('div', 'hist-top');
        const d = new Date(h.at);
        top.append(el('span', 'fd', `${MON_S[d.getMonth()]} ${d.getDate()}, ${fmtTime(d)}`), el('span', 'tag hist-' + String(h.status || '').replace(/\s+/g, '-'), h.status || ''), el('span', 'fd hist-prov', h.provider || ''));
        it.append(top, el('div', 'hist-q', h.q));
        if (h.reply) it.appendChild(el('div', 'hist-a', h.reply));
        if (h.error) it.appendChild(el('div', 'err', h.error));
        if (h.memory && h.memory.length) it.appendChild(el('div', 'ex-mem', h.memory.map((x) => x.replace(/^\+ /, 'Remembered: ').replace(/^− /, 'Forgot: ')).join('  ·  ')));
        if (h.lines && h.lines.length) {
          const ul = el('ul', 'ex-changes');
          h.lines.forEach((l) => ul.appendChild(el('li', l.startsWith('  ·') ? 'sub' : null, l.replace(/^\s+·\s*/, ''))));
          it.appendChild(ul);
        }
        inner.appendChild(it);
      }
    };
    det.addEventListener('toggle', () => { aiHistoryOpen = det.open; if (!det.open) started = false; else if (!started) load(); });
    if (det.open) load(); else api.ai.history('list').then((l) => { if (alive) label(l.length); });
    box.appendChild(det);
    return box;
  };

  const catalogPanel = (activeId) => {
    const box = el('div', 'catalog');
    const q = wrapInput('text-in', 3);
    q.placeholder = 'Search provider, e.g. gemini, ollama, openrouter…';
    const list = el('div', 'catalog-list');
    const drawList = () => {
      list.replaceChildren();
      const needle = q.value.trim().toLowerCase();
      const groups = [...new Set(st.catalog.map((x) => x.group))];
      for (const g of groups) {
        const items = st.catalog.filter((x) => x.group === g && (!needle || `${x.name} ${x.desc} ${x.group} ${x.id}`.toLowerCase().includes(needle)));
        if (!items.length) continue;
        list.appendChild(el('div', 'mh', g));
        for (const x of items) {
          const b = el('button', 'catalog-item' + (x.id === activeId ? ' active' : ''));
          const t = el('div'); t.append(el('b', null, x.name), el('div', 'fd', x.desc));
          b.append(t);
          if (x.id === activeId) b.appendChild(el('span', 'tag', 'Active'));
          b.onclick = () => choose(x.id);
          list.appendChild(b);
        }
      }
      if (!list.children.length) list.appendChild(el('div', 'fd', 'No match. Try “OpenAI Compatible” for any other service.'));
    };
    q.oninput = drawList;
    q.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' && (q.value || st.connections.length)) { e.preventDefault(); if (q.value) { q.value = ''; drawList(); } else { aiCatalogOpen = false; aiAdding = false; draw(); } }
      else if (e.key === 'Escape') { e.preventDefault(); closeSettings(); }
    });
    drawList();
    box.append(q, list);
    // don't steal the cursor when Settings was opened to edit the AI memory
    setTimeout(() => { if (!aiMemoryScroll && !document.querySelector('.mem-ta:focus')) q.focus(); }, 0);
    return box;
  };

  const choose = async (pid) => {
    const c = conn();
    const res = await api.ai.save(aiAdding || !c ? { provider: pid } : { id: c.id, provider: pid });
    st = res;
    aiEditId = res.savedId || aiEditId;
    aiAdding = false;
    aiCatalogOpen = false;
    draw();
    const k = body.querySelector('.key-in') || body.querySelector('.url-in');
    if (k) k.focus();
  };

  const runTest = async (c, resultEl) => {
    resultEl.className = 'test-result wait';
    resultEl.textContent = 'Testing…';
    const r = await api.ai.test(c.id);
    if (!alive) return;
    st = r.state;
    aiTestResult[c.id] = r.ok ? { ok: true, text: `Connected · ${r.model} · ${(r.ms / 1000).toFixed(1)}s` } : { ok: false, text: r.error };
    resultEl.className = 'test-result ' + (r.ok ? 'ok' : 'bad');
    resultEl.textContent = (r.ok ? '✓ ' : '✕ ') + aiTestResult[c.id].text;
    updatePill();
    const chain = body.querySelector('.chain');
    if (chain) chain.replaceWith(chainPanel());
    const mi = body.querySelector('.model-in');
    if (mi && r.ok && !c.model) mi.placeholder = `Automatic (${r.model})`;
  };

  const loadModels = async (c, dl, note) => {
    note.textContent = 'Loading models…';
    const r = await api.ai.models(c.id);
    if (!alive) return;
    if (r.error) { note.textContent = r.error; return; }
    aiModels[c.id] = r.models;
    dl.replaceChildren(...r.models.map((mid) => { const o = el('option'); o.value = mid; return o; }));
    note.textContent = `${r.models.length} models available${r.suggested ? ` · leave blank to use ${r.suggested}` : ''}.`;
  };

  const fields = (c, p) => {
    const box = el('div', 'ai-fields');
    const result = el('div', 'test-result');
    if (aiTestResult[c.id]) { result.className = 'test-result ' + (aiTestResult[c.id].ok ? 'ok' : 'bad'); result.textContent = (aiTestResult[c.id].ok ? '✓ ' : '✕ ') + aiTestResult[c.id].text; }
    else if (c.status === 'error' && c.lastError) { result.className = 'test-result bad'; result.textContent = '✕ ' + c.lastError; }

    // model (declared early so key entry can refresh it)
    const dlId = 'dl-' + c.id;
    const dl = el('datalist'); dl.id = dlId;
    (aiModels[c.id] || []).forEach((mid) => { const o = el('option'); o.value = mid; dl.appendChild(o); });
    const modelNote = el('div', 'fd', 'Leave blank to pick a good one automatically.');

    // API key
    if (p.needsKey) {
      box.appendChild(el('div', 'flabel', `${p.name} API key${p.needsKey === 'optional' ? ' (optional)' : ''}`));
      const row = el('div', 'key-row');
      const inp = wrapInput('text-in key-in masked', 4); // wraps like the rest; dots until you press the eye
      inp.autocomplete = 'off'; inp.spellcheck = false;
      inp.placeholder = c.hasKey ? `Saved (${c.keyHint}) — paste a new key to replace it` : 'Paste your API key here';
      const eye = el('button', 'icon-btn eye'); eye.title = 'Show / hide';
      eye.appendChild(el('span', 'g-eye'));
      eye.onclick = async () => {
        if (inp.classList.contains('masked')) {
          if (!inp.value && c.hasKey) inp.value = await api.ai.reveal(c.id);
          inp.classList.remove('masked'); eye.classList.add('on');
        } else { inp.classList.add('masked'); eye.classList.remove('on'); }
        fitWrap(inp);
      };
      row.append(inp, eye);
      if (p.keyUrl) { const get = el('button', 'pill-btn', 'Get a key'); get.onclick = () => api.ai.openUrl(p.keyUrl); row.appendChild(get); }
      box.appendChild(row);
      box.appendChild(el('div', 'fd', st.encrypted ? 'Stored encrypted on this PC.' : 'Stored on this PC.'));
      inp.addEventListener('keydown', keepKeys);
      inp.addEventListener('input', () => debounce('key', async () => {
        const v = inp.value.trim();
        if (!v || (c.hasKey && v === (await api.ai.reveal(c.id)))) return;
        st = await api.ai.save({ id: c.id, key: v });
        c.hasKey = true;
        inp.value = ''; inp.classList.add('masked'); eye.classList.remove('on'); fitWrap(inp);
        inp.placeholder = `Saved (••••${v.slice(-4)}) — paste a new key to replace it`;
        delete aiTestResult[c.id];
        await runTest(c, result);           // connect right away
        loadModels(c, dl, modelNote);
      }, 600));
    } else {
      const note = el('div', 'note');
      note.append(`No key needed. Make sure ${p.name} is running on this PC. `);
      if (p.keyUrl) { const a = el('button', 'link-btn', `Get ${p.name}`); a.onclick = () => api.ai.openUrl(p.keyUrl); note.appendChild(a); }
      box.appendChild(note);
    }

    // server URL
    if (p.editableUrl) {
      box.appendChild(el('div', 'flabel', 'Server URL'));
      const u = wrapInput('text-in url-in', 4);
      u.value = c.baseUrl || ''; u.placeholder = p.baseUrl || 'https://your-server/v1';
      u.addEventListener('keydown', keepKeys);
      u.oninput = () => debounce('url', async () => { st = await api.ai.save({ id: c.id, baseUrl: u.value }); updatePill(); }, 500);
      box.appendChild(u);
    }

    // model
    box.appendChild(el('div', 'flabel', 'Model'));
    const mrow = el('div', 'key-row');
    const mi = wrapInput('text-in model-in', 3);
    suggestFrom(mi, () => document.getElementById(dlId));
    mi.value = c.model || '';
    mi.placeholder = c.autoModel ? `Automatic (${c.autoModel})` : 'Automatic (recommended)';
    mi.addEventListener('keydown', keepKeys);
    mi.oninput = () => debounce('model', async () => { st = await api.ai.save({ id: c.id, model: mi.value }); delete aiTestResult[c.id]; }, 500);
    const lm = el('button', 'pill-btn', 'List models');
    lm.onclick = () => loadModels(c, dl, modelNote);
    mrow.append(mi, lm, dl);
    box.append(mrow, modelNote);

    // test
    const trow = el('div', 'key-row test-row');
    const test = el('button', 'pill-btn accent', 'Test connection');
    test.onclick = () => runTest(c, result);
    trow.append(test, result);
    box.appendChild(trow);

    // advanced
    const adv = ui.disclosure('adv', 'Advanced').det;
    adv.appendChild(el('div', 'flabel', 'Connection name'));
    const nm = wrapInput('text-in', 3); nm.value = c.name;
    nm.addEventListener('keydown', keepKeys);
    nm.oninput = () => debounce('name', async () => { st = await api.ai.save({ id: c.id, name: nm.value }); const ch = body.querySelector('.chain'); if (ch) ch.replaceWith(chainPanel()); }, 500);
    adv.appendChild(nm);
    adv.appendChild(el('div', 'flabel', 'Custom parameters (JSON)'));
    const pj = el('textarea', 'text-in mono'); pj.rows = 3; pj.value = c.params || '';
    pj.placeholder = p.protocol === 'gemini' ? '{"generationConfig": {"topP": 0.9}}' : p.protocol === 'anthropic' ? '{"max_tokens": 2048}' : '{"reasoning_effort": "low"}';
    const pjNote = el('div', 'fd', 'Optional. Merged into every request this connection sends. Invalid JSON is ignored.');
    pj.addEventListener('keydown', keepKeys);
    pj.oninput = () => {
      let valid = true;
      if (pj.value.trim()) { try { const o = JSON.parse(pj.value); valid = o && typeof o === 'object' && !Array.isArray(o); } catch (_) { valid = false; } }
      pj.classList.toggle('invalid', !valid);
      pjNote.textContent = valid ? 'Optional. Merged into every request this connection sends. Invalid JSON is ignored.' : 'Not valid JSON yet — it will be ignored until it is.';
      debounce('params', async () => { st = await api.ai.save({ id: c.id, params: pj.value }); }, 600);
    };
    adv.append(pj, pjNote);
    box.appendChild(adv);
    return box;
  };

  const chainPanel = () => {
    const box = el('div', 'chain');
    box.appendChild(el('div', 'section-label', 'Backup models'));
    box.appendChild(el('div', 'fd', 'If one can’t answer (offline, rate limit, out of quota), the next one takes over automatically. Every request starts at the top.'));
    st.connections.forEach((c, i) => {
      const r = el('div', 'chain-row' + (c.id === aiEditId && !aiAdding ? ' editing' : ''));
      const dot = el('span', 'dot-status ' + (c.status === 'ready' ? 'ok' : c.status === 'error' ? 'bad' : c.status === 'incomplete' ? 'warn' : ''));
      dot.title = { ready: 'Working', error: c.lastError || 'Last attempt failed', incomplete: 'Needs a key or URL', untested: 'Not tested yet' }[c.status] || '';
      const n = el('div', 'cn');
      n.append(el('b', null, `${i + 1}. ${c.name}`), el('span', 'fd', `  ${c.model || (c.autoModel ? c.autoModel + ' (auto)' : 'automatic model')}${c.cooling ? ' · cooling down' : ''}`));
      const edit = el('button', 'pill-btn', c.id === aiEditId && !aiAdding ? 'Editing' : 'Edit');
      edit.disabled = c.id === aiEditId && !aiAdding;
      edit.onclick = () => { aiEditId = c.id; aiAdding = false; aiCatalogOpen = false; draw(); };
      const up = el('button', 'pill-btn', '↑'); up.title = 'Move up'; up.disabled = i === 0;
      up.onclick = async () => { st = await api.ai.move(c.id, -1); draw(); };
      const down = el('button', 'pill-btn', '↓'); down.title = 'Move down'; down.disabled = i === st.connections.length - 1;
      down.onclick = async () => { st = await api.ai.move(c.id, 1); draw(); };
      const rm = el('button', 'pill-btn', 'Remove');
      rm.onclick = async () => {
        st = await api.ai.remove(c.id);
        delete aiTestResult[c.id];
        if (aiEditId === c.id) aiEditId = st.connections[0]?.id || null;
        if (!st.connections.length) aiCatalogOpen = true;
        draw();
      };
      r.append(dot, n, edit, up, down, rm);
      box.appendChild(r);
    });
    const add = el('button', 'pill-btn add-backup', '+ Add a backup');
    add.onclick = () => { aiAdding = true; aiCatalogOpen = true; draw(); };
    box.appendChild(add);
    return box;
  };

  draw();
  // the first time you open this tab: the AI guide
  if (settings && !settings.aiTourDone && !tour) setTimeout(() => { if (alive && settingsOpen && settingsTab === 'ai' && !tour) startAITour(); }, 400);
}

/* ----- Settings → Keys: every shortcut, as a searchable list or a keyboard ----- */
let keysView = 'list';
let keysQuery = '';
let keysMods = new Set();
let keysSel = null;
const KB_ROWS = [
  [['Escape', 'Esc', 1.25], ['F1'], ['F2'], ['F3'], ['F4'], ['F5'], ['F6'], ['F7'], ['F8'], ['F9'], ['F10'], ['F11'], ['F12'], ['Delete', 'Del', 1.25]],
  [['`'], ['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7'], ['8'], ['9'], ['0'], ['-'], ['='], ['Backspace', 'Backspace', 2]],
  [['Tab', 'Tab', 1.5], ['Q'], ['W'], ['E'], ['R'], ['T'], ['Y'], ['U'], ['I'], ['O'], ['P'], ['['], [']'], ['\\', '\\', 1.5]],
  [['#Caps', 'Caps', 1.75], ['A'], ['S'], ['D'], ['F'], ['G'], ['H'], ['J'], ['K'], ['L'], [';'], ["'"], ['Enter', 'Enter', 2.25]],
  [['@Shift', 'Shift', 2.25], ['Z'], ['X'], ['C'], ['V'], ['B'], ['N'], ['M'], [','], ['.'], ['/'], ['@Shift', 'Shift', 2.75]],
  [['@Ctrl', 'Ctrl', 1.5], ['#Win', 'Win', 1.25], ['@Alt', 'Alt', 1.25], ['Space', 'Space', 4.5], ['@Alt', 'Alt', 1.25], ['ContextMenu', 'Menu', 1.25], ['ArrowLeft', '←'], ['ArrowUp', '↑'], ['ArrowDown', '↓'], ['ArrowRight', '→']],
];
const normQ = (s) => String(s).toLowerCase().replace(/[\s+]/g, '');
function actionMatches(a, combos, q) {
  if (!q) return true;
  const ql = q.toLowerCase().trim();
  if (`${a.label} ${a.group}`.toLowerCase().includes(ql)) return true;
  // a full key combination ("ctrl e") matches exactly that combination (not Ctrl+Enter); otherwise partial ("ctrl")
  const parts = q.trim().split(/[\s+]+/).filter(Boolean);
  const exact = parts.length ? normalizeCombo(parts.join('+')) : null;
  if (exact) return combos.includes(exact);
  const nq = normQ(q);
  return combos.some((c) => normQ(c).includes(nq) || normQ(prettyCombo(c)).includes(nq));
}

/** Wait for the user to press a key combination. Resolves to a combo string, or null if cancelled (Esc). */
/* ----- recording a shortcut: press the keys you want, then wait — it saves by itself (Settings → Keys) -----
 * Pressing other keys before it saves replaces them and restarts the wait. Clicking the key chip saves right
 * away, Esc (or clicking elsewhere) cancels. The wait is set in Settings → Keys (0–10 s; 0 = save at once). */
let recActive = null;
const recDelay = () => Math.max(0, Math.min(10, Number(settings && settings.keyRecordDelay != null ? settings.keyRecordDelay : 5)));
function recordCombo(chip) {
  if (chip._savedByClickAt && Date.now() - chip._savedByClickAt < 1000) { chip._savedByClickAt = 0; return Promise.resolve(null); } // the click that just saved it
  if (recActive) recActive.cancel();
  return new Promise((resolve) => {
    const prev = chip.textContent;
    const delay = recDelay();
    let pending = null, timer = null, tick = null;
    chip.classList.add('rec');
    chip.style.setProperty('--rec-ms', `${delay * 1000}ms`);
    chip.textContent = 'Press keys…';
    api.pauseHotkey(true); // so the "from anywhere" shortcuts can be pressed here too
    const tip = showRecordTip(delay, chip);
    const status = (t) => tip && tip.status(t);
    status('Waiting for keys…');
    const startWait = () => {
      clearTimeout(timer); clearInterval(tick);
      chip.classList.remove('counting'); void chip.offsetWidth; chip.classList.add('counting'); // restart the bar
      const endsAt = Date.now() + delay * 1000;
      const upd = () => status(`Saving ${prettyCombo(pending)} in ${Math.max(1, Math.ceil((endsAt - Date.now()) / 1000))} s…`);
      upd(); tick = setInterval(upd, 200);
      timer = setTimeout(() => done(pending), delay * 1000);
    };
    const onKey = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      const hasMods = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
      if (e.key === 'Escape' && !hasMods) return done(null);
      const combo = comboFromEvent(e);
      if (!combo) { // only modifiers so far
        if (!pending) {
          const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Win'].filter(Boolean);
          chip.textContent = mods.length ? mods.join(' + ') + ' + …' : 'Press keys…';
        }
        return;
      }
      pending = combo;
      chip.textContent = prettyCombo(combo);
      if (tip) tip.pending(true);
      if (!delay) return done(combo);
      startWait();
    };
    const onUp = (e) => { // let go of the modifiers without a key → back to "Press keys…"
      if (!pending && !(e.ctrlKey || e.altKey || e.shiftKey || e.metaKey)) chip.textContent = 'Press keys…';
    };
    const onDown = (e) => {
      if (tip && tip.el.contains(e.target)) return;
      if (chip.contains(e.target)) { if (pending) { e.preventDefault(); chip._savedByClickAt = Date.now(); done(pending); } return; }
      done(null);
    };
    const done = (combo) => {
      clearTimeout(timer); clearInterval(tick);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('mousedown', onDown, true);
      chip.classList.remove('rec', 'counting');
      chip.textContent = prev;
      api.pauseHotkey(false);
      if (tip) tip.close();
      recActive = null;
      resolve(combo);
    };
    recActive = { cancel: () => done(null), saveNow: () => { if (pending) done(pending); } };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp, true);
    setTimeout(() => window.addEventListener('mousedown', onDown, true), 0);
  });
}

/** The small "how this works" note that pops up while you set a shortcut (can be turned off). */
function showRecordTip(delay, chip) {
  document.querySelectorAll('.kb-tip').forEach((n) => n.remove());
  if (settings && settings.keyRecordTip === false) return null;
  const host = settingsOpen ? spEl : document.body;
  const box = el('div', 'kb-tip glass-pop');
  const head = el('div', 'kb-tip-head');
  head.appendChild(el('b', null, 'Setting a shortcut'));
  const x = el('button', 'chip-x', '×'); x.title = 'Hide this note';
  head.appendChild(x);
  const text = delay
    ? `Press the keys you want, then wait ${delay} second${delay === 1 ? '' : 's'} and it saves by itself. Wrong keys? Just press new ones before then. Esc cancels.`
    : 'Press the keys you want and it saves right away. Esc cancels.';
  const st = el('div', 'kb-tip-status');
  const acts = el('div', 'kb-tip-acts');
  const now = el('button', 'pill-btn accent', 'Save now');
  now.disabled = true;
  now.onclick = () => recActive && recActive.saveNow();
  const wait = el('button', 'link-btn', 'Change the wait');
  wait.onclick = () => {
    if (recActive) recActive.cancel();
    const go = () => { const t = document.querySelector('.kr-delay .sl-track'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } };
    if (settingsOpen && settingsTab === 'keys') go(); else settingsModal('keys').then(() => setTimeout(go, 60));
  };
  const never = el('button', 'link-btn', 'Don’t show this again');
  never.onclick = () => {
    settings.keyRecordTip = false;
    api.setSettings({ keyRecordTip: false });
    if (keysTipToggleSync) keysTipToggleSync(false);
    close();
  };
  if (delay) acts.append(now);
  acts.append(wait, never);
  box.append(head, el('div', 'kb-tip-text', text), st, acts);
  host.appendChild(box);
  // sit on the other half from the key you're setting, so it never covers it
  if (chip) {
    const hr = host === document.body ? { top: 0, height: innerHeight } : host.getBoundingClientRect();
    const cr = chip.getBoundingClientRect();
    box.classList.toggle('top', cr.top + cr.height / 2 > hr.top + hr.height / 2);
  }
  const close = () => { box.classList.add('leaving'); setTimeout(() => box.remove(), 160); };
  x.onclick = close;
  return {
    el: box,
    status: (t) => { st.textContent = t; },
    pending: (v) => { now.disabled = !v; },
    close,
  };
}
/** Short result note at the bottom of Settings ("Week view: Ctrl + J"), so you see it wherever you've scrolled. */
function keysNote(text, bad) {
  document.querySelectorAll('.kb-note').forEach((n) => n.remove());
  const host = settingsOpen ? spEl : document.body;
  const n = el('div', 'kb-note glass-pop' + (bad ? ' bad' : ''), text);
  host.appendChild(n);
  setTimeout(() => { n.classList.add('leaving'); setTimeout(() => n.remove(), 200); }, bad ? 5000 : 2800);
}
let keysTipToggleSync = null; // keeps the Keys page's "Show the tip" switch in step with the tip's own button

/** Give `combo` to action `id` (replacing index `at`, or adding). Handles conflicts. Returns a message. */
async function assignCombo(id, combo, at) {
  const g = GLOBAL_ACTIONS.find((x) => x.id === id);
  if (g) {
    const accel = comboToAccel(combo);
    const hasMod = /^(Ctrl|Alt|Shift|Win)\+/.test(combo) || /^F\d+$/.test(combo);
    if (!accel || !hasMod) return { error: 'Shortcuts that work from anywhere need Ctrl, Alt, Shift or Win (or an F key).' };
    const r = await api.setHotkey(g.which, accel);
    if (!r.ok) return { error: r.reason === 'same' ? 'That’s already the other “from anywhere” shortcut.' : 'Another app is already using that shortcut. Try another.' };
    winState[g.setting] = accel;
    if (settings) settings[g.setting] = accel;
    let msg = `${g.label}: ${prettyCombo(combo)}`;
    const local = keymap.get(combo);
    if (local) { keyOverrides[local.id] = bindingsOf(local.id).filter((c) => c !== combo); msg += ` (removed from “${local.label}”)`; }
    saveKeybinds();
    return { msg };
  }
  const gl = GLOBAL_ACTIONS.find((x) => globalCombo(x) === combo);
  if (gl) return { error: `${prettyCombo(combo)} is the “${gl.label}” shortcut that works from anywhere. Change that one first.` };
  let msg = '';
  const holder = keymap.get(combo);
  if (holder && holder.id !== id) {
    keyOverrides[holder.id] = bindingsOf(holder.id).filter((c) => c !== combo);
    msg = ` (moved from “${holder.label}”)`;
  }
  const list = bindingsOf(id).slice();
  if (at != null && at < list.length) list[at] = combo; else if (!list.includes(combo)) list.push(combo);
  keyOverrides[id] = [...new Set(list)].slice(0, 4);
  saveKeybinds();
  return { msg: `${actionById(id).label}: ${prettyCombo(combo)}${msg}` };
}
function unbindCombo(id, combo) {
  keyOverrides[id] = bindingsOf(id).filter((c) => c !== combo);
  saveKeybinds();
}

function tabKeys(body) {
  const top = el('div', 'keys-top');
  const search = wrapInput('text-in', 3);
  search.placeholder = 'Search actions or keys';
  search.title = 'Type an action (“week”) or keys (“ctrl e”)';
  search.value = keysQuery;
  const view = ui.seg([['list', 'List'], ['keyboard', 'Keyboard']], keysView, (v) => { keysView = v; drawArea(); });
  const reset = el('button', 'pill-btn', 'Reset all');
  top.append(search, view, reset);
  const msg = el('div', 'keys-msg');
  const area = el('div', 'keys-area');
  // how recording a new shortcut behaves
  const opts = el('div', 'keys-opts');
  const delaySl = ui.slider(recDelay(), 0, (v, commit) => { settings.keyRecordDelay = v; if (commit) api.setSettings({ keyRecordDelay: v }); },
    { max: 10, scale: 1, fmt: (n) => (n ? `${n} s` : 'Off') });
  const delayRow = ui.field('Wait before saving a new shortcut', 'Press the keys, then wait this long. Lets you fix a wrong press. Off saves right away.', delaySl.box).f;
  delayRow.classList.add('kr-delay');
  const tipT = ui.toggle(settings.keyRecordTip !== false, (v) => { settings.keyRecordTip = v; return api.setSettings({ keyRecordTip: v }); });
  keysTipToggleSync = (v) => tipT.classList.toggle('on', !!v);
  const tipRow = ui.field('Show the tip while setting a shortcut', null, tipT).f;
  opts.append(delayRow, tipRow);
  body.append(top, opts, msg, area);
  // feedback: a line at the top, a note at the bottom of Settings (visible wherever you've scrolled), and the row flashes
  const say = (r, id) => {
    msg.className = 'keys-msg ' + (r && r.error ? 'bad' : 'ok');
    msg.textContent = r ? (r.error || r.msg || '') : '';
    if (r && (r.error || r.msg)) keysNote(r.error || r.msg, !!r.error);
    if (id && r && !r.error) requestAnimationFrame(() => { const row = area.querySelector(`.kb-row[data-id="${id}"]`); if (row) { row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); } });
  };

  reset.onclick = () => {
    const before = JSON.stringify(keyOverrides);
    keyOverrides = {};
    saveKeybinds();
    drawArea();
    showToast('All in-app shortcuts reset', 'Undo', () => { keyOverrides = JSON.parse(before); saveKeybinds(); });
  };
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; keysQuery = ''; drawArea(); return; }
    if (e.key !== 'Escape') e.stopPropagation();
  });
  search.oninput = () => { keysQuery = search.value; drawArea(); };

  const allRows = () => [
    ...GLOBAL_ACTIONS.map((g) => ({ a: g, combos: [globalCombo(g)].filter(Boolean), global: true })),
    ...ACTIONS.map((a) => ({ a, combos: bindingsOf(a.id), global: false })),
  ];

  const drawList = () => {
    const rows = allRows().filter((r) => actionMatches(r.a, r.combos, keysQuery));
    const box = el('div', 'kb-list');
    if (!rows.length) box.appendChild(el('div', 'fd', 'Nothing matches. Try another word, or a key like “ctrl k”.'));
    let group = null;
    for (const { a, combos, global } of rows) {
      if (a.group !== group) { group = a.group; box.appendChild(el('div', 'mh', group)); }
      const r = el('div', 'kb-row');
      r.dataset.id = a.id;
      const lab = el('div', 'kb-label', a.label);
      if (global) lab.appendChild(el('span', 'tag', 'anywhere'));
      const chips = el('div', 'kb-chips');
      combos.forEach((c, i) => {
        const chip = el('button', 'chip', prettyCombo(c));
          chip.title = 'Click, then press the new keys';
        chip.onclick = async () => { const nc = await recordCombo(chip); if (nc && nc !== c) { const res = await assignCombo(a.id, nc, i); drawArea(); say(res, a.id); } };
        chips.appendChild(chip);
        if (!global) {
          const x = el('button', 'chip-x', '×'); x.title = 'Remove';
          x.onclick = () => { unbindCombo(a.id, c); say({ msg: `Removed ${prettyCombo(c)} from “${a.label}”` }); drawArea(); };
          chips.appendChild(x);
        }
      });
      if (!global && combos.length < 4) {
        const add = el('button', 'chip add', combos.length ? '+' : 'Add key');
        add.title = 'Click, then press the keys to add';
        add.onclick = async () => { const nc = await recordCombo(add); if (nc) { const res = await assignCombo(a.id, nc); drawArea(); say(res, a.id); } };
        chips.appendChild(add);
      }
      r.append(lab, chips);
      if (!global && keyOverrides[a.id]) {
        const rs = el('button', 'link-btn', 'Reset');
        rs.onclick = () => { delete keyOverrides[a.id]; saveKeybinds(); say({ msg: `“${a.label}” reset` }); drawArea(); };
        r.appendChild(rs);
      }
      box.appendChild(r);
    }
    area.replaceChildren(box);
  };

  const comboFor = (key) => [...MOD_ORDER.filter((m) => keysMods.has(m)), key].join('+');
  const holderOf = (combo) => {
    const g = GLOBAL_ACTIONS.find((x) => globalCombo(x) === combo);
    return g ? { a: g, global: true } : keymap.get(combo) ? { a: keymap.get(combo), global: false } : null;
  };

  const drawKeyboard = () => {
    const box = el('div', 'kbd-view');
    const modsRow = el('div', 'kbd-mods');
    modsRow.appendChild(el('span', 'fd', 'Hold:'));
    for (const m of ['Ctrl', 'Alt', 'Shift']) {
      const b = el('button', 'chip' + (keysMods.has(m) ? ' on' : ''), m);
      b.onclick = () => { keysMods.has(m) ? keysMods.delete(m) : keysMods.add(m); keysSel = null; drawArea(); };
      modsRow.appendChild(b);
    }
    modsRow.appendChild(el('span', 'fd', keysMods.size ? `Showing ${[...MOD_ORDER.filter((m) => keysMods.has(m))].join(' + ')} + key` : 'Showing keys pressed on their own'));
    box.appendChild(modsRow);

    const kb = el('div', 'kbd');
    const q = keysQuery.trim();
    for (const row of KB_ROWS) {
      const r = el('div', 'kbd-row');
      for (const [key, label, w] of row) {
        const k = el('button', 'kk');
        k.style.flexGrow = String(w || 1);
        const isMod = key.startsWith('@'), dead = key.startsWith('#');
        if (isMod) {
          const m = key.slice(1);
          k.classList.add('mod');
          if (keysMods.has(m)) k.classList.add('on');
          k.appendChild(el('span', 'kk-key', label));
          k.onclick = () => { keysMods.has(m) ? keysMods.delete(m) : keysMods.add(m); keysSel = null; drawArea(); };
        } else if (dead) {
          k.classList.add('dead'); k.disabled = true;
          k.appendChild(el('span', 'kk-key', label));
        } else {
          const combo = comboFor(key);
          const h = holderOf(combo);
          k.appendChild(el('span', 'kk-key', label || key));
          if (h) {
            k.classList.add(h.global ? 'global' : 'bound');
            k.appendChild(el('span', 'kk-act', h.a.label));
            k.title = `${prettyCombo(combo)}: ${h.a.label}`;
          } else k.title = `${prettyCombo(combo)}: not used`;
          if (q) k.classList.add(h && actionMatches(h.a, [combo], q) ? 'match' : 'dim');
          if (keysSel === combo) k.classList.add('sel-key');
          k.onclick = () => { keysSel = combo; drawArea(); };
        }
        r.appendChild(k);
      }
      kb.appendChild(r);
    }
    box.appendChild(kb);

    // detail / assign panel for the clicked key
    const panel = el('div', 'kbd-panel');
    if (!keysSel) panel.appendChild(el('div', 'fd', 'Click a key to see or change what it does. Use the Ctrl / Alt / Shift buttons (or the keys) for combinations.'));
    else {
      const h = holderOf(keysSel);
      panel.appendChild(el('b', null, prettyCombo(keysSel)));
      if (h && h.global) {
        panel.appendChild(el('span', 'fd', `  ${h.a.label} (works from anywhere — change it in the List view)`));
      } else {
        const sel = el('select', 'select');
        const none = el('option', null, '— Not used —'); none.value = ''; sel.appendChild(none);
        let og = null, grp = null;
        for (const a of ACTIONS) {
          if (a.group !== grp) { grp = a.group; og = el('optgroup'); og.label = grp; sel.appendChild(og); }
          const o = el('option', null, a.label); o.value = a.id;
          if (h && h.a.id === a.id) o.selected = true;
          og.appendChild(o);
        }
        sel.onchange = async () => {
          if (!sel.value) { if (h) { unbindCombo(h.a.id, keysSel); say({ msg: `${prettyCombo(keysSel)} is no longer used` }); } }
          else say(await assignCombo(sel.value, keysSel));
          drawArea();
        };
        panel.append(el('span', 'fd', '  does  '), sel);
      }
    }
    box.appendChild(panel);
    area.replaceChildren(box);
  };

  const drawArea = () => (keysView === 'list' ? drawList() : drawKeyboard());
  drawArea();
}


function tabPlugins(body) {
  const list = el('div', 'plugins');
  const draw = () => {
    list.replaceChildren();
    if (!pluginsInfo.plugins.length) list.appendChild(el('div', 'fd', 'No plugins installed. Put a plugin folder in the plugins folder, then press Reload.'));
    for (const p of pluginsInfo.plugins) {
      const r = el('div', 'plugin-row');
      const n = el('div');
      n.append(el('b', null, p.name), el('span', 'fd', p.version ? `  v${p.version}` : ''));
      if (p.description) n.appendChild(el('div', 'fd', p.description));
      if (p.status !== 'active') n.appendChild(el('div', 'err', 'Failed to load: ' + p.error));
      r.append(n, el('span', 'tag' + (p.status === 'active' ? '' : ' bad'), p.status === 'active' ? 'on' : 'error'));
      list.appendChild(r);
    }
    if (pluginsInfo.providers.length) list.appendChild(el('div', 'fd', 'AI providers: ' + pluginsInfo.providers.map((p) => p.name).join(', ') + '  ·  Ctrl+K to ask.'));
  };
  draw();
  const open = el('button', 'pill-btn', 'Open folder'); open.onclick = () => api.openPluginsFolder();
  const reload = el('button', 'pill-btn', 'Reload'); reload.onclick = async () => { pluginsInfo = await api.reloadPlugins() || pluginsInfo; draw(); };
  const btns = el('div', 'btn-row'); btns.append(open, reload);
  body.append(
    ui.field('Plugins', 'Add features and AI assistants (OpenAI, Ollama, …). Plugins have full access to your PC — only install ones you trust.', btns).f,
    list,
  );
}

/* ================= AI chat (bar under the title; Ask AI dialog in compact mode) =================
 * Only the current request is shown here. Past conversations live in Settings → AI → AI chat history. */
const aiBarEl = $('#ai-bar');
const aiInput = $('#ai-input');
const aiSend = $('#ai-send');
const aiPanel = $('#ai-panel');
const aiModeBtn = $('#ai-mode');
let aiAvailable = false;     // a built-in connection or a plugin provider exists
let aiCurrent = null;        // the exchange on screen: { id, q, state, reply, cmds, dry, result, applied, discarded, ... }
let aiBusy = false;
let aiHistory = [];          // short memory sent to the model so follow-ups work (not shown)
const aiPrompts = [];
const AI_MAX_H = 168;        // chat box grows up to this, then scrolls
const SPIN_VERBS = ['Thinking', 'Planning', 'Pondering', 'Meal-prepping', 'Counting reps', 'Scheduling', 'Stretching', 'Shuffling days', 'Warming up', 'Plotting', 'Brewing', 'Tidying up'];

async function refreshAIAvailability() {
  let overall = 'none';
  try { overall = (await api.ai.get()).overall; } catch (_) {}
  setAIAvailable(overall === 'ready' || overall === 'error' || pluginsInfo.providers.length > 0);
}
function setAIAvailable(v) {
  aiAvailable = !!v;
  const show = aiAvailable && !winState.compact;
  if (aiBarEl.hidden === show) {
    if (!show) resetDock();
    aiBarEl.hidden = !show;
    if (!show) hideAIPanel();
    autoFit();
  }
  updateModeBtn();
}

/* ----- Review / Auto switch (in the bar; same setting as Settings → AI) ----- */
const aiAuto = () => !!settings && settings.aiConfirm === false;
function updateModeBtn() {
  const auto = aiAuto();
  aiModeBtn.textContent = auto ? 'Auto' : 'Review';
  aiModeBtn.classList.toggle('auto', auto);
  aiModeBtn.title = auto ? 'Auto: AI changes apply right away (you can still Undo). Click to review first.' : 'Review: you approve AI changes first. Click to apply them automatically.';
}
async function setAIAuto(on) {
  if (!settings) settings = await api.getSettings();
  settings.aiConfirm = !on;
  updateModeBtn();
  await api.setSettings({ aiConfirm: !on });
  showToast(on ? 'AI changes now apply automatically (Undo still works)' : 'AI changes now wait for your review', null, null, 2200);
}
aiModeBtn.onclick = () => { setAIAuto(!aiAuto()); aiInput.focus(); };
aiModeBtn.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the text box

function focusChat() {
  if (!aiBarEl.hidden) { aiInput.focus(); }
  else askAIModal();
}
const isPending = (ex) => !!ex && ex.state === 'done' && ex.dry && ex.dry.changed && !ex.applied && !ex.discarded;
function showAIPanel(force) {
  if (aiBarEl.hidden || !aiCurrent) return;
  if (!force && !aiBusy && !isPending(aiCurrent)) return; // don't resurface finished conversations
  aiPanel.hidden = false;
  drawCurrent();
}
function hideAIPanel() { aiPanel.hidden = true; }
const updateSend = () => aiSend.classList.toggle('ready', !!aiInput.value.trim() && !aiBusy);

/** Grow a textarea with its content up to `max`, then let it scroll. */
const AI_DOCK_MAX_H = 78;     // docked in the title bar: up to 4 lines, then it scrolls
function autosize(ta, max) {
  const isBar = ta.id === 'ai-input';
  const docked = isBar && dock.on && !document.body.classList.contains('ai-flying');
  if (max == null) max = docked ? AI_DOCK_MAX_H : AI_MAX_H;
  const atEnd = ta.selectionEnd >= ta.value.length;
  const prevScroll = ta.scrollTop;
  ta.style.height = 'auto';                       // measure the natural height…
  const h = Math.min(ta.scrollHeight, max);
  ta.style.height = h + 'px';                     // …grow up to the cap
  const scrolls = ta.scrollHeight > max + 1;
  ta.style.overflowY = scrolls ? 'auto' : 'hidden';
  if (scrolls) ta.scrollTop = atEnd ? ta.scrollHeight : prevScroll; // keep the line you're typing in view
  ta.closest('.ai-input-wrap')?.classList.toggle('multi', h > (parseFloat(getComputedStyle(ta).lineHeight) || 20) + 16);
  if (docked) placeDocked(); // the reply panel hangs under it
}

/* ----- thinking indicator: a white sparkle that turns and breathes, a shimmering verb, a timer ----- */
let spinTimer = null;
function startSpinner() {
  if (spinTimer) return;
  spinTimer = setInterval(() => {
    if (!aiCurrent || !aiCurrent.startedAt) return;
    const secs = Math.floor((Date.now() - aiCurrent.startedAt) / 1000);
    document.querySelectorAll('.cc-meta').forEach((m) => { m.textContent = `${secs}s · Esc to cancel`; });
  }, 250);
}
function stopSpinner() { clearInterval(spinTimer); spinTimer = null; }
const SPARKLE = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 0C8.7 4.6 11.4 7.3 16 8 11.4 8.7 8.7 11.4 8 16 7.3 11.4 4.6 8.7 0 8 4.6 7.3 7.3 4.6 8 0Z" fill="currentColor"/></svg>';
function spinnerEl(ex) {
  const box = el('div', 'cc-spin');
  const g = el('span', 'cc-glyph');
  g.innerHTML = SPARKLE; // static markup, no user content
  box.append(g, el('span', 'cc-text', `${ex.verb}…`), el('span', 'cc-meta', `${Math.floor((Date.now() - ex.startedAt) / 1000)}s · Esc to cancel`));
  return box;
}

/* ----- the panel closes by itself once you've had time to read it ----- */
let aiCloseTimer = null;
// Only real mouse movement over the panel keeps it open — a cursor that just happens to sit where the
// panel popped up used to keep it open forever (that was the "AI info never goes away" bug).
let aiPointerAt = 0;
function scheduleAIClose(ms) {
  clearTimeout(aiCloseTimer);
  aiCloseTimer = setTimeout(() => {
    if (aiBusy || isPending(aiCurrent)) return;          // waiting for an answer or for Apply/Discard
    const mta = document.querySelector('.modal.ai textarea');
    if (mta && mta.value.trim()) return scheduleAIClose(2000); // you've started typing the next question in the dialog
    const pointing = aiPanel.matches(':hover') || !!document.querySelector('.modal.ai:hover');
    if (pointing && Date.now() - aiPointerAt < 1200) return scheduleAIClose(1200); // you're moving the mouse over it
    closeAIUI(true);
  }, ms);
}
function readingTime(ex) {
  const r = ex.result || ex.dry || { lines: [] };
  const chars = (ex.reply || '').length + r.lines.join(' ').length * 0.4;
  return Math.max(3000, Math.min(8000, 2000 + chars * 25)) + (ex.typed ? 0 : 1100);
}
function closeAIUI(auto) {
  clearTimeout(aiCloseTimer);
  const ex = aiCurrent;
  const wasOpen = !aiPanel.hidden || !!document.querySelector('.modal.ai');
  hideAIPanel();
  if (document.querySelector('.modal.ai')) closeModal();
  // hand Undo over to a toast so it's still one click away
  if (auto && wasOpen && ex && ex.result && ex.result.changed && canUndoExchange(ex)) {
    const n = ex.result.lines.filter((l) => !l.startsWith('  ·')).length;
    showToast(`AI: ${n} change${n === 1 ? '' : 's'} applied`, 'Undo', () => undoExchange(ex));
  }
}
aiPanel.addEventListener('pointermove', (e) => { if (e.movementX || e.movementY) aiPointerAt = Date.now(); });

/* ----- type-out animation for the AI's message ----- */
function typeOut(node, text, done) {
  const total = text.length;
  const per = Math.max(6, Math.min(24, 1100 / Math.max(1, total))); // whole message in ~1s
  const t0 = performance.now();
  node.textContent = '';
  node.classList.add('typing');
  const tick = (now) => {
    if (!node.isConnected) { done(); return; }
    const n = Math.min(total, Math.floor((now - t0) / per) + 1);
    node.textContent = text.slice(0, n);
    if (n < total) requestAnimationFrame(tick);
    else { node.classList.remove('typing'); done(); }
  };
  requestAnimationFrame(tick);
}

/* ----- history (Settings → AI → AI chat history) ----- */
function statusOf(ex) {
  if (ex.state === 'error') return 'error';
  if (ex.state === 'cancelled') return 'cancelled';
  if (ex.undone) return 'undone';
  if (ex.applied && ex.result && ex.result.changed) return 'applied';
  if (ex.applied && ex.dry && ex.dry.show) return 'opened';
  if (ex.discarded) return 'discarded';
  if (ex.dry && ex.dry.changed) return 'pending';
  return 'no changes';
}
function mergeMemory(a, b) {
  if (!a && !b) return null;
  const add = [...new Set([...(b?.added || []), ...(a?.added || [])])];
  const rem = [...new Set([...(b?.removed || []), ...(a?.removed || [])])];
  return add.length || rem.length ? { added: add, removed: rem } : null;
}
const memoryLines = (m) => (m ? [...m.added.map((x) => `+ ${x}`), ...m.removed.map((x) => `− ${x}`)] : []);
function recordHistory(ex) {
  const r = ex.result || ex.dry || { lines: [], notes: [] };
  api.ai.history('add', { id: ex.id, at: ex.startedAt, q: ex.q, reply: ex.reply || '', lines: r.lines, notes: r.notes, memory: memoryLines(ex.memory), status: statusOf(ex), provider: ex.provider || '', error: ex.error || '' });
}
function updateHistory(ex) {
  const r = ex.result || ex.dry || { lines: [], notes: [] };
  api.ai.history('update', { id: ex.id, patch: { status: statusOf(ex), lines: r.lines, notes: r.notes } });
}

/** Ask the AI, dry-run its commands, and if they'd change nothing, give it one chance to fix them. */
async function aiRequest(text, ex) {
  aiKeysSticky = KEYS_TALK.test(text) || aiHistory.slice(-2).some((m) => m.role === 'user' && KEYS_TALK.test(m.content));
  ex.reqId = uid();
  let r = await api.askAI({ text, history: aiHistory, reqId: ex.reqId });
  if (r.cancelled || ex.cancelled) return { cancelled: true };
  const firstMemory = r.memory || null; // memory saved by the first answer stays saved even if we retry
  if (r.error) return { error: r.error, needsSetup: r.needsSetup };
  let cmds = Array.isArray(r.ops) ? r.ops : [];
  let dry = dryRunCommands(cmds);
  let turn = [{ role: 'user', content: text }, { role: 'assistant', content: JSON.stringify({ reply: r.reply, ops: cmds }) }];
  if (cmds.length && !dry.changed && !dry.show && dry.notes.length) {
    const fix = `Those commands changed nothing: ${dry.notes.slice(0, 4).join('; ')}. Reply with corrected JSON.`;
    ex.reqId = uid();
    const r2 = await api.askAI({ text: fix, history: [...aiHistory, ...turn], reqId: ex.reqId });
    if (r2.cancelled || ex.cancelled) return { cancelled: true };
    if (!r2.error && Array.isArray(r2.ops)) {
      const d2 = dryRunCommands(r2.ops);
      if (d2.changed || d2.show) {
        r = r2; cmds = r2.ops; dry = d2;
        turn = [{ role: 'user', content: text }, { role: 'assistant', content: JSON.stringify({ reply: r2.reply, ops: r2.ops }) }];
      }
    }
  }
  aiHistory = [...aiHistory, ...turn].slice(-6);
  return { reply: r.reply, cmds, dry, provider: r.provider, memory: mergeMemory(r.memory, firstMemory) };
}

async function sendAI(text) {
  text = String(text || '').trim();
  if (!text || aiBusy) return false;
  aiBusy = true;
  aiPrompts.push(text);
  const ex = { id: uid(), q: text, state: 'waiting', startedAt: Date.now(), verb: SPIN_VERBS[Math.floor(Math.random() * SPIN_VERBS.length)] };
  aiCurrent = ex;
  clearTimeout(aiCloseTimer);
  showAIPanel(true);
  drawCurrent();
  startSpinner();
  updateSend();
  const r = await aiRequest(text, ex);
  if (ex.cancelled || aiCurrent !== ex) return false; // cancelled while waiting (already handled)
  aiBusy = false;
  stopSpinner();
  updateSend();
  if (r.cancelled) { ex.state = 'cancelled'; drawCurrent(); return false; }
  if (r.error) Object.assign(ex, { state: 'error', error: r.error, needsSetup: r.needsSetup });
  else {
    Object.assign(ex, { state: 'done', reply: r.reply || '', cmds: r.cmds, dry: r.dry, provider: r.provider, memory: r.memory || null });
    if (r.dry.show && !r.dry.changed) { showPath(r.dry.show); ex.applied = true; }
    else if (r.dry.changed && aiAuto()) applyExchange(ex, true);
  }
  recordHistory(ex);
  if (ex.memory && memEditorReload) memEditorReload();
  if (aiPanel.hidden && !aiBarEl.hidden) aiPanel.hidden = false;
  drawCurrent();
  if (ex.state === 'error') scheduleAIClose(12000);
  else if (!isPending(ex)) scheduleAIClose(readingTime(ex));
  return true;
}
function cancelAI() {
  const ex = aiCurrent;
  if (!aiBusy || !ex) return false;
  ex.cancelled = true;
  ex.state = 'cancelled';
  if (ex.reqId) api.ai.cancel(ex.reqId);
  aiBusy = false;
  stopSpinner();
  updateSend();
  recordHistory(ex);
  drawCurrent();
  scheduleAIClose(1500);
  return true;
}
function applyExchange(ex, silent) {
  const res = applyCommands(ex.cmds);
  Object.assign(ex, { applied: true, result: res, undoAt: undoStack.length });
  if (!silent) { updateHistory(ex); drawCurrent(); scheduleAIClose(2400); }
}

function exchangeEl(ex) {
  const box = el('div', 'ex');
  box.appendChild(el('div', 'ex-q', ex.q));
  if (ex.state === 'waiting') { box.appendChild(spinnerEl(ex)); return box; }
  if (ex.state === 'cancelled') { box.appendChild(el('div', 'ex-state muted', 'Cancelled.')); return box; }
  if (ex.state === 'error') {
    box.appendChild(el('div', 'err pre', ex.error));
    if (ex.needsSetup) { const b = el('button', 'pill-btn accent', 'Connect an AI'); b.onclick = () => settingsModal('ai'); box.appendChild(b); }
    return box;
  }
  const rest = el('div', 'ex-rest');
  const r = ex.result || ex.dry;
  if (r.lines.length) {
    const ul = el('ul', 'ex-changes' + (ex.applied ? ' done' : ''));
    for (const l of r.lines) ul.appendChild(el('li', l.startsWith('  ·') ? 'sub' : null, l.replace(/^\s+·\s*/, '')));
    rest.appendChild(ul);
  }
  if (r.notes.length) rest.appendChild(el('div', 'ex-notes', r.notes.join('  ·  ')));
  if (ex.memory) {
    const m = el('div', 'ex-mem');
    const parts = [];
    if (ex.memory.added.length) parts.push(`Remembered: ${ex.memory.added.join(' · ')}`);
    if (ex.memory.removed.length) parts.push(`Forgot: ${ex.memory.removed.join(' · ')}`);
    m.appendChild(el('span', null, parts.join('   ')));
    const edit = el('button', 'link-btn', 'Edit');
    edit.onclick = () => openMemoryEditor();
    m.appendChild(edit);
    rest.appendChild(m);
  }
  const act = el('div', 'ex-actions');
  if (isPending(ex)) {
    const n = ex.dry.lines.filter((l) => !l.startsWith('  ·')).length;
    const d = el('button', 'pill-btn', 'Discard');
    d.onclick = () => { ex.discarded = true; updateHistory(ex); drawCurrent(); scheduleAIClose(900); };
    const a = el('button', 'pill-btn accent', n > 1 ? `Apply ${n} changes` : 'Apply');
    a.onclick = () => applyExchange(ex);
    act.append(d, a);
  } else if (ex.applied && ex.result && ex.result.changed) {
    act.appendChild(el('span', 'ex-state' + (ex.undone ? ' muted' : ''), ex.undone ? 'Undone' : 'Applied'));
    if (canUndoExchange(ex)) {
      const u = el('button', 'link-btn', 'Undo');
      u.onclick = () => { undoExchange(ex); drawCurrent(); };
      act.appendChild(u);
    }
  } else if (ex.discarded) act.appendChild(el('span', 'ex-state muted', 'Discarded'));
  if (ex.provider) act.appendChild(el('span', 'ex-by', ex.provider));
  if (act.children.length) rest.appendChild(act);

  const reveal = () => {
    rest.classList.remove('waiting');
    rest.classList.add('reveal');
    [...rest.querySelectorAll('li, .ex-notes, .ex-mem, .ex-actions')].forEach((n, i) => { n.style.animationDelay = `${i * 70}ms`; });
  };
  if (ex.reply) {
    const a = el('div', 'ex-a');
    box.appendChild(a);
    if (ex.typed) a.textContent = ex.reply;
    else {
      rest.classList.add('waiting');
      typeOut(a, ex.reply, () => { ex.typed = true; reveal(); });
    }
  } else ex.typed = true;
  box.appendChild(rest);
  return box;
}
function drawCurrent() {
  const targets = [aiPanel.hidden ? null : aiPanel, document.querySelector('.modal.ai .ai-thread')].filter(Boolean);
  for (const c of targets) {
    c.replaceChildren();
    if (!aiCurrent) continue;
    if (c === aiPanel) {
      const close = el('button', 'icon-btn sm ai-close');
      close.title = aiBusy ? 'Cancel (Esc)' : 'Close (Esc)';
      close.appendChild(el('span', 'g-close'));
      close.onclick = () => { if (!cancelAI()) closeAIUI(false); };
      c.appendChild(close);
    }
    c.appendChild(exchangeEl(aiCurrent));
  }
}

aiInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    if (cancelAI()) return;
    if (!aiPanel.hidden) hideAIPanel(); else { aiInput.blur(); content.focus({ preventScroll: true }); }
    return;
  }
  e.stopPropagation();
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    const v = aiInput.value;
    if (v.trim() && !aiBusy) { aiInput.value = ''; autosize(aiInput); sendAI(v); }
  } else if (e.key === 'ArrowUp' && !aiInput.value && aiPrompts.length) {
    e.preventDefault(); aiInput.value = aiPrompts[aiPrompts.length - 1]; autosize(aiInput); updateSend();
  }
});
aiInput.addEventListener('input', () => { autosize(aiInput); updateSend(); });
aiInput.addEventListener('focus', () => showAIPanel());
aiSend.onclick = () => { const v = aiInput.value; if (v.trim() && !aiBusy) { aiInput.value = ''; autosize(aiInput); sendAI(v); } aiInput.focus(); };
aiSend.addEventListener('mousedown', (e) => e.preventDefault());
document.addEventListener('mousedown', (e) => { if (!aiPanel.hidden && !aiBarEl.contains(e.target) && !modalEl.contains(e.target)) hideAIPanel(); });
new ResizeObserver(() => { if (aiInput.value) autosize(aiInput); }).observe(aiBarEl);

/* ================= AI bar ⇄ title bar =================
 * Scroll the plan and the AI bar flies up into the title bar (between Back and the window buttons), so the plan
 * gets its room; scroll back to the top and it flies back down. It shrinks on the way (everything inside it
 * scales smoothly) and is motion-blurred by how fast it's moving.
 * Only the pill (.ai-input-wrap) moves: while docked or flying it's position: fixed and placed here every frame,
 * so the text box keeps its focus, caret and text. #ai-bar stays behind as an empty box — collapsed in the
 * normal layout (the plan slides up into the space), left in place in the small-window page layout (where it
 * scrolls away with the header).
 * Normal layout: docks once the plan is scrolled down; comes back when you scroll (or wheel) back to the top,
 * or open another view. Page layout: docks when the bar reaches the top; comes back when you scroll above it. */
const aiWrap = aiBarEl.querySelector('.ai-input-wrap');
const tbAi = $('#tb-ai');
const titlebarEl = $('#titlebar');
const blurNode = document.getElementById('ai-mblur-g');
const DOCK_MS = 440, UNDOCK_MS = 400;
const isPageMode = () => document.body.classList.contains('page-scroll');
const aiIsFixed = () => document.body.classList.contains('ai-fixed');
const AI_STICK_TOP = 6; // (px) where the AI bar sticks in the scrolling page — matches .ai-bar's `top`
/** Room the AI bar takes at the top of the scrolling page when it sticks there (0 when it can't, e.g. it's docked). */
const stickyAIH = () => (isPageMode() && !aiBarEl.hidden && !aiIsFixed() ? aiBarEl.offsetHeight + AI_STICK_TOP : 0);
const lerp = (a, b, t) => a + (b - a) * t;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const dockAnimOK = () => (!settings || settings.animations !== false) && !matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How wide the pill would be up in the title bar. */
function dockRoom() {
  const cs = getComputedStyle(titlebarEl);
  const btns = titlebarEl.querySelector('.tb-buttons').offsetWidth;
  const back = tbLeft.querySelector('.tb-back') ? 28 + 8 : 0;
  const text = tbLeft.querySelector('.tb-text') ? 1e4 : 0; // the compact widget's one-line header lives there
  return titlebarEl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - btns - back - text - 16;
}
function canDock() {
  return !IS_SETTINGS_WIN && !aiBarEl.hidden && !winState.compact && !!settings && settings.aiDock !== false && dockRoom() >= 110;
}
/** Where the pill sits inside the AI bar (its normal place). */
function flowTarget() {
  const b = aiBarEl.getBoundingClientRect();
  const cs = getComputedStyle(aiBarEl);
  const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
  return { x: b.left + pl, y: b.top + parseFloat(cs.paddingTop), w: b.width - pl - pr, padB: parseFloat(cs.paddingBottom) };
}
/** Where it sits docked in the title bar. */
function dockTarget() {
  const r = tbAi.getBoundingClientRect();
  return { x: r.left, y: r.top + (r.height - 30) / 2, w: Math.max(60, r.width), padB: 0 };
}
function setBlur(sx, sy) { if (blurNode) blurNode.setAttribute('stdDeviation', `${sx.toFixed(2)} ${sy.toFixed(2)}`); }
function setCollapse(px) {
  dock.collapse = px;
  aiBarEl.style.marginBottom = px > 0.5 ? `${-px}px` : '';
}
/** Put the (fixed) pill at a window position, k = 0 full … 1 docked, s = extra scale while flying. */
function placePill(x, y, w, k, s = 1, padB = 0) {
  aiWrap.style.setProperty('--dk', k.toFixed(4));
  aiWrap.style.transform = 'none';
  aiWrap.style.left = '0px'; aiWrap.style.top = '0px';
  const o = aiWrap.getBoundingClientRect(); // origin of the fixed box (the window, or the shell)
  aiWrap.style.left = `${x - o.left}px`;
  aiWrap.style.top = `${y - o.top}px`;
  aiWrap.style.width = `${Math.max(40, w)}px`;
  aiWrap.style.transform = s === 1 ? '' : `scale(${s.toFixed(4)})`;
  dock.cur = { x, y, w, k };
  // the reply panel hangs under the pill: in the bar it lines up with it, docked it spans the window
  const m = lerp(x - (aiBarEl.getBoundingClientRect().left), 10, k);
  const margin = Math.max(8, Number.isFinite(m) ? m : 10);
  aiPanel.style.left = `${margin - o.left}px`;
  aiPanel.style.width = `${Math.max(160, innerWidth - margin * 2)}px`;
  aiPanel.style.top = `${y + o.height - o.top + lerp(padB - 6, 6, k)}px`;
}
/** Pull the pill out of the bar (same spot, same size) so it can fly. */
function startFixed() {
  if (aiIsFixed()) return;
  const r = aiWrap.getBoundingClientRect();
  aiWrap.style.setProperty('--ai-h0', `${aiInput.getBoundingClientRect().height}px`);
  aiWrap.style.setProperty('--ai-fs0', getComputedStyle(aiInput).fontSize);
  dock.barH = aiBarEl.offsetHeight;
  aiBarEl.style.height = `${dock.barH}px`; // its place keeps its size while the pill is away
  document.body.classList.add('ai-fixed');
  syncStickyVar();
  placePill(r.left, r.top, r.width, 0, 1, flowTarget().padB);
}
function syncStickyVar() { document.documentElement.style.setProperty('--sticky-h', `${stickyAIH()}px`); syncStuck(); }
/** Is the AI bar stuck to the top of the scrolling page right now? Only then does it get a backing (see styles.css).
 * When it's about to fly up into the title bar instead, it never gets one. */
function syncStuck() {
  const stuck = isPageMode() && !aiBarEl.hidden && !aiIsFixed() && !canDock() && pageEl.scrollTop > aiNatTop() - AI_STICK_TOP + 0.5;
  document.body.classList.toggle('ai-stuck', stuck);
}
/** Back into the bar, as if it never left. */
function endFixed() {
  document.body.classList.remove('ai-fixed', 'ai-flying', 'ai-docked');
  for (const p of ['left', 'top', 'width', 'transform', 'opacity', '--dk', '--ai-hd']) aiWrap.style.removeProperty(p);
  for (const p of ['left', 'top', 'width']) aiPanel.style.removeProperty(p);
  aiWrap.classList.remove('tight');
  aiInput.placeholder = 'Ask AI to change your plan…';
  setCollapse(0);
  aiBarEl.style.removeProperty('height');
  dock.cur = null;
  syncStickyVar();
  autosize(aiInput);
}
/** Undock at once, no animation (the bar is going away, the window turned compact, …). */
function resetDock() {
  if (dock.anim) cancelAnimationFrame(dock.anim);
  dock.anim = 0; dock.on = false; dock.flyingTo = null; dock.pendingUp = false;
  if (aiIsFixed()) endFixed();
}
/** Keep the docked pill in its slot (window resized, Back button came or went, …). */
function placeDocked() {
  if (!dock.on || dock.anim || !aiIsFixed()) return;
  const t = dockTarget();
  placePill(t.x, t.y, t.w, 1);
}
function fly(toDock) {
  if (dock.flyingTo === toDock || (!dock.anim && dock.on === toDock)) return;
  if (dock.anim) cancelAnimationFrame(dock.anim);
  startFixed();
  const b = document.body.classList;
  aiWrap.style.setProperty('--ai-hd', `${toDock ? 24 : Math.max(24, aiInput.getBoundingClientRect().height)}px`); // its docked height, for the morph
  b.add('ai-flying');
  b.toggle('ai-docked', toDock); // the title bar makes room for it (or gives the room back) while it flies
  if (toDock) {
    const tight = dockRoom() < 230;
    aiWrap.classList.toggle('tight', tight);
    aiInput.placeholder = tight ? 'Ask AI…' : 'Ask AI to change your plan…';
  } else aiInput.placeholder = 'Ask AI to change your plan…';
  dock.flyingTo = toDock;
  dock.pendingUp = false;
  const c0 = dock.cur || { ...flowTarget(), k: 0 };
  const col0 = dock.collapse;
  const D = dockAnimOK() ? (toDock ? DOCK_MS : UNDOCK_MS) : 0;
  const start = performance.now();
  let prev = null;
  const step = (now) => {
    const t = D ? Math.min(1, Math.max(0, (now - start) / D)) : 1; // (a frame's time can be a hair before `start`)
    const e = easeInOut(t);
    // the normal layout closes the bar's gap as it leaves (and opens it as it comes back)
    setCollapse(lerp(col0, toDock && !isPageMode() ? dock.barH : 0, e));
    const tg = toDock ? dockTarget() : flowTarget(); // live: follows scrolling, resizing, the Back button folding
    const x = lerp(c0.x, tg.x, e), y = lerp(c0.y, tg.y, e), w = lerp(c0.w, tg.w, e);
    const k = Math.min(1, Math.max(0, lerp(c0.k, toDock ? 1 : 0, e)));
    const s = 1 - 0.08 * Math.sin(Math.PI * t); // dips a little mid-flight, then settles
    placePill(x, y, w, k, s, lerp(c0.padB ?? 0, tg.padB, e));
    aiWrap.style.opacity = t < 1 ? String(1 - 0.12 * Math.sin(Math.PI * t)) : '';
    // motion blur along the direction it's travelling, as strong as it's fast
    if (prev && t < 1) {
      const f = 16.7 / Math.max(1, now - prev.now);
      const dl = Math.abs(x - prev.x), dr = Math.abs(x + w - prev.x - prev.w);
      setBlur(Math.min(3.5, Math.max(dl, dr) * f * 0.3), Math.min(4.5, Math.abs(y - prev.y) * f * 0.32));
    }
    prev = { now, x, y, w };
    if (t < 1) { dock.anim = requestAnimationFrame(step); return; }
    // landed
    dock.anim = 0; dock.flyingTo = null; dock.on = toDock;
    setBlur(0, 0);
    b.remove('ai-flying');
    if (toDock) { aiWrap.style.transform = ''; autosize(aiInput); placeDocked(); } else endFixed();
    const up = dock.pendingUp; dock.pendingUp = false;
    evalDock(up ? 'up' : 'settle'); // the scroll may have moved on while it flew
  };
  if (D) dock.anim = requestAnimationFrame(step); else step(start);
}
/** Top of the AI bar's normal place in the scrolling page (page layout). */
function aiNatTop() { return headEl.getBoundingClientRect().bottom - pageEl.getBoundingClientRect().top + pageEl.scrollTop; }
/** Decide whether the bar should be docked, and fly it if that changed. why: 'scroll' | 'up' | 'view' | 'settle' | … */
function evalDock(why) {
  if (IS_SETTINGS_WIN) return;
  try { evalDock0(why); } finally { syncStuck(); }
}
function evalDock0(why) {
  if (dock.anim) return;
  if (!canDock()) {
    if (dock.on) { if (aiBarEl.hidden || winState.compact) resetDock(); else fly(false); }
    return;
  }
  if (isPageMode()) {
    // it docks the moment it would start sticking to the top, and comes back as soon as its place shows again
    const st = pageEl.scrollTop, at = aiNatTop() - AI_STICK_TOP;
    if (!dock.on && st > at + 1) fly(true);
    else if (dock.on && st < at - 1) fly(false);
  } else {
    const st = content.scrollTop, max = content.scrollHeight - content.clientHeight;
    if (!dock.on && st > 0 && st >= Math.min(12, max)) fly(true);
    else if (dock.on && st <= 0 && (why === 'up' || why === 'view' || why === 'mode')) fly(false);
  }
}
content.addEventListener('scroll', () => {
  if (isPageMode()) return;
  const st = content.scrollTop;
  const up = st < dock.lastSt;
  dock.lastSt = st;
  if (dock.anim) return; // (the gap closing can nudge the scroll — that's not you scrolling)
  evalDock(up && st <= 0 ? 'up' : 'scroll');
}, { passive: true });
pageEl.addEventListener('scroll', () => { if (isPageMode()) { evalDock('scroll'); syncStuck(); } }, { passive: true });
// at the very top there's nothing left to scroll, so a wheel up is how you ask for the bar back
pageEl.addEventListener('wheel', (e) => {
  if (e.deltaY >= 0 || isPageMode() || content.scrollTop > 0) return;
  if (dock.anim) { if (dock.flyingTo) dock.pendingUp = true; return; }
  if (dock.on) evalDock('up');
}, { passive: true });
new ResizeObserver(() => { placeDocked(); }).observe(tbAi);
window.addEventListener('resize', () => { placeDocked(); requestAnimationFrame(() => evalDock('resize')); });

/* ================= window state ================= */
function applyOpacityVars() {
  const r = document.documentElement.style;
  r.setProperty('--bg-a', String(winState.bgOpacity));
  r.setProperty('--inactive', String(winState.inactiveOpacity));
  r.setProperty('--ct-opacity', String(winState.clickThroughOpacity));
  r.setProperty('--txt', String(winState.textOpacity ?? 1));
  document.body.classList.toggle('text-separate', winState.textLinked === false);
}
function applyWinState(st) {
  const wasCompact = winState.compact;
  const wasClick = winState.clickThrough;
  Object.assign(winState, st || {});
  const b = document.body.classList;
  b.toggle('solid', winState.glass === 'solid');
  b.toggle('frosted', winState.glass === 'frosted');
  if (IS_SETTINGS_WIN) { applyOpacityVars(); return; } // the Settings window only shares the look, not the app's mode
  b.toggle('maximized', !!winState.fullscreen);
  b.toggle('compact', !!winState.compact);
  b.toggle('clickthrough', !!winState.clickThrough);
  b.toggle('ctxfade', !!winState.ctxFade);
  applyOpacityVars();
  $('#btn-max').title = winState.fullscreen ? 'Exit full screen (F11)' : 'Full screen (F11)';
  if (winState.compact && !wasCompact && settings && settings.jumpToToday) {
    // optional: the widget opens on today
    const now = new Date();
    const todayKey = keyOf(startOfWeek(now));
    const todayId = ensureWeek(todayKey).days[now.getDay()].id;
    if (!(nav.weekKey === todayKey && nav.path[0] === todayId)) goToday(true);
  } else if (winState.compact !== wasCompact) render(); // by default: stay on the same screen
  if (winState.compact !== wasCompact) setAIAvailable(aiAvailable);
  if (winState.clickThrough && !wasClick && !IS_SETTINGS_WIN) showToast(`Click-through on  ·  ${prettyAccel(winState.clickThroughHotkey)} to use the overlay again`, null, null, 3500);
}
async function toggleOnTop() {
  const v = await api.cmd('alwaysOnTop');
  showToast(v ? 'Keep on top: on' : 'Keep on top: off', null, null, 1600);
}

/* ----- custom resize (transparent windows don't get native resize borders) ----- */
document.querySelectorAll('.rz').forEach((h) => {
  h.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const edge = h.dataset.edge;
    const sx = e.screenX, sy = e.screenY;
    const sb = { x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight };
    const MIN_W = IS_SETTINGS_WIN ? 380 : winState.minSize.width, MIN_H = IS_SETTINGS_WIN ? 320 : winState.minSize.height;
    let raf = 0, last = null;
    const move = (ev) => {
      const dx = ev.screenX - sx, dy = ev.screenY - sy;
      let { x, y, w, h: hh } = sb;
      if (edge.includes('e')) w = Math.max(MIN_W, sb.w + dx);
      if (edge.includes('s')) hh = Math.max(MIN_H, sb.h + dy);
      if (edge.includes('w')) { w = Math.max(MIN_W, sb.w - dx); x = sb.x + (sb.w - w); }
      if (edge.includes('n')) { hh = Math.max(MIN_H, sb.h - dy); y = sb.y + (sb.h - hh); }
      last = { x, y, width: w, height: hh, edge };
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) api.setBounds(last); });
    };
    const up = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      if (last) api.setBounds({ ...last, final: true });
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
});

/* ================= keybindings (all editable in Settings → Keys) ================= */
const KEY_NAMES = {
  Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Escape', Backspace: 'Backspace', Tab: 'Tab',
  Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ContextMenu: 'ContextMenu',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', NumpadAdd: 'NumAdd', NumpadSubtract: 'NumSub', NumpadMultiply: 'NumMul', NumpadDivide: 'NumDiv', NumpadDecimal: 'NumDot',
};
const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Win'];
function keyName(e) {
  const c = e.code || '';
  let k = null;
  if (/^Key[A-Z]$/.test(c)) k = c.slice(3);
  else if (/^Digit\d$/.test(c)) k = c.slice(5);
  else if (/^Numpad\d$/.test(c)) k = 'Num' + c.slice(6);
  else if (/^F\d{1,2}$/.test(c)) k = c;
  else if (KEY_NAMES[c]) k = KEY_NAMES[c];
  else if (e.key && e.key.length === 1) k = e.key.toUpperCase();
  if (k && k.includes('+')) k = 'Plus';
  return k;
}
function comboFromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'OS', 'CapsLock', 'AltGraph'].includes(e.key)) return null;
  const k = keyName(e);
  if (!k) return null;
  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Win');
  return [...mods, k].join('+');
}
const KEY_GLYPH = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Delete: 'Del', ContextMenu: 'Menu', PageUp: 'PgUp', PageDown: 'PgDn', NumAdd: 'Num +', NumSub: 'Num −', NumMul: 'Num ×', NumDiv: 'Num ÷', NumDot: 'Num .' };
function prettyCombo(c) { return c ? c.split('+').map((p) => KEY_GLYPH[p] || p).join(' + ') : ''; }
// Electron accelerators (for the global shortcuts) <-> our combo format
const ACCEL_KEY = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Return', NumAdd: 'numadd', NumSub: 'numsub', NumMul: 'nummult', NumDiv: 'numdiv', NumDot: 'numdec' };
function comboToAccel(c) {
  const parts = c.split('+');
  const k = parts.pop();
  if (k === 'ContextMenu') return null;
  const key = ACCEL_KEY[k] || (/^Num\d$/.test(k) ? 'num' + k.slice(3) : k);
  return [...parts.map((m) => ({ Ctrl: 'Control', Win: 'Super' }[m] || m)), key].join('+');
}
function accelToCombo(a) {
  if (!a) return '';
  const parts = a.split('+');
  const k = parts.pop();
  const mods = parts.map((m) => ({ Control: 'Ctrl', CommandOrControl: 'Ctrl', CmdOrCtrl: 'Ctrl', Super: 'Win', Meta: 'Win', Command: 'Win', Cmd: 'Win' }[m] || m));
  const rev = Object.fromEntries(Object.entries(ACCEL_KEY).map(([x, y]) => [y, x]));
  const key = rev[k] || (/^num\d$/i.test(k) ? 'Num' + k.slice(3) : k);
  return [...MOD_ORDER.filter((m) => mods.includes(m)), key].join('+');
}

const layoutActions = [0, 1, 2, 3].flatMap((i) => [
  { id: `layout.apply${i + 1}`, group: 'Layouts', label: `Restore layout ${i + 1}`, keys: [`Ctrl+${i + 1}`], run: () => applyLayout(i) },
  { id: `layout.save${i + 1}`, group: 'Layouts', label: `Save layout ${i + 1}`, keys: [`Ctrl+Shift+${i + 1}`], run: () => saveLayout(i) },
]);
const ACTIONS = [
  { id: 'nav.up', group: 'Navigate', label: 'Move up', keys: ['ArrowUp'], kb: true, run: () => moveVertical(-1) },
  { id: 'nav.down', group: 'Navigate', label: 'Move down', keys: ['ArrowDown'], kb: true, run: () => moveVertical(1) },
  { id: 'nav.left', group: 'Navigate', label: 'Move left (to the day / category)', keys: ['ArrowLeft'], kb: true, run: () => moveHorizontal(-1) },
  { id: 'nav.right', group: 'Navigate', label: 'Move right (into its items)', keys: ['ArrowRight'], kb: true, run: () => moveHorizontal(1) },
  { id: 'nav.open', group: 'Navigate', label: 'Open the selected row', keys: ['Shift+ArrowRight', 'Enter'], kb: true, run: goForward },
  { id: 'nav.back', group: 'Navigate', label: 'Back to the parent', keys: ['Shift+ArrowLeft', 'Backspace'], kb: true, run: goUp },
  { id: 'nav.prevWeek', group: 'Navigate', label: 'Previous week', keys: ['Ctrl+ArrowLeft'], run: () => shiftWeekKeepLevel(-1) },
  { id: 'nav.nextWeek', group: 'Navigate', label: 'Next week', keys: ['Ctrl+ArrowRight'], run: () => shiftWeekKeepLevel(1) },
  { id: 'nav.prevDay', group: 'Navigate', label: 'Previous day', keys: ['['], run: () => (nav.path.length ? shiftDay(-1) : shiftWeek(-1)) },
  { id: 'nav.nextDay', group: 'Navigate', label: 'Next day', keys: [']'], run: () => (nav.path.length ? shiftDay(1) : shiftWeek(1)) },
  { id: 'nav.today', group: 'Navigate', label: 'Go to today', keys: ['T'], run: () => goToday() },
  { id: 'nav.week', group: 'Navigate', label: 'Back to the week view', keys: ['W'], run: () => goWeek() },
  { id: 'edit.add', group: 'Edit', label: 'Add an item', keys: ['N'], kb: true, run: keyAdd },
  { id: 'edit.addCategory', group: 'Edit', label: 'Add a category / heading', keys: ['Shift+N'], kb: true, run: () => (nav.path.length ? addHeading() : keyAdd()) },
  { id: 'edit.toggle', group: 'Edit', label: 'Mark done / not done', keys: ['Space'], kb: true, run: () => selId && toggleDone(selId) },
  { id: 'edit.rename', group: 'Edit', label: 'Rename', keys: ['F2'], kb: true, run: () => selId && startRename(selId) },
  { id: 'edit.delete', group: 'Edit', label: 'Delete (a repeating one: just this week)', keys: ['Delete'], kb: true, run: () => selId && removeNode(selId) },
  { id: 'edit.deleteAll', group: 'Edit', label: 'Delete a repeating one from every week', keys: ['Shift+Delete'], kb: true, run: () => selId && removeNode(selId, true) },
  { id: 'edit.resolve', group: 'Edit', label: 'Resolve all (the section and everything in it)', keys: ['Ctrl+Enter'], kb: true, run: () => selId && resolveNode(selId) },
  ...KINDS.map((k, i) => ({ id: 'kind.' + k, group: 'Type', label: `Make it ${{ normal: 'normal', temp: 'temporary (this week only)', repeat: 'repeating (every week)', remind: 'a reminder (with a time)' }[k]}`, keys: [String(i + 1)], kb: true, run: () => { const id = kindTarget(); if (id) setKind(id, k); } })),
  { id: 'edit.moveUp', group: 'Edit', label: 'Move item up', keys: ['Alt+ArrowUp'], kb: true, run: () => selId && moveNode(selId, -1) },
  { id: 'edit.moveDown', group: 'Edit', label: 'Move item down', keys: ['Alt+ArrowDown'], kb: true, run: () => selId && moveNode(selId, 1) },
  { id: 'edit.undo', group: 'Edit', label: 'Undo', keys: ['Ctrl+Z'], run: () => undo() },
  { id: 'edit.redo', group: 'Edit', label: 'Redo', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], run: () => redo() },
  { id: 'edit.rowMenu', group: 'Edit', label: 'Options for the selected row', keys: ['ContextMenu', 'Shift+F10'], run: () => { const r = curRow(); if (r) { const b = r.el.getBoundingClientRect(); rowMenu(selId, b.left + 30, b.bottom); } } },
  { id: 'edit.copyWeek', group: 'Edit', label: 'Copy last week into this week', keys: [], run: () => copyPreviousWeek() },
  { id: 'win.hide', group: 'Window', label: 'Hide the overlay', keys: ['Escape'], run: () => { hideToast(); api.cmd('hide'); } },
  { id: 'win.compact', group: 'Window', label: 'Compact widget / full view', keys: ['Ctrl+E'], run: () => api.cmd('compact') },
  { id: 'win.fullscreen', group: 'Window', label: 'Full screen', keys: ['F11'], run: () => api.cmd('fullscreen') },
  { id: 'win.onTop', group: 'Window', label: 'Keep on top on / off', keys: ['Ctrl+T'], run: () => toggleOnTop() },
  { id: 'win.nextDisplay', group: 'Window', label: 'Move to next display', keys: ['Ctrl+M'], run: () => api.cmd('nextDisplay') },
  { id: 'win.fit', group: 'Window', label: 'Fit window to content', keys: [], run: () => fitToContent() },
  ...layoutActions,
  { id: 'app.menu', group: 'App', label: 'Open the ••• menu', keys: ['F10'], run: () => mainMenu() },
  { id: 'app.askAI', group: 'App', label: 'Ask AI (focus the chat bar)', keys: ['Ctrl+K', '/'], run: () => focusChat() },
  { id: 'app.settings', group: 'App', label: 'Settings', keys: ['Ctrl+,'], run: () => settingsModal() },
  { id: 'app.memory', group: 'App', label: 'Edit AI memory', keys: [], run: () => openMemoryEditor() },
  { id: 'app.keys', group: 'App', label: 'Keyboard shortcuts', keys: ['Shift+/'], run: () => settingsModal('keys') },
];
const GLOBAL_ACTIONS = [
  { id: 'global.toggle', group: 'From anywhere', label: 'Show / hide the overlay', which: 'main', setting: 'hotkey' },
  { id: 'global.clickThrough', group: 'From anywhere', label: 'Click-through on / off', which: 'click', setting: 'clickThroughHotkey' },
];
let keyOverrides = {};
let keymap = new Map();
const actionById = (id) => ACTIONS.find((a) => a.id === id);
const bindingsOf = (id) => (keyOverrides[id] ? keyOverrides[id] : (actionById(id)?.keys || []));
const globalCombo = (g) => accelToCombo(winState[g.setting]);
function rebuildKeymap() {
  keymap = new Map();
  for (const a of ACTIONS) for (const c of bindingsOf(a.id)) if (!keymap.has(c)) keymap.set(c, a);
}
/** Short label for menus/hints, e.g. "Ctrl + E" ('' when unbound). */
function keyLabel(id) { return prettyCombo(bindingsOf(id)[0] || ''); }
function keyAdd() {
  const kind = curRow()?.kind;
  if (kind === 'head') addInside(selId);
  else if (kind === 'item') addBelow(selId);
  else if (nav.path.length) addHeading();
}
function saveKeybinds() {
  for (const a of ACTIONS) if (keyOverrides[a.id] && JSON.stringify(keyOverrides[a.id]) === JSON.stringify(a.keys)) delete keyOverrides[a.id];
  rebuildKeymap();
  api.setSettings({ keybinds: keyOverrides });
  if (IS_SETTINGS_WIN) return;
  const { nodes } = resolve();
  renderHint(nodes);
}
rebuildKeymap();

/* ================= keyboard ================= */
document.addEventListener('keydown', (e) => {
  if (isModalOpen() && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); closeModal(); return; }
  if (!isModalOpen() && settingsOpen && e.key === 'Escape' && !e.defaultPrevented) {
    // Esc closes Settings when you're in it — or when nothing in the planner wants the Esc (editing, a menu, the AI panel)
    const t0 = e.target;
    const typing = t0 instanceof HTMLInputElement || t0 instanceof HTMLTextAreaElement || t0 instanceof HTMLSelectElement;
    if (IS_SETTINGS_WIN || isSettingsFocused() || (!typing && menuEl.hidden && aiPanel.hidden)) { e.preventDefault(); closeSettings(); return; }
  }
  if (IS_SETTINGS_WIN) return; // the Settings window has no planner shortcuts
  if (isSettingsFocused()) return; // typing/clicking inside Settings shouldn't drive the planner
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) flushOut(); // a row still folding away is gone before the next key acts
  if (isModalOpen()) return;

  if (!menuEl.hidden) {
    e.preventDefault();
    if (e.key === 'Escape') return closeMenu();
    if (e.key === 'ArrowLeft') return menuStack.length ? menuBack() : closeMenu();
    const enabled = menuItems.filter((b) => !b.disabled);
    if (!enabled.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      menuHot = (menuHot + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
      enabled.forEach((b, i) => b.classList.toggle('hot', i === menuHot));
    } else if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') && enabled[menuHot]) enabled[menuHot].click();
    return;
  }

  if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
    if (cancelAI()) { e.preventDefault(); return; }
    if (!aiPanel.hidden) { e.preventDefault(); hideAIPanel(); return; }
  }
  const combo = comboFromEvent(e);
  if (!combo) return;
  const action = keymap.get(combo);
  if (!action) return;
  e.preventDefault();
  if (action.kb) document.body.classList.add('kb');
  action.run();
});
document.addEventListener('mousedown', () => document.body.classList.remove('kb'));
document.addEventListener('mouseup', (e) => { if (e.button === 3) goUp(); if (e.button === 4) goForward(); });

/* ================= window chrome ================= */
$('#btn-menu').onclick = (e) => { e.stopPropagation(); menuEl.hidden ? mainMenu() : closeMenu(); };
$('#btn-menu').addEventListener('mousedown', (e) => e.stopPropagation());
$('#btn-settings').onclick = () => { closeMenu(); settingsModal(); };
$('#btn-min').onclick = () => api.cmd('hide');
$('#btn-max').onclick = () => api.cmd('fullscreen');
$('#btn-close').onclick = () => api.cmd('close');
api.on('state', applyWinState);
let blurredAt = 0;
api.on('win:focus', (f) => {
  document.body.classList.toggle('inactive', !f);
  if (IS_SETTINGS_WIN) return;
  if (!f) { blurredAt = Date.now(); return; }
  // optional (Settings → General): coming back to the app jumps to today
  if (settings && settings.jumpToToday && blurredAt && !editing && !isModalOpen() && document.activeElement !== aiInput) goToday();
});
api.on('win:summoned', () => { if (!document.querySelector('.edit')) content.focus({ preventScroll: true }); });
/** Show a reminder's day (from its notification or toast) */
function openReminder(r) {
  if (!r || !isValidDateKey(r.week) || !(r.day >= 0 && r.day <= 6)) return;
  if (editing) return;
  closeMenu();
  nav.weekKey = r.week;
  const wk = curWeek();
  nav.path = [wk.days[r.day].id];
  const loc = findIn(wk, r.id);
  if (loc && loc.path.length > 2) nav.path = loc.path.slice(0, -1);
  selId = r.id; pendingAnim = 'in';
  render();
}
api.on('reminder', (r) => {
  if (IS_SETTINGS_WIN || !r) return;
  showToast(`Reminder: ${r.title} · ${r.at}`, 'Show', () => openReminder(r), 12000);
});
api.on('open', (what) => {
  if (typeof what === 'string' && what.startsWith('reminder:')) { try { openReminder(JSON.parse(what.slice(9))); } catch (_) {} return; }
  if (what === 'settings') settingsModal();
  else if (typeof what === 'string' && what.startsWith('settings-dock:')) { settingsPopped = false; setSettingsWhere('app'); settingsModal(what.slice(14), { inApp: true }); }
});
api.on('settings:changed', onSettingsChanged);
api.on('ai:changed', () => { if (!IS_SETTINGS_WIN) refreshAIAvailability(); });
api.on('settings:popout', (v) => { settingsPopped = !!v; });
api.on('memory:changed', () => { if (memEditorReload) memEditorReload(); });
api.on('settings:tab', (tab) => { if (IS_SETTINGS_WIN) { settingsTab = takeTab(tab); if (settingsDraw) settingsDraw(); } });
/** "ai-memory" = the AI page with the memory editor open and focused */
function takeTab(t) { if (t === 'ai-memory') { aiMemoryOpen = true; aiMemoryScroll = true; return 'ai'; } return t || 'general'; }
api.on('do', (what) => { if (what === 'fitToContent' && !IS_SETTINGS_WIN) fitToContent(); });
api.on('context', (info) => { if (ctxListener) ctxListener(info); });
api.on('context:navigate', (value) => { if (!editing && !isModalOpen()) goToCategory(value); });
api.on('plugins:changed', (info) => { if (info) { pluginsInfo = info; refreshAIAvailability(); } });

/* ================= bridge: plugins & AI call into the planner here ================= */
const bridge = {
  getWeek: (w) => Planner.getWeek(w),
  getToday: () => Planner.getToday(),
  apply: (ops, label) => applyOps(ops, label),
  run: (commands) => { const r = applyCommands(commands); return { changed: r.changed, lines: r.lines, notes: r.notes }; },
  outline: () => aiOutline(),
  aiSnapshot: (text) => aiSnapshot(text),
  toast: (m) => { showToast(String(m)); return true; },
  prompt: (o) => promptModal(o || {}),
  confirm: (o) => confirmAsync(o || {}),
};
api.on('bridge:request', async (msg) => {
  const { reqId, method, args } = msg || {};
  try {
    if (!Object.prototype.hasOwnProperty.call(bridge, method)) throw new Error('Unknown method ' + method);
    const result = await bridge[method](...(Array.isArray(args) ? args : []));
    api.bridgeRespond({ reqId, ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) });
  } catch (e) {
    api.bridgeRespond({ reqId, ok: false, error: e && e.message ? e.message : String(e) });
  }
});

/* ================= open / hide / close: grow out of and shrink into the taskbar =================
 * Main sends where the taskbar button is (relative to the window); the page scales toward the window edge
 * on that side while main fades the whole window. */
function playWinAnim(a) {
  const b = document.body;
  clearTimeout(playWinAnim.t);
  (playWinAnim.log = playWinAnim.log || []).push(a ? a.kind : 'reset'); if (playWinAnim.log.length > 12) playWinAnim.log.shift();
  if (!a || a.kind === 'reset') { Object.assign(b.style, { transition: '', transform: '', opacity: '', transformOrigin: '' }); b.classList.remove('win-anim'); return; }
  const w = innerWidth, h = innerHeight;
  const ox = Math.max(0, Math.min(w, a.ox)), oy = Math.max(0, Math.min(h, a.oy)); // the edge point nearest the taskbar button
  const dx = Math.max(-36, Math.min(36, (a.ox - ox) * 0.08)), dy = Math.max(-36, Math.min(36, (a.oy - oy) * 0.08)); // and a nudge toward it
  const tucked = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(0.6)`;
  b.classList.add('win-anim');
  b.style.transformOrigin = `${ox}px ${oy}px`;
  if (a.kind === 'pose') { b.style.transition = 'none'; b.style.transform = tucked; b.style.opacity = '0'; return; }
  if (a.kind === 'out') {
    b.style.transition = `transform ${a.ms}ms cubic-bezier(.55,0,.8,.3), opacity ${a.ms}ms cubic-bezier(.4,0,1,1)`;
    b.style.transform = tucked; b.style.opacity = '0';
    return;
  }
  // in: start tucked (unless it's on its way out right now — then just turn around)
  if (!b.style.transform) { b.style.transition = 'none'; b.style.transform = tucked; b.style.opacity = '0'; void b.offsetWidth; }
  b.style.transition = `transform ${a.ms}ms cubic-bezier(.16,1,.3,1), opacity ${Math.round(a.ms * 0.7)}ms cubic-bezier(.2,.7,.3,1)`;
  b.style.transform = 'none'; b.style.opacity = '1';
  playWinAnim.t = setTimeout(() => playWinAnim({ kind: 'reset' }), a.ms + 40);
}
api.on('win:anim', playWinAnim);

/* ================= text you can select and copy =================
 * Drag across any text to select it (Ctrl+C, or right-click → Copy). A drag that selects text doesn't count
 * as a click, so it won't open the row you started on. */
let selDown = null;
document.addEventListener('mousedown', (e) => { selDown = e.button === 0 ? { x: e.clientX, y: e.clientY } : null; }, true);
document.addEventListener('click', (e) => {
  if (Date.now() - dndEndedAt < 350) { e.stopPropagation(); e.preventDefault(); return; } // the drop of a drag
  const d = selDown; selDown = null;
  if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.toString().trim()) { e.stopPropagation(); e.preventDefault(); }
}, true);
const isEditable = (t) => !!t && (t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'range'].includes(t.type) || t instanceof HTMLTextAreaElement || t.isContentEditable);
function selectedText() { const s = window.getSelection(); return s && !s.isCollapsed ? s.toString() : ''; }
function copyText(text) {
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => api.editCmd && api.editCmd('copy'));
  else if (api.editCmd) api.editCmd('copy');
}
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (isEditable(t)) { // text boxes: Cut / Copy / Paste / Select all
    e.preventDefault(); e.stopPropagation();
    const hasSel = t.selectionStart !== undefined ? t.selectionStart !== t.selectionEnd : !!selectedText();
    const cmd = (c) => () => { t.focus(); if (api.editCmd) api.editCmd(c); };
    showMenu([
      { label: 'Cut', sc: 'Ctrl+X', disabled: !hasSel, action: cmd('cut') },
      { label: 'Copy', sc: 'Ctrl+C', disabled: !hasSel, action: cmd('copy') },
      { label: 'Paste', sc: 'Ctrl+V', action: cmd('paste') },
      'sep',
      { label: 'Select all', sc: 'Ctrl+A', action: () => { t.focus(); if (t.select) t.select(); else if (api.editCmd) api.editCmd('selectAll'); } },
    ], e.clientX, e.clientY);
    return;
  }
  const text = selectedText();
  if (!text.trim()) return; // nothing selected: the usual menus
  const sel = window.getSelection();
  let inside = false;
  try { inside = sel.containsNode(t, true); } catch (_) {}
  if (!inside) return;
  e.preventDefault(); e.stopPropagation();
  const range = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
  showMenu([{ label: 'Copy', sc: 'Ctrl+C', action: () => { if (range) { sel.removeAllRanges(); sel.addRange(range); } copyText(text); } }], e.clientX, e.clientY);
}, true);

/* ================= clock (paused while hidden: minimal footprint) ================= */
let lastTodayKey = keyOf(new Date());
function tick() {
  const now = new Date();
  const ft = fmtTime(now);
  document.querySelectorAll('.time').forEach((t) => { if (t.textContent !== ft) t.textContent = ft; });
  const tk = keyOf(now);
  if (tk !== lastTodayKey) { lastTodayKey = tk; if (!editing) render(); }
}
let clock = setInterval(tick, 10000);
document.addEventListener('visibilitychange', () => {
  clearInterval(clock);
  if (!document.hidden) { tick(); clock = setInterval(tick, 10000); }
});

/* ================= first-run tutorial =================
 * A guided tour on a practice week: your real plan is put aside while it runs and comes back untouched when it
 * ends (nothing done in the tour is saved). Each step shines a light on one thing; only that thing — and Skip,
 * Back and Next — can be clicked, and only the keys the step asks for work. Steps that ask you to do something
 * wait for you (Next does it for you); the rest just need Next. */
let tour = null;
let sandbox = null; // your real plan (and undo history) while the tutorial runs
const TOUR_W = 340;
const tq = (sel) => document.querySelector(sel);
const tourRow = (id) => (id ? rows.find((r) => r.id === id)?.el || null : null);
const tourCard = (id) => tourRow(id)?.closest('.card') || null;
const tourEdit = () => tq('#content .edit');
const tourMenuItem = (label) => (menuEl.hidden ? null : [...menuEl.querySelectorAll('.mi')].find((m) => m.textContent.trim().startsWith(label)) || null);
const tourDay = () => curWeek().days[tour.day];
const tourNode = (id) => (id ? locate(id)?.node || null : null);
const tourCat = () => {
  if (!tourNode(tour.catId)) { const c = tourDay().children.find((x) => x.title.trim()); tour.catId = c ? c.id : null; }
  return tourNode(tour.catId);
};
/** The first / second task in the practice category (if the ids aren't known yet, whatever is there). */
function tourTask(n) {
  const key = n === 1 ? 't1' : 't2';
  if (!tourNode(tour[key])) {
    const ts = (tourCat()?.children || []).filter((x) => x.title.trim() && (n === 1 || x.id !== tour.t1));
    tour[key] = ts[0] ? ts[0].id : null;
  }
  return tour[key];
}
const tourInDay = () => nav.path.length === 1 && nav.path[0] === tourDay().id;
function tourToDay() { if (!tourInDay() && !editing) { nav.path = [tourDay().id]; selId = null; render(); } }
function tourCommit(text) { // finish what's being typed (used when you press Next instead of typing)
  if (!editing) return;
  const ed = tourEdit();
  if (ed) { if (text != null) ed.value = text; ed.blur(); } // the box saves itself when it loses focus
  if (editing) commitEdit(editing.id, text != null ? text : (ed ? ed.value : ''), false);
}
const K = (k) => `<span class="tour-k">${k}</span>`;
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPE = (t) => `<span class="tour-type">${t}<i></i></span>`;

/** Something inside the in-app Settings panel (null if Settings isn't showing in the app). */
const tourSet = (sel) => (settingsOpen && !spEl.hidden ? tq(`#settings-panel ${sel}`) : null);
function tourOpenAI() {
  if (!settingsOpen) settingsModal('ai', { inApp: true });
  else if (settingsTab !== 'ai') { settingsTab = 'ai'; settingsDraw && settingsDraw(); }
}
function tourSteps() {
  const dayName = () => DAY_NAMES[tour.day];
  return [
    { part: 'Welcome', center: true, hero: true, title: 'Welcome to Weekly Plan',
      body: () => 'Your week at a glance — workouts, meals, assignments, anything. This short tour shows you the basics on a <b>practice week</b>, so nothing you do here is kept.',
      next: 'Start the tour' },
    { part: 'Welcome', title: 'This is your week', target: () => tq('#content .week'), where: 'week',
      body: () => `Every row is a day, and today is highlighted. It starts empty — let’s plan ${dayName()}.` },
    { part: 'Welcome', title: `Open ${'a day'}`, where: 'week', action: true,
      titleFn: () => `Open ${dayName()}`,
      target: () => tq(`.week-row[data-day="${tour.day}"] .day-name`),
      body: () => `Click <b>${dayName()}</b> to open it.`,
      done: () => tourInDay(),
      auto: () => { nav.path = [tourDay().id]; selId = null; pendingAnim = 'in'; render(); } },

    // ---- categories
    { part: 'Categories', title: 'Add a category', action: true, where: 'day',
      target: () => tq('#content .empty-state .pill-btn.accent') || tq('#content .add-cat'),
      body: () => 'A day is split into <b>categories</b> — like Workout, Meals or Classes. Click <b>Add category</b>.',
      done: () => !!editing || tourDay().children.some((c) => c.title.trim()),
      auto: () => addChild(tourDay()) },
    { part: 'Categories', title: 'Name it', action: true, typing: true, keys: ['Enter'], where: 'day',
      target: () => tourEdit(),
      body: () => `Type ${TYPE('Workout')} and press ${K('Enter')}.`,
      done: () => { const c = tourDay().children.find((x) => x.title.trim() && !(editing && editing.id === x.id)); if (c) tour.catId = c.id; return !!c; },
      ensure: () => { if (!editing) addChild(tourDay()); },
      auto: () => { if (editing) tourCommit('Workout'); if (!tourDay().children.some((c) => c.title.trim())) { snapshot(); tourDay().children.push(newNode('Workout')); editing = null; render(); } } },
    { part: 'Categories', title: 'Done adding', action: true, keys: ['Escape'], typing: true, where: 'day', skipIfDone: true,
      target: () => tourEdit(),
      body: () => `After ${K('Enter')} a new line is ready for the next one. You only need one for now — press ${K('Esc')}.`,
      done: () => !editing,
      auto: () => tourCommit('') },
    { part: 'Categories', title: 'Everything about a category', action: true, rightClick: true, where: 'day',
      target: () => tourRow(tour.catId),
      body: () => `<b>Right-click</b> ${esc(tourCat()?.title || 'Workout')} to see what you can do with it.`,
      done: () => !menuEl.hidden || (editing && editing.id === tour.catId),
      auto: () => { const r = tourRow(tour.catId)?.getBoundingClientRect(); if (r) rowMenu(tour.catId, r.left + 40, r.bottom - 6); } },
    { part: 'Categories', title: 'Rename it', action: true, where: 'day',
      target: () => tourMenuItem('Rename'),
      body: () => 'Rename, add inside, change its type, move or delete — it’s all here. Click <b>Rename</b>.',
      enter: () => { tour.catTitle = tourCat()?.title; },
      done: () => !!(editing && editing.id === tour.catId) || (tourCat() && tourCat().title !== tour.catTitle),
      ensure: () => { if (menuEl.hidden && !editing) { const r = tourRow(tour.catId)?.getBoundingClientRect(); if (r) rowMenu(tour.catId, r.left + 40, r.bottom - 6); } },
      auto: () => { closeMenu(); startRename(tour.catId); } },
    { part: 'Categories', title: 'Give it a new name', action: true, typing: true, keys: ['Enter'], where: 'day',
      target: () => tourEdit(),
      body: () => `Type ${TYPE('Morning workout')} and press ${K('Enter')}. (${K('F2')} renames whatever is selected, too.)`,
      done: () => !editing && tourCat() && tourCat().title !== tour.catTitle,
      ensure: () => { if (!editing) startRename(tour.catId); },
      auto: () => { if (editing) tourCommit('Morning workout'); else { tourCat().title = 'Morning workout'; render(); } } },

    // ---- tasks
    { part: 'Tasks', title: 'Add a task', action: true, where: 'day',
      target: () => tourCard(tour.catId)?.querySelector('.card-foot .ghost') || null,
      body: () => `Categories hold your <b>tasks</b>. Click <b>Add item</b> under ${esc(tourCat()?.title || 'it')}.`,
      done: () => !!editing || (tourCat() && tourCat().children.some((c) => c.title.trim())),
      auto: () => addChild(tourCat()) },
    { part: 'Tasks', title: 'Type the task', action: true, typing: true, keys: ['Enter'], where: 'day',
      target: () => tourEdit(),
      body: () => `Type ${TYPE('Bench press 4×8')} and press ${K('Enter')}.`,
      done: () => { const t = tourCat()?.children.find((x) => x.title.trim() && !(editing && editing.id === x.id)); if (t) tour.t1 = t.id; return !!t; },
      ensure: () => { if (!editing) addChild(tourCat()); },
      auto: () => { if (editing) tourCommit('Bench press 4×8'); if (editing) tourCommit(''); if (!tourCat().children.some((c) => c.title.trim())) { snapshot(); tourCat().children.push(newNode('Bench press 4×8')); render(); } } },
    { part: 'Tasks', title: 'One more', action: true, typing: true, keys: ['Enter', 'Escape'], where: 'day',
      target: () => tourEdit() || tourCard(tour.catId),
      body: () => `Add another: type ${TYPE('Stretch')}, press ${K('Enter')}, then ${K('Esc')} to stop adding.`,
      done: () => { const ts = (tourCat()?.children || []).filter((x) => x.title.trim()); if (ts.length >= 2 && !editing) { tour.t2 = ts.find((x) => x.id !== tourTask(1)).id; return true; } return false; },
      ensure: () => { if (!editing && (tourCat()?.children || []).filter((x) => x.title.trim()).length < 2) addChild(tourCat()); },
      auto: () => { if (editing) { const ed = tourEdit(); tourCommit(ed && ed.value.trim() ? ed.value : 'Stretch'); } if (editing) tourCommit(''); if ((tourCat()?.children || []).filter((x) => x.title.trim()).length < 2) { tourCat().children.push(newNode('Stretch')); render(); } } },
    { part: 'Tasks', title: 'Check it off', action: true, where: 'day',
      target: () => tourRow(tourTask(1)),
      body: () => '<b>Click</b> a task to check it off — a line draws through it. Click again to undo; <b>double-click</b> opens a task to break it into smaller steps.',
      done: () => !!tourNode(tourTask(1))?.done,
      auto: () => { const n = tourNode(tourTask(1)); if (n) { snapshot(); n.done = true; save(); render(); } } },
    { part: 'Tasks', title: 'Every task has a type', action: true, keys: ['1', '2', '3', '4'], where: 'day',
      target: () => tourRow(tourTask(2))?.querySelector('.kind-chip') || null,
      chip: true,
      body: () => `<div class="tour-kinds">
          <div><i class="kd"></i><b>Normal</b> stays put and comes along when you copy a week</div>
          <div><i class="kd k-temp"></i><b>This week</b> is temporary — never copied</div>
          <div><i class="kd k-repeat"></i><b>Weekly</b> repeats on this day every week</div>
          <div><i class="kd k-remind"></i><b>Reminder</b> pops up a Windows notification</div></div>
        Click the <b>type chip</b> on ${esc(tourNode(tourTask(2))?.title || 'Stretch')} to change it (or hover a task and press ${K('1')}–${K('4')}).`,
      done: () => kindOf(tourNode(tourTask(2))) !== 'normal',
      auto: () => setKind(tourTask(2), 'temp') },
    { part: 'Tasks', title: 'Make it a reminder', action: true, keys: ['1', '2', '3', '4'], where: 'day',
      target: () => tourRow(tourTask(2))?.querySelector('.kind-chip') || null,
      chip: true,
      body: () => `Keep clicking the chip until it says <b>Reminder</b> (or press ${K('4')}).`,
      done: () => kindOf(tourNode(tourTask(2))) === 'remind',
      auto: () => setKind(tourTask(2), 'remind') },
    { part: 'Tasks', title: 'Pick the time', action: true, rightClick: true, where: 'day', skipIfDone: true, // (pressing 4 already opens it)
      target: () => tq('.time-pop') || tourRow(tourTask(2))?.querySelector('.kind-chip') || null,
      chip: true,
      body: () => '<b>Right-click</b> the Reminder chip to choose when you want to be reminded.',
      done: () => !!tq('.time-pop'),
      auto: () => openTimePop(tourTask(2)) },
    { part: 'Tasks', title: 'Set it', action: true, typing: true, keys: ['Enter'], where: 'day',
      target: () => tq('.time-pop'),
      body: () => `Type ${TYPE('7:30 pm')} and click <b>Set</b>.`,
      enter: () => { tour.at0 = tourNode(tourTask(2))?.at; tour.timeTouched = false; },
      done: () => { const n = tourNode(tourTask(2)); return !!n && !tq('.time-pop') && (tour.timeTouched || n.at !== tour.at0); },
      ensure: () => { if (!tq('.time-pop') && kindOf(tourNode(tourTask(2))) === 'remind') openTimePop(tourTask(2)); },
      auto: () => { tq('.time-pop')?.remove(); const n = tourNode(tourTask(2)); if (n) { n.at = '19:30'; render(); } } },
    { part: 'Tasks', title: 'Notifications', where: 'day',
      target: () => tourRow(tourTask(2)),
      body: () => `At ${fmtAt(tourNode(tourTask(2))?.at || '19:30')} Windows shows a notification — even while Weekly Plan is hidden (it just has to be running; “Start with Windows” helps). Try it any time with <b>Settings → General → Test notification</b>.` },
    { part: 'Tasks', title: 'Change a task', action: true, rightClick: true, where: 'day',
      target: () => tourMenuItem('Rename') || tourRow(tourTask(1)),
      body: () => `Tasks work just like categories: <b>right-click</b> ${esc(tourNode(tourTask(1))?.title || 'Bench press')} and choose <b>Rename</b>.`,
      enter: () => { tour.t1Title = tourNode(tourTask(1))?.title; },
      done: () => !!(editing && editing.id === tourTask(1)),
      auto: () => { closeMenu(); startRename(tourTask(1)); } },
    { part: 'Tasks', title: 'Edit it', action: true, typing: true, keys: ['Enter'], where: 'day',
      target: () => tourEdit(),
      body: () => `Type ${TYPE('Bench press 5×5')} and press ${K('Enter')}.`,
      done: () => !editing && tourNode(tourTask(1)) && tourNode(tourTask(1)).title !== tour.t1Title,
      ensure: () => { if (!editing) startRename(tourTask(1)); },
      auto: () => { if (editing) tourCommit('Bench press 5×5'); else { tourNode(tourTask(1)).title = 'Bench press 5×5'; render(); } } },
    { part: 'Tasks', title: 'Move, delete, undo', where: 'day',
      target: () => tourRow(tourTask(1))?.querySelector('.check, .dot') || tourRow(tourTask(1)),
      body: () => `Drag a task by its <b>circle</b> to move it to another category (hold ${K('Shift')} to copy). ${K('Del')} deletes, ${K('Ctrl')} + ${K('Z')} brings it back.` },

    // ---- finish
    { part: 'Make it yours', title: 'Settings', target: () => tq('#btn-settings'),
      body: () => 'Colours, text size, glass, where it sits on screen, start with Windows and more — all in <b>Settings</b>. Want an AI to edit your plan for you? Open <b>Settings → AI</b>: a short guide walks you through connecting one.' },
    { part: 'Make it yours', title: 'Learn the keys',
      target: () => (!hintEl.hidden && hintEl.getClientRects().length ? hintEl : tq('#btn-menu')),
      body: () => `Almost everything has a key. This bar shows the basics; ${K('Shift')} + ${K('/')} lists every shortcut, and you can change any of them in <b>Settings → Keys</b>.` },
    { part: 'Done', center: true, finale: true, title: 'You’re all set',
      body: () => 'The practice week is cleared away and your own plan is ready. You can replay this tour any time from <b>Settings → General</b>.',
      next: 'Start planning' },
  ];
}

async function startTour() {
  if (tour || IS_SETTINGS_WIN) return;
  closeMenu();
  if (isModalOpen()) closeModal(true);
  if (settingsOpen) closeSettings(true);
  document.querySelectorAll('.setup-card, .time-pop, .cpick').forEach((n) => n.remove());
  // make room: full view, and big enough for the tour cards and Settings to sit inside
  try { if (winState.compact) await api.cmd('compact', false); } catch (_) {}
  try {
    const w = Math.max(outerWidth, 720), h = Math.max(outerHeight, 700);
    if (!winState.fullscreen && (w !== outerWidth || h !== outerHeight)) {
      const sw = screen.availWidth, sh = screen.availHeight;
      api.setBounds({ x: Math.max(screen.availLeft || 0, Math.min(screenX, (screen.availLeft || 0) + sw - w)), y: Math.max(screen.availTop || 0, Math.min(screenY, (screen.availTop || 0) + sh - h)), width: Math.min(w, sw), height: Math.min(h, sh) });
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch (_) {}
  if (aiBusy) cancelAI();
  // a practice week; your plan waits safely aside
  sandbox = { weeks: db.weeks, series: db.series, undo: undoStack, redo: redoStack, weekKey: nav.weekKey, path: nav.path.slice(), selId };
  db.weeks = {}; db.series = {};
  undoStack = []; redoStack = [];
  editing = null;
  resetDock();
  const now = new Date();
  nav.weekKey = keyOf(startOfWeek(now)); nav.path = [];
  tour = { kind: 'plan', i: 0, day: now.getDay(), steps: null, done0: false, success: false, lastEnsure: 0, raf: 0 };
  tour.steps = tourSteps();
  selId = curWeek().days[tour.day].id;
  prevRowState = null;
  render();
  tourOpen();
}
/** The overlay: a dimmed window with a spotlight, and the card (shared by the plan tour and the AI guide). */
function tourOpen() {
  const root = el('div', 'tour');
  const ring = el('div', 'tour-ring');
  const card = el('div', 'tour-card glass-pop app-glass');
  card.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // keep typing focus where it is
  const arrow = el('div', 'tour-arrow');
  root.append(ring, card);
  card.appendChild(arrow);
  document.body.appendChild(root);
  document.body.classList.add('touring');
  Object.assign(tour, { root, ring, card, arrow });
  for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick']) document.addEventListener(t, tourGuard, true);
  window.addEventListener('keydown', tourKeys, true);
  window.addEventListener('resize', tourPlace);
  requestAnimationFrame(() => root.classList.add('on'));
  tourShow(0);
  tour.raf = requestAnimationFrame(tourTick);
}

function tourAllowed(t) {
  const s = tour.steps[tour.i];
  if (tour.card.contains(t)) return true;
  if (!s.action && !s.interactive) return false;
  const list = [s.target && s.target(), ...((s.also && s.also()) || [])].filter(Boolean);
  if (s.typing && tour.kind === 'plan') { const ed = tourEdit(); if (ed) list.push(ed); const tp = tq('.time-pop'); if (tp) list.push(tp); }
  return list.some((a) => a === t || a.contains(t));
}
function tourGuard(e) {
  if (!tour) return;
  const s = tour.steps[tour.i];
  let ok = tourAllowed(e.target);
  if (ok && e.type === 'dblclick' && !tour.card.contains(e.target)) ok = false;                        // no opening things by accident
  if (ok && (e.type === 'contextmenu' || (e.button === 2 && /down|up/.test(e.type))) && !s.rightClick && !tour.card.contains(e.target)) ok = false;
  if (ok) return;
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  if (e.type === 'pointerdown' || e.type === 'contextmenu') tourNudge();
}
function tourKeys(e) {
  if (!tour) return;
  const s = tour.steps[tour.i];
  const t = e.target;
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
  if (tour.card.contains(t)) { // the tour's own buttons
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }
    return;
  }
  const inField = t && t.closest && (t.classList.contains('edit') || t.closest('.time-pop') || (tour.kind === 'ai' && t.matches('textarea, input') && tourAllowed(t)));
  if (inField && s.typing) {
    if ((e.key === 'Escape' || e.key === 'Tab') && !(s.keys || []).includes(e.key)) { e.preventDefault(); e.stopPropagation(); tourNudge(); }
    if (e.key === 'Enter' && t.closest('.time-pop')) tour.timeTouched = true;
    return;
  }
  if ((s.keys || []).includes(e.key)) return;
  if (e.key === 'ArrowRight' && !inField) { e.preventDefault(); e.stopPropagation(); tourNext(); return; }
  if (e.key === 'ArrowLeft' && !inField) { e.preventDefault(); e.stopPropagation(); tourBack(); return; }
  e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
  tourNudge();
}
function tourNudge() {
  const { ring, card } = tour;
  ring.classList.remove('nudge'); card.classList.remove('nudge');
  void ring.offsetWidth;
  ring.classList.add('nudge'); card.classList.add('nudge');
}

function tourShow(i, dir = 1) {
  const steps = tour.steps;
  i = Math.max(0, Math.min(steps.length - 1, i));
  // a step that's already done when you move forward onto it (e.g. nothing left to stop adding) is skipped
  while (dir > 0 && steps[i].skipIfDone && steps[i].done && steps[i].done() && i < steps.length - 1) i++;
  tour.i = i;
  const s = steps[i];
  if (tour.kind === 'plan') {
    if (s.where === 'week' && nav.path.length && !editing) { nav.path = []; selId = tourDay().id; render(); }
    if (s.where === 'day') { closeSettings(true); tourToDay(); }
    if (settingsOpen) closeSettings(true);
  }
  if (s.enter) s.enter();
  tour.done0 = !!(s.done && s.done());
  tour.success = false;
  const { card } = tour;
  card.classList.remove('success');
  card.classList.add('switching');
  setTimeout(() => {
    if (!tour) return;
    tourFill(s, i);
    card.classList.remove('switching');
    tourPlace();
  }, card.dataset.ready ? 140 : 0);
  card.dataset.ready = '1';
}
function tourFill(s, i) {
  const { card, arrow } = tour;
  const steps = tour.steps;
  const parts = [...new Set(steps.map((x) => x.part))];
  const pi = parts.indexOf(s.part);
  card.replaceChildren(arrow);
  const top = el('div', 'tour-top');
  const crumb = el('div', 'tour-part');
  crumb.append(el('span', 'tp-name', s.part), el('span', 'tp-count', steps.length > 1 ? `${i + 1} / ${steps.length}` : ''));
  const bar = el('div', 'tour-bar');
  parts.forEach((p, k) => {
    const seg = el('i', k < pi ? 'full' : k === pi ? 'cur' : '');
    if (k === pi) { const inPart = steps.filter((x) => x.part === p); seg.style.setProperty('--p', String((inPart.indexOf(s) + 1) / inPart.length)); }
    bar.appendChild(seg);
  });
  top.append(crumb, bar);
  card.appendChild(top);
  if (s.hero) card.appendChild(tourHero());
  if (s.finale) card.appendChild(tourHero(true));
  const h = el('div', 'tour-title', s.titleFn ? s.titleFn() : s.title);
  if (s.action) h.prepend(el('span', 'tour-do', 'Your turn'));
  card.appendChild(h);
  const b = el('div', 'tour-body');
  b.innerHTML = s.body();
  card.appendChild(b);
  if (s.choices) card.appendChild(tourChoices(s));
  if (s.cmd) card.appendChild(tourCmd(s.cmd));
  if (s.after) { const a = el('div', 'tour-body tour-after'); a.innerHTML = s.after; card.appendChild(a); }
  const foot = el('div', 'tour-foot');
  const skip = el('button', 'tour-skip', tour.kind === 'ai' ? 'Skip guide' : 'Skip tutorial');
  skip.onclick = () => endTour(false);
  if (s.finale) skip.hidden = true;
  const back = el('button', 'pill-btn', 'Back');
  back.disabled = i === 0;
  back.onclick = () => tourBack();
  const next = el('button', 'pill-btn accent tour-next');
  next.append(el('span', null, s.next || (s.action && s.auto && !tour.done0 ? 'Do it for me' : 'Next')), el('span', 'tn-arrow', '→'));
  next.title = s.action ? 'Next (does this step for you if you haven’t)' : 'Next  (→)';
  next.onclick = () => tourNext();
  if (i === 0) back.hidden = true;
  if (s.choices) next.hidden = true; // pick one of the choices instead
  if (i === steps.length - 1 && tour.kind === 'plan') {
    const open = el('button', 'pill-btn', 'Open Settings');
    open.onclick = () => { endTour(true); setTimeout(() => settingsModal('look'), 350); };
    foot.append(skip, el('span', 'tour-sp'), open, next);
  } else foot.append(skip, el('span', 'tour-sp'), back, next);
  card.appendChild(foot);
  tour.nextBtn = next;
  card.classList.toggle('center', !!s.center);
  document.body.classList.toggle('tour-chip', !!s.chip);
  card.classList.toggle('acting', !!s.action);
  tour.ring.classList.toggle('acting', !!s.action);
  setTimeout(() => { if (tour && !s.typing) next.focus({ preventScroll: true }); else if (tour && s.typing) tourEdit()?.focus({ preventScroll: true }); }, 60);
}
function tourHero(done) {
  const h = el('div', 'tour-hero' + (done ? ' done' : ''));
  h.innerHTML = `<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
    <defs><linearGradient id="tg${done ? 2 : 1}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="rgb(var(--acc-hi))"/><stop offset="1" stop-color="rgb(var(--acc-lo))"/></linearGradient></defs>
    <circle class="th-ring" cx="32" cy="32" r="27" fill="none" stroke="url(#tg${done ? 2 : 1})" stroke-width="3"/>
    <path class="th-check" d="M20 33 L28.5 41 L45 23" fill="none" stroke="rgb(var(--fg))" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return h;
}
function tourBack() {
  if (!tour || tour.i === 0) return;
  let i = tour.i - 1;
  while (i > 0 && tour.steps[i].skipIfDone && tour.steps[i].done && tour.steps[i].done()) i--;
  if (editing) tourCommit(null);
  closeMenu();
  tq('.time-pop')?.remove();
  tourShow(i, -1);
}
function tourNext() {
  if (!tour) return;
  const s = tour.steps[tour.i];
  if (tour.i === tour.steps.length - 1) { endTour(true); return; }
  if (s.action && s.auto && !(s.done && s.done())) {
    // Next on a "your turn" step does it for you, then moves on
    try { s.auto && s.auto(); } catch (e) { console.error(e); }
    try { s.done && s.done(); } catch (_) {} // (lets the step note what was made)
    tour.success = true;
    setTimeout(() => { if (tour) tourShow(tour.i + 1); }, 380);
    return;
  }
  tourShow(tour.i + 1);
}
function tourTarget() {
  const s = tour.steps[tour.i];
  if (s.center || !s.target) return null;
  const t = s.target();
  return t && t.isConnected && t.getClientRects().length ? t : null;
}
let tourLastRect = '';
function tourPlace() {
  if (!tour) return;
  const { ring, card, arrow } = tour;
  const t = tourTarget();
  const pad = 6;
  const W = innerWidth, H = innerHeight;
  const cw = Math.min(TOUR_W, W - 24);
  card.style.width = `${cw}px`;
  const ch = card.offsetHeight;
  if (!t) {
    ring.classList.add('none');
    ring.style.left = `${W / 2}px`; ring.style.top = `${H / 2}px`; ring.style.width = '0px'; ring.style.height = '0px';
    card.style.left = `${Math.round((W - cw) / 2)}px`;
    card.style.top = `${Math.round(Math.max(12, (H - ch) / 2))}px`;
    arrow.hidden = true;
    tourLastRect = '';
    return;
  }
  ring.classList.remove('none');
  const r = t.getBoundingClientRect();
  const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad);
  const w = Math.min(W - 4, r.right + pad) - x, h = Math.min(H - 4, r.bottom + pad) - y;
  const key = [x, y, w, h, ch].map(Math.round).join(',');
  if (key === tourLastRect) return;
  tourLastRect = key;
  const rad = Math.min(22, (parseFloat(getComputedStyle(t).borderTopLeftRadius) || 8) + pad);
  Object.assign(ring.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${rad}px` });
  // the card goes below the spotlight if it fits, otherwise above, otherwise beside it
  const gap = 16;
  let left = Math.round(Math.max(12, Math.min(W - cw - 12, x + w / 2 - cw / 2)));
  let top, side = 'top';
  if (y + h + gap + ch <= H - 12) { top = y + h + gap; side = 'top'; }
  else if (y - gap - ch >= 12) { top = y - gap - ch; side = 'bottom'; }
  else if (x + w + gap + cw <= W - 12) { left = x + w + gap; top = Math.max(12, Math.min(H - ch - 12, y + h / 2 - ch / 2)); side = 'left'; }
  else if (x - gap - cw >= 12) { left = x - gap - cw; top = Math.max(12, Math.min(H - ch - 12, y + h / 2 - ch / 2)); side = 'right'; }
  else { top = H - ch - 12; side = 'none'; }
  card.style.left = `${left}px`;
  card.style.top = `${Math.round(top)}px`;
  arrow.hidden = side === 'none';
  arrow.dataset.side = side;
  if (side === 'top' || side === 'bottom') { arrow.style.left = `${Math.max(18, Math.min(cw - 18, x + w / 2 - left))}px`; arrow.style.top = ''; }
  else { arrow.style.top = `${Math.max(18, Math.min(ch - 18, y + h / 2 - top))}px`; arrow.style.left = ''; }
}
function tourTick() {
  if (!tour) return;
  const s = tour.steps[tour.i];
  tourPlace();
  if (s.action && s.done && !tour.success) {
    const d = s.done();
    if (d && !tour.done0) {
      // you did it: a quick green flash, then on to the next step
      tour.success = true;
      tour.card.classList.add('success');
      tour.ring.classList.add('success');
      setTimeout(() => { if (!tour) return; tour.ring.classList.remove('success'); tourShow(tour.i + 1); }, 650);
    } else if (!d && tour.done0) tour.done0 = false;
    else if (!d && s.ensure && performance.now() - tour.lastEnsure > 600 && !tour.card.classList.contains('switching')) {
      tour.lastEnsure = performance.now();
      try { s.ensure(); } catch (e) { console.error(e); }
    }
    if (tour.nextBtn) tour.nextBtn.firstChild.textContent = s.next || (d || !s.auto ? 'Next' : 'Do it for me');
  }
  if (tour.kind === 'plan' && s.where === 'day' && !editing && menuEl.hidden && !tq('.time-pop') && !tourInDay()) tourToDay();
  if (tour.kind === 'ai' && !IS_SETTINGS_WIN && (!settingsOpen || spEl.hidden)) { endTour(false, true); return; } // Settings went away
  tour.raf = requestAnimationFrame(tourTick);
}
function endTour(finished, quiet) {
  if (!tour) return;
  const t = tour;
  if (t.kind === 'ai') { endAITour(t, finished, quiet); return; }
  tourClose(t);
  closeMenu();
  if (settingsOpen) closeSettings(true);
  document.querySelectorAll('.time-pop').forEach((n) => n.remove());
  // your own plan comes back exactly as it was
  editing = null;
  if (sandbox) {
    db.weeks = sandbox.weeks; db.series = sandbox.series;
    undoStack = sandbox.undo; redoStack = sandbox.redo;
    nav.weekKey = sandbox.weekKey; nav.path = sandbox.path.filter((id) => locate(id)); selId = sandbox.selId;
    sandbox = null;
  }
  prevRowState = null;
  pendingAnim = 'in';
  render();
  content.focus({ preventScroll: true });
  api.setSettings({ tutorialDone: true }).then((s) => { if (s) settings = s; });
  if (!finished) showToast('Tutorial skipped — replay it any time from Settings → General', null, null, 3600);
  if (settings && settings.startupSupported && !settings.startupAsked) setTimeout(askStartWithWindows, 1200);
}
/** Take the overlay away (both tours). */
function tourClose(t) {
  cancelAnimationFrame(t.raf);
  for (const ev of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'auxclick']) document.removeEventListener(ev, tourGuard, true);
  window.removeEventListener('keydown', tourKeys, true);
  window.removeEventListener('resize', tourPlace);
  tour = null;
  t.root.classList.remove('on');
  t.root.classList.add('off');
  setTimeout(() => t.root.remove(), 380);
  document.body.classList.remove('touring', 'tour-chip');
}

/* ================= the AI guide =================
 * Plays the first time you open Settings → AI (and any time from its “Show me how”). It runs right there in
 * Settings — in the app or in its own window — and walks you through connecting one for real: with an API key
 * (Gemini, OpenAI, Claude, Groq, OpenRouter…) or on your own PC (Ollama, LM Studio). Everything can be skipped. */
const SVG_CLOUD = '<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M10 24h13a6 6 0 0 0 .6-11.97A8 8 0 0 0 8.3 13.6 5.3 5.3 0 0 0 10 24z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M13.5 17.5h5M16 15v5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const SVG_CHIP = '<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><rect x="9" y="9" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13" y="13" width="6" height="6" rx="1" fill="currentColor" opacity=".7"/><path d="M13 5v4M19 5v4M13 23v4M19 23v4M5 13h4M5 19h4M23 13h4M23 19h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const aiq = (sel) => tq(`#settings-panel ${sel}`);
const aiFieldsOpen = () => !!aiq('.ai-fields');
function aiProviderName() { const b = aiq('.provider-card b'); return b && b.textContent !== 'Choose a provider' ? b.textContent : 'the provider'; }
/** The catalog, opened to add a connection (a new backup if you already have one — your main AI is never changed). */
async function aiTourCatalog(query) {
  const st = await api.ai.get();
  if (st.connections.length) aiAdding = true;
  aiCatalogOpen = true;
  if (settingsDraw) settingsDraw();
  if (query != null) {
    const t0 = performance.now();
    const fill = () => { // (the tab redraws in a moment)
      const q = aiq('.catalog .text-in');
      if (q) { q.value = query; q.dispatchEvent(new Event('input', { bubbles: true })); return; }
      if (performance.now() - t0 < 2500) setTimeout(fill, 60);
    };
    setTimeout(fill, 60);
  }
}
function aiTourSteps(path) {
  const intro = {
    part: 'AI setup', center: true, title: 'Connect an AI',
    body: () => 'Ask for changes in plain words — “add a 20-minute walk every evening” — and the AI edits your plan. You bring the AI; there are two ways. Which one?'
      + (aiq('.chain') ? ' <span class="tour-after">(You already have one, so this adds another as a backup — your main AI stays as it is.)</span>' : ''),
    choices: [
      { id: 'key', icon: SVG_CLOUD, title: 'With an API key', desc: 'Gemini, OpenAI, Claude, Groq, OpenRouter… Gemini and Groq have free tiers.' },
      { id: 'local', icon: SVG_CHIP, title: 'On this PC', desc: 'Ollama or LM Studio — free and private; nothing leaves your computer.' },
    ],
  };
  const model = (local) => ({
    part: 'Model', title: 'Pick a model', interactive: true, typing: true,
    target: () => aiq('.model-in')?.closest('.key-row') || null,
    also: () => [tq('.suggest')],
    body: () => (local
      ? 'Click <b>List models</b> to see the ones you’ve downloaded, then pick one — or leave it on Automatic.'
      : 'It picks a good one by itself (<b>Automatic</b>). To choose, type here or click <b>List models</b>.'),
  });
  const test = {
    part: 'Test', title: 'Test it', interactive: true,
    target: () => aiq('.test-row'),
    body: () => '<b>Test connection</b> checks everything. A green ✓ means you’re ready; if it fails, the message says why (a wrong key, no credit, the app isn’t running…).',
  };
  const done = {
    part: 'Done', center: true, finale: true, title: 'You’re connected',
    body: () => 'Close Settings and type into the <b>chat bar under the header</b>. <b>Review</b> shows the changes for you to approve, <b>Auto</b> applies them straight away. Add a <b>backup</b> here any time — if one fails, the next is used — and <b>AI memory</b> keeps notes it should always know.',
    next: 'Done',
  };
  if (path === 'key') return [intro,
    { part: 'Provider', title: 'Find your provider', interactive: true, typing: true,
      enter: () => { if (!aiq('.catalog')) aiTourCatalog(); },
      target: () => aiq('.catalog .text-in'),
      body: () => `Type to search — try ${TYPE('gemini')} or ${TYPE('groq')} (both free to start), or OpenAI, Claude, Mistral, DeepSeek, xAI, OpenRouter.` },
    { part: 'Provider', title: 'Pick it', action: true,
      enter: () => { if (!aiq('.catalog')) aiTourCatalog(); },
      target: () => aiq('.catalog-list'),
      body: () => 'Click the provider you want. (No account yet? Gemini is a good start — it has a free tier.)',
      done: () => aiFieldsOpen() && !aiq('.catalog') },
    { part: 'API key', title: 'Get a key', interactive: true,
      target: () => [...document.querySelectorAll('#settings-panel .key-row .pill-btn')].find((b) => b.textContent === 'Get a key') || null,
      body: () => `No key yet? <b>Get a key</b> opens ${esc(aiProviderName())}’s page in your browser: sign in, create a key, and copy it.` },
    { part: 'API key', title: 'Paste it here', action: true, typing: true, keys: ['v', 'V'],
      target: () => aiq('.key-in')?.closest('.key-row') || aiq('.key-in'),
      body: () => `Click the box and paste the key (${K('Ctrl')} + ${K('V')}). It’s saved encrypted on this PC, then it connects and tests itself. Use the eye to check what you pasted.`,
      done: () => /^Saved/.test(aiq('.key-in')?.placeholder || '') },
    model(false), test, done];
  return [intro,
    { part: 'Install', center: true, title: 'Get Ollama running',
      cmd: 'ollama pull llama3.2',
      body: () => 'Install <b>Ollama</b> from ollama.com (free) and open it — it sits in the system tray. Then download a model once, in a terminal:' ,
      after: 'Using <b>LM Studio</b> instead? Load a model and start its local server — then pick LM Studio in the next step.' },
    { part: 'Provider', title: 'Pick Ollama', action: true,
      enter: () => { if (!aiq('.catalog')) aiTourCatalog('local'); },
      target: () => (aiq('.catalog-list') ? [...document.querySelectorAll('#settings-panel .catalog-item')].find((b) => /Ollama/.test(b.textContent)) || aiq('.catalog-list') : null),
      also: () => [[...document.querySelectorAll('#settings-panel .catalog-item')].find((b) => /LM Studio/.test(b.textContent))],
      body: () => 'Click <b>Ollama</b> (or <b>LM Studio</b>).',
      done: () => aiFieldsOpen() && !aiq('.catalog') },
    { part: 'Connect', title: 'No key needed', target: () => aiq('.ai-fields .note'),
      body: () => 'Local AIs don’t need a key — the app just has to be running on this PC when you ask.' },
    { part: 'Connect', title: 'Its address', interactive: true, typing: true, target: () => aiq('.url-in'),
      body: () => 'This is where it listens on your PC. Leave it as it is — change it only if it runs on another computer.' },
    model(true), test, done];
}
async function startAITour() {
  if (tour || !settingsOpen || settingsTab !== 'ai') return;
  tour = { kind: 'ai', i: 0, steps: aiTourSteps(null).slice(0, 1), done0: false, success: false, lastEnsure: 0, raf: 0 };
  tourOpen();
}
/** The first screen's two choices. */
function tourChoices(s) {
  const box = el('div', 'tour-choices');
  for (const c of s.choices) {
    const b = el('button', 'tour-choice');
    const ic = el('span', 'tc-icon'); ic.innerHTML = c.icon;
    const tx = el('span', 'tc-text'); tx.append(el('b', null, c.title), el('span', null, c.desc));
    b.append(ic, tx, el('span', 'tc-go', '→'));
    b.onclick = () => { tour.path = c.id; tour.steps = aiTourSteps(c.id); tourShow(1); };
    box.appendChild(b);
  }
  return box;
}
/** A command to run, with a copy button. */
function tourCmd(cmd) {
  const box = el('div', 'tour-cmd');
  const code = el('code', null, cmd);
  const cp = el('button', 'tc-copy', 'Copy');
  cp.onclick = () => { copyText(cmd); cp.textContent = 'Copied ✓'; cp.classList.add('ok'); setTimeout(() => { cp.textContent = 'Copy'; cp.classList.remove('ok'); }, 1400); };
  box.append(el('span', 'tc-prompt', '>'), code, cp);
  return box;
}
function endAITour(t, finished, quiet) {
  tourClose(t);
  if (aiAdding) { aiAdding = false; aiCatalogOpen = false; if (settingsDraw) settingsDraw(); } // nothing was added: back to how it was
  api.setSettings({ aiTourDone: true }).then((s) => { if (s && !IS_SETTINGS_WIN) settings = s; else if (s) settings.aiTourDone = true; });
  if (!quiet && !finished) showToast('AI guide closed — “Show me how” at the top of this tab plays it again', null, null, 3600);
}

/* ================= boot ================= */
(async function bootSettingsWindow() {
  if (!IS_SETTINGS_WIN) return;
  document.body.classList.add('settings-window');
  // window resize handles go after the panel, so its draggable header can't cover the top edge
  document.querySelectorAll('.rz').forEach((r) => document.body.appendChild(r));
  document.title = 'Weekly Plan · Settings';
  try {
    settings = await api.getSettings();
    applyTheme();
    keyOverrides = settings.keybinds || {};
    rebuildKeymap();
    applyWinState({
      alwaysOnTop: settings.alwaysOnTop, glass: settings.effectiveGlass, bgOpacity: settings.bgOpacity, inactiveOpacity: settings.inactiveOpacity,
      clickThroughOpacity: settings.clickThroughOpacity, hotkey: settings.hotkey, clickThroughHotkey: settings.clickThroughHotkey,
      displays: settings.displays, layouts: settings.layouts, textOpacity: settings.textOpacity, textLinked: settings.textLinked !== false,
    });
  } catch (_) {}
  try { pluginsInfo = (await api.plugins()) || pluginsInfo; } catch (_) {}
  settingsTab = takeTab(settingsTab);
  settingsModal(settingsTab);
})();

(async function boot() {
  if (IS_SETTINGS_WIN) return;
  try {
    const data = await api.load();
    if (data && data.weeks) { db.weeks = sanitizeWeeks(data.weeks); db.series = sanitizeSeries(data.series); }
  } catch (e) { console.error(e); }
  try {
    settings = await api.getSettings();
    applyTheme();
    // reopen on the screen you left (same week), unless "jump to today" is on
    if (!settings.jumpToToday) {
      try {
        const v = JSON.parse(localStorage.getItem('wp-last-view') || 'null');
        if (v && v.weekKey === keyOf(startOfWeek(new Date())) && Array.isArray(v.path)) { nav.weekKey = v.weekKey; nav.path = v.path.filter((x) => typeof x === 'string'); }
      } catch (_) {}
    }
    applyWinState({
      alwaysOnTop: settings.alwaysOnTop, fullscreen: settings.fullscreen, compact: settings.compact, clickThrough: settings.clickThrough,
      glass: settings.effectiveGlass, bgOpacity: settings.bgOpacity, inactiveOpacity: settings.inactiveOpacity,
      clickThroughOpacity: settings.clickThroughOpacity, hotkey: settings.hotkey, clickThroughHotkey: settings.clickThroughHotkey,
      displays: settings.displays, layouts: settings.layouts,
    });
  } catch (_) { applyWinState({}); }
  try { keyOverrides = (settings && settings.keybinds) || {}; rebuildKeymap(); } catch (_) {}
  try { pluginsInfo = (await api.plugins()) || pluginsInfo; } catch (_) {}
  refreshAIAvailability();
  updateModeBtn();
  document.body.classList.toggle('inactive', !document.hasFocus());
  if (!nav.path.length) selId = curWeek().days[new Date().getDay()].id;
  render();
  if (settings && !settings.tutorialDone) setTimeout(startTour, 700); // first run: the tutorial (it asks about Windows start-up after)
  else if (settings && settings.startupSupported && !settings.startupAsked) setTimeout(askStartWithWindows, 900);
})();

/** One-time setup question: start with Windows? (Settings → General changes it later.) */
function askStartWithWindows() {
  if (document.querySelector('.setup-card')) return;
  const card = el('div', 'setup-card glass-pop');
  card.appendChild(el('div', 'sc-title', 'Start Weekly Plan with Windows?'));
  card.appendChild(el('div', 'fd', 'It opens when you sign in, so your plan is always one shortcut away. You can change this any time in Settings → General.'));
  const row = el('div', 'btn-row');
  const no = el('button', 'pill-btn', 'Not now');
  const yes = el('button', 'pill-btn accent', 'Start with Windows');
  const finish = (on) => {
    card.classList.add('leaving');
    setTimeout(() => card.remove(), 180);
    api.setSettings(on ? { startWithWindows: true } : { startupAsked: true }).then((s) => { if (s) settings = s; if (on) showToast('Weekly Plan will start with Windows', 'Undo', () => api.setSettings({ startWithWindows: false }).then((x) => { settings = x; })); });
  };
  no.onclick = () => finish(false);
  yes.onclick = () => finish(true);
  row.append(no, yes);
  card.appendChild(row);
  document.body.appendChild(card);
}

/* ================= browser fallback (for previewing outside Electron) ================= */
function makeBrowserApi() {
  const K = 'weekly-plan-data';
  const st = {
    alwaysOnTop: true, glass: 'clear', bgOpacity: 0.5, inactiveOpacity: 0.7, clickThroughOpacity: 0.45, compact: false,
    fullscreen: false, clickThrough: false, snapToEdges: true, followMouse: false, layouts: [null, null, null, null],
    context: { enabled: true, fullscreenAction: 'none', rules: [] },
    keyRecordDelay: 5, keyRecordTip: true, tutorialDone: true,
  };
  const listeners = {};
  const emit = () => listeners.state && listeners.state({ ...st, minSize: { width: 220, height: 150 }, hotkey: 'Control+Shift+Space', clickThroughHotkey: 'Control+Alt+Space', displays: 1 });
  window.addEventListener('focus', () => listeners['win:focus'] && listeners['win:focus'](true));
  window.addEventListener('blur', () => listeners['win:focus'] && listeners['win:focus'](false));
  return {
    load: async () => { try { return JSON.parse(localStorage.getItem(K)); } catch (_) { return null; } },
    save: async (d) => { try { localStorage.setItem(K, JSON.stringify(d)); } catch (_) {} return true; },
    saveSync: (d) => { try { localStorage.setItem(K, JSON.stringify(d)); } catch (_) {} return true; },
    exportData: async () => false,
    importData: async () => null,
    plannerChanged() {},
    getSettings: async () => ({ ...st, hotkey: 'Control+Shift+Space', hotkeyActive: true, clickThroughHotkey: 'Control+Alt+Space', clickThroughHotkeyActive: true, effectiveGlass: st.glass, blurAvailable: false, displays: 1, anchor: null, contextSupported: false, currentContext: null, dataPath: '(browser preview)' }),
    setSettings: async (p) => { Object.assign(st, p); if (p.glass === 'frosted') st.glass = 'clear'; emit(); return { ...st, effectiveGlass: st.glass, contextSupported: false }; },
    setHotkey: async () => ({ ok: true }),
    pauseHotkey: async () => true,
    liveContext: async () => null,
    cmd: async (name, arg) => {
      if (name === 'compact') { st.compact = arg == null ? !st.compact : !!arg; emit(); return st.compact; }
      if (name === 'alwaysOnTop') { st.alwaysOnTop = !st.alwaysOnTop; emit(); return st.alwaysOnTop; }
      if (name === 'clickThrough') { st.clickThrough = !st.clickThrough; emit(); return st.clickThrough; }
      if (name === 'fullscreen') { st.fullscreen = !st.fullscreen; emit(); return st.fullscreen; }
      return true;
    },
    setBounds() {},
    settingsWin: { open: async () => false, isOpen: async () => false, move() {}, focus: async () => false, dock: async () => false },
    plugins: async () => ({ plugins: [], commands: [], providers: [], dir: '' }),
    reloadPlugins: async () => ({ plugins: [], commands: [], providers: [], dir: '' }),
    openPluginsFolder: async () => '',
    runPluginCommand: async () => ({ ok: true }),
    askAI: async () => ({ error: 'Not available in preview', needsSetup: true }),
    ai: {
      get: async () => ({ catalog: [], connections: [], overall: 'none', encrypted: false }),
      save: async () => ({ catalog: [], connections: [], overall: 'none', encrypted: false }),
      remove: async () => ({ catalog: [], connections: [], overall: 'none' }),
      move: async () => ({ catalog: [], connections: [], overall: 'none' }),
      reveal: async () => '', models: async () => ({ models: [] }), test: async () => ({ ok: false, error: 'preview' }), openUrl: async () => true,
    },
    bridgeRespond() {},
    on(ch, fn) { listeners[ch] = fn; },
  };
}
