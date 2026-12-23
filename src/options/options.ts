/**
 * Settings page: General · Connection · Data & privacy · Usage & billing · Library · About.
 * Every control saves as it changes. The section comes from the URL hash (#general, #connection, ...).
 */
import { bytesInUse, cacheClear, cacheRemove, library, spent, type LibraryRow } from "../background/store";
import { catalog } from "../background/models";
import { testKey } from "../background/openrouter";
import { checkModel, exampleModels, type Check, type Slot } from "../shared/models";
import { CONFIG, EFFORT_PLANS } from "../shared/config";
import { loadSettings, saveSettings } from "../shared/settings";
import { EFFORTS, ROLES, type Effort, type Role, type Settings, type Theme } from "../shared/types";
import { connectOpenRouter } from "./oauth";
import { keyLabel, keyText, MARK_KEYS, REMOVE_KEYS } from "../shared/keys";
import { parseSiteInput } from "../shared/util";

const SITE_INPUT_ERR = "Enter a domain like example.com or news.example.com.";

type Section = "general" | "connection" | "privacy" | "billing" | "library" | "about";
const SECTIONS: { id: Section; name: string; title: string; sub: string; tabs: string[] }[] = [
  { id: "general", name: "General", title: "General", sub: "How and when highlights appear on a page.", tabs: ["Highlighting", "Highlight types", "Shortcut"] },
  { id: "connection", name: "Connection", title: "Connection", sub: "Who pays, which models read your articles, and how carefully.", tabs: ["OpenRouter", "Models", "Effort"] },
  { id: "privacy", name: "Data & privacy", title: "Data & privacy", sub: "What leaves your browser, what gets read by itself, and where nothing is ever sent.", tabs: ["What’s sent", "Never send", "Protection", "Automatic"] },
  { id: "billing", name: "Usage & billing", title: "Usage & billing", sub: "What your own OpenRouter key has spent, and the limit you set.", tabs: ["Spending", "Daily limit"] },
  { id: "library", name: "Library", title: "Library", sub: "Every article Cinnabar has read for you. Reopening one costs nothing.", tabs: [] },
  { id: "about", name: "About", title: "About", sub: "Cinnabar marks the lines that matter.", tabs: [] },
];
const NUMS = ["I", "II", "III", "IV", "V", "VI"];
/** Data & privacy tabs whose site list uses the shared list-scroll layout (add form on top, list scrolls below). */
const PRIVACY_NEVER_TAB = 1;
const PRIVACY_AUTO_TAB = 3;
const PRIVACY_LIST_TABS = [PRIVACY_NEVER_TAB, PRIVACY_AUTO_TAB] as const;
const ROLE_INFO: Record<Role, [string, string]> = {
  thesis: ["Thesis", "A key claim that carries the argument"], evidence: ["Evidence", "A result that backs a claim"],
  reference: ["Reference", "A cited study, report or source"], definition: ["Definition", "A term the author relies on"],
  takeaway: ["Takeaway", "Something to act on"],
};
const ICON = {
  system: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', out: '<path d="M7 17L17 7M9 7h8v8"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3M14 9l2 2"/>',
};
const svg = (d: string, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const money = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;

let s: Settings;
let section: Section = "general";
const tabFor: Partial<Record<Section, number>> = {};
let themeOpen = false;
let keyStatus: { kind: "idle" | "checking" | "ok" | "bad"; text: string } = { kind: "idle", text: "" };
let query = "";
/** Shown under the Never send or Automatic site field after a rejected add. */
let siteInputError: { field: "site" | "autosite"; message: string } | null = null;
/** Library article whose × was pressed: a centred dialog asks before anything is removed. */
let confirmForget: { key: string } | null = null;
/** Clear all was pressed: same centred dialog pattern before the Library is wiped. */
let confirmClearAll = false;
/** Automatic × pressed: confirm before the site is dropped from autoSites. */
let confirmUnsite: string | null = null;
/** Used to restore pane and table scroll positions across re-renders within one section. */
let renderedSection: Section | null = null;
/** Name checks for the model fields: what was checked and what OpenRouter's list said. */
const checks: Record<Slot, { name: string; result: Check | "checking" }> = { primary: { name: "", result: "empty" }, backup: { name: "", result: "empty" } };
const checkTimers: Partial<Record<Slot, number>> = {};
let savedTimer = 0;

const app = document.getElementById("app")!;

function applyTheme(t: Theme) { document.documentElement.dataset.theme = t; }

function flashSaved() {
  const el = document.getElementById("saved");
  if (!el) return;
  el.classList.add("on");
  clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => el.classList.remove("on"), 1500);
}

async function update(patch: Partial<Settings>, rerender = true) {
  s = await saveSettings(patch);
  if (patch.theme) applyTheme(s.theme);
  if (rerender) await render();
  flashSaved();
}

// ---- pieces ------------------------------------------------------------------------------------------------------

