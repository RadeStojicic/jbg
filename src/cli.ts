#!/usr/bin/env node
import { loadConfig, writeDefaultConfig, configPath, aiReady } from "./config.js";
import { FixContext } from "./context.js";
import { splitArgs } from "./shellwords.js";
import { canRerun } from "./safety.js";
import { captureOutput } from "./rerun.js";
import { FixCache } from "./cache.js";
import { findFixes, localFixes, finalize } from "./engine.js";
import { initScript, type ShellName } from "./shell/init.js";
import { lastCmdCommand, endsInCd, runInCmd } from "./shell/cmd.js";
import { openTty, pick } from "./ui/select.js";
import { c } from "./ui/colors.js";
import { record, readEvents, computeWrapped, renderWrapped, historyPath } from "./stats.js";
import { ALL_RULES } from "./rules/index.js";
import type { Fix } from "./types.js";

const VERSION = "0.1.0";

interface Parsed {
  positional: string[];
  flags: Record<string, string | true>;
  /** Everything after `--` (the failed command). */
  rest: string[];
}

export function parseArgs(argv: string[]): Parsed {
  const out: Parsed = { positional: [], flags: {}, rest: [] };
  const valued = new Set(["shell", "exit", "name", "year"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      out.rest = argv.slice(i + 1);
      break;
    }
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) out.flags[k] = v;
      else if (valued.has(k) && i + 1 < argv.length) out.flags[k] = argv[++i]!;
      else out.flags[k] = true;
    } else if (a.startsWith("-") && a.length > 1) {
      for (const ch of a.slice(1)) out.flags[ch] = true;
    } else out.positional.push(a);
  }
  return out;
}

const err = (s: string) => process.stderr.write(s + "\n");

const HELP = `${c.bold("jbg")} — fixes your last failed command.

${c.bold("Setup")} (add to your shell config):
  zsh   eval "$(jbg init zsh)"
  bash  eval "$(jbg init bash)"
  fish  jbg init fish | source
  PowerShell  Invoke-Expression (& jbg init powershell | Out-String)
  cmd   no setup needed
  Pick another name with --name, e.g. eval "$(jbg init zsh --name welp)"

${c.bold("Use")}:
  jbg              fix the last failed command (rules + memory, AI as fallback)
  jbg --ai         ask the AI even if rules have an answer
  jbg --no-ai      offline only
  jbg -y           run the best fix without asking (never auto-runs dangerous ones)
  jbg wrapped      summary of your failed commands this year
  jbg config       show config file and current settings
  jbg doctor       check your setup
  jbg rules        list built-in rules

${c.bold("Env")}: JBG_HINT=1  JBG_AI_PROVIDER=openai|anthropic|ollama
     JBG_AI_KEY  JBG_AI_MODEL  JBG_AI_URL  JBG_RERUN=never|safe|always  JBG_STATS=0
`;

/** `cmdLast` is set when running straight from cmd.exe, where no shell function runs the fix for us. */
async function cmdFix(p: Parsed, cmdLast?: string): Promise<number> {
  const cfg = loadConfig();
  const script = (cmdLast ?? (p.rest.join(" ") || process.env.JBG_LAST_CMD || "")).trim();
  const shell = cmdLast !== undefined ? "cmd" : typeof p.flags.shell === "string" ? p.flags.shell : "bash";
  const exitCode = Number(p.flags.exit ?? 1);

  if (!script) {
    err(c.gray("jbg: no failed command to fix yet."));
    return 1;
  }

  const auto = Boolean(p.flags.y || p.flags.yes);
  const tty = auto ? null : openTty();
  const program = splitArgs(script, shell)[0] ?? "";
  let output = "";
  if (canRerun(script, program, cfg.rerun)) {
    output = captureOutput(script, shell, process.cwd(), cfg.rerunTimeoutMs);
  }

  const ctx = new FixContext({ script, parts: splitArgs(script, shell), exitCode, output, cwd: process.cwd(), shell });
  const cache = FixCache.forShell(shell);
  const aiMode = p.flags["no-ai"] ? "off" : p.flags.ai ? "force" : "auto";

  // Show a "thinking" line only if the AI will actually be called.
  let thinking = false;
  const willAsk = aiMode === "force" || (aiMode === "auto" && finalize(localFixes(ctx, cache), script).length === 0);
  if (tty && willAsk && aiReady(cfg)) {
    tty.output.write(c.gray("thinking…") + "\r");
    thinking = true;
  }
  const result = await findFixes(ctx, cfg, { ai: aiMode, cache });
  if (thinking && tty) tty.output.write("\x1b[2K\r");

  const log = (fix: Fix | null) => {
    if (cfg.stats) record({ t: Date.now(), cmd: script, exit: exitCode, fix: fix?.command ?? null, source: fix?.source ?? null, origin: fix?.origin ?? null });
  };

  if (result.fixes.length === 0) {
    const say = (s: string) => (tty ? tty.output.write(s + "\n") : err(s));
    say(c.yellow(`No fix for \`${script}\`.`));
    if (result.aiError) say(c.gray(result.aiError));
    else if (!aiReady(cfg)) say(c.gray("Tip: set JBG_AI_KEY (or JBG_AI_PROVIDER=ollama) to get AI suggestions when the rules find nothing."));
    tty?.close();
    log(null);
    return 1;
  }

  let chosen: Fix | null;
  if (!tty && !auto) {
    // Can't ask, so don't run anything.
    err(`jbg → ${result.fixes[0]!.command}`);
    err(c.gray("This terminal can't show the picker, so nothing was run. Use `jbg -y` to run the best fix."));
    chosen = null;
  } else if (!tty) {
    chosen = result.fixes.find((f) => f.danger !== "danger") ?? null;
    if (!chosen) err(c.red("jbg: the only fixes are dangerous; run without -y to confirm."));
    else err(c.gray(`jbg → ${chosen.command}`));
  } else {
    chosen = await pick(tty, result.fixes);
    tty.close();
  }

  log(chosen);
  if (!chosen) return 1;
  cache.remember(script, chosen.command);
  cache.save();
  if (cmdLast !== undefined) {
    if (endsInCd(chosen.command)) {
      err(`cmd doesn't let jbg change your folder. Type: ${c.bold(chosen.command)}`);
      return 0;
    }
    if (tty) err(c.gray(`> ${chosen.command}`));
    return runInCmd(chosen.command);
  }
  process.stdout.write((p.flags.b64 ? Buffer.from(chosen.command).toString("base64") : chosen.command) + "\n");
  return 0;
}

