import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chooseProposal, overlaps, proposalDiff, proposalSnapshot } from '../src/proposal.js';
import { reviewSpec } from '../src/review-files.js';

async function fixture(t, format = 'sha1') {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'rex-fixture-')));
  t.after(() => rm(base, { recursive: true, force: true }));
  const cwd = join(base, 'parent'), root = join(base, 'linked tree');
  const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: base, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  await mkdir(join(cwd, 'src'), { recursive: true });
  git(cwd, 'init', '--template=', '--object-format=' + format, '-qb', 'main');
  await writeFile(join(cwd, 'src/a'), 'start\n世界\n');
  await writeFile(join(cwd, 'b'), 'second\n', { mode: 0o755 });
  await writeFile(join(cwd, 'other'), 'unapproved');
  await writeFile(join(cwd, 'binary'), Buffer.of(0, 1));
  await writeFile(join(cwd, 'invalid'), Buffer.of(0xff));
  await symlink('other', join(cwd, 'link'));
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'base');
  git(cwd, 'worktree', 'add', '-q', '--detach', root, 'HEAD');
  const ui = { select: async () => root, input: async () => 'Update the greeting.' };
  const choose = arg => chooseProposal({ cwd, ui }, arg, new AbortController().signal);
  return { base, cwd, root, git, ui, choose, snapshot: async paths => proposalSnapshot(cwd, await choose(paths)) };
}

test('proposals use only the approved committed blobs, no model tools or checkout writes', async t => {
  for (const format of ['sha1', 'sha256']) {
    const { cwd, root, git, choose } = await fixture(t, format);
    await writeFile(join(cwd, 'src/a'), 'parent-only');
    const proposal = await choose('src/a b');
    const index = git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim();
    const original = await readFile(index);
    const inputs = await proposalSnapshot(cwd, proposal);
    assert.deepEqual(JSON.parse(inputs.patch), { task: proposal.task, files: [
      { path: 'src/a', content: 'start\n世界\n' }, { path: 'b', content: 'second\n' },
    ] });
    const spec = reviewSpec({ id: 'fixture', harness: 'pi', proposal, cwd, provider: 'mock', model: 'model' },
      { agent: '/private/agent', cli: '/fixture/pi' }, inputs.patch);
    const options = spec.layout.block.options;
    assert.equal(options.cwd, spec.directory);
    assert.ok(options.command.includes('--no-tools'));
    assert.doesNotMatch(JSON.stringify(spec.layout), /世界|Update the greeting|parent-only|unapproved/);
    const answer = JSON.stringify([['b', 'second change\n'], ['src/a', 'start\nHello\n']]);
    const patch = await proposalDiff(inputs, answer);
    assert.match(patch, /diff --git a\/src\/a b\/src\/a/);
    assert.match(patch, /-世界\n\+Hello/);
    assert.match(patch, /100755\n--- a\/b/);
    assert.deepEqual(await readFile(index), original);
    assert.equal(git(root, 'status', '--porcelain'), '');
    assert.equal(await readFile(join(cwd, 'src/a'), 'utf8'), 'parent-only');
    assert.equal(inputs.head.length, format === 'sha256' ? 64 : 40);
  }
});

test('strict replacement format rejects out-of-scope, duplicate, malformed, oversized or unsafe output', async t => {
  const { snapshot } = await fixture(t);
  const input = await snapshot('src/a b');
  for (const changes of [null, {}, [], [['src/a']], [['b', 'x', 'mode']], [['b', null]], [['b', 'second\n']],
    [['b', 'x'], ['other', 'x']], [['b', 'x'], ['b', 'y']], [['../b', 'x']], [['./b', 'x']],
    [['b', '\0']], [['b', '\x1b[31m']], [['b', '\u202e']], [['b', '\ud800']], [['b', 'x'.repeat(131072)]]]) {
    await assert.rejects(proposalDiff(input, JSON.stringify(changes)));
  }
  await assert.rejects(proposalDiff(input, 'diff --git a/b b/b\n'));
  const aborted = AbortSignal.abort();
  await assert.rejects(proposalDiff(input, '[["b","new"]]', aborted));
  input.files[0].content += 'drift';
  await assert.rejects(proposalDiff(input, '[["b","new"]]'), /blob changed/);
});

