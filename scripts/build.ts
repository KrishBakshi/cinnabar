/* Builds the unpacked extension into dist/. Load it at chrome://extensions with "Load unpacked". */
import { cp, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";

const out = "dist";
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const targets = [
  { entry: "src/background/index.ts", name: "background.js", format: "esm" as const },
  // Injected with chrome.scripting.executeScript, which needs a classic script, not a module.
  { entry: "src/content/index.ts", name: "content.js", format: "iife" as const },
  { entry: "src/options/options.ts", name: "options.js", format: "esm" as const },
];

for (const t of targets) {
  const r = await Bun.build({ entrypoints: [t.entry], target: "browser", format: t.format, minify: true, sourcemap: "none" });
  if (!r.success) {
    for (const log of r.logs) console.error(log);
    process.exit(1);
  }
  await Bun.write(`${out}/${t.name}`, r.outputs[0]!);
}

await cp("static", out, { recursive: true });
for (const need of ["icons/128.png", "fonts/newsreader-400.woff2"]) {
  if (!existsSync(`${out}/${need}`)) console.warn(`Missing ${need}: run "bun run icons" and "bun run fonts" first.`);
}
console.log(`Built ${out}/: ${targets.map((t) => t.name).join(", ")}, manifest.json, options.html, icons, fonts`);
