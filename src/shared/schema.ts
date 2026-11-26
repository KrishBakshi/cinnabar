/** The model's reply format, defined once: the JSON Schema sent to OpenRouter and the checks both derive from it. */
import * as z from "zod";
import { ROLES } from "./types";

const pickFields = {
  i: z.int().min(0),
  role: z.enum(ROLES),
  source: z.string().describe("who is cited; empty unless role is reference"),
  source_type: z.enum(["primary", "secondary", ""]),
};

/** What the model is asked for: every field required, nothing extra (strict structured output). */
export const PickWire = z.strictObject(pickFields);
export const ReplyWire = z.strictObject({ gist: z.string(), picks: z.array(PickWire) });

/** What is accepted back per pick: source fields optional, extras ignored, `id` accepted for `i`. */
export const PickIn = z.preprocess(
  (v) => (v && typeof v === "object" && !("i" in v) && "id" in v ? { ...v, i: (v as { id: unknown }).id } : v),
  z.object({ ...pickFields, source: pickFields.source.optional(), source_type: pickFields.source_type.optional() }),
);

/** Outer shape; anything malformed falls back to empty instead of throwing, so good picks survive. */
export const ReplyIn = z
  .object({
    gist: z.string().catch(""),
    picks: z.array(z.unknown()).catch([]),
  })
  .catch({ gist: "", picks: [] });

/** JSON Schema for `response_format`, without the parts some providers reject. */
function toWireSchema(schema: z.ZodType): Record<string, unknown> {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === "$schema") continue;
      if ((k === "maximum" || k === "minimum") && Math.abs(v as number) === Number.MAX_SAFE_INTEGER) continue;
      out[k] = strip(v);
    }
    return out;
  };
  return strip(z.toJSONSchema(schema)) as Record<string, unknown>;
}

export const RESPONSE_SCHEMA = toWireSchema(ReplyWire);

/** The parts of OpenRouter's response the extension reads. */

const count = z.number().nonnegative().catch(0);

export const OpenRouterResponse = z.object({
  model: z.string().optional(),
  choices: z
    .array(z.object({
      message: z.object({ content: z.string().nullish() }).optional(),
      finish_reason: z.string().nullish(),
    }))
    .default([]),
  usage: z
    .object({
      prompt_tokens: count,
      completion_tokens: count,
      cost: count,
      prompt_tokens_details: z.object({ cached_tokens: count }).partial().nullish(),
      completion_tokens_details: z.object({ reasoning_tokens: count }).partial().nullish(),
    })
    .partial()
    .optional(),
  error: z.object({ message: z.string() }).partial().optional(),
});
export type OpenRouterResponse = z.infer<typeof OpenRouterResponse>;
