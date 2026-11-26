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

/** Local calendar date (YYYY-MM-DD), so the daily spending limit resets at the user's midnight, not UTC's. */
export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
