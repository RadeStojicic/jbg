import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { dataDir, ensureDir } from "./paths.js";
import { redact } from "./redact.js";
import { splitArgs } from "./shellwords.js";
import { programIndex } from "./rules/rule.js";
import type { FixSource } from "./types.js";
import { c, visibleLength } from "./ui/colors.js";

export interface StatEvent {
  t: number;
  cmd: string;
  exit: number;
  fix: string | null;
  source: FixSource | null;
  origin: string | null;
}

export function historyPath(): string {
  return join(dataDir(), "history.jsonl");
}

export function record(ev: StatEvent, path = historyPath()): void {
  try {
    ensureDir(join(path, ".."));
    appendFileSync(path, JSON.stringify({ ...ev, cmd: redact(ev.cmd), fix: ev.fix && redact(ev.fix) }) + "\n");
  } catch {
    /* stats are best effort */
  }
}

export function readEvents(path = historyPath()): StatEvent[] {
  if (!existsSync(path)) return [];
  const out: StatEvent[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip broken line */
    }
  }
  return out;
}

export interface Wrapped {
  year: number | null;
  total: number;
  rescued: number;
  topPrograms: [string, number][];
  topTypos: [string, string, number][];
  worstDay: string | null;
  worstHour: number | null;
  forcePushes: number;
  sudoCount: number;
  aiAssists: number;
  longestStreakDays: number;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function top<K>(m: Map<K, number>, n: number): [K, number][] {
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

export function computeWrapped(events: StatEvent[], year: number | null): Wrapped {
  const evs = year === null ? events : events.filter((e) => new Date(e.t).getFullYear() === year);
  const programs = new Map<string, number>();
  const typos = new Map<string, number>();
  const days = new Map<number, number>();
  const hours = new Map<number, number>();
  const dayKeys = new Set<string>();
  let rescued = 0, forcePushes = 0, sudoCount = 0, aiAssists = 0;

  for (const e of evs) {
    const parts = splitArgs(e.cmd);
    const prog = parts[programIndex(parts)] ?? "?";
    programs.set(prog, (programs.get(prog) ?? 0) + 1);
    const d = new Date(e.t);
    days.set(d.getDay(), (days.get(d.getDay()) ?? 0) + 1);
    hours.set(d.getHours(), (hours.get(d.getHours()) ?? 0) + 1);
    dayKeys.add(d.toISOString().slice(0, 10));
    if (e.fix) {
      rescued++;
      if (e.source === "ai") aiAssists++;
      if (/\bgit\s+push\b.*\s(-f|--force)\b/.test(e.fix)) forcePushes++;
      if (/^(sudo|doas)\s/.test(e.fix)) sudoCount++;
      const fp = splitArgs(e.fix);
      const fprog = fp[programIndex(fp)];
      if (fprog && fprog !== prog && parts.length === fp.length) {
        const k = `${prog}\u0000${fprog}`;
        typos.set(k, (typos.get(k) ?? 0) + 1);
      }
    }
  }

  // Longest run of consecutive days with at least one failed command.
  const sorted = [...dayKeys].sort();
  let streak = 0, best = 0, prev = 0;
  for (const k of sorted) {
    const t = Date.parse(k);
    streak = prev && t - prev === 86_400_000 ? streak + 1 : 1;
    best = Math.max(best, streak);
    prev = t;
  }

  const worstDay = top(days, 1)[0];
  const worstHour = top(hours, 1)[0];
  return {
    year,
    total: evs.length,
    rescued,
    topPrograms: top(programs, 3),
    topTypos: top(typos, 3).map(([k, n]) => {
      const [from, to] = k.split("\u0000");
      return [from!, to!, n];
    }),
    worstDay: worstDay ? DAYS[worstDay[0]]! : null,
    worstHour: worstHour ? worstHour[0] : null,
    forcePushes,
    sudoCount,
    aiAssists,
    longestStreakDays: best,
  };
}

export function renderWrapped(w: Wrapped, swaps: { from: string; to: string; count: number }[]): string {
  const title = `jbg summary: ${w.year ?? "all time"}`;
  if (w.total === 0) return `${title}\n\nNo failed commands recorded yet.`;
  const pct = Math.round((w.rescued / w.total) * 100);
  const hour = w.worstHour === null ? "" : `${String(w.worstHour).padStart(2, "0")}:00–${String((w.worstHour + 1) % 24).padStart(2, "0")}:00`;
  const rows: string[] = [
    c.bold(title),
    "",
    `${c.bold(String(w.total))} failed commands. ${c.green(String(w.rescued))} fixed (${pct}%).`,
  ];
  if (w.topPrograms.length) rows.push(`Most failed: ${w.topPrograms.map(([p, n]) => `${c.cyan(p)} ${c.gray(`×${n}`)}`).join(", ")}`);
  for (const [from, to, n] of w.topTypos) rows.push(`Common typo: ${c.yellow(from)} → ${c.green(to)} ${c.gray(`×${n}`)}`);
  if (w.worstDay) rows.push(`Busiest day: ${w.worstDay}`);
  if (hour) rows.push(`Busiest hour: ${hour}`);
  if (w.longestStreakDays > 1) rows.push(`Longest streak: ${w.longestStreakDays} days in a row`);
  if (w.forcePushes) rows.push(`Force pushes: ${c.red(String(w.forcePushes))}`);
  if (w.sudoCount) rows.push(`Fixed with sudo: ${w.sudoCount}`);
  if (w.aiAssists) rows.push(`Fixed by AI: ${w.aiAssists}`);
  const tips = swaps.filter((s) => s.count >= 3).slice(0, 2);
  if (tips.length) rows.push("", c.gray("Tip: " + tips.map((s) => `alias ${s.from}=${s.to}`).join("; ")));

  const inner = Math.max(...rows.map(visibleLength)) + 2;
  const line = (s: string) => `│ ${s}${" ".repeat(inner - 1 - visibleLength(s))}│`;
  return [`╭${"─".repeat(inner)}╮`, ...rows.map(line), `╰${"─".repeat(inner)}╯`].join("\n");
}
