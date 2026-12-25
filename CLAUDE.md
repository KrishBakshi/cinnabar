# Cinnabar: development reference

Cinnabar is a Chrome (MV3) extension. It splits an article into numbered sentences, asks a model on OpenRouter
which ones matter and why (thesis, evidence, reference, definition, takeaway), and paints those sentences in place
with the CSS Custom Highlight API. The README is the public face; this file is for working on the code.

## Commands

```bash
bun install
bun run build       # dist/: bundles every entry with Bun.build, copies static/ and pdf.js assets
bun run dev         # rebuilds dist/ on every change; Cinnabar and the active tab reload themselves
bun test            # tests/*.test.ts (bun:test): pure logic, no browser
bun run e2e         # tests/e2e/*.e2e.ts (Playwright): the built dist/ in Chromium, OpenRouter stubbed; build first
bun run typecheck   # tsc --noEmit
bun run corpus      # article gate over tests/corpus/urls.tsv (network; --group, --refresh, --verbose)
bun run icons       # redraws static/icons/*.png (checked in; only after changing the mark)
bun run fonts       # downloads the woff2 files into static/fonts/ (checked in)
```

Keep `bun run dev` running while you work: it rebuilds on every change to `src/` or `static/`, and the dev build of the
worker (`src/background/devreload.ts`) polls `http://127.0.0.1:35729/build`, then reloads Cinnabar and the active tab
of each window. Reload Cinnabar by hand once after starting it (the copy loaded before has no poll). `bun run build`
leaves the poll out. Self-reload needs Cinnabar loaded with "Load unpacked": an extension loaded with
`--load-extension` is dropped when it reloads, so headless tests use `bun run build`.
Without `bun run dev`: after a build, reload Cinnabar at `chrome://extensions` (the circular arrow), then reload the
page you test on. A content script already on a page keeps the old code until the page reloads.

Before calling a change done: `bun run typecheck`, `bun test`, `bun run build`, `bun run e2e`, and, for anything visible, a look in
a real browser (see "Testing in a browser").

## Layout

| Path | What |
|---|---|
| `src/background/index.ts` | Service worker: toolbar button and shortcuts, the port protocol, `highlight()`, PDFs via offscreen |
| `src/background/openrouter.ts` | Request body (`buildBody`), primary health check, `readArticle`, `callModel`, `testKey` |
| `src/background/keyfetch.ts` | The only code that sends the key, and only to OpenRouter |
| `src/background/pagesettings.ts` | Closes storage to page scripts and answers their settings questions |
| `src/background/store.ts` | The Library (result cache), spending tallies, storage size |
| `src/background/models.ts` | OpenRouter's public model list, cached a day, for checking model names |
| `src/content/index.ts` | Page script entry: extract, open the port, drive the `Note`; `startPdf` for Chrome's viewer |
| `src/content/note.ts` | The tab, the margin note, highlight painting, hover labels, keyboard (Esc, J/K) |
| `src/content/extract.ts` | Finds the article body and splits it into `PageLine`s (sentence text plus a DOM `Range`) |
| `src/content/auto.ts` | Automatic mode, on every page via the manifest; injects nothing until you are reading |
| `src/content/settings.ts` | Settings for page scripts, asked of the worker, without the key |
| `src/content/features.ts` | Page features for the classifier |
| `src/content/tokens.ts` | Colour tokens: `LIGHT`, `DARK`, `CHROME_PDF`; `pageTokens()` picks one; font faces |
| `src/offscreen/` | pdf.js in an offscreen document: text of a PDF for the worker |
| `src/reader/` | Cinnabar reader (`reader.html?file=`): a PDF drawn with pdf.js plus highlights, read in 10-page parts |
| `src/options/` | Settings page (`options.ts`, one file, string templates) and the OpenRouter OAuth PKCE sign-in |
| `src/shared/` | TextRank first pass, types and messages, `CONFIG` and `EFFORT_PLANS`, settings, prompt, schema and reply checks, classifier, model choice, PDF sentences, utilities |
| `static/` | `manifest.json`, the HTML shells (settings styles live in `options.html`), icons, fonts |
| `src/shared/vault.ts`, `rewrite.ts` | Encryption of stored secrets; one-time cleanup of a key 0.1.0 stored in the clear |
| `tests/` | `logic.test.ts` (prompt, validation, settings, URLs, OAuth), `auto.test.ts` (classifier, sites, PDF text), `models.test.ts`, `extract.test.ts` (body finding on trimmed real pages, linkedom); `corpus/urls.tsv` (real pages for `bun run corpus`; JavaScript-built pages are rendered in headless Chrome; HTML cached in `corpus/cache/`, gitignored) |
| `tests/e2e/` | Playwright specs (`*.e2e.ts`, so `bun test` skips them). `fixtures.ts`: Chromium with a temp copy of `dist/`, a local article, OpenRouter stubbed with a call log |
| `.github/` | `workflows/ci.yml` (typecheck, tests, build, dist check in one job), `workflows/e2e.yml` (Playwright), issue and PR templates |
| `docs/` | `openrouter-byok.md` (keys, models, cost), `highlight-pipeline.md`, the README example image (cropped from the banners) |

