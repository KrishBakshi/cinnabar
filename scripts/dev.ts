/*
 * Rebuilds dist/ whenever src/ or static/ changes, and serves the current build's id at http://127.0.0.1:35729/build.
 * A dev build of the worker polls that id and reloads Cinnabar and the active tabs when it changes
 * (src/background/devreload.ts). Load dist/ once with "Load unpacked", or reload it once by hand, then leave this running.
 */
import { readdirSync, readFileSync, watch } from "node:fs";
import { createHash } from "node:crypto";

const PORT = 35729;
let buildId = "";
let sourceHash = "";

/** macOS reports events for files that didn't change, so a rebuild needs the sources to differ. */
function hashTree(dirs: string[]): string {
  const h = createHash("sha1");
  for (const dir of dirs) {
    for (const f of (readdirSync(dir, { recursive: true }) as string[]).sort()) {
      try { h.update(f).update(readFileSync(`${dir}/${f}`)); } catch { /* a folder */ }
    }
  }
  return h.digest("hex");
}

/** The id the worker compares: changes only when what Chrome loads changes. */
const LOADED = ["background.js", "content.js", "auto.js", "options.js", "offscreen.js", "reader.js", "manifest.json", "options.html"];
const distHash = () => LOADED.reduce((h, f) => h.update(readFileSync(`dist/${f}`)), createHash("sha1")).digest("hex").slice(0, 12);
let running = false;
let again = false;

async function build() {
  if (running) { again = true; return; }
  const src = hashTree(["src", "static"]);
  if (src === sourceHash) return;
  sourceHash = src;
  running = true;
  const t0 = Date.now();
  const p = Bun.spawn(["bun", "run", "scripts/build.ts", "--dev", String(PORT)], { stdout: "inherit", stderr: "inherit" });
  if ((await p.exited) === 0) {
    const id = distHash();
    if (id !== buildId) {
      if (buildId) console.log(`[dev] built in ${Date.now() - t0} ms; Cinnabar and the active tab reload within a second`);
      buildId = id;
    }
  } else console.log("[dev] build failed; the loaded copy is unchanged");
  running = false;
  if (again) { again = false; void build(); }
}

Bun.serve({
  port: PORT, hostname: "127.0.0.1",
  fetch: () => new Response(buildId, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } }),
});

let timer: ReturnType<typeof setTimeout> | undefined;
for (const dir of ["src", "static"]) {
  watch(dir, { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(() => void build(), 150); });
}
await build();
console.log(`[dev] watching src/ and static/; serving the build id on http://127.0.0.1:${PORT}/build`);
