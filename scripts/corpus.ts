/**
 * Runs the article gate (findBody -> extract -> isArticle) over tests/corpus/urls.tsv.
 * Needs the network, so it is not part of `bun test`. Pages are cached in tests/corpus/cache (gitignored).
 *   bun run corpus [--refresh] [--group <prefix>] [--verbose]
 * Pages that refuse a plain fetch or arrive as an empty JavaScript shell are rendered in headless Chrome
 * (CHROME=path to override), so they are judged as the extension sees them.
 */
import { parseHTML } from "linkedom";
import { parse, serialize } from "parse5";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const dir = new URL("../tests/corpus/", import.meta.url).pathname;
mkdirSync(dir + "cache", { recursive: true });

const args = process.argv.slice(2);
const refresh = args.includes("--refresh");
const verbose = args.includes("--verbose");
const only = args.includes("--group") ? args[args.indexOf("--group") + 1] ?? "" : "";

type Row = { expect: "article" | "not" | "info"; group: string; url: string };
const rows: Row[] = (await Bun.file(dir + "urls.tsv").text()).split("\n")
  .filter((l) => l.trim() && !l.startsWith("#"))
  .map((l) => { const [expect, group, url] = l.split("\t"); return { expect, group, url } as Row; })
  .filter((r) => r.group.startsWith(only));

// extract.ts reads the global `document`; linkedom's Range is stubbed because only the sentence count matters here.
const g = globalThis as any;
g.NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
const ex = await import("../src/content/extract");

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Visible text in raw HTML, without scripts and styles: near zero means the page is built by JavaScript. */
const visibleChars = (h: string) =>
  h.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;

/** A bot check (Cloudflare, Akamai, captcha) stands in for the page: no verdict on Cinnabar either way. */
const BOT_CHECK = /<title>\s*(just a moment|attention required|access denied|are you a robot|security check|please verify)|cf-chl-|challenge-platform|captcha-delivery|px-captcha|amzn-captcha/i;

/** The page as the extension sees it: rendered by headless Chrome, scripts run. */
async function render(url: string): Promise<string | undefined> {
  if (!(await Bun.file(CHROME).exists())) return undefined;
  // One profile per Chrome: instances running at once can't share one.
  const profile = mkdtempSync(`${tmpdir()}/cinnabar-corpus-`);
  const p = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`,
    "--virtual-time-budget=8000", `--user-agent=${UA}`, "--dump-dom", url], { stdout: "pipe", stderr: "ignore" });
  const timer = setTimeout(() => p.kill(), 60_000);
  const out = await new Response(p.stdout).text();
  clearTimeout(timer);
  await p.exited;
  rmSync(profile, { recursive: true, force: true });
  return visibleChars(out) > 200 ? out : undefined;
}

/** Static HTML first; rendered when the site refuses a plain fetch or sends an empty shell. Both are cached. */
async function html(url: string): Promise<{ html?: string; rendered?: boolean; error?: string }> {
  const key = `${dir}cache/${createHash("sha1").update(url).digest("hex").slice(0, 16)}`;
  if (!refresh && (await Bun.file(`${key}.rendered.html`).exists())) return { html: await Bun.file(`${key}.rendered.html`).text(), rendered: true };
  if (!refresh && (await Bun.file(`${key}.html`).exists())) return { html: await Bun.file(`${key}.html`).text() };
  let error = "";
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(25000) });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && !type.includes("html")) return { error: type || "not html" };
    if (res.ok) {
      const text = await res.text();
      if (visibleChars(text) >= 500 && !BOT_CHECK.test(text)) { await Bun.write(`${key}.html`, text); return { html: text }; }
      error = BOT_CHECK.test(text) ? "bot check" : "empty shell";
    } else error = `HTTP ${res.status}`;
  } catch (e) { error = String((e as Error).message ?? e).slice(0, 40); }
  const out = await renderSlot(() => render(url));
  if (!out) return { error: `${error}; not rendered` };
  if (BOT_CHECK.test(out)) return { error: `${error}; bot check` };
  await Bun.write(`${key}.rendered.html`, out);
  return { html: out, rendered: true };
}

const describe = (el: Element | null) =>
  el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className ? "." + el.className.split(/\s+/)[0] : ""}` : "none";

type Result = { r: Row; status: "pass" | "FAIL" | "fetch" | "ok" | "no"; note: string };

/** Runs `fn` over `items` with at most `n` at a time, keeping order. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]!); }
  }));
  return out;
}

let renders = 0;
const renderSlot = async <R>(fn: () => Promise<R>): Promise<R> => {
  while (renders >= 3) await Bun.sleep(200);
  renders++;
  try { return await fn(); } finally { renders--; }
};

function judge(r: Row, got: Awaited<ReturnType<typeof html>>): Result {
  if (!got.html) return { r, status: "fetch", note: got.error ?? "" };
  // linkedom does not apply the HTML parsing rules (implied <head>/<body>, unclosed tags); parse5 does, as browsers do.
  const { document } = parseHTML(serialize(parse(got.html)));
  g.document = document;
  document.createRange = () => ({ setStart() {}, setEnd() {} }) as any;
  try {
    const body = ex.findBody(document as any);
    const lines = body ? ex.extract(body) : [];
    const s = lines.filter((l) => !l.heading);
    const chars = s.reduce((a, l) => a + l.text.length, 0);
    const ok = ex.isArticle(lines);
    const status = r.expect === "info" ? (ok ? "ok" : "no") : ok === (r.expect === "article") ? "pass" : "FAIL";
    return { r, status, note: `${got.rendered ? "rendered · " : ""}${describe(body)} · ${s.length} sentences · ${chars} chars` };
  } catch (e) { return { r, status: "FAIL", note: "threw: " + String((e as Error).message).slice(0, 60) }; }
}

// Fetching runs in parallel; judging runs one page at a time, because extract.ts uses the global document.
let done = 0;
const pages = await pool(rows, 8, async (r) => {
  const got = await html(r.url);
  if (++done % 50 === 0) console.error(`fetched ${done}/${rows.length}`);
  return got;
});
const results = rows.map((r, i) => judge(r, pages[i]!));

const count = (s: string) => results.filter((x) => x.status === s).length;
for (const x of results) {
  if (!verbose && (x.status === "pass" || x.status === "ok")) continue;
  console.log(`${x.status.padEnd(5)} ${x.r.expect.padEnd(7)} ${x.r.group.padEnd(26)} ${x.note.padEnd(52)} ${x.r.url}`);
}
console.log(`\n${results.length} pages: ${count("pass")} pass, ${count("FAIL")} FAIL, ${count("fetch")} not fetched; info rows: ${count("ok")} read, ${count("no")} not read`);
process.exit(count("FAIL") ? 1 : 0);
