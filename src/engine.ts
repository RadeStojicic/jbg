import type { Config, Fix } from "./types.js";
import { ALL_RULES, POSIX_ONLY, type Rule } from "./rules/index.js";
import { FixCache } from "./cache.js";
import { FixContext } from "./context.js";
import { splitSegments, splitArgs, isWindowsShell, chainForPowerShell } from "./shellwords.js";
import { classify } from "./safety.js";
import { aiReady } from "./config.js";
import { askAi } from "./ai/index.js";

export interface FindOptions {
  ai: "auto" | "force" | "off";
  cache?: FixCache;
  rules?: Rule[];
  /** Injected for tests. */
  aiImpl?: typeof askAi;
}

export interface FindResult {
  fixes: Fix[];
  aiError?: string;
}

/** Fast, offline layers only: cache, learned swaps, rules. */
export function localFixes(ctx: FixContext, cache?: FixCache, allRules: Rule[] = ALL_RULES): Fix[] {
  const shell = ctx.cmd.shell;
  const rules = allRules.filter((r) => {
    if (isWindowsShell(shell) && POSIX_ONLY.has(r.id)) return false;
    return !(shell === "cmd" && r.id === "recursive-flag"); // cmd has no cp/rm
  });
  const fixes: Fix[] = [];
  if (cache) {
    cache.lookup(ctx.script).forEach((command, k) =>
      fixes.push({ command, explanation: "you fixed it this way before", source: "cache", origin: "cache", priority: 100 - k }),
    );
    const swap = cache.learnedSwap(ctx.script);
    if (swap) {
      fixes.push({
        command: swap.command,
        explanation: `you always mean \`${swap.to}\` when you type \`${swap.from}\``,
        source: "cache",
        origin: "learned-swap",
        priority: 95,
      });
    }
  }
  const runRules = (c: FixContext, wrap: (cmd: string) => string, penalty: number) => {
    for (const rule of rules) {
      try {
        for (const f of rule.fix(c)) {
          fixes.push({
            command: wrap(f.command),
            explanation: f.explanation,
            source: "rule",
            origin: rule.id,
            priority: (f.priority ?? rule.priority) - penalty,
          });
        }
      } catch (err) {
        if (process.env.JBG_DEBUG) process.stderr.write(`jbg: rule ${rule.id} crashed: ${err}\n`);
      }
    }
  };

  const segments = splitSegments(ctx.script);
  if (segments.length <= 1) {
    runRules(ctx, (cmd) => cmd, 0);
  } else {
    // `cd src && gti log`: the parts before the broken one already ran
    // (cd included), so re-run from the broken part onward. Pipes are the
    // exception: a pipeline has to run as a whole.
    segments.forEach((seg, k) => {
      const sub = new FixContext({ ...ctx.cmd, script: seg.text, parts: splitArgs(seg.text, shell) });
      let from = 0;
      if (k > 0 && (seg.sep === "&&" || seg.sep === ";")) from = seg.start;
      else if (k > 0 && seg.sep === "|") {
        // walk back to the start of this pipeline
        let j = k;
        while (j > 0 && segments[j]!.sep === "|") j--;
        if (j > 0 && (segments[j]!.sep === "&&" || segments[j]!.sep === ";")) from = segments[j]!.start;
      }
      const wrap = (cmd: string) => ctx.script.slice(from, seg.start) + cmd + ctx.script.slice(seg.end);
      runRules(sub, wrap, (segments.length - 1 - k) * 2);
    });
  }
  if (shell === "powershell") {
    // Leave `&&` alone if the user typed it themselves (PowerShell 7 has it).
    return ctx.script.includes("&&") ? fixes : fixes.map((f) => ({ ...f, command: chainForPowerShell(f.command) }));
  }
  return fixes;
}

/** Dedupe (keep the highest priority), drop no-ops, attach danger levels, sort. */
export function finalize(fixes: Fix[], original: string): Fix[] {
  const best = new Map<string, Fix>();
  const norm = (s: string) => s.trim().replace(/\s+/g, " ");
  for (const f of fixes) {
    const key = norm(f.command);
    if (!key || key === norm(original)) continue;
    const prev = best.get(key);
    if (!prev || f.priority > prev.priority) best.set(key, f);
  }
  return [...best.values()]
    .map((f) => {
      const c = classify(f.command);
      return { ...f, danger: c.level, dangerReason: c.reason };
    })
    .sort((a, b) => b.priority - a.priority);
}

export async function findFixes(ctx: FixContext, cfg: Config, opts: FindOptions): Promise<FindResult> {
  const local = localFixes(ctx, opts.cache, opts.rules);
  let fixes = finalize(local, ctx.script);
  let aiError: string | undefined;

  const wantAi = opts.ai === "force" || (opts.ai === "auto" && fixes.length === 0);
  if (wantAi && aiReady(cfg)) {
    try {
      const res = await (opts.aiImpl ?? askAi)(ctx, cfg);
      const aiFixes: Fix[] = res.fixes.map((f, k) => ({
        command: f.command,
        explanation: f.explanation,
        source: "ai",
        origin: res.model,
        priority: (opts.ai === "force" ? 110 : 30) - k,
      }));
      fixes = finalize([...local, ...aiFixes], ctx.script);
    } catch (err) {
      aiError = err instanceof Error ? err.message : String(err);
    }
  } else if (wantAi && opts.ai === "force") {
    aiError = "AI isn't configured. Set JBG_AI_KEY (or run a local model with JBG_AI_PROVIDER=ollama).";
  }

  return { fixes, aiError };
}
