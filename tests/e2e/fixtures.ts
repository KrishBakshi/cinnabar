/**
 * Fixtures for driving Cinnabar like a reader would: Chromium with the extension loaded, a local article server,
 * and OpenRouter stubbed at the network layer. No real key is used and nothing leaves the machine.
 */
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MODEL = "stub/model";
const ROLES = ["thesis", "evidence", "reference", "definition", "takeaway"] as const;

/** Thirty plain sentences in <article> paragraphs: long enough for `isArticle()`. */
export const ARTICLE_TITLE = "Why rivers bend";
const SENTENCES = Array.from({ length: 30 }, (_, n) =>
  `Sentence ${n + 1} explains how moving water erodes the outer bank of a river and deposits silt on the inner bank over many years.`);
const ARTICLE_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>${ARTICLE_TITLE}</title></head>
<body><header><nav><a href="/">Home</a></nav></header>
<article><h1>${ARTICLE_TITLE}</h1>
${Array.from({ length: 6 }, (_, p) => `<p>${SENTENCES.slice(p * 5, p * 5 + 5).join(" ")}</p>`).join("\n")}
</article><footer>Footer text</footer></body></html>`;

export interface OpenRouterLog {
  /** Article calls (those with a system prompt), in order. */
  articleCalls: { models: string[] }[];
  /** Health probes of the primary. */
  probes: number;
  /** Models that behave like ones that always reason: 400 if asked not to, and thinking uses a tiny budget up. */
  alwaysReason: string[];
  /** Models that spend the whole budget thinking unless the request is the light one. */
  overthink: string[];
  /** Models that answer every call with a 429. */
  down: string[];
}

type Fixtures = {
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  openrouter: OpenRouterLog;
  articleUrl: string;
  /** Writes settings through the worker's storage; never a real key. */
  seed: (settings: Record<string, unknown>) => Promise<void>;
  /** Opens the article and starts a read the way the toolbar button does. */
  startRead: (page: Page) => Promise<void>;
  /** The note's shadow-root text. */
  noteText: (page: Page) => Promise<string>;
  /** Number of sentences painted with each `cin-<role>` highlight, read in the content script's world. */
  highlightCounts: (page: Page) => Promise<Record<string, number>>;
};

export const test = base.extend<Fixtures, { server: { url: string; close: () => Promise<void> } }>({
  server: [async ({}, use) => {
    const srv: Server = createServer((req, res) => {
      if (req.url === "/favicon.ico") { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(ARTICLE_HTML);
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as { port: number }).port;
    await use({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => srv.close(() => r())) });
    srv.close();
  }, { scope: "worker" }],

  articleUrl: async ({ server }, use) => use(`${server.url}/rivers`),

  openrouter: async ({}, use) => use({ articleCalls: [], probes: 0, alwaysReason: [], overthink: [], down: [] }),

  context: async ({ openrouter }, use) => {
    const ext = process.env.CINNABAR_EXT;
    if (!ext) throw new Error("CINNABAR_EXT is not set; global setup did not run");
    const profile = mkdtempSync(join(tmpdir(), "cinnabar-profile-"));
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    });

    await context.route("https://openrouter.ai/api/v1/models", (route) =>
      route.fulfill({ json: { data: [{ id: MODEL }, { id: "stub/backup" },
        { id: "stub/small", reasoning: { mandatory: true }, top_provider: { max_completion_tokens: 8192 } }] } }));
    await context.route("https://openrouter.ai/api/v1/chat/completions", async (route) => {
      const body = JSON.parse(route.request().postData() ?? "{}") as { models?: string[]; max_tokens?: number; reasoning?: { enabled?: boolean }; messages?: { role: string; content: string }[] };
      const messages = body.messages ?? [];
      const user = messages.find((m) => m.role === "user")?.content ?? "";
      const usage = { prompt_tokens: 100, completion_tokens: 20, cost: 0.0001 };
      const model = body.models?.[0] ?? MODEL;
      const reasons = openrouter.alwaysReason.includes(model);
      const probe = !messages.some((m) => m.role === "system");
      if (probe) openrouter.probes++;
      if (openrouter.down.includes(model)) return route.fulfill({ status: 429, json: { error: { message: "rate-limited" } } });
      if (reasons && body.reasoning?.enabled === false) {
        return route.fulfill({ status: 400, json: { error: { message: "Reasoning is mandatory for this endpoint and cannot be disabled." } } });
      }
      if (probe) {
        if (reasons) {
          return route.fulfill({ json: { model, choices: [{ message: { content: "" }, finish_reason: "length" }],
            usage: { ...usage, completion_tokens_details: { reasoning_tokens: body.max_tokens ?? 0 } } } });
        }
        return route.fulfill({ json: { model: body.models?.[0] ?? MODEL, choices: [{ message: { content: "ok" } }], usage } });
      }
      openrouter.articleCalls.push({ models: body.models ?? [] });
      if (openrouter.overthink.includes(model) && body.max_tokens !== 8192) {
        return route.fulfill({ json: { model, choices: [{ message: { content: "" }, finish_reason: "length" }], usage } });
      }
      const numbers = [...user.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]));
      const picks = numbers.filter((_, j) => j % 4 === 0).map((i, j) => {
        const role = ROLES[j % ROLES.length]!;
        return { i, role, source: role === "reference" ? "A field study" : "", source_type: role === "reference" ? "primary" : "" };
      });
      const content = JSON.stringify({ gist: "Rivers bend because water erodes one bank and builds the other.", picks });
      return route.fulfill({ json: { model: body.models?.[0] ?? MODEL, choices: [{ message: { content }, finish_reason: "stop" }], usage } });
    });

    await use(context);
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  },

  worker: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await use(sw);
  },

  extensionId: async ({ worker }, use) => use(new URL(worker.url()).host),

  seed: async ({ worker }, use) => {
    await use(async (settings) => {
      await worker.evaluate((s) => chrome.storage.local.set({ settings: s }), settings);
    });
  },

  startRead: async ({ worker, articleUrl }, use) => {
    await use(async (page) => {
      await page.goto(articleUrl, { waitUntil: "domcontentloaded" });
      await page.bringToFront();
      await worker.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url: `${url}*` });
        if (!tab?.id) throw new Error(`No tab for ${url}`);
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      }, articleUrl);
    });
  },

  noteText: async ({}, use) => {
    await use((page) => page.evaluate(() => document.querySelector("div[data-cinnabar]")?.shadowRoot?.textContent ?? ""));
  },

  highlightCounts: async ({ worker, articleUrl }, use) => {
    await use(async () => worker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url: `${url}*` });
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab!.id! },
        func: () => {
          const out: Record<string, number> = {};
          CSS.highlights.forEach((h, name) => { out[name] = h.size; });
          return out;
        },
      });
      return (res?.result ?? {}) as Record<string, number>;
    }, articleUrl));
  },
});

/** Settings for a connected reader who starts reads by hand. */
export const CONNECTED = { apiKey: "sk-or-e2e-fake", when: "click", primaryModel: MODEL, backupModel: "stub/backup" };

export { expect };
