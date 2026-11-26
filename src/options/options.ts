/**
 * Settings page: General · Connection · Data & privacy · Usage & billing · Library · About.
 * Every control saves as it changes. The section comes from the URL hash (#general, #connection, ...).
 */
import { bytesInUse, cacheClear, cacheRemove, library, spent, type LibraryRow } from "../background/store";
import { testKey } from "../background/openrouter";
import { CONFIG, EFFORT_PLANS } from "../shared/config";
import { loadSettings, saveSettings } from "../shared/settings";
import { EFFORTS, ROLES, type Effort, type Role, type Settings, type Theme } from "../shared/types";
import { connectOpenRouter } from "./oauth";
import { keyLabel, keyText, MARK_KEYS, REMOVE_KEYS } from "../shared/keys";
import { siteKey } from "../shared/util";

type Section = "general" | "connection" | "privacy" | "billing" | "library" | "about";
const SECTIONS: { id: Section; name: string; title: string; sub: string; tabs: string[] }[] = [
  { id: "general", name: "General", title: "General", sub: "How and when highlights appear on a page.", tabs: ["Highlighting", "Highlight types", "Shortcut"] },
  { id: "connection", name: "Connection", title: "Connection", sub: "Choose who runs the model and how much effort it puts into each article.", tabs: ["OpenRouter", "Effort"] },
  { id: "privacy", name: "Data & privacy", title: "Data & privacy", sub: "What leaves your browser, what gets read by itself, and where nothing is ever sent.", tabs: ["What’s sent", "Never send", "Protection", "Automatic"] },
  { id: "billing", name: "Usage & billing", title: "Usage & billing", sub: "What your own OpenRouter key has spent, and the limit you set.", tabs: ["Spending", "Daily limit"] },
  { id: "library", name: "Library", title: "Library", sub: "Every article Cinnabar has read for you. Reopening one costs nothing.", tabs: [] },
  { id: "about", name: "About", title: "About", sub: "Cinnabar marks the lines that matter.", tabs: [] },
];
const NUMS = ["I", "II", "III", "IV", "V", "VI"];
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

const row = (title: string, hint: string, ctl: string, id?: string) =>
  `<div class="row"><div class="text">${id ? `<label for="${id}">${title}</label>` : `<span>${title}</span>`}${hint ? `<span class="small">${hint}</span>` : ""}</div><div class="ctl">${ctl}</div></div>`;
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

function tabs(sec: Section, names: string[], panels: string[]): string {
  const cur = tabFor[sec] ?? 0;
  return `<div style="display:flex;flex-direction:column;gap:16px"><div role="tablist" aria-label="Sections">${names.map((n, i) =>
    `<button type="button" role="tab" id="tab-${i}" aria-controls="panel-${i}" aria-selected="${i === cur}" data-tab="${i}">${n}</button>`).join("")}</div>
    <div role="tabpanel" id="panel-${cur}" aria-labelledby="tab-${cur}">${panels[cur] ?? ""}</div></div>`;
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
  const modes = `<div class="cards">${modeCard("Cinnabar Cloud", "Coming soon", "We run the models for you. Sign in, nothing to set up.", false, ICON.cloud, true)}
    ${modeCard("Your OpenRouter key", "BYOK", "Use your own OpenRouter account. Your key never leaves this browser.", true, ICON.key, false)}</div>`;
  const st = keyStatus.kind === "idle"
    ? (s.apiKey ? `<span class="status"><i></i>Key saved · not checked yet</span>` : `<span class="status"><i></i>No key yet</span>`)
    : `<span class="status ${keyStatus.kind === "ok" ? "ok" : keyStatus.kind === "bad" ? "bad" : ""}"><i></i>${esc(keyStatus.text)}</span>`;
  const masked = s.apiKey ? `${s.apiKey.slice(0, 6)}••••••••${s.apiKey.slice(-4)}` : "";
  const or = row("Connect your account", "Sign in on openrouter.ai. It creates a key just for Cinnabar, with a $5 limit you can change there.",
      `<button type="button" class="btn primary" data-act="connect">Connect with OpenRouter ${svg(ICON.out, 15)}</button>`)
    + row("Or paste a key", `Get one at <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>. Stored only in this browser.`,
      `<input id="key" type="password" autocomplete="off" spellcheck="false" placeholder="${masked || "sk-or-…"}" aria-label="OpenRouter key">
       <button type="button" class="btn" data-act="save-key">Save</button><button type="button" class="btn" data-act="test-key"${s.apiKey ? "" : " disabled"}>Test</button>`, "key")
    + row("Status", "Checked when you save or press Test.", st + (s.apiKey ? `<button type="button" class="btn quiet" data-act="forget-key">Remove key</button>` : ""));
  const effort = `<p class="small" style="padding-top:4px">The same three levels everywhere. Cinnabar picks the models behind each one and keeps them current.</p>
    <div class="cards" role="radiogroup" aria-label="Effort">${EFFORTS.map((e) => {
      const p = EFFORT_PLANS[e];
      return `<button type="button" class="card" role="radio" aria-checked="${s.effort === e}" data-effort="${e}">
        <span style="display:flex;align-items:center;gap:10px;padding-bottom:6px"><span class="dot"></span><span class="serif" style="font-size:17px">${p.label}</span></span>
        <span style="font-weight:500">${p.speed}</span><span class="small">${p.use}</span><span class="small" style="padding-top:4px">${p.costHint}</span></button>`;
    }).join("")}</div>`;
  return modes + tabs("connection", SECTIONS[1]!.tabs, [or, effort]);
}

