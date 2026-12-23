/**
 * The only place your OpenRouter key is put on a request. It refuses any address but OpenRouter's over HTTPS, and
 * refuses to follow a redirect, so the key can't be carried somewhere else.
 */
export const KEY_ORIGIN = "https://openrouter.ai";

export async function keyFetch(apiKey: string, url: string, init: RequestInit = {}): Promise<Response> {
  if (new URL(url).origin !== KEY_ORIGIN) throw new Error("The key is only ever sent to OpenRouter");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${apiKey}`);
  return fetch(url, { ...init, headers, redirect: "error" });
}

/** Provider errors are shown in the note and logged. If one repeats a key back, it is blanked first. */
export const hideKeys = (text: string) => text.replace(/sk-or-[\w-]+/g, "[key hidden]");
