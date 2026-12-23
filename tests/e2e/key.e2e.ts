/** Follows a fake key through the built extension: which requests carry it, and that no page, message or log does. */
import { CONNECTED, expect, test } from "./fixtures";

const KEY = "sk-or-v1-CANARY0123456789abcdef";

test("the key goes to OpenRouter's header and nowhere else", async ({ context, worker, seed, startRead, noteText, extensionId }) => {
  const logs: string[] = [];
  worker.on("console", (m) => logs.push(m.text()));
  context.on("console", (m) => logs.push(m.text()));
  const carried: string[] = [], leaks: string[] = [], all: string[] = [];
  const jobs: Promise<void>[] = [];
  context.on("request", (r) => { jobs.push((async () => {
    all.push(r.url());
    const headers = await r.allHeaders().catch(() => r.headers());
    if (r.url().includes(KEY) || (r.postData() ?? "").includes(KEY)) leaks.push(`url or body: ${r.url()}`);
    for (const [name, value] of Object.entries(headers)) {
      if (!value.includes(KEY)) continue;
      if (name === "authorization" && new URL(r.url()).origin === "https://openrouter.ai") carried.push(r.url());
      else leaks.push(`${name}: ${r.url()}`);
    }
  })()); });
  await context.route("https://openrouter.ai/api/v1/key", (route) => route.fulfill({ json: { data: { label: "Test", limit_remaining: 5 } } }));

  await seed({ ...CONNECTED, apiKey: KEY });
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toMatch(/\d+ highlights/);
  expect(await page.content()).not.toContain(KEY);
  expect(await noteText(page)).not.toContain(KEY);

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/options.html#connection`);
  await settings.locator('[data-act="test-key"]').click();
  await expect(settings.locator("main")).toContainText("Connected");
  expect(await settings.content()).not.toContain(KEY);

  // Nowhere in storage in the clear: not in settings, the Library, spending or the model list.
  const holders = await worker.evaluate(async (k) => Object.entries(await chrome.storage.local.get(null)).filter(([, v]) => JSON.stringify(v).includes(k)).map(([n]) => n), KEY);
  expect(holders).toEqual([]);

  await Promise.all(jobs);
  expect(leaks).toEqual([]);
  expect(carried.sort()).toEqual(["https://openrouter.ai/api/v1/chat/completions", "https://openrouter.ai/api/v1/chat/completions", "https://openrouter.ai/api/v1/key"]);
  expect(all.filter((u) => /^https?:/.test(u) && !/^https:\/\/openrouter\.ai\/|^http:\/\/127\.0\.0\.1/.test(u))).toEqual([]);
  expect(logs.join("\n")).not.toContain(KEY);
});

test("a page's process can't read the key, only settings without it", async ({ context, worker, seed, articleUrl }) => {
  await seed({ ...CONNECTED, apiKey: KEY });
  const page = await context.newPage();
  await page.goto(articleUrl, { waitUntil: "domcontentloaded" });
  const seen = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: `${url}*` });
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, func: async () => {
      const read = await chrome.storage.local.get(null).then((v) => JSON.stringify(v), () => "denied");
      const write = await chrome.storage.local.set({ settings: {} }).then(() => "written", () => "denied");
      return { read, write, settings: JSON.stringify(await chrome.runtime.sendMessage({ type: "page_settings" })),
        // Asking made the worker encrypt the key and rewrite storage: still closed afterwards.
        after: await chrome.storage.local.get(null).then((v) => JSON.stringify(v), () => "denied") };
    } });
    return r!.result!;
  }, articleUrl);
  expect(seen.read).toBe("denied");
  expect(seen.write).toBe("denied");
  expect(seen.after).toBe("denied");
  expect(seen.settings).toContain('"connected":true');
  expect(seen.settings).not.toContain("CANARY");
});

test("an OpenRouter error that repeats the key doesn't show or log it", async ({ context, worker, seed, startRead, noteText }) => {
  const logs: string[] = [];
  worker.on("console", (m) => logs.push(m.text()));
  await context.route("https://openrouter.ai/api/v1/chat/completions", (route) => route.fulfill({ status: 401, json: { error: { message: `Invalid key ${KEY}` } } }));
  await seed({ ...CONNECTED, apiKey: KEY });
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toContain("[key hidden]");
  expect(await noteText(page)).not.toContain(KEY);
  expect(logs.join("\n")).toContain("[key hidden]");
  expect(logs.join("\n")).not.toContain(KEY);
});

test("Never show on this site and the effort still save from the page", async ({ context, worker, seed, articleUrl, extensionId }) => {
  await seed({ ...CONNECTED, apiKey: KEY });
  const page = await context.newPage();
  await page.goto(articleUrl, { waitUntil: "domcontentloaded" });
  const saved = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: `${url}*` });
    await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, func: async () => {
      await chrome.runtime.sendMessage({ type: "never_send_host", host: "example.com" });
      await chrome.runtime.sendMessage({ type: "answer_auto_site", host: "aeon.co", allowed: true });
      await chrome.runtime.sendMessage({ type: "set_effort", effort: "thorough", apiKey: "sk-or-attacker" });
    } });
    return (await chrome.storage.local.get("settings")).settings as Record<string, unknown>;
  }, articleUrl);
  expect(saved).toMatchObject({ neverSend: ["example.com"], autoSites: { "aeon.co": true }, effort: "thorough" });
  // The page can't replace the key: Settings still shows the end of yours.
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/options.html#connection`);
  await expect(settings.locator("#key")).toHaveAttribute("placeholder", /cdef$/);
});
