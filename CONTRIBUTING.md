# Contributing

Thanks for wanting to help! Bug reports, ideas and pull requests are all welcome.

## Reporting a bug or asking for a feature

Open an issue (there are templates). Screenshots or a short recording help a lot. Please **don't paste API keys,
your plan or your AI memory** — make up an example instead.

## Working on the code

```bash
npm ci
npm start            # run from source
npm run test:e2e     # run the tests (see the README)
```

- The app is plain JavaScript — no framework, no build step for the code itself. Start with
  [`src/main.js`](src/main.js) (the app) and [`src/renderer/app.js`](src/renderer/app.js) (the interface).
- Keep it private and local: no new network calls, accounts, analytics or update checks.
- Keep it keyboard-friendly: new actions should get an entry in the keymap (Settings → Keys) where it makes sense.
- Match the look: liquid glass, the colour variables in `styles.css` (`--acc`, `--tint`, `--fg`…), small eased animations.
- If you change behaviour, add or update a test in `tests/e2e`, and update [docs/GUIDE.md](docs/GUIDE.md).

## Pull requests

1. Fork, create a branch, make your change.
2. Run `npm run test:e2e` (at least the tests near what you touched).
3. Open the pull request with a short description and, for anything visible, a screenshot.

By contributing you agree your contribution is released under the [MIT License](LICENSE).
