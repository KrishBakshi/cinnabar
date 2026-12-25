export const ROLES = ["thesis", "evidence", "reference", "definition", "takeaway"] as const;
export type Role = (typeof ROLES)[number];

export const EFFORTS = ["fast", "balanced", "thorough"] as const;
export type Effort = (typeof EFFORTS)[number];

/** Reasoning effort sent to OpenRouter. There is no "off": many models refuse it. */
export type Reasoning = "low" | "medium" | "high";

export type Mode = "byok" | "cloud";
export type Theme = "system" | "light" | "dark";
/** When Cinnabar reads a page: when you press it, or by itself once you are reading an article. */
export type When = "click" | "auto";

/** A line of the article as sent to the model; headings give context and are never picked. */
export interface Line {
  i: number | null;
  text: string;
  heading: boolean;
}

export interface Pick {
  i: number;
  role: Role;
  source?: string;
  source_type?: "primary" | "secondary";
}

export interface Usage {
  input: number;
  output: number;
  reasoning: number;
  cached: number;
  cost: number;
}

export interface Result {
  picks: Pick[];
  gist: string;
  /** The model that actually answered (from the response). */
  model: string;
  /** The effort level this article was read with. */
  effort: Effort;
  usage: Usage;
  fromCache: boolean;
  ms: number;
}

export interface Settings {
  mode: Mode;
  when: When;
  /** Sites answered for Automatic: true = allowed, false = not allowed. Keyed by host without www. */
  autoSites: Record<string, boolean>;
  apiKey: string;
  /** Session token for Cinnabar Cloud (`feat/cinnabar-cloud`); unused while `CONFIG.cloudEnabled` is false. */
  cloudToken: string;
  effort: Effort;
  /** Models you wrote in Settings › Connection › Models. Empty uses the example for your Effort level. */
  primaryModel: string;
  backupModel: string;
  wantGist: boolean;
  /** 1 = fewer, 2 = balanced, 3 = more. */
  density: 1 | 2 | 3;
  roles: Record<Role, boolean>;
  showTab: boolean;
  neverSend: string[];
  blockCommon: boolean;
  dailyLimitUsd: number;
  warnAt80: boolean;
  shareCorrections: boolean;
  theme: Theme;
}

/** What a page script may know (`toPageSettings`). Never the key, the Cloud token or the models. */
export interface PageSettings {
  /** A key is saved. The key itself never reaches a page. */
  connected: boolean;
  when: Settings["when"];
  effort: Settings["effort"];
  density: Settings["density"];
  roles: Settings["roles"];
  autoSites: Settings["autoSites"];
  neverSend: Settings["neverSend"];
  blockCommon: Settings["blockCommon"];
}

/** One-off questions from a page script to the worker, answered with `sendMessage`. */
export type PageRequest =
  | { type: "page_settings" }
  | { type: "set_effort"; effort: Effort }
  | { type: "never_send_host"; host: string }
  | { type: "answer_auto_site"; host: string; allowed: boolean };

export type ErrorCode =
  | "no_key" | "never_send" | "over_budget" | "network" | "timeout" | "http" | "bad_reply" | "too_long";

/** Messages between the page script and the background worker. */
export type ToWorker =
  | { type: "highlight"; url: string; title: string; lines: Line[]; effort?: Effort; force?: boolean }
  | { type: "ping" }
  | { type: "open_options"; section?: string }
  /** Sent by auto.js once you are reading and the page passed the classifier: the worker injects content.js. */
  | { type: "auto_ready" }
  /** PDFs in Chrome's viewer: read the file locally and classify it (nothing is sent). */
  | { type: "pdf_probe"; url: string }
  /** Then read its first part with the model: gist and highlights, saved for Cinnabar reader. */
  | { type: "pdf_read"; url: string; effort?: Effort; force?: boolean }
  | { type: "open_reader"; url: string };

export type ToPage =
  | { type: "status"; text: string }
  | { type: "result"; result: Result; mode: Mode }
  | { type: "error"; code: ErrorCode; message: string }
  | { type: "pdf_info"; pages: number; kind: string; confidence: number; title: string };
