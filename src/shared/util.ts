const TRACKING = /^(utm_|mc_|_hs|hsa_)|^(fbclid|gclid|dclid|msclkid|igshid|ref|ref_src|ref_url|source|si|cmpid|share|s|sh)$/i;

/** The same article reached through different links should map to one cache entry. */
export function canonicalUrl(href: string): string {
  const u = new URL(href);
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  const kept = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = "";
  for (const [k, v] of kept) u.searchParams.append(k, v);
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.toString();
}

export async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function hostMatches(host: string, patterns: string[]): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return patterns.some((p) => {
    const q = p.trim().toLowerCase().replace(/^www\./, "");
    return q !== "" && (h === q || h.endsWith("." + q));
  });
}

export const siteKey = (host: string) => host.toLowerCase().replace(/^www\./, "");

const SITE_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Normalizes manual site input, or null when it is not a plausible domain (e.g. bare "hi"). */
export function parseSiteInput(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/^www\./, "").replace(/\.$/, "");
  if (!s || /[\s/]/.test(s) || s.includes("..")) return null;
  const labels = s.split(".");
  if (labels.length < 2) return null;
  if (labels.some((l) => !SITE_LABEL.test(l))) return null;
  if (labels.at(-1)!.length < 2) return null;
  return siteKey(s);
}

/** The user's Automatic answer for this host (subdomains follow their site): true, false, or undefined if never asked. */
export function siteAnswer(sites: Record<string, boolean>, host: string): boolean | undefined {
  const h = siteKey(host);
  let best: string | undefined;
  for (const k of Object.keys(sites)) if ((h === k || h.endsWith("." + k)) && (!best || k.length > best.length)) best = k;
  return best === undefined ? undefined : sites[best];
}

/** Local calendar date (YYYY-MM-DD), so the daily spending limit resets at the user's midnight, not UTC's. */
export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
