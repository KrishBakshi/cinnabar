import { CONFIG } from "../shared/config";
import type { Line } from "../shared/types";

/** A sentence on the page: what is sent to the model, plus where it lives so it can be highlighted. */
export interface PageLine extends Line {
  range?: Range;
}

/** Never part of an article. Dialogs and consent panels (OneTrust and the like) sit in the page with real paragraphs. */
const SKIP = "nav,aside,footer,form,header,figure,button,script,style,noscript,"
  + "dialog,[role=dialog],[role=alertdialog],[aria-modal=true],[id*=consent],[class*=consent],[id*=onetrust]";
const NOISE = /(^|[_-])(footer|sidebar|related|comment|comments|newsletter|promo|share|social|subscribe|advert|ad-|cookie)([_-]|$)/i;
/** Layout modifiers name a feature of the element, not what it is: post-with-sidebar, has-comments, no-share. */
const MODIFIER = /(^|[_-])(with|has|no|without)[_-][a-z0-9]+/gi;
/** Containers that sites use for the article text. The deepest one that holds most of the text wins. */
const MARKERS = [
  '[itemprop="articleBody"]', ".entry-content", ".post-content", ".post-body", ".article-body", ".article-content",
  ".story-body", "article", ".abstract", "main",
];
const BLOCKS = "h1, h2, h3, h4, p, li, blockquote, div, td";
const MIN_SENTENCE = CONFIG.minSentenceChars;

export const clean = (s: string) => s.replace(/[​-‍ ]/g, " ").replace(/\s+/g, " ").trim();
const textLen = (el: Element) => clean(el.textContent ?? "").length;
const depth = (el: Element) => { let d = 0; for (let x: Element | null = el; x; x = x.parentElement) d++; return d; };
/** Judged per id or class token, so one modifier class can't make a whole article look like a sidebar. */
const noisy = (el: Element) =>
  `${el.id} ${typeof el.className === "string" ? el.className : ""}`.split(/\s+/).some((t) => NOISE.test(t.replace(MODIFIER, "")));

/**
 * A heading is short and doesn't end with a full stop. An h1–h4 that is long, or ends like a sentence, is prose a site
 * styled with a heading tag (palantir.com letters) and is read like a paragraph. Question headings stay headings.
 */
const isHeading = (el: Element) => {
  if (!/^H[1-4]$/.test(el.tagName)) return false;
  const t = clean(el.textContent ?? "");
  return t.length <= CONFIG.maxHeadingChars && !(t.length >= MIN_SENTENCE && /\.["”’)]?$/.test(t));
};

/** Elements that hold other blocks. A div or table cell without any of these inside is itself a text block. */
const INNER = "p, div, blockquote, li, h1, h2, h3, h4";
/**
 * A container with only inline content inside: a text-only div (arXiv abstracts, status pages) or a table cell
 * holding prose (old-web layouts like paulgraham.com, where an essay is a <td><font> with <br> paragraphs).
 */
const textOnly = (el: Element) =>
  el.tagName === "DIV" ? !el.querySelector(INNER) : el.tagName === "TD" ? !el.querySelector(`${INNER}, td`) : true;

/** Text-bearing blocks: long paragraphs, plus quotes, text-only divs and table cells, and prose headings. */
function textBlocks(root: ParentNode): Element[] {
  return [...root.querySelectorAll("p, blockquote, div, td, h1, h2, h3, h4")].filter((el) => {
    if (isHeading(el) || !textOnly(el)) return false;
    return textLen(el) > 80;
  });
}

/**
 * 1. Use the page's own article marker if one holds most of the text. When several do, the deepest is the most
 *    specific: `.entry-content` over the `article` around it, `article` over `main` with related posts beside it.
 * 2. Otherwise take the deepest element holding at least 70% of the long-block text, skipping footers, sidebars etc.
 */
export function findBody(doc: Document = document): Element | null {
  const blocks = textBlocks(doc.body ?? doc).filter((b) => !b.closest(SKIP));
  if (!blocks.length) return null;
  const total = blocks.reduce((a, b) => a + textLen(b), 0);
  let marked: Element | null = null;
  for (const m of doc.querySelectorAll(MARKERS.join(","))) {
    const inside = blocks.filter((b) => m.contains(b)).reduce((a, b) => a + textLen(b), 0);
    if (inside >= 0.6 * total && !noisy(m) && (!marked || depth(m) > depth(marked))) marked = m;
  }
  if (marked) return marked;
  const mass = new Map<Element, number>();
  for (const b of blocks) {
    const n = textLen(b);
    for (let el = b.parentElement; el && el !== doc.documentElement; el = el.parentElement) mass.set(el, (mass.get(el) ?? 0) + n);
  }
  let best: Element | null = null;
  for (const [el, m] of mass) {
    if (m < 0.7 * total || noisy(el)) continue;
    if (!best || depth(el) > depth(best)) best = el;
  }
  return best;
}

/**
 * The block's text and where each text node starts in it. A <br> adds a line break, which ends a sentence, so lines
 * split by <br> (a date above an essay, <br><br> paragraphs) don't run together. The break belongs to no node;
 * rangeFor() maps offsets inside it to the end of the text before it.
 */
function textNodes(el: Element) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) =>
      n.nodeType === 1
        ? ((n as Element).tagName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)
        : n.parentElement?.closest("script,style,noscript") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes: { n: Text; start: number }[] = [];
  let s = "";
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 1) { s += "\n"; continue; }
    nodes.push({ n: n as Text, start: s.length });
    s += n.nodeValue ?? "";
  }
  return { s, nodes };
}

