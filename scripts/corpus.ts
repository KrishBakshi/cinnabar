/**
 * Runs the article gate (findBody -> extract -> isArticle) over tests/corpus/urls.tsv.
 * Needs the network, so it is not part of `bun test`. Pages are cached in tests/corpus/cache (gitignored).
 *   bun run corpus [--refresh] [--group <prefix>] [--verbose]
 * Static HTML only: pages that build their text with JavaScript show up as "not read", not as failures.
 */
import { parseHTML } from "linkedom";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";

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
g.NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
const ex = await import("../src/content/extract");

async function html(url: string): Promise<{ html?: string; error?: string }> {
  const file = `${dir}cache/${createHash("sha1").update(url).digest("hex").slice(0, 16)}.html`;
  if (!refresh && (await Bun.file(file).exists())) return { html: await Bun.file(file).text() };
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(25000) });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    if (!(res.headers.get("content-type") ?? "").includes("html")) return { error: res.headers.get("content-type") ?? "not html" };
    const text = await res.text();
    await Bun.write(file, text);
    return { html: text };
  } catch (e) { return { error: String((e as Error).message ?? e).slice(0, 40) }; }
}

const describe = (el: Element | null) =>
  el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${typeof el.className === "string" && el.className ? "." + el.className.split(/\s+/)[0] : ""}` : "none";

type Result = { r: Row; status: "pass" | "FAIL" | "fetch" | "ok" | "no"; note: string };

async function run(r: Row): Promise<Result> {
  const got = await html(r.url);
  if (!got.html) return { r, status: "fetch", note: got.error ?? "" };
  const { document } = parseHTML(got.html);
  g.document = document;
  document.createRange = () => ({ setStart() {}, setEnd() {} }) as any;
  try {
    const body = ex.findBody(document as any);
    const lines = body ? ex.extract(body) : [];
    const s = lines.filter((l) => !l.heading);
    const chars = s.reduce((a, l) => a + l.text.length, 0);
    const ok = ex.isArticle(lines);
    const status = r.expect === "info" ? (ok ? "ok" : "no") : ok === (r.expect === "article") ? "pass" : "FAIL";
    return { r, status, note: `${describe(body)} · ${s.length} sentences · ${chars} chars` };
  } catch (e) { return { r, status: "FAIL", note: "threw: " + String((e as Error).message).slice(0, 60) }; }
}

// One page at a time: extract.ts uses the global document.
const results: Result[] = [];
for (const r of rows) results.push(await run(r));

const count = (s: string) => results.filter((x) => x.status === s).length;
for (const x of results) {
  if (!verbose && (x.status === "pass" || x.status === "ok")) continue;
  console.log(`${x.status.padEnd(5)} ${x.r.expect.padEnd(7)} ${x.r.group.padEnd(26)} ${x.note.padEnd(52)} ${x.r.url}`);
}
console.log(`\n${results.length} pages: ${count("pass")} pass, ${count("FAIL")} FAIL, ${count("fetch")} not fetched; info rows: ${count("ok")} read, ${count("no")} not read`);
process.exit(count("FAIL") ? 1 : 0);
