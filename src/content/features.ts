/** Reads the classifier's features from the page. Local only; nothing here is sent anywhere. */
import { countWords, type Features } from "../shared/classify";
import type { PageLine } from "./extract";

const ARTICLE_TYPES = /^(Article|NewsArticle|BlogPosting|ScholarlyArticle|Report|TechArticle|AnalysisNewsArticle|OpinionNewsArticle|ReportageNewsArticle)$/;
const NEWS_TYPES = /NewsArticle$/;

function jsonLdTypes(doc: Document): string[] {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    const t = o["@type"];
    if (typeof t === "string") out.push(t); else if (Array.isArray(t)) out.push(...t.filter((v): v is string => typeof v === "string"));
    if (o["@graph"]) walk(o["@graph"]);
  };
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(s.textContent ?? "")); } catch { /* broken JSON-LD is common */ }
  }
  return out;
}

const meta = (doc: Document, sel: string) => !!doc.querySelector(sel);

export function pageFeatures(doc: Document, body: Element | null, lines: PageLine[]): Features {
  const sentences = lines.filter((l) => !l.heading).map((l) => l.text);
  const all = sentences.join(" ");
  const types = jsonLdTypes(doc);
  const bodyText = (body?.textContent ?? "").replace(/\s+/g, " ").length || 1;
  const linkText = body ? [...body.querySelectorAll("a")].reduce((a, el) => a + (el.textContent ?? "").replace(/\s+/g, " ").length, 0) : 0;
  const ogType = doc.querySelector<HTMLMetaElement>('meta[property="og:type"]')?.content ?? "";
  const words = countWords(all);
  return {
    host: location.hostname,
    path: location.pathname,
    words,
    paragraphs: body ? body.querySelectorAll("p").length : 0,
    linkDensity: Math.min(1, linkText / bodyText),
    articleMarkup: !!doc.querySelector('article, [itemprop="articleBody"]') || ogType === "article" || types.some((t) => ARTICLE_TYPES.test(t)),
    byline: meta(doc, 'meta[name="author"], meta[property="article:author"], meta[property="article:published_time"], [rel="author"], time[datetime], [itemprop="author"]'),
    scholarly: meta(doc, 'meta[name="citation_title"], meta[name="citation_doi"], meta[name="dc.identifier"]') || /arxiv\.org|doi\.org/.test(location.hostname),
    news: types.some((t) => NEWS_TYPES.test(t)) || ogType === "news",
    // Inside the article only: newsletter boxes, search and cookie banners elsewhere on the page don't count.
    formFields: body ? body.querySelectorAll("input:not([type=hidden]):not([type=search]), textarea, select").length : 0,
    codeBlocks: body ? body.querySelectorAll("pre").length : 0,
    headings: lines.filter((l) => l.heading).map((l) => l.text.toLowerCase()),
    text: sentences.join("\n").split(/\s+/).slice(0, 2000).join(" ").toLowerCase(),
  };
}
