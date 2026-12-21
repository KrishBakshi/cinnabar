/**
 * Injected when the toolbar button or ⌘⇧S / Ctrl+Shift+S is pressed, or by the worker when Automatic decided to act
 * (auto.js leaves window.__cinnabarAuto). The first run reads the page; later presses open or fold the note.
 * ⌘⇧X / Ctrl+Shift+X (handled by the worker) calls destroy(). PDFs in Chrome's viewer get the PDF card instead.
 */
import { KIND_LABEL, PDF_LINE, type Kind } from "../shared/classify";
import { CONFIG } from "../shared/config";
import { loadSettings, saveSettings } from "../shared/settings";
import type { Effort, ErrorCode, Line, ToPage, ToWorker } from "../shared/types";
import { targetCount } from "../shared/prompt";
import { textrank } from "../shared/textrank";
import { siteAnswer, siteKey } from "../shared/util";
import { extract, findBody, isArticle, type PageLine } from "./extract";
import { Note, type Attention, type Handlers } from "./note";
import { fontFaces } from "./tokens";

declare global {
  interface Window { __cinnabar?: { toggle(): void; destroy(): void } }
}

const ATTENTION: Record<ErrorCode, Attention> = {
  no_key: "connect", never_send: "never", over_budget: "limit", too_long: "tooLong",
  network: "failed", timeout: "failed", http: "failed", bad_reply: "failed",
};

function ensureFonts() {
  if (document.querySelector("style[data-cinnabar-fonts]")) return;
  const s = document.createElement("style");
  s.dataset.cinnabarFonts = "";
  s.textContent = fontFaces((p) => chrome.runtime.getURL(p));
  (document.head ?? document.documentElement).appendChild(s);
}

const send = (msg: ToWorker) => {
  const p = chrome.runtime.connect({ name: "cinnabar" });
  p.postMessage(msg);
  setTimeout(() => p.disconnect(), 500);
};
const openSettings = (section: string) => send({ type: "open_options", section });
const rememberSite = async (yes: boolean) => {
  const s = await loadSettings();
  await saveSettings({ autoSites: { ...s.autoSites, [siteKey(location.hostname)]: yes } });
};
const blockSite = async () => {
  const host = siteKey(location.hostname);
  const s = await loadSettings();
  if (!s.neverSend.includes(host)) await saveSettings({ neverSend: [...s.neverSend, host] });
};

/** One request over a kept-alive port; the page pings it so the worker stays awake during long calls. */
function connect(msg: ToWorker, on: (m: ToPage) => void, onLost: (why: string) => void) {
  // Catalog fetch, the primary health check, then up to two models, each with one retry.
  const maxWait = CONFIG.healthMaxMs + 20_000 + 2 * (2 * CONFIG.timeoutMs + CONFIG.retryDelayMs) + CONFIG.waitMarginMs;
  let port: chrome.runtime.Port | null = chrome.runtime.connect({ name: "cinnabar" });
  const stop = () => { clearInterval(ping); clearTimeout(watchdog); const p = port; port = null; p?.disconnect(); };
  const watchdog = window.setTimeout(() => { stop(); onLost("No answer in time."); }, maxWait);
  const ping = window.setInterval(() => port?.postMessage({ type: "ping" } satisfies ToWorker), CONFIG.keepaliveMs);
  port.onDisconnect.addListener(() => { if (!port) return; stop(); onLost("The extension restarted before the model answered."); });
  port.onMessage.addListener((m: ToPage) => { if (m.type === "status") return; stop(); on(m); });
  port.postMessage(msg);
  return stop;
}

