# Release Pi extensions

## Distribution

Develop directly in [tahabakhit/pi-extensions](https://github.com/tahabakhit/pi-extensions).
Release each of the six workspaces independently. The root manifest is for Git
profiles and remains private to npm. Roam's server ships inside
`@tahabakhit/pi-roam-agents`; it is not a seventh package.

1. Branch from public `main` and review the diff, including licenses,
   package entry points and install scripts. Keep local settings, transcripts,
   credentials and private Git history out of the repository.
2. To release a package, increase its stable `x.y.z` version in the workspace
   manifest, update its changelog if present, and refresh the lockfile with
   `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`.
   Leave other versions unchanged. No version bump means no publish.
3. Run the checks below, scan the staged diff and verify the commit identity.
   Open a pull request and inspect the release plan in the `secrets` job.
   **Merging a version bump authorizes a public npm release.** Direct pushes
   to `main` have the same effect. Review workflow changes accordingly.
4. After the main-branch run, check the publish log and npm provenance.
   Test the [npm install](../README.md#install-from-npm) in a fresh profile.

## Trusted publishing

[Extensions](../.github/workflows/extensions.yml) scans the checkout and
archives and tests both supported Pi versions. Pull requests cannot run
the publish job. On a push to `main` with version increases, that job
rebuilds from the same commit without installing dependencies. It checks
the release plan and SHA-512 digests against the scan job before publishing
the tarballs with provenance. It checks registry integrity and `latest`
after each write. Installations remain unpinned.

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
once per package, not per release. In GitHub, restrict the `npm` deployment
environment to the `main` branch. On npm authorize only GitHub Actions,
repository `tahabakhit/pi-extensions`, workflow `extensions.yml`, environment
`npm`, permission to publish directly. Keep account 2FA enabled. No npm
token belongs in GitHub. For example, using [npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust/)
with npm 11.15 or newer as a package maintainer:

```sh
npm trust github @tahabakhit/pi-ui --repo=tahabakhit/pi-extensions \
  --file=extensions.yml --environment=npm --allow-publish
```

The allowlist in [scripts/release.mjs](../scripts/release.mjs) covers existing
packages only. A new workspace requires a separate first publication,
trust relationship and allowlist review. To stop automatic publication,
disable the workflow or revoke the corresponding trusted publisher on npm.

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

### Preview and recovery

Use the SHA before the change as the base. The plan reads that Git tree
and the current manifests and archives. It does not contact npm.

```sh
node scripts/release.mjs plan "$(git merge-base HEAD origin/main)" "$out"
npm view "@tahabakhit/pi-ui@$version" dist.integrity
```

If a publish fails or times out, inspect the registry first. Rerun the failed
job on the same commit after fixing access or connectivity. Identical releases
are skipped. If a version has different bytes or a newer release superseded
it, stop and investigate. npm versions cannot be reused. For a faulty release,
deprecate the affected version and publish a corrected version.
