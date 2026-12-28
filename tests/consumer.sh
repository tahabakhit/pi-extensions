#!/bin/sh
# No registry, global npm install, API credentials or shared agent resources.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
dist=${1:-"$tmp/dist"}
if [ "$#" = 0 ]; then node scripts/pack.mjs "$dist"; fi
dist=$(cd "$dist" && pwd)
root=$PWD
pi=$root/node_modules/.bin/pi
export HOME="$tmp/home" PI_OFFLINE=1 npm_config_cache="$tmp/cache"
unset PI_CODING_AGENT_DIR
mkdir -p "$HOME"
(cd "$dist" && shasum -a 256 -c SHA256SUMS)
for archive in "$dist"/*.tgz; do
  consumer=$(mktemp -d "$tmp/consumer.XXXXXXXX")
  cd "$consumer"
  echo '{"private":true}' > package.json
  npm install --offline --legacy-peer-deps --ignore-scripts --no-audit --no-fund "$archive" >/dev/null
  set -- "$consumer"/node_modules/@tahabakhit/pi-*
  test "$#" -eq 1
  package=$1
  test -f "$package/package.json"
  test -f "$package/README.md"
  # Exercise the same packaged path users would pass to the unmodified CLI.
  echo '{"type":"get_commands"}' |
    env -i HOME="$HOME" PATH="$PATH" PI_OFFLINE=1 "$pi" --mode rpc --offline --no-mcp --no-session \
      --no-extensions -e "$package" > replies.jsonl 2> diagnostics
  if grep -Ei 'failed to load|extension error|cannot find|syntaxerror' diagnostics; then exit 1; fi
  case "${package##*/}" in
    pi-rex) command=rex ;;
    pi-ui) command='' ;;
    pi-roam-agents)
      command=agents
      jq -e '.pi.extensions == ["./src/index.js"]' "$package/package.json" >/dev/null
      jq -e '.name == "tahabakhit.workers"' "$package/server/plugin.json" >/dev/null
      for file in package.json plugin.json plugin.ts server.ts tsconfig.json README.md; do
        cmp "$package/server/$file" "$root/packages/pi-roam-agents/server/$file"
      done
      ;;
    pi-instructions) command='mode snippets' ;;
    pi-flow) command='btw flow goal plan progress' ;;
    pi-openai-responses) command='codex-compact openai persistent' ;;
    *) command=${package##*/pi-} ;;
  esac
  jq -es --arg name "$command" '
    map(select(.type == "response" and .command == "get_commands")) |
    length == 1 and .[0].success and
      ((.[0].data.commands | map(.name) | sort) == ($name | split(" ")))
  ' replies.jsonl >/dev/null
  echo "Verified standalone ${package##*/}"
done
