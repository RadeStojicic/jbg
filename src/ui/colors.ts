const enabled = !process.env.NO_COLOR && process.env.TERM !== "dumb" && Boolean(process.stderr.isTTY || process.stdout.isTTY);

const wrap = (open: number, close: number) => (s: string) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : s);

export const c = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  italic: wrap(3, 23),
  underline: wrap(4, 24),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  blue: wrap(34, 39),
  magenta: wrap(35, 39),
  cyan: wrap(36, 39),
  gray: wrap(90, 39),
};

/** Visible length (ignores ANSI codes; counts emoji as 2 columns, roughly). */
export function visibleLength(s: string): number {
  const plain = s.replace(/\x1b\[[0-9;]*m/g, "");
  let n = 0;
  for (const ch of plain) n += /\p{Extended_Pictographic}/u.test(ch) ? 2 : ch === "\uFE0F" ? 0 : 1;
  return n;
}
