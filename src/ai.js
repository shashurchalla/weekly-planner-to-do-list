'use strict';
/* AI assistant plumbing (provider-agnostic).
 *
 * A provider is registered by a plugin:   ctx.ai.registerProvider({ id, name, chat })
 *   chat({ messages, json }) -> Promise<string>   (messages: [{role, content}], OpenAI style)
 *
 * The assistant never edits data directly. It asks the model for a JSON list of
 * planner "ops" (the same ops plugins use), the user previews them, and only then
 * are they applied — as a single undoable step. */

const OPS_DOC = `
You edit a weekly planner. Data: weeks (keyed by the Sunday date, YYYY-MM-DD) -> 7 days (0=Sunday..6=Saturday)
-> categories (e.g. "Workout", "Meals") -> items -> sub-items (any depth). Items have "title" and "done".

A node reference ("ref") is either an item id string, or an object:
  { "week": "YYYY-MM-DD" (optional, defaults to the shown week; any date in the week works),
    "day": 0-6 or a day name like "monday",
    "path": ["Category title", "Item title", ...] (optional; titles, case-insensitive) }
  Or { "date": "YYYY-MM-DD", "path": [...] } to address a specific calendar day.

Ops (apply in order):
  { "op": "add",    "parent": ref, "title": "text", "index": n (optional), "type": "temp"|"repeat"|"reminder" (optional), "at": "HH:MM" (reminders), "children": [ {"title": "...", "children": [...]}, ... ] (optional) }
  { "op": "update", "target": ref, "title": "new text" (optional), "done": true|false (optional), "type": "normal"|"temp"|"repeat"|"reminder" (optional), "at": "HH:MM" (reminders) }
  { "op": "remove", "target": ref }
  { "op": "move",   "target": ref, "parent": ref (optional, defaults to same parent), "index": n (optional) }
  { "op": "clear",  "target": ref }                      (removes everything under a day/item)
  { "op": "copyWeek", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "mode": "replace"|"append" }
Days themselves cannot be added, renamed or removed.`.trim();

// Intent-level commands for the assistant: one command covers many days, missing
// categories are created, names match loosely. Kept short — it's sent with every request.
const COMMANDS_DOC = `
Reply with JSON only: {"reply":"short message, max 20 words","ops":[commands]}. Use "ops":[] when nothing should change (e.g. a question).
Paths use "/" (e.g. "Meals" or "Workout/Bench press"). Names match case-insensitively. Categories named in "to" are created if missing. Items already there are skipped.
{"add":"Item" or ["Item","Item"],"to":"Category","days":D}
{"check":"Category/Item" or "Category/*","days":D}   ("uncheck" undoes)
{"rename":"Category/Item","as":"New name","days":D}
{"remove":"Category/Item" or "Category","days":D}
{"move":"Category/Item","to":"Other category","days":D}
{"clear":"Category" or "","days":D}   ("" = whole day)
{"copy":"Mon/Meals" or "Mon","days":D}   copy a day's category (or whole day) onto other days
{"copy":"last week"}   copy the previous week into the shown week
{"show":"Thu" or "Thu/Workout" or "week"}   open a view
Types (shown in {braces} in the plan): normal (default) · temp = this week only, never copied · repeat = on that day every week · reminder = this week only + a Windows notification at "at" (24h "HH:MM").
{"add":...,"to":...,"days":D,"type":"repeat"}   type (and "at" for reminders) is optional on add
{"set":"Category" or "Category/Item","type":"temp|repeat|reminder|normal","days":D}   change the type ("at":"18:30" for reminders)
{"remove":"Category/Item","days":D,"everywhere":true}   a repeating one from every week (without "everywhere": just that week)
{"resolve":"Category" or "Category/Item","days":D}   resolve it and everything in it (checks off or removes, per the user's setting)
D: "today","tomorrow","all","weekdays","weekend","mon,wed","mon-fri","all except tue,sat". Add "week":"next"|"last"|"YYYY-MM-DD" for another week (default: shown week).
Example: "add 1 chicken breast every day but tuesday and saturday" ->
{"reply":"Added chicken breast to Meals on 5 days.","ops":[{"add":"1 chicken breast","to":"Meals","days":"all except tue,sat"}]}
Reuse existing category names (e.g. Meals, Workout). Keep titles short. Prefer one command over many.`.trim();

