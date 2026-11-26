import { PickIn, ReplyIn } from "./schema";
import type { Line, Pick } from "./types";

interface Parsed {
  picks: Pick[];
  gist: string;
  dropped: number;
}

/** Pull the JSON object out of a reply, tolerating code fences or text around it. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced?.[1] ?? text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in the reply");
  return JSON.parse(body.slice(start, end + 1));
}

/**
 * 1. Zod checks the shape: the outer object, then each pick on its own, so one bad pick doesn't discard the rest.
 * 2. Article rules Zod can't know: the number must be a real, non-heading sentence, no repeats, at most k.
 */
export function validate(raw: unknown, lines: Line[], k: number): Parsed {
  const valid = new Set(lines.filter((l) => !l.heading && l.i !== null).map((l) => l.i as number));
  const reply = ReplyIn.parse(raw ?? {});
  const seen = new Set<number>();
  const picks: Pick[] = [];
  for (const item of reply.picks) {
    const r = PickIn.safeParse(item);
    if (!r.success) continue;
    const p = r.data;
    if (!valid.has(p.i) || seen.has(p.i)) continue;
    seen.add(p.i);
    const pick: Pick = { i: p.i, role: p.role };
    if (p.role === "reference" && p.source?.trim()) {
      pick.source = p.source.trim().slice(0, 120);
      if (p.source_type) pick.source_type = p.source_type;
    }
    picks.push(pick);
    if (picks.length >= k) break;
  }
  return { picks: picks.sort((a, b) => a.i - b.i), gist: reply.gist.trim().slice(0, 600), dropped: reply.picks.length - picks.length };
}
