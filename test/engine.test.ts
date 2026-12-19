import { describe, it, expect, beforeEach } from "vitest";
import { join } from "node:path";
import { tmp, ctx } from "./helpers.js";
import { FixCache } from "../src/cache.js";
import { findFixes } from "../src/engine.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { computeWrapped, renderWrapped, type StatEvent } from "../src/stats.js";
import { initScript } from "../src/shell/init.js";
import { execFileSync } from "node:child_process";
import type { Config } from "../src/types.js";

const cfg = (over: Partial<Config["ai"]> = {}): Config => ({
  ...DEFAULT_CONFIG,
  ai: { ...DEFAULT_CONFIG.ai, apiKey: "test", ...over },
});

const REAL_PATH = process.env.PATH;
beforeEach(() => {
  process.env.PATH = "/nonexistent";
});

describe("cache", () => {
  it("remembers exact fixes and learns word swaps", () => {
    const path = join(tmp(), "fixes.json");
    const cache = new FixCache(path);
    cache.remember("gti status", "git status");
    cache.save();
    const again = new FixCache(path);
    expect(again.lookup("gti  status")).toEqual(["git status"]);
    expect(again.learnedSwap("gti log --oneline")?.command).toBe("git log --oneline");
    expect(again.learnedSwap("sudo gti pull")?.command).toBe("sudo git pull");
    expect(again.topSwaps()[0]).toMatchObject({ from: "gti", to: "git" });
  });
});

describe("engine", () => {
  it("prefers remembered fixes over rules", async () => {
    const cache = new FixCache(join(tmp(), "f.json"));
    cache.remember("git stauts", "git stash");
    const r = await findFixes(ctx("git stauts"), cfg(), { ai: "off", cache });
    expect(r.fixes[0]?.command).toBe("git stash");
    expect(r.fixes[0]?.source).toBe("cache");
    expect(r.fixes.some((f) => f.command === "git status")).toBe(true);
  });

  it("only calls the AI when rules come up empty", async () => {
    let calls = 0;
    const aiImpl = async () => {
      calls++;
      return { fixes: [{ command: "terraform plan", explanation: "typo" }], model: "fake" };
    };
    const ruled = await findFixes(ctx("git stauts"), cfg(), { ai: "auto", aiImpl });
    expect(calls).toBe(0);
    expect(ruled.fixes[0]?.command).toBe("git status");

    const unknown = await findFixes(ctx("terrafrom plna", { exit: 1 }), cfg(), { ai: "auto", aiImpl });
    expect(calls).toBe(1);
    expect(unknown.fixes[0]).toMatchObject({ command: "terraform plan", source: "ai" });
  });

  it("puts AI first with --ai and flags dangerous AI output", async () => {
    const aiImpl = async () => ({ fixes: [{ command: "git push --force", explanation: "" }], model: "fake" });
    const r = await findFixes(ctx("git stauts"), cfg(), { ai: "force", aiImpl });
    expect(r.fixes[0]).toMatchObject({ source: "ai", danger: "danger" });
  });

  it("reports AI errors without crashing", async () => {
    const aiImpl = async () => {
      throw new Error("boom");
    };
    const r = await findFixes(ctx("qwertyuiop"), cfg(), { ai: "auto", aiImpl });
    expect(r.fixes).toEqual([]);
    expect(r.aiError).toBe("boom");
  });

  it("skips the AI when no key is configured", async () => {
    let called = false;
    const r = await findFixes(ctx("qwertyuiop"), cfg({ apiKey: undefined }), {
      ai: "auto",
      aiImpl: async () => {
        called = true;
        return { fixes: [], model: "" };
      },
    });
    expect(called).toBe(false);
    expect(r.fixes).toEqual([]);
  });
});

describe("wrapped", () => {
  it("summarises a year of mistakes", () => {
    const d = (s: string) => new Date(s).getTime();
    const events: StatEvent[] = [
      { t: d("2026-03-02T23:10:00"), cmd: "gti status", exit: 127, fix: "git status", source: "rule", origin: "command-not-found" },
      { t: d("2026-03-03T23:20:00"), cmd: "gti push", exit: 127, fix: "git push", source: "cache", origin: "cache" },
      { t: d("2026-03-04T23:30:00"), cmd: "git push", exit: 1, fix: "git push --force", source: "ai", origin: "m" },
      { t: d("2026-03-04T10:00:00"), cmd: "apt install x", exit: 100, fix: "sudo apt install x", source: "rule", origin: "sudo" },
      { t: d("2025-01-01T10:00:00"), cmd: "old", exit: 1, fix: null, source: null, origin: null },
    ];
    const w = computeWrapped(events, 2026);
    expect(w.total).toBe(4);
    expect(w.rescued).toBe(4);
    expect(w.topTypos[0]).toEqual(["gti", "git", 2]);
    expect(w.worstHour).toBe(23);
    expect(w.forcePushes).toBe(1);
    expect(w.sudoCount).toBe(1);
    expect(w.aiAssists).toBe(1);
    expect(w.longestStreakDays).toBe(3);
    const text = renderWrapped(w, [{ from: "gti", to: "git", count: 5 }]);
    expect(text).toContain("alias gti=git");
    expect(text).toContain("jbg summary: 2026");
  });
});

describe("shell integration", () => {
  it("bash script is valid syntax", () => {
    // Through stdin, not a file: on Windows `bash` may be WSL, which can't open C:\ paths.
    const check = (input: string) => execFileSync("bash", ["-n"], { input, stdio: "pipe", env: { ...process.env, PATH: REAL_PATH } });
    expect(() => check(initScript("bash", "welp"))).not.toThrow();
    expect(() => check("if then")).toThrow();
  });
  it("rejects unsafe alias names", () => {
    expect(() => initScript("zsh", "x; rm -rf /")).toThrow();
  });
  it("uses the chosen name", () => {
    expect(initScript("zsh", "bre")).toContain("bre() {");
    expect(initScript("fish", "bre")).toContain("function bre ");
  });
});
