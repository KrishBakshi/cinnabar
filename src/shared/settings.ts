/**
 * Settings live in chrome.storage.local under one key; missing fields fall back to these defaults. The secrets in them
 * (`apiKey`, `cloudToken`) are stored encrypted, under `sealed`, and only exist in the clear in memory.
 */
import { applyConnectionPatch, reconcileConnection } from "./connection";
import { EFFORTS, ROLES, type Settings } from "./types";
import { parseSiteInput } from "./util";
import { finishRewrite, rewriteStorage } from "./rewrite";
import { seal, unseal, type Sealed } from "./vault";

export const DEFAULT_SETTINGS: Settings = {
  mode: "byok",
  when: "auto",
  autoSites: {},
  apiKey: "",
  cloudToken: "",
  effort: "balanced",
  primaryModel: "",
  backupModel: "",
  wantGist: true,
  density: 2,
  roles: { thesis: true, evidence: true, reference: true, definition: true, takeaway: true },
  showTab: true,
  neverSend: [],
  blockCommon: true,
  dailyLimitUsd: 0.5,
  warnAt80: true,
  shareCorrections: false,
  theme: "system",
};

const KEY = "settings";

/** Fills gaps and drops invalid values, so an old or hand-edited store never breaks the extension. */
export function normalize(raw: unknown): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === "object" ? raw : {}) } as Settings;
  if (!(EFFORTS as readonly string[]).includes(s.effort)) s.effort = DEFAULT_SETTINGS.effort;
  if (![1, 2, 3].includes(s.density)) s.density = DEFAULT_SETTINGS.density;
  if (s.mode !== "byok" && s.mode !== "cloud") s.mode = "byok";
  if (s.when !== "click" && s.when !== "auto") s.when = DEFAULT_SETTINGS.when;
  const autoIn = s.autoSites && typeof s.autoSites === "object" ? s.autoSites : {};
  s.autoSites = Object.fromEntries(Object.entries(autoIn)
    .map(([k, v]) => [typeof k === "string" ? parseSiteInput(k) : null, v] as const)
    .filter((e): e is [string, boolean] => e[0] !== null && typeof e[1] === "boolean"));
  if (!["system", "light", "dark"].includes(s.theme)) s.theme = "system";
  s.roles = { ...DEFAULT_SETTINGS.roles, ...(s.roles ?? {}) };
  for (const r of ROLES) s.roles[r] = s.roles[r] !== false;
  const neverIn = Array.isArray(s.neverSend) ? s.neverSend : [];
  s.neverSend = [...new Set(neverIn.map((x) => (typeof x === "string" ? parseSiteInput(x) : null)).filter((h): h is string => h !== null))];
  s.dailyLimitUsd = Number.isFinite(s.dailyLimitUsd) && s.dailyLimitUsd >= 0 ? s.dailyLimitUsd : DEFAULT_SETTINGS.dailyLimitUsd;
  s.apiKey = typeof s.apiKey === "string" ? s.apiKey.trim() : "";
  s.cloudToken = typeof s.cloudToken === "string" ? s.cloudToken.trim() : "";
  reconcileConnection(s);
  for (const f of ["primaryModel", "backupModel"] as const) s[f] = typeof s[f] === "string" ? s[f].trim().slice(0, 200) : "";
  return s;
}

function storedMode(raw: unknown): string | undefined {
  return raw && typeof raw === "object" ? (raw as Settings).mode : undefined;
}

const SECRETS = ["apiKey", "cloudToken"] as const;
type Secret = (typeof SECRETS)[number];
type Stored = Omit<Settings, Secret> & { sealed: Partial<Record<Secret, Sealed>> };

const readRaw = async () => (await chrome.storage.local.get(KEY))[KEY] as (Partial<Settings> & Partial<Stored>) | undefined;

/** The stored object with its secrets opened. One that can't be opened reads as empty: Cinnabar asks you to connect. */
async function open(raw: Awaited<ReturnType<typeof readRaw>>): Promise<Settings> {
  const clear: Partial<Settings> = { ...raw };
  for (const f of SECRETS) {
    const box = raw?.sealed?.[f];
    if (clear[f] || !box) continue;
    try { clear[f] = await unseal(f, box); } catch (e) { console.warn("Cinnabar: could not open a stored key", { field: f, error: (e as Error)?.name }); }
  }
  delete (clear as Partial<Stored>).sealed;
  return normalize(clear);
}

/** Never writes a secret in the clear: if sealing fails, nothing is saved. `keep` holds boxes that didn't change. */
async function write(s: Settings, keep: Stored["sealed"], hadClear = false): Promise<void> {
  const { apiKey, cloudToken, ...rest } = s;
  const secrets = { apiKey, cloudToken };
  const sealed: Stored["sealed"] = {};
  for (const f of SECRETS) {
    const box = keep[f] ?? (secrets[f] ? await seal(f, secrets[f]) : undefined);
    if (box) sealed[f] = box;
  }
  await chrome.storage.local.set({ [KEY]: { ...rest, sealed } satisfies Stored });
  if (hadClear) await rewriteStorage();
}

/** Reads and writes take turns, across the worker, Settings and the reader, so none undoes another's change. */
const locked = <T>(job: () => Promise<T>) => navigator.locks.request("cinnabar-settings", job) as Promise<T>;

/** Run when the worker starts: completes a rewrite that Chrome closing cut short. */
export const recoverSettings = () => locked(finishRewrite);

const hasClearSecret = (raw: Partial<Settings> | undefined) => SECRETS.some((f) => raw?.[f] !== undefined);

export async function loadSettings(): Promise<Settings> {
  // Waits for a rewrite in progress: for a moment, storage is empty.
  let raw = await navigator.locks.request("cinnabar-settings", { mode: "shared" }, readRaw) as Awaited<ReturnType<typeof readRaw>>;
  if (!raw) { await recoverSettings(); raw = await readRaw(); } // a new install, or a rewrite Chrome closing cut short
  const s = await open(raw);
  if (!raw || (!hasClearSecret(raw) && storedMode(raw) === s.mode)) return s;
  // A key saved by 0.1.0 is in the clear: seal it now. Also repairs a mode this build doesn't have.
  return locked(async () => {
    const now = await readRaw();
    const fixed = await open(now);
    const keep = { ...now?.sealed };
    for (const f of SECRETS) if (now?.[f]) delete keep[f]; // the clear one is newer
    await write(fixed, keep, SECRETS.some((f) => now?.[f]));
    return fixed;
  });
}

/** Give a function when the change builds on what is stored (adding to a list): it sees the latest, inside the lock. */
export async function saveSettings(patch: Partial<Settings> | ((now: Settings) => Partial<Settings>)): Promise<Settings> {
  return locked(async () => {
    const raw = await readRaw();
    const now = await open(raw);
    const changes = applyConnectionPatch(typeof patch === "function" ? patch(now) : patch);
    const next = normalize({ ...now, ...changes });
    // An untouched secret keeps its box, even one that can't be opened right now.
    const keep = { ...raw?.sealed };
    for (const f of SECRETS) if (f in changes || raw?.[f]) delete keep[f];
    await write(next, keep, SECRETS.some((f) => raw?.[f]));
    return next;
  });
}

export const SETTINGS_KEY = KEY;