import type { FixContext } from "../context.js";

export interface RuleFix {
  command: string;
  explanation: string;
  /** Defaults to the rule's priority. */
  priority?: number;
}

export interface Rule {
  id: string;
  /** Used when no per-fix priority is given. */
  priority: number;
  /** Return [] when the rule does not apply. Must not throw on odd input. */
  fix(ctx: FixContext): RuleFix[];
}

/** Index of the real program, skipping `sudo`, `doas`, `env` and VAR=value prefixes. */
export function programIndex(parts: string[]): number {
  let i = 0;
  while (i < parts.length) {
    const p = parts[i]!;
    if (p === "sudo" || p === "doas" || p === "env" || p === "command" || p === "time") i++;
    else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(p)) i++;
    else if (i > 0 && p.startsWith("-") && (parts[i - 1] === "sudo" || parts[i - 1] === "doas")) i++;
    else break;
  }
  return Math.min(i, Math.max(parts.length - 1, 0));
}

/** The first non-flag argument after `start`, with its index. */
export function firstArg(parts: string[], start: number): { value: string; index: number } | null {
  for (let i = start; i < parts.length; i++) {
    const p = parts[i]!;
    if (p === "&&" || p === "|" || p === ";" || p === "||") return null;
    if (!p.startsWith("-")) return { value: p, index: i };
  }
  return null;
}

export const has = (output: string, ...patterns: RegExp[]) => patterns.some((p) => p.test(output));
