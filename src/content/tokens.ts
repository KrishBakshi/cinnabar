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
  glass: string;
  glassInk: string;
}

export const LIGHT: Tokens = {
  dark: false, surface: "#FFFFFF", sunken: "#F6F5F3", hair: "#E6E3DE", ink: "#1C1917", muted: "#68625D",
  acc: "#C23B22", on: "#FFFFFF", ok: "#2F7A44",
  fill: { thesis: "#F2D37C", evidence: "#CFDEBF", reference: "#F1CBB6", definition: "#DDD3E7", takeaway: "#C9DBE9" },
  mark: { thesis: "#B88A12", evidence: "#4F7A3A", reference: "#B4572E", definition: "#6E5A92", takeaway: "#2F6690" },
  glass: "background: rgba(255,255,255,0.55); backdrop-filter: blur(14px) saturate(160%); -webkit-backdrop-filter: blur(14px) saturate(160%); border: 1px solid rgba(28,25,23,0.10); box-shadow: 0 4px 16px rgba(28,25,23,0.08)",
  glassInk: "rgba(28,25,23,0.72)",
};

export const DARK: Tokens = {
  dark: true, surface: "#1C1B19", sunken: "#0F0E0D", hair: "#2E2C29", ink: "#EDEBE7", muted: "#A29C95",
  acc: "#E2553A", on: "#141312", ok: "#7FC08E",
  fill: { thesis: "#5C4B17", evidence: "#2E4A2B", reference: "#5A2E20", definition: "#3D3350", takeaway: "#21384C" },
  mark: { thesis: "#E6C25A", evidence: "#9CC98A", reference: "#F0956E", definition: "#B9A6DA", takeaway: "#8DBBE0" },
  glass: "background: rgba(28,27,25,0.50); backdrop-filter: blur(14px) saturate(140%); -webkit-backdrop-filter: blur(14px) saturate(140%); border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 4px 16px rgba(0,0,0,0.35)",
  glassInk: "rgba(237,235,231,0.85)",
};

/** Is the page dark? Reads the first non-transparent background up from the body. */
export function pageIsDark(doc: Document = document): boolean {
  // Chrome's PDF viewer is grey around white pages: the PDF card stays light, as designed.
  if (doc.contentType === "application/pdf") return false;
  for (const el of [doc.body, doc.documentElement]) {
    if (!el) continue;
    const m = getComputedStyle(el).backgroundColor.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) continue;
    const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.4;
  }
  return false;
}

export const SERIF = "'Cinnabar Newsreader', 'Newsreader', Georgia, serif";
export const SANS = "'Cinnabar Instrument Sans', 'Instrument Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
export const MONO = "'Cinnabar Plex Mono', 'IBM Plex Mono', ui-monospace, Menlo, monospace";

/** @font-face rules must live in the document (they are ignored inside a shadow root); names are prefixed. */
export function fontFaces(url: (path: string) => string): string {
  const f = (family: string, file: string, weight: number, style = "normal") =>
    `@font-face{font-family:'${family}';src:url(${url(`fonts/${file}`)}) format('woff2');font-weight:${weight};font-style:${style};font-display:swap}`;
  return [
    f("Cinnabar Newsreader", "newsreader-400.woff2", 400), f("Cinnabar Newsreader", "newsreader-500.woff2", 500),
    f("Cinnabar Newsreader", "newsreader-400-italic.woff2", 400, "italic"),
    f("Cinnabar Instrument Sans", "instrument-sans-400.woff2", 400), f("Cinnabar Instrument Sans", "instrument-sans-500.woff2", 500),
    f("Cinnabar Instrument Sans", "instrument-sans-600.woff2", 600),
    f("Cinnabar Plex Mono", "plex-mono-400.woff2", 400), f("Cinnabar Plex Mono", "plex-mono-500.woff2", 500),
  ].join("\n");
}
