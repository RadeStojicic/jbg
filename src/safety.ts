import type { Danger } from "./types.js";

interface Check {
  level: Exclude<Danger, "safe">;
  reason: string;
  test: RegExp;
}

/**
 * Patterns are matched against the whole command line, so pipes and `&&`
 * chains are covered. Order matters: the first "danger" wins over "caution".
 */
const CHECKS: Check[] = [
  { level: "danger", reason: "recursive force delete", test: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force|--force\s+--recursive|-r\s+-f|-f\s+-r)\b/ },
  { level: "danger", reason: "deletes from root or home", test: /\brm\s+.*\s(\/|~|\$HOME|\/\*)(\s|$)/ },
  { level: "danger", reason: "writes raw to a disk", test: /\b(dd\s+.*of=\/dev\/|mkfs(\.\w+)?\s|>\s*\/dev\/(sd|nvme|disk))/ },
  { level: "danger", reason: "force-pushes and can overwrite others' work", test: /\bgit\s+push\b.*\s(-f|--force)(\s|$)/ },
  { level: "danger", reason: "throws away local changes", test: /\bgit\s+(reset\s+--hard|clean\s+-[a-zA-Z]*f|checkout\s+--\s+\.|restore\s+\.)/ },
  { level: "danger", reason: "pipes a download straight into a shell", test: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|fi)?sh\b/ },
  { level: "danger", reason: "makes everything world-writable", test: /\bchmod\s+(-R\s+)?0?777\b/ },
  { level: "danger", reason: "fork bomb", test: /:\(\)\s*\{\s*:\|:&\s*\};:/ },
  { level: "danger", reason: "drops a database", test: /\bdrop\s+(database|table)\b/i },
  { level: "danger", reason: "recursive force delete", test: /\b(rm|ri|del|rd|rmdir|erase|Remove-Item)\b(?=.*\s-r(ec\w*)?\b)(?=.*\s-fo?r?c?e?\b)/i },
  { level: "danger", reason: "deletes a whole folder tree", test: /\b(rd|rmdir|del|erase)\b.*\s\/s\b/i },
  { level: "danger", reason: "formats a disk", test: /(^|[;&|]\s*)(format(\.com)?\s+[a-z]:|diskpart\b|Format-Volume\b|Clear-Disk\b)/i },
  { level: "danger", reason: "runs a downloaded script", test: /\b(iwr|irm|curl|wget|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b.*\|\s*(iex|Invoke-Expression)\b|\b(iex|Invoke-Expression)\b.*\b(iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString)\b/i },
  { level: "caution", reason: "runs as root", test: /(^|[;&|]\s*)(sudo|doas)\s/ },
  { level: "caution", reason: "kills processes", test: /\b(kill|pkill|killall|taskkill|Stop-Process)\b/i },
  { level: "caution", reason: "deletes files", test: /(\brm\s|(^|[;&|{]\s*)(del|erase|rd|rmdir|ri|Remove-Item)\s)/i },
  { level: "caution", reason: "changes ownership or permissions recursively", test: /\b(chown|chmod)\s+-R\b/ },
  { level: "caution", reason: "pushes to a remote", test: /\bgit\s+push\b/ },
  { level: "caution", reason: "stages every change", test: /\bgit\s+add\s+(-A|--all|\.)(\s|$)/ },
  { level: "caution", reason: "rewrites git history", test: /\bgit\s+(rebase|commit\s+--amend|filter-branch)\b/ },
  { level: "caution", reason: "removes docker resources", test: /\bdocker\s+(rm|rmi|system\s+prune|volume\s+rm)\b/ },
];

export function classify(command: string): { level: Danger; reason?: string } {
  let caution: Check | undefined;
  for (const c of CHECKS) {
    if (c.test.test(command)) {
      if (c.level === "danger") return { level: "danger", reason: c.reason };
      caution ??= c;
    }
  }
  return caution ? { level: "caution", reason: caution.reason } : { level: "safe" };
}

/** Programs that are interactive or long-running; re-running them to capture output would hang or annoy. */
const NEVER_RERUN = new Set([
  "vim", "vi", "nvim", "nano", "emacs", "less", "more", "man", "top", "htop", "btop", "ssh", "scp", "sftp",
  "mosh", "tmux", "screen", "watch", "tail", "python", "python3", "node", "bun", "deno", "irb", "psql",
  "mysql", "sqlite3", "docker", "kubectl", "make", "ftp", "telnet", "nc", "sleep", "open", "xdg-open",
  "code", "cursor", "reboot", "shutdown",
]);

/** Programs whose failing invocations are side-effect free enough to run again. */
const READ_MOSTLY = new Set([
  "git", "ls", "cd", "cat", "grep", "rg", "find", "which", "echo", "pwd", "npm", "pnpm", "yarn",
  "stat", "head", "wc",
  "tree", "du", "df", "env", "printenv", "type", "file", "realpath", "readlink", "uname", "whoami", "id",
]);

/** Whether `jbg` may re-run the failed command to see its error output. */
export function canRerun(command: string, program: string, mode: "never" | "safe" | "always"): boolean {
  if (mode === "never") return false;
  if (NEVER_RERUN.has(program)) return false;
  if (/(^|[;&|]\s*)(sudo|doas)\s/.test(command)) return false; // would prompt for a password
  // On Windows a timeout only kills the shell, not what it started, so a
  // re-run `npm run dev` would leave a second server behind.
  if (process.platform === "win32" && /\b(npm|npx|pnpm|yarn|bun)\b/.test(command)) return false;
  if (mode === "always") return true;
  if (classify(command).level !== "safe") return false;
  // npm/yarn "run"/"install" can do real work; only re-run their cheap commands.
  if (/^(npm|pnpm|yarn)\s+(i|install|add|ci|publish|run\s+(build|deploy|release))/.test(command)) return false;
  if (/^git\s+(push|pull|fetch|clone|commit|merge|rebase|reset|clean|stash)/.test(command)) return false;
  return READ_MOSTLY.has(program);
}
