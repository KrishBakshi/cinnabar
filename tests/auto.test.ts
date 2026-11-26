import { describe, expect, test } from "bun:test";
import { decide, decidePdf, kindOf, neverAutomatic, type Features } from "../src/shared/classify";
import { CONFIG } from "../src/shared/config";
import { chunkCount, chunkLines, chunkUrl, type PdfItem } from "../src/shared/pdftext";
import { normalize } from "../src/shared/settings";
import { siteAnswer } from "../src/shared/util";

const base: Features = {
  host: "example-journal.com", path: "/essays/attention", words: 1400, paragraphs: 14, linkDensity: 0.05,
  articleMarkup: true, byline: true, scholarly: false, news: false, formFields: 0, codeBlocks: 0, headings: [],
  text: "most of what we read online is written to be skimmed",
};

describe("classifier", () => {
  test("a long article with markup and a byline is read by itself", () => {
    const v = decide(base);
    expect(v.kind).toBe("article");
    expect(v.confidence).toBeGreaterThanOrEqual(CONFIG.autoReadAt);
  });
  test("a long page without markup is only offered", () => {
    const v = decide({ ...base, articleMarkup: false, byline: false });
    expect(v.confidence).toBeGreaterThanOrEqual(CONFIG.autoOfferAt);
    expect(v.confidence).toBeLessThan(CONFIG.autoReadAt);
  });
  test("short pages, link lists and forms do nothing", () => {
    expect(decide({ ...base, words: 180 }).confidence).toBe(0);
    expect(decide({ ...base, articleMarkup: false, byline: false, linkDensity: 0.6 }).confidence).toBeLessThan(CONFIG.autoOfferAt);
    expect(decide({ ...base, words: 400, formFields: 9 }).never).toBe(true);
    expect(decide({ ...base, formFields: 9 }).never).toBe(false); // a long article with a comment form still counts
  });
  test("inboxes, social feeds, shops and search are never automatic", () => {
    expect(neverAutomatic("mail.google.com", "/")).toBe(true);
    expect(neverAutomatic("www.amazon.com", "/dp/123")).toBe(true);
    expect(neverAutomatic("www.google.com", "/search")).toBe(true);
    expect(neverAutomatic("example.com", "/checkout")).toBe(true);
    expect(neverAutomatic("aeon.co", "/essays/x")).toBe(false);
  });
  test("kinds from text", () => {
    expect(kindOf("abstract we study reading. ... references [1] simon").kind).toBe("research");
    expect(kindOf("form 10-k annual report item 1a. risk factors").kind).toBe("filing");
    expect(kindOf("jane doe\nexperience\nacme 2021\neducation\nb.des\nskills\nresearch", [], { words: 300 }).kind).toBe("resume");
    expect(kindOf("this agreement is made between the parties. governing law").kind).toBe("legal");
  });
  test("PDFs: strong kinds are sure, scans are not", () => {
    const paper = `Abstract. ${"We study how people read long articles online. ".repeat(40)} References`;
    expect(decidePdf(paper, 24)).toMatchObject({ kind: "research" });
    expect(decidePdf(paper, 24).confidence).toBeGreaterThanOrEqual(CONFIG.autoReadAt);
    expect(decidePdf("", 12).confidence).toBe(0);
  });
});

describe("sites", () => {
  test("answers follow subdomains; the longest match wins; unknown is undefined", () => {
    const sites = { "aeon.co": true, "linkedin.com": false, "blog.linkedin.com": true };
    expect(siteAnswer(sites, "www.aeon.co")).toBe(true);
    expect(siteAnswer(sites, "www.linkedin.com")).toBe(false);
    expect(siteAnswer(sites, "blog.linkedin.com")).toBe(true);
    expect(siteAnswer(sites, "arxiv.org")).toBeUndefined();
  });
  test("settings keep only true/false site answers and default to Automatic", () => {
    const s = normalize({ autoSites: { "aeon.co": true, "x.com": "yes", "": true } });
    expect(s.autoSites).toEqual({ "aeon.co": true });
    expect(normalize({}).when).toBe("auto");
  });
});

describe("PDF text", () => {
  const page = (...strs: string[]): PdfItem[] => strs.map((s) => ({ str: s, hasEOL: true }));
  const pages = [
    page("Most of what people read online is written to be skim-", "med rather than understood. Readers fixated on only a fraction", "of the words on a typical page."),
    page("As Herbert Simon put it, a wealth of information creates a poverty of attention."),
  ];
  test("sentences join lines and pages, and map back to the items they came from", () => {
    const c = chunkLines(pages, 0, 0, 1);
    expect(c.lines.map((l) => l.text)).toEqual([
      "Most of what people read online is written to be skim-med rather than understood.",
      "Readers fixated on only a fraction of the words on a typical page.",
      "As Herbert Simon put it, a wealth of information creates a poverty of attention.",
    ]);
    expect(c.segs[0]!.map((s) => s.item)).toEqual([0, 1]);
    expect(c.segs[2]).toEqual([{ page: 1, item: 0, from: 0, to: pages[1]![0]!.str.length }]);
    const s1 = c.segs[1]![0]!;
    expect(pages[0]![1]!.str.slice(s1.from)).toStartWith("Readers fixated");
  });
  test("short lines that don't end like a sentence are headings, never glued to the next sentence", () => {
    const body = "Most of what people read online is written to be skimmed rather than";
    const c = chunkLines([page("Reading Under Pressure", "Abstract", body, "understood by anyone at all, as the study shows.", "1 Introduction", body, "understood by them.")], 0, 0, 0);
    expect(c.lines.filter((l) => l.heading).map((l) => l.text)).toEqual(["Reading Under Pressure", "Abstract", "1 Introduction"]);
    expect(c.lines.filter((l) => !l.heading).map((l) => l.i)).toEqual([0, 1]);
    expect(c.lines[2]!.text).toStartWith("Most of what people");
  });
    test("the same items give the same lines (card and reader share one saved result)", () => {
    expect(chunkLines(pages, 0, 0, 1)).toEqual(chunkLines(structuredClone(pages), 0, 0, 1));
  });
  test("parts: 10 pages each, up to 60 pages; each part has its own address", () => {
    expect(chunkCount(24)).toBe(3);
    expect(chunkCount(300)).toBe(CONFIG.pdfMaxPages / CONFIG.pdfChunkPages);
    expect(chunkUrl("https://example.org/a.pdf#page=2", 1)).toBe("https://example.org/a.pdf?cinnabar-part=2");
  });
});
