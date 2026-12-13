/** Settings live in chrome.storage.local under one key; missing fields fall back to these defaults. */
import { EFFORTS, ROLES, type Settings } from "./types";
import { parseSiteInput } from "./util";

export const DEFAULT_SETTINGS: Settings = {
  mode: "byok",
  when: "auto",
  autoSites: {},
  apiKey: "",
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
  for (const f of ["primaryModel", "backupModel"] as const) s[f] = typeof s[f] === "string" ? s[f].trim().slice(0, 200) : "";
  return s;
}

export async function loadSettings(): Promise<Settings> {
  return normalize((await chrome.storage.local.get(KEY))[KEY]);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = normalize({ ...(await loadSettings()), ...patch });
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export const SETTINGS_KEY = KEY;