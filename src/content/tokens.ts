/** The locked White palette (light) and its dark counterpart. The note follows the page it sits on. */
import type { Role } from "../shared/types";

export interface Tokens {
  dark: boolean;
  surface: string;
  sunken: string;
  hair: string;
  ink: string;
  muted: string;
  acc: string;
  on: string;
  ok: string;
  fill: Record<Role, string>;
  mark: Record<Role, string>;
  /** The tab: liquid glass. Never filled red; only its ¶ and mark turn cinnabar while it works or needs you. */
  glass: string;
  glassHover: string;
  /** ¶ and the count on the tab: light grey at rest, a step darker on hover. Active still turns cinnabar. */
  glassInk: string;
  glassInkHover: string;
  /** Grey first-pass fill and the light band that sweeps across those lines while the model reads. */
  quick: string;
  sweep: string;
}

export const LIGHT: Tokens = {
  dark: false,
  surface: "#FFFFFF",
  sunken: "#F6F5F3",
  hair: "#E6E3DE",
  ink: "#1C1917",
  muted: "#68625D",
  acc: "#C23B22",
  on: "#FFFFFF",
  ok: "#2F7A44",
  fill: {
    thesis: "#F2D37C",
    evidence: "#CFDEBF",
    reference: "#F1CBB6",
    definition: "#DDD3E7",
    takeaway: "#C9DBE9",
  },
  mark: {
    thesis: "#B88A12",
    evidence: "#4F7A3A",
    reference: "#B4572E",
    definition: "#6E5A92",
    takeaway: "#2F6690",
  },
  glass:
    "background: linear-gradient(160deg, rgba(255,255,255,0.46), rgba(255,255,255,0.16)); backdrop-filter: blur(18px) saturate(180%); -webkit-backdrop-filter: blur(18px) saturate(180%); border: 1px solid rgba(255,255,255,0.28); box-shadow: inset 0 1px 0 rgba(255,255,255,0.45), inset 0 -1px 0 rgba(28,25,23,0.03), 0 0 0 0.5px rgba(28,25,23,0.06), 0 6px 20px rgba(28,25,23,0.08)",
  glassHover:
    "background: linear-gradient(160deg, rgba(255,255,255,0.50), rgba(255,255,255,0.20)); box-shadow: inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -1px 0 rgba(28,25,23,0.03), 0 0 0 0.5px rgba(28,25,23,0.07), 0 6px 20px rgba(28,25,23,0.1)",
  glassInk: "#A8A29C",
  glassInkHover: "#6E6862",
  quick: "rgba(150,146,140,0.26)",
  sweep: "rgba(255,255,255,0.7)",
};

export const DARK: Tokens = {
  dark: true,
  surface: "#1C1B19",
  sunken: "#0F0E0D",
  hair: "#2E2C29",
  ink: "#EDEBE7",
  muted: "#A29C95",
  acc: "#E2553A",
  on: "#141312",
  ok: "#7FC08E",
  fill: {
    thesis: "#5C4B17",
    evidence: "#2E4A2B",
    reference: "#5A2E20",
    definition: "#3D3350",
    takeaway: "#21384C",
  },
  mark: {
    thesis: "#E6C25A",
    evidence: "#9CC98A",
    reference: "#F0956E",
    definition: "#B9A6DA",
    takeaway: "#8DBBE0",
  },
  glass:
    "background: linear-gradient(160deg, rgba(48,46,43,0.50), rgba(28,27,25,0.26)); backdrop-filter: blur(18px) saturate(150%); -webkit-backdrop-filter: blur(18px) saturate(150%); border: 1px solid rgba(255,255,255,0.08); box-shadow: 0 6px 20px rgba(0,0,0,0.35)",
  // Same charcoal as rest, a little more present — never a white wash (that reads as paper on #000).
  glassHover:
    "background: linear-gradient(160deg, rgba(48,46,43,0.70), rgba(28,27,25,0.52)); backdrop-filter: blur(18px) saturate(140%); -webkit-backdrop-filter: blur(18px) saturate(140%); border: 1px solid rgba(255,255,255,0.10); box-shadow: 0 8px 22px rgba(0,0,0,0.4)",
  glassInk: "#A8A29C",
  glassInkHover: "#EDEBE7", // brightens on hover; the light theme's darker hover would fade into the charcoal glass
  quick: "rgba(200,196,190,0.18)",
  sweep: "rgba(255,255,255,0.16)",
};

