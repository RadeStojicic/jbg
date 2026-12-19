/**
 * Strip things that look like secrets before any text leaves the machine.
 * Deliberately aggressive: a slightly worse AI answer beats a leaked key.
 */
const PATTERNS: [RegExp, string][] = [
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, "<redacted-key>"],
  [/\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, "<redacted-key>"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "<redacted-token>"],
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, "<redacted-token>"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, "<redacted-token>"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "<redacted-aws-key>"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "<redacted-jwt>"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<redacted-private-key>"],
  [/(\/\/[^:/\s]+:)[^@/\s]+@/g, "$1<redacted>@"], // user:password@host in URLs
  [/\b((?:api[_-]?key|token|secret|password|passwd|pwd|auth)[A-Za-z_]*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, "$1<redacted>"],
  [/(Authorization:\s*(?:Bearer|Basic)\s+)\S+/gi, "$1<redacted>"],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

/** Keep the head and tail of long output; errors usually live at the end. */
export function trimOutput(text: string, max = 3000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.3);
  return text.slice(0, head) + "\n…[trimmed]…\n" + text.slice(text.length - (max - head));
}
