/**
 * PDF text → numbered sentences, the same way in the offscreen document (for the note in Chrome's viewer) and in
 * Cinnabar reader (for highlights). Both feed it pdf.js text items filtered the same way (items that have `str`, which
 * are exactly the items the text layer turns into spans), so both produce identical lines and share one cache entry.
 */
import { CONFIG } from "./config";
import type { Line } from "./types";

export interface PdfItem { str: string; hasEOL: boolean }
/** Where a piece of a sentence sits: page (0-based within the document), item index on that page, character range. */
export interface Seg { page: number; item: number; from: number; to: number }
export interface PdfChunk { index: number; first: number; last: number; lines: Line[]; segs: Seg[][] }

const clean = (s: string) => s.replace(/[​-‍ ]/g, " ").replace(/\s+/g, " ").trim();

/** Chunk n covers pages [n·size, n·size + size). */
export const chunkPages = (n: number, total: number, size = CONFIG.pdfChunkPages) =>
  ({ first: n * size, last: Math.min(total, (n + 1) * size) - 1 });

export const chunkCount = (pages: number, size = CONFIG.pdfChunkPages) =>
  Math.ceil(Math.min(pages, CONFIG.pdfMaxPages) / size);

/** Address used for a chunk's cache entry, so each part of a PDF is saved on its own. */
export function chunkUrl(url: string, index: number): string {
  const u = new URL(url);
  u.hash = "";
  u.searchParams.set("cinnabar-part", String(index + 1));
  return u.toString();
}

const END = /[.!?:;,"”’)\]]\s*$/;

/**
 * Printed lines of a page: items up to each end-of-line. A line much shorter than the page's typical line that doesn't
 * end like a sentence ("Abstract", "1 Introduction", a title) is a heading: it ends its own line and is never picked.
 */
function headingLines(items: PdfItem[]): Set<number> {
  const lines: { last: number; text: string }[] = [];
  let cur = "";
  items.forEach((it, k) => { cur += it.str; if (it.hasEOL || k === items.length - 1) { lines.push({ last: k, text: cur.trim() }); cur = ""; } });
  const lens = lines.map((l) => l.text.length).filter((n) => n > 0).sort((a, b) => a - b);
  const typical = lens[Math.floor(lens.length * 0.75)] ?? 0; // upper quartile: full body lines dominate it
  const out = new Set<number>();
  for (const l of lines) if (l.text && l.text.length < 0.75 * typical && !END.test(l.text) && !/-$/.test(l.text)) out.add(l.last);
  return out;
}

/** Sentences (and headings) of pages [first..last]; `pages[p]` holds page p's items. */
export function chunkLines(pages: PdfItem[][], index: number, first: number, last: number): PdfChunk {
  let text = "";
  const at: { page: number; item: number; start: number; len: number }[] = [];
  const heads: [number, number][] = []; // [start, end) of each heading line in `text`
  for (let p = first; p <= last; p++) {
    const items = pages[p] ?? [];
    const headEnds = headingLines(items);
    let lineStart = text.length;
    items.forEach((it, item) => {
      at.push({ page: p, item, start: text.length, len: it.str.length });
      text += it.str;
      if (headEnds.has(item)) { heads.push([lineStart, text.length]); text += " "; }
      else if (it.hasEOL) text += text.endsWith("-") ? "" : " ";
      if (it.hasEOL || headEnds.has(item)) lineStart = text.length;
    });
    if (!/\s$/.test(text)) text += " ";
  }
  const segsFor = (start: number, end: number): Seg[] => {
    const out: Seg[] = [];
    for (const a of at) {
      if (a.start + a.len <= start || a.start >= end || !a.len) continue;
      out.push({ page: a.page, item: a.item, from: Math.max(0, start - a.start), to: Math.min(a.len, end - a.start) });
    }
    return out;
  };
  const lines: Line[] = [];
  const segs: Seg[][] = [];
  const seg = new Intl.Segmenter("en", { granularity: "sentence" });
  let n = 0;
  const add = (raw: string, at: number, heading: boolean) => {
    const t = clean(raw);
    if (!t || (!heading && t.length < CONFIG.minSentenceChars)) return;
    const start = at + (raw.length - raw.trimStart().length);
    lines.push(heading ? { i: null, text: t, heading: true } : { i: n++, text: t, heading: false });
    segs.push(segsFor(start, at + raw.trimEnd().length));
  };
  // Sentences are found between headings, so a heading never joins a sentence.
  let pos = 0;
  for (const [hs, he] of [...heads, [text.length, text.length] as [number, number]]) {
    for (const part of seg.segment(text.slice(pos, hs))) add(part.segment, pos + part.index, false);
    if (he > hs) add(text.slice(hs, he), hs, true);
    pos = he;
  }
  return { index, first, last, lines, segs };
}

/** Plain text of the first pages, for the classifier. */
export const plainText = (pages: PdfItem[][], upto = pages.length) =>
  pages.slice(0, upto).map((p) => p.map((i) => i.str + (i.hasEOL ? "\n" : "")).join("")).join("\n");
