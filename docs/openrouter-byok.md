# Your OpenRouter key (BYOK): getting a key, and choosing models

Written 25 November 2026, while designing Cinnabar's settings; updated 26 November 2026 for this repo.
Built: "paste a key", "Connect with OpenRouter" (`src/options/oauth.ts`, untested against the live
service), and the Effort → model list (`src/shared/config.ts`). Not built: the downloadable map.

## 1. Two ways to get a key

The key only says who pays. It never decides which model runs (see section 2).

| | How | Status |
|---|---|---|
| **Paste a key** | The user creates a key on openrouter.ai/keys and pastes it into Settings › Connection | Built (Settings › Connection, stored in `chrome.storage.local`) |
| **Connect with OpenRouter** | OpenRouter's sign-in flow ("OAuth PKCE") creates a key for Cinnabar | Built, needs a live test (`src/options/oauth.ts`) |

### Connect with OpenRouter (OAuth PKCE)

Checked against OpenRouter's docs on 25 Nov 2026: <https://openrouter.ai/docs/use-cases/oauth-pkce>.

1. Cinnabar makes a random secret (`code_verifier`, 32 random bytes, base64url) and its SHA-256 hash,
   base64url-encoded (`code_challenge`). New secret every time.
2. Cinnabar opens:

   ```
   https://openrouter.ai/auth?callback_url=<CALLBACK>&code_challenge=<HASH>&code_challenge_method=S256
     &key_label=Cinnabar&limit=5&expiration=90-days&state=<RANDOM>
   ```

   - `key_label`, `limit` (USD, e.g. `5` or `12.50`) and `expiration` (`1-hour`, `1-day`, `7-days`,
     `30-days`, `90-days`, `180-days`, `1-year`, `never`) only pre-fill the form; the user can change them.
     Defaults if left out: no limit, no expiry.
   - `state` comes back unchanged on the callback; check it (CSRF protection).
3. The user signs in on OpenRouter and approves. OpenRouter redirects to `CALLBACK?code=...&state=...`.
   The code is single use and expires after 10 minutes.
4. Cinnabar exchanges it:

   ```
   POST https://openrouter.ai/api/v1/auth/keys
   Content-Type: application/json
   { "code": "<code>", "code_verifier": "<secret from step 1>", "code_challenge_method": "S256" }
   → { "key": "sk-or-..." }
   ```

   Errors: 400 wrong `code_challenge_method`; 403 "Invalid code or code_verifier"; 403 "Authorization
   code expired"; 405 not POST over HTTPS.
5. From here it is the normal API: the same chat-completions calls with `Authorization: Bearer <key>`.

### Chrome extension specifics (to test before building)

- **Callback address.** The usual extension route is `chrome.identity.launchWebAuthFlow`, which returns to
  `https://<extension-id>.chromiumapp.org/`. OpenRouter's docs don't mention extensions and list no
  callback allowlist, so this probably works, but it is untested. Needs the `identity` permission.
- **Fallback: headless mode.** Leave out `callback_url`; OpenRouter shows the code on its page and the user
  pastes it into Cinnabar. Still better than finding a key by hand, because the key gets a label, limit
  and expiry.
- **Storing the key.** OpenRouter advises against keeping keys in browser storage. Today the pasted key is
  in `chrome.storage.local` (not readable by web pages, but readable by anyone with access to the browser
  profile). Decide whether that is acceptable before Connect ships.

UI decision (Settings › Connection, BYOK): "Connect with OpenRouter" is the main action, "Or paste a key"
the fallback, then a status line.

## 2. Choosing the model and its backups

The model is chosen **per request**, in the request body, not by the key:

```json
{ "models": ["<main model>", "<backup 1>", "<backup 2>"], ... }
```

`buildBody` in `src/background/openrouter.ts` puts the list on the request. Before the article is sent, the
primary gets a health check of at most 7 seconds. It asks only whether the model is generating and sends no reasoning
setting, so models that always reason pass it. The article goes to the primary if that check passes, otherwise
to the fallback. If the primary passed the check and its article call still fails, the article is sent once to the
fallback. The two article calls stay sequential. The list is the chosen Effort level from `EFFORT_PLANS`
in `src/shared/config.ts`.

**Decision: Effort picks the models, and you can write your own.** Every user picks an **Effort** level (Fast,
Balanced, Thorough), and Cinnabar maps each level to a model and its backups. Settings › Connection › Models shows
two fields, Primary and Backup, with that level's first two models as grey examples. Leave them empty to use the
examples; write any OpenRouter model name to use it instead. Names are checked against OpenRouter's public
`/api/v1/models` list (no key sent); a name that isn't there falls back to the example for that slot. With a
written primary and Backup left empty, the fallback is the Effort level's default model. A backup you
write is used as written. Before the article is sent, the primary gets a health check of at most 7 seconds.
The article goes to the primary if that check passes, otherwise to the fallback. Effort still sets the reasoning. Built in
`src/shared/models.ts` and `src/background/models.ts`.

| Effort | Shown as | Main model | Backup | Reasoning |
|---|---|---|---|---|
| Fast | Instant · News and short posts | `nvidia/nemotron-3.5-super-vl` | `nvidia/nemotron-3-ultra-550b-a55b` | low |
| Balanced | Quick · Most articles | `nvidia/nemotron-3.5-super-vl` | `nvidia/nemotron-3-ultra-550b-a55b` | low |
| Thorough | Takes a while · Research and long essays | `nvidia/nemotron-3.5-super-vl` (F1 0.63, ~27 s) | `nvidia/nemotron-3-ultra-550b-a55b` | medium |

For now every level uses Nemotron; `particle-ai/particle-1` (F1 0.53, ~6 s in the bench) was taken out of the defaults.

The bench (`bench/findings.md`) measured the free (`:free`) variants on 3 articles; pick paid or free
variants per Effort level, and re-run the bench before locking the table.

### Where the map lives

- **A small JSON file** (e.g. `https://cinnabar.page/models.json`) that the extension fetches, caches and
  falls back from to a copy built into the extension. Then we can swap a model that gets slow, pricey or
  retired without shipping an extension update.
- Each entry: effort level → ordered model list, plus the reasoning settings for those models.
- "Read again more carefully" uses the next level up's list (Fast → Balanced → Thorough).

### BYOK-specific checks

- **The user's account must be able to use the models.** Free models need no credit but are rate-limited
  (the free tier allowed 50 requests a day during the bench); paid models need credit. If the main model is
  refused, the backups in the list cover it; if all are refused, show the "Couldn't finish" note.
- **Model line.** The note's result line names the model that ran (`12 highlights · 27.0 s · nemotron-3.5-super-vl`), taken
  from the response's `model` field. The Effort cards show speed and use only, no cost.
