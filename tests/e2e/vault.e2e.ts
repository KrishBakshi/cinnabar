/** The key is encrypted in Chrome's own storage: new keys, keys saved in the clear by 0.1.0, and what happens when it can't be opened. */
import type { Page, Worker } from "@playwright/test";
import { CONNECTED, expect, test } from "./fixtures";

const KEY = "sk-or-v1-CANARY0123456789abcdef";
const stored = (w: Worker) => w.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
const settingsOf = (w: Worker) => w.evaluate(async () => (await chrome.storage.local.get("settings")).settings as { sealed: { apiKey?: { iv: string; data: string } }; density: number });
const connection = (page: Page, id: string) => page.goto(`chrome-extension://${id}/options.html#connection`);

test("a key pasted in Settings is stored encrypted, survives a reload, works, and is gone when removed", async ({ context, worker, extensionId, startRead, noteText }) => {
  const sent: string[] = [];
  context.on("request", (r) => { const a = r.headers()["authorization"]; if (a) sent.push(a); });
  await context.route("https://openrouter.ai/api/v1/key", (route) => route.fulfill({ json: { data: { label: "Test" } } }));
  const settings = await context.newPage();
  await connection(settings, extensionId);
  await settings.locator("#key").fill(KEY);
  await settings.locator('[data-act="save-key"]').click();
  await expect(settings.locator("main")).toContainText("Connected");
  expect(await stored(worker)).not.toMatch(/sk-or|CANARY/);
  expect((await settingsOf(worker)).sealed.apiKey).toBeDefined();

  await settings.reload();
  await expect(settings.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toMatch(/\d+ highlights/);
  expect(new Set(sent)).toEqual(new Set([`Bearer ${KEY}`]));

  await settings.bringToFront();
  await settings.locator('[data-act="forget-key"]').click();
  await expect.poll(async () => (await settingsOf(worker)).sealed).toEqual({});
});

test("a key 0.1.0 saved in the clear is encrypted on first use and still works", async ({ context, worker, seed, startRead, noteText, openrouter }) => {
  await seed({ ...CONNECTED, apiKey: KEY, density: 3 });
  expect(await stored(worker)).toContain(KEY);
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toMatch(/\d+ highlights/);
  expect(openrouter.articleCalls).toHaveLength(1);
  expect(await stored(worker)).not.toMatch(/sk-or|CANARY/);
  expect((await settingsOf(worker)).density).toBe(3);
});

test("a tampered key is refused: the note asks to connect and nothing is sent", async ({ context, worker, seed, startRead, noteText, openrouter, extensionId }) => {
  await seed({ ...CONNECTED, apiKey: KEY });
  const settings = await context.newPage();
  await connection(settings, extensionId);
  await expect(settings.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
  await worker.evaluate(async () => {
    const s = (await chrome.storage.local.get("settings")).settings as { sealed: { apiKey: { data: string } } };
    s.sealed.apiKey.data = btoa("x".repeat(atob(s.sealed.apiKey.data).length));
    await chrome.storage.local.set({ settings: s });
  });
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toContain("Not connected");
  expect(openrouter.probes + openrouter.articleCalls.length).toBe(0);
});

test("changes made at the same moment in Settings and on a page are all kept, and so is the key", async ({ context, worker, seed, articleUrl, extensionId }) => {
  await seed({ ...CONNECTED, apiKey: KEY });
  const page = await context.newPage();
  await page.goto(articleUrl, { waitUntil: "domcontentloaded" });
  const saved = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: `${url}*` });
    await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, func: async () => {
      await Promise.all(Array.from({ length: 20 }, (_, n) => chrome.runtime.sendMessage({ type: "answer_auto_site", host: `s${n}.example`, allowed: true })));
    } });
    return (await chrome.storage.local.get("settings")).settings as { autoSites: Record<string, boolean> };
  }, articleUrl);
  expect(Object.keys(saved.autoSites)).toHaveLength(20);
  const settings = await context.newPage();
  await connection(settings, extensionId);
  await expect(settings.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
});

test("encrypting an old key keeps the Library and spending, and a rewrite cut short is finished", async ({ context, worker, seed, extensionId }) => {
  const other = { "cache:index": { "cache:a": 5 }, "cache:a": { title: "Kept" }, "spend:2026-12": { cost: 1.5, calls: 3 } };
  await worker.evaluate((o) => chrome.storage.local.set(o), other);
  await seed({ ...CONNECTED, apiKey: KEY });
  const settings = await context.newPage();
  await connection(settings, extensionId);
  await expect(settings.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
  expect(await worker.evaluate(() => chrome.storage.local.get(null))).toMatchObject(other);
  expect(await stored(worker)).not.toMatch(/sk-or|CANARY/);

  // As if Chrome closed right after the clear: only the backup is left. The worker starts again and restores it.
  await settings.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    await new Promise<void>((ok, no) => {
      const open = indexedDB.open("cinnabar-vault", 1);
      open.onsuccess = () => {
        const tx = open.result.transaction("keys", "readwrite");
        tx.objectStore("keys").put(all, "rewrite-backup");
        tx.oncomplete = () => { open.result.close(); ok(); };
        tx.onerror = () => no(tx.error);
      };
    });
    await chrome.storage.local.clear();
  });
  const cdp = await context.newCDPSession(settings);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await settings.evaluate(() => chrome.runtime.sendMessage({ type: "page_settings" })); // wakes the worker
  await expect.poll(() => settings.evaluate(async () => Object.keys(await chrome.storage.local.get(null)))).toContain("cache:a");
  expect(await settings.evaluate(() => chrome.storage.local.get(null))).toMatchObject(other);
  await settings.reload();
  await expect(settings.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
});

test("pages opened while an old key is being encrypted all see it", async ({ context, seed, extensionId }) => {
  await seed({ ...CONNECTED, apiKey: KEY });
  const pages = await Promise.all(Array.from({ length: 6 }, () => context.newPage()));
  await Promise.all(pages.map((p) => connection(p, extensionId)));
  for (const p of pages) await expect(p.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
});
