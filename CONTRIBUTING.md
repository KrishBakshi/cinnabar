# Contributing to Cinnabar

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Reporting a problem or an idea

Open an issue and pick **Bug report** or **Idea or request**. For a bug, a public link to the page and the
Cinnabar and Chrome versions help most. **Never paste your OpenRouter key**, in an issue, a log or a screenshot.

## Setting up

You need [Bun](https://bun.sh) 1.3 or later and Chrome or Chromium 128 or later.

```bash
bun install
bun run dev          # builds dist/ and rebuilds on every change
```

Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select `dist/`. With
`bun run dev` running, Cinnabar and the active tab reload themselves after each change. Reload Cinnabar by hand once
after you start it.

[CLAUDE.md](CLAUDE.md) is the development reference: how a read works, the layout of the code, storage, and the
design rules. Read the parts that touch your change.

## Before you open a pull request

```bash
bun run typecheck    # strict TypeScript
bun test             # unit tests (tests/*.test.ts), no browser
bun run build        # dist/
bun run e2e          # the built extension in Chromium, OpenRouter stubbed
```

`bun run e2e` needs Chromium for Playwright once: `bunx playwright install chromium`. It never uses a real key
and makes no network calls outside your machine.

Also:

- For anything visible, look at it in a real browser, in light and dark.
- If you change the prompt or the reply format (`src/shared/prompt.ts`, `schema.ts`), bump `PROMPT_VERSION`.
- If you change how the article body is found (`src/content/extract.ts`), run `bun run corpus`.
- Keep the design rules: square corners, the palette in `tokens.ts`, `prefers-reduced-motion` respected.

## Pull requests

- Branch from `main`; pushes to `main` are blocked. Run `git config core.hooksPath .githooks` once per clone.
- One change per pull request. Say **what changed** and **what type of change it is** (Settings page, connection
  and storage, article extract, the tab or note, PDFs, tooling); the template asks for both.
- Commit subjects start with a lowercase type: `add:`, `update:`, `fix:` (or another `word:`), short, without a
  trailing period. Reasons and details go in the body.
- CI runs on every pull request to `main`: **CI** (typecheck, unit tests, build, `dist/` check) and **E2E**
  (Playwright). Both must pass before merge.

## Writing tests

- Pure logic lives in `src/shared/` with a test in `tests/`.
- Browser behaviour goes in `tests/e2e/*.e2e.ts`. `tests/e2e/fixtures.ts` gives you a Chromium with Cinnabar loaded, a local
  article, a stubbed OpenRouter that records every call, and helpers to seed settings, start a read and read the
  note and the painted highlights.

## Privacy

Cinnabar sends only an article's sentences, and only to OpenRouter. Keep it that way: no analytics, no other
servers, and never log or send the key.