/**
 * Chrome's PDF viewer is always dark, whatever the system theme (Chromium hardcodes its palette in
 * chrome/browser/resources/pdf: page area rgb(40,40,40), toolbar rgb(60,60,60), text rgb(241,241,241)). The card there
 * uses those greys so it reads as part of the viewer; the cinnabar header and role colours stay ours.
 */
export const CHROME_PDF: Tokens = {
  ...DARK,
  surface: "#3C3C3C",
  sunken: "#282828",
  hair: "#545454",
  ink: "#F1F1F1",
  muted: "#ABABAB",
};

/** The colours for this page: Chrome's PDF viewer, or the page's own light or dark. */
export function pageTokens(doc: Document = document): Tokens {
  if (doc.contentType === "application/pdf") return CHROME_PDF;
  return pageIsDark(doc) ? DARK : LIGHT;
}

function rgbLum(css: string): { lum: number; a: number } | null {
  const m = css.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255) as [number, number, number];
  return { lum: 0.2126 * r + 0.7152 * g + 0.0722 * b, a: m[4] !== undefined ? Number(m[4]) : 1 };
}

/** Is the page dark? Background first; if that is missing, color-scheme or light text. */
export function pageIsDark(doc: Document = document): boolean {
  const html = doc.documentElement;
  const scheme = html ? getComputedStyle(html).colorScheme : "";
  if (/\bdark\b/.test(scheme) && !/\blight\b/.test(scheme)) return true;
  const theme = (
    html?.getAttribute("data-theme") ||
    html?.getAttribute("data-color-mode") ||
    ""
  ).toLowerCase();
  if (theme.includes("dark") && !theme.includes("light")) return true;
  // Many sites only flip a class on <html> or <body> (qwen.ai: <html class="dark">).
  const cls = `${html?.className ?? ""} ${doc.body?.className ?? ""}`.toLowerCase();
  const hasDark = /(^|[\s_-])dark($|[\s_-])/.test(cls), hasLight = /(^|[\s_-])light($|[\s_-])/.test(cls);
  if (hasDark !== hasLight) return hasDark;
  for (const el of [doc.body, html]) {
    if (!el) continue;
    const bg = rgbLum(getComputedStyle(el).backgroundColor);
    if (!bg || bg.a < 0.5) continue;
    return bg.lum < 0.4;
  }
  // Body and html are transparent: the colour is painted by a wrapper. Take the first opaque background under
  // the middle of the viewport (our own host is skipped).
  const stack = doc.elementsFromPoint?.(Math.round(innerWidth / 2), Math.round(innerHeight / 2)) ?? [];
  for (const el of stack) {
    if ((el as HTMLElement).dataset?.cinnabar !== undefined) continue;
    const bg = rgbLum(getComputedStyle(el).backgroundColor);
    if (bg && bg.a >= 0.5) return bg.lum < 0.4;
  }
  const ink = rgbLum(getComputedStyle(doc.body ?? html).color);
  return !!ink && ink.a >= 0.5 && ink.lum > 0.6;
}

export const SERIF = "'Cinnabar Newsreader', 'Newsreader', Georgia, serif";
export const SANS =
  "'Cinnabar Instrument Sans', 'Instrument Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
export const MONO = "'Cinnabar Plex Mono', 'IBM Plex Mono', ui-monospace, Menlo, monospace";

/** @font-face rules must live in the document (they are ignored inside a shadow root); names are prefixed. */
export function fontFaces(url: (path: string) => string): string {
  const f = (family: string, file: string, weight: number, style = "normal") =>
    `@font-face{font-family:'${family}';src:url(${url(`fonts/${file}`)}) format('woff2');font-weight:${weight};font-style:${style};font-display:swap}`;
  return [
    f("Cinnabar Newsreader", "newsreader-400.woff2", 400),
    f("Cinnabar Newsreader", "newsreader-500.woff2", 500),
    f("Cinnabar Newsreader", "newsreader-400-italic.woff2", 400, "italic"),
    f("Cinnabar Instrument Sans", "instrument-sans-400.woff2", 400),
    f("Cinnabar Instrument Sans", "instrument-sans-500.woff2", 500),
    f("Cinnabar Instrument Sans", "instrument-sans-600.woff2", 600),
    f("Cinnabar Plex Mono", "plex-mono-400.woff2", 400),
    f("Cinnabar Plex Mono", "plex-mono-500.woff2", 500),
  ].join("\n");
}
