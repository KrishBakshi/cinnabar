/**
 * OpenRouter's public model list, used to check the names written in Settings › Connection › Models.
 * No key is sent and nothing is charged. Kept for a day in chrome.storage.local; an old copy is used if OpenRouter
 * can't be reached, and with no copy at all the names are used as written.
 */
const URL_MODELS = "https://openrouter.ai/api/v1/models";
const KEY = "models:catalog";
const MAX_AGE_MS = 24 * 3600 * 1000;

interface Stored { at: number; ids: string[] }

let memo: { at: number; ids: Set<string> } | null = null;
let pending: Promise<Set<string> | null> | null = null;

async function fetchIds(): Promise<string[] | null> {
  try {
    const res = await fetch(URL_MODELS, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: { id?: unknown; canonical_slug?: unknown }[] };
    const ids = (j.data ?? []).flatMap((m) => [m.id, m.canonical_slug]).filter((x): x is string => typeof x === "string" && !!x);
    return ids.length ? ids : null;
  } catch {
    return null;
  }
}

/** The set of model names on OpenRouter, or null if it has never been reachable. */
export async function catalog(force = false): Promise<Set<string> | null> {
  if (!force && memo && Date.now() - memo.at < MAX_AGE_MS) return memo.ids;
  if (pending) return pending;
  pending = (async () => {
    const stored = (await chrome.storage.local.get(KEY))[KEY] as Stored | undefined;
    if (!force && stored && Date.now() - stored.at < MAX_AGE_MS) {
      memo = { at: stored.at, ids: new Set(stored.ids) };
      return memo.ids;
    }
    const ids = await fetchIds();
    if (ids) {
      await chrome.storage.local.set({ [KEY]: { at: Date.now(), ids } satisfies Stored });
      memo = { at: Date.now(), ids: new Set(ids) };
      return memo.ids;
    }
    return stored ? new Set(stored.ids) : null;
  })().finally(() => { pending = null; });
  return pending;
}
