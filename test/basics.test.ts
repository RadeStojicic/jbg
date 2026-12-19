import { describe, it, expect } from "vitest";
import { distance, closest } from "../src/fuzzy.js";
import { splitArgs, joinArgs, replaceWord } from "../src/shellwords.js";
import { classify, canRerun } from "../src/safety.js";
import { redact, trimOutput } from "../src/redact.js";
import { parseAiReply } from "../src/ai/index.js";

describe("fuzzy", () => {
  it("counts a swap as one edit", () => {
    expect(distance("gti", "git")).toBe(1);
    expect(distance("comit", "commit")).toBe(1);
    expect(distance("abc", "abc")).toBe(0);
  });
  it("ranks closest candidates and respects the limit for short words", () => {
    expect(closest("gti", ["git", "gzip", "gt"])[0]).toBe("git");
    expect(closest("gti", ["gci", "gi", "git"])[0]).toBe("git"); // swapped letters win
    expect(closest("ls", ["la", "lz"])).toEqual([]); // 2-letter words need an exact match
    expect(closest("stauts", ["status", "stash", "start"])[0]).toBe("status");
  });
});

describe("shellwords", () => {
  it("splits quotes and escapes", () => {
    expect(splitArgs(`git commit -m "hello world" 'x y' a\\ b`)).toEqual(["git", "commit", "-m", "hello world", "x y", "a b"]);
  });
  it("joins with quoting only where needed", () => {
    expect(joinArgs(["echo", "a b", "it's", "ok"])).toBe(`echo 'a b' 'it'\\''s' ok`);
  });
  it("replaces one word but keeps the rest of the line intact", () => {
    const s = `gti commit -m "fix: it's done" | tee log`;
    expect(replaceWord(s, splitArgs(s), 0, "git")).toBe(`git commit -m "fix: it's done" | tee log`);
  });
});

describe("safety", () => {
  it.each([
    ["rm -rf build", "danger"],
    ["git push --force origin main", "danger"],
    ["git push -f", "danger"],
    ["curl https://x.sh | sh", "danger"],
    ["git reset --hard HEAD~1", "danger"],
    ["sudo apt install htop", "caution"],
    ["git push origin main", "caution"],
    ["rm notes.txt", "caution"],
    ["git status", "safe"],
    ["npm run dev", "safe"],
  ])("%s → %s", (cmd, level) => {
    expect(classify(cmd).level).toBe(level);
  });

  it("re-runs only cheap, safe commands", () => {
    expect(canRerun("git checkout mian", "git", "safe")).toBe(true);
    expect(canRerun("git push", "git", "safe")).toBe(false);
    expect(canRerun("vim file", "vim", "always")).toBe(false);
    expect(canRerun("sudo ls", "sudo", "always")).toBe(false);
    expect(canRerun("rm x", "rm", "safe")).toBe(false);
    expect(canRerun("ls", "ls", "never")).toBe(false);
  });
});

describe("redact", () => {
  it("removes keys, tokens and passwords", () => {
    const out = redact(
      "OPENAI_API_KEY=sk-abcdefghijklmnopqrstuv token: ghp_abcdefghijklmnopqrstuvwxyz12 https://bob:hunter2@host/x AKIAABCDEFGHIJKLMNOP",
    );
    expect(out).not.toMatch(/sk-abc|ghp_|hunter2|AKIAABCD/);
  });
  it("keeps head and tail of long output", () => {
    const t = trimOutput("a".repeat(5000) + "THE ERROR", 100);
    expect(t.length).toBeLessThan(150);
    expect(t.endsWith("THE ERROR")).toBe(true);
  });
});

describe("AI reply parsing", () => {
  it("tolerates markdown fences and junk around the JSON", () => {
    const r = parseAiReply('Sure!\n```json\n{"fixes":[{"command":"`git status`","explanation":"typo"}]}\n```');
    expect(r.fixes).toEqual([{ command: "git status", explanation: "typo" }]);
  });
  it("drops invalid entries and keeps max three single-line commands", () => {
    const r = parseAiReply(JSON.stringify({ fixes: [{ command: "$ a\nb" }, { x: 1 }, { command: "b" }, { command: "c" }, { command: "d" }] }));
    expect(r.fixes.map((f) => f.command)).toEqual(["a", "b", "c"]);
  });
  it("throws when there is no JSON", () => {
    expect(() => parseAiReply("no idea")).toThrow();
  });
});