/** `stack`: a field with notes under it, top-aligned in a fixed-width column. */
const row = (title: string, hint: string, ctl: string, id?: string, stack = false) =>
  `<div class="row${stack ? " top" : ""}"><div class="text">${id ? `<label for="${id}">${title}</label>` : `<span>${title}</span>`}${hint ? `<span class="small">${hint}</span>` : ""}</div><div class="ctl${stack ? " stack" : ""}">${ctl}</div></div>`;
/** Copy shown only inside a scroll list when there are no rows yet (intro text stays above the add form). */
const listEmpty = (text: string) => `<p class="empty">${text}</p>`;
/** Fixed chrome above; this region scrolls (Library table, Never send, Automatic sites). */
const listScroll = (inner: string, extraClass = "") =>
  `<div class="list-scroll${extraClass ? ` ${extraClass}` : ""}">${inner}</div>`;

const siteField = (id: "site" | "autosite", placeholder: string, label: string) => {
  const bad = siteInputError?.field === id;
  return `<input id="${id}" type="text" placeholder="${placeholder}" aria-label="${label}"${bad ? ` class="bad" aria-invalid="true" aria-describedby="${id}-err"` : ""}>`;
};

/** Site add row: controls stay on one line; validation text sits below so buttons do not jump. */
const siteForm = (kind: "block" | "auto", row: string) => {
  const id = kind === "block" ? "site" : "autosite";
  const err = siteInputError?.field === id ? siteInputError.message : "";
  return `<div class="site-form">
    <form data-form="${kind}" class="site-form-row">${row}</form>
    <p id="${id}-err" class="site-form-err" role="alert"${err ? "" : " hidden"}>${err ? esc(err) : ""}</p>
  </div>`;
};

/** Whether the main column locks height and only .list-scroll moves (not the whole settings page). */
function fillLayout(): { main: boolean; scrollSel: string | null } {
  const privacyTab = tabFor.privacy ?? 0;
  if (section === "library" || (section === "privacy" && PRIVACY_LIST_TABS.includes(privacyTab as (typeof PRIVACY_LIST_TABS)[number]))) {
    return { main: true, scrollSel: ".list-scroll" };
  }
  return { main: false, scrollSel: null };
}
const toggle = (key: string, on: boolean, label: string, disabled = false) =>
  `<button type="button" class="switch" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-toggle="${key}"${disabled ? " disabled" : ""}></button>`;
const keys = (ks: string[]) => `<span role="img" aria-label="${keyLabel(ks)}" style="display:inline-flex;gap:6px">${ks.map((k) => `<kbd aria-hidden="true">${k}</kbd>`).join("")}</span>`;

async function sidebar(): Promise<string> {
  const sp = await spent();
  const pct = s.dailyLimitUsd > 0 ? Math.min(100, Math.round((sp.today.cost / s.dailyLimitUsd) * 100)) : 0;
  const themeItem = (t: Theme, label: string) => `<button type="button" role="menuitemradio" aria-checked="${s.theme === t}" data-theme-pick="${t}">
    <span class="ck">${s.theme === t ? svg(ICON.check, 14) : ""}</span><span class="muted" style="display:inline-flex">${svg(ICON[t], 15)}</span><span>${label}</span></button>`;
  return `<aside class="side">
    <div class="brand"><b>Cinnabar</b><i aria-hidden="true"></i>
      <div class="theme"><button type="button" class="icon-btn" data-act="theme" aria-haspopup="menu" aria-expanded="${themeOpen}" aria-label="Theme: ${s.theme}" title="Theme">${svg(ICON[s.theme], 17)}</button>
        <div class="menu" role="menu" aria-label="Theme"${themeOpen ? "" : " hidden"}>${themeItem("system", "System")}${themeItem("light", "Light")}${themeItem("dark", "Dark")}</div></div></div>
    <nav aria-label="Settings">${SECTIONS.map((x, i) => `<a href="#${x.id}"${x.id === section ? ' aria-current="page"' : ""}><span class="num">${NUMS[i]}</span><span class="name">${x.name}</span></a>`).join("")}</nav>
    <div class="grow"></div>
    <div class="meter"><div style="display:flex;gap:8px;align-items:baseline"><span class="mono" style="font-weight:500;font-size:15px">${money(sp.today.cost)}</span><span class="small">of ${money(s.dailyLimitUsd)} today</span></div>
      <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Spent today"><span style="width:${pct}%"></span></div>
      <p class="small">v${chrome.runtime.getManifest().version} · saves as you go</p></div></aside>`;
}

function tabs(sec: Section, names: string[], panels: string[], fillTabs?: readonly number[]): string {
  const cur = tabFor[sec] ?? 0;
  const stackFill = fillTabs?.includes(cur) ?? false;
  return `<div class="tab-stack${stackFill ? " tab-stack-fill" : ""}" style="display:flex;flex-direction:column;gap:16px"><div role="tablist" aria-label="Sections">${names.map((n, i) =>
    `<button type="button" role="tab" id="tab-${i}" aria-controls="panel-${i}" aria-selected="${i === cur}" data-tab="${i}">${n}</button>`).join("")}</div>
    <div role="tabpanel" id="panel-${cur}" class="${stackFill ? "tabpanel-fill" : ""}" aria-labelledby="tab-${cur}">${panels[cur] ?? ""}</div></div>`;
}

