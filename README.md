# jbg

You typo a command, it fails, you type `jbg`, and it's fixed. Like [thefuck](https://github.com/nvbn/thefuck), but with:

- **Memory.** Accept `gti → git` once and it remembers, both for that exact command and for the word in any future command.
- **Project awareness.** It reads `package.json` scripts, your lockfile (`npm` → `pnpm`), real git branches, and the folders around you.
- **AI as a fallback, not a crutch.** Rules and memory answer instantly and offline. The AI (OpenAI, Anthropic, or a local Ollama model) only gets asked when they can't, or when you say `jbg --ai`.
- **Safety.** Every suggestion is rated safe / caution / danger. A force push, `rm -rf`, `reset --hard` or `curl | sh` needs an extra `y`, and is never auto-run.
- **Summary.** `jbg wrapped` shows how many commands failed this year, how many were fixed, and your most common typos.

```
$ gti psuh
bash: gti: command not found
  ↳ jbg → git psuh
$ jbg
❯ git psuh
    `gti` isn't a command, `git` is · rule

↑/↓ choose · enter run · esc cancel
```

## Install

```sh
pnpm install && pnpm run build
pnpm add -g "$PWD"      # full path: pnpm can misread `.`; from this folder (Node 20+)
# or a single binary, no Node needed at runtime:
pnpm run binary         # → bin/jbg (requires bun)
```

Then hook it into your shell:

| shell | add to | line |
|---|---|---|
| zsh | `~/.zshrc` | `eval "$(jbg init zsh)"` |
| bash | `~/.bashrc` | `eval "$(jbg init bash)"` |
| fish | `~/.config/fish/config.fish` | `jbg init fish \| source` |
| PowerShell | `$PROFILE` | `Invoke-Expression (& jbg init powershell \| Out-String)` |
| cmd | nothing | works as is, but it can't change your folder for you: it prints the `cd` to type |

Prefer another word? `eval "$(jbg init zsh --name welp)"`.

## Usage

| command | what it does |
|---|---|
| `jbg` | fix the last failed command and pick from the suggestions |
| `jbg -y` | run the best fix right away (dangerous ones are never auto-run) |
| `jbg --ai` | ask the AI even when rules have an answer |
| `jbg --no-ai` | offline only |
| `jbg wrapped [--year 2026 \| --all]` | summary of your failed commands |
| `jbg config` | create or show `~/.config/jbg/config.json` |
| `jbg doctor` | check the setup |
| `jbg rules` | list the built-in rules |

Keys in the picker: `↑/↓` or `j/k` or `1-9` to choose, `enter` to run, `esc`/`q`/`ctrl-c` to cancel.

## Configuration

Environment variables override `~/.config/jbg/config.json`.

| env | default | |
|---|---|---|
| `JBG_HINT` | off | `1` prints a one-line hint under every failed command, no typing needed |
| `JBG_AI` | on | `0` disables AI completely |
| `JBG_AI_PROVIDER` | `openai` | `openai` (any OpenAI-compatible API), `anthropic`, `ollama` |
| `JBG_AI_KEY` | | falls back to `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` |
| `JBG_AI_MODEL` | per provider | e.g. `llama-3.1-8b-instant` on Groq |
| `JBG_AI_URL` | | e.g. `https://api.groq.com/openai/v1/chat/completions` |
| `JBG_RERUN` | `safe` | re-run the failed command to read its error: `never`, `safe`, `always` |
| `JBG_STATS` | on | `0` stops recording history for `wrapped` |

Free and private option: install [Ollama](https://ollama.com), run `ollama pull qwen2.5-coder:3b`, and set `JBG_AI_PROVIDER=ollama`.

**Privacy:** nothing leaves your machine unless the AI is configured *and* rules found nothing (or you passed `--ai`). Even then, keys, tokens, passwords and private keys are redacted from the command and output first. History stays local in `~/.local/share/jbg/history.jsonl`.

## How it works

1. A shell hook gives `jbg` your last command and whether it failed.
2. If it is safe to do so, the command is run again to read its error message.
3. Fixes are looked up in memory first, then in the rules, then (if set up) with AI.
4. You pick one, and it runs in your current shell, so fixes like `cd src` work.

## Development

```sh
pnpm install
pnpm test          # vitest
pnpm run typecheck
pnpm run build    # → dist/cli.js
```

Adding a rule means writing one function in `src/rules/` that returns fixes (or `[]`), adding it to `src/rules/index.ts`, and adding a test to `test/rules.test.ts`.
