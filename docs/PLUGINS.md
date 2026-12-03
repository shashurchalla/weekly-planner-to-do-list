# Weekly Plan — plugins & AI

Weekly Plan can be extended with plugins. A plugin can add commands, react to changes, edit
the plan, and register an **AI provider** (OpenAI, Ollama, LM Studio, …) so you can change your
plan by typing what you want (`Ctrl+K`).

## Installing a plugin

1. Open **••• → Plugins → Open plugins folder** (it's `%APPDATA%\Weekly Plan\plugins`).
2. Copy the plugin's folder in, e.g. `plugins\ai-assistant\`.
3. **••• → Plugins → Reload plugins**. Its commands appear under **••• → Plugins**.

Plugins run with full access to your computer, like editor extensions. Only install plugins you trust.
Errors are written to `%APPDATA%\Weekly Plan\plugins.log`.

Two examples ship in `examples/plugins/`:

| Folder | What it shows |
|---|---|
| `quick-add` | Commands, prompts, reading the week, applying ops |
| `ai-assistant` | How to write an AI provider plugin (OpenAI-compatible). Not needed for normal use: Settings → AI is built in. |

### Turning on AI

You don't need a plugin for AI: open **Settings → AI**, pick a provider (Gemini, OpenAI, Anthropic,
Mistral, Groq, DeepSeek, xAI, OpenRouter, Ollama, LM Studio, or any OpenAI/Anthropic-compatible
server), paste your key, done. Add backups there too. Plugins can still register extra providers
(`ctx.ai.registerProvider`) — they show up next to the built-in one in **Ask AI** (`Ctrl+K`).

## Writing a plugin

```
my-plugin/
  plugin.json   { "id": "my-plugin", "name": "My plugin", "version": "1.0.0", "main": "index.js", "description": "…" }
  index.js
```

```js
module.exports.activate = async (ctx) => {
  ctx.commands.register({
    id: 'hello',
    title: 'Add “Stretch” to today',
    run: () => ctx.planner.apply([{ op: 'add', parent: { day: 'today' }, title: 'Stretch' }]),
  });
};
module.exports.deactivate = async () => {};   // optional, called on reload/quit
```

### `ctx` API

| Member | Description |
|---|---|
| `ctx.id`, `ctx.dir` | Plugin id and its folder path |
| `ctx.planner.getWeek(week?)` | Week as JSON (`week` = any `YYYY-MM-DD` in it; default = the week on screen) |
| `ctx.planner.getToday()` | `{ week, day, dayName, date }` |
| `ctx.planner.apply(ops, label?)` | Apply a list of ops (below) atomically as one undo step. Rejects with an error and changes nothing if any op is invalid. |
| `ctx.planner.run(commands)` | Run **AI-style commands** (below): one command can cover many days, missing categories are created, names match loosely, duplicates are skipped. Resolves to `{ changed, lines, notes }`. |
| `ctx.planner.outline()` | The compact text outline of the shown week that the AI sees (cheap on tokens) |
| `ctx.planner.opsDoc` / `commandsDoc` | Plain-text docs of the low-level ops / the commands (handy for AI prompts) |
| `ctx.commands.register({ id, title, run })` | Adds an entry to **••• → Plugins** |
| `ctx.ai.registerProvider({ id, name, chat })` | Adds an AI provider. `chat({ messages, json })` gets OpenAI-style messages and must resolve to the model's text. |
| `ctx.ui.toast(text)` | Small notification |
| `ctx.ui.prompt({ title, message, value, placeholder })` | Text input dialog → `string` or `null` |
| `ctx.ui.confirm({ title, message, okLabel })` | → `true` / `false` |
| `ctx.storage.get(key, default)` / `set(key, value)` | Per-plugin JSON storage (`storage.json` in the plugin folder) |
| `ctx.on('change', fn)` | Plan was edited (debounced) |
| `ctx.on('context', fn)` | Active app changed: `{ app, title, fullscreen }` (Windows, when context watching is on) |
| `ctx.log(...)` | Write to `plugins.log` |

### Commands (what the AI uses — the easy way)

```jsonc
{ "add": "1 chicken breast", "to": "Meals", "days": "all except tue,sat" }   // creates "Meals" where missing
{ "add": ["Squats 5x5", "Lunges"], "to": "Workout/Legs", "days": "thu", "week": "next" }
{ "check": "Meals/*", "days": "today" }          // "uncheck" undoes
{ "rename": "Workout/Pull-ups", "as": "Chin-ups", "days": "mon-fri" }
{ "remove": "Meals/Pizza", "days": "weekend" }
{ "move": "Meals/Greek yogurt", "to": "Snacks", "days": "sun" }
{ "clear": "", "days": "sat" }                   // "" = whole day
{ "copy": "Mon/Meals", "days": "tue-fri" }       // or { "copy": "last week" }
{ "show": "Thu/Workout" }                        // open a view
```
Days: `today`, `tomorrow`, `all`, `weekdays`, `weekend`, `mon,wed`, `mon-fri`, `all except tue,sat`, dates `YYYY-MM-DD`.
Week: `this` / `next` / `last` / any date (default: the week on screen). Paths use `/`; names match case- and plural-insensitively
(and a unique partial name like `Workout/bench` works for lookups).

### Ops (low-level, exact)

A **ref** points at a day or item: an item `id` string, or
`{ week?: "YYYY-MM-DD", day: 0-6 | "monday" | "today", path?: ["Category", "Item", …] }`
or `{ date: "YYYY-MM-DD", path?: [...] }`. Titles in `path` match case-insensitively.

```jsonc
{ "op": "add",    "parent": ref, "title": "Squats", "index": 0, "children": [{ "title": "5x5" }] }
{ "op": "update", "target": ref, "title": "New name", "done": true }
{ "op": "update", "target": ref, "type": "repeat" }            // types: "normal", "temp", "repeat", "reminder" (+ "at": "18:30")
{ "op": "remove", "target": ref }
{ "op": "move",   "target": ref, "parent": ref, "index": 2 }
{ "op": "clear",  "target": ref }                                   // empty a day or item
{ "op": "copyWeek", "from": "2026-11-29", "to": "2026-12-06", "mode": "replace" | "append" }
```

Days can't be added, renamed or removed. The built-in assistant uses the commands above (they're
shorter for the model to write and forgiving when it's slightly off); see `src/ai.js` for the prompt.

## Architecture (for contributors)

- `src/renderer/app.js` — UI and the **Planner API** (`applyOps`, `getWeek`, …). The data lives here.
- `src/main.js` — window/overlay behaviour; bridges plugin calls to the renderer (`bridge:request`).
- `src/plugins.js` — loads plugins and builds `ctx`.
- `src/ai.js` — provider-agnostic assistant: builds the prompt, parses `{ reply, ops }`.
- `src/ai-connect.js` — built-in connections (Settings → AI): provider catalog, encrypted keys, model auto-pick, fallback chain.
- `src/context.js`, `src/winfx.js` — active-window detection and Windows effects (via `koffi`).
- `src/positioning.js` — snapping, anchors, multi-monitor geometry.
