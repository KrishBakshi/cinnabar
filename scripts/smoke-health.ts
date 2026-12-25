/**
 * Local smoke test for the primary health check. Reads the key from OPEN_ROUTER_API_KEY or .env and never prints it.
 *   bun run smoke
 * Optional: SMOKE_PRIMARY and SMOKE_FALLBACK override the two models.
 */
import { CONFIG, EFFORT_PLANS } from "../src/shared/config";
import { chooseModel } from "../src/background/openrouter";

async function apiKey(): Promise<string> {
  const fromEnv = process.env.OPEN_ROUTER_API_KEY || process.env.OPENROUTER_API_KEY;
  if (fromEnv) return fromEnv;
  const file = Bun.file(".env");
  if (!(await file.exists())) return "";
  const line = (await file.text()).split("\n").map((l) => l.trim()).find((l) => l.startsWith("OPEN_ROUTER_API_KEY=") || l.startsWith("OPENROUTER_API_KEY="));
  return line?.slice(line.indexOf("=") + 1).replace(/^["']|["']$/g, "") ?? "";
}

const key = await apiKey();
if (!key) {
  console.error("No API key. Set OPEN_ROUTER_API_KEY or put it in .env.");
  process.exit(1);
}

const primary = process.env.SMOKE_PRIMARY || EFFORT_PLANS.balanced.models[0]!;
const fallback = process.env.SMOKE_FALLBACK || EFFORT_PLANS.balanced.models[0]!;
const t0 = Date.now();
const chosen = (await chooseModel(key, [primary, fallback])).model;
const ms = Date.now() - t0;

console.log(JSON.stringify({
  primary,
  fallback,
  chosen,
  ms,
  targetMs: CONFIG.healthTargetMs,
  maxMs: CONFIG.healthMaxMs,
  usedFallback: chosen === fallback,
}, null, 2));

if (chosen !== primary && chosen !== fallback) {
  console.error("Chosen model is neither the primary nor the fallback.");
  process.exit(1);
}
if (ms > CONFIG.healthMaxMs + 1000) {
  console.error("Health check ran past the limit.");
  process.exit(1);
}
