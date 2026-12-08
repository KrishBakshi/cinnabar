/**
 * Body finding and sentence extraction on small copies of real page structures (linkedom, no browser).
 * Each fixture keeps only what made a real page fail; tests/corpus has the full pages.
 */
import { describe, expect, test } from "bun:test";
import { parseHTML } from "linkedom";
import { extract, findBody, isArticle } from "../src/content/extract";

const g = globalThis as any;
g.NodeFilter ??= { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };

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

  test("prose set in heading tags is read, and a cookie panel never is (palantir.com letters)", () => {
    const prose = (n: number) => para(`letter ${n}`, 4).replace(/<\/?p>/g, "");
    const doc = page(`
      <main><section id="letter-hero"><h1>In Defense of Europe</h1></section>
        <section id="letter-paragraph"><div class="text">
          ${[1, 2, 3, 4, 5, 6].map((n) => `<h3>${prose(n)}</h3>`).join("")}
          <h3>A short heading stays a heading</h3>
          <h3>Is a question heading still a heading?</h3>
          <h3>A short paragraph in a heading tag ends like a sentence.</h3>
        </div></section>
      </main>
      <div id="onetrust-consent-sdk"><div id="onetrust-pc-sdk" class="otPcTab"><div class="ot-tab-desc">
        ${paras("cookie", 8)}
      </div></div></div>`);
    const { lines, text } = read(doc);
    expect(isArticle(lines)).toBe(true);
    expect(text).toContain("letter 6 section");
    expect(text).not.toContain("cookie");
    expect(lines.filter((l) => l.heading).map((l) => l.text))
      .toEqual(["In Defense of Europe", "A short heading stays a heading", "Is a question heading still a heading?"]);
    expect(text).toContain("A short paragraph in a heading tag ends like a sentence.");
  });

  test("a consent dialog is skipped even when it is the longest text on the page", () => {
    const doc = page(`
      <article>${paras("body", 5)}</article>
      <div role="dialog" aria-modal="true">${paras("consent", 10)}</div>`);
    const { text } = read(doc);
    expect(text).toContain("body 5 section");
    expect(text).not.toContain("consent");
  });

  test("an essay in table cells with <br> paragraphs is read, one sentence per line (paulgraham.com)", () => {
    const prose = (n: number) => para(`essay ${n}`, 3).replace(/<\/?p>/g, "");
    const doc = page(`
      <table><tr><td><img src="nav.gif"></td><td>
        <table><tr><td><font size="2" face="verdana">November 2022<br><br>${[1, 2, 3].map(prose).join("<br><br>")}</font></td></tr></table>
      </td></tr></table>`);
    const { lines } = read(doc);
    const s = lines.filter((l) => !l.heading).map((l) => l.text);
    expect(isArticle(lines)).toBe(true);
    expect(s.length).toBe(9);
    expect(s[0]).toStartWith("The essay 1 section");
  });

  test("loose text around a quote is read, and the quote only once (paulgraham.com/greatwork)", () => {
    const prose = (n: number) => para(`essay ${n}`, 3).replace(/<\/?p>/g, "");
    const doc = page(`
      <table><tr><td><font>${prose(1)}<br><br>
        <blockquote>The best lack all conviction, while the worst are full of passionate intensity, as the poem says.</blockquote>
        ${prose(2)}<br><br>${prose(3)}</font></td></tr></table>`);
    const s = read(doc).lines.filter((l) => !l.heading).map((l) => l.text);
    expect(s.filter((t) => t.startsWith("The essay")).length).toBe(9);
    expect(s.filter((t) => t.startsWith("The best lack")).length).toBe(1);
  });

  test("an <article> named like a newsletter box is still the article (Substack)", () => {
    const doc = page(`
      <div class="single-post-container"><article class="typography newsletter-post post">
        <div class="available-content"><div class="body markup">${paras("post", 3)}</div></div>
      </article>
      <div class="comment-list">${paras("comment", 6)}</div></div>`);
    const { lines, text } = read(doc);
    expect(isArticle(lines)).toBe(true);
    expect(text).toContain("post 3 section");
    expect(text).not.toContain("comment");
  });

  test("an <article> that is a comment is still noise", () => {
    const doc = page(`<main><div class="entry-content">${paras("body", 6)}</div>
      <article class="comment">${para("comment")}</article></main>`);
    expect(read(doc).text).not.toContain("comment");
  });

  test("line breaks inside the source text are spaces, not sentence ends (hard-wrapped HTML)", () => {
    const wrapped = "If you collected lists of techniques for doing great work in a lot\nof different fields, what would the\nintersection look like? I decided to find out by making it.\nThe answer turned out to be longer than I\nexpected, and stranger too.";
    const doc = page(`<article><p>${wrapped}</p>${paras("body", 4)}</article>`);
    const s = read(doc).lines.filter((l) => !l.heading).map((l) => l.text);
    expect(s.slice(0, 3)).toEqual([
      "If you collected lists of techniques for doing great work in a lot of different fields, what would the intersection look like?",
      "I decided to find out by making it.",
      "The answer turned out to be longer than I expected, and stranger too.",
    ]);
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
