# Prediction accuracy plan (model-call path)

Ordered fixes for highlight role quality. TextRank / grey preview is out of scope here — these items only affect OpenRouter picks.

**Prompt version:** the active `PROMPT_VERSION` is **`1.2`** in `src/shared/prompt.ts`. Further prompt edits should bump from
`1.2` (`1.3`, … or `2.0` for a major cut) so the Library cache ignores older replies.

**Done:**
- Loosen the evidence rule (illustrative examples allowed; ungrounded hypotheticals still out) — `1.1`.
- Clarify thesis vs takeaway (claim vs advice/action; prefer takeaway when both) — `1.2`.

**Deferred (low value for now):** optional source fields in the wire schema; validate first-role-wins; refill to `k`; retune density / clamps.

No open high-priority items.
