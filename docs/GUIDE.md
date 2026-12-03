# Weekly Plan — user guide

Everything Weekly Plan can do, in one page. New here? The app opens with a short tutorial the first time, and
**Settings → AI** has its own guide for connecting an AI. [← Back to the project page](../README.md)

## Keys (defaults — change any of them in Settings → Keys)

| Key | Action |
|---|---|
| ↑ ↓ ← → | Move (← → between a day/category and its items) |
| Shift+→ / Enter | Open the selected row |
| Shift+← / Backspace | Back to the parent |
| Ctrl+← / Ctrl+→ | Previous / next week |
| Esc | Hide the overlay |
| Ctrl+Shift+Space (anywhere) | Show / hide |
| Ctrl+Alt+Space (anywhere) | Click-through on / off |
| Ctrl+E · F11 · Ctrl+T · Ctrl+M | Compact widget · Full screen · Keep on top · Next display |
| Ctrl+1–4 / Ctrl+Shift+1–4 | Restore / save a layout |
| N, Shift+N, Space, F2, Delete, Alt+↑↓ | Add item, add category, done, rename, delete, reorder |
| 1 · 2 · 3 · 4 (hover a row) | Type: normal · temporary · repeating · reminder (Alt+1–4 while typing a new one) |
| Shift+Delete | Delete a repeating item from every week |
| Ctrl+Enter | Resolve all (the section and everything in it) |
| / or Ctrl+K | Ask AI (once an AI is connected) |
| ? | All shortcuts |

## First run: the tutorial
The first time Weekly Plan opens, a short guided tour walks you through it on a **practice week** (your real plan is set aside and comes back untouched; nothing from the tour is saved): adding and renaming categories, adding, checking off and renaming tasks, the four task types and reminders with Windows notifications, then Settings and the keys. A soft spotlight shows where to click and exactly what to type; only that spot (and **Skip tutorial**, **Back**, **Next**) can be clicked. **Next** on a “Your turn” step does it for you. Replay it any time from **Settings → General → Replay tutorial** or the ••• menu → **Tutorial**.

## Connecting an AI: the AI guide
The first time you open **Settings → AI**, a short guide plays right there (in the app or in the Settings window). Pick how you want to connect:
- **With an API key** (Gemini, OpenAI, Claude, Groq, OpenRouter…): search, pick the provider, **Get a key**, paste it (saved encrypted on this PC), pick a model, test.
- **On this PC** (Ollama or LM Studio — free and private): install Ollama and download a model (the command is there to copy), pick Ollama, keep its address, pick the model, test.
If you already have an AI, the guide adds the new one as a backup and leaves your main one alone. Only the spotlit spot (and Skip / Back / Next) can be clicked. Play it again any time with **Show me how** at the top of the AI tab.

## Planning

- A day's page shows the current time only when that day is today; other days just show their date
- **Click** a task or category to resolve it (click again to un-resolve); **double-click** to open it. A click waits a split second before resolving, so a double-click never flashes the strikethrough. Day names still open with one click. If Resolve is set to “Remove it”, a click removes the item (Ctrl+Z / the Undo toast brings it back)
- Every text box wraps onto more lines as you type (tasks, categories, renames, the AI bar — even docked in the title bar — and the boxes in Settings). Enter still saves; pasted line breaks become spaces
- The key hints bar at the bottom can be closed with its × or turned on/off in Settings → General

- **Types (archetypes)** for every category and task, each with its own tint:
  - **Normal** — as before
  - **Temporary** — this week only; never copied into another week or day
  - **Repeating** — appears on that day every week, ticked off separately each week. Del removes it from one week; Shift+Del from every week. Editing a week's copy (rename, add items, move it) carries on to the weeks after it
  - **Reminder** — a temporary task with a time; Windows shows a notification with its title then (while the app is running). Settings → General → Test notification checks that Windows lets them through
  - Switch by hovering a row and pressing 1–4, or by scrolling/clicking its type chip; a tooltip says what it became. Right-click → Type, too
- **Drag & drop**: grab a task by its circle (day view) and drop it in another category; grab a category by its bullet (week view) and drop it on another day. Hold **Shift** to copy instead of move. Esc cancels
- **Resolve all** under every section: tick it and everything in it off, or remove it (Settings → General)
- The AI understands all of this: “add stretching every Monday, every week”, “remind me to call mom at 6:30 tonight”, “make Meals temporary”, “delete the Monday run from every week”, “resolve Workout”

## Privacy — your data stays on your PC

- The app file (the .exe and the source code) contains **no data and no keys**. Send it to someone and they get a blank app.
- Everything you type is stored only in your user folder: `%APPDATA%\Weekly Plan` (`C:\Users\<you>\AppData\Roaming\Weekly Plan`) — `planner.json` (your plan), `settings.json` (settings, with AI keys encrypted by Windows for your account only), `ai-memory.md`, `chat-history.json`, `reminders-state.json`, and a `plugins` folder. Settings → General shows the folder and has **Open data folder**.
- No accounts, no telemetry, no update checks, no remote control. The developer can't see or change anything in your copy; the app only changes when you run a new version.
- The only thing that goes over the internet: when **you** use the AI, your request, the shown plan and your AI memory go to the AI provider **you** connected (with your key). Nothing is sent if you don't connect one.
- The windows can't be navigated to websites or open pop-ups, and web permissions (camera, mic, location…) are denied.
- Plugins are code that runs with your permissions; none are installed by default — only add ones you trust.

