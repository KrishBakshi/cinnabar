import { describe, expect, test } from "bun:test";
import { textrank, tokens } from "../src/shared/textrank";

describe("textrank", () => {
  const texts = [
    "Agents fail when their goal is vague, so goal engineering matters for agents.",
    "The weather in the valley was mild that spring.",
    "A clear goal tells agents what done looks like, and agents with clear goals fail less.",
    "Goal engineering means writing the goal for agents before writing the prompt.",
    "Her cousin owned a bakery near the station.",
  ];

  test("picks the sentences that share the most with the rest", () => {
    const top = textrank(texts, 3);
    expect(top).toHaveLength(3);
    expect(top).not.toContain(1);
    expect(top).not.toContain(4);
  });

  test("returns k distinct indices, never more than there are sentences", () => {
    expect(new Set(textrank(texts, 2)).size).toBe(2);
    expect(textrank(texts, 50)).toHaveLength(texts.length);
    expect(textrank([], 3)).toEqual([]);
  });

  test("is deterministic", () => {
    expect(textrank(texts, 3)).toEqual(textrank(texts, 3));
  });

  test("tokens drop stop words and single letters", () => {
    expect(tokens("The agents’ goal is a clear one")).toEqual(["agents", "goal", "clear", "one"]);
  });
});
