import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function run(command, args, cwd) {
  const env = { ...process.env, npm_config_update_notifier: 'false' };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60000, env });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout;
}
for (const [name, modules, suites] of [
  ['pi-rex', ['blocks.js', 'claude.js', 'cli.js', 'events.js', 'hax.js', 'opencode.js', 'paste.js', 'review-files.js', 'pi-turn.js', 'proposal.js', 'review.js', 'tasks.js', 'tools.js', 'workers.js', 'workspace.js'], ['rex.test.mjs', 'claude.test.mjs', 'hax.test.mjs', 'opencode.test.mjs', 'pi-turn.test.mjs', 'proposal.test.mjs', 'workers.test.mjs']],
  ['pi-ui', ['charts.js', 'footer.js', 'quota.js', 'timestamps.js', 'tools.js'], ['charts.test.mjs', 'statusline.test.mjs', 'timestamps.test.mjs', 'tools.test.mjs']],
]) {
  test(`${name} archive contains only public files and passes tests outside the checkout`, t => {
    const workspace = path.join(root, 'packages', name);
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-pack-`));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    // npm 12 keys the pack result by package name; older versions returned an array.
    const [artifact] = Object.values(JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', temp], workspace)));
    assert.deepEqual(artifact.files.map(file => file.path).sort(), [
      'CHANGELOG.md', 'LICENSE', 'README.md', 'package.json', 'index.js', 'src/index.js', ...modules.map(module => `src/${module}`),
    ].sort());
    const archive = path.join(temp, artifact.filename);
    const digest = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    t.diagnostic(`${artifact.filename}, ${artifact.size} bytes, sha256 ${digest}`);
    run('tar', ['-xzf', archive, '-C', temp], temp);
    const extracted = path.join(temp, 'package');
    const manifest = JSON.parse(fs.readFileSync(path.join(extracted, 'package.json'), 'utf8'));
    assert.equal(manifest.name, `@tahabakhit/${name}`);
    assert.equal(manifest.publishConfig.access, 'public');
    assert.deepEqual(manifest.pi.extensions, ['./index.js']);
    assert.equal(manifest.pi.prompts, undefined);
    assert.equal(manifest.dependencies, undefined);
    assert.equal(manifest.scripts.preinstall, undefined);
    assert.equal(manifest.scripts.postinstall, undefined);
    for (const file of ['index.js', 'src/index.js', ...modules.map(module => `src/${module}`)]) {
      assert.deepEqual(fs.readFileSync(path.join(extracted, file)), fs.readFileSync(path.join(workspace, file)));
      run(process.execPath, ['--check', path.join(extracted, file)], temp);
    }
    // The packed UI uses Pi's terminal-width helpers. Supply only its host peers.
    if (name === 'pi-ui') {
      const scope = path.join(temp, 'node_modules', '@earendil-works');
      fs.mkdirSync(scope, { recursive: true });
      fs.symlinkSync(path.join(root, 'node_modules', '@earendil-works', 'pi-tui'), path.join(scope, 'pi-tui'), 'junction');
    }
    fs.mkdirSync(path.join(extracted, 'test'));
    for (const suite of suites) {
      fs.copyFileSync(path.join(workspace, 'test', suite), path.join(extracted, 'test', suite));
    }
    assert.match(run(process.execPath, ['--test', '--test-reporter=tap', ...suites.map(suite => `test/${suite}`)], extracted), /# fail 0/);
  });
}

test('consolidated archives exclude stray notes and the guard rejects explicit inclusion', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-pack-docs-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(temp, 'scripts'));
  fs.copyFileSync(path.join(root, 'scripts/pack.mjs'), path.join(temp, 'scripts/pack.mjs'));
  for (const name of ['pi-flow', 'pi-openai-responses']) {
    const dir = path.join(temp, 'packages', name);
    fs.cpSync(path.join(root, 'packages', name), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'NOTES.md'), 'Not for publication.');
  }
  run(process.execPath, ['scripts/pack.mjs', 'dist'], temp);
  for (const file of fs.readdirSync(path.join(temp, 'dist')).filter(f => f.endsWith('.tgz'))) {
    const listing = run('tar', ['-tzf', path.join(temp, 'dist', file)], temp);
    assert.doesNotMatch(listing, /NOTES\.md/);
    assert.match(listing, /package\/README\.md/);
  }
  const manifest = path.join(temp, 'packages/pi-flow/package.json');
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  pkg.files.push('NOTES.md');
  fs.writeFileSync(manifest, JSON.stringify(pkg));
  assert.throws(() => run(process.execPath, ['scripts/pack.mjs', 'invalid'], temp), /unexpected packed path NOTES\.md/);
});