test('no parent, nested, locked, aliased or invented targets; cancel before a task is read', async t => {
  const { base, cwd, root, git, ui, choose } = await fixture(t);
  const nested = join(cwd, 'nested');
  git(cwd, 'worktree', 'add', '-q', '--detach', nested, 'HEAD');
  const alias = join(base, 'alias');
  await symlink(root, alias);
  ui.input = () => assert.fail('No task for an invalid target');
  for (const value of [undefined, cwd, nested, alias, base]) {
    ui.select = async (_, roots) => { assert.deepEqual(roots, [root]); return value; };
    assert.equal(await choose('src/a'), undefined);
  }
  git(cwd, 'worktree', 'lock', root);
  await assert.rejects(choose('src/a'), /No separate/);
});

test('reject nonliteral paths, binary or untracked files, symlinks, hidden edits and stale revisions', async t => {
  const { cwd, root, git, ui, choose, snapshot } = await fixture(t);
  for (const arg of ['', '../a', '/b', 'a/../b', '.git/HEAD', 'src/*', 'b b', 'a b c d e', 'b\nother']) {
    await assert.rejects(choose(arg), /plain/);
  }
  for (const path of ['binary', 'invalid', 'link', 'missing', 'src']) await assert.rejects(snapshot(path));
  const original = await choose('src/a');
  const inputs = await proposalSnapshot(cwd, original);
  ui.input = () => 'New task';
  assert.notEqual((await snapshot('src/a')).revision, inputs.revision);
  await writeFile(join(root, 'extra'), 'untracked');
  await assert.rejects(proposalSnapshot(cwd, original), /Dirty/);
  await unlink(join(root, 'extra'));
  git(root, 'update-index', '--assume-unchanged', 'src/a');
  await writeFile(join(root, 'src/a'), 'drift');
  await assert.rejects(proposalSnapshot(cwd, original), /differs/);
  await unlink(join(root, 'src/a'));
  await symlink(join(cwd, 'src/a'), join(root, 'src/a'));
  await assert.rejects(proposalSnapshot(cwd, original), /Unsafe/);
  git(root, 'commit', '--allow-empty', '-qm', 'new base');
  await assert.rejects(proposalSnapshot(cwd, original), /changed/);
});

test('the same tree or overlapping paths at the same base conflict, distinct inputs stay independent', async t => {
  const { root, cwd, git, base, ui, choose } = await fixture(t);
  const first = await choose('src/a');
  assert.ok(overlaps(first, await choose('b')));
  const second = join(base, 'second');
  git(cwd, 'worktree', 'add', '-q', '--detach', second, 'HEAD');
  ui.select = () => second;
  assert.ok(overlaps(first, await choose('b src/a')));
  const other = await choose('b');
  assert.equal(overlaps(first, other), false);
  const [left, right] = await Promise.all([first, other].map(p => proposalSnapshot(cwd, p)));
  const patches = await Promise.all([proposalDiff(left, '[["src/a","left"]]'), proposalDiff(right, '[["b","right"]]')]);
  assert.match(patches[0], /\+left/);
  assert.doesNotMatch(patches[0], /right/);
  assert.match(patches[1], /\+right/);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(git(second, 'status', '--porcelain'), '');
});

test('reject a copied sibling index pointer even with matching base and content', async t => {
  const { root, cwd, git, base, choose } = await fixture(t);
  const other = join(base, 'another');
  git(cwd, 'worktree', 'add', '-q', '--detach', other, 'HEAD');
  const proposal = await choose('src/a');
  await writeFile(join(root, '.git'), await readFile(join(other, '.git')));
  await assert.rejects(proposalSnapshot(cwd, proposal), /registration/);
});

test('cancel on reset while choosing; reject unsafe tasks, clean filters and oversized input', async t => {
  const { cwd, ui, root, git, snapshot, choose } = await fixture(t);
  const abort = new AbortController();
  const select = ui.select;
  ui.select = () => { abort.abort(); return root; };
  ui.input = () => assert.fail('task requested after cancellation');
  assert.equal(await chooseProposal({ cwd, ui }, 'b', abort.signal), undefined);
  ui.select = select;
  ui.input = () => 'unsafe\ntask';
  await assert.rejects(choose('b'), /single-line/);
  ui.input = () => 'Change b';
  git(cwd, 'config', 'filter.test.clean', 'false');
  await assert.rejects(snapshot('b'), /filter/);
  git(cwd, 'config', '--unset', 'filter.test.clean');
  await writeFile(join(root, 'large'), 'x'.repeat(128 * 1024));
  git(root, 'add', 'large');
  git(root, 'commit', '-qm', 'large');
  await assert.rejects(snapshot('large'), /too large/);
});