## Overlay features

- Global show/hide hotkey and click-through hotkey (both configurable); tray icon menu
- Always on top (above borderless-fullscreen apps), Esc to dismiss instantly
- Frosted / Clear / Solid glass, background darkness, fade when unfocused, click-through opacity
- Snap to screen edges, anchors (corners, sides), avoids the taskbar, 4 saved layouts
- Multi-monitor: move to next display, re-anchors when displays change, optional "open on the display with the mouse"
- Compact widget ⇄ full view in the same window
- **Small windows scroll as one page**: when the window is too short, the header (Weekly Plan, day, date, arrows) scrolls away with the plan. No AI connected → no AI bar. The title bar (Back, menu, settings, window buttons) always stays
- **The AI bar moves into the title bar when you scroll** (any window size): scroll the plan and the chat bar flies up between Back and the window buttons — shrinking on the way, motion-blurred by its speed — and the plan takes over its space. Scroll (or wheel) back to the top, or open another view, and it flies back. Up there Back folds to its arrow, and in a narrow window the Review/Auto switch folds away (it's also in Settings → AI). Replies open right under the title bar. Turn it off in Settings → General (then it sticks to the top of a small window instead, and only gets a frosted backing once it's actually stuck there with the plan scrolling under it). Drag the window by the title bar's top edge or the space next to the bar
- **Start with Windows** (Settings → General, or the one-time question on first launch); optionally start hidden in the taskbar
- Settings, the colour picker and the tutorial use exactly the app's glass: the same tint, Background darkness, Frosted/Clear/Solid, fade when not in focus and Text opacity
- **Colours** (Settings → Look): pick the accent, the glass tint, the text colour and the tints for Temporary, Repeating and Reminder items. Each swatch opens a glass colour picker — drag the knob around the colour field and along the hue rail (the app changes live), type a hex code or pick a preset; drag the picker by its top bar to move it. “Default” / “Reset colours” put the originals back
- **Text size** (Settings → Look): 80–150 %, the plan, header and AI bar update live as you drag. With bigger text the plan scrolls rather than squeezing it back down
- **Small animations** (Settings → Look → Motion, on by default): new things pop in, deleted things fade and fold away, a line draws through what you resolve (then it folds away if Resolve is set to “Remove it”), next/previous day or week slides in from that side, opening something zooms in and going back zooms out
- **Open / hide / close animation**: grows out of the taskbar and shrinks back into it (Settings → Look to turn off; also off when Windows animations are off)
- **All text can be selected and copied**: drag across any text, then Ctrl+C or right-click → Copy. Text boxes get Cut / Copy / Paste / Select all on right-click
- **Back** button (top-left) goes up one level, like Shift+←
- Context awareness (Windows): rules per app/window title — hide, show, fade, click-through, compact, or jump to a category; separate action for fullscreen apps/games. Screenshots (Win+Shift+S), Start, search, Alt+Tab, notifications and Game Bar are ignored, so they never trigger it
- **AI assistant** (Settings → AI): pick a provider, paste a key — Gemini, OpenAI, Anthropic, Mistral, Groq, DeepSeek, xAI, OpenRouter, Ollama, LM Studio, or any OpenAI/Anthropic-compatible server. Keys are encrypted (Windows DPAPI). The model is picked automatically from the provider's list unless you choose one. Backups take over when one fails or runs out of quota. Once connected, a **chat bar** appears under the title (`/` or `Ctrl+K`): type things like “add 1 chicken breast every day except Tue and Sat”. Changes are previewed (or applied right away if you turn that off) and undoable.
- **AI memory**: the AI keeps short notes about you (injuries, diet, goals, how much detail you like) in `ai-memory.md` and follows them. It starts with one: *add my plans directly to my schedule instead of saving them to memory* — plans always go into the plan itself. View, edit or clear it in Settings → AI; turn it off there too.
- **Every shortcut is editable** (Settings → Keys): searchable list or a keyboard map. Click a key, press the new keys, then wait — it saves by itself (5 s by default; set 0–10 s in Settings → Keys). Press other keys before then to change them, click the key to save right away, Esc to cancel. You can also just ask the AI: “what's the shortcut for compact mode?”, “make compact Ctrl+J”, “reset the week view key”
- **Settings is a floating panel**: drag it by its title, resize it from any edge, close it with × or Esc. It's never cut off: it rests against the app's edge, and if you keep pulling (or press the pop-out button) it becomes its own window you can move anywhere. It reopens wherever you last had it; “Dock” puts it back in the app. If the app is too small to hold it (e.g. the compact widget), it opens as its own window
- Plugins: see [PLUGINS.md](PLUGINS.md)

## Keep your data somewhere else
Set the environment variable `WEEKLY_PLAN_DATA_DIR` to a folder (for example next to the portable .exe on a USB stick) and Weekly Plan keeps everything there instead of `%APPDATA%\Weekly Plan`.