// ---- sections ----------------------------------------------------------------------------------------------------

function general(): string {
  const d = ["Fewer", "Balanced", "More"];
  const hl = row("How much to highlight", `About ${Math.round(2000 / 22 * CONFIG.density[s.density])} highlights on a 2,000-word article.`,
      `<div style="display:flex;flex-direction:column;gap:6px;width:240px"><input id="density" type="range" min="1" max="3" step="1" value="${s.density}" aria-valuetext="${d[s.density - 1]}">
       <div style="display:flex;justify-content:space-between" class="small"><span>Fewer</span><span>Balanced</span><span>More</span></div></div>`, "density")
    + row("Two-sentence gist", "A short summary at the top of the margin note.", toggle("wantGist", s.wantGist, "Two-sentence gist"))
    + row("Show the tab on articles", `A glass tab on article pages, after Cinnabar reads one by itself or you press ${keyText(MARK_KEYS())}. Automatic reading lives in Data &amp; privacy.`, toggle("showTab", s.showTab, "Show the tab on articles"));
  const types = ROLES.map((r) => row(`<span style="display:inline-flex;align-items:center;gap:12px"><span style="padding:1px 7px;background:var(--f-${r});font:400 17px/1.35 Newsreader,Georgia,serif">Aa</span>${ROLE_INFO[r][0]}</span>`,
    ROLE_INFO[r][1], toggle(`role:${r}`, s.roles[r], `${ROLE_INFO[r][0]} highlights`))).join("");
  const sc = row("Mark this article, or open and close the note", "Esc folds the note back into the tab.", keys(MARK_KEYS()))
    + row("Remove Cinnabar from this page", `Highlights and the tab go away until you press ${keyText(MARK_KEYS())} again.`, keys(REMOVE_KEYS()))
    + row("Change the shortcuts", "In Chrome’s shortcut settings.", `<button type="button" class="btn quiet" data-act="shortcuts">Change ${svg(ICON.out, 14)}</button>`);
  return tabs("general", SECTIONS[0]!.tabs, [hl, types, sc]);
}

function connection(): string {
  const modeCard = (title: string, badge: string, desc: string, current: boolean, icon: string, disabled: boolean) =>
    `<button type="button" class="card" aria-current="${current}"${disabled ? " disabled" : ""}>
      <span class="top"><span class="grow"><span style="display:inline-flex;align-items:center;gap:10px"><span style="display:inline-flex;color:${current ? "var(--acc)" : "var(--muted)"}">${svg(icon, 18)}</span>
      <span class="serif" style="font-size:17px">${title}</span></span><span class="badge">${badge}</span><span class="small">${desc}</span></span><span class="dot"></span></span></button>`;
  const cloudOff = !CONFIG.cloudEnabled;
  const modes = `<div class="cards">${modeCard("Cinnabar Cloud", cloudOff ? "Coming soon" : "Cloud", "We run the models for you. Sign in, nothing to set up.", s.mode === "cloud", ICON.cloud, cloudOff)}
    ${modeCard("Your OpenRouter key", "BYOK", "Use your own OpenRouter account. Your key is stored encrypted in this browser and sent only to OpenRouter.", s.mode === "byok", ICON.key, false)}</div>`;
  const st = keyStatus.kind === "idle"
    ? (s.apiKey ? `<span class="status"><i></i>Key saved · not checked yet</span>` : `<span class="status"><i></i>No key yet</span>`)
    : `<span class="status ${keyStatus.kind === "ok" ? "ok" : keyStatus.kind === "bad" ? "bad" : ""}"><i></i>${esc(keyStatus.text)}</span>`;
  const masked = s.apiKey ? `${s.apiKey.slice(0, 6)}••••••••${s.apiKey.slice(-4)}` : "";
  const or = row("Connect your account", "Sign in on openrouter.ai. It creates a key just for Cinnabar, so there’s nothing to copy.",
      `<button type="button" class="btn primary" data-act="connect">Connect with OpenRouter ${svg(ICON.out, 15)}</button>`)
    + row("Or paste a key", "Already have one? Paste it here. Stored only in this browser.",
      `<div class="pair"><input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="${masked || "sk-or-v1-…"}" aria-label="OpenRouter key">
       <button type="button" class="btn" data-act="save-key">Save</button></div>
       <span class="small">Get one at <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>.</span>`, "key", true)
    + row("Status", "Checked when you connect or paste a key.", st + (s.apiKey ? `<button type="button" class="btn quiet" data-act="test-key">Check again</button><button type="button" class="btn quiet" data-act="forget-key">Remove key</button>` : ""));
  const models = `<div class="note-box" style="margin:4px 0 8px;padding:14px 18px"><span class="muted" style="display:inline-flex;padding-top:1px">${svg(ICON.info, 16)}</span>
      <p class="small" style="color:var(--ink)">Write any model on OpenRouter, the way OpenRouter names it: <span class="mono">provider/model</span>. Leave a field empty and Cinnabar uses the example shown in grey. The examples follow your Effort level and we keep them current.</p></div>`
    + modelRow("primary", "Primary model", "Reads every article.")
    + modelRow("backup", "Backup model", "Used only when the primary is busy or fails.")
    + `<p class="small" style="padding:16px 0 0;border-top:1px solid var(--hair)">Names are checked against OpenRouter’s public model list as you type. Your key isn’t used and nothing is charged.</p>`;
  const effort = `<p class="small" style="padding-top:4px">How much care goes into each article. You can also change it from the margin note.</p>
    <div class="cards" role="radiogroup" aria-label="Effort">${EFFORTS.map((e) => {
      const p = EFFORT_PLANS[e];
      return `<button type="button" class="card" role="radio" aria-checked="${s.effort === e}" data-effort="${e}">
        <span style="display:flex;align-items:center;gap:10px;padding-bottom:6px"><span class="dot"></span><span class="serif" style="font-size:17px">${p.label}</span></span>
        <span style="font-weight:500">${p.speed}</span><span class="small">${p.use}</span></button>`;
    }).join("")}</div>`;
  return modes + tabs("connection", SECTIONS[1]!.tabs, [or, models, effort]);
}

