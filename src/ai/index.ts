import type { Config } from "../types.js";
import type { FixContext } from "../context.js";
import { redact, trimOutput } from "../redact.js";

export interface AiResult {
  fixes: { command: string; explanation: string }[];
  model: string;
}

const DEFAULT_MODELS: Record<Config["ai"]["provider"], string> = {
  // Cheap, fast models are the right call here; override with JBG_AI_MODEL.
  openai: "gpt-4o-mini",
  anthropic: "claude-haiku-5-5",
  ollama: "qwen2.5-coder:3b",
};

export function buildPrompt(ctx: FixContext): { system: string; user: string } {
  const system = [
    "You fix failed shell commands. The user typed a command, it failed, and they want the corrected command.",
    'Reply with ONLY a JSON object, no markdown: {"fixes":[{"command":"...","explanation":"..."}]}',
    "Rules:",
    "- 1 to 3 fixes, most likely first. Each `command` is a single line the user's shell can run as-is.",
    "- Keep the user's intent, arguments and quoting. Prefer the smallest change that works.",
    "- `explanation`: what was wrong, max 12 words, plain English.",
    "- Never suggest destructive commands (rm -rf, force push, reset --hard, dd, mkfs) unless the original already was one.",
    "- Use the project context (package manager, scripts, branches, files) when it matters.",
    "- If you truly cannot tell, return the single most plausible fix anyway.",
  ].join("\n");

  const user = [
    `Command: ${redact(ctx.script)}`,
    `Exit code: ${ctx.exitCode}`,
    ctx.output ? `Output:\n${redact(trimOutput(ctx.output))}` : "Output: (not captured)",
    "",
    ctx.cmd.shell === "powershell" ? "Shell note: Windows PowerShell 5.1, so no `&&` or `||`." : "",
    "Context:",
    redact(ctx.summary()),
  ].join("\n");
  return { system, user };
}

export function parseAiReply(text: string): { fixes: { command: string; explanation: string }[] } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("AI reply had no JSON");
  const json = JSON.parse(text.slice(start, end + 1));
  const fixes = Array.isArray(json.fixes) ? json.fixes : [];
  return {
    fixes: fixes
      .filter((f: unknown): f is { command: string; explanation?: string } => typeof (f as any)?.command === "string")
      .map((f: { command: string; explanation?: string }) => ({
        command: f.command.trim().replace(/^`+|`+$/g, "").replace(/^\$\s+/, "").split("\n")[0]!.trim(),
        explanation: String(f.explanation ?? "").slice(0, 120),
      }))
      .filter((f: { command: string }) => f.command.length > 0)
      .slice(0, 3),
  };
}

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`AI request failed (${res.status}): ${detail}`);
  }
  return res.json();
}

export async function askAi(ctx: FixContext, cfg: Config): Promise<AiResult> {
  const { provider, apiKey, timeoutMs } = cfg.ai;
  const model = cfg.ai.model ?? DEFAULT_MODELS[provider];
  const { system, user } = buildPrompt(ctx);

  let text: string;
  if (provider === "anthropic") {
    const json = await post(
      cfg.ai.url ?? "https://api.anthropic.com/v1/messages",
      { "x-api-key": apiKey ?? "", "anthropic-version": "2023-06-01" },
      { model, max_tokens: 400, temperature: 0.2, system, messages: [{ role: "user", content: user }] },
      timeoutMs,
    );
    text = (json.content ?? []).map((c: { text?: string }) => c.text ?? "").join("");
  } else {
    const url =
      cfg.ai.url ??
      (provider === "ollama" ? "http://localhost:11434/v1/chat/completions" : "https://api.openai.com/v1/chat/completions");
    const json = await post(
      url,
      apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      {
        model,
        temperature: 0.2,
        max_tokens: 400,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      },
      timeoutMs,
    );
    text = json.choices?.[0]?.message?.content ?? "";
  }
  return { ...parseAiReply(text), model };
}
