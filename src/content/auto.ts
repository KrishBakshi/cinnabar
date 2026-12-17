/**
 * Automatic mode, on every http(s) page. Does nothing until you are actually reading (the page has been visible for
 * CONFIG.autoDwellMs, or you scrolled past the first screen). Then the local classifier decides:
 *   never-automatic page, wrong kind, or not sure enough → nothing; fairly sure → the tab offers "?";
 *   sure → read if the site is allowed, or ask once if the site is new. A "not allowed" site is never looked at.
 * PDFs in Chrome's viewer are classified by the worker after the file is read locally, so they go straight to content.js.
 * Nothing leaves the browser from this file.
 */
import { AUTO_KINDS, decide } from "../shared/classify";
import { CONFIG } from "../shared/config";
import { connectionReady } from "../shared/connection";
import { loadSettings } from "../shared/settings";
import type { ToWorker } from "../shared/types";
import { hostMatches, siteAnswer } from "../shared/util";
import { extract, findBody, isArticle } from "./extract";
import { pageFeatures } from "./features";

export type AutoMode = "read" | "ask" | "offer" | "pdf";

declare global {
  interface Window {
    __cinnabarAuto?: { mode: AutoMode; kind?: string; confidence?: number };
    __cinnabarAutoArmed?: boolean;
  }
}

const isPdf = () => document.contentType === "application/pdf";

function whenReading(go: () => void) {
  let visibleMs = 0, since = document.visibilityState === "visible" ? Date.now() : 0, done = false;
  const fire = () => { if (done) return; done = true; clearInterval(tick); removeEventListener("scroll", onScroll); go(); };
  const tick = window.setInterval(() => {
    if (document.visibilityState === "visible") { const now = Date.now(); if (since) visibleMs += now - since; since = now; } else since = 0;
    if (visibleMs >= CONFIG.autoDwellMs) fire();
  }, 500);
  const onScroll = () => { if (document.visibilityState === "visible" && scrollY > innerHeight * 0.8) fire(); };
  addEventListener("scroll", onScroll, { passive: true });
}

function hand(mode: AutoMode, kind?: string, confidence?: number) {
  if (window.__cinnabar) return; // you pressed ⌘⇧S meanwhile
  window.__cinnabarAuto = { mode, kind, confidence }; // read by content.js, which runs in this same isolated world
  void chrome.runtime.sendMessage({ type: "auto_ready" } satisfies ToWorker);
}

async function arm() {
  if (window.top !== window || window.__cinnabar || window.__cinnabarAutoArmed) return;
  window.__cinnabarAutoArmed = true;
  const s = await loadSettings();
  if (s.when !== "auto" || !connectionReady(s)) return; // not connected: stay quiet, ⌘⇧S explains
  if (hostMatches(location.hostname, [...s.neverSend, ...(s.blockCommon ? CONFIG.commonPrivate : [])])) return;
  const answer = siteAnswer(s.autoSites, location.hostname);
  if (answer === false) return;

  whenReading(() => {
    if (isPdf()) return hand("pdf");
    const body = findBody();
    if (!body) return;
    const lines = extract(body);
    if (!isArticle(lines)) return;
    const v = decide(pageFeatures(document, body, lines));
    if (v.never || !AUTO_KINDS.has(v.kind) || v.confidence < CONFIG.autoOfferAt) return;
    if (v.confidence < CONFIG.autoReadAt) return hand("offer", v.kind, v.confidence);
    hand(answer ? "read" : "ask", v.kind, v.confidence);
  });
}

void arm();
