import { spawnSync } from "node:child_process";
import { splitSegments } from "../shellwords.js";

/**
 * cmd.exe has no hooks, but the console remembers what was typed and `doskey`
 * can print it. Returns null if we weren't started by typing `jbg` in cmd
 * (e.g. from a PowerShell without the integration).
 */
export function lastCmdCommand(): string | null {
  const res = spawnSync("doskey.exe", ["/history"], { encoding: "utf8", stdio: ["inherit", "pipe", "ignore"] });
  return lastFromHistory(res.stdout ?? "");
}

const IS_JBG = /^\s*jbg(\.cmd)?(\s|$)/i;

export function lastFromHistory(history: string): string | null {
  const lines = history.split(/\r?\n/).filter((l) => l.trim());
  if (!IS_JBG.test(lines.at(-1) ?? "")) return null;
  return lines.filter((l) => !IS_JBG.test(l)).at(-1)?.trim() ?? "";
}

/** A child process can't move its parent cmd to another folder. */
export function endsInCd(command: string): boolean {
  return /^(cd|chdir|pushd|popd)\b|^[a-z]:$/i.test(splitSegments(command).at(-1)?.text ?? "");
}

export function runInCmd(command: string): number {
  const res = spawnSync("cmd.exe", ["/d", "/s", "/c", `"${command}"`], { stdio: "inherit", windowsVerbatimArguments: true });
  return res.status ?? 1;
}
