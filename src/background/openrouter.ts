import { hideKeys, keyFetch } from "./keyfetch";
import { CONFIG, EFFORT_PLANS } from "../shared/config";
import { checkWasRefused, healthPassed, modelAfterHealth, modelIsUp, probeBody } from "../shared/health";
import { LIGHT_PROMPT, SYSTEM_PROMPT, shortlist, userMessage } from "../shared/prompt";
import { OpenRouterResponse, RESPONSE_SCHEMA } from "../shared/schema";
import type { Effort, ErrorCode, Line, Reasoning, Usage } from "../shared/types";

export class CallError extends Error {
  status?: number;
  /** `outOfBudget`: reasoning used the whole output budget and left no answer (`usage` is still billed). */
  constructor(public code: ErrorCode, message: string, public outOfBudget = false, public usage?: Usage) {
    super(message);
  }
}

/** Never `enabled: false`: a third of OpenRouter's models can't turn reasoning off and refuse the request. */
const reasoningFor = (r: Reasoning) => ({ effort: r, exclude: true });

/**
 * The model is chosen per request. By default `models` is the Effort level's list; `modelList` in src/shared/models.ts
 * swaps in the models you wrote. The key never picks it. Effort always sets the reasoning.
 *
 * Before the article is sent, the primary gets a short health check. The article then goes to one model only:
 * the primary if that check passed, otherwise the fallback. The two are never asked at the same time.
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

/**
 * The same read made small: short instructions and only the strongest sentences. Sent first to small models, and to
 * any model that spent its whole budget reasoning about the full article.
 */
export function lightBody(effort: Effort, wantGist: boolean, title: string, lines: Line[], k: number): Record<string, unknown> {
  return {
    ...buildBody(effort, wantGist, title, lines, k),
    messages: [
      { role: "system", content: LIGHT_PROMPT },
      { role: "user", content: userMessage(title, shortlist(lines), Math.min(k, CONFIG.lightHighlights), wantGist) },
    ],
    max_tokens: CONFIG.lightMaxTokens,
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
    res = await keyFetch(apiKey, CONFIG.endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "X-OpenRouter-Title": CONFIG.appTitle, "HTTP-Referer": CONFIG.appUrl },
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
    const err = new CallError("http", `OpenRouter returned ${res.status}: ${providerError(raw, json, text)}`);
    err.status = res.status;
    throw err;
  }
  if (raw === undefined) throw new CallError("network", "OpenRouter's response was incomplete");
  if (!json) throw new CallError("bad_reply", "OpenRouter's response was not in the expected format");
  if (json.error?.message) {
    const err = new CallError("http", `OpenRouter returned ${res.status}: ${providerError(raw, json, text)}`);
    err.status = res.status;
    throw err;
  }
  const choice = json.choices[0];
  const content = choice?.message?.content ?? "";
  if (!content && choice?.finish_reason === "length") {
    throw new CallError("bad_reply", "The model used its whole output budget on reasoning", true, readUsage(json.usage));
  }
  if (!content) throw new CallError("bad_reply", "The reply was empty");
  return { content, model: json.model ?? String((body.models as string[])[0]), usage: readUsage(json.usage) };
}

/** OpenRouter's short message is often just "Provider returned error"; the provider text is in metadata.raw. */
function providerError(raw: unknown, json: OpenRouterResponse | undefined, text: string): string {
  const meta = raw && typeof raw === "object" && "error" in raw ? (raw as { error?: { metadata?: { raw?: unknown } } }).error?.metadata?.raw : undefined;
  const detail = typeof meta === "string" && meta.trim() ? meta.trim() : (json?.error?.message ?? text);
  return hideKeys(detail).slice(0, 300); // blank first: a cut could leave part of a key
}

const retryable = (e: CallError) =>
  e.code === "network" || e.code === "timeout" || (e.code === "http" && (e.status === 429 || (e.status ?? 0) >= 500));

function modelAt(body: Record<string, unknown>, index: number): string | undefined {
  const models = body.models;
  if (!Array.isArray(models)) return undefined;
  const name = models[index];
  return typeof name === "string" && name ? name : undefined;
}

/**
 * The body for one attempt. `backup` is the second name in `models`. The page waits for two calls
 * (`content/index.ts`), so there is no third.
 */
export function attemptBody(body: Record<string, unknown>, which: "primary" | "backup"): Record<string, unknown> {
  const name = (which === "backup" ? modelAt(body, 1) : undefined) ?? modelAt(body, 0);
  return name ? { ...body, models: [name] } : { ...body };
}

export interface Health {
  ok: boolean;
  ms: number;
  status?: number;
  error?: string;
  cost: number;
}

const keyFailed = (status?: number) => status === 401 || status === 402 || status === 403;

/**
 * A short probe of one model. It sends no article text. The call is aborted at `healthMaxMs`, so a stuck
 * primary cannot hold the read past that limit.
 */
