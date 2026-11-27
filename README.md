# Cinnabar

A Chrome extension that marks the lines that matter in an article (thesis, evidence, references, definitions,
takeaways), picked by a model through OpenRouter. The design reference is the "Cinnabar · locked (White)" and
"(Dark)" pages of the design canvas; the rules it follows are summarised below.

## Use it

```bash
bun install
bun run icons    # draws static/icons/*.png (included)
bun run fonts    # downloads the three typefaces into static/fonts/ (included)
bun run build    # writes dist/
```

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select `dist/`.
2. Settings opens at **Connection**: press **Connect with OpenRouter**, or paste a key and press **Save**.
3. On any article, press the toolbar button or **⌘⇧S** (Mac) / **Ctrl+Shift+S** (Windows, Linux).

`bun test` runs the logic tests; `bun run typecheck` checks types.

## On the page

- **The tab** sits in the middle of the right edge. Glass at rest; cinnabar while reading (dotted spinner), for a
  moment when done, when it needs you ("!"), and on hover.
- **The margin note** grows out of the tab: gist, highlight types (click to jump), the result line
  (`12 highlights · 5.8 s · <model>`), **Read again more carefully** (one Effort level up), and **Quick
  settings**: Effort (sets the default), Highlight settings, Remove from this page, Don't show on this site.
- **States that need you float in** by themselves: not connected, couldn't finish, limit reached, never sent,
  not an article. Reading stays quiet in the tab.

| Key | Does |
|---|---|
| ⌘⇧S / Ctrl+Shift+S | Start reading; after that, open or fold the note |
| Esc | Close the Effort menu, then fold the note (never deletes anything) |
| J / K | Next / previous highlight |
| ⌘⇧X / Ctrl+Shift+X | Remove Cinnabar from this page |

## Settings

General · Connection · Data & privacy · Usage & billing · Library · About, each with tabs, saved as you go, with a
System / Light / Dark theme menu next to the name.

## Automatic and PDFs

- **Automatic** (on by default, Data & privacy › Automatic): once you've read a page for 5 seconds or scrolled past the
  first screen, a classifier on your computer decides what it is and how sure it is. Sure, on an allowed site: it reads
  by itself. Sure, on a new site: the note asks once ("Highlight this site automatically?") and the answer joins the
  sites list. Fairly sure: the tab shows "?" and waits. Inboxes, chat, shops, search, forms and Never-send sites are
  never automatic. The thresholds and kinds live in `src/shared/classify.ts` and `CONFIG`; users never see them.
- **PDFs in Chrome's viewer**: Cinnabar reads the file locally (pdf.js in an offscreen document), says what kind it
  is, shows the gist and one red line offering **Cinnabar reader**, which draws the highlights on the PDF. Long PDFs
  are read in parts of 10 pages as you scroll, up to 60 pages; each part is saved in the Library.
- **Permission**: reading pages by itself needs "Read and change all your data on all websites", asked at install.
  PDFs on your own computer also need "Allow access to file URLs" for Cinnabar at `chrome://extensions`.

## Connection: OpenRouter · Models · Effort

- **OpenRouter**: Connect with OpenRouter, or paste a key (Save sits beside the field), then the key's status.
- **Models**: two fields, **Primary model** and **Backup model**. Empty, each shows a grey example and Cinnabar uses
  it; the examples are the Effort level's own picks (`EFFORT_PLANS` in `src/shared/config.ts`), so they change with
  Effort. A written name is checked as you type against OpenRouter's public model list (no key, no charge):
  "✓ Found on OpenRouter", or "! Not found on OpenRouter. Check the spelling." and Cinnabar uses the example for that
  slot until it's fixed. The list is kept for a day; if OpenRouter can't be reached, names are tried as written.
- **Effort**: Fast, Balanced, Thorough. It sets the reasoning, and the examples.

Each request sends `models`: the Effort level's list when both fields are empty, otherwise exactly the primary and
backup shown (`src/shared/models.ts`). The key only says who pays. See `docs/openrouter-byok.md`.

## Layout

| Path | What |
|---|---|
| `src/background/` | Service worker: OpenRouter calls, cache (the Library), spending, commands |
| `src/content/` | Page script: finds the article, numbers sentences, paints highlights, the tab and the note; `auto.ts` is Automatic |
| `src/offscreen/` | pdf.js text of PDFs for the card in Chrome's viewer |
| `src/reader/` | Cinnabar reader: PDFs with highlights |
| `src/options/` | Settings page and the OpenRouter sign-in (OAuth PKCE) |
| `src/shared/` | Types, config and Effort map, settings, prompt, reply schema and checks, the classifier, PDF sentences |
| `static/` | Manifest, settings page shell, icons, fonts |
| `scripts/` | Build, icon drawing, font download |

## Not built yet

- **Cinnabar Cloud** (managed mode): needs a server; shown as "coming soon".
- **Scanned PDFs** (images of pages): no text to read without OCR; Cinnabar says so.
- **Pages that change without reloading** (single-page apps): Automatic looks once per page load.
- **Onboarding**: on install, Settings opens at Connection instead.
- **Downloadable model map** (`cinnabar.page/models.json`): the map is built in for now.
- **A live test of Connect with OpenRouter**: the callback address for extensions is undocumented by OpenRouter.
- **Re-running the model bench** before locking the Effort map: the current picks are free models measured on 3 articles.
