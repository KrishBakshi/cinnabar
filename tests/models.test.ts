import { describe, expect, test } from "bun:test";
import { attemptBody, buildBody, callModel } from "../src/background/openrouter";
import { EFFORT_PLANS } from "../src/shared/config";
import { catalogIsStale, checkModel, exampleModels, modelFor, modelList, sameModel } from "../src/shared/models";
import { normalize } from "../src/shared/settings";

const known = new Set(["anthropic/claude-haiku-4.5", "openai/gpt-5-mini", ...Object.values(EFFORT_PLANS).flatMap((p) => p.models)]);
const none = { primary: "", backup: "" };

describe("model fields", () => {
  test("empty fields use the Effort level's own list, so the examples follow Effort", () => {
    expect(modelList("balanced", none, known)).toEqual(EFFORT_PLANS.balanced.models);
    expect(modelList("thorough", none, null)).toEqual(EFFORT_PLANS.thorough.models);
    expect(exampleModels("thorough").primary).toBe(EFFORT_PLANS.thorough.models[0]!);
  });
  test("a written primary with Backup empty falls back to the default model", () => {
    expect(modelList("balanced", { primary: "anthropic/claude-haiku-4.5", backup: "" }, known))
      .toEqual(["anthropic/claude-haiku-4.5", EFFORT_PLANS.balanced.models[0]!]);
    expect(modelList("balanced", { primary: "~z-ai/glm-latest:free", backup: "" }, new Set([...known, "~z-ai/glm-latest:free"])))
      .toEqual(["~z-ai/glm-latest:free", "nvidia/nemotron-3.5-super-vl:free"]);
  });
  test("Nemotron Super VL is the default for both fields, at every Effort level", () => {
    const vl = "nvidia/nemotron-3.5-super-vl:free";
    for (const effort of ["fast", "balanced", "thorough"] as const) {
      expect(exampleModels(effort)).toEqual({ primary: vl, backup: vl });
      expect(modelList(effort, none, known)).toEqual([vl]);
      expect(modelList(effort, { primary: "openai/gpt-5-mini", backup: "" }, known)).toEqual(["openai/gpt-5-mini", vl]);
      expect(modelList(effort, { primary: "", backup: "openai/gpt-5-mini" }, known)).toEqual([vl, "openai/gpt-5-mini"]);
      expect(modelList(effort, { primary: vl, backup: "" }, known)).toEqual([vl]);
    }
  });
  test("a written backup is kept", () => {
    expect(modelList("balanced", { primary: "~z-ai/glm-latest:free", backup: "openai/gpt-5-mini" }, new Set([...known, "~z-ai/glm-latest:free"])))
      .toEqual(["~z-ai/glm-latest:free", "openai/gpt-5-mini"]);
  });
  test("a misspelt or malformed name falls back to the example", () => {
    expect(checkModel("openai/gpt-5-mni", known)).toBe("missing");
    expect(checkModel("gpt-5-mini", known)).toBe("malformed");
    expect(modelFor("backup", "openai/gpt-5-mni", "balanced", known)).toBe(exampleModels("balanced").backup);
  });
  test("routing suffixes count as found; with no list the name is tried as written", () => {
    expect(checkModel("openai/gpt-5-mini:nitro", known)).toBe("found");
    expect(checkModel("someone/new-model", null)).toBe("unknown");
    expect(modelFor("primary", "someone/new-model", "fast", null)).toBe("someone/new-model");
  });
  test("~ aliases for a family's latest model are names too", () => {
    const aliases = new Set(["~z-ai/glm-latest:free", "~z-ai/glm-latest"]);
    expect(checkModel("~z-ai/glm-latest:free", aliases)).toBe("found");
    expect(modelFor("primary", "~z-ai/glm-latest:free", "fast", aliases)).toBe("~z-ai/glm-latest:free");
    expect(checkModel("~~z-ai/glm-latest", aliases)).toBe("malformed");
  });
  test("a backup answer is told apart from the model asked for", () => {
    expect(sameModel("z-ai/glm-5.1-20260901:free", "~z-ai/glm-latest:free")).toBe(true);
    expect(sameModel("nvidia/nemotron-3.5-super-vl:free", "~z-ai/glm-latest:free")).toBe(false);
    expect(sameModel("openai/gpt-5-mini-2025-08-07", "openai/gpt-5-mini")).toBe(true);
    expect(sameModel("nvidia/nemotron-3.5-super-vl:free", "particle-ai/particle-1:free")).toBe(false);
  });
  test("the same model twice is sent once", () => {
    expect(modelList("fast", { primary: "openai/gpt-5-mini", backup: "openai/gpt-5-mini" }, known)).toEqual(["openai/gpt-5-mini"]);
  });
  test("a catalog that lacks a written name is stale; one never fetched is not", () => {
    const glm = { primary: "~z-ai/glm-latest:free", backup: "" };
    expect(catalogIsStale(glm, new Set(["nvidia/nemotron-3.5-super-vl:free"]))).toBe(true);
    expect(catalogIsStale(glm, new Set(["~z-ai/glm-latest:free"]))).toBe(false);
    expect(catalogIsStale(glm, null)).toBe(false);
    expect(catalogIsStale({ primary: "", backup: "" }, new Set())).toBe(false);
  });
  test("the first call asks only the primary, and a failure asks the backup on its own", () => {
    const body = { models: ["~z-ai/glm-latest:free", "nvidia/nemotron-3-ultra-550b-a55b:free"], reasoning: { effort: "low", exclude: true }, max_tokens: 6000 };
    expect(attemptBody(body, "primary").models).toEqual(["~z-ai/glm-latest:free"]);
    expect(attemptBody(body, "backup").models).toEqual(["nvidia/nemotron-3-ultra-550b-a55b:free"]);
  });
  test("the request carries the chosen list, and Effort still sets the reasoning", () => {
    const body = buildBody("thorough", true, "T", [{ i: 0, text: "A sentence long enough to count here.", heading: false }], 1, ["openai/gpt-5-mini"]);
    expect(body.models).toEqual(["openai/gpt-5-mini"]);
    expect(body.reasoning).toEqual({ effort: "medium", exclude: true });
  });
  test("a failed primary health check sends the article to the fallback only", async () => {
    const calls: { models: string[]; article: boolean }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as { models: string[]; messages?: { content?: string }[] };
      const article = sent.messages?.[0]?.content !== "Reply with the word ok.";
      calls.push({ models: sent.models, article });
      if (!article) return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({
        model: "fallback/model",
        choices: [{ message: { content: "{\"gist\":\"g\",\"picks\":[]}" } }],
        usage: { prompt_tokens: 3, completion_tokens: 2, cost: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    try {
      const { chooseModel } = await import("../src/background/openrouter");
      const chosen = await chooseModel("sk-or-test", ["primary/model", "fallback/model"]);
      expect(chosen.model).toBe("fallback/model");
      const reply = await callModel("sk-or-test", { models: [chosen.model], messages: [{ role: "user", content: "article" }] }, 5000);
      expect(calls).toEqual([
        { models: ["primary/model"], article: false },
        { models: ["fallback/model"], article: true },
      ]);
      expect(reply.model).toBe("fallback/model");
    } finally {
      globalThis.fetch = real;
    }
  });
  test("a passing primary health check sends the article to the primary only", async () => {
    const calls: string[][] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const sent = JSON.parse(String(init?.body)) as { models: string[] };
      calls.push(sent.models);
      return new Response(JSON.stringify({
        model: "primary/model",
        choices: [{ message: { content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    try {
      const { chooseModel } = await import("../src/background/openrouter");
      expect((await chooseModel("sk-or-test", ["primary/model", "fallback/model"])).model).toBe("primary/model");
      expect(calls).toEqual([["primary/model"]]);
    } finally {
      globalThis.fetch = real;
    }
  });
  test("a 200 health check with no answer uses the fallback", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ choices: [] }), { status: 200, headers: { "Content-Type": "application/json" } })) as unknown as typeof fetch;
    try {
      const { chooseModel } = await import("../src/background/openrouter");
      expect((await chooseModel("sk-or-test", ["primary/model", "fallback/model"])).model).toBe("fallback/model");
    } finally {
      globalThis.fetch = real;
    }
  });
  test("a refused key on the health check does not send the article to the fallback", async () => {
    let calls = 0;
    const real = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: { message: "no" } }), { status: 401, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    try {
      const { chooseModel } = await import("../src/background/openrouter");
      await expect(chooseModel("sk-or-test", ["primary/model", "fallback/model"])).rejects.toMatchObject({ status: 401 });
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = real;
    }
  });
  test("settings keep model names as trimmed strings", () => {
    expect(normalize({ primaryModel: "  openai/gpt-5-mini ", backupModel: 7 })).toMatchObject({ primaryModel: "openai/gpt-5-mini", backupModel: "" });
    expect(normalize({})).toMatchObject({ primaryModel: "", backupModel: "" });
  });
});
