/**
 * Offscreen document: pdf.js needs a DOM and a Web Worker, which the service worker lacks. Reads the text of a PDF's
 * first pages and hands it back. Runs inside the extension; nothing is sent anywhere.
 */
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { PdfItem } from "../shared/pdftext";

GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.min.mjs");

async function extractPdf(url: string, upto: number) {
  const task = getDocument({ url, withCredentials: true , cMapUrl: chrome.runtime.getURL("pdfjs/cmaps/"), cMapPacked: true, standardFontDataUrl: chrome.runtime.getURL("pdfjs/standard_fonts/") });
  const doc = await task.promise;
  try {
    const items: PdfItem[][] = [];
    for (let p = 1; p <= Math.min(doc.numPages, upto); p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      items.push(tc.items.filter((i): i is TextItem => "str" in i).map((i) => ({ str: i.str, hasEOL: i.hasEOL })));
    }
    const meta = await doc.getMetadata().catch(() => null);
    const title = String((meta?.info as { Title?: string } | undefined)?.Title ?? "").trim();
    return { ok: true as const, pages: doc.numPages, title, items };
  } finally {
    void task.destroy();
  }
}

chrome.runtime.onMessage.addListener((msg: { target?: string; type?: string; url?: string; upto?: number }, _sender, reply) => {
  if (msg.target !== "offscreen" || msg.type !== "pdf_extract" || !msg.url) return;
  extractPdf(msg.url, msg.upto ?? 10).then(reply, (e: Error) => reply({ ok: false, error: /password/i.test(e?.message) ? "This PDF is password protected." : "Couldn't open this PDF." }));
  return true; // answer asynchronously
});
