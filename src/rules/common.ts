import { dirname, basename, join, posix, resolve } from "node:path";
import { statSync } from "node:fs";
import { closest, distance, maxDistanceFor } from "../fuzzy.js";
import { replaceWord, isWindowsShell } from "../shellwords.js";
import { type Rule, programIndex, firstArg, has } from "./rule.js";

const SHELL_BUILTINS = [
  "cd", "echo", "export", "source", "alias", "unalias", "exit", "history", "type", "which", "pwd", "set",
  "unset", "eval", "exec", "jobs", "fg", "bg", "kill", "read", "printf", "test", "true", "false", "ulimit",
];

const CMD_BUILTINS = [
  "assoc", "call", "cd", "chdir", "cls", "copy", "date", "del", "dir", "echo", "endlocal", "erase", "exit", "for", "ftype",
  "goto", "if", "md", "mkdir", "mklink", "move", "path", "pause", "popd", "prompt", "pushd", "rd", "rem", "ren", "rename",
  "rmdir", "set", "setlocal", "shift", "start", "time", "title", "type", "ver", "verify", "vol",
];

/** `gti status` → `git status`, `pyhton` → `python3`, `claer` → `clear`. */
export const commandNotFound: Rule = {
  id: "command-not-found",
  priority: 80,
  fix(ctx) {
    const i = programIndex(ctx.parts);
    const prog = ctx.parts[i];
    if (!prog || /[\\/]/.test(prog)) return [];
    const shell = ctx.cmd.shell;
    const notFound =
      // cmd doesn't tell us the exit code, so there the lookup below decides.
      shell === "cmd" || ctx.exitCode === 127 || has(ctx.output, /command not found|not found: |Unknown command|is not recognized/i);
    if (!notFound) return [];
    const known = ctx.executables();
    const builtins = shell === "cmd" ? CMD_BUILTINS : shell === "powershell" ? [] : SHELL_BUILTINS;
    const plain = process.platform === "win32" ? prog.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, "") : prog;
    if (known.has(plain) || ctx.shellNames().has(prog) || (shell === "cmd" && builtins.includes(plain))) return [];
    const candidates = [...known, ...ctx.shellNames(), ...builtins];
    return closest(prog, candidates, 3).map((name, rank) => ({
      command: replaceWord(ctx.script, ctx.parts, i, name),
      explanation: `\`${prog}\` isn't a command, \`${name}\` is`,
      priority: 80 - rank * 5,
    }));
  },
};

