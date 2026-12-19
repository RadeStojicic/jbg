import { closest } from "../fuzzy.js";
import { replaceWord } from "../shellwords.js";
import { type Rule, programIndex, firstArg, has } from "./rule.js";

export const GIT_COMMANDS = [
  "add", "am", "archive", "bisect", "blame", "branch", "bundle", "checkout", "cherry-pick", "citool", "clean",
  "clone", "commit", "config", "describe", "diff", "fetch", "format-patch", "gc", "grep", "init", "log", "merge",
  "mv", "notes", "pull", "push", "range-diff", "rebase", "reflog", "remote", "reset", "restore", "revert", "rm",
  "shortlog", "show", "sparse-checkout", "stash", "status", "submodule", "switch", "tag", "worktree", "help",
];

function gitSub(parts: string[]): { name: string; index: number } | null {
  const i = programIndex(parts);
  if (parts[i] !== "git") return null;
  // Skip global options like `-C path` or `--no-pager`.
  for (let j = i + 1; j < parts.length; j++) {
    const p = parts[j]!;
    if (p === "-C" || p === "-c") {
      j++;
      continue;
    }
    if (p.startsWith("-")) continue;
    return { name: p, index: j };
  }
  return null;
}

/** `git comit` → `git commit`, `git stauts` → `git status` */
export const gitSubcommand: Rule = {
  id: "git-subcommand",
  priority: 90,
  fix(ctx) {
    const sub = gitSub(ctx.parts);
    if (!sub) return [];
    if (GIT_COMMANDS.includes(sub.name)) return [];
    const isError = has(ctx.output, /is not a git command/) || (ctx.output === "" && ctx.exitCode !== 0);
    if (!isError) return [];
    // Prefer git's own suggestion list if we have the output.
    const suggested = ctx.output.match(/most similar commands? (?:is|are)\s*\n((?:\s+[\w-]+\n?)+)/);
    const names = suggested?.[1]
      ? suggested[1].split("\n").map((s) => s.trim()).filter(Boolean)
      : closest(sub.name, GIT_COMMANDS, 3);
    return names.slice(0, 3).map((name, rank) => ({
      command: replaceWord(ctx.script, ctx.parts, sub.index, name),
      explanation: `git has no \`${sub.name}\`, you meant \`${name}\``,
      priority: 90 - rank * 5,
    }));
  },
};

/** `git push` on a new branch → `git push --set-upstream origin <branch>` */
export const gitPushUpstream: Rule = {
  id: "git-push-upstream",
  priority: 90,
  fix(ctx) {
    const sub = gitSub(ctx.parts);
    if (sub?.name !== "push") return [];
    const m = ctx.output.match(/(git push --set-upstream \S+ \S+)/);
    if (m?.[1]) return [{ command: m[1], explanation: "this branch isn't on the remote yet" }];
    if (ctx.output === "" && ctx.parts.length === sub.index + 1) {
      const branch = ctx.gitCurrentBranch();
      const upstream = ctx.runGit(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
      if (branch && branch !== "HEAD" && !upstream) {
        return [{ command: `git push --set-upstream origin ${branch}`, explanation: "this branch isn't on the remote yet" }];
      }
    }
    return [];
  },
};

/** Push rejected because the remote moved on → pull --rebase first. */
export const gitPushRejected: Rule = {
  id: "git-push-rejected",
  priority: 70,
  fix(ctx) {
    if (gitSub(ctx.parts)?.name !== "push") return [];
    if (!has(ctx.output, /\[rejected\]|Updates were rejected|fetch first|non-fast-forward/)) return [];
    return [{ command: `git pull --rebase && ${ctx.script}`, explanation: "the remote has commits you don't have yet" }];
  },
};

/** `git checkout mian` → `git checkout main` (or create the branch). */
export const gitBranchTypo: Rule = {
  id: "git-branch",
  priority: 85,
  fix(ctx) {
    const sub = gitSub(ctx.parts);
    if (!sub || !["checkout", "switch", "merge", "rebase", "branch"].includes(sub.name)) return [];
    if (sub.name === "branch" && !ctx.parts.some((p) => p === "-d" || p === "-D")) return [];
    const arg = firstArg(ctx.parts, sub.index + 1);
    if (!arg) return [];
    const branches = ctx.gitBranches();
    if (branches.includes(arg.value)) return [];
    const errored =
      has(ctx.output, /did not match any|invalid reference|not a commit|not something we can merge|not found/i) ||
      (ctx.output === "" && ctx.exitCode !== 0 && !ctx.exists(arg.value));
    if (!errored) return [];
    const fixes = closest(arg.value, branches, 3).map((b, rank) => ({
      command: replaceWord(ctx.script, ctx.parts, arg.index, b),
      explanation: `no branch \`${arg.value}\`, closest is \`${b}\``,
      priority: 85 - rank * 5,
    }));
    if (sub.name === "checkout" || sub.name === "switch") {
      const flag = sub.name === "checkout" ? "-b" : "-c";
      fixes.push({ command: `git ${sub.name} ${flag} ${arg.value}`, explanation: "create it as a new branch", priority: 40 });
    }
    return fixes;
  },
};

/** `git commit -m "x"` with nothing staged → stage first. */
export const gitNothingStaged: Rule = {
  id: "git-nothing-staged",
  priority: 70,
  fix(ctx) {
    const sub = gitSub(ctx.parts);
    if (sub?.name !== "commit") return [];
    if (!has(ctx.output, /no changes added to commit|nothing added to commit/)) return [];
    return [
      { command: replaceWord(ctx.script, ctx.parts, sub.index, "commit -a"), explanation: "commit all tracked changes", priority: 72 },
      { command: `git add -A && ${ctx.script}`, explanation: "stage everything (new files too), then commit" },
    ];
  },
};

/** pull/checkout/rebase blocked by local changes → stash around it. */
export const gitStashAround: Rule = {
  id: "git-stash",
  priority: 70,
  fix(ctx) {
    const sub = gitSub(ctx.parts);
    if (!sub || !["pull", "checkout", "switch", "rebase", "merge"].includes(sub.name)) return [];
    if (!has(ctx.output, /commit your changes or stash them|would be overwritten|unstaged changes|uncommitted changes/i)) return [];
    return [{ command: `git stash && ${ctx.script} && git stash pop`, explanation: "park your local changes, do it, bring them back" }];
  },
};

export const gitRules: Rule[] = [gitSubcommand, gitPushUpstream, gitPushRejected, gitBranchTypo, gitNothingStaged, gitStashAround];
