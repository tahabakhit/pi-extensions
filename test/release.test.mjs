import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { published } from '../scripts/release.mjs';

const release = fileURLToPath(new URL('../scripts/release.mjs', import.meta.url));
const name = '@tahabakhit/pi-ui';
const version = '0.1.10';
const file = 'tahabakhit-pi-ui-' + version + '.tgz';
const integrity = 'sha512-' + createHash('sha512').update('fixture').digest('base64');

test('release planning selects only stable version bumps and binds the archive to the push', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'pi-releases-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  const manifest = (pkg, v) => {
    const dir = join(cwd, 'packages', pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: '@tahabakhit/' + pkg, version: v, publishConfig: { access: 'public' },
      repository: { url: 'git+https://github.com/tahabakhit/pi-extensions.git' },
    }));
  };
  for (const pkg of ['pi-flow', 'pi-instructions', 'pi-openai-responses', 'pi-rex', 'pi-roam-agents', 'pi-ui']) {
    manifest(pkg, '0.1.9');
  }
  git('add', 'packages');
  const base = git('write-tree');
  const run = (action, env) => execFileSync(process.execPath, [release, action, base, cwd],
    { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, ...env }, stdio: 'pipe' });
  assert.deepEqual(JSON.parse(run('plan')), []);
  for (const bad of ['0.1.8', '0.2.0-beta.1', '0.1.010']) {
    manifest('pi-ui', bad);
    assert.throws(() => run('plan'), /must increase|Expected stable/);
  }
  manifest('pi-ui', version);
  writeFileSync(join(cwd, file), 'fixture');
  const plan = run('plan');
  assert.deepEqual(JSON.parse(plan), [{ name, version, file, integrity }]);
  const env = {
    GITHUB_REPOSITORY: 'tahabakhit/pi-extensions', GITHUB_EVENT_NAME: 'push',
    GITHUB_REF: 'refs/heads/main', RELEASE_PLAN: plan,
  };
  assert.throws(() => run('publish', { ...env, GITHUB_EVENT_NAME: 'pull_request' }), /pull_request/);
  assert.throws(() => run('publish', { ...env, GITHUB_REF: 'refs/heads/other' }), /refs\/heads\/other/);
  assert.throws(() => run('publish', env), /OIDC is required/);
  writeFileSync(join(cwd, file), 'changed');
  assert.throws(() => run('publish', { ...env, ACTIONS_ID_TOKEN_REQUEST_URL: 'fixture' }), /plan changed/);
});

test('release retries skip identical bytes but reject collisions and stale releases', () => {
  const candidate = { name, version, integrity };
  const data = { versions: {}, 'dist-tags': { latest: '0.1.9' } };
  assert.equal(published(candidate, data), false);
  data['dist-tags'].latest = '0.2.0';
  assert.throws(() => published(candidate, data), /backwards/);
  data.versions[version] = { dist: { integrity } };
  assert.equal(published(candidate, data), true);
  assert.throws(() => published({ ...candidate, integrity: 'different' }, data), /archive differs/);
});
