import { spawnSync } from "node:child_process";

/**
 * Run the failed command again (non-interactively, with a timeout) just to
 * read its error output. The caller decides whether that is safe.
 */
export function captureOutput(script: string, shell: string, cwd: string, timeoutMs: number): string {
  const [bin, args]: [string, string[]] =
    shell === "powershell"
      ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]]
      : shell === "cmd"
        ? ["cmd.exe", ["/d", "/s", "/c", `"${script}"`]]
        : [shell === "fish" || shell === "zsh" ? shell : "bash", ["-c", script]];
  const res = spawnSync(bin, args, {
    windowsVerbatimArguments: shell === "cmd",
    windowsHide: true,
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      LANG: "C",
      LC_ALL: "C",
      // Ask tools not to open pagers, editors or prompts.
      GIT_PAGER: "cat",
      PAGER: "cat",
      GIT_TERMINAL_PROMPT: "0",
      CI: "1",
      NO_COLOR: "1",
    },
    maxBuffer: 1024 * 1024,
  });
  if (res.error && (res.error as NodeJS.ErrnoException).code === "ENOENT") return "";
  return `${res.stdout ?? ""}${res.stderr ?? ""}`.replace(/\x1b\[[0-9;]*m/g, "");
}