function cmdHint(p: Parsed): number {
  const script = p.rest.join(" ").trim();
  if (!script) return 0;
  const ctx = new FixContext({
    script,
    parts: splitArgs(script),
    exitCode: Number(p.flags.exit ?? 1),
    output: "",
    cwd: process.cwd(),
    shell: String(p.flags.shell ?? "bash"),
  });
  const top = finalize(localFixes(ctx, new FixCache()), script)[0];
  if (top) err(c.gray(`  ↳ jbg → ${top.command}`));
  return 0;
}

function cmdWrapped(p: Parsed): number {
  const year = p.flags.all ? null : Number(p.flags.year ?? new Date().getFullYear());
  const w = computeWrapped(readEvents(), year);
  process.stdout.write(renderWrapped(w, new FixCache().topSwaps()) + "\n");
  return 0;
}

function cmdConfig(): number {
  const path = writeDefaultConfig();
  const cfg = loadConfig();
  const shown = { ...cfg, ai: { ...cfg.ai, apiKey: cfg.ai.apiKey ? "•••• (set)" : undefined } };
  process.stdout.write(`${c.bold("config file")}: ${path}\n${c.bold("history")}: ${historyPath()}\n\n${JSON.stringify(shown, null, 2)}\n`);
  return 0;
}

function cmdDoctor(): number {
  const cfg = loadConfig();
  const ok = (b: boolean, s: string) => process.stdout.write(`${b ? c.green("✓") : c.yellow("•")} ${s}\n`);
  ok(Number(process.versions.node.split(".")[0]) >= 20, `node ${process.versions.node}`);
  ok(true, `shell ${process.env.SHELL ?? (process.platform === "win32" ? "PowerShell or cmd" : "unknown")}`);
  ok(aiReady(cfg), aiReady(cfg) ? `AI ready (${cfg.ai.provider}${cfg.ai.model ? `, ${cfg.ai.model}` : ""})` : "AI not configured — rules and memory only");
  ok(true, `re-run failed commands for output: ${cfg.rerun}`);
  ok(Boolean(process.env.JBG_HINT), process.env.JBG_HINT ? "instant hints on" : "instant hints off (export JBG_HINT=1 to turn on)");
  ok(true, `config: ${configPath()}`);
  return 0;
}

function cmdRules(): number {
  for (const r of ALL_RULES) process.stdout.write(`${c.cyan(r.id.padEnd(20))} ${c.gray(`priority ${r.priority}`)}\n`);
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const p = parseArgs(argv);
  const sub = p.positional[0];
  if (p.flags.version || p.flags.v) {
    process.stdout.write(VERSION + "\n");
    return 0;
  }
  switch (sub) {
    case "init": {
      const shell = p.positional[1] as ShellName | undefined;
      if (!shell || !["zsh", "bash", "fish", "powershell"].includes(shell)) {
        err("usage: jbg init <zsh|bash|fish|powershell> [--name jbg]");
        return 1;
      }
      process.stdout.write(initScript(shell, typeof p.flags.name === "string" ? p.flags.name : "jbg"));
      return 0;
    }
    case "_fix":
      return cmdFix(p);
    case "_hint":
      return cmdHint(p);
    case "wrapped":
      return cmdWrapped(p);
    case "config":
      return cmdConfig();
    case "doctor":
      return cmdDoctor();
    case "rules":
      return cmdRules();
    case undefined:
      if (p.flags.h || p.flags.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (process.platform === "win32") {
        const last = lastCmdCommand();
        if (last !== null) return cmdFix(p, last);
        if (!process.env.SHELL) {
          err("jbg isn't loaded in this PowerShell window. If you just installed it, open a new terminal. Otherwise add this to your profile (notepad $PROFILE):\n\n  Invoke-Expression (& jbg init powershell | Out-String)\n");
          return 1;
        }
      }
      err(`jbg isn't hooked into your shell yet. Add this to your shell config:\n\n  eval "$(jbg init ${(process.env.SHELL ?? "bash").split(/[\\/]/).pop()!.replace(/\.exe$/i, "")})"\n`);
      return 1;
    default:
      process.stdout.write(HELP);
      return sub === "help" ? 0 : 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    err(`jbg: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
