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
/** Visible text length: code and data in script, style and template elements is not text (aws.amazon.com footers). */
const textLen = (el: Element) => {
  let n = clean(el.textContent ?? "").length;
  for (const x of el.querySelectorAll("script, style, noscript, template")) n -= clean(x.textContent ?? "").length;
  return Math.max(0, n);
};
const depth = (el: Element) => { let d = 0; for (let x: Element | null = el; x; x = x.parentElement) d++; return d; };
/**
 * Judged per id or class token, so one modifier class can't make a whole article look like a sidebar. The page's own
 * <article> tag outranks a class-name guess (Substack's article.newsletter-post): it is noise only as a comment, which
 * some themes also mark up as <article>.
 */
const noisy = (el: Element) => {
  const tokens = `${el.id} ${typeof el.className === "string" ? el.className : ""}`.split(/\s+/).map((t) => t.replace(MODIFIER, ""));
  return el.tagName === "ARTICLE" ? tokens.some((t) => /(^|[_-])comments?([_-]|$)/i.test(t)) : tokens.some((t) => NOISE.test(t));
};

/**
 * A heading is short and doesn't end with a full stop. An h1–h4 that is long, or ends like a sentence, is prose a site
 * styled with a heading tag (palantir.com letters) and is read like a paragraph. Question headings stay headings.
 */
const isHeading = (el: Element) => {
  if (!/^H[1-4]$/.test(el.tagName)) return false;
  const t = clean(el.textContent ?? "");
  return t.length <= CONFIG.maxHeadingChars && !(t.length >= MIN_SENTENCE && /\.["”’)]?$/.test(t));
};

/** Elements that hold blocks of their own. */
const NESTED = "p, div, blockquote, li, h1, h2, h3, h4, td";
const isBox = (el: Element) => el.tagName === "DIV" || el.tagName === "TD";

/** A div's or table cell's loose text: what is not inside a block nested in it. */
function looseLen(el: Element): number {
  let n = textLen(el);
  for (const d of el.querySelectorAll(NESTED)) if (d.parentElement?.closest(NESTED) === el) n -= textLen(d);
  return n;
}

/**
 * A div or table cell is a text block when its loose text is long and is most of what it holds: a text-only div
 * (arXiv abstracts, status pages), or an essay in a table cell with a quote inside (paulgraham.com, <td><font> with
 * <br> paragraphs). Layout wrappers hold their text in nested blocks, so they don't qualify.
 */
const boxText = (el: Element) => {
  const loose = looseLen(el);
  return loose > 80 && loose >= textLen(el) / 2 ? loose : 0;
};

/** Text-bearing blocks and the length each adds: long paragraphs, quotes, prose headings, text-holding boxes. */
function textBlocks(root: ParentNode): { el: Element; n: number }[] {
  const out: { el: Element; n: number }[] = [];
  for (const el of root.querySelectorAll("p, blockquote, div, td, h1, h2, h3, h4")) {
    if (isHeading(el)) continue;
    const n = isBox(el) ? boxText(el) : textLen(el);
    if (n > 80) out.push({ el, n });
  }
  return out;
}

/**
 * 1. Use the page's own article marker if one holds most of the text. When several do, the deepest is the most
 *    specific: `.entry-content` over the `article` around it, `article` over `main` with related posts beside it.
 * 2. Otherwise take the deepest element holding at least 70% of the long-block text, skipping footers, sidebars etc.
 */
export function findBody(doc: Document = document): Element | null {
  const blocks = textBlocks(doc.body ?? doc).filter((b) => !b.el.closest(SKIP));
  if (!blocks.length) return null;
  const total = blocks.reduce((a, b) => a + b.n, 0);
  let marked: Element | null = null;
  for (const m of doc.querySelectorAll(MARKERS.join(","))) {
    const inside = blocks.filter((b) => m.contains(b.el)).reduce((a, b) => a + b.n, 0);
    if (inside >= 0.6 * total && !noisy(m) && (!marked || depth(m) > depth(marked))) marked = m;
  }
  if (marked) return marked;
  const mass = new Map<Element, number>();
  for (const { el: b, n } of blocks) {
    for (let el = b.parentElement; el && el !== doc.documentElement; el = el.parentElement) mass.set(el, (mass.get(el) ?? 0) + n);
  }
  let best: Element | null = null;
  for (const [el, m] of mass) {
    if (m < 0.7 * total || noisy(el)) continue;
    if (!best || depth(el) > depth(best)) best = el;
  }
  return best;
}

/** True when the text node sits in another chosen block, which reads it itself. */
const insideOther = (n: Node, el: Element, others: Set<Element>) => {
  for (let x = n.parentElement; x && x !== el; x = x.parentElement) if (others.has(x)) return true;
  return false;
};

/**
 * The block's text and where each text node starts in it. A <br> adds a line break, which ends a sentence, so lines
 * split by <br> (a date above an essay, <br><br> paragraphs) don't run together. The break belongs to no node;
 * rangeFor() maps offsets inside it to the end of the text before it. Text in another chosen block is left to that
 * block, so each piece is read once. Filtering happens here, not in a walker filter, so every DOM behaves alike.
 */
function textNodes(el: Element, others: Set<Element>) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const nodes: { n: Text; start: number }[] = [];
  let s = "";
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 1) { if ((n as Element).tagName === "BR" && !insideOther(n, el, others)) s += "\n"; continue; }
    if (n.parentElement?.closest("script,style,noscript") || insideOther(n, el, others)) continue;
    nodes.push({ n: n as Text, start: s.length });
    // A line break inside text shows as a space (hard-wrapped HTML like paulgraham.com), so it must not end a
    // sentence: only <br> does. One character for one, so offsets into the node stay exact.
    s += (n.nodeValue ?? "").replace(/[\n\r\t\f\v]/g, " ");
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
  // A wrapper with a noisy name that holds nearly all the body is the article itself, misnamed. Comments can
  // outweigh the post they sit under, so half is not enough.
  const most = 0.8 * textLen(body);
  const noise = new Map<Element, boolean>();
  const isNoise = (x: Element) => {
    if (!noise.has(x)) noise.set(x, noisy(x) && textLen(x) < most);
    return noise.get(x)!;
  };
  // The body itself counts when it is a single text block (an arXiv abstract's blockquote).
  const blocks = [body, ...body.querySelectorAll(BLOCKS)].filter((el) => {
    if (!el.matches(BLOCKS)) return false;
    for (let x: Element | null = el; x && x !== body; x = x.parentElement) if (x.matches(SKIP) || isNoise(x)) return false;
    if (el.matches("li, blockquote") && el.querySelector("p, li")) return false;
    if (isBox(el) && !boxText(el)) return false;
    return true;
  });
  const chosen = new Set(blocks);
  for (const el of blocks) {
    const { s, nodes } = textNodes(el, chosen);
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
