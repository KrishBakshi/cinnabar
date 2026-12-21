/**
 * Fails if dist/ is missing a file Chrome needs to load the unpacked extension.
 * `bun run build` only warns when an icon or font is absent, so the merge build runs this after it.
 */
import { existsSync, statSync } from "node:fs";

const need = [
  "manifest.json",
  "background.js",
  "content.js",
  "auto.js",
  "options.js",
  "options.html",
  "offscreen.js",
  "offscreen.html",
  "reader.js",
  "reader.html",
  "pdf.worker.min.mjs",
  "icons/16.png",
  "icons/32.png",
  "icons/48.png",
  "icons/128.png",
  "fonts/newsreader-400.woff2",
  "fonts/newsreader-500.woff2",
  "fonts/newsreader-400-italic.woff2",
  "fonts/instrument-sans-400.woff2",
  "fonts/instrument-sans-500.woff2",
  "fonts/instrument-sans-600.woff2",
  "fonts/plex-mono-400.woff2",
  "fonts/plex-mono-500.woff2",
  "pdfjs/standard_fonts",
  "pdfjs/cmaps",
  "pdfjs/wasm",
];

const missing = need.filter((rel) => {
  const path = `dist/${rel}`;
  if (!existsSync(path)) return true;
  const st = statSync(path);
  return st.isFile() && st.size === 0;
});

if (missing.length) {
  console.error(`dist/ is missing:\n${missing.map((f) => `  ${f}`).join("\n")}`);
  process.exit(1);
}
console.log(`dist/ has the ${need.length} files the extension loads.`);
