import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, resolve, delimiter, dirname, extname } from "node:path";
import { execFileSync } from "node:child_process";
import type { FailedCommand } from "./types.js";
import { splitArgs, isWindowsShell } from "./shellwords.js";

const WINDOWS_EXTS = new Set([".exe", ".cmd", ".bat", ".com"]);

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/**
 * Everything a rule may want to know about the failed command and its
 * surroundings. Expensive lookups are lazy and memoised so rules only pay for
 * what they use.
 */
export class FixContext {
  readonly cmd: FailedCommand;
  private memo = new Map<string, unknown>();

  constructor(cmd: FailedCommand) {
    this.cmd = cmd;
  }

  static from(script: string, exitCode: number, output = "", cwd = process.cwd(), shell = "bash"): FixContext {
    return new FixContext({ script, parts: splitArgs(script, shell), exitCode, output, cwd, shell });
  }

  get script() {
    return this.cmd.script;
  }
  get parts() {
    return this.cmd.parts;
  }
  get output() {
    return this.cmd.output;
  }
  get exitCode() {
    return this.cmd.exitCode;
  }
  get program() {
    return this.cmd.parts[0] ?? "";
  }

  private once<T>(key: string, fn: () => T): T {
    if (!this.memo.has(key)) this.memo.set(key, fn());
    return this.memo.get(key) as T;
  }

  /** All executable names on $PATH. */
  executables(): Set<string> {
    return this.once("executables", () => {
      const names = new Set<string>();
      for (const dir of (process.env.PATH ?? "").split(delimiter)) {
        if (!dir) continue;
        try {
          for (const entry of readdirSync(dir)) {
            if (process.platform !== "win32") {
              names.add(entry);
              continue;
            }
            // `git.exe` is typed as `git`; everything else in there (DLLs...) isn't a command.
            const ext = extname(entry).toLowerCase();
            if (WINDOWS_EXTS.has(ext)) names.add(entry.slice(0, -ext.length).toLowerCase());
            else if (ext === "" && !isWindowsShell(this.cmd.shell)) names.add(entry.toLowerCase());
          }
        } catch {
          /* unreadable PATH entry */
        }
      }
      return names;
    });
  }

  /** Shell aliases and functions passed in by the shell integration. */
  shellNames(): Set<string> {
    return this.once("shellNames", () => new Set((process.env.JBG_SHELL_NAMES ?? "").split(/\s+/).filter(Boolean)));
  }

  /** Directory entries of `dir` (relative to cwd), split by type. */
  listDir(dir = "."): { dirs: string[]; files: string[] } {
    return this.once(`ls:${dir}`, () => {
      const abs = resolve(this.cmd.cwd, dir);
      const dirs: string[] = [];
      const files: string[] = [];
      try {
        for (const e of readdirSync(abs, { withFileTypes: true })) {
          (e.isDirectory() ? dirs : files).push(e.name);
        }
      } catch {
        /* missing */
      }
      return { dirs, files };
    });
  }

  exists(path: string): boolean {
    return existsSync(resolve(this.cmd.cwd, path));
  }

  isExecutable(path: string): boolean {
    try {
      return (statSync(join(this.cmd.cwd, path)).mode & 0o111) !== 0;
    } catch {
      return false;
    }
  }

  /** Nearest package.json walking up from cwd. */
  packageJson(): { scripts: Record<string, string>; dir: string } | null {
    return this.once("pkg", () => {
      let dir = this.cmd.cwd;
      for (let i = 0; i < 10; i++) {
        const p = join(dir, "package.json");
        if (existsSync(p)) {
          try {
            const json = JSON.parse(readFileSync(p, "utf8"));
            return { scripts: json.scripts ?? {}, dir };
          } catch {
            return null;
          }
        }
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
      return null;
    });
  }

  /** Which JS package manager this project uses, judged by lockfile. */
  packageManager(): PackageManager | null {
    return this.once("pm", () => {
      const dir = this.packageJson()?.dir ?? this.cmd.cwd;
      const has = (f: string) => existsSync(join(dir, f));
      if (has("pnpm-lock.yaml")) return "pnpm";
      if (has("yarn.lock")) return "yarn";
      if (has("bun.lockb") || has("bun.lock")) return "bun";
      if (has("package-lock.json")) return "npm";
      return null;
    });
  }

  runGit(args: string[]): string | null {
    try {
      return execFileSync("git", args, {
        cwd: this.cmd.cwd,
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return null;
    }
  }

  gitBranches(): string[] {
    return this.once("branches", () => {
      const out = this.runGit(["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]);
      if (!out) return [];
      const names = new Set<string>();
      for (const ref of out.split("\n").filter(Boolean)) {
        if (ref.startsWith("refs/heads/")) names.add(ref.slice("refs/heads/".length));
        else if (ref.startsWith("refs/remotes/")) {
          // refs/remotes/origin/feature-x → feature-x (checkout-able by short name)
          const short = ref.slice("refs/remotes/".length).split("/").slice(1).join("/");
          if (short && short !== "HEAD") names.add(short);
        }
      }
      return [...names];
    });
  }

  gitCurrentBranch(): string | null {
    return this.once("branch", () => this.runGit(["rev-parse", "--abbrev-ref", "HEAD"])?.trim() || null);
  }

  /** A compact text summary for the AI prompt. */
  summary(): string {
    const lines: string[] = [];
    lines.push(`os: ${process.platform}`, `shell: ${this.cmd.shell}`, `cwd: ${this.cmd.cwd}`);
    const pkg = this.packageJson();
    if (pkg) {
      lines.push(`package manager: ${this.packageManager() ?? "unknown"}`);
      const scripts = Object.keys(pkg.scripts);
      if (scripts.length) lines.push(`package.json scripts: ${scripts.slice(0, 20).join(", ")}`);
    }
    const branch = this.gitCurrentBranch();
    if (branch) lines.push(`git branch: ${branch}`);
    const { dirs, files } = this.listDir();
    const entries = [...dirs.map((d) => d + "/"), ...files].slice(0, 40);
    if (entries.length) lines.push(`files here: ${entries.join(" ")}`);
    return lines.join("\n");
  }
}
