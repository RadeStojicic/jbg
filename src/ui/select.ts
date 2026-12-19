import { openSync, closeSync } from "node:fs";
import { ReadStream, WriteStream } from "node:tty";
import type { Fix } from "../types.js";
import { c, visibleLength } from "./colors.js";

export interface Tty {
  input: ReadStream;
  output: WriteStream;
  close(): void;
}

/** Open the controlling terminal directly: stdout belongs to the shell wrapper. */
export function openTty(): Tty | null {
  if (process.platform === "win32") {
    // No /dev/tty here, but stdin and stderr are still the console: the shell
    // wrapper only captures stdout.
    const { stdin, stderr } = process;
    if (!stdin.isTTY || !stderr.isTTY) return null;
    return {
      input: stdin,
      output: stderr,
      close() {
        stdin.setRawMode(false);
        stdin.pause();
      },
    };
  }
  try {
    const fdIn = openSync("/dev/tty", "r");
    const fdOut = openSync("/dev/tty", "w");
    const input = new ReadStream(fdIn);
    const output = new WriteStream(fdOut);
    return {
      input,
      output,
      close() {
        try {
          input.setRawMode(false);
        } catch {
          /* ignore */
        }
        input.destroy();
        output.destroy();
        try {
          closeSync(fdIn);
          closeSync(fdOut);
        } catch {
          /* already closed by destroy */
        }
      },
    };
  } catch {
    return null;
  }
}

function truncate(s: string, width: number): string {
  if (visibleLength(s) <= width) return s;
  let out = "";
  for (const ch of s) {
    if (visibleLength(out + ch) >= width - 1) break;
    out += ch;
  }
  return out + "…";
}

function badge(f: Fix): string {
  if (f.danger === "danger") return c.red(`⚠ ${f.dangerReason}`);
  if (f.danger === "caution") return c.yellow(`! ${f.dangerReason}`);
  return "";
}

const SOURCE_LABEL: Record<Fix["source"], string> = { cache: "remembered", rule: "rule", ai: "ai" };

export function renderList(fixes: Fix[], selected: number, width: number): string[] {
  const lines: string[] = [];
  fixes.forEach((f, i) => {
    const active = i === selected;
    const pointer = active ? c.cyan("❯ ") : "  ";
    const cmd = active ? c.bold(f.command) : f.command;
    lines.push(truncate(pointer + cmd, width));
    if (active) {
      const meta = [f.explanation, c.gray(SOURCE_LABEL[f.source]), badge(f)].filter(Boolean).join(c.gray(" · "));
      lines.push(truncate("    " + c.dim(meta), width));
    }
  });
  lines.push("", c.gray(truncate("↑/↓ choose · enter run · esc cancel", width)));
  return lines;
}

/**
 * Arrow-key picker drawn on the TTY. Resolves with the chosen fix, or null if
 * the user cancelled. Dangerous fixes need an extra `y`.
 */
export function pick(tty: Tty, fixes: Fix[]): Promise<Fix | null> {
  const { input, output } = tty;
  let selected = 0;
  let drawn = 0;
  let confirming = false;
  const width = Math.max(40, output.columns || 80);

  const draw = (extra: string[] = []) => {
    if (drawn) output.write(`\x1b[${drawn}F\x1b[J`); // move up and clear
    const lines = [...renderList(fixes, selected, width), ...extra];
    output.write(lines.join("\n") + "\n");
    drawn = lines.length;
  };

  const clear = () => {
    if (drawn) output.write(`\x1b[${drawn}F\x1b[J`);
    drawn = 0;
  };

  return new Promise((resolve) => {
    const finish = (value: Fix | null) => {
      input.off("data", onData);
      clear();
      output.write("\x1b[?25h"); // show cursor
      resolve(value);
    };

    const onData = (buf: Buffer) => {
      const key = buf.toString();
      if (confirming) {
        if (key === "y" || key === "Y") return finish(fixes[selected]!);
        confirming = false;
        return draw();
      }
      if (key === "\x03" || key === "\x1b" || key === "q") return finish(null); // ctrl-c, esc, q
      if (key === "\x1b[A" || key === "k" || key === "\x10") selected = (selected - 1 + fixes.length) % fixes.length;
      else if (key === "\x1b[B" || key === "j" || key === "\x0e" || key === "\t") selected = (selected + 1) % fixes.length;
      else if (/^[1-9]$/.test(key) && Number(key) <= fixes.length) selected = Number(key) - 1;
      else if (key === "\r" || key === "\n") {
        const f = fixes[selected]!;
        if (f.danger === "danger") {
          confirming = true;
          return draw(["", c.red(c.bold(`This ${f.dangerReason}. Press y to run it anyway, any other key to go back.`))]);
        }
        return finish(f);
      }
      draw();
    };

    output.write("\x1b[?25l"); // hide cursor
    input.setRawMode(true);
    input.on("data", onData);
    draw();
  });
}
