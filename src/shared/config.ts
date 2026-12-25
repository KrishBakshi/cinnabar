/**
 * Fixed configuration. Each Effort level maps to an ordered model list (main model first, then backups), sent with
 * every request as `models`. The first two are the grey examples in Settings › Connection › Models; a model you write
 * there takes that slot (src/shared/models.ts). See docs/openrouter-byok.md.
 * The map is built in for now; later it will be fetched from cinnabar.page and cached, with this as the fallback.
 */
import type { Effort, Reasoning } from "./types";

export interface EffortPlan {
  label: string;
  speed: string;
  use: string;
  models: string[];
  reasoning: Reasoning;
}

/**
 * Nemotron for every level for now: particle-1 was dropped from the defaults. Effort still sets the reasoning.
 * Free variants; see bench/findings.md in highlight-reasoning-extension and re-run it before release.
 */
const NEMOTRON = ["nvidia/nemotron-3.5-super-vl:free", "nvidia/nemotron-3-ultra-550b-a55b:free"];

export const EFFORT_PLANS: Record<Effort, EffortPlan> = {
  fast: {
    label: "Fast", speed: "Instant", use: "News and short posts",
    models: NEMOTRON, reasoning: "low",
  },
  balanced: {
    label: "Balanced", speed: "Quick", use: "Most articles",
    models: NEMOTRON, reasoning: "low",
  },
  thorough: {
    label: "Thorough", speed: "Takes a while", use: "Research and long essays",
    models: NEMOTRON, reasoning: "medium",
  },
};

/** "Read again more carefully": one level up. Thorough has nothing above it. */
export const NEXT_EFFORT: Partial<Record<Effort, Effort>> = { fast: "balanced", balanced: "thorough" };

export const CONFIG = {
  /** False on main/UX branches; true on `feat/cinnabar-cloud` so Cloud sign-in and the proxy are wired. */
  cloudEnabled: false,
  /** Automatic mode starts once the page has been visible this long, or you scroll past the first screen. */
  autoDwellMs: 5000,
  /** Internal only. At or above: reads by itself (on an allowed site). Between: the tab offers "?". Below: nothing. */
  autoReadAt: 0.85,
  autoOfferAt: 0.6,
  /** PDFs are read in parts of this many pages, first part first, up to pdfMaxPages. */
  pdfChunkPages: 10,
  pdfMaxPages: 60,
  endpoint: "https://openrouter.ai/api/v1/chat/completions",
  appTitle: "Cinnabar",
  appUrl: "https://cinnabar.page",
  maxTokens: 6000,
  /** The light request, for small models: this many sentences, highlights and tokens (their usual ceiling). */
  lightSentences: 24,
  lightHighlights: 8,
  lightMaxTokens: 8192,
  timeoutMs: 120_000,
  retryDelayMs: 1500,
  /** Enough to see the model generating. Some providers refuse a limit under 16. */
  healthMaxTokens: 16,
  /** A primary health check should finish within this. Over it, the check still passes until healthMaxMs. */
  healthTargetMs: 5000,
  /** Hard limit for the primary health check. Past this, the read uses the fallback. */
  healthMaxMs: 7000,
  keepaliveMs: 20_000,
  waitMarginMs: 15_000,
  /** How many sentences to mark, as a share of the article, per density level. */
  density: { 1: 0.08, 2: 0.12, 3: 0.16 } as Record<1 | 2 | 3, number>,
  highlightMin: 5,
  highlightMax: 15,
  minSentenceChars: 25,
  minArticleSentences: 5,
  minArticleChars: 600,
  /** Longer than this, an h1–h4 is prose set in a heading tag (palantir.com letters), not a heading. */
  maxHeadingChars: 200,
  maxPageChars: 400_000,
  cacheMaxEntries: 5000,
  cacheMaxAgeDays: 30,
  /** Sites never sent when "Block common private sites" is on (subdomains included). */
  commonPrivate: ["mail.google.com", "outlook.live.com", "outlook.office.com", "web.whatsapp.com", "web.telegram.org",
    "messenger.com", "docs.google.com", "drive.google.com", "slack.com", "notion.so", "paypal.com"],
};
