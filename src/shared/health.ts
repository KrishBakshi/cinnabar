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
