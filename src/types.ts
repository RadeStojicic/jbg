export type Danger = "safe" | "caution" | "danger";

export type FixSource = "cache" | "rule" | "ai";

export interface Fix {
  /** The full command to run instead. */
  command: string;
  /** Short human explanation ("typo in git subcommand"). */
  explanation?: string;
  source: FixSource;
  /** Rule id, "cache" or the AI model name. */
  origin: string;
  /** Higher = shown first. Cache 100, specific rules 70-90, generic 40-60, AI 30. */
  priority: number;
  danger?: Danger;
  dangerReason?: string;
}

export interface FailedCommand {
  /** The raw command line as typed. */
  script: string;
  /** Shell-split arguments. */
  parts: string[];
  exitCode: number;
  /** Combined stdout+stderr (may be empty if we could not re-run). */
  output: string;
  cwd: string;
  shell: string;
}

export interface Config {
  /** Use AI when rules/cache find nothing (or always with --ai). */
  ai: {
    enabled: boolean;
    provider: "openai" | "anthropic" | "ollama";
    /** Base URL for OpenAI-compatible APIs (Groq, OpenRouter, LM Studio...). */
    url?: string;
    model?: string;
    apiKey?: string;
    timeoutMs: number;
  };
  /** Re-run the failed command to capture its output: never, only when judged safe, or always. */
  rerun: "never" | "safe" | "always";
  rerunTimeoutMs: number;
  /** Record mistakes locally for `jbg wrapped`. */
  stats: boolean;
}