async function start() {
  const auto = window.__cinnabarAuto;
  delete window.__cinnabarAuto;
  if (document.contentType === "application/pdf") return startPdf(!!auto);

  const body = findBody();
  const lines: PageLine[] = body ? extract(body) : [];
  if (auto && !isArticle(lines)) return; // Automatic never shows "nothing to mark"
  ensureFonts();
  const settings = await loadSettings();
  const title = document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content || document.title;

  let stop = () => {};
  const destroy = () => { stop(); note.destroy(); delete window.__cinnabar; };
  const handlers: Handlers = {
    readAgain: (effort) => run(effort, true),
    tryAgain: () => { note.reading(); run(); },
    remove: destroy,
    neverOnSite: async () => { await blockSite(); destroy(); },
    openSettings,
    setDefaultEffort: (e) => void saveSettings({ effort: e }),
    accept: () => { note.reading(); run(); },
    answerSite: async (yes) => {
      await rememberSite(yes);
      if (!yes) return destroy();
      note.toggle(); note.reading(); run();
    },
    openReader: () => {},
  };
  const note: Note = new Note(lines, handlers, settings.effort, settings.roles);
  window.__cinnabar = { toggle: () => note.toggle(), destroy };

  if (!isArticle(lines)) return note.attention("notArticle");

  // First pass: TextRank picks as many sentences as the model will; shown grey until the answer arrives.
  const sentences = lines.filter((l) => !l.heading && l.i !== null);
  let firstPass: number[] | null = null;
  const quickPicks = () => (firstPass ??= textrank(sentences.map((l) => l.text), targetCount(sentences.length, settings.density)).map((j) => sentences[j]!.i!));

  function run(effort?: Effort, force = false) {
    stop();
    if (!force) note.pending(quickPicks()); // "Read again" keeps the coloured highlights
    stop = connect({ type: "highlight", url: location.href, title, effort, force,
      lines: lines.map(({ i, text, heading }): Line => ({ i, text, heading })) },
    (m) => {
      if (m.type === "result") return note.showResult(m.result, m.mode);
      if (m.type === "error") note.attention(ATTENTION[m.code], ATTENTION[m.code] === "failed" ? m.message : undefined, !!auto);
    },
    (why) => note.attention("failed", why, !!auto));
  }

  if (auto?.mode === "offer") return note.offer();
  if (auto?.mode === "ask") return note.attention("askSite");
  note.reading();
  run();
}

/**
 * PDF in Chrome's viewer. The worker reads the file locally and classifies it; then one model call over the first part
 * gives the gist (and highlights, saved for Cinnabar reader). The card shows the kind, the gist and one red line.
 */
async function startPdf(auto: boolean) {
  ensureFonts();
  const settings = await loadSettings();
  const url = location.href;
  let stop = () => {};
  let info = { pages: 0, kind: "other" as Kind };
  const destroy = () => { stop(); note.destroy(); delete window.__cinnabar; };
  const read = (effort?: Effort, force = false) => {
    note.reading();
    stop();
    stop = connect({ type: "pdf_read", url, effort, force }, (m) => {
      if (m.type === "result") return note.pdf({ kind: KIND_LABEL[info.kind], pages: info.pages, gist: m.result.gist, line: PDF_LINE[info.kind] });
      if (m.type === "error") note.attention(ATTENTION[m.code], ATTENTION[m.code] === "failed" ? m.message : undefined, auto);
    }, (why) => note.attention("failed", why, auto));
  };
  const handlers: Handlers = {
    readAgain: (effort) => read(effort, true),
    tryAgain: () => read(),
    remove: destroy,
    neverOnSite: async () => { await blockSite(); destroy(); },
    openSettings,
    setDefaultEffort: (e) => void saveSettings({ effort: e }),
    accept: () => read(),
    answerSite: async (yes) => {
      await rememberSite(yes);
      if (!yes) return destroy();
      note.toggle(); read();
    },
    openReader: () => send({ type: "open_reader", url }),
  };
  const note: Note = new Note([], handlers, settings.effort, settings.roles);
  note.noun = "the PDF";
  window.__cinnabar = { toggle: () => note.toggle(), destroy };
  note.reading();

  // Read and classify the file locally first. Nothing is sent to a model in this step.
  stop = connect({ type: "pdf_probe", url }, (m) => {
    if (m.type === "error") return auto ? destroy() : note.attention(ATTENTION[m.code], m.message);
    if (m.type !== "pdf_info") return;
    info = { pages: m.pages, kind: m.kind as Kind };
    if (!auto) return read();
    if (m.confidence < CONFIG.autoOfferAt) return destroy(); // scanned, empty, or not worth it
    if (m.confidence < CONFIG.autoReadAt) return note.offer();
    if (siteAnswer(settings.autoSites, location.hostname) === true) return read();
    note.attention("askSite");
  }, (why) => (auto ? destroy() : note.attention("failed", why)));
}

if (window.__cinnabar) window.__cinnabar.toggle();
else void start();
