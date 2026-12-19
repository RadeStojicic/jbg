/**
 * Shell integration. Each script:
 *  1. records the last command line and its exit code after it runs
 *     (so `jbg` never has to guess from history),
 *  2. optionally prints a one-line hint when a command fails (JBG_HINT=1),
 *  3. defines the `<name>` function that asks the CLI for a fix and evals it
 *     in the current shell, so `cd`, exports and aliases behave normally.
 */
export type ShellName = "zsh" | "bash" | "fish" | "powershell";

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export function initScript(shell: ShellName, name = "jbg"): string {
  if (!NAME_RE.test(name)) throw new Error(`Invalid alias name: ${name}`);
  switch (shell) {
    case "zsh":
      return zsh(name);
    case "bash":
      return bash(name);
    case "fish":
      return fish(name);
    case "powershell":
      return powershell(name);
  }
}

const zsh = (name: string) => `# jbg — zsh integration
_jbg_preexec() { _jbg_pending="$1"; }
_jbg_precmd() {
  local ec=$?
  if [[ -n $_jbg_pending ]]; then
    case "\${_jbg_pending%% *}" in
      ${name}|jbg) ;;
      *)
        _jbg_last_cmd=$_jbg_pending
        _jbg_last_exit=$ec
        if [[ -n $JBG_HINT && $ec -ne 0 && $ec -ne 130 ]]; then
          command jbg _hint --shell zsh --exit "$ec" -- "$_jbg_last_cmd"
        fi
        ;;
    esac
    _jbg_pending=""
  fi
}
autoload -Uz add-zsh-hook
add-zsh-hook preexec _jbg_preexec
# Run first so we see the real exit code before other prompt hooks change it.
precmd_functions=(_jbg_precmd \${precmd_functions:#_jbg_precmd})

${name}() {
  case "$1" in init|wrapped|config|doctor|rules|help|-h|--help|-v|--version) command jbg "$@"; return $? ;; esac
  local fixed
  fixed=$(JBG_SHELL_NAMES="\${(k)aliases} \${(k)functions}" command jbg _fix --shell zsh --exit "\${_jbg_last_exit:-1}" "$@" -- "$_jbg_last_cmd") || return $?
  [[ -z $fixed ]] && return 1
  print -s -- "$fixed"
  eval "$fixed"
  _jbg_last_exit=$?
  _jbg_last_cmd=$fixed
  return $_jbg_last_exit
}
`;

const bash = (name: string) => `# jbg — bash integration
_jbg_prompt() {
  local ec=$? h
  h=$(HISTTIMEFORMAT= builtin history 1)
  if [[ $h =~ ^[[:space:]]*([0-9]+)[*[:space:]]+(.*)$ ]]; then
    local num=\${BASH_REMATCH[1]} cmd=\${BASH_REMATCH[2]}
    if [[ $num != "$_jbg_histnum" ]]; then
      _jbg_histnum=$num
      case "\${cmd%% *}" in
        ${name}|jbg) ;;
        *)
          _jbg_last_cmd=$cmd
          _jbg_last_exit=$ec
          if [[ -n $JBG_HINT && $ec -ne 0 && $ec -ne 130 ]]; then
            command jbg _hint --shell bash --exit "$ec" -- "$cmd"
          fi
          ;;
      esac
    fi
  fi
  return $ec
}
if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
  PROMPT_COMMAND=(_jbg_prompt "\${PROMPT_COMMAND[@]}")
elif [[ $PROMPT_COMMAND != *_jbg_prompt* ]]; then
  PROMPT_COMMAND="_jbg_prompt\${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
fi

${name}() {
  case "$1" in init|wrapped|config|doctor|rules|help|-h|--help|-v|--version) command jbg "$@"; return $? ;; esac
  local fixed
  fixed=$(JBG_SHELL_NAMES="$(compgen -a | tr '\\n' ' ') $(compgen -A function | tr '\\n' ' ')" command jbg _fix --shell bash --exit "\${_jbg_last_exit:-1}" "$@" -- "$_jbg_last_cmd") || return $?
  [[ -z $fixed ]] && return 1
  history -s -- "$fixed"
  eval "$fixed"
  _jbg_last_exit=$?
  _jbg_last_cmd=$fixed
  return $_jbg_last_exit
}
`;

const fish = (name: string) => `# jbg — fish integration
function __jbg_postexec --on-event fish_postexec
    set -l ec $status
    set -l first (string split -f1 ' ' -- $argv[1])
    if test -z "$argv[1]"; or contains -- "$first" ${name} jbg
        return
    end
    set -g __jbg_last_cmd $argv[1]
    set -g __jbg_last_exit $ec
    if set -q JBG_HINT; and test $ec -ne 0 -a $ec -ne 130
        command jbg _hint --shell fish --exit $ec -- $argv[1]
    end
end

function ${name} --description 'Fix the last failed command'
    if contains -- "$argv[1]" init wrapped config doctor rules help -h --help -v --version
        command jbg $argv
        return $status
    end
    set -q __jbg_last_exit; or set -g __jbg_last_exit 1
    set -lx JBG_SHELL_NAMES (string join ' ' (functions -n) (abbr --list))
    set -l fixed (command jbg _fix --shell fish --exit $__jbg_last_exit $argv -- "$__jbg_last_cmd")
    or return $status
    test -z "$fixed"; and return 1
    builtin history append -- "$fixed" 2>/dev/null
    eval $fixed
    set -g __jbg_last_exit $status
    set -g __jbg_last_cmd "$fixed"
    return $__jbg_last_exit
end
`;

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * PowerShell keeps its own history and error list, so no prompt hook is needed.
 * The command travels in an env var and the fix comes back as base64, because
 * PowerShell 5.1 mangles embedded quotes and non-ASCII text on the way.
 */
const powershell = (name: string) => `# jbg - PowerShell integration
function global:${name} {
  $node = ${psQuote(process.execPath)}
  $cli = ${psQuote(process.argv[1] ?? "")}
  if ("$($args[0])" -in 'init','wrapped','config','doctor','rules','help','-h','--help','-v','--version') { & $node $cli @args; return }
  $last = Get-History | Where-Object { $_.CommandLine -notmatch '^\\s*(${name}|jbg)(\\s|$)' } | Select-Object -Last 1
  $code = 1
  if ($last -and ($Error | Where-Object { $_.InvocationInfo.HistoryId -eq $last.Id -and $_.CategoryInfo.Reason -eq 'CommandNotFoundException' })) { $code = 127 }
  $names = @(Get-Alias | ForEach-Object Name) + @(Get-Command -ListImported -CommandType Function,Cmdlet | ForEach-Object Name)
  $env:JBG_LAST_CMD = "$($last.CommandLine)"
  $env:JBG_SHELL_NAMES = ($names | Where-Object { $_ -match '^[\\w-]+$' }) -join ' '
  try { $out = & $node $cli _fix --shell powershell --exit $code --b64 @args }
  finally { Remove-Item Env:JBG_LAST_CMD, Env:JBG_SHELL_NAMES -ErrorAction SilentlyContinue }
  if (-not $out) { return }
  $fixed = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("$out"))
  $now = Get-Date
  [pscustomobject]@{ CommandLine = $fixed; ExecutionStatus = 'Completed'; StartExecutionTime = $now; EndExecutionTime = $now } | Add-History
  if ('Microsoft.PowerShell.PSConsoleReadLine' -as [type]) { [Microsoft.PowerShell.PSConsoleReadLine]::AddToHistory($fixed) }
  Invoke-Expression $fixed
}
`;
