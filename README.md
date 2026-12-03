<p align="center">
  <img src="build/icon.png" width="96" alt="Weekly Plan icon">
</p>

<h1 align="center">Weekly Plan</h1>

<p align="center">
  A glassy, always-on-top planner for your week — workouts, meals, classes, anything.<br>
  Keyboard-first, private by design, with an optional AI that edits your plans for you.
</p>

<p align="center">
  <img alt="Windows 10 / 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows&logoColor=white">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-37-47848F?logo=electron&logoColor=white">
  <img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-8b5cf6">
  <img alt="No telemetry" src="https://img.shields.io/badge/telemetry-none-22c55e">
</p>

<p align="center">
  <a href="../../releases/latest"><b>⬇&nbsp; Download for Windows</b></a>
  &nbsp;·&nbsp; <a href="docs/GUIDE.md">User guide</a>
  &nbsp;·&nbsp; <a href="#build-it-yourself">Build it yourself</a>
  &nbsp;·&nbsp; <a href="CHANGELOG.md">What's new</a>
</p>

<p align="center">
  <img src="docs/images/week.png" alt="Weekly Plan — the week view" width="860">
</p>

---

## Download

Grab the latest version from the **[Releases page](../../releases/latest)**. Pick one:

| File | What it is |
|---|---|
| `WeeklyPlan-Setup-x.y.z.exe` | **Installer** (recommended). Adds Start-menu and desktop shortcuts; uninstall any time from *Settings → Apps*. Your plan is kept if you uninstall. |
| `WeeklyPlan-x.y.z-portable.exe` | **Portable** — one file, nothing to install. Run it from anywhere, even a USB stick. |
| `WeeklyPlan-x.y.z-win-x64.zip` | The app as a folder. Unzip and run `Weekly Plan.exe`. |
| `SHA256SUMS.txt` | Checksums, to check your download wasn't altered. |

**Needs:** Windows 10 or 11, 64-bit.