const FIELD: Record<Slot, "primaryModel" | "backupModel"> = { primary: "primaryModel", backup: "backupModel" };

function modelRow(slot: Slot, title: string, hint: string): string {
  const value = s[FIELD[slot]];
  return row(title, hint, `<span class="field"><input id="${slot}" type="text" class="model${noteState(slot) === "bad" ? " bad" : ""}" value="${esc(value)}"
      placeholder="${esc(exampleModels(s.effort)[slot])}" spellcheck="false" autocomplete="off" aria-describedby="${slot}-note">
      <button type="button" class="clear" data-clear="${slot}" aria-label="Clear and use the example"${value ? "" : " hidden"}>${svg(ICON.x, 14)}</button></span>
    <span id="${slot}-note" class="notes" aria-live="polite">${modelNote(slot)}</span>`, slot, true);
}

function noteState(slot: Slot): "example" | "checking" | "ok" | "bad" | "plain" {
  const v = s[FIELD[slot]];
  if (!v) return "example";
  const c = checks[slot];
  if (c.name !== v || c.result === "checking") return "checking";
  return c.result === "found" ? "ok" : c.result === "missing" || c.result === "malformed" ? "bad" : "plain";
}

function modelNote(slot: Slot): string {
  const ex = exampleModels(s.effort)[slot];
  const line = (kind: "ok" | "bad" | "", mark: string, text: string) =>
    `<span class="check ${kind}">${mark ? `<b>${mark}</b>` : ""}<span>${text}</span></span>`;
  const until = line("", "", `Until it’s fixed, Cinnabar uses the example ${slot}.`);
  switch (noteState(slot)) {
    case "example": return line("", "", `Example.${ex.endsWith(":free") ? " Free on OpenRouter." : ""} Leave it empty to use it.`);
    case "checking": return line("", "", "Checking OpenRouter…");
    case "ok": return line("ok", "✓", "Found on OpenRouter");
    case "plain": return line("", "", "Couldn’t reach OpenRouter to check this name. Cinnabar will try it as written.");
    case "bad": return (checks[slot].result === "malformed"
      ? line("bad", "!", "Write it as provider/model, the way OpenRouter names it.")
      : line("bad", "!", "Not found on OpenRouter. Check the spelling.")) + until;
  }
}

/** Shows the field's note and border without redrawing the page, so typing keeps its place. */
function paintModel(slot: Slot) {
  const input = document.getElementById(slot) as HTMLInputElement | null;
  if (!input) return;
  input.classList.toggle("bad", noteState(slot) === "bad");
  input.parentElement?.querySelector<HTMLElement>(".clear")?.toggleAttribute("hidden", !input.value);
  const note = document.getElementById(`${slot}-note`);
  if (note) note.innerHTML = modelNote(slot);
}

async function runCheck(slot: Slot) {
  const name = s[FIELD[slot]];
  if (!name) { checks[slot] = { name, result: "empty" }; return paintModel(slot); }
  checks[slot] = { name, result: "checking" }; paintModel(slot);
  let result = checkModel(name, await catalog());
  if (result === "missing") result = checkModel(name, await catalog(true)); // a model added since the list was saved
  if (s[FIELD[slot]] !== name) return; // typed on meanwhile
  checks[slot] = { name, result };
  paintModel(slot);
}

function checkSoon(slot: Slot) {
  clearTimeout(checkTimers[slot]);
  checks[slot] = { name: s[FIELD[slot]], result: "checking" };
  paintModel(slot);
  checkTimers[slot] = window.setTimeout(() => void runCheck(slot), 400);
}

