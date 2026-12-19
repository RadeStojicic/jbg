import type { PackageManager } from "../context.js";
import { closest } from "../fuzzy.js";
import { replaceWord, joinArgs } from "../shellwords.js";
import { type Rule, programIndex } from "./rule.js";

const PMS: PackageManager[] = ["npm", "pnpm", "yarn", "bun"];

/** Built-in package-manager commands that are NOT scripts. */
const PM_BUILTINS = new Set([
  "install", "i", "add", "remove", "rm", "uninstall", "un", "update", "up", "upgrade", "ci", "init", "create",
  "exec", "dlx", "x", "run", "test", "t", "start", "publish", "link", "unlink", "list", "ls", "outdated", "audit",
  "why", "info", "view", "pack", "login", "logout", "whoami", "config", "cache", "help", "version", "global",
  "workspace", "workspaces", "store", "prune", "dedupe", "rebuild", "fund", "doctor", "set", "get",
]);

interface ScriptCall {
  pm: PackageManager;
  script: string;
  index: number; // index of the script name in parts
}

/** Recognise `npm run dev`, `pnpm dev`, `yarn dev`, `bun run dev`. */
function scriptCall(parts: string[]): ScriptCall | null {
  const i = programIndex(parts);
  const pm = parts[i] as PackageManager;
  if (!PMS.includes(pm)) return null;
  const a = parts[i + 1];
  if (!a || a.startsWith("-")) return null;
  if (a === "run" || a === "run-script") {
    const s = parts[i + 2];
    return s && !s.startsWith("-") ? { pm, script: s, index: i + 2 } : null;
  }
  if (pm === "npm" || pm === "bun") return null; // npm/bun need `run` for custom scripts
  if (PM_BUILTINS.has(a)) return null;
  return { pm, script: a, index: i + 1 };
}

/** `npm run dve` → `npm run dev` (from package.json scripts). */
export const npmScriptTypo: Rule = {
  id: "npm-script",
  priority: 85,
  fix(ctx) {
    const call = scriptCall(ctx.parts);
    const pkg = ctx.packageJson();
    if (!call || !pkg) return [];
    const scripts = Object.keys(pkg.scripts);
    if (scripts.includes(call.script)) return [];
    return closest(call.script, scripts, 3, 3).map((s, rank) => ({
      command: replaceWord(ctx.script, ctx.parts, call.index, s),
      explanation: `no script \`${call.script}\` in package.json, there is \`${s}\``,
      priority: 85 - rank * 5,
    }));
  },
};

/** Translate a command from one package manager's dialect to another's. */
export function translatePm(parts: string[], to: PackageManager): string | null {
  const i = programIndex(parts);
  const from = parts[i] as PackageManager;
  if (!PMS.includes(from) || from === to) return null;
  const rest = parts.slice(i + 1);
  const verb = rest[0];
  const args = rest.slice(1);
  let out: string[];
  if (verb === undefined) out = [to, "install"];
  else if (verb === "install" || verb === "i" || verb === "add") {
    if (args.filter((a) => !a.startsWith("-")).length === 0) out = [to, "install", ...args];
    else out = [to, to === "npm" ? "install" : "add", ...args.map((a) => (a === "--save-dev" && to !== "npm" ? "-D" : a))];
  } else if (verb === "uninstall" || verb === "remove" || verb === "rm" || verb === "un") {
    out = [to, to === "npm" ? "uninstall" : "remove", ...args];
  } else if (verb === "run" || verb === "run-script") {
    out = to === "npm" || to === "bun" ? [to, "run", ...args] : [to, ...args];
  } else if (verb === "exec" || verb === "dlx" || verb === "x") {
    out = to === "npm" ? ["npx", ...args] : to === "bun" ? ["bunx", ...args] : [to, "dlx", ...args];
  } else if ((from === "yarn" || from === "pnpm") && !PM_BUILTINS.has(verb) && (to === "npm" || to === "bun")) {
    out = [to, "run", ...rest]; // `yarn dev` is a script call
  } else out = [to, ...rest];
  return joinArgs([...parts.slice(0, i), ...out]);
}

/** `npm install` in a pnpm project → `pnpm install`. */
export const wrongPackageManager: Rule = {
  id: "package-manager",
  priority: 65,
  fix(ctx) {
    const pm = ctx.packageManager();
    const used = ctx.parts[programIndex(ctx.parts)] as PackageManager;
    if (!pm || !PMS.includes(used) || used === pm) return [];
    if (/[|;&]/.test(ctx.script)) return [];
    // Re-joining quotes words the POSIX way, which cmd doesn't understand.
    if (ctx.cmd.shell === "cmd" && ctx.parts.some((p) => /\s/.test(p))) return [];
    const translated = translatePm(ctx.parts, pm);
    return translated ? [{ command: translated, explanation: `this project uses ${pm} (found its lockfile)` }] : [];
  },
};

const PY_PACKAGE_NAMES: Record<string, string> = {
  cv2: "opencv-python", PIL: "pillow", yaml: "pyyaml", sklearn: "scikit-learn", bs4: "beautifulsoup4",
  dotenv: "python-dotenv", dateutil: "python-dateutil", jwt: "pyjwt", serial: "pyserial", Crypto: "pycryptodome",
};

/** Missing Node or Python module → install it, then retry. */
export const missingModule: Rule = {
  id: "missing-module",
  priority: 70,
  fix(ctx) {
    const node = ctx.output.match(/Cannot find (?:module|package) '([^']+)'/);
    if (node?.[1] && !/^[./]/.test(node[1]) && !node[1].startsWith("node:")) {
      const seg = node[1].split("/");
      const name = node[1].startsWith("@") ? seg.slice(0, 2).join("/") : seg[0]!;
      const pm = ctx.packageManager() ?? "npm";
      const add = pm === "npm" ? "npm install" : `${pm} add`;
      return [{ command: `${add} ${name} && ${ctx.script}`, explanation: `\`${name}\` isn't installed` }];
    }
    const py = ctx.output.match(/No module named '([^'.]+)/);
    if (py?.[1]) {
      const name = PY_PACKAGE_NAMES[py[1]] ?? py[1];
      const pip = ctx.executables().has("pip3") && !ctx.executables().has("pip") ? "pip3" : "pip";
      return [{ command: `${pip} install ${name} && ${ctx.script}`, explanation: `Python can't find \`${py[1]}\`` }];
    }
    return [];
  },
};

/** EADDRINUSE :3000 → kill whatever holds the port, then retry. */
export const portInUse: Rule = {
  id: "port-in-use",
  priority: 70,
  fix(ctx) {
    const m =
      ctx.output.match(/EADDRINUSE[^\n]*?:(\d{2,5})/) ??
      ctx.output.match(/address already in use[^\n]*?:(\d{2,5})/i) ??
      ctx.output.match(/port (\d{2,5}) is (?:already )?in use/i);
    const port = m?.[1];
    if (!port) return [];
    return [
      { command: `kill $(lsof -ti tcp:${port}) && ${ctx.script}`, explanation: `something is already running on port ${port}` },
      { command: `lsof -i tcp:${port}`, explanation: `just show me who's on port ${port}`, priority: 50 },
    ];
  },
};

export const nodeRules: Rule[] = [npmScriptTypo, wrongPackageManager, missingModule, portInUse];
