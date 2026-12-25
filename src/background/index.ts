import { decidePdf } from "../shared/classify";
import { CONFIG } from "../shared/config";
import { chunkLines, chunkUrl, plainText, type PdfItem } from "../shared/pdftext";
import { PROMPT_VERSION, targetCount } from "../shared/prompt";
import { connectionBlock, effectiveMode } from "../shared/connection";
import { loadSettings } from "../shared/settings";
import type { Effort, Result, Settings, ToPage, ToWorker } from "../shared/types";
import { canonicalUrl, hostMatches, sha256 } from "../shared/util";
import { extractJson, validate } from "../shared/validate";
import { catalog, smallModels } from "./models";
import { buildBody, CallError, lightBody, readArticle } from "./openrouter";
import { catalogIsStale, modelList, sameModel } from "../shared/models";
import { addSpend, cacheGet, cacheKey, cachePut, spent } from "./store";
import { startDevReload } from "./devreload";
import { answerPages, lockStorage } from "./pagesettings";

lockStorage();
answerPages();
startDevReload();

// ⌘⇧S / Ctrl+Shift+S and the toolbar button: start on this page, or open/fold the note if it already ran.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  } catch (e) {
    console.warn("Cinnabar: cannot run on this page", e); // chrome:// pages, the Web Store
  }
});

// ⌘⇧X / Ctrl+Shift+X: remove Cinnabar from this page (highlights and tab) until it is started again.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "remove-from-page" || !tab?.id) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => (window as unknown as { __cinnabar?: { destroy(): void } }).__cinnabar?.destroy(),
    });
  } catch { /* nothing on that page */ }
});

// Automatic: auto.js decided this page is worth acting on (read, ask or offer). Inject the page script there.
chrome.runtime.onMessage.addListener((msg: ToWorker | { target?: string }, sender) => {
  if (!("type" in msg) || msg.type !== "auto_ready" || !sender.tab?.id) return;
  void chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] }, files: ["content.js"] })
    .catch((e) => console.warn("Cinnabar: automatic run could not start", e));
});

// ---- PDFs ----------------------------------------------------------------------------------------------------------
// pdf.js runs in an offscreen document (it needs a DOM and a Web Worker). The worker asks it for the text of the first
// part of a PDF; nothing is sent anywhere in that step.

interface PdfText { pages: number; title: string; items: PdfItem[][] }
const pdfMemo = new Map<string, Promise<PdfText>>();

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  try {
    await chrome.offscreen.createDocument({ url: "offscreen.html", reasons: [chrome.offscreen.Reason.WORKERS], justification: "Read the text of PDFs with pdf.js" });
  } catch (e) { if (!/single offscreen/i.test(String(e))) throw e; }
}

function pdfText(url: string): Promise<PdfText> {
  let job = pdfMemo.get(url);
  if (!job) {
    job = (async () => {
      await ensureOffscreen();
      const r = await chrome.runtime.sendMessage({ target: "offscreen", type: "pdf_extract", url, upto: CONFIG.pdfChunkPages }) as
        { ok: true; pages: number; title: string; items: PdfItem[][] } | { ok: false; error: string } | undefined;
      if (!r || !r.ok) throw new CallError("network", r && !r.ok ? r.error : "Couldn't open this PDF.");
      const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "PDF");
      return { pages: r.pages, title: r.title || name, items: r.items };
    })();
    job.catch(() => pdfMemo.delete(url));
    pdfMemo.set(url, job);
    if (pdfMemo.size > 8) pdfMemo.delete(pdfMemo.keys().next().value!);
  }
  return job;
}

async function pdfProbe(url: string, send: (m: ToPage) => void) {
  const s = await loadSettings();
  if (hostMatches(new URL(url).hostname, blockedSites(s))) return send({ type: "error", code: "never_send", message: "This site is on your never-send list." });
  try {
    const t = await pdfText(url);
    const v = decidePdf(plainText(t.items), t.pages);
    send({ type: "pdf_info", pages: t.pages, kind: v.kind, confidence: v.confidence, title: t.title });
  } catch (e) {
    send({ type: "error", code: "network", message: (e as Error).message });
  }
}

/** The first part of the PDF, read like an article: the gist for the card, highlights saved for Cinnabar reader. */
async function pdfRead(msg: Extract<ToWorker, { type: "pdf_read" }>, send: (m: ToPage) => void) {
  let t: PdfText;
  try { t = await pdfText(msg.url); } catch (e) { return send({ type: "error", code: "network", message: (e as Error).message }); }
  const chunk = chunkLines(t.items, 0, 0, Math.min(t.pages, CONFIG.pdfChunkPages) - 1);
  if (chunk.lines.length < CONFIG.minArticleSentences) return send({ type: "error", code: "bad_reply", message: "This PDF has no text to read. It may be a scan." });
  return highlight({ type: "highlight", url: chunkUrl(msg.url, 0), title: t.title, lines: chunk.lines, effort: msg.effort, force: msg.force }, send);
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void chrome.tabs.create({ url: chrome.runtime.getURL("options.html#connection") });
});

const blockedSites = (s: Settings) => [...s.neverSend, ...(s.blockCommon ? CONFIG.commonPrivate : [])];

