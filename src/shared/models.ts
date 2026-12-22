/**
 * Which models read an article. Settings › Connection › Models has two fields, Primary and Backup. A field left empty
 * uses the example shown in grey, which is the Effort level's own pick (EFFORT_PLANS). A name that isn't on OpenRouter
 * falls back to the example too, so a typo never stops Cinnabar. Pure functions: the catalog is passed in.
 */
import { EFFORT_PLANS } from "./config";
import type { Effort } from "./types";

export type Slot = "primary" | "backup";

/** The examples for an Effort level: its main model and its first backup. */
export const exampleModels = (effort: Effort): Record<Slot, string> => {
  const m = EFFORT_PLANS[effort].models;
  return { primary: m[0]!, backup: m[1] ?? m[0]! };
};

/**
 * OpenRouter writes models as provider/model, with an optional :variant (free, nitro, ...). A leading ~ marks an
 * alias that follows a family's latest model (~z-ai/glm-latest:free).
 */
export const looksLikeModel = (name: string) => /^~?[a-z0-9][\w.-]*\/[\w.:-]+$/i.test(name.trim());

/**
 * Whether OpenRouter's answering `model` is the one asked for. It reports the resolved model, without :free and,
 * for a ~ alias, under the family's current name (~z-ai/glm-latest answers as z-ai/glm-...), so compare the provider
 * and, for plain names, the model.
 */
export function sameModel(answered: string, asked: string): boolean {
  const base = (m: string) => m.trim().toLowerCase().replace(/^~/, "").replace(/:[\w-]+$/, "");
  const a = base(answered), q = base(asked);
  if (asked.trim().startsWith("~")) return a.split("/")[0] === q.split("/")[0];
  return a === q || a.startsWith(`${q}-`);
}

/** Suffixes OpenRouter accepts on any model that its list doesn't spell out. */
const ROUTING_SUFFIX = /:(nitro|floor|online|exacto|thinking|extended)$/i;

export type Check = "empty" | "malformed" | "unknown" | "found" | "missing";

/** What a written name is: `unknown` when the catalog couldn't be read (then the name is used as written). */
export function checkModel(name: string, catalog: ReadonlySet<string> | null): Check {
  const n = name.trim();
  if (!n) return "empty";
  if (!looksLikeModel(n)) return "malformed";
  if (!catalog) return "unknown";
  return catalog.has(n) || catalog.has(n.replace(ROUTING_SUFFIX, "")) ? "found" : "missing";
}

/**
 * True when a name you wrote is absent from a catalog we did load. The worker refetches once in that case: the list
 * is kept for a day, and a `~` alias added since then would otherwise be swapped for the example before OpenRouter
 * ever sees it. A catalog of `null` (never fetched) is not stale — the name is tried as written.
 */
export function catalogIsStale(written: Record<Slot, string>, catalog: ReadonlySet<string> | null): boolean {
  return (["primary", "backup"] as const).some((slot) => {
    const name = written[slot].trim();
    return Boolean(name) && checkModel(name, catalog) === "missing";
  });
}

/** The model a slot actually uses: yours if it's usable, else the example. */
export function modelFor(slot: Slot, written: string, effort: Effort, catalog: ReadonlySet<string> | null): string {
  const c = checkModel(written, catalog);
  return c === "found" || c === "unknown" ? written.trim() : exampleModels(effort)[slot];
}

/**
 * The fallback kept behind a written primary. The Effort list's first model is the default fallback;
 * the second is used only when the primary is already that first model.
 */
export function defaultFallback(effort: Effort, primary: string): string {
  const models = EFFORT_PLANS[effort].models;
  return models.find((m) => m !== primary) ?? models[0]!;
}

/**
 * The models for one read, primary first. With both fields empty it's the Effort level's whole list.
 * A written primary with Backup left empty falls back to the Effort default. A backup you wrote is used as written.
 */
export function modelList(effort: Effort, written: Record<Slot, string>, catalog: ReadonlySet<string> | null): string[] {
  if (!written.primary.trim() && !written.backup.trim()) return [...EFFORT_PLANS[effort].models];
  const primary = modelFor("primary", written.primary, effort, catalog);
  const backupName = written.backup.trim();
  const backupCheck = checkModel(backupName, catalog);
  const backup = backupCheck === "found" || backupCheck === "unknown" ? backupName : defaultFallback(effort, primary);
  return [...new Set([primary, backup])];
}
