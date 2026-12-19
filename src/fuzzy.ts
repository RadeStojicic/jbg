/** Damerau-Levenshtein (optimal string alignment) distance: counts swaps like gti→git as 1. */
export function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => {
    const row = new Array<number>(b.length + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Allowed edits for a word of this length: short words get fewer, to avoid nonsense matches. */
export function maxDistanceFor(word: string): number {
  if (word.length <= 2) return 0;
  if (word.length <= 4) return 1;
  if (word.length <= 8) return 2;
  return 3;
}

/**
 * Closest candidates to `word`, best first. Ties are broken by preferring
 * candidates with the same first letter, then shorter ones.
 */
export function closest(word: string, candidates: Iterable<string>, limit = 3, maxDist = maxDistanceFor(word)): string[] {
  const letters = (s: string) => [...s.toLowerCase()].sort().join("");
  const wordLetters = letters(word);
  const scored: { c: string; d: number }[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (c === word || seen.has(c)) continue;
    seen.add(c);
    if (Math.abs(c.length - word.length) > maxDist) continue;
    const dist = distance(word.toLowerCase(), c.toLowerCase());
    if (dist <= maxDist) scored.push({ c, d: dist });
  }
  scored.sort(
    (x, y) =>
      x.d - y.d ||
      // Same letters in another order (gti → git) beats a different letter (gti → gci).
      Number(letters(y.c) === wordLetters) - Number(letters(x.c) === wordLetters) ||
      Math.abs(x.c.length - word.length) - Math.abs(y.c.length - word.length) ||
      Number(y.c[0] === word[0]) - Number(x.c[0] === word[0]) ||
      x.c.length - y.c.length ||
      x.c.localeCompare(y.c),
  );
  return scored.slice(0, limit).map((s) => s.c);
}
