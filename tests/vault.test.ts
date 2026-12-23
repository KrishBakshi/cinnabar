/** The stored key is encrypted: it opens only unchanged, for its own field, with its own wrapping key. */
import { expect, test } from "bun:test";
import { newWrapKey, openWith, sealWith } from "../src/shared/vault";

const KEY = "sk-or-v1-CANARY0123456789abcdef";

test("opens to the same key, and the box shows nothing of it", async () => {
  const k = await newWrapKey();
  const box = await sealWith(k, "apiKey", KEY);
  expect(await openWith(k, "apiKey", box)).toBe(KEY);
  expect(JSON.stringify(box) + atob(box.data)).not.toMatch(/sk-or|CANARY/);
});

test("the wrapping key can't be exported", async () => {
  const k = await newWrapKey();
  expect(k.extractable).toBe(false);
  for (const f of ["raw", "jwk"] as const) await expect(crypto.subtle.exportKey(f as "raw", k)).rejects.toThrow();
});

test("the same key is never sealed the same way twice", async () => {
  const k = await newWrapKey();
  const boxes = await Promise.all(Array.from({ length: 200 }, () => sealWith(k, "apiKey", KEY)));
  expect(new Set(boxes.map((b) => b.iv)).size).toBe(200);
  expect(new Set(boxes.map((b) => b.data)).size).toBe(200);
});

test("a changed box, another field or another wrapping key is refused", async () => {
  const k = await newWrapKey();
  const box = await sealWith(k, "apiKey", KEY);
  const flip = (s: string) => { const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); b[0]! ^= 1; return btoa(String.fromCharCode(...b)); };
  await expect(openWith(k, "apiKey", { ...box, data: flip(box.data) })).rejects.toThrow();
  await expect(openWith(k, "apiKey", { ...box, iv: flip(box.iv) })).rejects.toThrow();
  await expect(openWith(k, "cloudToken", box)).rejects.toThrow();
  await expect(openWith(await newWrapKey(), "apiKey", box)).rejects.toThrow();
});
