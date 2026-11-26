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
3. On any article, press the toolbar button or **Alt+Shift+H**.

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
| Alt+Shift+H | Start reading; after that, open or fold the note |
| Esc | Close the Effort menu, then fold the note (never deletes anything) |
| J / K | Next / previous highlight |
| Alt+Shift+X | Remove Cinnabar from this page |

## Settings

General · Connection · Data & privacy · Usage & billing · Library · About, each with tabs, saved as you go, with a
System / Light / Dark theme menu next to the name.

## Models: Effort, not model IDs

Users pick **Fast**, **Balanced** or **Thorough**. `EFFORT_PLANS` in `src/shared/config.ts` maps each to an ordered
model list (main model, then backups) and a reasoning setting, sent with every request as `models`. The key only
says who pays. See `docs/openrouter-byok.md`.

## Layout

| Path | What |
|---|---|
| `src/background/` | Service worker: OpenRouter calls, cache (the Library), spending, commands |
| `src/content/` | Page script: finds the article, numbers sentences, paints highlights, the tab and the note |
| `src/options/` | Settings page and the OpenRouter sign-in (OAuth PKCE) |
| `src/shared/` | Types, config and Effort map, settings, prompt, reply schema and checks |
| `static/` | Manifest, settings page shell, icons, fonts |
| `scripts/` | Build, icon drawing, font download |

## Not built yet

- **Cinnabar Cloud** (managed mode): needs a server; shown as "coming soon".
- **The always-visible tab**: needs Cinnabar to detect article pages by itself. Today the tab appears after
  Alt+Shift+H.
- **Onboarding**: on install, Settings opens at Connection instead.
- **Downloadable model map** (`cinnabar.page/models.json`): the map is built in for now.
- **A live test of Connect with OpenRouter**: the callback address for extensions is undocumented by OpenRouter.
- **Re-running the model bench** before locking the Effort map: the current picks are free models measured on 3 articles.
