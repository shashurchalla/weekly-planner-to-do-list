# Security & privacy

Weekly Plan is a local app. There is no server, no account and no telemetry — the project never receives
anything from your copy of the app.

## Where your data lives

Everything is stored on your PC, in `%APPDATA%\Weekly Plan` (or the folder in `WEEKLY_PLAN_DATA_DIR`):

| File | What's in it |
|---|---|
| `planner.json` | your plan |
| `settings.json` | settings; AI keys are stored **encrypted** (Electron `safeStorage`, i.e. Windows DPAPI for your user account) |
| `ai-memory.md` | notes the AI keeps about you (you can view, edit, clear or turn this off in Settings → AI) |
| `chat-history.json` | your AI requests and replies (Settings → AI → history; can be cleared) |
| `reminders-state.json` | which reminders already fired |
| `plugins/` | plugins you installed |

Nothing in this repository or in the released files contains anyone's data or keys.

## What goes over the network

Only AI requests — and only when **you** send one, to the provider **you** connected (with your key):
your request, the plan that's on screen, your AI memory (if it's on) and the last few messages. With Ollama or
LM Studio the request stays on your PC. Without an AI connected, the app makes no network requests at all.
There are no update checks.

## How the app is locked down

- The interface runs with `contextIsolation`, `sandbox` and no Node.js access; it can only do what
  [`src/preload.js`](src/preload.js) allows.
- A strict Content-Security-Policy (`default-src 'self'`); the windows can't navigate to websites or open
  pop-ups, and web permissions (camera, microphone, location…) are denied.
- “Get a key” links only open the provider pages listed in [`src/ai-connect.js`](src/ai-connect.js).

## Plugins

Plugins are JavaScript that runs inside the app with your permissions. None are installed by default.
Only install plugins you trust, the same as any program you download.

## Reporting a vulnerability

Please don't open a public issue for a security problem. Use **Security → Report a vulnerability** on this
repository's GitHub page (private advisory). Include what you found and how to reproduce it — never real keys
or personal data.