function privacy(): string {
  const sent = `<div class="note-box"><span style="color:var(--acc);display:inline-flex;padding-top:2px">${svg(ICON.lock, 18)}</span>
      <div style="display:flex;flex-direction:column;gap:4px"><span class="serif" style="font-size:17px">What leaves your browser</span>
      <p class="small">Only the article’s sentences, its title and address: when you press the button, or by itself on sites you allowed in Automatic. Never cookies, forms, passwords or the page’s HTML. Your key goes only to OpenRouter, never to the pages you read.</p></div></div>`
    + row("Where it goes", "Your own key: OpenRouter and the model provider behind the Effort level you chose.", "")
    + row("Saved articles", "Your Library is stored only in this browser.", `<a class="btn quiet" href="#library">Library</a>`)
    + row("Share corrections", "When you hide or fix a highlight, send it anonymously to improve the presets.", toggle("shareCorrections", s.shareCorrections, "Share corrections"));
  const neverHosts = [...s.neverSend].sort((a, b) => a.localeCompare(b));
  const neverChips = neverHosts.map((h) => `<span class="chip">${esc(h)}<button type="button" aria-label="Remove ${esc(h)}" data-unblock="${esc(h)}">${svg(ICON.x, 14)}</button></span>`).join("");
  const neverList = neverHosts.length ? `<div class="chips">${neverChips}</div>` : listEmpty("No sites yet.");
  const never = `<p class="small" style="padding-top:4px">Pages on these sites are never sent anywhere, by hand or automatically. Subdomains are included.</p>
    ${siteForm("block", `${siteField("site", "Add a site, e.g. mybank.com", "Add a site")}<button class="btn" type="submit">Add</button><span class="small">or use “Don’t show on this site” in the note</span>`)}
    ${listScroll(neverList)}`;
  const prot = row("Block common private sites", `Email, messaging, documents and payments: ${CONFIG.commonPrivate.slice(0, 4).join(", ")} and more.`, toggle("blockCommon", s.blockCommon, "Block common private sites"))
    + row("Run in incognito windows", "Off unless you allow it in Chrome’s extension settings.", `<button type="button" class="btn quiet" data-act="ext-page">Chrome settings ${svg(ICON.out, 14)}</button>`);
  const sites = Object.entries(s.autoSites).sort(([a], [b]) => a.localeCompare(b));
  const siteRows = sites.map(([h, ok]) => row(esc(h), "", `<span class="badge${ok ? " ok" : ""}">${ok ? "Allowed" : "Not allowed"}</span>
      <button type="button" class="btn quiet" aria-label="Remove ${esc(h)}" data-unsite="${esc(h)}">${svg(ICON.x, 14)}</button>`)).join("")
      || listEmpty("No sites yet. Cinnabar will ask the first time it can highlight one.");
  const auto = row("Highlight automatically", `Cinnabar highlights articles, papers and reports by itself when it’s sure they’re worth reading. Everything else waits for ${keyText(MARK_KEYS())}.`,
      toggle("auto", s.when === "auto", "Highlight automatically"))
    + `<h2 class="label" style="padding-top:20px">Sites allowed for automatic</h2>
    <p class="small" style="padding:4px 0 0">The list grows as you read: the first time Cinnabar would highlight a new site by itself, it asks once, and your answer lands here. Sites on Never send are never read.</p>
    ${siteForm("auto", `${siteField("autosite", "Add a site, e.g. aeon.co", "Add a site for Automatic")}<button class="btn" type="submit" data-allow="1">Allow</button><button class="btn" type="submit" data-allow="0">Don’t allow</button>`)}
    ${listScroll(siteRows)}`;
  return tabs("privacy", SECTIONS[2]!.tabs, [sent, never, prot, auto], PRIVACY_LIST_TABS);
}

async function billing(): Promise<string> {
  const sp = await spent();
  const pct = s.dailyLimitUsd > 0 ? Math.min(100, Math.round((sp.today.cost / s.dailyLimitUsd) * 100)) : 0;
  const spending = `<div class="hero"><div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:10px"><span class="mono" style="font-size:30px;font-weight:500">${money(sp.today.cost)}</span>
      <span class="muted">spent today · ${sp.today.calls} article${sp.today.calls === 1 ? "" : "s"} · resets at midnight</span></div>
      <div class="bar" style="height:8px"><span style="height:8px;width:${pct}%"></span></div></div>`
    + row("This month", "Paid to OpenRouter, not to Cinnabar.", `<span class="mono" style="font-weight:500">${money(sp.month.cost)}</span>`)
    + row("OpenRouter credit", "Top up on openrouter.ai.", `<a class="btn quiet" href="https://openrouter.ai/settings/credits" target="_blank" rel="noopener">Open OpenRouter ${svg(ICON.out, 14)}</a>`);
  const limit = row("Daily limit", "At the limit, Cinnabar pauses until midnight. Nothing more is charged.",
      `<div class="stepper"><button type="button" aria-label="Lower the limit" data-step="-0.25">−</button><output aria-label="Daily limit">${money(s.dailyLimitUsd)}</output><button type="button" aria-label="Raise the limit" data-step="0.25">+</button></div>`)
    + row("Warn me at 80%", "A note in the margin when you’re close.", toggle("warnAt80", s.warnAt80, "Warn me at 80%"));
  return tabs("billing", SECTIONS[3]!.tabs, [spending, limit]);
}

/** Title link in the Library table: the outbound icon sits on the last line with the text (see `.tail` in options.html). */
function titleWithIcon(title: string): string {
  const t = title.trim();
  const cut = Math.max(t.search(/\S+$/), t.length - 12, 0);
  return `${esc(t.slice(0, cut))}<span class="tail">${esc(t.slice(cut))}<span class="out">${svg(ICON.out, 14)}</span></span>`;
}

