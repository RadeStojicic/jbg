import { describe, it, expect } from "vitest";
import { distance, closest } from "../src/fuzzy.js";
import { splitArgs, joinArgs, replaceWord } from "../src/shellwords.js";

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
