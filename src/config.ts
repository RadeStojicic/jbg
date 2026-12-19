import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { configDir, ensureDir } from "./paths.js";
import type { Config } from "./types.js";

export const DEFAULT_CONFIG: Config = {
  ai: {
    enabled: true,
    provider: "openai",
    timeoutMs: 10_000,
  },
  rerun: "safe",
  rerunTimeoutMs: 3_000,
  stats: true,
};

export function configPath(): string {
  return join(configDir(), "config.json");
}

/** Load config: defaults ← config.json ← environment variables. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  let file: Partial<Config> = {};
  const path = configPath();
  if (existsSync(path)) {
    try {
      file = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      process.stderr.write(`jbg: ignoring invalid config at ${path}\n`);
    }
  }
  const cfg: Config = {
    ...DEFAULT_CONFIG,
    ...file,
    ai: { ...DEFAULT_CONFIG.ai, ...(file.ai ?? {}) },
  };

  if (env.JBG_AI === "0" || env.JBG_AI === "false") cfg.ai.enabled = false;
  if (env.JBG_AI_PROVIDER) cfg.ai.provider = env.JBG_AI_PROVIDER as Config["ai"]["provider"];
  if (env.JBG_AI_URL) cfg.ai.url = env.JBG_AI_URL;
  if (env.JBG_AI_MODEL) cfg.ai.model = env.JBG_AI_MODEL;
  if (env.JBG_AI_KEY) cfg.ai.apiKey = env.JBG_AI_KEY;
  // Convenience: pick up the usual provider keys if nothing else is set.
  if (!cfg.ai.apiKey) {
    if (cfg.ai.provider === "anthropic") cfg.ai.apiKey = env.ANTHROPIC_API_KEY;
    else if (cfg.ai.provider === "openai" && !cfg.ai.url) cfg.ai.apiKey = env.OPENAI_API_KEY;
  }
  if (env.JBG_RERUN) cfg.rerun = env.JBG_RERUN as Config["rerun"];
  if (env.JBG_STATS === "0") cfg.stats = false;
  return cfg;
}

export function writeDefaultConfig(): string {
  const path = configPath();
  if (!existsSync(path)) {
    ensureDir(configDir());
    writeFileSync(path, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n");
  }
  return path;
}

/** True when the AI layer has enough configuration to make a request. */
export function aiReady(cfg: Config): boolean {
  if (!cfg.ai.enabled) return false;
  if (cfg.ai.provider === "ollama") return true;
  return Boolean(cfg.ai.apiKey);
}
