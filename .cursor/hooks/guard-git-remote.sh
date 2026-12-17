#!/usr/bin/env bash
# Gate git push / force-push / push-to-main (and accidental gh pr merge) so agents
# cannot publish code without explicit user approval. You merge PRs in the UI.
set -euo pipefail

input=$(cat)
command=$(printf '%s' "$input" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("command") or "")')

# Normalize for matching (collapse whitespace).
cmd=$(printf '%s' "$command" | tr '\n' ' ' | sed 's/[[:space:]]\+/ /g')

deny() {
  local msg=$1
  python3 -c 'import json,sys; print(json.dumps({"permission":"deny","user_message":sys.argv[1],"agent_message":sys.argv[1]}))' "$msg"
  exit 0
}

ask() {
  local msg=$1
  python3 -c 'import json,sys; print(json.dumps({"permission":"ask","user_message":sys.argv[1],"agent_message":sys.argv[1]}))' "$msg"
  exit 0
}

allow() {
  echo '{ "permission": "allow" }'
  exit 0
}

# Force-push to main/master: never without a hard stop.
if printf '%s' "$cmd" | grep -Eqi '(^|[;&|[:space:]])git[[:space:]]+push[[:space:]].*(--force|--force-with-lease|-f)([[:space:]]|$)' \
  && printf '%s' "$cmd" | grep -Eqi '(^|[[:space:]/])(origin[[:space:]]+)?(main|master)([[:space:]]|$|:)' ; then
  deny "Blocked: force-push to main/master is not allowed. Use a feature branch and a PR."
fi

# Direct push of main/master to origin.
if printf '%s' "$cmd" | grep -Eqi '(^|[;&|[:space:]])git[[:space:]]+push[[:space:]].*\borigin[[:space:]]+(main|master)\b' ; then
  deny "Blocked: do not push main/master directly. Push a feature branch and open a PR."
fi

# Any git push: require user consent (dirty tree, wrong branch, or missing PR body are common agent mistakes).
if printf '%s' "$cmd" | grep -Eqi '(^|[;&|[:space:]])git[[:space:]]+push\b' ; then
  ask "Confirm git push: check the branch name, that only intended commits are included, and that a PR will get a change-type description (Settings UX, badge UI, tooling, etc.)."
fi

# Merging a PR from the agent also needs consent.
if printf '%s' "$cmd" | grep -Eqi '(^|[^[:alnum:]_./-])gh[[:space:]]+([^;&|]*[[:space:]])?pr[[:space:]]+([^;&|]*[[:space:]])?merge\b' \
  || { printf '%s' "$cmd" | grep -Eqi '(^|[^[:alnum:]_./-])gh[[:space:]]+api\b' \
       && printf '%s' "$cmd" | grep -Eqi '(/merge\b|mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|merge_method|auto_merge)'; } ; then
  ask "Confirm merging this pull request. Prefer you merge after review unless you explicitly asked the agent to merge."
fi

# Creating a PR: ask so the description (change type) is reviewed.
if printf '%s' "$cmd" | grep -Eqi '(^|[;&|[:space:]])gh[[:space:]]+pr[[:space:]]+create\b' ; then
  ask "Confirm opening this PR. The body must name the change type (e.g. Settings UX, badge/tab UI, Prettier) and what changed."
fi

allow