Build outputs (`scripts/build.ts`): `background.js` (ESM), `content.js` and `auto.js` (IIFE, because
`chrome.scripting.executeScript` and content scripts need classic scripts), `options.js`, `offscreen.js`,
`reader.js` (ESM). Add a new entry to `targets` there.

The build also copies `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md` and the licenses of bundled packages into `dist/`.
When you add a runtime dependency or a font, add its license to `build.ts` (or `static/fonts/`), `check-dist.ts` and
`THIRD_PARTY_NOTICES.md`.

## How a read works

1. **Start.** The toolbar button or ⌘⇧S runs `chrome.action.onClicked` in the worker, which injects `content.js`. If
   `window.__cinnabar` already exists the script only toggles the note; otherwise `start()` runs. Automatic mode
   reaches the same place: `auto.js` sends `auto_ready` and leaves `window.__cinnabarAuto` with its decision.
2. **Extract.** `findBody()` takes the deepest article marker (`.entry-content`, `article`, `main`, ...) holding 60% of
   the long-block text, else the deepest element holding 70%, skipping `nav, aside, footer, form, header, figure, ...`
   and noisy class names. Noise is judged per class token, and modifiers like `post-with-sidebar` don't count; a noisy
   wrapper holding half the body is the article, not noise. Dialogs and consent panels are never the article. An
   h1–h4 longer than `maxHeadingChars` or ending with a full stop is prose set in a heading tag and is read as a
   paragraph. A div or table cell whose loose text (outside blocks nested in it) is long and most of it is a text
   block (paulgraham.com essays in `<td><font>`); each piece of text is read once, by its innermost block, and `<br>`
   ends a sentence. The page's own `<article>` outranks a class-name guess unless it is a comment. Script and style
   text never counts. Run `bun run corpus` after changing any of this.
   `extract()` returns sentences of at least `minSentenceChars`; headings are sent for context with `i: null` and are
   never picked. `isArticle()` needs `minArticleSentences` and `minArticleChars`.
3. **First pass.** TextRank (`src/shared/textrank.ts`, TF-IDF overlap, on the page, no network) picks as many
   sentences as the model will (`targetCount`). `note.pending()` paints them grey (`cin-pending`) at once and lays
   boxes over their lines that carry a shimmer (CSS highlights cannot animate). Skipped on "Read again" so the
   coloured highlights stay; no shimmer when reduced motion is on. The model's answer or any attention state clears
   the grey pass — there is no TextRank fallback.
4. **Ask.** The page opens a port named `cinnabar` and sends `{ type: "highlight", url, title, lines, effort?, force? }`.
   It pings every `keepaliveMs` so the worker stays awake, and gives up after two timeouts plus margins.
