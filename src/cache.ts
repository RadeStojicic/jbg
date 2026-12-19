import { readFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { cacheDir, ensureDir } from "./paths.js";
import { splitArgs, replaceWord, isWindowsShell } from "./shellwords.js";
import { programIndex } from "./rules/rule.js";

interface CacheEntry {
  command: string;
  count: number;
  last: number;
}

interface CacheFile {
  version: 1;
  /** Exact failed command line → fixes you accepted for it. */
  exact: Record<string, CacheEntry[]>;
  /** Learned word swaps, e.g. "gti" → "git", applied to new commands too. */
  words: Record<string, { to: string; count: number }>;
}

const empty = (): CacheFile => ({ version: 1, exact: {}, words: {} });

export class FixCache {
  private data: CacheFile;
  private dirty = false;
  constructor(private readonly path = join(cacheDir(), "fixes.json")) {
    this.data = empty();
    if (existsSync(path)) {
      try {
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        if (parsed?.version === 1) this.data = { ...empty(), ...parsed };
      } catch {
        /* corrupt cache: start fresh */
      }
    }
  }

  /** PowerShell and cmd get their own memory: a fix from one rarely runs in another. */
  static forShell(shell: string): FixCache {
    return isWindowsShell(shell) ? new FixCache(join(cacheDir(), `fixes-${shell}.json`)) : new FixCache();
  }

  static key(script: string): string {
    return script.trim().replace(/\s+/g, " ");
  }

  /** Previously accepted fixes for this exact command, most used first. */
  lookup(script: string): string[] {
    const hits = this.data.exact[FixCache.key(script)] ?? [];
    return [...hits].sort((a, b) => b.count - a.count || b.last - a.last).map((h) => h.command);
  }

  /** Apply learned word swaps to the program name (gti → git). */
  learnedSwap(script: string): { command: string; from: string; to: string } | null {
    const parts = splitArgs(script);
    const i = programIndex(parts);
    const word = parts[i];
    const swap = word ? this.data.words[word] : undefined;
    if (!word || !swap || swap.count < 1) return null;
    return { command: replaceWord(script, parts, i, swap.to), from: word, to: swap.to };
  }

  /** Remember an accepted fix. Also learns single-word program swaps. */
  remember(failed: string, accepted: string, now = Date.now()): void {
    const key = FixCache.key(failed);
    const list = (this.data.exact[key] ??= []);
    const hit = list.find((e) => e.command === accepted);
    if (hit) {
      hit.count++;
      hit.last = now;
    } else list.push({ command: accepted, count: 1, last: now });

    const a = splitArgs(failed);
    const b = splitArgs(accepted);
    const ia = programIndex(a);
    const ib = programIndex(b);
    if (a.length === b.length && ia === ib && a[ia] !== b[ib] && a.every((w, k) => k === ia || w === b[k])) {
      const from = a[ia]!;
      const w = this.data.words[from];
      this.data.words[from] = w && w.to === b[ib] ? { to: w.to, count: w.count + 1 } : { to: b[ib]!, count: 1 };
    }
    this.dirty = true;
  }

  /** Learned swaps, most frequent first (used by `jbg wrapped` for alias tips). */
  topSwaps(limit = 5): { from: string; to: string; count: number }[] {
    return Object.entries(this.data.words)
      .map(([from, v]) => ({ from, to: v.to, count: v.count }))
      .sort((x, y) => y.count - x.count)
      .slice(0, limit);
  }

  save(): void {
    if (!this.dirty) return;
    ensureDir(join(this.path, ".."));
    const tmp = this.path + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.data));
    renameSync(tmp, this.path);
    this.dirty = false;
  }
}