const PERMISSION = [
  /permission denied(?! \(publickey)/i,
  /EACCES/,
  /operation not permitted/i,
  /must be (run as )?root/i,
  /are you root/i,
  /requires? (root|superuser|administrator|elevated)/i,
  /you need to be root/i,
  /only root can/i,
];

/** Re-run with sudo (or doas) when the error smells like missing privileges. */
export const sudo: Rule = {
  id: "sudo",
  priority: 60,
  fix(ctx) {
    if (/^(sudo|doas)\s/.test(ctx.script)) return [];
    const prog = ctx.program;
    if (prog === "cd" || prog.startsWith("./")) return [];
    if (!has(ctx.output, ...PERMISSION)) return [];
    const elevate = ctx.executables().has("sudo") || !ctx.executables().has("doas") ? "sudo" : "doas";
    return [{ command: `${elevate} ${ctx.script}`, explanation: "this needs admin rights" }];
  },
};

/** `./deploy.sh` → `chmod +x ./deploy.sh && ./deploy.sh` */
export const chmodX: Rule = {
  id: "chmod-x",
  priority: 85,
  fix(ctx) {
    const prog = ctx.program;
    if (!prog.includes("/")) return [];
    const denied = ctx.exitCode === 126 || has(ctx.output, /permission denied/i);
    if (!denied || !ctx.exists(prog) || ctx.isExecutable(prog)) return [];
    try {
      if (statSync(join(ctx.cmd.cwd, prog)).isDirectory()) return [];
    } catch {
      return [];
    }
    return [{ command: `chmod +x ${prog} && ${ctx.script}`, explanation: "the script isn't executable yet" }];
  },
};

/** `mkdir a/b/c` → `mkdir -p a/b/c` */
export const mkdirP: Rule = {
  id: "mkdir-p",
  priority: 85,
  fix(ctx) {
    const i = programIndex(ctx.parts);
    if (ctx.parts[i] !== "mkdir" || ctx.parts.includes("-p")) return [];
    const targets = ctx.parts.slice(i + 1).filter((p) => !p.startsWith("-"));
    const missingParent = targets.some((t) => !ctx.exists(dirname(t)));
    if (!missingParent && !has(ctx.output, /no such file or directory/i)) return [];
    return [{ command: replaceWord(ctx.script, ctx.parts, i, "mkdir -p"), explanation: "parent folders don't exist yet" }];
  },
};

/** `cd sr` → `cd src`; `cd file.txt` → `cd .`; offers `mkdir -p x && cd x`. */
export const cdCorrection: Rule = {
  id: "cd",
  priority: 85,
  fix(ctx) {
    if (ctx.parts[0] !== "cd") return [];
    const arg = firstArg(ctx.parts, 1);
    if (!arg) return [];
    const win = isWindowsShell(ctx.cmd.shell);
    const target = arg.value.replace(win ? /[\\/]+$/ : /\/+$/, "");
    if (target === "~" || target.startsWith("~/") || target === "-") return [];
    let isFile = false;
    try {
      const st = statSync(resolve(ctx.cmd.cwd, target));
      if (st.isDirectory()) return [];
      isFile = true;
    } catch {
      /* missing: the normal case */
    }
    if (isFile) {
      const parent = dirname(target);
      return [{ command: replaceWord(ctx.script, ctx.parts, arg.index, parent), explanation: `\`${target}\` is a file` }];
    }
    const parent = dirname(target);
    const name = basename(target);
    const dirs = ctx.listDir(parent).dirs;
    const prefixed = dirs.filter((d) => d.startsWith(name)).sort((a, b) => a.length - b.length);
    const near = [...new Set([...prefixed, ...closest(name, dirs, 2, Math.max(1, maxDistanceFor(name)))])].slice(0, 2);
    const fixes = near.map((d, rank) => ({
      command: replaceWord(ctx.script, ctx.parts, arg.index, parent === "." && !target.startsWith("./") ? d : (win ? join : posix.join)(parent, d)),
      explanation: `no folder \`${name}\`, closest is \`${d}\``,
      priority: 85 - rank * 5,
    }));
    fixes.push({ command: `${replaceWord(ctx.script, ctx.parts, 0, win ? "mkdir" : "mkdir -p")} && ${ctx.script}`, explanation: "create it and go there", priority: 35 });
    return fixes;
  },
};

/** `cp folder dest` → `cp -r folder dest`; `rm folder` → `rm -r folder` */
export const recursiveFlag: Rule = {
  id: "recursive-flag",
  priority: 80,
  fix(ctx) {
    const i = programIndex(ctx.parts);
    const prog = ctx.parts[i];
    if (prog !== "cp" && prog !== "rm" && prog !== "scp") return [];
    if (ctx.parts.some((p) => /^-[a-zA-Z]*[rR]/.test(p) || p === "--recursive")) return [];
    const args = ctx.parts.slice(i + 1).filter((p) => !p.startsWith("-"));
    const sources = prog === "rm" ? args : args.slice(0, -1);
    const anyDir = sources.some((s) => {
      try {
        return statSync(join(ctx.cmd.cwd, s)).isDirectory();
      } catch {
        return false;
      }
    });
    if (!anyDir && !has(ctx.output, /is a directory|-r not specified|omitting directory/i)) return [];
    return [{ command: replaceWord(ctx.script, ctx.parts, i, `${prog} -r`), explanation: "that's a folder, it needs -r" }];
  },
};

/**
 * Many CLIs (docker, cargo, npm, go, kubectl...) already say what you meant.
 * Grab their suggestion and swap it in for the closest word.
 */
export const didYouMean: Rule = {
  id: "did-you-mean",
  priority: 75,
  fix(ctx) {
    const patterns = [
      /did you mean(?: one of these| this)?\??[:\s]*\n?\s*[`'"]?([\w:.-]+)[`'"]?/i,
      /a (?:command|subcommand) with a similar name exists: [`']([\w:-]+)[`']/i,
      /the most similar commands? (?:is|are)\s*\n?\s*([\w:-]+)/i,
      /perhaps you meant [`'"]?([\w:-]+)/i,
    ];
    for (const p of patterns) {
      const m = ctx.output.match(p);
      const suggestion = m?.[1];
      if (!suggestion) continue;
      // Replace the word in the command that the suggestion is closest to.
      let best = -1;
      let bestDist = Infinity;
      ctx.parts.forEach((part, idx) => {
        if (idx === 0 || part.startsWith("-") || part === suggestion) return;
        const d = distance(part.toLowerCase(), suggestion.toLowerCase());
        if (d <= Math.max(3, Math.floor(suggestion.length / 2)) && d < bestDist) {
          bestDist = d;
          best = idx;
        }
      });
      if (best === -1) continue;
      return [
        {
          command: replaceWord(ctx.script, ctx.parts, best, suggestion),
          explanation: `the tool itself suggests \`${suggestion}\``,
        },
      ];
    }
    return [];
  },
};