5. **Worker.** `highlight()` checks never-send sites, mode and key; computes `k = targetCount(sentences, density)`;
   hashes `k`, `wantGist` and the text into `contentHash`. Without `force` a cache hit for the same URL, content,
   `PROMPT_VERSION` and effort is returned free. Otherwise it checks the daily limit, merges identical in-flight
   requests, calls OpenRouter, validates, records spending and writes the Library entry.
6. **Paint.** `note.showResult()` keeps picks whose sentence has a `Range`, paints them top to bottom 60 ms apart
   (`cin-<role>` highlights), and opens the note.

"Read again more carefully" sends the next effort (`NEXT_EFFORT`) with `force: true`. A result replaces the cache
entry for that URL: there is one entry per canonical URL, whatever the effort.

### Messages (`src/shared/types.ts`)

- Page to worker (`ToWorker`): `highlight`, `ping`, `open_options`, `auto_ready`, `pdf_probe`, `pdf_read`, `open_reader`.
- Worker to page (`ToPage`): `status` (ignored by the page), `result`, `error` with an `ErrorCode`, `pdf_info`.
- Error codes map to the note's attention states in `ATTENTION` (`content/index.ts`, `reader/index.ts`):
  `no_key` → connect, `never_send` → never, `over_budget` → limit, `too_long` → tooLong, everything else → failed.

### The model call

- `buildBody` sends `models`, the system prompt, the user message, a strict JSON schema (`RESPONSE_SCHEMA`), `reasoning`
  from the effort plan (`{ effort, exclude: true }`; never `{ enabled: false }`, which many models refuse) and `max_tokens: 6000`.
- `models` comes from `modelList()` in `src/shared/models.ts`: the effort plan's whole list when both model fields
  are empty. A written primary with Backup empty falls back to the effort's default model (Nemotron Super VL,
  the default for both fields; asked alone, it gets no health check). A backup you
  wrote is used as written. A name that isn't on OpenRouter falls back to that default. With a name written, the
  worker loads the catalog (`background/models.ts`). A name the cached list doesn't have is checked against a
  fresh list once (`catalogIsStale`) before that swap. A catalog that can't be fetched means names are used as written.
- Before the article is sent, `chooseModel` probes the primary with a tiny request and no article text. The probe
  asks only "is it generating?" (`modelIsUp`): an answer, or reasoning that used up `healthMaxTokens`, within
  `healthMaxMs` (7 s); `healthTargetMs` (5 s) is the expected latency. Never put a reasoning setting on it: many models
  can't turn reasoning off and answer 400, which used to skip models that work. A 400 or 422 means the check was
  refused, so the primary still gets the article. Any other failure, or a slow probe, selects the fallback. A 401, 402
  or 403 on the probe stops the read. `bun run smoke` runs this check locally (`SMOKE_PRIMARY` picks the model).
- `readArticle` sends the article to the chosen model. If the primary passed the probe and its article call still
  fails with a model error, the article is sent once to the fallback. The two article calls stay sequential.
  `callModel` retries the same model once after `retryDelayMs` for a network error, timeout, 429 or 5xx, or at once
  with the light request when reasoning used the whole budget (that usage is still added).
- **The light request** (`lightBody`): `LIGHT_PROMPT` and the `lightSentences` strongest sentences (`shortlist`,
  TextRank, a third from each third). Small models debate the full rules sentence by sentence until their budget is
  gone. Models the catalog lists as always reasoning with at most `lightMaxTokens` of output (`isSmall`) get it first.
- `validate()` drops picks with unknown numbers, headings, repeats or unknown roles. No picks left is a `bad_reply`.
- The article is data: the system prompt says to ignore instructions inside it. Keep that line.

### Changing the prompt or reply format

Edit `src/shared/prompt.ts` / `schema.ts`, then **bump `PROMPT_VERSION`** so cached results made with the old prompt
are ignored. The active version is **`1.2`** (`src/shared/prompt.ts`); bump from there (`1.3`, … or `2.0` for a
major cut). Update the tests in `tests/logic.test.ts`.

