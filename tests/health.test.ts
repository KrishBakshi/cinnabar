/** The primary health check: which models it lets through, when the fallback takes over, and what each case sends. */
import { afterEach, describe, expect, test } from "bun:test";
import { isSmall } from "../src/background/models";
import { CallError, chooseModel, lightBody, probeModel, readArticle, type Light } from "../src/background/openrouter";
import { CONFIG } from "../src/shared/config";
import { checkWasRefused, healthPassed, modelAfterHealth, modelIsUp, probeBody } from "../src/shared/health";
import { shortlist } from "../src/shared/prompt";

describe("primary health check", () => {
  test("a fast success passes and a slow or failed one does not", () => {
    expect(healthPassed(true, CONFIG.healthTargetMs, CONFIG.healthMaxMs)).toBe(true);
    expect(healthPassed(true, CONFIG.healthMaxMs, CONFIG.healthMaxMs)).toBe(true);
    expect(healthPassed(true, CONFIG.healthMaxMs + 1, CONFIG.healthMaxMs)).toBe(false);
    expect(healthPassed(false, 200, CONFIG.healthMaxMs)).toBe(false);
  });
  test("a passing primary keeps the article, and a failed one uses the fallback", () => {
    expect(modelAfterHealth("primary/model", "fallback/model", true)).toBe("primary/model");
    expect(modelAfterHealth("primary/model", "fallback/model", false)).toBe("fallback/model");
    expect(modelAfterHealth("primary/model", undefined, false)).toBe("primary/model");
  });
  test("the request carries nothing optional a model could refuse", () => {
    expect(Object.keys(probeBody("a/b", 16)).sort()).toEqual(["max_tokens", "messages", "models"]);
  });
  test("generating counts as up, with or without an answer", () => {
    expect(modelIsUp({ content: "ok", finish: "stop", reasoningTokens: 0 })).toBe(true);
    expect(modelIsUp({ content: "", finish: "length", reasoningTokens: 16 })).toBe(true);
    expect(modelIsUp({ content: "", finish: "length", reasoningTokens: 0 })).toBe(true); // not every provider counts them
    expect(modelIsUp({ content: "", finish: "stop", reasoningTokens: 12 })).toBe(true);
    expect(modelIsUp({ content: " ", finish: "stop", reasoningTokens: 0 })).toBe(false);
    expect(modelIsUp({ content: "o", finish: "error", reasoningTokens: 4 })).toBe(false);
  });
  test("only a refused request counts as a refused check", () => {
    expect([400, 422].every(checkWasRefused)).toBe(true);
    expect([401, 402, 403, 404, 408, 429, 500, 502, 503].some(checkWasRefused)).toBe(false);
  });
});

/** Whole reads against a pretend OpenRouter. Each model is a function of the request; the log is "model probe|article". */
type Sent = { models: string[]; max_tokens: number; reasoning?: { enabled?: boolean } };
type Model = (sent: Sent, probe: boolean) => Response | Promise<Response>;

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

const ANSWER = '{"gist":"g","picks":[]}';
const reply = (content: string, finish: string, reasoning = 0, cost = 0) => Response.json({
  choices: [{ message: { content }, finish_reason: finish }],
  usage: { prompt_tokens: 5, completion_tokens: 16, cost, completion_tokens_details: { reasoning_tokens: reasoning } },
});
const fails = (status: number, message = "no") => Response.json({ error: { message } }, { status });

const plain: Model = (_s, probe) => reply(probe ? "ok" : ANSWER, "stop");
/** What LFM and Intellect do: reasoning can't be turned off, and thinking uses a tiny budget up. */
const alwaysReasons: Model = (s, probe) => {
  if (s.reasoning?.enabled === false) return fails(400, "Reasoning is mandatory for this endpoint and cannot be disabled.");
  return probe ? reply("", "length", s.max_tokens) : reply(ANSWER, "stop", 2000);
};

async function read(primary: Model, fallback: Model | null = plain, light?: Light) {
  const log: string[] = [];
  const all: Sent[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body)) as Sent & { messages: { role: string }[] };
    const probe = !sent.messages.some((m) => m.role === "system");
    const name = sent.models[0]!;
    log.push(`${name} ${probe ? "probe" : "article"}`);
    all.push(sent);
    return (name === "primary" ? primary : fallback!)(sent, probe);
  }) as unknown as typeof fetch;
  const body = { messages: [{ role: "system", content: "s" }, { role: "user", content: "article" }], reasoning: { effort: "low", exclude: true }, max_tokens: 6000 };
  const out = await readArticle("sk-or-test", body, fallback ? ["primary", "fallback"] : ["primary"], light).catch((e: CallError) => e);
  return { log, sent: all, out, chosen: out instanceof Error ? null : out.chosen };
}

const PRIMARY_READS = ["primary probe", "primary article"];
const FALLBACK_READS = ["primary probe", "fallback article"];