function privacy(): string {
  const sent = `<div class="note-box"><span style="color:var(--acc);display:inline-flex;padding-top:2px">${svg(ICON.lock, 18)}</span>
      <div style="display:flex;flex-direction:column;gap:4px"><span class="serif" style="font-size:17px">What leaves your browser</span>
      <p class="small">Only the article’s sentences, its title and address: when you press the button, or by itself on sites you allowed in Automatic. Never cookies, forms, passwords or the page’s HTML.</p></div></div>`
    + row("Where it goes", "Your own key: OpenRouter and the model provider behind the Effort level you chose.", "")
    + row("Saved articles", "Your Library is stored only in this browser.", `<a class="btn quiet" href="#library">Library</a>`)
    + row("Share corrections", "When you hide or fix a highlight, send it anonymously to improve the presets.", toggle("shareCorrections", s.shareCorrections, "Share corrections"));
  const chips = s.neverSend.map((h) => `<span class="chip">${esc(h)}<button type="button" aria-label="Remove ${esc(h)}" data-unblock="${esc(h)}">${svg(ICON.x, 14)}</button></span>`).join("");
  const never = `<p class="small" style="padding-top:4px">Pages on these sites are never sent anywhere, by hand or automatically. Subdomains are included.</p>
    <div class="chips">${chips || '<span class="small">No sites yet.</span>'}</div>
    <form data-form="block" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:4px 0 8px">
      <input id="site" type="text" placeholder="Add a site, e.g. mybank.com" aria-label="Add a site"><button class="btn" type="submit">Add</button>
      <span class="small">or use “Don’t show on this site” in the note</span></form>`;
  const prot = row("Block common private sites", `Email, messaging, documents and payments: ${CONFIG.commonPrivate.slice(0, 4).join(", ")} and more.`, toggle("blockCommon", s.blockCommon, "Block common private sites"))
    + row("Run in incognito windows", "Off unless you allow it in Chrome’s extension settings.", `<button type="button" class="btn quiet" data-act="ext-page">Chrome settings ${svg(ICON.out, 14)}</button>`);
  const sites = Object.entries(s.autoSites).sort(([a], [b]) => a.localeCompare(b));
  const auto = row("Highlight automatically", `Cinnabar highlights articles, papers and reports by itself when it’s sure they’re worth reading. Everything else waits for ${keyText(MARK_KEYS())}.`,
      toggle("auto", s.when === "auto", "Highlight automatically"))
    + `<h2 class="label" style="padding-top:20px">Sites allowed for automatic</h2>
    <p class="small" style="padding:4px 0 8px">The list grows as you read: the first time Cinnabar would highlight a new site by itself, it asks once, and your answer lands here. Sites on Never send are never read.</p>
    ${sites.map(([h, ok]) => row(esc(h), "", `<span class="badge${ok ? " ok" : ""}">${ok ? "Allowed" : "Not allowed"}</span>
      <button type="button" class="btn quiet" aria-label="Remove ${esc(h)}" data-unsite="${esc(h)}">${svg(ICON.x, 14)}</button>`)).join("")
      || '<p class="small" style="padding:8px 0">No sites yet. Cinnabar will ask the first time it can highlight one.</p>'}
    <form data-form="auto" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 0 8px">
      <input id="autosite" type="text" placeholder="Add a site, e.g. aeon.co" aria-label="Add a site for Automatic">
      <button class="btn" type="submit" data-allow="1">Allow</button><button class="btn" type="submit" data-allow="0">Don’t allow</button></form>`;
  return tabs("privacy", SECTIONS[2]!.tabs, [sent, never, prot, auto]);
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

async function libraryView(): Promise<string> {
  const rows = await library();
  const bytes = await bytesInUse();
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((r) => r.title.toLowerCase().includes(q) || r.url.toLowerCase().includes(q)) : rows;
  const when = (t: number) => {
    const d = Math.floor((Date.now() - t) / 86400000);
    return d === 0 ? "Today" : d === 1 ? "Yesterday" : new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  };
  const pips = (r: LibraryRow) => ROLES.filter((x) => r.counts[x]).map((x) => `<span class="pip" title="${ROLE_INFO[x][0]}"><i style="background:var(--m-${x})"></i>${r.counts[x]}</span>`).join("");
  const host = (u: string) => { try { return new URL(u).hostname; } catch { return u; } };
  const body = shown.map((r) => `<tr><td><a class="title" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(host(r.url))}">${esc(r.title)}<span class="muted" style="display:inline-flex">${svg(ICON.out, 14)}</span></a></td>
      <td><span class="pips"><b style="font-weight:500">${r.total}</b>${pips(r)}</span></td><td>${EFFORT_PLANS[r.effort].label}</td>
      <td class="mono">${(r.ms / 1000).toFixed(1)} s</td><td class="small">${when(r.created)}</td><td class="mono" style="text-align:right">${money(r.cost)}</td>
      <td style="text-align:right"><button type="button" class="btn quiet" aria-label="Remove ${esc(r.title)}" data-forget="${esc(r.key)}">${svg(ICON.x, 14)}</button></td></tr>`).join("");
  return `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px">
      <input id="q" type="search" placeholder="Search titles and addresses" aria-label="Search the library" value="${esc(query)}">
      <span style="flex:1"></span><span class="small mono">${rows.length} article${rows.length === 1 ? "" : "s"} · ${Math.round(bytes / 1024)} KB · kept ${CONFIG.cacheMaxAgeDays} days</span>
      <button type="button" class="btn" data-act="export"${rows.length ? "" : " disabled"}>Export Markdown</button>
      <button type="button" class="btn" data-act="clear"${rows.length ? "" : " disabled"}>Clear all</button></div>
    ${rows.length ? `<div style="overflow-x:auto"><table><thead><tr><th scope="col">Article</th><th scope="col">Highlights</th><th scope="col">Effort</th><th scope="col">Time</th><th scope="col">When</th><th scope="col" style="text-align:right">Cost</th><th scope="col"><span class="sr">Remove</span></th></tr></thead><tbody>${body}</tbody></table></div>`
      : `<p class="empty">Nothing here yet. Press ${keyText(MARK_KEYS())} on an article and it will appear here.</p>`}`;
}

function about(): string {
  return row("Version", "", `<span class="mono">${chrome.runtime.getManifest().version}</span>`)
    + row("How it works", "Cinnabar numbers the article’s sentences, asks a model which ones matter and why, and marks them in place. It never sends the page’s HTML.", "")
    + row("Website", "", `<a class="btn quiet" href="${CONFIG.appUrl}" target="_blank" rel="noopener">cinnabar.page ${svg(ICON.out, 14)}</a>`);
}

async function render() {
  const meta = SECTIONS.find((x) => x.id === section)!;
  const content = section === "general" ? general() : section === "connection" ? connection() : section === "privacy" ? privacy()
    : section === "billing" ? await billing() : section === "library" ? await libraryView() : about();
  const focusId = (document.activeElement as HTMLElement | null)?.id;
  app.innerHTML = `${await sidebar()}<main><header><div style="display:flex;align-items:baseline"><h1>${meta.title}</h1><span id="saved" class="saved" role="status">✓ Saved</span></div><p class="sub">${meta.sub}</p></header>${content}</main>`;
  if (focusId) (document.getElementById(focusId) as HTMLElement | null)?.focus();
}

// ---- events ------------------------------------------------------------------------------------------------------

app.addEventListener("click", async (e) => {
  const t = e.target as HTMLElement;
  const el = t.closest<HTMLElement>("[data-act],[data-toggle],[data-tab],[data-effort],[data-theme-pick],[data-unblock],[data-unsite],[data-step],[data-forget]");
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
  if (d.themePick) { themeOpen = false; return update({ theme: d.themePick as Theme }); }
  if (d.unblock) return update({ neverSend: s.neverSend.filter((h) => h !== d.unblock) });
  if (d.unsite) { const { [d.unsite]: _gone, ...rest } = s.autoSites; return update({ autoSites: rest }); }
  if (d.step) return update({ dailyLimitUsd: Math.max(0, Math.round((s.dailyLimitUsd + Number(d.step)) * 100) / 100) });
  if (d.forget) { await cacheRemove(d.forget); return render(); }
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
    case "clear": if (confirm("Remove every saved article from this browser?")) { await cacheClear(); return render(); } return;
    case "export": return exportMarkdown();
  }
});

app.addEventListener("input", async (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "density") return update({ density: Number(t.value) as 1 | 2 | 3 });
  if (t.id === "q") { query = t.value; await render(); }
});

const hostOf = (v: string) => siteKey(v.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, ""));

app.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  if (form.dataset.form === "auto") {
    const host = hostOf((document.getElementById("autosite") as HTMLInputElement | null)?.value ?? "");
    const allow = ((e as SubmitEvent).submitter as HTMLElement | null)?.dataset.allow !== "0";
    if (host) await update({ autoSites: { ...s.autoSites, [host]: allow } });
    return;
  }
  const host = hostOf((document.getElementById("site") as HTMLInputElement | null)?.value ?? "");
  if (host && !s.neverSend.includes(host)) await update({ neverSend: [...s.neverSend, host] });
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

window.addEventListener("hashchange", () => { readHash(); themeOpen = false; void render(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && themeOpen) { themeOpen = false; void render(); } });

void (async () => {
  s = await loadSettings();
  applyTheme(s.theme);
  readHash();
  await render();
})();
