import { mkdtempSync, writeFileSync, mkdirSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { FixContext } from "../src/context.js";
import { splitArgs } from "../src/shellwords.js";

export function tmp(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "jbg-test-"));
  for (const [path, content] of Object.entries(files)) {
    const abs = join(dir, path);
    mkdirSync(dirname(abs), { recursive: true });
    if (path.endsWith("/")) mkdirSync(abs, { recursive: true });
    else writeFileSync(abs, content);
  }
  return dir;
}

export function makeExecutable(path: string) {
  chmodSync(path, 0o755);
}

export function ctx(script: string, opts: { exit?: number; output?: string; cwd?: string; shell?: string } = {}): FixContext {
  return new FixContext({
    script,
    parts: splitArgs(script, opts.shell),
    exitCode: opts.exit ?? 1,
    output: opts.output ?? "",
    cwd: opts.cwd ?? tmp(),
    shell: opts.shell ?? "bash",
  });
}

export function gitRepo(branches: string[]): string {
  const dir = tmp({ "README.md": "hi" });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: "ignore", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-qm", "init");
  for (const b of branches) git("branch", b);
  return dir;
}