## Storage (`chrome.storage.local`)

| Key | Holds |
|---|---|
| `settings` | One `Settings` object. Always go through `loadSettings` / `saveSettings`; `normalize()` fills defaults and drops bad values, so a new field needs a default in `DEFAULT_SETTINGS` and, if it has a fixed set of values, a check in `normalize()` |
| `cache:<sha256 of canonical URL>` | A `CacheEntry`: picks, gist, model, effort, usage, timing, content hash, prompt version |
| `cache:index` | `{ key: lastUsed }`, for eviction without reading every entry (`cacheMaxEntries` 5000, `cacheMaxAgeDays` 30) |
| `spend:YYYY-MM-DD`, `spend:YYYY-MM` | `{ cost, calls }` per local day and month; the daily limit resets at local midnight |
| `models:catalog` | `{ at, ids }`, OpenRouter's model names, refreshed after a day |

`canonicalUrl()` lowercases the host, strips `www.`, the hash, trailing slashes and tracking parameters, and sorts the
rest, so one article reached by different links shares one entry. PDF parts use `chunkUrl(url, n)`.

The API key lives only in `settings.apiKey` in this browser and is sent only to OpenRouter. Five rules hold that, and
`tests/key.test.ts` and `tests/e2e/key.e2e.ts` check them:

- **Pages never get it.** The worker closes `chrome.storage.local` to content scripts (`setAccessLevel`). `src/content/`
  must not use `chrome.storage` or `loadSettings`; it asks the worker through `src/content/settings.ts`, which gets
  `toPageSettings()`: named fields, no secrets.
- **Stored encrypted.** `loadSettings` / `saveSettings` seal `apiKey` and `cloudToken` with `src/shared/vault.ts` (AES-GCM;
  the non-extractable wrapping key is in IndexedDB) under `settings.sealed`. Never write them in the clear. A clear
  key from 0.1.0 is sealed on first load, then `src/shared/rewrite.ts` clears the old text from Chrome's files. This keeps the
  key out of storage dumps and exports; it doesn't protect against a copy of the whole browser profile, so don't claim that.
- **One way out.** Only `keyFetch()` (`src/background/keyfetch.ts`) puts the key on a request. It refuses any origin but
  `https://openrouter.ai` and refuses redirects.
- **Never shown or logged.** Provider errors pass through `hideKeys()`. Settings shows only the start and last four characters.
- **Say it exactly.** The key does go to OpenRouter, so never write that it "never leaves this browser".

### BYOK vs Cinnabar Cloud

`settings.mode` is either `byok` or `cloud`. Credentials are separate: `apiKey` (BYOK) and `cloudToken` (Cloud on
`feat/cinnabar-cloud`). Only one mode is active; `src/shared/connection.ts` defines `effectiveMode`,
`connectionReady`, and `connectionBlock` for the worker and automatic mode.

- **`CONFIG.cloudEnabled`** is `false` on `main` and `UX-changes`; set it to `true` on `feat/cinnabar-cloud` when the
  proxy and sign-in are wired.
- **`normalize()` / `loadSettings()`** call `reconcileConnection()`. If Cloud is off but storage still has
  `mode: "cloud"` (common after testing the cloud branch), mode is coerced to `byok` without touching library data or
  the key. When the stored mode changes, `loadSettings()` writes the fix back once.
- **`saveSettings()`** uses `applyConnectionPatch()`: saving a non-empty `apiKey` sets `mode: "byok"`; saving a
  non-empty `cloudToken` sets `mode: "cloud"` and clears the other secret when Cloud is enabled.

When you switch branches: build, reload the extension, open any page (or Connection in Settings) so the worker runs
`loadSettings()`. Check with
`chrome.storage.local.get("settings", (x) => console.log(x.settings?.mode, Boolean(x.settings?.sealed?.apiKey)))`.