async function libraryView(): Promise<string> {
  const rows = await library();
  const bytes = await bytesInUse();
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => r.title.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)) : rows;
  const when = (t: number) => {
    const d = Math.floor((Date.now() - t) / 86400000);
    return d === 0 ? "Today" : d === 1 ? "Yesterday" : new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  const host = (u: string) => { try { return new URL(u).hostname; } catch { return u; } };
  const body = shown.map((r) => `<tr><td><a class="title" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(host(r.url))}">${titleWithIcon(r.title)}</a></td>
      <td class="mono">${r.total}</td><td class="opt">${EFFORT_PLANS[r.effort].label}</td>
      <td class="mono opt">${(r.ms / 1000).toFixed(1)} s</td><td class="small opt2">${when(r.created)}</td><td class="mono" style="text-align:right">${money(r.cost)}</td>
      <td style="text-align:right"><button type="button" class="btn quiet" aria-label="Remove from library" data-forget="${esc(r.key)}">${svg(ICON.x, 14)}</button></td></tr>`).join("");
  return `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px">
      <input id="q" type="search" placeholder="Search titles and addresses" aria-label="Search the library" value="${esc(query)}">
      <span style="flex:1"></span><span class="small mono">${rows.length} article${rows.length === 1 ? "" : "s"} · ${Math.round(bytes / 1024)} KB · kept ${CONFIG.cacheMaxAgeDays} days</span>
      <button type="button" class="btn" data-act="export"${rows.length ? "" : " disabled"}>Export Markdown</button>
      <button type="button" class="btn quiet danger-text" data-act="clear"${rows.length ? "" : " disabled"}>Clear all</button></div>
    ${listScroll(rows.length
      ? `<table><thead><tr><th scope="col">Article</th><th scope="col">Highlights</th><th scope="col" class="opt">Effort</th><th scope="col" class="opt">Time</th><th scope="col" class="opt2">When</th><th scope="col" style="text-align:right">Cost</th><th scope="col"><span class="sr">Remove</span></th></tr></thead><tbody>${body}</tbody></table>`
      : listEmpty(`Nothing here yet. Press ${keyText(MARK_KEYS())} on an article and it will appear here.`), "table-box")}`;
}

/** Centred confirms for destructive settings actions. Backdrop, Esc or Cancel backs out; focus starts on Cancel. */
function confirmDialog(): string {
  if (confirmForget) {
    return `<div class="dialog-back" role="presentation">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="library-confirm-title" aria-describedby="library-confirm-text">
      <h2 id="library-confirm-title" class="dialog-title">Are you sure you want to remove this read?</h2>
      <p id="library-confirm-text" class="dialog-text">Reopening it will need a new read.</p>
      <div class="dialog-actions">
        <button type="button" id="library-confirm-no" class="btn" data-forget-no>Cancel</button>
        <button type="button" class="btn danger" data-forget-yes="${esc(confirmForget.key)}">Remove</button>
      </div>
    </div>
  </div>`;
  }
  if (confirmClearAll) {
    return `<div class="dialog-back" role="presentation">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="library-confirm-title" aria-describedby="library-confirm-text">
      <h2 id="library-confirm-title" class="dialog-title">Are you sure you want to clear the library?</h2>
      <p id="library-confirm-text" class="dialog-text">Every saved read will be removed from this browser.</p>
      <div class="dialog-actions">
        <button type="button" id="library-confirm-no" class="btn" data-clear-all-no>Cancel</button>
        <button type="button" class="btn danger" data-clear-all-yes>Clear all</button>
      </div>
    </div>
  </div>`;
  }
  if (!confirmUnsite) return "";
  return `<div class="dialog-back" role="presentation">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="library-confirm-title" aria-describedby="library-confirm-text">
      <h2 id="library-confirm-title" class="dialog-title">Are you sure you want to remove this site?</h2>
      <p id="library-confirm-text" class="dialog-text">Cinnabar may ask again before reading here automatically.</p>
      <div class="dialog-actions">
        <button type="button" id="library-confirm-no" class="btn" data-unsite-no>Cancel</button>
        <button type="button" class="btn danger" data-unsite-yes="${esc(confirmUnsite)}">Remove</button>
      </div>
    </div>
  </div>`;
}

function about(): string {
  return row("Version", "", `<span class="mono">${chrome.runtime.getManifest().version}</span>`)
    + row("How it works", "Cinnabar numbers the article’s sentences, asks a model which ones matter and why, and marks them in place. It never sends the page’s HTML.", "")
    + row("Website", "", `<a class="btn quiet" href="${CONFIG.appUrl}" target="_blank" rel="noopener">cinnabar.page ${svg(ICON.out, 14)}</a>`);
}

