/** The primary health check: which models it lets through, when the fallback takes over, and what each case sends. */
import { afterEach, describe, expect, test } from "bun:test";
import { CallError, chooseModel, probeModel, readArticle } from "../src/background/openrouter";
import { CONFIG } from "../src/shared/config";
import { checkWasRefused, healthPassed, modelAfterHealth, modelIsUp, probeBody } from "../src/shared/health";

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

async function read(primary: Model, fallback: Model | null = plain) {
  const log: string[] = [];
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body)) as Sent & { messages: { role: string }[] };
    const probe = !sent.messages.some((m) => m.role === "system");
    const name = sent.models[0]!;
    log.push(`${name} ${probe ? "probe" : "article"}`);
    return (name === "primary" ? primary : fallback!)(sent, probe);
  }) as unknown as typeof fetch;
  const body = { messages: [{ role: "system", content: "s" }, { role: "user", content: "article" }], reasoning: { effort: "low", exclude: true }, max_tokens: 6000 };
  const out = await readArticle("sk-or-test", body, fallback ? ["primary", "fallback"] : ["primary"]).catch((e: CallError) => e);
  return { log, out, chosen: out instanceof Error ? null : out.chosen };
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
  const spent = (s: Sent, probe: boolean) => (probe ? reply("", "length", s.max_tokens) : reply("", "length", 6000, 0.02));
  test("a model that can turn reasoning off answers on the second try", async () => {
    const r = await read((s, probe) => (s.reasoning?.enabled === false ? reply(ANSWER, "stop") : spent(s, probe)));
    expect(r.log).toEqual(["primary probe", "primary article", "primary article"]);
    expect(r.chosen).toBe("primary");
  });
  const stuck: Model = (s, probe) => (s.reasoning?.enabled === false ? fails(400) : spent(s, probe));
  test("one that can't hands over to the fallback, and what it spent is counted", async () => {
    const r = await read(stuck);
    expect(r.log).toEqual(["primary probe", "primary article", "primary article", "fallback article"]);
    expect(r.out).toMatchObject({ chosen: "fallback", probeCost: 0.02 });
  });
  test("with no fallback the error gives the real reason", async () => {
    expect((await read(stuck, null)).out).toMatchObject({ message: "The model used its whole output budget on reasoning" });
  });
});
