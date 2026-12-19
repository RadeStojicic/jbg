/** PowerShell and cmd: no POSIX tools, backslashes in paths. (Git Bash counts as bash.) */
export const isWindowsShell = (shell: string): boolean => shell === "powershell" || shell === "cmd";

/**
 * Minimal POSIX-ish word splitting: handles single quotes, double quotes and
 * backslash escapes. Good enough for rewriting a command; we never execute
 * these parts directly (the user's shell evals the final string).
 */
export function splitArgs(input: string, shell = "bash"): string[] {
  // In PowerShell and cmd a backslash is a path separator, not an escape.
  const escapes = !isWindowsShell(shell);
  const out: string[] = [];
  let cur = "";
  let inWord = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (escapes && ch === "\\" && i + 1 < input.length && '"\\$`'.includes(input[i + 1]!)) cur += input[++i];
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (escapes && ch === "\\" && i + 1 < input.length) {
      cur += input[++i];
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) out.push(cur);
      cur = "";
      inWord = false;
    } else {
      cur += ch;
      inWord = true;
    }
  }
  if (inWord) out.push(cur);
  return out;
}

const SAFE_WORD = /^[A-Za-z0-9_@%+=:,./~-]+$/;

export function quoteArg(arg: string): string {
  if (arg === "") return "''";
  if (SAFE_WORD.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function joinArgs(parts: string[]): string {
  return parts.map(quoteArg).join(" ");
}

/**
 * Replace the word at `index` in the original script while keeping the rest of
 * the line byte-for-byte (so quoting, pipes and redirections survive).
 * Falls back to re-joining parts if the word cannot be located.
 */
export function replaceWord(script: string, parts: string[], index: number, replacement: string): string {
  const target = parts[index];
  if (target === undefined) return script;
  let pos = 0;
  for (let i = 0; i <= index; i++) {
    const word = parts[i]!;
    const found = script.indexOf(word, pos);
    if (found === -1) {
      const copy = [...parts];
      copy[index] = replacement;
      return joinArgs(copy);
    }
    if (i === index) return script.slice(0, found) + replacement + script.slice(found + word.length);
    pos = found + word.length;
  }
  return script;
}

export interface Segment {
  text: string;
  start: number;
  end: number;
  /** Separator before this segment ("" for the first). */
  sep: "" | "&&" | "||" | ";" | "|";
}

/** Split a command line on top-level `&&`, `||`, `;` and `|` (outside quotes). */
export function splitSegments(script: string): Segment[] {
  const segs: Segment[] = [];
  let quote: string | null = null;
  let start = 0;
  let sep: Segment["sep"] = "";
  const push = (end: number, next: number, nextSep: Segment["sep"]) => {
    const raw = script.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const text = raw.trim();
    if (text) segs.push({ text, start: start + lead, end: start + lead + text.length, sep });
    start = next;
    sep = nextSep;
  };
  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if ((ch === "&" || ch === "|") && script[i + 1] === ch) {
      push(i, i + 2, ch === "&" ? "&&" : "||");
      i++;
    } else if (ch === ";" || ch === "|") push(i, i + 1, ch);
  }
  push(script.length, script.length, "");
  return segs;
}

/** Windows PowerShell 5.1 has no `&&`: `a && b` → `a; if ($?) { b }`. */
export function chainForPowerShell(command: string): string {
  const segs = splitSegments(command);
  const k = segs.findIndex((s) => s.sep === "&&");
  if (k < 1) return command;
  const rest = chainForPowerShell(command.slice(segs[k]!.start));
  return `${command.slice(0, segs[k - 1]!.end)}; if ($?) { ${rest} }`;
}
