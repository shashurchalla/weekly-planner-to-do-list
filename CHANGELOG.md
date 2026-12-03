# Changelog

## 1.10.2
- Open source! Installer (`WeeklyPlan-Setup-x.y.z.exe`) alongside the portable `.exe` and a `.zip`, built by GitHub Actions with checksums.
- AI memory starts with “Add my plans directly to my schedule instead of saving them to memory or my profile”, and the AI is told that plans always go into the plan itself (added once to an existing memory, too).
- Tests, user guide, plugin docs and contribution notes in the repository.

## 1.10.1
- The AI part of the tutorial is now its own **AI guide**, which plays the first time you open Settings → AI: connect with an API key (search, pick, get a key, paste, model, test) or on your PC with Ollama / LM Studio. “Show me how” plays it again.

## 1.10.0
- **First-run tutorial** on a practice week (your plan is put aside and comes back untouched): categories, tasks, task types, reminders and notifications, Settings and keys — with a spotlight, “Your turn” steps, Skip / Back / Next.
- Settings, the colour picker and the tutorial use exactly the app's glass (tint, Background darkness, Solid, fade, Text opacity).

## 1.9.0
- **Colours**: accent, glass tint, text and the three task-type tints, with a draggable glass colour picker.
- **Text size** slider (live).
- **Small animations**: pop in, fade out, a drawn strikethrough when resolving, slides and zooms between views.
- Every text box wraps onto more lines as you type.
- A click waits a moment before resolving, so double-click never flashes the strikethrough.
- The docked AI bar keeps the app's glass look.

## 1.8.3
- No dark box behind the AI bar in short windows before scrolling.
- The time shows only on today's page.

## 1.8.2
- Scrolling moves the AI bar up into the title bar, shrinking and motion-blurred on the way.

## 1.8.1
- Click resolves, double-click opens. Key hints bar can be hidden. Small windows scroll as one page with a sticky AI bar.
- Fixes: “Unresolve all” with “Remove it”; reminder notifications on Windows (plus a Test button).

## 1.8.0
- Task types: normal, temporary, repeating (every week), reminder (Windows notification).
- Drag & drop tasks and categories; Shift to copy. “Resolve all”. Text opacity. Security hardening.

## 1.7.0
- Start with Windows, grow/shrink animation from the taskbar, “Back” goes up a level, all text selectable and copyable, click-through down to 1 %.

## 1.6.x
- Settings as a floating, resizable panel that can pop out into its own window; keybinds by pressing the keys (with a short wait); the AI can read and change keybinds; screenshot tools no longer trigger context rules.

## Earlier
- The week and day views, categories and tasks, the overlay (always on top, global shortcut, glass, snapping, layouts, multi-monitor), context rules, the AI assistant with memory and backups, plugins.
