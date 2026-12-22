/**
 * Copies dist/ to a temporary folder once per run, so a rebuild during the run (`bun run dev`) can't break the
 * loaded extension. Run `bun run build` first; this fails if dist/ is missing.
 */
import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export default function globalSetup() {
  if (!existsSync("dist/manifest.json")) throw new Error("dist/ is missing: run `bun run build` before the e2e tests");
  const copy = mkdtempSync(join(tmpdir(), "cinnabar-e2e-"));
  cpSync("dist", copy, { recursive: true });
  process.env.CINNABAR_EXT = copy;
}