async function render() {
  const meta = SECTIONS.find((x) => x.id === section)!;
  document.title = `${meta.title} · Cinnabar settings`;
  const content = section === "general" ? general() : section === "connection" ? connection() : section === "privacy" ? privacy()
    : section === "billing" ? await billing() : section === "library" ? await libraryView() : about();
  const focusId = (document.activeElement as HTMLElement | null)?.id;
  const openingConfirm = (confirmForget || confirmClearAll || confirmUnsite) && !document.getElementById("library-confirm-no");
  // List sections scroll inside .list-scroll only; rebuilding #app would jump scroll, so restore it within a section.
  const { main: mainFill, scrollSel } = fillLayout();
  const keep = section === renderedSection
    ? [".pane", ...(scrollSel ? [scrollSel] : [])].map((sel) => [sel, document.querySelector(sel)?.scrollTop ?? 0] as const) : [];
  app.innerHTML = `${await sidebar()}<div class="pane"><main${mainFill ? ' class="fill"' : ""}><header><div style="display:flex;align-items:baseline"><h1>${meta.title}</h1><span id="saved" class="saved" role="status">✓ Saved</span></div><p class="sub">${meta.sub}</p></header>${content}</main></div>${confirmDialog()}`;
  for (const [sel, top] of keep) { const el = document.querySelector(sel); if (el) el.scrollTop = top; }
  renderedSection = section;
  if (openingConfirm) document.getElementById("library-confirm-no")?.focus();
  else if (focusId) (document.getElementById(focusId) as HTMLElement | null)?.focus();
  for (const slot of ["primary", "backup"] as const) {
    if (document.getElementById(slot) && s[FIELD[slot]] && checks[slot].name !== s[FIELD[slot]]) void runCheck(slot);
  }
}

// ---- events ------------------------------------------------------------------------------------------------------

app.addEventListener("click", async (e) => {
  const t = e.target as HTMLElement;
  // Backdrop only: clicks inside the dialog panel must not dismiss via the back layer.
  if ((confirmForget || confirmClearAll || confirmUnsite) && t.classList.contains("dialog-back")) {
    const key = confirmForget?.key;
    const wasClear = confirmClearAll;
    const host = confirmUnsite;
    confirmForget = null; confirmClearAll = false; confirmUnsite = null;
    await render();
    if (key) return document.querySelector<HTMLElement>(`[data-forget="${CSS.escape(key)}"]`)?.focus();
    if (wasClear) return document.querySelector<HTMLElement>('[data-act="clear"]')?.focus();
    if (host) return document.querySelector<HTMLElement>(`[data-unsite="${CSS.escape(host)}"]`)?.focus();
    return;
  }
  const el = t.closest<HTMLElement>("[data-act],[data-toggle],[data-tab],[data-effort],[data-theme-pick],[data-unblock],[data-unsite],[data-unsite-yes],[data-unsite-no],[data-step],[data-forget],[data-forget-yes],[data-forget-no],[data-clear-all-yes],[data-clear-all-no],[data-clear]");
  if (!el) { if (themeOpen && !t.closest(".theme")) { themeOpen = false; await render(); } return; }
  const d = el.dataset;
  if (d.tab !== undefined) { tabFor[section] = Number(d.tab); return render(); }
  if (d.toggle) {
    const on = el.getAttribute("aria-checked") !== "true";
    if (d.toggle.startsWith("role:")) return update({ roles: { ...s.roles, [d.toggle.slice(5)]: on } });
    if (d.toggle === "auto") return update({ when: on ? "auto" : "click" });
    return update({ [d.toggle]: on } as Partial<Settings>);
  }
  if (d.effort) return update({ effort: d.effort as Effort });
  if (d.clear) {
    const slot = d.clear as Slot;
    await update({ [FIELD[slot]]: "" } as Partial<Settings>);
    checks[slot] = { name: "", result: "empty" };
    return document.getElementById(slot)?.focus();
  }
  if (d.themePick) { themeOpen = false; return update({ theme: d.themePick as Theme }); }
  if (d.unblock) return update({ neverSend: s.neverSend.filter((h) => h !== d.unblock) });
  if (d.unsiteNo !== undefined) {
    const host = confirmUnsite; confirmUnsite = null; await render();
    return host ? document.querySelector<HTMLElement>(`[data-unsite="${CSS.escape(host)}"]`)?.focus() : undefined;
  }
  if (d.unsiteYes) {
    const host = d.unsiteYes;
    confirmUnsite = null;
    const { [host]: _gone, ...rest } = s.autoSites;
    return update({ autoSites: rest });
  }
  if (d.unsite) {
    confirmForget = null; confirmClearAll = false;
    confirmUnsite = d.unsite;
    return render();
  }
  if (d.step) return update({ dailyLimitUsd: Math.max(0, Math.round((s.dailyLimitUsd + Number(d.step)) * 100) / 100) });
  if (d.forgetNo !== undefined) {
    const key = confirmForget?.key; confirmForget = null; await render();
    return key ? document.querySelector<HTMLElement>(`[data-forget="${CSS.escape(key)}"]`)?.focus() : undefined;
  }
  if (d.clearAllNo !== undefined) {
    confirmClearAll = false; await render();
    return document.querySelector<HTMLElement>('[data-act="clear"]')?.focus();
  }
  if (d.clearAllYes !== undefined) {
    confirmClearAll = false; await cacheClear(); return render();
  }
  if (d.forget) {
    confirmClearAll = false; confirmUnsite = null;
    confirmForget = { key: d.forget };
    return render();
  }
  if (d.forgetYes) { confirmForget = null; await cacheRemove(d.forgetYes); return render(); }
  switch (d.act) {
    case "theme": themeOpen = !themeOpen; return render();
    case "shortcuts": return void chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
    case "ext-page": return void chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
    case "save-key": {
      const v = (document.getElementById("key") as HTMLInputElement).value.trim();
      if (!v) return;
      await update({ apiKey: v }, false);
      return check();
    }
    case "test-key": return check();
    case "forget-key": keyStatus = { kind: "idle", text: "" }; return update({ apiKey: "" });
    case "connect":
      try {
        keyStatus = { kind: "checking", text: "Waiting for OpenRouter…" }; await render();
        await update({ apiKey: await connectOpenRouter() }, false);
        return check();
      } catch (err) { keyStatus = { kind: "bad", text: (err as Error).message }; return render(); }
    case "clear": confirmForget = null; confirmUnsite = null; confirmClearAll = true; return render();
    case "export": return exportMarkdown();
  }
});

