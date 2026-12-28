# Validate and roll out Rex for Pi

The [user guide](../README.md) covers commands and recovery. The
[architecture notes](architecture.md) explain what the adapter checks.
A successful test of the package is not approval to change a live profile,
send source to a provider or publish an archive.

## What is ready

| Use | Evidence and limit |
| --- | --- |
| One-session preview | Start with diagnostics, panes and file viewing. The extension is opt-in; quitting the trial does not change registrations. |
| Managed reviews | Disposable Rex sessions exercised Pi, Claude Code Opus, Hax and OpenCode. Providers were local fixtures, not real accounts. |
| Proposals | Pi only. Synthetic tests verified the generated diff, refusals and no checkout changes. There is no apply command. |
| Everyday replacement of another extension | Not verified. Check an attached client and the intended provider first. Do not remove the previous setup as part of a source merge. |
| Other harnesses | Paused. Codex and FreeHand are blocked. Plain Claude, dsh and jcode are prompt-based, not verified workers. No extra adapters are needed for this scope. |

The tested baseline is the Pi Node CLI 1.11.0 and 1.12.0, Rex
1.1.0-snapshot.3930 (API 75), Claude Code 2.1.355 and 2.1.358, Hax 0.8.0
and OpenCode 2.5.1. The package peer range is not a promise that other
versions can launch managed workers. A different CLI or transcript format
needs a new compatibility check. The proposal probe used Git 2.98.0.

## Local checks without provider credentials

Run commands from the repository root. Use Node 24 to match
[CI](../../../.github/workflows/extensions.yml), plus Git, npm, Python 3,
jq, tar and shasum. The focused checks need no configured Pi account:

```sh
node --test packages/pi-rex/test/*.test.mjs
npm_config_offline=true node --test --test-name-pattern='pi-rex archive' test/package.test.mjs
python3 tests/rex-worktrees.py
```

The archive test unpacks the tarball, checks the exact public file list and
runs the package tests outside the checkout. The worktree probe demonstrates
why a separate directory alone cannot enforce which files may change.

For a full source check, use a disposable development checkout. The dependency
setup below uses the registry and changes that checkout's `node_modules`,
not Pi registrations. Skip it if the locked dependencies are already present.

```sh
npm ci --ignore-scripts --no-audit --no-fund
sh tests/offline.sh
env -u REX_BLOCK -u REX_SESSION node test/workflow-smoke.mjs node_modules/@earendil-works/pi-coding-agent
```

Repeat with the other Pi version using the CI matrix. The offline suite
runs the workspace and archive tests, PTY checks and isolated package
consumer tests. The separate RPC smoke checks the extension alongside
the other packages. Neither replaces the following opt-in Rex tests.

## Disposable Rex fixtures

Use a supported Pi CLI, not a shell wrapper. By default these tests use
`node_modules/.bin/pi`. Set `PI_TEST_CLI` to an absolute CLI path to select
another installation. The fixtures create temporary homes and synthetic
Git repositories, not worktrees in the project under review.

```sh
export PI_TEST_CLI="$PWD/node_modules/.bin/pi"
python3 tests/rex-pty.py
python3 tests/rex-live.py
python3 tests/rex-codemode.py
python3 tests/rex-proposal.py
```

The first needs a PTY but not Rex. The other three start isolated Rex
servers with temporary Unix sockets and no attached app. Expect the following:

| Fixture | Required outcome |
| --- | --- |
| [PTY](../../../tests/rex-pty.py) | Clean instructions, appropriate read tools, a long Unicode answer and detection of a second user turn. |
| [Live Pi](../../../tests/rex-live.py) | Complete answer, preserved focus, only the confirmed block closed; one recovery after reload without ownership. |
| [Codemode](../../../tests/rex-codemode.py) | Distinct parallel answers and receipts, refusal at capacity, confirmed interrupt disconnects the request without closure. |
| [Proposal](../../../tests/rex-proposal.py) | Valid diff without edits; reject extra paths, drift before launch, during the turn and at finish. Reload cannot recover proposal authority. |

