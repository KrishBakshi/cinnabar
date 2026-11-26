/**
 * The local classifier: what kind of page this is and how sure Cinnabar is. Runs on the user's computer and sends
 * nothing. Pure functions over a few features, so it can be tested without a browser.
 * Thresholds are ours to tune (CONFIG.autoReadAt / autoOfferAt); users never see them.
 */
export type Kind = "article" | "news" | "research" | "report" | "filing" | "book" | "resume" | "legal" | "docs" | "other";

export const KIND_LABEL: Record<Kind, string> = {
  article: "Article", news: "News", research: "Research paper", report: "Report", filing: "Financial filing",
  book: "Book", resume: "Resume", legal: "Legal document", docs: "Documentation", other: "Document",
};

/** Kinds Automatic reads on web pages. Legal, docs and resumes wait for ⌘⇧S. */
export const AUTO_KINDS = new Set<Kind>(["article", "news", "research", "report", "filing", "book"]);

/** Hosts and paths that are never automatic, whatever the classifier thinks. */
const NEVER_HOSTS = [
  "mail.google.com", "outlook.live.com", "outlook.office.com", "web.whatsapp.com", "slack.com", "discord.com", "messenger.com",
  "teams.microsoft.com", "x.com", "twitter.com", "facebook.com", "instagram.com", "tiktok.com", "threads.net", "bsky.app",
  "amazon.com", "ebay.com", "etsy.com", "walmart.com", "paypal.com", "duckduckgo.com", "bing.com", "calendar.google.com",
  "docs.google.com", "drive.google.com", "notion.so", "figma.com", "github.com",
];
const NEVER_PATH = /\/(search|cart|checkout|login|log-in|signin|sign-in|signup|account|settings|inbox|dashboard)(\/|$|\?)/i;

export interface Features {
  host: string;
  path: string;
  /** Words in the sentences Cinnabar would send. */
  words: number;
  paragraphs: number;
  /** Share of the main body's text that sits inside links. */
  linkDensity: number;
  /** <article>, articleBody, og:type=article or a JSON-LD article type. */
  articleMarkup: boolean;
  /** An author or a publish date in the page's metadata. */
  byline: boolean;
  /** citation_* meta, a DOI or an arXiv ID. */
  scholarly: boolean;
  news: boolean;
  /** Form fields inside the article body (a page that is mostly a form is not reading). */
  formFields: number;
  codeBlocks: number;
  headings: string[];
  /** The first ~2,000 words, lowercased. */
  text: string;
}

export interface Verdict { kind: Kind; confidence: number; never: boolean }

const has = (list: string[], re: RegExp) => list.some((h) => re.test(h));

export function neverAutomatic(host: string, path: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return NEVER_HOSTS.some((n) => h === n || h.endsWith("." + n)) || /(^|\.)google\.[a-z.]+$/.test(h) && /^\/search/.test(path) || NEVER_PATH.test(path);
}

/** What kind of text this is, from its words alone (used for PDFs too). */
export function kindOf(text: string, headings: string[] = [], hints: Partial<Features> = {}): { kind: Kind; strong: boolean } {
  const t = text.slice(0, 20000);
  const hs = headings.map((h) => h.toLowerCase());
  const research = hints.scholarly || (/\babstract\b/.test(t.slice(0, 4000)) && /\b(references|bibliography)\b/.test(t + hs.join(" ")))
    || /\b(doi:\s*10\.|arxiv:\s*\d{4}\.\d{4,5})/.test(t);
  if (research) return { kind: "research", strong: true };
  if (/\bform 10-[kq]\b|\bitem 1a\.?\s+risk factors\b|management['’]s discussion and analysis|\bannual report\b.*\bfiscal year\b/.test(t))
    return { kind: "filing", strong: true };
  const resumeHits = ["experience", "education", "skills", "employment", "work history", "projects", "certifications"]
    .filter((w) => hs.some((h) => h.startsWith(w)) || new RegExp(`(^|\\n|\\s{2})${w}\\b`).test(t.slice(0, 8000))).length;
  if (resumeHits >= 3 && (hints.words ?? countWords(t)) < 2000) return { kind: "resume", strong: true };
  if (/\b(this agreement|terms of (service|use)|privacy policy|hereinafter|governing law|indemnif)/.test(t.slice(0, 6000)))
    return { kind: "legal", strong: true };
  if ((hints.codeBlocks ?? 0) >= 3 || /\/(docs?|documentation|api|reference)\//.test(hints.path ?? "")) return { kind: "docs", strong: false };
  if (/\b(executive summary|key findings|white ?paper)\b/.test(t.slice(0, 8000))) return { kind: "report", strong: true };
  if (/\bchapter (\d+|one|two|three|[ivx]+)\b/.test(t.slice(0, 3000))) return { kind: "book", strong: false };
  if (hints.news) return { kind: "news", strong: true };
  return { kind: hints.articleMarkup || (hints.words ?? 0) >= 400 ? "article" : "other", strong: false };
}

export const countWords = (s: string) => (s.match(/\S+/g) ?? []).length;

/** Web pages: kind plus a confidence between 0 and 1. */
export function decide(f: Features): Verdict {
  // A page that is mostly a form (sign-up, checkout, settings) is not reading. Long prose with a comment box is.
  if (neverAutomatic(f.host, f.path) || (f.formFields > 6 && f.words < 600)) return { kind: "other", confidence: 0, never: true };
  if (f.words < 250) return { kind: "other", confidence: 0, never: false };
  const { kind, strong } = kindOf(f.text, f.headings, f);
  let c = 0.35 + 0.3 * Math.min(1, (f.words - 250) / 1000);
  if (f.articleMarkup) c += 0.2;
  if (f.byline) c += 0.1;
  if (strong) c += 0.15;
  if (f.paragraphs >= 4 && f.words / Math.max(1, f.paragraphs) >= 30) c += 0.1;
  if (f.linkDensity > 0.2) c -= Math.min(0.4, ((f.linkDensity - 0.2) / 0.3) * 0.4);
  return { kind, confidence: Math.max(0, Math.min(0.99, Math.round(c * 100) / 100)), never: false };
}

/** PDFs: no markup, so the text and page count carry it. */
export function decidePdf(text: string, pages: number): Verdict {
  const words = countWords(text);
  if (words < 120) return { kind: "other", confidence: 0, never: false }; // scanned or nearly empty
  const { kind, strong } = kindOf(text.toLowerCase(), [], { words });
  const c = strong ? 0.92 : words >= 600 ? 0.78 : 0.5;
  return { kind, confidence: pages > 0 ? c : 0, never: false };
}

/** The one red line in the PDF note. */
export const PDF_LINE: Record<Kind, string> = {
  research: "This looks like a research paper. Read it with highlights in Cinnabar reader?",
  resume: "This feels like a resume. See the experience, results and skills highlighted?",
  filing: "This looks like a financial filing. See the figures and risks that matter highlighted?",
  report: "This looks like a report. See its key findings highlighted?",
  legal: "This looks like a legal document. See the clauses that matter highlighted?",
  book: "This looks like a book. Read it with highlights in Cinnabar reader?",
  docs: "This looks like documentation. See the key steps highlighted?",
  news: "This looks like a news story. Read it with highlights in Cinnabar reader?",
  article: "This looks like an article. Read it with highlights in Cinnabar reader?",
  other: "Read this PDF with highlights in Cinnabar reader?",
};