/** Same article requested twice (two tabs, double press): one request, shared answer. */
const inflight = new Map<string, Promise<Result>>();

async function request(msg: Extract<ToWorker, { type: "highlight" }>, s: Settings, effort: Effort, url: string, key: string,
  contentHash: string, k: number, models: string[]): Promise<Result> {
  const t0 = Date.now();
  // Health check first, then the article goes to one model at a time.
  const light = { body: lightBody(effort, s.wantGist, msg.title, msg.lines, k), first: smallModels() };
  const reply = await readArticle(s.apiKey, buildBody(effort, s.wantGist, msg.title, msg.lines, k, models), models, light);
  // OpenRouter reports the model that answered, which for a `~` alias is the family's current name, not the alias.
  if (reply.chosen !== models[0] || (models.length > 1 && !sameModel(reply.model, models[0]!))) {
    console.warn("Cinnabar: answered by the fallback model", { asked: models, chosen: reply.chosen, answered: reply.model });
  }
  let parsed;
  try { parsed = validate(extractJson(reply.content), msg.lines, k); } catch {
    throw new CallError("bad_reply", "The model's reply was not in the expected format");
  }
  if (!parsed.picks.length) throw new CallError("bad_reply", "The model returned no usable sentences");
  const result: Result = { picks: parsed.picks, gist: parsed.gist, model: reply.model, effort, usage: reply.usage, fromCache: false, ms: Date.now() - t0 };
  await addSpend(reply.usage.cost + reply.probeCost);
  await cachePut(key, { url, title: msg.title, contentHash, promptVersion: PROMPT_VERSION, effort, model: reply.model, models, picks: result.picks,
    gist: result.gist, usage: result.usage, ms: result.ms, created: Date.now(), lastUsed: Date.now() });
  return result;
}

async function highlight(msg: Extract<ToWorker, { type: "highlight" }>, send: (m: ToPage) => void): Promise<void> {
  const s = await loadSettings();
  const url = canonicalUrl(msg.url);
  const fail = (code: Extract<ToPage, { type: "error" }>["code"], message: string) => send({ type: "error", code, message });
  if (hostMatches(new URL(url).hostname, blockedSites(s))) return fail("never_send", "This site is on your never-send list.");
  const blocked = connectionBlock(s);
  if (blocked) return fail(blocked.code, blocked.message);
  const mode = effectiveMode(s);

  const effort = msg.effort ?? s.effort;
  const k = targetCount(msg.lines.filter((l) => !l.heading).length, s.density);
  const text = msg.lines.map((l) => (l.heading ? `## ${l.text}` : `[${l.i}] ${l.text}`)).join("\n");
  if (text.length > CONFIG.maxPageChars) return fail("too_long", "This page is too long to send.");
  const contentHash = await sha256(`${k}\n${s.wantGist}\n${text}`);
  const key = cacheKey(await sha256(url));

  const writtenNames = { primary: s.primaryModel, backup: s.backupModel };
  const written = Boolean(writtenNames.primary.trim() || writtenNames.backup.trim());
  // A day-old catalog that predates a `~` alias marks it missing, and `modelList` would send Nemotron instead.
  // Settings refetches in that case; the read does too, before anything is swapped.
  let known = written ? await catalog() : null;
  if (written && catalogIsStale(writtenNames, known)) known = await catalog(true);
  const models = modelList(effort, writtenNames, known);
  if (written && models[0] !== s.primaryModel.trim() && s.primaryModel.trim()) {
    console.warn("Cinnabar: primary model not found on OpenRouter, using the example", { written: s.primaryModel, using: models[0] });
  }

  if (!msg.force) {
    const hit = await cacheGet(key, contentHash, PROMPT_VERSION, effort, models, !written);
    if (hit) return send({ type: "result", mode, result: { picks: hit.picks, gist: hit.gist, model: hit.model, effort, usage: hit.usage, fromCache: true, ms: hit.ms } });
  }
  if ((await spent()).today.cost >= s.dailyLimitUsd) return fail("over_budget", `Today's limit of $${s.dailyLimitUsd.toFixed(2)} is used up.`);

  const flightKey = `${key}|${contentHash}|${effort}|${models.join(",")}`;
  let job = inflight.get(flightKey);
  if (!job) {
    job = request(msg, s, effort, url, key, contentHash, k, models).finally(() => inflight.delete(flightKey));
    inflight.set(flightKey, job);
  }
  send({ type: "status", text: "Reading the article" });
  try {
    send({ type: "result", mode, result: await job });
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
    else if (msg.type === "pdf_probe") void pdfProbe(msg.url, send);
    else if (msg.type === "pdf_read") void pdfRead(msg, send);
    else if (msg.type === "open_reader") {
      const tab = port.sender?.tab;
      void chrome.tabs.create({ url: chrome.runtime.getURL(`reader.html?file=${encodeURIComponent(msg.url)}`), index: tab ? tab.index + 1 : undefined, openerTabId: tab?.id });
    }
    else if (msg.type === "open_options") void chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${msg.section ? `#${msg.section}` : ""}`) });
  });
});