Optional adapter tests need Linux, Bubblewrap with a usable network namespace,
merged `/usr` and the named native binaries already available. Do not run a
third-party fixture outside its [isolation wrapper](../../../tests/rex-sandbox.py)
or pass it real credentials. To check both Claude versions, select each
existing executable as `claude` on PATH in a separate run.

```sh
python3 tests/rex-claude.py
python3 tests/rex-hax.py
python3 tests/rex-opencode.py
python3 tests/rex-interrupt.py
```

Expect blocked Claude trust prompts to send no review request, filtered or
partial replies to produce no receipt, and an unavailable OpenCode model to
open no pane. The interruption test can also take `claude`, `hax` or
`opencode` as an argument. It checks the review HTTP connection, not just a
successful Rex command. A client disconnect does not prove that billing stopped.

[Codex](../../../tests/rex-codex.py) and [FreeHand](../../../tests/rex-freehand.py)
are negative probes, not support checks. Run them only when reassessing those
adapters. A reproduced isolation failure is a reason to keep the route disabled.

## Before committing and merging

1. Compare the feature branch with the current default branch. Preserve
   upstream prompt migrations and coverage for both user templates and
   `/rex review`. Re-run the checks on the combined source.
2. Inspect tracked **and untracked** files. Include the new modules, tests
   and source documentation. Exclude test homes, transcripts, archives,
   credentials and machine paths. Review the staged diff and scan it using
   `git diff --cached --check` and `gitleaks git --staged --redact`.
3. Commit and push the feature branch only with approval. Inspect the PR
   diff, tests on both Pi versions and the secret scan. A cancelled or
   unstarted CI job is not a pass. Resolve failures before merging, or agree
   explicitly on an alternative validation process if the runner is unavailable.
4. A source merge is not a local installation or npm release. For publication
   separately check repository URLs, package version, changelog, provenance
   and [release scans](../../../docs/releasing.md). Do not publish a development
   archive or make the development repository public to distribute it.

## Before daily use

These checks require a person at an attached Rex app. Use a disposable
session and a harmless project. Record versions and outcomes, not raw
prompts, credentials or transcripts.

1. **No model needed:** follow the [one-session trial](../README.md#try-it-without-installing).
   Check location, focus, browser selection and cancellation of an outside
   path. Confirm `/rex workspace explore` opens exactly two blocks. Close
   those test blocks in Rex. Try `/rex run printf rex-ok` and verify exit 0.
2. **Only with explicit provider and quota approval:** use a tiny, non-secret
   staged diff. Confirm the displayed provider/model and the account on the
   Rex server. Check native trust and policy prompts. Never accept a trust
   prompt merely to complete this test. Verify the complete answer on the
   original conversation branch and confirm only that worker closes.
3. **Control changes:** on separate approved trials, cancel a launch, hand
   off before typing, and test a focus or owner change during confirmation.
   An ambiguous or user-controlled pane must not receive an automated paste,
   interrupt or close. Check for false takeover signals from an attached
   client. If anything is uncertain, stop and inspect the pane manually.
4. **Recovery:** reload during a staged review. Verify explicit collection
   records at most one answer and does not restore control. A proposal
   must stay unmonitored. Inspect surviving panes before launching again.
5. **Cutover:** inventory `pi list`, custom prompts and local package paths.
   Back up the matching settings and source revision. If a checkout supplies
   live packages, do not update it across a removed package until its
   registration has a migration plan. Keep headless Roam separate. Test
   the new registration in a fresh session before retiring an old workflow.

For rollback, hand off active work, inspect open panes and restore the
matching registration and source version. A one-off `-e` trial needs only
a restart. Closing or uninstalling the extension does not erase provider
history or stop commands already running in Rex.
