# Cinnabar — agent notes

Chrome MV3 extension. Full development reference: **[CLAUDE.md](./CLAUDE.md)**. Read that before changing behaviour, storage, prompts, or UI.

## Commands

```bash
bun install
bun run build       # dist/
bun test
bun run typecheck
```

Before calling a change done: `bun run typecheck`, `bun test`, `bun run build`. For anything visible, check in a real browser (reload the extension, then the page).

## Layout (short)

| Path | What |
|---|---|
| `src/background/` | Service worker, OpenRouter, Library cache, spend |
| `src/content/` | Extract, Note UI, TextRank first pass, Automatic |
| `src/shared/` | Types, prompt, schema, validate, TextRank, config |
| `src/options/` | Settings |
| `src/reader/`, `src/offscreen/` | PDF reader and pdf.js text extract |
| `docs/` | BYOK guide, highlight pipeline diagram |
| `tests/` | Pure logic tests (bun:test) |

## Highlight prediction

1. `findBody` → `extract` → numbered `PageLine`s (text + DOM `Range`).
2. **TextRank** (local, no network) paints grey `cin-pending` while waiting — preview only, not fed to the model, cleared on result or error.
3. Port `cinnabar` → worker `highlight()`: gates, `k = clamp(round(n × density), 5, 15)`, Library cache, else OpenRouter.
4. Model returns JSON picks with roles; `validate()` drops bad indexes / headings / dupes.
5. `note.showResult()` → CSS Custom Highlight API (`cin-<role>`), 60 ms stagger.

Diagram: [docs/highlight-pipeline.md](./docs/highlight-pipeline.md).

## Rules of the road

- TypeScript strict. Tunable numbers in `CONFIG`. Pure logic in `src/shared/` with a test.
- Bump `PROMPT_VERSION` when changing the prompt or reply format. Active version is **`1.2`**; next bumps are `1.3` / `2.0`, etc.
- Square corners (`border-radius: 0`). No red fills on the tab. Prefer `prefers-reduced-motion`.
- Copy: plain, second person, no exclamation marks.
- API key only in `settings.apiKey`; never log it; only send it to OpenRouter.
- Commits: lowercase `add:` / `update:` / `fix:`; one change per commit; commit only when asked.
- Remote pushes and pull requests need a written description: what changed, and what kind of change it is
  (for example Settings UX, extract/corpus, badge/tab UI, Prettier). Do not push a branch with only a
  subject line and no body that names the change type.
- Push guardrails (code): Cursor `beforeShellExecution` hook (`.cursor/hooks/guard-git-remote.sh`)
  asks before `git push` / `gh pr create`, and denies force-push or direct push to `main`. It also
  asks if an agent tries `gh pr merge` — you merge PRs yourself after review. Local git:
  `git config core.hooksPath .githooks` so `.githooks/pre-push` blocks pushing `main` and refuses
  pushes with a dirty tracked working tree (override only with `CINNABAR_ALLOW_PUSH=1`). Agents
  must not set that override unless the user explicitly asks.
- PR merges (code): `.claude/settings.json` registers `.claude/hooks/guard-pr-merge.sh` (Claude Code
  `PreToolUse` on Bash). It asks before anything that merges a PR from the command line: `gh pr merge`
  in any form (`-R`, `--auto`, inside `bash -c`), `gh api` calls to `/merge`, `mergePullRequest` or
  auto-merge, and `gh alias`/`gh extension` installs that could hide one. It denies any `git push` that
  targets `main`/`master`. `permissions` in the same file add `ask` for `gh pr merge` and `gh api`, and
  deny force-push. The Cursor hook asks on the same merge forms. The user merges PRs in the GitHub UI.
  These are local guardrails: for a hard stop, also turn on branch protection (required review, no
  bypass) in the repository settings.
