/**
 * OpenRouter's public model list, used to check the names written in Settings › Connection › Models.
 * No key is sent and nothing is charged. Kept for a day in chrome.storage.local; an old copy is used if OpenRouter
 * can't be reached, and with no copy at all the names are used as written.
 */
import { CONFIG } from "../shared/config";

const URL_MODELS = "https://openrouter.ai/api/v1/models";
const KEY = "models:catalog";
const MAX_AGE_MS = 24 * 3600 * 1000;

/** `small`: models that always reason and can write little, so they get the light request (`lightBody`). */
interface Listed { ids: string[]; small?: string[] }
interface Stored extends Listed { at: number }

interface Entry { id?: unknown; canonical_slug?: unknown; reasoning?: { mandatory?: unknown } | null; top_provider?: { max_completion_tokens?: unknown } | null }

let memo: { at: number; ids: Set<string>; small: Set<string> } | null = null;
let pending: Promise<Set<string> | null> | null = null;

const names = (list: Entry[]) => list.flatMap((m) => [m.id, m.canonical_slug]).filter((x): x is string => typeof x === "string" && !!x);

export function isSmall(m: Entry): boolean {
  const most = m.top_provider?.max_completion_tokens;
  return m.reasoning?.mandatory === true && typeof most === "number" && most <= CONFIG.lightMaxTokens;
}

/** From the list `catalog()` last loaded; empty before that, when the full request goes first as usual. */
export const smallModels = (): ReadonlySet<string> => memo?.small ?? new Set();

async function fetchList(): Promise<Listed | null> {
  try {
    const res = await fetch(URL_MODELS, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: Entry[] };
    const list = j.data ?? [];
    const ids = names(list);
    return ids.length ? { ids, small: names(list.filter(isSmall)) } : null;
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
    // A copy saved before `small` existed is fetched again.
    if (!force && stored?.small && Date.now() - stored.at < MAX_AGE_MS) {
      memo = { at: stored.at, ids: new Set(stored.ids), small: new Set(stored.small) };
      return memo.ids;
    }
    const list = await fetchList();
    if (list) {
      await chrome.storage.local.set({ [KEY]: { at: Date.now(), ...list } satisfies Stored });
      memo = { at: Date.now(), ids: new Set(list.ids), small: new Set(list.small) };
      return memo.ids;
    }
    return stored ? new Set(stored.ids) : null;
  })().finally(() => { pending = null; });
  return pending;
}
