/** Cache (the Library) and spending, private to the extension in chrome.storage.local. */
import { CONFIG } from "../shared/config";
import type { Effort, Pick, Role, Usage } from "../shared/types";
import { today } from "../shared/util";

export interface CacheEntry {
  url: string;
  title: string;
  contentHash: string;
  promptVersion: number;
  effort: Effort;
  model: string;
  /** The `models` list sent to OpenRouter. Missing on entries saved before it was recorded. */
  models?: string[];
  picks: Pick[];
  gist: string;
  usage: Usage;
  ms: number;
  created: number;
  lastUsed: number;
}

const MAX_AGE_MS = CONFIG.cacheMaxAgeDays * 24 * 3600 * 1000;
const INDEX = "cache:index"; // { key: lastUsed }, so eviction never reads every entry

async function readIndex(): Promise<Record<string, number>> {
  return ((await chrome.storage.local.get(INDEX))[INDEX] as Record<string, number> | undefined) ?? {};
}

export const cacheKey = (urlHash: string) => `cache:${urlHash}`;

/**
 * A hit only if the article text, prompt version, effort and models asked for are unchanged and the entry is not too
 * old. Entries saved before models were recorded match only the Effort level's own list (both model fields empty), so
 * writing a model in Settings never brings back an answer from the old one.
 */
export async function cacheGet(key: string, contentHash: string, promptVersion: number, effort: Effort,
  models: string[], defaultModels: boolean): Promise<CacheEntry | null> {
  const e = (await chrome.storage.local.get(key))[key] as CacheEntry | undefined;
  if (!e || Date.now() - e.created >= MAX_AGE_MS || e.contentHash !== contentHash || e.promptVersion !== promptVersion || e.effort !== effort) return null;
  if (e.models ? e.models.join("\n") !== models.join("\n") : !defaultModels) return null;
  e.lastUsed = Date.now();
  await chrome.storage.local.set({ [key]: e, [INDEX]: { ...(await readIndex()), [key]: e.lastUsed } });
  return e;
}

export async function cachePut(key: string, entry: CacheEntry): Promise<void> {
  const index = { ...(await readIndex()), [key]: entry.lastUsed };
  const keys = Object.keys(index);
  const evict = keys.sort((a, b) => index[a]! - index[b]!).slice(0, Math.max(0, keys.length - CONFIG.cacheMaxEntries));
  for (const k of evict) delete index[k];
  if (evict.length) await chrome.storage.local.remove(evict);
  await chrome.storage.local.set({ [key]: entry, [INDEX]: index });
}

export interface LibraryRow {
  key: string;
  url: string;
  title: string;
  effort: Effort;
  model: string;
  counts: Record<Role, number>;
  total: number;
  ms: number;
  cost: number;
  created: number;
}

/** Newest first. Reads every entry: fine for the Library page, never on the hot path. */
export async function library(): Promise<LibraryRow[]> {
  const keys = Object.keys(await readIndex());
  if (!keys.length) return [];
  const got = await chrome.storage.local.get(keys);
  const rows: LibraryRow[] = [];
  for (const k of keys) {
    const e = got[k] as CacheEntry | undefined;
    if (!e) continue;
    const counts = { thesis: 0, evidence: 0, reference: 0, definition: 0, takeaway: 0 };
    for (const p of e.picks) counts[p.role]++;
    rows.push({ key: k, url: e.url, title: e.title || e.url, effort: e.effort, model: e.model, counts, total: e.picks.length,
      ms: e.ms, cost: e.usage.cost, created: e.created });
  }
  return rows.sort((a, b) => b.created - a.created);
}

export async function cacheRemove(key: string): Promise<void> {
  const index = await readIndex();
  delete index[key];
  await chrome.storage.local.remove(key);
  await chrome.storage.local.set({ [INDEX]: index });
}

export async function cacheClear(): Promise<void> {
  await chrome.storage.local.remove([...Object.keys(await readIndex()), INDEX]);
}

export async function bytesInUse(): Promise<number> {
  return chrome.storage.local.getBytesInUse(null);
}

// Spending: running totals per local day and per month.

const dayKey = () => `spend:${today()}`;
const monthKey = () => `spend:${today().slice(0, 7)}`;
type Tally = { cost: number; calls: number };

export async function spent(): Promise<{ today: Tally; month: Tally }> {
  const got = await chrome.storage.local.get([dayKey(), monthKey()]);
  return { today: (got[dayKey()] as Tally) ?? { cost: 0, calls: 0 }, month: (got[monthKey()] as Tally) ?? { cost: 0, calls: 0 } };
}

export async function addSpend(cost: number): Promise<void> {
  const cur = await spent();
  await chrome.storage.local.set({
    [dayKey()]: { cost: cur.today.cost + cost, calls: cur.today.calls + 1 },
    [monthKey()]: { cost: cur.month.cost + cost, calls: cur.month.calls + 1 },
  });
}
