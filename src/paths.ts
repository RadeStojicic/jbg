import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

const home = () => process.env.JBG_HOME_OVERRIDE ?? homedir();

function xdg(envVar: string, fallback: string): string {
  const v = process.env[envVar];
  return v && v.startsWith("/") ? v : join(home(), fallback);
}

export function configDir(): string {
  return process.env.JBG_CONFIG_DIR ?? join(xdg("XDG_CONFIG_HOME", ".config"), "jbg");
}

export function dataDir(): string {
  return process.env.JBG_DATA_DIR ?? join(xdg("XDG_DATA_HOME", ".local/share"), "jbg");
}

export function cacheDir(): string {
  return process.env.JBG_CACHE_DIR ?? join(xdg("XDG_CACHE_HOME", ".cache"), "jbg");
}

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}
