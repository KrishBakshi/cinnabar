#!/usr/bin/env bash
# Claude Code PreToolUse hook (Bash). A pull request is merged by the user, not by an agent:
# anything that would merge one from the command line asks first, and merging or force-pushing
# main/master is denied. Reads the hook JSON on stdin; prints a decision, or nothing to allow.
set -euo pipefail

cmd=$(python3 -c 'import json,sys; print((json.load(sys.stdin).get("tool_input") or {}).get("command") or "")' | tr '\n' ' ' | sed 's/[[:space:]]\+/ /g')

decide() { # $1 = ask|deny, $2 = reason
  python3 -c 'import json,sys; print(json.dumps({"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":sys.argv[1],"permissionDecisionReason":sys.argv[2]}}))' "$1" "$2"
  exit 0
}
has() { printf '%s' "$cmd" | grep -Eqi -- "$1"; }

# Start of a command, so "echo gh pr merge" in a quoted note still matches (over-asking is the safe side).
SEP='(^|[^[:alnum:]_./-])'

# 1. gh pr merge, with any flags or -R/--repo between the words ("gh -R o/r pr merge", "gh pr merge 2 --auto").
if has "${SEP}gh[[:space:]]+([^;&|]*[[:space:]])?pr[[:space:]]+([^;&|]*[[:space:]])?merge\b"; then
  decide ask "Merging a pull request needs your consent. You normally merge after review; approve only if you asked for this merge."
fi

# 2. Merging through the API: REST /pulls/N/merge, GraphQL mergePullRequest, auto-merge, merge queue.
if has "${SEP}gh[[:space:]]+api\b" && has '(/merge\b|mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|merge_method|auto_merge)'; then
  decide ask "This GitHub API call would merge a pull request. Approve only if you asked for the merge."
fi
if has '(curl|wget|http|xh)[^;&|]*api\.github\.com[^;&|]*/merge\b'; then
  decide ask "This request would merge a pull request through the GitHub API. Approve only if you asked for the merge."
fi

# 3. Hiding a merge behind an alias or extension.
if has "${SEP}gh[[:space:]]+(alias|extension)[[:space:]]+(set|install|import)\b"; then
  decide ask "gh aliases and extensions can wrap a merge. Approve only if you asked for this."
fi

# 4. Landing code on main without a PR: pushing to main/master in any refspec form, or forcing.
if has "${SEP}git[[:space:]]+push\b" && has '(^|[[:space:]:/+])(main|master)([[:space:]]|$)'; then
  decide deny "Blocked: do not push to main/master. Push a feature branch and let the user merge the PR."
fi

exit 0
