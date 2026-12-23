/**
 * The health check's request. It asks only whether the model is up, so it carries no optional setting a model could
 * refuse. Reasoning above all: many models can't turn it off, and answer 400 when asked to.
 */
export const probeBody = (model: string, maxTokens: number) => ({
  models: [model],
  messages: [{ role: "user", content: "Reply with the word ok." }],
  max_tokens: maxTokens,
});

/**
 * Whether a 200 shows the model working. A model that reasons first can spend the whole tiny budget thinking and
 * leave no answer: it was generating, so it is up. Waiting for its answer would only cost time and tokens.
 */
export function modelIsUp(r: { content: string; finish?: string | null; reasoningTokens: number }): boolean {
  if (r.finish === "error") return false;
  return Boolean(r.content.trim()) || r.finish === "length" || r.reasoningTokens > 0;
}

/**
 * A 400 or 422 means the check itself was refused, not that the model is down. The model gets the article, and the
 * fallback still takes over if that fails too.
 */
export const checkWasRefused = (status: number): boolean => status === 400 || status === 422;

/**
 * Whether a primary health check is good enough to send the article to the primary.
 * The check has to succeed, and it has to finish within the limit. A slow success is treated as down.
 */
export function healthPassed(ok: boolean, ms: number, maxMs: number): boolean {
  return ok && ms >= 0 && ms <= maxMs;
}

/** The model that gets the article: the primary when its health check passed, otherwise the fallback. */
export function modelAfterHealth(primary: string, fallback: string | undefined, healthy: boolean): string {
  return healthy || !fallback ? primary : fallback;
}
