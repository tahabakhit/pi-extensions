# Release Pi extensions

## Git distribution

Pi installs from [tahabakhit/pi-packages](https://github.com/tahabakhit/pi-packages).
The root manifest lists the extension entry points; each workspace remains
independently packable. Keep the root private to npm. There is no installer
script or automatic publication from another repository.

1. Start from the public branch in a separate checkout. Compare both trees,
   including public-only changes. Transfer reviewed files, never private Git
   history, local settings, transcripts or credentials. Inspect removals,
   licensing, package entry points and install scripts.
2. Run the checks below. The Git test uses a local repository in a temporary
   home and file-only Git transport. It verifies the README profile, Roam
   isolation, workflow filters, empty selection and removal on a real Pi CLI.
3. Scan the staged public diff, review the commit identity and sign off on
   the exact public diff before pushing. Check CI, then repeat the
   [install](../README.md#install-from-github) in a fresh profile against
   the public commit. Only then migrate existing installations.

## Checks

Use Node 24 with npm, a full checkout, Gitleaks and the prerequisites in
the [README](../README.md). The workspace root and Roam server plugin are
not npm release targets. Review each changed package's version, changelog
if present, license, dependencies, and files before committing.

```sh
npm ci --ignore-scripts --no-audit --no-fund
sh tests/offline.sh
node test/workflow-smoke.mjs node_modules/@earendil-works/pi-coding-agent
sh scripts/check-release.sh
```

The scanner reads the Git index, history and unpacked archives. Run it
after staging and again on the final commit. Never make a private development
repository public as a shortcut: export only reviewed source into a clean
public history. Check the release commit and CI before publishing.

## Optional npm archives

From a clean release checkout:

```sh
out="$(mktemp -d)/packages"
node scripts/pack.mjs "$out"
sh tests/consumer.sh "$out"
archive="$out/tahabakhit-pi-ui-0.1.0.tgz"
tar -tzf "$archive"
(cd "$out" && shasum -a 256 -c SHA256SUMS)
```

Use the filename emitted by the packer. The consumer check verifies hashes,
loads each archive through an isolated Pi CLI and checks registered commands.

### Publish only the reviewed archive

```sh
npm whoami
npm publish "$archive" --ignore-scripts --access public --dry-run
npm publish "$archive" --ignore-scripts --access public
npm view @tahabakhit/pi-ui@0.1.0 dist.integrity
```

Match the registry integrity to the reviewed archive. On a timeout, check
the version before retrying. npm versions cannot be reused. Verify installation
in a fresh Pi profile before updating users. For a faulty release, deprecate
the affected version and publish a corrected version.
