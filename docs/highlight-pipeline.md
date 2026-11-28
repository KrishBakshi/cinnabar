# Highlight prediction pipeline

From collecting article sentences to painting CSS Custom Highlights. TextRank is a local grey preview only; the model chooses the real picks.

`k` (default density 2 = 12% of sentences) is always clamped to **5–15**. A Library cache hit skips the model call. “Read again” skips TextRank so coloured highlights stay.

```mermaid
flowchart TD
  A[findBody + extract] --> B[PageLines: text + Range]
  B --> C[TextRank top k]
  B --> D[port: highlight all lines]
  C --> E[grey cin-pending preview]
  D --> F{never-send / key / length}
  F -->|fail| X[error attention]
  F -->|ok| G[k = clamp n times density, 5 to 15]
  G --> H{Library cache?}
  H -->|hit| R[result]
  H -->|miss| I{daily limit}
  I -->|over| X
  I -->|ok| J[OpenRouter callModel]
  J --> K[validate picks]
  K --> L[spend + cachePut]
  L --> R
  R --> M[endPending]
  E -.->|cleared by| M
  M --> N[keep picks with Range]
  N --> O[CSS.highlights cin-role]
  O --> P[paint top to bottom, 60ms]
```

Active model prompt: `PROMPT_VERSION` **1.2** in `src/shared/prompt.ts` (evidence allows concrete examples; thesis is claim, takeaway is advice/action).

See also “How a read works” in [CLAUDE.md](../CLAUDE.md).
