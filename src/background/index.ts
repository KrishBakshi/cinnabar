import { CONFIG } from "../shared/config";
import { PROMPT_VERSION, targetCount } from "../shared/prompt";
import { loadSettings } from "../shared/settings";
import type { Effort, Result, Settings, ToPage, ToWorker } from "../shared/types";
import { canonicalUrl, hostMatches, sha256 } from "../shared/util";
import { extractJson, validate } from "../shared/validate";
import { buildBody, CallError, callModel } from "./openrouter";
import { addSpend, cacheGet, cacheKey, cachePut, spent } from "./store";

// Alt+Shift+H and the toolbar button: start on this page, or open/fold the note if it already ran.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  } catch (e) {
    console.warn("Cinnabar: cannot run on this page", e); // chrome:// pages, the Web Store
  }
});

// Alt+Shift+X: remove Cinnabar from this page (highlights and tab) until it is started again.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "remove-from-page" || !tab?.id) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => (window as unknown as { __cinnabar?: { destroy(): void } }).__cinnabar?.destroy(),
    });
  } catch { /* nothing on that page */ }
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void chrome.tabs.create({ url: chrome.runtime.getURL("options.html#connection") });
});

const blockedSites = (s: Settings) => [...s.neverSend, ...(s.blockCommon ? CONFIG.commonPrivate : [])];

/** Same article requested twice (two tabs, double press): one request, shared answer. */
const inflight = new Map<string, Promise<Result>>();

async function request(msg: Extract<ToWorker, { type: "highlight" }>, s: Settings, effort: Effort, url: string, key: string,
  contentHash: string, k: number): Promise<Result> {
  const t0 = Date.now();
  const reply = await callModel(s.apiKey, buildBody(effort, s.wantGist, msg.title, msg.lines, k));
  let parsed;
  try { parsed = validate(extractJson(reply.content), msg.lines, k); } catch {
    throw new CallError("bad_reply", "The model's reply was not in the expected format");
  }
  if (!parsed.picks.length) throw new CallError("bad_reply", "The model returned no usable sentences");
  const result: Result = { picks: parsed.picks, gist: parsed.gist, model: reply.model, effort, usage: reply.usage, fromCache: false, ms: Date.now() - t0 };
  await addSpend(reply.usage.cost);
  await cachePut(key, { url, title: msg.title, contentHash, promptVersion: PROMPT_VERSION, effort, model: reply.model, picks: result.picks,
    gist: result.gist, usage: result.usage, ms: result.ms, created: Date.now(), lastUsed: Date.now() });
  return result;
}

async function highlight(msg: Extract<ToWorker, { type: "highlight" }>, send: (m: ToPage) => void): Promise<void> {
  const s = await loadSettings();
  const url = canonicalUrl(msg.url);
  const fail = (code: Extract<ToPage, { type: "error" }>["code"], message: string) => send({ type: "error", code, message });
  if (hostMatches(new URL(url).hostname, blockedSites(s))) return fail("never_send", "This site is on your never-send list.");
  if (s.mode === "cloud") return fail("no_key", "Cinnabar Cloud isn't available yet. Use your own OpenRouter key.");
  if (!s.apiKey) return fail("no_key", "Connect Cinnabar to mark this page.");

  const effort = msg.effort ?? s.effort;
  const k = targetCount(msg.lines.filter((l) => !l.heading).length, s.density);
  const text = msg.lines.map((l) => (l.heading ? `## ${l.text}` : `[${l.i}] ${l.text}`)).join("\n");
  if (text.length > CONFIG.maxPageChars) return fail("too_long", "This page is too long to send.");
  const contentHash = await sha256(`${k}\n${s.wantGist}\n${text}`);
  const key = cacheKey(await sha256(url));

  if (!msg.force) {
    const hit = await cacheGet(key, contentHash, PROMPT_VERSION, effort);
    if (hit) return send({ type: "result", mode: s.mode, result: { picks: hit.picks, gist: hit.gist, model: hit.model, effort, usage: hit.usage, fromCache: true, ms: hit.ms } });
  }
  if ((await spent()).today.cost >= s.dailyLimitUsd) return fail("over_budget", `Today's limit of $${s.dailyLimitUsd.toFixed(2)} is used up.`);

  const flightKey = `${key}|${contentHash}|${effort}`;
  let job = inflight.get(flightKey);
  if (!job) {
    job = request(msg, s, effort, url, key, contentHash, k).finally(() => inflight.delete(flightKey));
    inflight.set(flightKey, job);
  }
  send({ type: "status", text: "Reading the article" });
  try {
    send({ type: "result", mode: s.mode, result: await job });
  } catch (e) {
    const err = e instanceof CallError ? e : new CallError("network", String((e as Error)?.message ?? e));
    console.warn("Cinnabar: failed", { url, code: err.code, message: err.message });
    send({ type: "error", code: err.code, message: err.message });
  }
}

// The page keeps this port open and pings it, which also keeps the worker awake during long calls.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "cinnabar") return;
  let open = true;
  port.onDisconnect.addListener(() => { open = false; });
  const send = (m: ToPage) => { if (open) port.postMessage(m); };
  port.onMessage.addListener((msg: ToWorker) => {
    if (msg.type === "highlight") void highlight(msg, send);
    else if (msg.type === "open_options") void chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${msg.section ? `#${msg.section}` : ""}`) });
  });
});