const MEMORY_DOC = `
Memory: add "remember":["Section: fact"] to save lasting facts about the user (Health/injuries, Diet, Fitness level, Goals, Preferences like how much detail they want). Add "forget":["text"] to drop facts that are no longer true. Only for new, lasting facts — not one-off requests. Keep each fact short. Always follow what you remember (e.g. adapt workouts to injuries).
Plans never go into memory: anything to do on a day — classes, workouts, meals, events, tasks, appointments — is added straight to the plan with ops (a "repeat" item for things that happen every week).`.trim();

// Only sent when the user's message is about shortcuts (saves tokens on every other request).
const KEYS_DOC = `
Keyboard shortcuts: answer questions from the list below. To change one, use
{"keybind":"<id>","set":"Ctrl+J"} (replaces its keys; "" removes them), {"keybind":"<id>","add":"Ctrl+J"}, or {"keybind":"<id>","reset":true}.
Keys look like "Ctrl+Shift+K", "Alt+ArrowUp", "F2", "Escape". Ids ending in (anywhere) work system-wide and need Ctrl/Alt/Shift/Win.`.trim();

function systemPrompt(snapshot) {
  if (snapshot && snapshot.context) {
    const mem = snapshot.memoryEnabled
      ? `\n${MEMORY_DOC}\nWhat you remember about the user:\n${snapshot.memory || '(nothing yet)'}\n`
      : '';
    const keys = snapshot.keys ? `\n${KEYS_DOC}\n${snapshot.keys}\n` : '';
    return `You are the assistant in "Weekly Plan", a food and workout planner (week > days > categories > items > sub-items).\n${COMMANDS_DOC}\n${mem}${keys}\n${snapshot.context}`;
  }
  // legacy (plugins passing a JSON snapshot)
  return [
    'You are the assistant inside "Weekly Plan", a food and workout planner overlay.',
    'Reply ONLY with a JSON object: {"reply": "short message to the user", "ops": [ ...ops ]}.',
    OPS_DOC,
    `Now: ${snapshot.now}. Today is ${snapshot.todayName} (${snapshot.today}).`,
    'Current week (JSON):',
    JSON.stringify(snapshot.week),
  ].join('\n');
}

/** Pull {reply, ops} out of a model response, tolerating code fences and chatter around the JSON. */
function parseResponse(text) {
  if (typeof text !== 'string') throw new Error('The AI provider returned no text.');
  let s = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return { reply: text.trim(), ops: [], remember: [], forget: [] };
  let obj;
  try { obj = JSON.parse(s.slice(start, end + 1)); } catch (_) { return { reply: text.trim(), ops: [], remember: [], forget: [] }; }
  const list = Array.isArray(obj.ops) ? obj.ops : Array.isArray(obj.commands) ? obj.commands : [];
  const ops = list.filter((o) => o && typeof o === 'object' && !Array.isArray(o));
  const strs = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).filter((x) => typeof x === 'string' && x.trim()).slice(0, 10).map((x) => x.slice(0, 300));
  return { reply: typeof obj.reply === 'string' ? obj.reply : '', ops, remember: strs(obj.remember), forget: strs(obj.forget) };
}

async function ask({ provider, text, snapshot, history = [], signal }) {
  const messages = [
    { role: 'system', content: systemPrompt(snapshot) },
    ...history.slice(-6), // short memory keeps follow-ups ("also on Friday") working without resending much
    { role: 'user', content: text },
  ];
  const raw = await provider.chat({ messages, json: true, signal });
  return parseResponse(raw);
}

module.exports = { OPS_DOC, COMMANDS_DOC, systemPrompt, parseResponse, ask };
