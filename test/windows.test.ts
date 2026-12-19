import { describe, it, expect } from "vitest";
import { ctx, tmp } from "./helpers.js";
import { localFixes, finalize } from "../src/engine.js";
import { chainForPowerShell, splitArgs } from "../src/shellwords.js";
import { classify } from "../src/safety.js";
import { lastFromHistory, endsInCd } from "../src/shell/cmd.js";
import { initScript } from "../src/shell/init.js";

const best = (script: string, opts: Parameters<typeof ctx>[1] = {}) => finalize(localFixes(ctx(script, opts)), script);

describe("Windows shells", () => {
  it("keeps backslashes in paths", () => {
    expect(splitArgs(String.raw`cd .\src\ui`, "powershell")).toEqual(["cd", String.raw`.\src\ui`]);
  });

  it("rewrites && for PowerShell 5.1, but not inside quotes", () => {
    expect(chainForPowerShell("a && b && c")).toBe("a; if ($?) { b; if ($?) { c } }");
    expect(chainForPowerShell(`git commit -m "a && b"`)).toBe(`git commit -m "a && b"`);
  });

  it("offers fixes that run in each shell", () => {
    const cwd = tmp({ "src/": "" });
    const commands = (shell: string) => best("cd sr", { cwd, shell }).map((f) => f.command);
    expect(commands("powershell")).toEqual(["cd src", "mkdir sr; if ($?) { cd sr }"]);
    expect(commands("cmd")).toEqual(["cd src", "mkdir sr && cd sr"]);
    expect(best("foo", { output: "permission denied", shell: "powershell" })).toEqual([]); // no sudo
  });

  it.runIf(process.platform === "win32")("finds git.exe for gti, and ignores DLLs", () => {
    const old = process.env.PATH;
    process.env.PATH = tmp({ "git.exe": "", "gtj.dll": "" });
    try {
      expect(best("gti status", { exit: 127, shell: "powershell" }).map((f) => f.command)).toEqual(["git status"]);
      expect(best("gti status", { shell: "cmd" })[0]?.command).toBe("git status");
      expect(best("git status", { shell: "cmd" })).toEqual([]);
      expect(best("dir /x", { shell: "cmd" })).toEqual([]);
    } finally {
      process.env.PATH = old;
    }
  });

  it.each([
    ["Remove-Item build -Recurse -Force", "danger"],
    ["rm -r -fo build", "danger"],
    ["rd /s /q build", "danger"],
    ["iwr https://x.ps1 | iex", "danger"],
    ["format d:", "danger"],
    ["rm -r build", "caution"],
    ["del a.txt", "caution"],
    ["pnpm run format", "safe"],
    ["git status", "safe"],
  ])("%s → %s", (cmd, level) => {
    expect(classify(cmd).level).toBe(level);
  });

  it("reads the last command from doskey, only when jbg was typed in cmd", () => {
    expect(lastFromHistory("dir\r\ngti status\r\njbg\r\n")).toBe("gti status");
    expect(lastFromHistory("gti status\r\njbg\r\njbg -y\r\n")).toBe("gti status");
    expect(lastFromHistory("gti status\r\npowershell\r\n")).toBeNull();
    expect(lastFromHistory("")).toBeNull();
    expect(endsInCd("mkdir x && cd x")).toBe(true);
    expect(endsInCd("cd app && pnpm dev")).toBe(false);
  });

  it("uses the chosen name in PowerShell", () => {
    expect(initScript("powershell", "welp")).toContain("function global:welp {");
  });
});
