/**
 * BYOK vs Cinnabar Cloud: one active connection mode, credentials kept in sync with `settings.mode`.
 * `CONFIG.cloudEnabled` is false on main; set true on `feat/cinnabar-cloud`.
 */
import { CONFIG } from "./config";
import type { ErrorCode, Mode, Settings } from "./types";

/** Which mode actually runs after reconciling stale storage (e.g. `mode: cloud` on a BYOK-only build). */
export function effectiveMode(s: Settings): Mode {
  if (s.mode === "cloud" && CONFIG.cloudEnabled && s.cloudToken) return "cloud";
  return "byok";
}

export function connectionReady(s: Settings): boolean {
  return effectiveMode(s) === "cloud" ? Boolean(s.cloudToken) : Boolean(s.apiKey);
}

/** Worker/content gate before a model call; null means proceed. */
export function connectionBlock(s: Settings): { code: ErrorCode; message: string } | null {
  const mode = effectiveMode(s);
  if (mode === "cloud") {
    if (!CONFIG.cloudEnabled) {
      return { code: "no_key", message: "Cinnabar Cloud isn't available yet. Use your own OpenRouter key." };
    }
    if (!s.cloudToken) return { code: "no_key", message: "Sign in to Cinnabar Cloud to mark this page." };
    return null;
  }
  if (!s.apiKey) return { code: "no_key", message: "Connect Cinnabar to mark this page." };
  return null;
}

/** Fixes `mode` and credential fields after branch switches or half-finished Cloud experiments. */
export function reconcileConnection(s: Settings): void {
  if (!CONFIG.cloudEnabled) {
    if (s.mode === "cloud") s.mode = "byok";
    return;
  }
  if (s.mode === "cloud" && !s.cloudToken && s.apiKey) s.mode = "byok";
  if (s.mode === "byok" && !s.apiKey && s.cloudToken) s.mode = "cloud";
}

/** Apply connection-related patches before normalize (save paths set `mode` with credentials). */
export function applyConnectionPatch(patch: Partial<Settings>): Partial<Settings> {
  const next = { ...patch };
  if (typeof patch.apiKey === "string" && patch.apiKey.trim()) {
    next.mode = "byok";
    if (CONFIG.cloudEnabled) next.cloudToken = "";
  }
  if (typeof patch.cloudToken === "string" && patch.cloudToken.trim()) {
    next.mode = "cloud";
    if (CONFIG.cloudEnabled) next.apiKey = "";
  }
  if (patch.mode === "byok" && CONFIG.cloudEnabled) next.cloudToken = "";
  if (patch.mode === "cloud" && CONFIG.cloudEnabled) next.apiKey = "";
  return next;
}