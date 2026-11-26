/**
 * Cinnabar reader: shows a PDF with pdf.js so highlights can be drawn on its text (Chrome's own viewer can't show them).
 * Opened from the PDF card as reader.html?file=<address of the PDF>.
 * The PDF is read in parts of CONFIG.pdfChunkPages pages: the first part at once (usually already saved by the card),
 * the next ones as you scroll to them, up to CONFIG.pdfMaxPages. Each part is one request and one Library entry.
 */
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { CONFIG } from "../shared/config";
import { chunkCount, chunkLines, chunkPages, chunkUrl, type PdfChunk, type PdfItem } from "../shared/pdftext";
import { loadSettings, saveSettings } from "../shared/settings";
import type { Effort, ErrorCode, Pick, Result, ToPage, ToWorker } from "../shared/types";
import { siteKey } from "../shared/util";
import type { PageLine } from "../content/extract";
import { Note, type Attention } from "../content/note";
import { fontFaces } from "../content/tokens";

GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.min.mjs");

const ATTENTION: Record<ErrorCode, Attention> = {
  no_key: "connect", never_send: "never", over_budget: "limit", too_long: "tooLong",
  network: "failed", timeout: "failed", http: "failed", bad_reply: "failed",
};

const file = new URLSearchParams(location.search).get("file") ?? "";
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const pagesEl = $("#pages");
const fail = (text: string) => { pagesEl.innerHTML = `<p class="empty">${text}</p>`; };

function fonts() {
  const s = document.createElement("style");
  s.textContent = fontFaces((p) => chrome.runtime.getURL(p));
  document.head.appendChild(s);
}

interface PageView { el: HTMLElement; items: PdfItem[]; spans: HTMLElement[]; drawn: boolean; draw: () => Promise<void> }

async function buildPages(doc: PDFDocumentProxy): Promise<PageView[]> {
  const width = Math.min(900, pagesEl.clientWidth - 48);
  const views: PageView[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const scale = width / page.getViewport({ scale: 1 }).width;
    const viewport = page.getViewport({ scale });
    const el = document.createElement("div");
    el.className = "page";
    el.dataset.page = String(n - 1);
    el.style.cssText = `width:${Math.floor(viewport.width)}px;height:${Math.floor(viewport.height)}px;--scale-factor:${scale};--user-unit:1;--total-scale-factor:${scale};--scale-round-x:1px;--scale-round-y:1px`;
    const canvas = document.createElement("canvas");
    const layer = document.createElement("div");
    layer.className = "textLayer";
    el.append(canvas, layer);
    pagesEl.appendChild(el);
    const tc = await page.getTextContent();
    const tl = new TextLayer({ textContentSource: tc, container: layer, viewport });
    await tl.render();
    const view: PageView = {
      el, spans: tl.textDivs, drawn: false,
      items: tc.items.filter((i): i is TextItem => "str" in i).map((i) => ({ str: i.str, hasEOL: i.hasEOL })),
      draw: async () => {
        if (view.drawn) return;
        view.drawn = true;
        const ratio = devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.cssText = `width:${Math.floor(viewport.width)}px;height:${Math.floor(viewport.height)}px`;
        await page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
      },
    };
    views.push(view);
  }
  return views;
}

/** Turn a chunk's sentences into PageLines whose ranges sit on the text layer, numbered after the earlier chunks. */
function pageLines(c: PdfChunk, base: number, views: PageView[]): PageLine[] {
  return c.lines.map((l, k) => {
    const segs = c.segs[k] ?? [];
    let range: Range | undefined;
    const a = segs[0], b = segs[segs.length - 1];
    const na = a && views[a.page]?.spans[a.item]?.firstChild, nb = b && views[b.page]?.spans[b.item]?.firstChild;
    if (a && b && na && nb) {
      range = document.createRange();
      range.setStart(na, Math.min(a.from, na.textContent?.length ?? 0));
      range.setEnd(nb, Math.min(b.to, nb.textContent?.length ?? 0));
    }
    return l.heading ? { i: null, text: l.text, heading: true } : { i: base + l.i!, text: l.text, heading: false, range };
  });
}

