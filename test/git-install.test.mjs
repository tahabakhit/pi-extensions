// Exercise Pi's Git package manager without reaching GitHub or the npm registry.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'git:github.com/tahabakhit/pi-extensions';

test('Git entry points match the standalone packages', () => {
  const { pi } = JSON.parse(readFileSync(join(root, 'package.json')));
  const paths = readdirSync(join(root, 'packages')).map(name => {
    const pkg = JSON.parse(readFileSync(join(root, 'packages', name, 'package.json')));
    // Pi includes subdirectories in compact npm labels (e.g. ":src").
    assert.equal(pkg.pi.extensions.length, 1, name);
    assert.match(pkg.pi.extensions[0], /^\.\/index\.(js|ts)$/, name);
    return './packages/' + name + '/' + pkg.pi.extensions[0].slice(2);
  });
  assert.deepEqual(pi, { extensions: paths.sort() });
});

test('Git install keeps the documented interactive and headless profiles separate', t => {
  const home = mkdtempSync(join(tmpdir(), 'pi-git-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const fixture = join(home, 'upstream');
  const settings = join(home, '.pi/agent/settings.json');
  mkdirSync(join(home, '.pi/agent'), { recursive: true });
  const env = {
    HOME: home, PATH: process.env.PATH, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1',
    npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_update_notifier: 'false',
  };
  const run = (command, args, input) => execFileSync(command, args, {
    cwd: home, env, encoding: 'utf8', timeout: 30000, input, stdio: 'pipe',
  });
  const git = (...args) => run('git', args);
  const pi = join(root, 'node_modules/.bin/pi');
  git('init', '-q', '--template=', '-b', 'main', fixture);
  git('config', '--global', 'url.file://' + fixture + '.insteadOf', 'https://github.com/tahabakhit/pi-extensions');
  for (const file of ['package.json', 'package-lock.json', '.npmrc', 'packages']) {
    cpSync(join(root, file), join(fixture, file), { recursive: true, filter: p => basename(p) !== 'node_modules' });
  }
  git('-C', fixture, 'add', '.');
  git('-C', fixture, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', 'commit', '-qm', 'Fixture');

  const example = readFileSync(join(root, 'README.md'), 'utf8').match(/```json\n(.*?)\n```/s)[1];
  const profile = JSON.parse(example);
  assert.equal(profile.packages[0].source, source);
  assert.ok(profile.packages[0].extensions.includes('packages/pi-ui/**'));
  writeFileSync(settings, example);
  run(pi, ['update', source]);
  assert.match(run(pi, ['list']), /pi-extensions \(filtered\)/);

  function check(expected, extensions) {
    if (extensions) writeFileSync(settings, JSON.stringify({ packages: [{ source, extensions }] }));
    const events = run(pi, ['--mode', 'rpc', '--offline', '--no-mcp', '--no-session'],
      '{"type":"get_commands"}\n').trim().split('\n').map(line => JSON.parse(line));
    const reply = events.find(e => e.command === 'get_commands');
    assert.ok(reply?.success);
    const commands = reply.data.commands.filter(c => c.sourceInfo.source === source);
    assert.deepEqual(commands.map(c => c.name).sort(), expected);
  }
  check(['mode', 'rex', 'snippets']);
  check(['agents'], ['packages/pi-roam-agents/**']);
  check(['btw', 'codex-compact', 'flow', 'goal', 'openai', 'persistent', 'plan', 'progress'],
    ['packages/pi-flow/**', 'packages/pi-openai-responses/**']);
  check([], []);
  run(pi, ['remove', source]);
  assert.deepEqual(JSON.parse(readFileSync(settings)).packages ?? [], []);
});
