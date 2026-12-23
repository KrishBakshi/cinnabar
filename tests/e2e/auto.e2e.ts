/** Automatic mode gets its settings from the worker (never from storage) and still reads, asks or stays quiet. */
import type { BrowserContext } from "@playwright/test";
import { CONNECTED, expect, test } from "./fixtures";

const AUTO = { ...CONNECTED, when: "auto" };
/** A named site: Automatic keeps answers per host name, and a bare IP address isn't one. */
const HOST = "rivers.example";
const URL_ = `http://${HOST}/2026/why-rivers-bend`;

/** Long, with a byline and article metadata, so the local classifier is sure about it. */
async function serveArticle(context: BrowserContext) {
  const paragraph = (p: number) => `<p>${Array.from({ length: 5 }, (_, i) =>
    `Sentence ${p * 5 + i} explains how moving water erodes the outer bank of a river and leaves silt on the inner bank over many years.`).join(" ")}</p>`;
  const body = `<!doctype html><html><head><meta charset="utf-8"><title>Why rivers bend</title><meta name="author" content="A Writer">
<script type="application/ld+json">{"@type":"NewsArticle"}</script></head><body><article><h1>Why rivers bend</h1>
${Array.from({ length: 14 }, (_, p) => paragraph(p)).join("\n")}</article></body></html>`;
  await context.route(`http://${HOST}/**`, (route) => route.fulfill({ contentType: "text/html", body }));
}

test("on an allowed site it reads by itself", async ({ context, seed, noteText, openrouter }) => {
  await serveArticle(context);
  await seed({ ...AUTO, autoSites: { [HOST]: true } });
  const page = await context.newPage();
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await expect.poll(() => noteText(page), { timeout: 15_000 }).toMatch(/\d+ highlights/);
  expect(openrouter.articleCalls).toHaveLength(1);
});

test("on a site answered no it does nothing", async ({ context, seed, openrouter }) => {
  await serveArticle(context);
  await seed({ ...AUTO, autoSites: { [HOST]: false } });
  const page = await context.newPage();
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(6500); // past CONFIG.autoDwellMs
  expect(await page.locator("div[data-cinnabar]").count()).toBe(0);
  expect(openrouter.articleCalls).toHaveLength(0);
});

test("on a new site it asks first, then remembers the answer and keeps the key", async ({ context, worker, seed, openrouter, noteText }) => {
  await serveArticle(context);
  await seed(AUTO);
  const page = await context.newPage();
  await page.goto(URL_, { waitUntil: "domcontentloaded" });
  await expect.poll(() => noteText(page), { timeout: 15_000 }).toContain("New site");
  expect(openrouter.articleCalls).toHaveLength(0);
  // Clicked from the page's side: the note may be folded into its tab.
  await page.locator("div[data-cinnabar] [data-act=site-yes]").dispatchEvent("click");
  await expect.poll(() => noteText(page), { timeout: 10_000 }).toMatch(/\d+ highlights/);
  const saved = await worker.evaluate(async () => (await chrome.storage.local.get("settings")).settings as { autoSites: Record<string, boolean>; sealed: Record<string, unknown> });
  expect(saved.autoSites).toEqual({ [HOST]: true });
  expect(Object.keys(saved.sealed)).toEqual(["apiKey"]);
});