describe("which model reads the article", () => {
  test("a model that always reasons keeps the article", async () => {
    const r = await read(alwaysReasons);
    expect(r.log).toEqual(PRIMARY_READS);
    expect(r.chosen).toBe("primary");
  });
  test("a model that doesn't reason keeps the article", async () => {
    expect((await read(plain)).log).toEqual(PRIMARY_READS);
  });
  test("a check refused for its settings still gives the primary the article", async () => {
    for (const status of [400, 422]) {
      expect((await read((_s, probe) => (probe ? fails(status) : reply(ANSWER, "stop")))).log).toEqual(PRIMARY_READS);
    }
  });
  test("a primary that refuses the check and the article hands over to the fallback, without a loop", async () => {
    const r = await read(() => fails(400));
    expect(r.log).toEqual(["primary probe", "primary article", "fallback article"]);
    expect(r.chosen).toBe("fallback");
  });
  test("a primary that is missing, rate-limited or broken never gets the article", async () => {
    for (const status of [404, 408, 429, 500, 502, 503]) {
      const r = await read(() => fails(status));
      expect(r.log).toEqual(FALLBACK_READS);
      expect(r.chosen).toBe("fallback");
    }
  });
  test("a 200 that carries an error, a failed generation or nothing uses the fallback", async () => {
    const bad = [() => Response.json({ error: { message: "upstream" } }), () => reply("", "error", 3), () => reply("", "stop"),
      () => Response.json({ choices: [] }), () => new Response("not json")];
    for (const model of bad) expect((await read(model)).log).toEqual(FALLBACK_READS);
  });
  test("a refused key stops the read: nothing goes to the fallback", async () => {
    for (const status of [401, 402, 403]) {
      const r = await read(() => fails(status));
      expect(r.log).toEqual(["primary probe"]);
      expect(r.out).toMatchObject({ status });
    }
  });
  test("with no fallback there is no check: the primary gets the article", async () => {
    expect((await read(alwaysReasons, null)).log).toEqual(["primary article"]);
  });
  test("a stuck primary is dropped at the time limit", async () => {
    globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) => new Promise((_ok, no) => {
      init?.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
    const h = await probeModel("sk-or-test", "primary", 50);
    expect(h.ok).toBe(false);
    expect(h.ms).toBeLessThan(1000);
  });
  test("the check is one small call", async () => {
    let sent: Sent | undefined;
    globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => { sent = JSON.parse(String(init?.body)); return reply("ok", "stop"); }) as unknown as typeof fetch;
    await chooseModel("sk-or-test", ["primary", "fallback"]);
    expect(sent).toEqual(probeBody("primary", CONFIG.healthMaxTokens) as unknown as Sent);
  });
});

describe("reasoning that used the whole budget", () => {
  const big = Array.from({ length: 90 }, (_, i) => ({ i, text: `Sentence ${i} says what moving water does to bank ${i % 7} of a river over many years.`, heading: i % 30 === 0 }));
  const light = (first?: string[]) => ({ body: lightBody("balanced", true, "T", big, 11), first: new Set(first) });
  const isLight = (s: Sent) => s.max_tokens === CONFIG.lightMaxTokens;
  /** What LFM does: thinks until the budget is gone on the full article, and answers the light request. */
  const small: Model = (s, probe) => (probe ? reply("", "length", s.max_tokens) : isLight(s) ? reply(ANSWER, "stop", 2500, 0.01) : reply("", "length", 6000, 0.02));
  const stuck: Model = (s, probe) => reply("", "length", probe ? s.max_tokens : 6000, 0.02);

  test("the same model answers the light request, and both tries are counted", async () => {
    const r = await read(small, plain, light());
    expect(r.log).toEqual(["primary probe", "primary article", "primary article"]);
    expect(r.chosen).toBe("primary");
    expect((r.out as { usage: { cost: number } }).usage.cost).toBeCloseTo(0.03);
  });
  test("a model known to be small gets the light request first", async () => {
    const r = await read(small, plain, light(["primary"]));
    expect(r.log).toEqual(PRIMARY_READS);
    expect(isLight(r.sent[1]!)).toBe(true);
  });
  test("one that still can't finish hands over to the fallback, which gets the full article", async () => {
    const r = await read(stuck, plain, light());
    expect(r.log).toEqual(["primary probe", "primary article", "primary article", "fallback article"]);
    expect(isLight(r.sent[3]!)).toBe(false);
    expect((r.out as { probeCost: number }).probeCost).toBeCloseTo(0.06); // the check and both tries
    expect((await read(stuck, plain, light(["primary"]))).log).toEqual(["primary probe", "primary article", "fallback article"]);
  });
  test("with no fallback the error gives the real reason", async () => {
    expect((await read(stuck, null, light())).out).toMatchObject({ message: "The model used its whole output budget on reasoning" });
  });
  test("no request ever turns reasoning off", async () => {
    for (const model of [plain, small, stuck, alwaysReasons, () => fails(400), () => fails(429)] as Model[]) {
      const { sent } = await read(model, model, light());
      expect(sent.some((s) => s.reasoning?.enabled === false)).toBe(false);
    }
  });
  test("the light request is short and keeps the article's order, numbers and ending", () => {
    const list = shortlist(big);
    expect(list).toHaveLength(CONFIG.lightSentences);
    const at = list.map((l) => l.i!);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at.filter((i) => i >= 60).length).toBe(8);
    expect(list.some((l) => l.heading)).toBe(false);
    expect(shortlist(big.slice(0, 12)).length).toBe(11); // short articles are sent whole, without headings
    const user = (lightBody("balanced", true, "T", big, 15).messages as { content: string }[])[1]!.content;
    expect(user).toStartWith(`Choose ${CONFIG.lightHighlights} sentences.`);
  });
  test("small means it always reasons and can write little", () => {
    expect(isSmall({ reasoning: { mandatory: true }, top_provider: { max_completion_tokens: 8192 } })).toBe(true);
    expect(isSmall({ reasoning: { mandatory: true }, top_provider: { max_completion_tokens: 131072 } })).toBe(false);
    expect(isSmall({ reasoning: { mandatory: false }, top_provider: { max_completion_tokens: 8192 } })).toBe(false);
    expect(isSmall({ reasoning: null, top_provider: null })).toBe(false);
  });
});
