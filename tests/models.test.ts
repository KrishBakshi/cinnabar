import { describe, expect, test } from "bun:test";
import { buildBody } from "../src/background/openrouter";
import { EFFORT_PLANS } from "../src/shared/config";
import { checkModel, exampleModels, modelFor, modelList, sameModel } from "../src/shared/models";
import { normalize } from "../src/shared/settings";

const known = new Set(["anthropic/claude-haiku-4.5", "openai/gpt-5-mini", ...Object.values(EFFORT_PLANS).flatMap((p) => p.models)]);
const none = { primary: "", backup: "" };

describe("model fields", () => {
  test("empty fields use the Effort level's own list, so the examples follow Effort", () => {
    expect(modelList("balanced", none, known)).toEqual(EFFORT_PLANS.balanced.models);
    expect(modelList("thorough", none, null)).toEqual(EFFORT_PLANS.thorough.models);
    expect(exampleModels("thorough").primary).toBe(EFFORT_PLANS.thorough.models[0]!);
  });
  test("a written name that's on OpenRouter is used; the other slot keeps its example", () => {
    expect(modelList("balanced", { primary: "anthropic/claude-haiku-4.5", backup: "" }, known))
      .toEqual(["anthropic/claude-haiku-4.5", exampleModels("balanced").backup]);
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
  test("the request carries the chosen list, and Effort still sets the reasoning", () => {
    const body = buildBody("thorough", true, "T", [{ i: 0, text: "A sentence long enough to count here.", heading: false }], 1, ["openai/gpt-5-mini"]);
    expect(body.models).toEqual(["openai/gpt-5-mini"]);
    expect(body.reasoning).toEqual({ effort: "medium", exclude: true });
  });
  test("settings keep model names as trimmed strings", () => {
    expect(normalize({ primaryModel: "  openai/gpt-5-mini ", backupModel: 7 })).toMatchObject({ primaryModel: "openai/gpt-5-mini", backupModel: "" });
    expect(normalize({})).toMatchObject({ primaryModel: "", backupModel: "" });
  });
});
