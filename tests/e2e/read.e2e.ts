/** A read from start to paint, the Library on a second visit, the note's keyboard, and the not-connected state. */
import { CONNECTED, expect, test } from "./fixtures";

const done = /\d+ highlights · (saved|\d+\.\d s)/;

test("a read paints the model's picks and opens the note", async ({ context, seed, startRead, noteText, highlightCounts, openrouter }) => {
  await seed(CONNECTED);
  const page = await context.newPage();
  await startRead(page);

  await expect.poll(() => noteText(page)).toMatch(done);
  // The footer names the model that answered (its short name) and is not a Library hit.
  await expect(page.locator("div[data-cinnabar] .result")).toHaveText(/^\d+ highlights · \d+\.\d s · model$/);

  // The primary was health-checked, then the article went to it alone.
  expect(openrouter.probes).toBe(1);
  expect(openrouter.articleCalls).toEqual([{ models: ["stub/model"] }]);

  // Picks are painted 60 ms apart, so wait for every role; the grey first pass must be gone by then.
  const roles = ["thesis", "evidence", "reference", "definition", "takeaway"];
  await expect.poll(async () => {
    const counts = await highlightCounts(page);
    return roles.every((r) => (counts[`cin-${r}`] ?? 0) > 0) && !(counts["cin-pending"] ?? 0);
  }).toBe(true);
});

test("a second read of the same article comes from the Library", async ({ context, seed, startRead, noteText, openrouter }) => {
  await seed(CONNECTED);
  const first = await context.newPage();
  await startRead(first);
  await expect.poll(() => noteText(first)).toMatch(done);
  await first.close();

  const again = await context.newPage();
  await startRead(again);
  await expect.poll(() => noteText(again)).toMatch(/highlights · saved/);
  expect(openrouter.articleCalls).toHaveLength(1);
});

test("Esc folds the note and the toolbar shortcut path opens it again", async ({ context, seed, startRead, noteText, worker, articleUrl }) => {
  await seed(CONNECTED);
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toMatch(done);

  const note = page.locator("div[data-cinnabar] .note");
  await expect(note).toHaveClass(/\bopen\b/);
  await page.keyboard.press("Escape");
  await expect(note).not.toHaveClass(/\bopen\b/);

  // Pressing the toolbar button again injects content.js, which only toggles an existing note.
  await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: `${url}*` });
    await chrome.scripting.executeScript({ target: { tabId: tab!.id! }, files: ["content.js"] });
  }, articleUrl);
  await expect(note).toHaveClass(/\bopen\b/);
});

test("without a key the note asks you to connect and nothing is sent", async ({ context, seed, startRead, noteText, openrouter }) => {
  await seed({ when: "click" });
  const page = await context.newPage();
  await startRead(page);

  await expect.poll(() => noteText(page)).toContain("Not connected");
  await expect(page.locator("div[data-cinnabar] [data-act=settings][data-section=connection]").first()).toBeVisible();
  expect(openrouter.probes).toBe(0);
  expect(openrouter.articleCalls).toHaveLength(0);
});

test("a primary that always reasons reads the article itself", async ({ context, seed, startRead, noteText, openrouter }) => {
  openrouter.alwaysReason.push("stub/model");
  await seed(CONNECTED);
  const page = await context.newPage();
  await startRead(page);

  await expect.poll(() => noteText(page)).toMatch(done);
  await expect(page.locator("div[data-cinnabar] .result")).toHaveText(/· model$/);
  expect(openrouter.probes).toBe(1);
  expect(openrouter.articleCalls).toEqual([{ models: ["stub/model"] }]);
});

test("a primary that is down hands the article to the backup", async ({ context, seed, startRead, noteText, openrouter }) => {
  openrouter.down.push("stub/model");
  await seed(CONNECTED);
  const page = await context.newPage();
  await startRead(page);

  await expect.poll(() => noteText(page)).toMatch(done);
  await expect(page.locator("div[data-cinnabar] .result")).toHaveText(/· backup$/);
  expect(openrouter.probes).toBe(1);
  expect(openrouter.articleCalls).toEqual([{ models: ["stub/backup"] }]);
});

test("a model that runs out while thinking answers the light request itself", async ({ context, seed, startRead, noteText, openrouter }) => {
  openrouter.overthink.push("stub/model");
  await seed(CONNECTED);
  const page = await context.newPage();
  await startRead(page);

  await expect.poll(() => noteText(page)).toMatch(done);
  await expect(page.locator("div[data-cinnabar] .result")).toHaveText(/· model$/);
  expect(openrouter.articleCalls).toEqual([{ models: ["stub/model"] }, { models: ["stub/model"] }]);
});

test("a small model gets the light request straight away", async ({ context, seed, startRead, noteText, openrouter }) => {
  openrouter.alwaysReason.push("stub/small");
  openrouter.overthink.push("stub/small");
  await seed({ ...CONNECTED, primaryModel: "stub/small" });
  const page = await context.newPage();
  await startRead(page);

  await expect.poll(() => noteText(page)).toMatch(done);
  await expect(page.locator("div[data-cinnabar] .result")).toHaveText(/· small$/);
  expect(openrouter.articleCalls).toEqual([{ models: ["stub/small"] }]);
});

test("with no models written, Nemotron Super VL is the only one asked, and a changed backup keeps the Library", async ({ context, seed, startRead, noteText, openrouter }) => {
  const vl = "nvidia/nemotron-3.5-super-vl:free";
  await seed({ apiKey: CONNECTED.apiKey, when: "click" });
  const page = await context.newPage();
  await startRead(page);
  await expect.poll(() => noteText(page)).toMatch(done);
  expect(openrouter.probes).toBe(0);
  expect(openrouter.articleCalls).toEqual([{ models: [vl] }]);
  await page.close();

  await seed({ apiKey: CONNECTED.apiKey, when: "click", backupModel: "stub/backup" });
  const again = await context.newPage();
  await startRead(again);
  await expect.poll(() => noteText(again)).toMatch(/highlights · saved/);
  expect(openrouter.articleCalls).toHaveLength(1);
});
