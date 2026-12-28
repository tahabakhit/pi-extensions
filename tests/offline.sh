#!/bin/sh
# Run the portable test suite with the installed development SDK, no login
# or registry. The image smoke test runs separately.
set -eu
cd "$(dirname "$0")/.."
if [ ! -x node_modules/.bin/pi ]; then
  echo 'Install the locked development dependencies with npm ci --ignore-scripts first.' >&2
  exit 1
fi
sandbox=$(mktemp -d)
trap 'rm -rf "$sandbox"' EXIT
mkdir -p "$sandbox/home"
# Keep test binaries and npm output out of the source tree. Pass no inherited
# provider credentials, global extension paths or reference-package overrides.
env -i HOME="$sandbox/home" PATH="$PATH" TMPDIR="$sandbox" \
  PI_OFFLINE=1 npm_config_offline=true npm_config_update_notifier=false npm_config_audit=false npm_config_fund=false \
  sh -eu <<'CHECKS'
npm run check
python3 tests/ui-pty.py
python3 tests/rex-pty.py
sh tests/consumer.sh
echo 'Offline portable checks passed.'
CHECKS
