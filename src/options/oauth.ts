/**
 * "Connect with OpenRouter": OpenRouter's OAuth PKCE flow, run from the settings page.
 * See docs/openrouter-byok.md. The callback goes to https://<extension-id>.chromiumapp.org/openrouter via
 * chrome.identity.launchWebAuthFlow; OpenRouter documents no callback allowlist, but this needs testing.
 */
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: b64url(digest) };
}

export function authUrl(callback: string, challenge: string, state: string, limitUsd = 5): string {
  const u = new URL("https://openrouter.ai/auth");
  u.searchParams.set("callback_url", callback);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("key_label", "Cinnabar");
  u.searchParams.set("limit", String(limitUsd));
  u.searchParams.set("expiration", "90-days");
  u.searchParams.set("state", state);
  return u.toString();
}

/** Opens OpenRouter's sign-in, then exchanges the returned code for a key. Throws with a plain message on failure. */
export async function connectOpenRouter(): Promise<string> {
  const { verifier, challenge } = await pkcePair();
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const callback = chrome.identity.getRedirectURL("openrouter");
  let redirected: string | undefined;
  try {
    redirected = await chrome.identity.launchWebAuthFlow({ url: authUrl(callback, challenge, state), interactive: true });
  } catch (e) {
    throw new Error(`Sign-in was closed or didn't finish (${(e as Error).message}). You can paste a key instead.`);
  }
  if (!redirected) throw new Error("OpenRouter didn't send you back. You can paste a key instead.");
  const back = new URL(redirected);
  if (back.searchParams.get("state") !== state) throw new Error("The sign-in reply didn't match. Please try again.");
  const code = back.searchParams.get("code");
  if (!code) throw new Error("OpenRouter didn't return a code. You can paste a key instead.");
  const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
  });
  if (!res.ok) throw new Error(res.status === 403 ? "The code expired or didn't match. Please try again." : `OpenRouter returned ${res.status}.`);
  const { key } = (await res.json()) as { key?: string };
  if (!key) throw new Error("OpenRouter didn't return a key.");
  return key;
}