async function main() {
  fonts();
  if (!file) return fail("No PDF to open.");
  const name = decodeURIComponent(new URL(file).pathname.split("/").pop() || "PDF");
  document.title = `${name} · Cinnabar`;
  $("#name").textContent = name;
  $<HTMLAnchorElement>("#chrome").href = file;

  let doc: PDFDocumentProxy;
  try { doc = await getDocument({ url: file, withCredentials: true , cMapUrl: chrome.runtime.getURL("pdfjs/cmaps/"), cMapPacked: true, standardFontDataUrl: chrome.runtime.getURL("pdfjs/standard_fonts/"), wasmUrl: chrome.runtime.getURL("pdfjs/wasm/") }).promise; } catch (e) {
    return fail(/password/i.test(String(e)) ? "This PDF is password protected." : "Couldn’t open this PDF. Try opening it in Chrome’s viewer.");
  }
  $("#count").textContent = `of ${doc.numPages}`;
  const meta = await doc.getMetadata().catch(() => null);
  const title = String((meta?.info as { Title?: string } | undefined)?.Title ?? "").trim() || name;

  const views = await buildPages(doc);
  const draw = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) void views[Number((e.target as HTMLElement).dataset.page)]?.draw(); }), { rootMargin: "800px 0px" });
  views.forEach((v) => draw.observe(v.el));
  const pageNow = new IntersectionObserver((es) => {
    const top = es.filter((e) => e.isIntersecting).sort((x, y) => x.boundingClientRect.top - y.boundingClientRect.top)[0];
    if (top) $("#now").textContent = String(Number((top.target as HTMLElement).dataset.page) + 1);
  }, { threshold: 0.5 });
  views.forEach((v) => pageNow.observe(v.el));

  // Parts, their sentences and the note over all of them.
  const items = views.map((v) => v.items);
  const n = chunkCount(doc.numPages);
  const chunks: PdfChunk[] = [];
  const all: PageLine[] = [];
  const bases: number[] = [];
  for (let k = 0; k < n; k++) {
    const { first, last } = chunkPages(k, doc.numPages);
    const c = chunkLines(items, k, first, last);
    bases.push(all.length);
    chunks.push(c);
    all.push(...pageLines(c, all.length, views));
  }

  const s = await loadSettings();
  const results = new Map<number, Result>();
  const asked = new Set<number>();
  const stops = new Map<number, () => void>();
  let effortNow: Effort | undefined;
  const note: Note = new Note(all, {
    readAgain: (effort) => { effortNow = effort; results.clear(); [...asked].forEach((k) => request(k, true)); },
    tryAgain: () => { note.reading(); [...asked].filter((k) => !results.has(k)).forEach((k) => request(k)); },
    remove: () => { stops.forEach((f) => f()); note.destroy(); },
    neverOnSite: async () => {
      const host = siteKey(new URL(file).hostname);
      const st = await loadSettings();
      if (!st.neverSend.includes(host)) await saveSettings({ neverSend: [...st.neverSend, host] });
      note.destroy();
    },
    openSettings: (section) => void chrome.tabs.create({ url: chrome.runtime.getURL(`options.html#${section}`) }),
    setDefaultEffort: (e) => void saveSettings({ effort: e }),
    accept: () => {}, answerSite: () => {}, openReader: () => {},
  }, s.effort, s.roles);
  note.noun = "the PDF";

  const show = () => {
    const parts = [...results.entries()].sort(([a], [b]) => a - b);
    if (!parts.length) return;
    const picks: Pick[] = parts.flatMap(([k, r]) => r.picks.map((p) => ({ ...p, i: p.i + bases[k]! })));
    const first = parts[0]![1];
    note.showResult({ ...first, gist: results.get(0)?.gist ?? first.gist, picks, ms: parts.reduce((a, [, r]) => a + r.ms, 0),
      fromCache: parts.every(([, r]) => r.fromCache) }, s.mode);
  };

  function request(k: number, force = false) {
    const c = chunks[k];
    if (!c || c.lines.length < CONFIG.minArticleSentences) return;
    asked.add(k);
    stops.get(k)?.();
    if (!results.size) note.reading(force);
    const port = chrome.runtime.connect({ name: "cinnabar" });
    const ping = window.setInterval(() => port.postMessage({ type: "ping" } satisfies ToWorker), CONFIG.keepaliveMs);
    const stop = () => { clearInterval(ping); port.disconnect(); stops.delete(k); };
    stops.set(k, stop);
    port.onMessage.addListener((m: ToPage) => {
      if (m.type === "status") return;
      stop();
      if (m.type === "result") { results.set(k, m.result); return show(); }
      if (m.type === "error" && !results.size) note.attention(ATTENTION[m.code], ATTENTION[m.code] === "failed" ? m.message : undefined);
    });
    port.postMessage({ type: "highlight", url: chunkUrl(file, k), title, lines: c.lines, effort: effortNow, force } satisfies ToWorker);
  }

  if (!chunks.some((c) => c.lines.length >= CONFIG.minArticleSentences)) return note.attention("notArticle");
  request(0);
  // Later parts: read when you scroll near them.
  const later = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    const k = Math.floor(Number((e.target as HTMLElement).dataset.page) / CONFIG.pdfChunkPages);
    if (k > 0 && k < n && !asked.has(k)) request(k);
  }), { rootMargin: "600px 0px" });
  views.forEach((v) => later.observe(v.el));
  if (doc.numPages > CONFIG.pdfMaxPages) $("#limit").hidden = false;
}

void main();
