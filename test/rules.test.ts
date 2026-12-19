import { describe, it, expect, beforeAll } from "vitest";
import { join, delimiter, dirname } from "node:path";
import { symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { ctx, tmp, gitRepo, makeExecutable } from "./helpers.js";
import { localFixes, finalize } from "../src/engine.js";
import { translatePm } from "../src/rules/node.js";
import { splitArgs } from "../src/shellwords.js";

/** Best fix for a command, using all rules, no cache. */
function best(script: string, opts: Parameters<typeof ctx>[1] = {}) {
  const c = ctx(script, opts);
  return finalize(localFixes(c), script);
}

let binDir: string;
beforeAll(() => {
  // A fake PATH so results don't depend on the machine running the tests.
  const fakes = ["python3", "clear", "docker", "npm", "pnpm", "ls", "sudo"];
  binDir = tmp(Object.fromEntries(fakes.map((n) => [n, "#!/bin/sh\n"])));
  for (const n of fakes) makeExecutable(join(binDir, n));
  // real git for branch tests
  if (process.platform === "win32") {
    // Symlinks need admin rights on Windows, so add git's own folder instead.
    const found = execFileSync("where.exe", ["git"], { encoding: "utf8" }).trim().split(/\r?\n/);
    const git = found.find((p) => /\\cmd\\/i.test(p)) ?? found[0]!;
    writeFileSync(join(binDir, "git"), "");
    process.env.PATH = binDir + delimiter + dirname(git);
  } else {
    symlinkSync("/usr/bin/git", join(binDir, "git"));
    process.env.PATH = binDir;
  }
});

describe("command not found", () => {
  it("fixes a swapped program name", () => {
    expect(best("gti status", { exit: 127 })[0]?.command).toBe("git status");
  });
  it("keeps sudo and arguments", () => {
    expect(best(`sudo gti commit -m "a b"`, { exit: 127 })[0]?.command).toBe(`sudo git commit -m "a b"`);
  });
  it("knows python3", () => {
    expect(best("pyhton3 app.py", { exit: 127 })[0]?.command).toBe("python3 app.py");
  });
  it("uses shell aliases passed by the integration", () => {
    process.env.JBG_SHELL_NAMES = "gst gco";
    expect(best("gts", { exit: 127 })[0]?.command).toBe("gst");
    delete process.env.JBG_SHELL_NAMES;
  });
  it("does nothing when the command succeeded or exists", () => {
    expect(best("git status", { exit: 127 })).toEqual([]);
  });
});

describe("git", () => {
  it("fixes subcommand typos from git's own message", () => {
    const out = "git: 'comit' is not a git command. See 'git --help'.\n\nThe most similar command is\n\tcommit\n";
    expect(best(`git comit -m "x"`, { exit: 1, output: out })[0]?.command).toBe(`git commit -m "x"`);
  });
  it("fixes subcommand typos without output", () => {
    expect(best("git stauts", { exit: 1 })[0]?.command).toBe("git status");
  });
  it("sets upstream from the error", () => {
    const out = "fatal: The current branch feat has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin feat\n";
    expect(best("git push", { exit: 128, output: out })[0]?.command).toBe("git push --set-upstream origin feat");
  });
  it("fixes branch name typos using the real branches", () => {
    const dir = gitRepo(["feature/login", "develop"]);
    const fixes = best("git checkout mian", { exit: 1, cwd: dir, output: "error: pathspec 'mian' did not match any file(s) known to git" });
    expect(fixes[0]?.command).toBe("git checkout main");
    expect(fixes.some((f) => f.command === "git checkout -b mian")).toBe(true);
    expect(best("git switch devlop", { exit: 1, cwd: dir })[0]?.command).toBe("git switch develop");
  });
  it("stages before committing", () => {
    const fixes = best(`git commit -m "wip"`, { output: 'no changes added to commit (use "git add" and/or "git commit -a")' });
    expect(fixes.map((f) => f.command)).toEqual([`git commit -a -m "wip"`, `git add -A && git commit -m "wip"`]);
    expect(fixes[1]?.danger).toBe("caution");
  });
  it("pulls with rebase when push is rejected, and it is marked as caution", () => {
    const f = best("git push", { output: " ! [rejected]        main -> main (fetch first)" })[0];
    expect(f?.command).toBe("git pull --rebase && git push");
    expect(f?.danger).toBe("caution");
  });
  it("stashes around a blocked pull", () => {
    expect(best("git pull", { output: "Please commit your changes or stash them before you merge." })[0]?.command).toBe(
      "git stash && git pull && git stash pop",
    );
  });
});

describe("files and folders", () => {
  it("chmod +x for a non-executable script", () => {
    const dir = tmp({ "deploy.sh": "#!/bin/sh\necho hi\n" });
    expect(best("./deploy.sh", { exit: 126, cwd: dir, output: "permission denied" })[0]?.command).toBe(
      "chmod +x ./deploy.sh && ./deploy.sh",
    );
  });
  it("mkdir -p when parents are missing", () => {
    expect(best("mkdir a/b/c", { cwd: tmp() })[0]?.command).toBe("mkdir -p a/b/c");
  });
  it("cd typo goes to the closest folder", () => {
    const dir = tmp({ "src/": "", "scripts/": "" });
    expect(best("cd sr", { cwd: dir })[0]?.command).toBe("cd src");
    expect(best("cd srcipts", { cwd: dir })[0]?.command).toBe("cd scripts");
  });
  it("cp a folder needs -r", () => {
    const dir = tmp({ "assets/a.png": "x" });
    expect(best("cp assets backup", { cwd: dir })[0]?.command).toBe("cp -r assets backup");
  });
  it("sudo on permission errors, but not for ssh key problems", () => {
    expect(best("apt install htop", { output: "E: Could not open lock file - open (13: Permission denied)\nare you root?" })[0]?.command).toBe(
      "sudo apt install htop",
    );
    expect(best("git push", { output: "git@github.com: Permission denied (publickey)." })).toEqual([]);
  });
  it("uses the tool's own 'did you mean'", () => {
    const out = "docker: 'biuld' is not a docker command.\nDid you mean this?\n\tbuild\n";
    expect(best("docker biuld .", { output: out })[0]?.command).toBe("docker build .");
  });
});

describe("node projects", () => {
  it("fixes script name typos from package.json", () => {
    const dir = tmp({ "package.json": JSON.stringify({ scripts: { dev: "vite", build: "vite build", test: "vitest" } }) });
    expect(best("npm run dve", { cwd: dir })[0]?.command).toBe("npm run dev");
    expect(best("npm run biuld", { cwd: dir })[0]?.command).toBe("npm run build");
  });
  it("switches to the project's package manager", () => {
    const dir = tmp({ "package.json": "{}", "pnpm-lock.yaml": "" });
    expect(best("npm install", { cwd: dir })[0]?.command).toBe("pnpm install");
  });
  it("translates verbs between package managers", () => {
    expect(translatePm(splitArgs("npm install -D vitest"), "pnpm")).toBe("pnpm add -D vitest");
    expect(translatePm(splitArgs("yarn dev"), "npm")).toBe("npm run dev");
    expect(translatePm(splitArgs("pnpm run dev"), "npm")).toBe("npm run dev");
    expect(translatePm(splitArgs("npm exec prettier"), "pnpm")).toBe("pnpm dlx prettier");
    expect(translatePm(splitArgs("pnpm remove left-pad"), "npm")).toBe("npm uninstall left-pad");
  });
  it("installs a missing module", () => {
    const dir = tmp({ "package.json": "{}", "yarn.lock": "" });
    expect(best("node app.js", { cwd: dir, output: "Error: Cannot find module 'express/lib/router'" })[0]?.command).toBe(
      "yarn add express && node app.js",
    );
    expect(best("python3 a.py", { output: "ModuleNotFoundError: No module named 'cv2'" })[0]?.command).toBe(
      "pip install opencv-python && python3 a.py",
    );
  });
  it("frees a busy port", () => {
    const f = best("npm run dev", { output: "Error: listen EADDRINUSE: address already in use :::3000" });
    expect(f[0]?.command).toBe("kill $(lsof -ti tcp:3000) && npm run dev");
    expect(f[0]?.danger).toBe("caution");
  });
});

describe("command chains", () => {
  it("fixes the broken part of a chain and keeps the rest", () => {
    const dir = tmp({ "app/": "", "package.json": JSON.stringify({ scripts: { dev: "vite" } }) });
    expect(best("cd ap && npm run dev", { cwd: dir })[0]?.command).toBe("cd app && npm run dev");
    // the `echo` already ran; the pipeline must stay whole
    expect(best("echo start; npm run dve | tee log", { cwd: dir })[0]?.command).toBe("npm run dev | tee log");
    expect(best("cd app && gti status", { cwd: dir, exit: 127 })[0]?.command).toBe("git status");
  });
  it("does not split inside quotes", async () => {
    const { splitSegments } = await import("../src/shellwords.js");
    expect(splitSegments(`git commit -m "a && b"; ls`).map((s) => s.text)).toEqual([`git commit -m "a && b"`, "ls"]);
  });
});
