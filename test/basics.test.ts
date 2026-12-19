import { describe, it, expect } from "vitest";
import { splitArgs, joinArgs, replaceWord } from "../src/shellwords.js";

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
