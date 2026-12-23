/** The OpenRouter key: only to OpenRouter, never to a page, never in an error. */
import { afterEach, describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { hideKeys, keyFetch } from "../src/background/keyfetch";
import { probeModel, readArticle, testKey } from "../src/background/openrouter";
import { toPageSettings } from "../src/shared/pagesettings";
import { normalize } from "../src/shared/settings";

const KEY = "sk-or-v1-CANARY0123456789abcdef";
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Seen = { url: string; init: RequestInit };
function stub(reply: () => Response): Seen[] {
  const seen: Seen[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => { seen.push({ url: String(url), init }); return reply(); }) as unknown as typeof fetch;
  return seen;
}

describe("keyFetch", () => {
  test("refuses every address that isn't OpenRouter over HTTPS, before any request", async () => {
    const seen = stub(() => new Response("{}"));
    for (const url of ["https://evil.example/api", "http://openrouter.ai/api/v1/key", "https://openrouter.ai.evil.example/", "https://openrouter.ai@evil.example/",
      "https://api.openrouter.ai/", "https://openrouter.ai:8443/", "data:text/plain,x"]) {
      await expect(keyFetch(KEY, url)).rejects.toThrow("only ever sent to OpenRouter");
    }
    expect(seen).toHaveLength(0);
  });

  test("a caller can't turn redirects back on or replace the key", async () => {
    const seen = stub(() => new Response("{}"));
    await keyFetch(KEY, "https://openrouter.ai/api/v1/key", { redirect: "follow", headers: { Authorization: "Bearer other" } });
    expect(seen[0]!.init.redirect).toBe("error");
    expect(new Headers(seen[0]!.init.headers).get("Authorization")).toBe(`Bearer ${KEY}`);
  });
});

test("every call that uses the key sends it to OpenRouter in the header only, without redirects", async () => {
  const seen = stub(() => Response.json({ model: "a/b", choices: [{ message: { content: "ok" } }], data: {} }));
  await probeModel(KEY, "a/b");
  await readArticle(KEY, { messages: [] }, ["a/b", "c/d"]);
  await testKey(KEY);
  expect(seen.length).toBe(4);
  for (const { url, init } of seen) {
    expect(new URL(url).origin).toBe("https://openrouter.ai");
    expect(url).not.toContain(KEY);
    expect(String(init.body ?? "")).not.toContain(KEY);
    expect(init.redirect).toBe("error");
  }
});

test("an error that repeats the key is blanked, even where the message is cut", async () => {
  expect(hideKeys(`bad ${KEY}.`)).toBe("bad [key hidden].");
  for (const pad of [0, 180, 195, 285, 295]) {
    stub(() => Response.json({ error: { message: `${"x".repeat(pad)} ${KEY}` } }, { status: 401 }));
    const h = await probeModel(KEY, "a/b");
    expect(h.error).not.toContain("sk-or-");
    stub(() => new Response(`${"x".repeat(pad)} ${KEY}`, { status: 401 }));
    expect((await probeModel(KEY, "a/b")).error).not.toContain("sk-or-");
  }
});

test("pages get named settings only: connected, but no key, token or models", () => {
  const p = toPageSettings(normalize({ apiKey: KEY, cloudToken: "cloud-secret", primaryModel: "a/b" }));
  expect(p.connected).toBe(true);
  expect(Object.keys(p).sort()).toEqual(["autoSites", "blockCommon", "connected", "density", "effort", "neverSend", "roles", "when"]);
  expect(JSON.stringify(p)).not.toMatch(/CANARY|cloud-secret/);
  expect(toPageSettings(normalize({})).connected).toBe(false);
});

test("the source keeps to it: no storage in page scripts, no key on a request outside keyFetch", async () => {
  for await (const f of new Glob("src/**/*.ts").scan(".")) {
    const code = (await Bun.file(f).text()).replace(/\/\*[\s\S]*?\*\/|\/\/ .*$/gm, "");
    if (f.startsWith("src/content/")) expect({ f, bad: /chrome\.storage|loadSettings|saveSettings|apiKey/.test(code) }).toEqual({ f, bad: false });
    if (!f.endsWith("keyfetch.ts")) expect({ f, bad: /Bearer|Authorization/.test(code) }).toEqual({ f, bad: false });
  }
});
