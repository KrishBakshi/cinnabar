/**
 * Injected when the toolbar button or Alt+Shift+H is pressed. The first press reads the page; later presses open
 * or fold the note. Alt+Shift+X (handled by the worker) calls destroy().
 */
import { CONFIG } from "../shared/config";
import { loadSettings, saveSettings } from "../shared/settings";
import type { Effort, ErrorCode, Line, ToPage, ToWorker } from "../shared/types";
import { extract, findBody, isArticle, type PageLine } from "./extract";
import { Note, type Attention } from "./note";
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
  document.head.appendChild(s);
}

async function start() {
  ensureFonts();
  const settings = await loadSettings();
  const body = findBody();
  const lines: PageLine[] = body ? extract(body) : [];
  const title = document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content || document.title;

  let port: chrome.runtime.Port | null = null;
  let ping = 0, watchdog = 0;
  const stop = () => { clearInterval(ping); clearTimeout(watchdog); port?.disconnect(); port = null; };
  const openSettings = (section: string) => {
    const p = chrome.runtime.connect({ name: "cinnabar" });
    p.postMessage({ type: "open_options", section } satisfies ToWorker);
    setTimeout(() => p.disconnect(), 500);
  };

  const destroy = () => { stop(); note.destroy(); delete window.__cinnabar; };
  const note: Note = new Note(lines, {
    readAgain: (effort) => run(effort, true),
    tryAgain: () => { note.reading(); run(); },
    remove: destroy,
    neverOnSite: async () => {
      const host = location.hostname.replace(/^www\./, "");
      const s = await loadSettings();
      if (!s.neverSend.includes(host)) await saveSettings({ neverSend: [...s.neverSend, host] });
      destroy();
    },
    openSettings,
    setDefaultEffort: (e) => void saveSettings({ effort: e }),
  }, settings.effort, settings.roles);
  window.__cinnabar = { toggle: () => note.toggle(), destroy };

  if (!isArticle(lines)) return note.attention("notArticle");

  function run(effort?: Effort, force = false) {
    stop();
    const maxWait = 2 * CONFIG.timeoutMs + CONFIG.retryDelayMs + CONFIG.waitMarginMs;
    watchdog = window.setTimeout(() => { stop(); note.attention("failed", "No answer in time."); }, maxWait);
    port = chrome.runtime.connect({ name: "cinnabar" });
    ping = window.setInterval(() => port?.postMessage({ type: "ping" } satisfies ToWorker), CONFIG.keepaliveMs);
    port.onDisconnect.addListener(() => {
      if (!port) return; // we closed it
      stop();
      note.attention("failed", "The extension restarted before the model answered.");
    });
    port.onMessage.addListener((msg: ToPage) => {
      if (msg.type === "status") return;
      stop();
      if (msg.type === "result") return note.showResult(msg.result, msg.mode);
      note.attention(ATTENTION[msg.code], ATTENTION[msg.code] === "failed" ? msg.message : undefined);
    });
    port.postMessage({ type: "highlight", url: location.href, title, effort, force,
      lines: lines.map(({ i, text, heading }): Line => ({ i, text, heading })) } satisfies ToWorker);
  }

  note.reading();
  run();
}

if (window.__cinnabar) window.__cinnabar.toggle();
else void start();