app.addEventListener("input", async (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "density") return update({ density: Number(t.value) as 1 | 2 | 3 });
  if (t.id === "q") { query = t.value; await render(); }
  if ((t.id === "site" || t.id === "autosite") && siteInputError?.field === t.id) {
    // Clear the error in place: a re-render would replace the input and drop what the user is typing.
    siteInputError = null;
    t.classList.remove("bad");
    t.removeAttribute("aria-invalid");
    t.removeAttribute("aria-describedby");
    const err = document.getElementById(`${t.id}-err`);
    if (err) { err.textContent = ""; err.hidden = true; }
  }
  if (t.id === "primary" || t.id === "backup") {
    const slot = t.id;
    await update({ [FIELD[slot]]: t.value } as Partial<Settings>, false);
    checkSoon(slot);
  }
});

app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  if (form.dataset.form === "auto") {
    const input = document.getElementById("autosite") as HTMLInputElement | null;
    const host = parseSiteInput(input?.value ?? "");
    const allow = ((e as SubmitEvent).submitter as HTMLElement | null)?.dataset.allow !== "0";
    if (!host) {
      siteInputError = { field: "autosite", message: SITE_INPUT_ERR };
      await render();
      return input?.focus();
    }
    siteInputError = null;
    if (input) input.value = "";
    await update({ autoSites: { ...s.autoSites, [host]: allow } });
    return;
  }
  if (form.dataset.form !== "block") return;
  const input = document.getElementById("site") as HTMLInputElement | null;
  const host = parseSiteInput(input?.value ?? "");
  if (!host) {
    siteInputError = { field: "site", message: SITE_INPUT_ERR };
    await render();
    return input?.focus();
  }
  siteInputError = null;
  if (input) input.value = "";
  if (!s.neverSend.includes(host)) await update({ neverSend: [...s.neverSend, host] });
});

async function check() {
  keyStatus = { kind: "checking", text: "Checking…" }; await render();
  const r = await testKey(s.apiKey);
  keyStatus = r.ok
    ? { kind: "ok", text: `Connected${r.label ? ` · ${r.label}` : ""}${typeof r.remaining === "number" ? ` · $${r.remaining.toFixed(2)} left on this key` : ""}` }
    : { kind: "bad", text: r.message ?? "That key didn’t work." };
  await render();
}

async function exportMarkdown() {
  const rows = await library();
  const md = ["# Cinnabar library", "", ...rows.map((r) => `- [${r.title}](${r.url}) · ${r.total} highlights · ${EFFORT_PLANS[r.effort].label}`)].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
  a.download = "cinnabar-library.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function readHash() {
  const h = location.hash.slice(1) as Section;
  section = SECTIONS.some((x) => x.id === h) ? h : "general";
}

window.addEventListener("hashchange", () => {
  readHash(); themeOpen = false; confirmForget = null; confirmClearAll = false; confirmUnsite = null; void render();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && themeOpen) { themeOpen = false; void render(); }
  if (e.key === "Escape" && confirmForget) {
    const key = confirmForget.key; confirmForget = null;
    void render().then(() => document.querySelector<HTMLElement>(`[data-forget="${CSS.escape(key)}"]`)?.focus());
  }
  if (e.key === "Escape" && confirmClearAll) {
    confirmClearAll = false;
    void render().then(() => document.querySelector<HTMLElement>('[data-act="clear"]')?.focus());
  }
  if (e.key === "Escape" && confirmUnsite) {
    const host = confirmUnsite; confirmUnsite = null;
    void render().then(() => document.querySelector<HTMLElement>(`[data-unsite="${CSS.escape(host)}"]`)?.focus());
  }
});
app.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.target as HTMLElement).id === "key") (app.querySelector('[data-act="save-key"]') as HTMLElement | null)?.click();
});

void (async () => {
  s = await loadSettings();
  applyTheme(s.theme);
  readHash();
  await render();
})();