export async function probeModel(apiKey: string, model: string, timeoutMs = CONFIG.healthMaxMs): Promise<Health> {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await keyFetch(apiKey, CONFIG.endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "X-OpenRouter-Title": CONFIG.appTitle, "HTTP-Referer": CONFIG.appUrl },
      body: JSON.stringify(probeBody(model, CONFIG.healthMaxTokens)),
    });
    const text = await res.text();
    const ms = Date.now() - t0;
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { /* checked below */ }
    const parsed = OpenRouterResponse.safeParse(raw);
    const json = parsed.success ? parsed.data : undefined;
    const { cost, reasoning } = readUsage(json?.usage);
    if (!res.ok) return { ok: checkWasRefused(res.status), ms, status: res.status, error: providerError(raw, json, text), cost };
    const choice = json?.choices[0];
    const up = modelIsUp({ content: choice?.message?.content ?? "", finish: choice?.finish_reason, reasoningTokens: reasoning });
    if (!json || json.error?.message || !up) {
      return { ok: false, ms, status: res.status, error: providerError(raw, json, text) || "The health check returned no answer", cost };
    }
    return { ok: true, ms, status: res.status, cost };
  } catch (e) {
    const ms = Date.now() - t0;
    const timedOut = (e as Error).name === "AbortError";
    return { ok: false, ms, error: timedOut ? `No answer within ${Math.round(timeoutMs / 1000)} s` : "Could not reach OpenRouter", cost: 0 };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Choose the one model that will read the article. A fallback is used only when the primary health check
 * fails or takes longer than `healthMaxMs`. With no fallback, the primary is used without a probe.
 */
export async function chooseModel(apiKey: string, models: string[]): Promise<{ model: string; cost: number }> {
  const primary = models[0]!;
  const fallback = models[1];
  if (!fallback) return { model: primary, cost: 0 };
  const health = await probeModel(apiKey, primary);
  if (keyFailed(health.status)) {
    const err = new CallError("http", `OpenRouter returned ${health.status}: ${health.error ?? "the key was refused"}`);
    err.status = health.status;
    throw err;
  }
  const healthy = healthPassed(health.ok, health.ms, CONFIG.healthMaxMs);
  console.warn("Cinnabar: primary health check", { primary, ok: health.ok, ms: health.ms, status: health.status, error: health.error, targetMs: CONFIG.healthTargetMs, maxMs: CONFIG.healthMaxMs });
  if (!healthy) console.warn("Cinnabar: primary health check failed, using the fallback", { primary, fallback, ms: health.ms, error: health.error });
  else if (health.ms > CONFIG.healthTargetMs) console.warn("Cinnabar: primary health check was slow", { primary, ms: health.ms, targetMs: CONFIG.healthTargetMs });
  return { model: modelAfterHealth(primary, fallback, healthy), cost: health.cost };
}

/** The light form of a request, and the models that get it straight away. */
export interface Light { body: Record<string, unknown>; first?: ReadonlySet<string> }

/**
 * Health-check the primary, then send the article to one model. If the primary passed the check and its article
 * call still fails with a model error, the article is sent once to the fallback. The two article calls stay sequential.
 */
export async function readArticle(apiKey: string, body: Record<string, unknown>, models: string[], light?: Light): Promise<Reply & { chosen: string; probeCost: number }> {
  const pick = await chooseModel(apiKey, models);
  const ask = (model: string) => (light?.first?.has(model)
    ? callModel(apiKey, { ...light.body, models: [model] })
    : callModel(apiKey, { ...body, models: [model] }, CONFIG.timeoutMs, light?.body));
  try {
    const reply = await ask(pick.model);
    return { ...reply, chosen: pick.model, probeCost: pick.cost };
  } catch (e) {
    const fallback = models[1];
    const canFallBack = pick.model === models[0] && !!fallback && e instanceof CallError && !keyFailed(e.status);
    if (!canFallBack) throw e;
    console.warn("Cinnabar: primary article call failed, using the fallback", { primary: pick.model, fallback, code: e.code, status: e.status, error: e.message });
    const reply = await ask(fallback);
    // What the primary spent before it failed is still billed.
    return { ...reply, chosen: fallback, probeCost: pick.cost + (e.usage?.cost ?? 0) };
  }
}

const addUsage = (to: Usage, more?: Usage) => {
  if (more) for (const f of ["input", "output", "reasoning", "cached", "cost"] as const) to[f] += more[f];
};

/**
 * One article request to the model `chooseModel` picked. A transient failure is tried once more on that same model.
 * Reasoning that used the whole budget is tried once more with the `light` body: less to think about, never
 * reasoning off, which many models refuse.
 */
export async function callModel(apiKey: string, body: Record<string, unknown>, timeoutMs = CONFIG.timeoutMs, light?: Record<string, unknown>): Promise<Reply> {
  const only = attemptBody(body, "primary");
  try {
    return await once(apiKey, only, timeoutMs);
  } catch (e) {
    if (!(e instanceof CallError) || !(e.outOfBudget ? light : retryable(e))) throw e;
    if (!e.outOfBudget) await new Promise((r) => setTimeout(r, CONFIG.retryDelayMs));
    try {
      const reply = await once(apiKey, e.outOfBudget ? { ...light, models: only.models } : only, timeoutMs);
      addUsage(reply.usage, e.usage);
      return reply;
    } catch (again) {
      // Both tries are billed, whichever model answers in the end.
      if (again instanceof CallError && e.usage) { again.usage ??= { input: 0, output: 0, reasoning: 0, cached: 0, cost: 0 }; addUsage(again.usage, e.usage); }
      throw again;
    }
  }
}

/** Checks a key: OpenRouter's key endpoint answers 200 for a valid key. */
export async function testKey(apiKey: string): Promise<{ ok: boolean; label?: string; remaining?: number | null; message?: string }> {
  for (const url of ["https://openrouter.ai/api/v1/key", "https://openrouter.ai/api/v1/auth/key"]) {
    try {
      const res = await keyFetch(apiKey, url, { signal: AbortSignal.timeout(10_000) });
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
