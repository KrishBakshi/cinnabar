/**
 * Body finding and sentence extraction on small copies of real page structures (linkedom, no browser).
 * Each fixture keeps only what made a real page fail; tests/corpus has the full pages.
 */
import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { extract, findBody, isArticle } from "../src/content/extract";

const g = globalThis as any;
g.NodeFilter ??= { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };

/** Parses a page and makes it the global document, which extract() uses for tree walkers and ranges. */
function page(body: string) {
  const { document } = parseHTML(`<!DOCTYPE html><html><head></head><body>${body}</body></html>`);
  g.document = document;
  document.createRange = () => ({ setStart() {}, setEnd() {} }) as any;
  return document as unknown as Document;
}

const para = (topic: string, n = 3) =>
  `<p>${Array.from({ length: n }, (_, i) => `The ${topic} section makes point number ${i + 1} in a sentence long enough to count.`).join(" ")}</p>`;
const paras = (topic: string, count: number) => Array.from({ length: count }, (_, i) => para(`${topic} ${i + 1}`)).join("");

function read(doc: Document) {
  const body = findBody(doc);
  const lines = body ? extract(body) : [];
  return { body, lines, text: lines.filter((l) => !l.heading).map((l) => l.text).join(" ") };
}

describe("findBody and extract", () => {
  test("a layout class like post-with-sidebar is not noise (blogs.nvidia.com)", () => {
    const doc = page(`
      <main id="main" class="site-main"><div class="nvidia-container">
        <article class="post-with-sidebar grid w-full">
          <header class="entry-header"><h1>AWS and NVIDIA</h1><div class="nvb6-subtitle">A subtitle that is long enough to be a text block on its own, more than eighty characters.</div></header>
          <div class="nvidia-content"><div class="entry-content">${paras("body", 6)}</div></div>
        </article>
      </div></main>`);
    const { body, lines, text } = read(doc);
    expect(body).not.toBeNull();
    expect(isArticle(lines)).toBe(true);
    expect(text).toContain("body 6 section");
  });

  test("a real sidebar is still left out", () => {
    const doc = page(`
      <article><div class="entry-content">${paras("body", 6)}</div>
        <div class="sidebar">${para("sidebar")}</div>
        <div class="related-posts">${para("related")}</div>
      </article>`);
    const { lines, text } = read(doc);
    expect(isArticle(lines)).toBe(true);
    expect(text).toContain("body 1 section");
    expect(text).not.toContain("sidebar section");
    expect(text).not.toContain("related section");
  });

  test("the most specific content marker wins over main", () => {
    const doc = page(`
      <main><div class="byline">${para("byline", 1)}</div>
        <div class="post-content">${paras("body", 8)}</div>
      </main>`);
    const { body, text } = read(doc);
    expect(body?.className).toBe("post-content");
    expect(text).not.toContain("byline section");
  });

  test("a wrapper with a noisy name that holds the whole article is still read", () => {
    const doc = page(`<main><div class="has-comments">${paras("body", 6)}</div></main>`);
    expect(isArticle(read(doc).lines)).toBe(true);
  });

  test("a body that is itself one text block is read (arXiv abstract)", () => {
    const doc = page(`
      <main><div class="leftcolumn">
        <div class="authors">Authors: A. Person, B. Person, C. Person, D. Person, E. Person, F. Person, G. Person</div>
        <blockquote class="abstract">${para("abstract", 7).replace(/<\/?p>/g, "")}</blockquote>
      </div></main>`);
    const { body, lines } = read(doc);
    expect(body?.tagName).toBe("BLOCKQUOTE");
    expect(lines.filter((l) => !l.heading).length).toBe(7);
  });
});
