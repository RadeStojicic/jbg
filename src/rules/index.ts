import type { Rule } from "./rule.js";
import { commandNotFound, sudo, chmodX, mkdirP, cdCorrection, recursiveFlag, didYouMean } from "./common.js";
import { gitRules } from "./git.js";
import { nodeRules } from "./node.js";

export type { Rule, RuleFix } from "./rule.js";

/** Rules whose fix needs POSIX tools, so they make no sense in PowerShell or cmd. */
export const POSIX_ONLY = new Set(["chmod-x", "mkdir-p", "sudo", "port-in-use"]);

export const ALL_RULES: Rule[] = [
  ...gitRules,
  ...nodeRules,
  commandNotFound,
  chmodX,
  mkdirP,
  cdCorrection,
  recursiveFlag,
  didYouMean,
  sudo,
];
