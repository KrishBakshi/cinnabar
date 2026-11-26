export const ROLES = ["thesis", "evidence", "reference", "definition", "takeaway"] as const;
export type Role = (typeof ROLES)[number];

export const EFFORTS = ["fast", "balanced", "thorough"] as const;
export type Effort = (typeof EFFORTS)[number];

/** Reasoning effort sent to OpenRouter. "none" turns reasoning off. */
export type Reasoning = "none" | "low" | "medium" | "high";

export type Mode = "byok" | "cloud";
export type Theme = "system" | "light" | "dark";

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
  apiKey: string;
  effort: Effort;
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

export type ErrorCode =
  | "no_key" | "never_send" | "over_budget" | "network" | "timeout" | "http" | "bad_reply" | "too_long";

/** Messages between the page script and the background worker. */
export type ToWorker =
  | { type: "highlight"; url: string; title: string; lines: Line[]; effort?: Effort; force?: boolean }
  | { type: "ping" }
  | { type: "open_options"; section?: string };

export type ToPage =
  | { type: "status"; text: string }
  | { type: "result"; result: Result; mode: Mode }
  | { type: "error"; code: ErrorCode; message: string };
