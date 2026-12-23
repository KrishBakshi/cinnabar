/*
 * Builds the unpacked extension into dist/. Load it at chrome://extensions with "Load unpacked".
 * `--dev <port>` (used by scripts/dev.ts) makes the worker poll http://127.0.0.1:<port>/build and reload itself.
 */
import { cp, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";

const out = "dist";
const devPort = process.argv.includes("--dev") ? Number(process.argv[process.argv.indexOf("--dev") + 1]) : 0;
const define = { __DEV_RELOAD__: JSON.stringify(devPort ? `http://127.0.0.1:${devPort}/build` : "") };
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const targets = [
  { entry: "src/background/index.ts", name: "background.js", format: "esm" as const },
  // Injected with chrome.scripting.executeScript, which needs a classic script, not a module.
  { entry: "src/content/index.ts", name: "content.js", format: "iife" as const },
  { entry: "src/options/options.ts", name: "options.js", format: "esm" as const },
  // Runs on every page (manifest content_scripts) and only acts in Automatic mode, once you are reading.
  { entry: "src/content/auto.ts", name: "auto.js", format: "iife" as const },
  // pdf.js: text of PDFs for the card (offscreen document), and the reader that draws highlights on PDFs.
  { entry: "src/offscreen/index.ts", name: "offscreen.js", format: "esm" as const },
  { entry: "src/reader/index.ts", name: "reader.js", format: "esm" as const },
];

for (const t of targets) {
  const r = await Bun.build({ entrypoints: [t.entry], target: "browser", format: t.format, minify: true, sourcemap: "none", define });
  if (!r.success) {
    for (const log of r.logs) console.error(log);
    process.exit(1);
  }
  await Bun.write(`${out}/${t.name}`, r.outputs[0]!);
}

await cp("static", out, { recursive: true });
// pdf.js worker, standard fonts and character maps, loaded from the extension itself.
const pdfjs = "node_modules/pdfjs-dist";
await cp(`${pdfjs}/build/pdf.worker.min.mjs`, `${out}/pdf.worker.min.mjs`);
await cp(`${pdfjs}/standard_fonts`, `${out}/pdfjs/standard_fonts`, { recursive: true });
await cp(`${pdfjs}/cmaps`, `${out}/pdfjs/cmaps`, { recursive: true });
await cp(`${pdfjs}/wasm`, `${out}/pdfjs/wasm`, { recursive: true });
// Licenses travel with the build. pdf.js's fonts, cmaps and wasm carry theirs in the folders above, ours in fonts/.
for (const file of ["LICENSE", "NOTICE", "THIRD_PARTY_NOTICES.md"]) await cp(file, `${out}/${file}`);
for (const pkg of ["pdfjs-dist", "zod"]) await cp(`node_modules/${pkg}/LICENSE`, `${out}/licenses/${pkg}.txt`);
for (const need of ["icons/128.png", "fonts/newsreader-400.woff2"]) {
  if (!existsSync(`${out}/${need}`)) console.warn(`Missing ${need}: run "bun run icons" and "bun run fonts" first.`);
}
console.log(`Built ${out}/${devPort ? " (dev: reloads itself)" : ""}: ${targets.map((t) => t.name).join(", ")}, manifest.json, options.html, icons, fonts`);
