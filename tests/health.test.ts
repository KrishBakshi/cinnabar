import { describe, expect, test } from "bun:test";
import { CONFIG } from "../src/shared/config";
import { healthPassed, modelAfterHealth } from "../src/shared/health";

describe("primary health check", () => {
  test("passes only when the endpoint answered within the limit", () => {
    expect(healthPassed(true, CONFIG.healthTargetMs, CONFIG.healthMaxMs)).toBe(true);
    expect(healthPassed(true, CONFIG.healthMaxMs, CONFIG.healthMaxMs)).toBe(true);
    expect(healthPassed(true, CONFIG.healthMaxMs + 1, CONFIG.healthMaxMs)).toBe(false);
    expect(healthPassed(false, 200, CONFIG.healthMaxMs)).toBe(false);
  });
  test("a failed check selects the fallback, and a pass keeps the primary", () => {
    expect(modelAfterHealth("primary/model", "fallback/model", true)).toBe("primary/model");
    expect(modelAfterHealth("primary/model", "fallback/model", false)).toBe("fallback/model");
    expect(modelAfterHealth("primary/model", undefined, false)).toBe("primary/model");
  });
});
