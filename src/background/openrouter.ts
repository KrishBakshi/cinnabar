import { CONFIG, EFFORT_PLANS } from "../shared/config";
import { SYSTEM_PROMPT, userMessage } from "../shared/prompt";
import { OpenRouterResponse, RESPONSE_SCHEMA } from "../shared/schema";
import type { Effort, ErrorCode, Line, Reasoning, Usage } from "../shared/types";

export class CallError extends Error {
  status?: number;
  /** `outOfBudget`: reasoning used the whole output budget and left no answer (`usage` is still billed). */
  constructor(public code: ErrorCode, message: string, public outOfBudget = false, public usage?: Usage) {
    super(message);
  }
}

/** "none" sends `enabled: false`, the only form every tested model respects. */
const reasoningFor = (r: Reasoning) => (r === "none" ? { enabled: false } : { effort: r, exclude: true });

/**
 * The model is chosen per request: `models` is tried in order (primary, then backup). By default it's the Effort
 * level's list; `modelList` in src/shared/models.ts swaps in the models you wrote. The key never picks it.
 * Effort always sets the reasoning.
 */
export function buildBody(effort: Effort, wantGist: boolean, title: string, lines: Line[], k: number,
  models: string[] = EFFORT_PLANS[effort].models): Record<string, unknown> {
  const plan = EFFORT_PLANS[effort];
  return {
    models,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage(title, lines, k, wantGist) },
    ],
    response_format: { type: "json_schema", json_schema: { name: "highlights", strict: true, schema: RESPONSE_SCHEMA } },
    reasoning: reasoningFor(plan.reasoning),
    max_tokens: CONFIG.maxTokens,
  };
}

export interface Reply {
  content: string;
  model: string;
  usage: Usage;
}

const readUsage = (u: OpenRouterResponse["usage"]): Usage => ({
  input: u?.prompt_tokens ?? 0,
  output: u?.completion_tokens ?? 0,
  reasoning: u?.completion_tokens_details?.reasoning_tokens ?? 0,
  cached: u?.prompt_tokens_details?.cached_tokens ?? 0,
  cost: u?.cost ?? 0,
});

async function once(apiKey: string, body: Record<string, unknown>, timeoutMs: number): Promise<Reply> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response, text: string;
  try {
    res = await fetch(CONFIG.endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "X-OpenRouter-Title": CONFIG.appTitle, "HTTP-Referer": CONFIG.appUrl },
      body: JSON.stringify(body),
    });
    text = await res.text(); // inside the timeout: the body arrives only when the model has finished
  } catch (e) {
    throw (e as Error).name === "AbortError"
      ? new CallError("timeout", `No answer within ${Math.round(timeoutMs / 1000)} s`)
      : new CallError("network", "Could not reach OpenRouter");
  } finally {
    clearTimeout(timer);
  }
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { /* handled below */ }
  const parsed = OpenRouterResponse.safeParse(raw);
  const json = parsed.success ? parsed.data : undefined;
  if (!res.ok) {
    const err = new CallError("http", `OpenRouter returned ${res.status}: ${json?.error?.message ?? text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  if (raw === undefined) throw new CallError("network", "OpenRouter's response was incomplete");
  if (!json) throw new CallError("bad_reply", "OpenRouter's response was not in the expected format");
  const choice = json.choices[0];
  const content = choice?.message?.content ?? "";
  if (!content && choice?.finish_reason === "length") {
    throw new CallError("bad_reply", "The model used its whole output budget on reasoning", true, readUsage(json.usage));
  }
  if (!content) throw new CallError("bad_reply", "The reply was empty");
  return { content, model: json.model ?? String((body.models as string[])[0]), usage: readUsage(json.usage) };
}

const retryable = (e: CallError) =>
  e.code === "network" || e.code === "timeout" || (e.code === "http" && (e.status === 429 || (e.status ?? 0) >= 500));

/** At most two attempts: the same request again, or again with reasoning off if reasoning used up the budget. */
export async function callModel(apiKey: string, body: Record<string, unknown>, timeoutMs = CONFIG.timeoutMs): Promise<Reply> {
  try {
    return await once(apiKey, body, timeoutMs);
  } catch (e) {
    if (!(e instanceof CallError) || !(e.outOfBudget || retryable(e))) throw e;
    if (!e.outOfBudget) await new Promise((r) => setTimeout(r, CONFIG.retryDelayMs));
    const reply = await once(apiKey, e.outOfBudget ? { ...body, reasoning: reasoningFor("none") } : body, timeoutMs);
    if (e.usage) for (const f of ["input", "output", "reasoning", "cached", "cost"] as const) reply.usage[f] += e.usage[f];
    return reply;
  }
}

/** Checks a key: OpenRouter's key endpoint answers 200 for a valid key. */
export async function testKey(apiKey: string): Promise<{ ok: boolean; label?: string; remaining?: number | null; message?: string }> {
  for (const url of ["https://openrouter.ai/api/v1/key", "https://openrouter.ai/api/v1/auth/key"]) {
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
      if (res.status === 404) continue;
      if (!res.ok) return { ok: false, message: res.status === 401 ? "OpenRouter doesn't recognise this key." : `OpenRouter returned ${res.status}.` };
      const j = (await res.json()) as { data?: { label?: string; limit_remaining?: number | null } };
      return { ok: true, label: j.data?.label, remaining: j.data?.limit_remaining ?? null };
    } catch {
      return { ok: false, message: "Could not reach OpenRouter." };
    }
  }
  return { ok: false, message: "Could not check the key." };
}