> **“Windows protected your PC”?** The app isn't code-signed (signing certificates cost money), so SmartScreen
> warns about new downloads. Click **More info → Run anyway**. Every release is built from this source code by
> [GitHub Actions](.github/workflows/release.yml), and you can check the file against `SHA256SUMS.txt` — or
> [build it yourself](#build-it-yourself).

The first time it opens, a short **tutorial** walks you through it on a practice week (skip it any time).

## Highlights

<table>
<tr>
<td width="50%"><img src="docs/images/day.png" alt="A day with categories, task types and a reminder"></td>
<td width="50%"><img src="docs/images/ai.png" alt="Asking the AI to change the plan, with a review before applying"></td>
</tr>
<tr>
<td><b>Plan a day in seconds.</b> Categories hold tasks; click to check off, double-click to open. Tasks can be
<i>normal</i>, <i>this week only</i>, <i>weekly</i> (repeats every week) or a <i>reminder</i> with a Windows notification.</td>
<td><b>Ask an AI, in plain words.</b> “Add a protein shake every day except Tue and Sat.” See the changes first
(or let it apply them), undo anything. Use your own: Gemini, OpenAI, Claude, Groq, OpenRouter… or Ollama on your PC.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/colors.png" alt="Settings: colours and the colour picker"></td>
<td width="50%"><img src="docs/images/tutorial.png" alt="The first-run tutorial"></td>
</tr>
<tr>
<td><b>Make it yours.</b> Accent, glass tint, text colour and type colours with a live colour picker; text size;
Frosted / Clear / Solid glass; fades when you click away; click-through.</td>
<td><b>Learns you in two minutes.</b> A guided tour on a practice week shows the basics; Settings → AI has its own
guide for connecting an AI (with a key, or locally with Ollama).</td>
</tr>
</table>

### Click-through: keep your plan in view, click right through it

<p align="center">
  <img src="docs/images/clickthrough.webp" alt="Pressing Ctrl+Alt+Space fades Weekly Plan and lets a click go through it to play the video underneath" width="860">
</p>

Weekly Plan is made to sit on top of whatever you're doing. Press **`Ctrl+Alt+Space`** from any app and it fades
and lets your mouse pass straight through: click, scroll and drag in the video, game or page underneath while your
plan stays on screen. Press it again to use the plan.

- **Choose how visible it stays** while you click through: *Settings → Look → Opacity in click-through*, all the way down to 1 %.
- **Turn it on your way:** the shortcut (change it in *Settings → General*), the ••• menu or the tray icon.
- **Or let it happen by itself:** a context rule can switch click-through on whenever a certain app is in front,
  or whenever a fullscreen app or game is (*Settings → Context*).

**More:**
- **An overlay, not another window to find** — always on top (even over borderless games), a global shortcut to show/hide (`Ctrl+Shift+Space`), snaps to screen edges, multi-monitor aware, and a compact widget mode.
- **Keyboard-first** — arrows to move, `N` to add, `Space` to check off, `F2` to rename, `1–4` for the task type. Every shortcut can be changed (or ask the AI to change it).
- **Context-aware** — rules per app: hide while you game, fade or go click-through over a video, jump to *Workout* when your fitness app is open.
- **Weekly rhythm** — copy last week or last Monday, repeating tasks that you tick off separately each week, *Resolve all* for a whole section.
- **Small, careful animations** — things pop in, fade out, a line draws through what you finish, the view slides from day to day. All can be turned off.
- **Plugins** — add commands, AI providers and more with a few lines of JavaScript ([docs/PLUGINS.md](docs/PLUGINS.md)).

<p align="center"><img src="docs/images/compact.png" alt="The compact widget" width="300"><br><sub>The compact widget: just today, tucked in a corner.</sub></p>

Everything in detail: **[the user guide](docs/GUIDE.md)**.

## Your data stays on your PC

- **No account, no cloud, no telemetry, no update checks.** The app never phones home.
- Your plan, settings and AI memory live only in `%APPDATA%\Weekly Plan` on your PC (*Settings → General → Open data folder*). The app file itself contains no data — share it and the other person gets a blank app.
- AI keys are encrypted with Windows (DPAPI) for your user account.
- The only time anything leaves your PC: when **you** ask the AI, your request and the shown plan go to the AI provider **you** connected. No AI connected → nothing is sent. Using Ollama or LM Studio → nothing leaves your computer at all.

More in [SECURITY.md](SECURITY.md).

## Build it yourself

You need **[Node.js](https://nodejs.org) 20 or newer** (22 LTS recommended) and **[Git](https://git-scm.com)**.

Clone this repository (green **Code** button → copy the URL), then:

```bash
git clone <the repository URL>
cd weekly-plan
npm ci          # install exactly the versions in package-lock.json
npm start       # run the app from source
```

(No Git? **Code → Download ZIP**, unzip it, and run the same `npm` commands in that folder.)

Build the Windows downloads:

```bash
npm run dist              # installer + portable .exe + .zip   → dist/
npm run dist:portable     # just the portable .exe
npm run dist:installer    # just the installer
```

- On **Windows** every target builds out of the box.
- On **macOS / Linux** the portable `.exe` and the `.zip` build fine; the **installer** also needs [Wine](https://www.winehq.org)
  (or let the [Release workflow](.github/workflows/release.yml) build it on GitHub — push a tag like `v1.10.1`).
- The app itself is made for Windows (always-on-top overlay, acrylic glass, notifications, start with Windows).
  `npm start` runs on macOS/Linux for development, without those Windows extras.

Want your data somewhere else while developing? Set `WEEKLY_PLAN_DATA_DIR=/some/folder` before `npm start`.

### Tests

```bash
npm run test:e2e            # everything (unit tests + about 650 end-to-end checks)
npm run test:e2e -- 05 17   # just tests/e2e/e2e05.js and e2e17.js
```

The end-to-end tests start the real app with a throw-away data folder and drive it with Playwright. They're run on
Linux, using `xvfb-run` when there's no display (on Windows the app windows would open on screen while they run).

### Project layout

```
src/
  main.js          the app: windows, overlay behaviour, shortcuts, tray, settings, reminders, AI requests
  preload.js       the bridge between the window and main.js (all the window is allowed to do)
  renderer/        the interface: index.html, styles.css, app.js
  ai.js            what the AI is told and how its answers become changes to your plan
  ai-connect.js    AI providers (Gemini, OpenAI, Anthropic, …), encrypted keys, backups
  memory.js        the AI memory file
  context.js       context rules (what happens when another app is in front)
  positioning.js   snapping, anchors, multi-monitor
  plugins.js       the plugin loader
  winfx.js         small Windows API calls (acrylic glass, foreground window)
build/             app icon and the packaging hook that stamps it into the .exe
examples/plugins/  example plugins (copied to your plugins folder)
docs/              user guide, plugin docs, screenshots
tests/             unit and end-to-end tests
```

## Contributing

Bug reports, ideas and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
## License

[MIT](LICENSE) © 2026 Shashu