function rangeFor(nodes: { n: Text; start: number }[], start: number, end: number): Range {
  const at = (off: number): [Text, number] => {
    for (let j = nodes.length - 1; j >= 0; j--) {
      const x = nodes[j]!;
      if (x.start <= off) return [x.n, Math.min(off - x.start, x.n.nodeValue?.length ?? 0)];
    }
    return [nodes[0]!.n, 0];
  };
  const r = document.createRange();
  r.setStart(...at(start));
  r.setEnd(...at(end));
  return r;
}

/** Number every sentence in reading order. Headings are kept for context with i = null and are never picked. */
export function extract(body: Element): PageLine[] {
  const seg = new Intl.Segmenter("en", { granularity: "sentence" });
  const out: PageLine[] = [];
  let i = 0;
  // A wrapper with a noisy name that holds half the body or more is the article itself, not a box beside it.
  const half = textLen(body) / 2;
  const noise = new Map<Element, boolean>();
  const isNoise = (x: Element) => {
    if (!noise.has(x)) noise.set(x, noisy(x) && textLen(x) < half);
    return noise.get(x)!;
  };
  // The body itself counts when it is a single text block (an arXiv abstract's blockquote).
  const blocks = [body, ...body.querySelectorAll(BLOCKS)].filter((el) => {
    if (!el.matches(BLOCKS)) return false;
    for (let x: Element | null = el; x && x !== body; x = x.parentElement) if (x.matches(SKIP) || isNoise(x)) return false;
    if (el.matches("li, blockquote") && el.querySelector("p, li")) return false;
    if ((el.tagName === "DIV" || el.tagName === "TD") && (!textOnly(el) || textLen(el) <= 80)) return false;
    return true;
  });
  for (const el of blocks) {
    const { s, nodes } = textNodes(el);
    if (!nodes.length || clean(s).length < 2) continue;
    if (isHeading(el)) { out.push({ i: null, heading: true, text: clean(s) }); continue; }
    for (const part of seg.segment(s)) {
      const raw = part.segment;
      const text = clean(raw);
      if (text.length < MIN_SENTENCE) continue;
      const start = part.index + (raw.length - raw.trimStart().length);
      out.push({ i: i++, heading: false, text, range: rangeFor(nodes, start, part.index + raw.trimEnd().length) });
    }
  }
  return out;
}

/** Too few sentences or characters is not treated as an article. */
export function isArticle(lines: PageLine[]): boolean {
  const s = lines.filter((l) => !l.heading);
  return s.length >= CONFIG.minArticleSentences && s.reduce((a, l) => a + l.text.length, 0) >= CONFIG.minArticleChars;
}
