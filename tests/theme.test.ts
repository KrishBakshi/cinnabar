/**
 * pageIsDark / pageTokens: how Cinnabar decides a page is dark. The browser pieces (getComputedStyle,
 * elementsFromPoint, the viewport size) are stubbed with plain objects, so this checks the order of the decision,
 * not CSS. Real pages are in tests/corpus/dark-sites.ts.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CHROME_PDF, DARK, LIGHT, pageIsDark, pageTokens } from "../src/content/tokens";

type Fake = { className?: string; attrs?: Record<string, string>; bg?: string; color?: string; scheme?: string; cinnabar?: boolean };
const T = "rgba(0, 0, 0, 0)";
const el = (f: Fake = {}) => ({
  className: f.className ?? "",
  dataset: f.cinnabar ? { cinnabar: "" } : {},
  getAttribute: (n: string) => f.attrs?.[n] ?? null,
  _f: f,
});
type FakeEl = ReturnType<typeof el>;

/** A document: html and body, plus what sits under the middle of the viewport (top first). */
function doc(html: Fake, body: Fake, stack: Fake[] = [], contentType = "text/html") {
  const h = el(html), b = el(body);
  return {
    documentElement: h, body: b, contentType,
    elementsFromPoint: () => stack.map(el),
  } as unknown as Document;
}

const g = globalThis as Record<string, unknown>;
let saved: Record<string, unknown>;
beforeEach(() => {
  saved = { getComputedStyle: g.getComputedStyle, innerWidth: g.innerWidth, innerHeight: g.innerHeight };
  g.innerWidth = 1280; g.innerHeight = 800;
  g.getComputedStyle = (e: FakeEl) => ({ backgroundColor: e._f.bg ?? T, color: e._f.color ?? "rgb(0, 0, 0)", colorScheme: e._f.scheme ?? "normal" });
});
afterEach(() => Object.assign(g, saved));

describe("pageIsDark", () => {
  test("plain light page", () => expect(pageIsDark(doc({}, { bg: "rgb(255, 255, 255)" }))).toBe(false));
  test("body background decides", () => expect(pageIsDark(doc({}, { bg: "rgb(0, 0, 0)" }))).toBe(true));
  test("html background is used when body is transparent", () =>
    expect(pageIsDark(doc({ bg: "rgb(20, 20, 20)" }, {}))).toBe(true));
  test("color-scheme: dark", () => expect(pageIsDark(doc({ scheme: "dark" }, {}))).toBe(true));
  test("color-scheme: light dark is not a dark page by itself", () =>
    expect(pageIsDark(doc({ scheme: "light dark" }, { bg: "rgb(255, 255, 255)" }))).toBe(false));
  test("data-theme=dark", () => expect(pageIsDark(doc({ attrs: { "data-theme": "dark" } }, {}))).toBe(true));
});

describe("class on html or body (qwen.ai: <html class=dark>)", () => {
  test("dark class wins over transparent backgrounds and black text", () =>
    expect(pageIsDark(doc({ className: "dark" }, { color: "rgb(0, 0, 0)" }))).toBe(true));
  test("class on body works too", () => expect(pageIsDark(doc({}, { className: "theme-dark" }))).toBe(true));
  test("light class keeps a transparent page light even with a dark wrapper under it", () =>
    expect(pageIsDark(doc({ className: "light" }, {}, [{ bg: "rgb(0, 0, 0)" }]))).toBe(false));
  test("both dark and light classes are ambiguous: falls through to the background", () => {
    expect(pageIsDark(doc({ className: "dark light" }, { bg: "rgb(255, 255, 255)" }))).toBe(false);
    expect(pageIsDark(doc({ className: "dark light" }, { bg: "rgb(0, 0, 0)" }))).toBe(true);
  });
  test("words that only contain dark do not count", () =>
    expect(pageIsDark(doc({ className: "darkroom darkness" }, { bg: "rgb(255, 255, 255)" }))).toBe(false));
});

describe("wrapper-painted background", () => {
  test("transparent body and html: the first opaque element under the viewport centre decides", () =>
    expect(pageIsDark(doc({}, {}, [{}, { bg: "rgb(0, 0, 0)" }, { bg: "rgb(255, 255, 255)" }]))).toBe(true));
  test("a light wrapper stays light", () =>
    expect(pageIsDark(doc({}, { color: "rgb(240, 240, 240)" }, [{ bg: "rgb(255, 255, 255)" }]))).toBe(false));
  test("Cinnabar's own host is skipped", () =>
    expect(pageIsDark(doc({}, {}, [{ cinnabar: true, bg: "rgb(255, 255, 255)" }, { bg: "rgb(0, 0, 0)" }]))).toBe(true));
  test("a mostly transparent layer is not a background", () =>
    expect(pageIsDark(doc({}, {}, [{ bg: "rgba(255, 255, 255, 0.2)" }, { bg: "rgb(0, 0, 0)" }]))).toBe(true));
  test("nothing opaque anywhere: light text on the body means dark, otherwise light", () => {
    expect(pageIsDark(doc({}, { color: "rgb(240, 240, 240)" }, [{}]))).toBe(true);
    expect(pageIsDark(doc({}, { color: "rgb(20, 20, 20)" }, [{}]))).toBe(false);
  });
});

describe("pageTokens", () => {
  test("picks the palette", () => {
    expect(pageTokens(doc({}, { bg: "rgb(255, 255, 255)" }))).toBe(LIGHT);
    expect(pageTokens(doc({ className: "dark" }, {}))).toBe(DARK);
  });
  test("Chrome's PDF viewer is always its own dark palette", () =>
    expect(pageTokens(doc({}, { bg: "rgb(255, 255, 255)" }, [], "application/pdf"))).toBe(CHROME_PDF));
  test("dark tab ink brightens on hover, light darkens", () => {
    const lum = (h: string) => parseInt(h.slice(1, 3), 16);
    expect(lum(DARK.glassInkHover)).toBeGreaterThan(lum(DARK.glassInk));
    expect(lum(LIGHT.glassInkHover)).toBeLessThan(lum(LIGHT.glassInk));
  });
});
