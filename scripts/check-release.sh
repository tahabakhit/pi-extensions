#!/bin/sh
# Scan the selected index and candidates. Keep history, commit messages and
# blobs local: Gitleaks gets their bytes, not a remote scanner.
set -eu
cd "$(dirname "$0")/.."
command -v gitleaks >/dev/null || { echo 'Gitleaks required' >&2; exit 1; }
test "$(git rev-parse --is-shallow-repository)" = false || { echo 'Full history required' >&2; exit 1; }
umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git diff --cached --check
gitleaks git --staged --no-banner --redact
gitleaks git --log-opts='--all --full-history -m' --redact --no-banner
git log --all --format=%B > "$tmp/messages"
gitleaks stdin --redact --no-banner < "$tmp/messages"
git rev-list --objects --all --no-object-names > "$tmp/objects"
git cat-file --batch-check='%(objecttype) %(objectname)' < "$tmp/objects" > "$tmp/types"
awk '$1 == "blob" {print $2}' "$tmp/types" > "$tmp/blobs"
git cat-file --batch < "$tmp/blobs" > "$tmp/content"
gitleaks stdin --redact --no-banner < "$tmp/content"
git checkout-index --prefix="$tmp/source/" -a
gitleaks dir --max-archive-depth 4 --redact --no-banner "$tmp/source"
(cd "$tmp/source" && node scripts/pack.mjs "$tmp/artifacts")
for file in "$tmp"/artifacts/*.tgz; do
  dest=$(mktemp -d "$tmp/tar.XXXXXXXX")
  tar -xzf "$file" -C "$dest"
  gitleaks dir --redact --no-banner "$dest"
  if LC_ALL=C grep -rFql -e "$tmp/" -e "$HOME/" "$dest"; then
    echo "Build path in $(basename "$file")" >&2
    exit 1
  fi
done
cat "$tmp/artifacts/SHA256SUMS"
echo "Local scan passed. Review identity, provenance, rights and approvals separately."