## Automatic mode and PDFs

- `auto.ts` runs on every http(s) and file page at `document_idle` and does nothing until the page has been visible
  `autoDwellMs` (5 s) or scrolled past the first screen. Then `decide()` in `src/shared/classify.ts` gives a kind and
  a confidence. At or above `autoReadAt` (0.85) on an allowed site it reads; on a new site it asks once (`askSite`);
  between `autoOfferAt` (0.6) and 0.85 the tab shows "?"; below, nothing. `NEVER_HOSTS`, `NEVER_PATH`, never-send
  sites and sites answered "no" are never automatic. Only `AUTO_KINDS` are read by themselves.
- PDFs in Chrome's viewer (`document.contentType === "application/pdf"`): `pdf_probe` reads the first part locally in
  the offscreen document and classifies it; `pdf_read` reads it with the model like an article (lines from
  `chunkLines`). The card shows kind, pages, gist and one line offering Cinnabar reader. Highlights can't be drawn in
  Chrome's viewer; the reader draws them on its own pdf.js text layer, one request per 10-page part, up to 60 pages.
- The offscreen document and the reader must produce identical lines from the same pdf.js items (`pdftext.ts`), so
  both share one cache entry. Change both or neither.

## The page UI (`src/content/note.ts`)

- Everything lives in one shadow root on a fixed host at the top right, so page CSS can't reach it. Highlight colours
  are one `<style data-cinnabar>` in the page head (`::highlight(cin-<role>)`), the only thing added to the page.
- **The tab** sits `TOP` = 104 px from the top, clear of toolbars like a zoom control. It is liquid glass, never
  filled red: only the ¶ and its mark turn cinnabar while reading, just after a result, or when it needs you. Left
  alone in the result or PDF phase, it fades to 0.45 opacity after 4 s and returns on hover.
- **The note** unfolds from the tab in two stages (clip-path keyframes `unfold`, 0.52 s; `fold`, 0.36 s; reduced
  motion skips them). `animationend` for `fold` removes `.closing`. A finished run opens it; × or Esc folds it.
- **Focus.** Focus moved by code (Esc back to the tab, opening the note) uses `quietFocus()`, which sets
  `data-quiet` so no focus ring shows. Rules that show rings or set opacity on `:focus-visible` must exclude
  `[data-quiet]`, or the ring comes back and the dissolve stops working.
- **Hover labels** hit-test the visible picks' `range.getClientRects()` once per animation frame and show the role
  name and its meaning, or the cited source for references.
- `render()` updates the parts that change; the shell is built once in the constructor so animations can run.
  `destroy()` must remove every highlight, timer and listener it added.

### Theme

`pageTokens()` returns `CHROME_PDF` in Chrome's PDF viewer (always dark, whatever the system theme: toolbar
`#3C3C3C`, page area `#282828`, text `#F1F1F1`), else `DARK` or `LIGHT` from the page's own background. The note's
hairline frames only the body, never the red header, so no light edge shows around the red.

## Settings page (`src/options/options.ts`)

- Sections: General · Connection (OpenRouter, Models, Effort) · Data & privacy · Usage & billing · Library · About.
  The hash (`#connection`) picks the section; `tabFor` remembers each section's tab.
- One module-level state, one `render()` that rebuilds `#app` from template strings, and one delegated click handler
  keyed by `data-*` attributes. Every user string passes through `esc()`.
- Changes save as you go through `update()`, which shows "✓ Saved".
- Destructive actions confirm first: Library ×, Clear all and Automatic site × use the same centred dialog (Cancel,
  Esc or the dimmed backdrop backs out; focus starts on Cancel). Clear all is red text (`danger-text`).
- Scroll lists share one layout: add/search controls on top, `.list-scroll` below (Library, Never send, Automatic).
  `main.fill` locks the pane; only `.list-scroll` moves. Empty copy lives inside the list, not twice above it.
- Stored but not acted on yet: `showTab`, `warnAt80`, `shareCorrections`.

