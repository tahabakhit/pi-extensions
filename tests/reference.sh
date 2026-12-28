#!/bin/sh
set -eu
u=${1:?Pass an absolute path to the @narumitw package directory}
case "$u" in /*) ;; *) echo 'Expected absolute reference directory' >&2; exit 2;; esac
cd "$(dirname "$0")/.."
for pkg in btw progress plan-mode goal codex-compact stamp starship; do
  jq -r '[.name,.version] | @tsv' "$u/pi-$pkg/package.json"
done
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
run(){ env -i PATH="$PATH" HOME="$tmp" PI_OFFLINE=1 "$@"; }
run BTW_COMPARISON_PACKAGE="$u/pi-btw" node --test --test-name-pattern=compatibility packages/pi-flow/btw/test/host.test.mjs
run PROGRESS_COMPARE_PATH="$u/pi-progress" node --test packages/pi-flow/goal/test/progress.test.mjs
run PLAN_REFERENCE="$u/pi-plan-mode" node --test packages/pi-flow/plan/host.test.mjs
run GOAL_COMPARE_PATH="$u/pi-goal" node --test --test-name-pattern='shared workload' packages/pi-flow/goal/test/host.test.mjs
run COMPACT_REFERENCE="$u/pi-codex-compact" node --test packages/pi-openai-responses/compact/test/host.test.mjs
run python3 tests/ui-pty.py "$u/pi-stamp" "$u/pi-starship"
