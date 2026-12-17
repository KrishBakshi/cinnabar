import { describe, expect, test } from "bun:test";
import { buildBody } from "../src/background/openrouter";
import { CONFIG, EFFORT_PLANS, NEXT_EFFORT } from "../src/shared/config";
import { SYSTEM_PROMPT, targetCount, userMessage } from "../src/shared/prompt";
import { RESPONSE_SCHEMA } from "../src/shared/schema";
import { DEFAULT_SETTINGS, normalize } from "../src/shared/settings";
import { EFFORTS, type Line } from "../src/shared/types";
import { canonicalUrl, hostMatches, parseSiteInput, sha256 } from "../src/shared/util";
import { extractJson, validate } from "../src/shared/validate";
import { authUrl, pkcePair } from "../src/options/oauth";

const lines: Line[] = [
  { i: 0, text: "First sentence of the article, long enough.", heading: false },
  { i: null, text: "A heading", heading: true },
  { i: 1, text: "Second sentence of the article, long enough.", heading: false },
  { i: 2, text: "Third sentence of the article, long enough.", heading: false },
];

describe("validate", () => {
  test("keeps good picks, drops bad numbers, repeats and unknown roles", () => {
    const raw = { gist: "  A gist.  ", picks: [
      { i: 2, role: "thesis", source: "", source_type: "" },
      { i: 2, role: "evidence" },
      { i: 9, role: "thesis" },
      { i: 1, role: "summary" },
      { i: 0, role: "reference", source: "Ken Goldberg", source_type: "primary" },
    ] };
    const r = validate(raw, lines, 5);
    expect(r.picks).toEqual([{ i: 0, role: "reference", source: "Ken Goldberg", source_type: "primary" }, { i: 2, role: "thesis" }]);
    expect(r.gist).toBe("A gist.");
  });
  test("never returns more than k", () => {
    expect(validate({ gist: "", picks: [0, 1, 2].map((i) => ({ i, role: "thesis" })) }, lines, 2).picks.length).toBe(2);
  });
  test("extractJson tolerates code fences and surrounding text", () => {
    expect(extractJson('Here:\n```json\n{"gist":"g","picks":[]}\n```')).toEqual({ gist: "g", picks: [] });
    expect(() => extractJson("no json")).toThrow();
  });
});

describe("urls", () => {
  test("canonical URL drops tracking, fragments, www and trailing slash", () => {
    expect(canonicalUrl("https://www.LangChain.com/blog/goal-engineering/?utm_source=x&b=2&a=1#section"))
      .toBe("https://langchain.com/blog/goal-engineering?a=1&b=2");
  });
  test("never-send list matches subdomains only on dot boundaries", () => {
    expect(hostMatches("mail.google.com", ["google.com"])).toBe(true);
    expect(hostMatches("notgoogle.com", ["google.com"])).toBe(false);
  });
  test("parseSiteInput accepts domains and subdomains, rejects bare labels", () => {
    expect(parseSiteInput("example.com")).toBe("example.com");
    expect(parseSiteInput("https://WWW.News.Example.com/path")).toBe("news.example.com");
    expect(parseSiteInput("hi.anyotherdomain")).toBe("hi.anyotherdomain");
    expect(parseSiteInput("hi")).toBe(null);
    expect(parseSiteInput("com")).toBe(null);
    expect(parseSiteInput("")).toBe(null);
    expect(parseSiteInput("bad..host.com")).toBe(null);
  });
  test("sha256", async () => {
    expect(await sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("effort → models", () => {
  test("every level has a main model and at least one backup", () => {
    for (const e of EFFORTS) expect(EFFORT_PLANS[e].models.length).toBeGreaterThanOrEqual(2);
  });
  test("the request carries the level's model list, never a single user-chosen model", () => {
    const body = buildBody("thorough", true, "T", lines, 3);
    expect(body.models).toEqual(EFFORT_PLANS.thorough.models);
    expect(body.model).toBeUndefined();
    expect(body.reasoning).toEqual({ effort: "medium", exclude: true });
    expect((body.response_format as { json_schema: { schema: unknown } }).json_schema.schema).toEqual(RESPONSE_SCHEMA);
  });
  test("read again goes one level up and stops at Thorough", () => {
    expect(NEXT_EFFORT.fast).toBe("balanced");
    expect(NEXT_EFFORT.balanced).toBe("thorough");
    expect(NEXT_EFFORT.thorough).toBeUndefined();
  });
});

describe("prompt", () => {
  test("system prompt is fixed; the count and gist request go in the user message", () => {
    expect(SYSTEM_PROMPT).not.toMatch(/\d+ sentences/);
    expect(userMessage("T", lines, 4, false)).toContain("Choose 4 sentences. Leave gist empty.");
    expect(userMessage("T", lines, 4, true)).toContain("## A heading");
  });
  test("targetCount scales with density and stays in bounds", () => {
    expect(targetCount(10, 2)).toBe(CONFIG.highlightMin);
    expect(targetCount(1000, 3)).toBe(CONFIG.highlightMax);
    expect(targetCount(100, 1)).toBeLessThan(targetCount(100, 3));
  });
});

describe("settings", () => {
  test("stale cloud mode on a BYOK build becomes byok and keeps the key", () => {
    const prev = CONFIG.cloudEnabled;
    CONFIG.cloudEnabled = false;
    try {
      const s = normalize({ mode: "cloud", apiKey: "sk-or-v1-testkey" });
      expect(s.mode).toBe("byok");
      expect(s.apiKey).toBe("sk-or-v1-testkey");
    } finally {
      CONFIG.cloudEnabled = prev;
    }
  });

  test("missing or invalid fields fall back to defaults", () => {
    const s = normalize({ effort: "turbo", density: 9, roles: { thesis: false }, neverSend: ["a.com", 3, ""], dailyLimitUsd: -1, theme: "neon" });
    expect(s.effort).toBe(DEFAULT_SETTINGS.effort);
    expect(s.density).toBe(2);
    expect(s.roles.thesis).toBe(false);
    expect(s.roles.evidence).toBe(true);
    expect(s.neverSend).toEqual(["a.com"]);
    expect(s.dailyLimitUsd).toBe(DEFAULT_SETTINGS.dailyLimitUsd);
    expect(s.theme).toBe("system");
  });
});

describe("Connect with OpenRouter", () => {
  test("PKCE challenge is the base64url SHA-256 of the verifier", async () => {
    const { verifier, challenge } = await pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    expect(challenge).toBe(Buffer.from(digest).toString("base64url"));
  });
  test("auth URL carries the documented parameters", () => {
    const u = new URL(authUrl("https://abc.chromiumapp.org/openrouter", "CH", "ST"));
    expect(u.origin + u.pathname).toBe("https://openrouter.ai/auth");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("key_label")).toBe("Cinnabar");
    expect(u.searchParams.get("limit")).toBe("5");
    expect(u.searchParams.get("expiration")).toBe("90-days");
    expect(u.searchParams.get("state")).toBe("ST");
  });
});
