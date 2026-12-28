# Release Pi extensions

## Distribution

Develop directly in [tahabakhit/pi-extensions](https://github.com/tahabakhit/pi-extensions).
Publish the six workspaces independently. The root manifest is for Git
profiles and remains private to npm. Roam's server ships inside
`@tahabakhit/pi-roam-agents`; it is not a seventh package.

1. Branch from public `main` and review the diff, including licenses,
   package entry points and install scripts. Keep local settings, transcripts,
   credentials and private Git history out of the repository.
2. Run the checks below. The Git test uses a temporary home and a file-only
   Git remote. It checks the README profile, Roam isolation, workflow filters,
   empty selection and removal with a real Pi CLI.
3. Scan the staged diff before committing. Verify the commit identity and
   open a pull request. After CI and merge, repeat the
   [install](../README.md#install-from-github) in a fresh profile.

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
after staging and again on the final commit.

## Build npm archives

From a clean release checkout:

```sh
out="$(mktemp -d)/packages"
node scripts/pack.mjs "$out"
sh tests/consumer.sh "$out"
version="$(jq -r .version packages/pi-ui/package.json)"
archive="$out/tahabakhit-pi-ui-$version.tgz"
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
npm view "@tahabakhit/pi-ui@$version" dist.integrity
```

Match the registry integrity to the reviewed archive. On a timeout, check
the version before retrying. npm versions cannot be reused. Verify installation
in a fresh Pi profile before updating users. For a faulty release, deprecate
the affected version and publish a corrected version.