## Design rules

- **Square corners everywhere**: tab, note, buttons, cards, banners. `border-radius: 0`. Glass effects (blur,
  gradient, inner light) are fine; rounding is not.
- Palette in `tokens.ts` (page) and the CSS variables in `static/options.html` (settings). Cinnabar red is `#C23B22`
  on light, `#E2553A` on dark. Role fills: thesis yellow, evidence green, reference orange, definition violet,
  takeaway blue.
- Type: Newsreader (headings, article-like text), Instrument Sans (UI), IBM Plex Mono (numbers, keys, model names).
  Fonts load from the extension (`fonts/*.woff2`, web-accessible) so pages can't block them.
- No red fills on the tab; red is for the mark, the note's header and primary or destructive buttons.
- Respect `prefers-reduced-motion`.
- Copy is plain and short, in the second person, without exclamation marks. Labels say what happens ("Remove",
  "Read again more carefully").

## Testing in a browser

Unit tests cover logic only. For UI, load a copy of `dist/` into Chromium with `--load-extension` (and
`--disable-extensions-except`), stub `https://openrouter.ai/api/v1/chat/completions`, and never use a real key.
Seed `chrome.storage.local` settings from the service worker, then start a read with
`chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] })`.

- Copy `dist/` to a temporary folder first, so a rebuild during the run can't break it.
- Serve test pages from a local `Bun.serve`; wait for `DOMContentLoaded`, since some pages never go idle.
- `CSS.highlights` belongs to the content script's world. Read it through `chrome.scripting.executeScript` with a
  `func`, not from the page's own JS world.
- The note is in a shadow root: `div[data-cinnabar] .tab`, `div[data-cinnabar] [data-act=again]`, and so on.
- Settings: open `chrome-extension://<id>/options.html#library`; the id is the host of the service worker URL.
- Theme checks: force dark mode in Chromium when needed. Chrome's PDF viewer is dark in both.

## Conventions

- TypeScript, strict. Short doc comments that say why, at the top of each file and above anything non-obvious.
- Tunable numbers go in `CONFIG`; users never see thresholds.
- Pure logic goes in `src/shared/` with a test; browser code stays thin.
- Commits: lowercase `add:` / `update:` / `fix:` (or another `word:`), a short subject without a trailing period,
  details in the body. One change per commit. Commit only when asked.
- When pushing a branch or opening a pull request, write a short description that states **what changed** and
  **what type of change it is** (for example: Settings / options page UX, connection and storage, article extract,
  on-page badge or tab UI, formatting/tooling). Reviewers should not have to guess from the branch name alone.
  Put that in the PR body (and in the push notes if there is no PR yet). Subject lines are not enough.
- **Push guardrails (enforced in code):**
  - Cursor project hook: `.cursor/hooks.json` → `.cursor/hooks/guard-git-remote.sh` runs on
    `git push` and `gh pr create` (`failClosed`). Force-push or push of `main`/`master` is
    **denied**; other pushes and opening a PR **ask** the user first. If an agent tries
    `gh pr merge`, that also asks — you merge PRs yourself after review.
  - Git hook path: run once per clone: `git config core.hooksPath .githooks`. Then
    `.githooks/pre-push` blocks updates to `main`/`master` and blocks pushes while tracked files are
    dirty. Humans may set `CINNABAR_ALLOW_PUSH=1` for a single command; agents must not unless the
    user explicitly requested that override.

## Not built yet

- Cinnabar Cloud (managed mode): needs a server; Settings shows it as coming soon.
- Scanned PDFs need OCR; Cinnabar says there's no text.
- Single-page apps: Automatic looks once per page load.
- Onboarding: install opens Settings at Connection.
- A downloadable model map from `cinnabar.page/models.json`; the map is built in for now.
- A live test of Connect with OpenRouter: OpenRouter doesn't document the callback address for extensions.
- The Effort map's free models were measured on 3 articles; re-run the bench before release.
