// No workspace installs or third-party code in the job with OIDC permission.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const repository = 'tahabakhit/pi-extensions';
const registry = 'https://registry.npmjs.org/';
const packages = ['pi-flow', 'pi-instructions', 'pi-openai-responses', 'pi-rex', 'pi-roam-agents', 'pi-ui'];

function stable(version) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Expected stable x.y.z');
  return version.split('.').map(BigInt);
}

function newer(version, previous) {
  const a = stable(version);
  const b = stable(previous);
  const i = a.findIndex((part, index) => part !== b[index]);
  return i !== -1 && a[i] > b[i];
}

export function plan(base, directory) {
  assert.match(base, /^[a-f0-9]{40}$/);
  const releases = [];
  for (const pkg of packages) {
    const path = 'packages/' + pkg + '/package.json';
    const previous = JSON.parse(execFileSync('git', ['show', base + ':' + path], { encoding: 'utf8' }));
    const { name, version, repository: repo, publishConfig } = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(name, '@tahabakhit/' + pkg);
    assert.equal(previous.name, name);
    if (version === previous.version) continue;
    assert(newer(version, previous.version), name + ': version must increase');
    assert.equal(repo.url, 'git+https://github.com/' + repository + '.git');
    assert.deepEqual(publishConfig, { access: 'public' });
    const file = 'tahabakhit-' + pkg + '-' + version + '.tgz';
    const hash = createHash('sha512').update(readFileSync(resolve(directory, file))).digest('base64');
    releases.push({ name, version, file, integrity: 'sha512-' + hash });
  }
  return releases;
}

async function metadata(name) {
  const response = await fetch(registry + name, {
    redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store',
  });
  if (!response.ok) throw Error(name + ': registry HTTP ' + response.status);
  const data = await response.json();
  assert.equal(data.name, name);
  return data;
}

export function published({ name, version, integrity }, data) {
  const existing = data.versions[version];
  if (existing) {
    assert.equal(existing.dist.integrity, integrity, name + '@' + version + ': npm archive differs');
    return true;
  }
  assert(newer(version, data['dist-tags'].latest), name + ': refusing to move latest backwards');
  return false;
}

async function publish(releases, directory) {
  for (const release of releases) {
    const { name, version, file } = release;
    if (published(release, await metadata(name))) {
      console.log('Already published and verified:', name, version);
      continue;
    }
    // Do not retry a write. On rerun, recheck npm for this exact archive.
    execFileSync('npm', ['publish', resolve(directory, file), '--ignore-scripts',
      '--access=public', '--provenance', '--registry=' + registry, '--fetch-retries=0'], { stdio: 'inherit' });
    let verified = false;
    for (const ms of [1000, 2000, 4000, 8000, 16000]) {
      await delay(ms);
      const data = await metadata(name);
      if (data['dist-tags'].latest === version) {
        verified = published(release, data);
        break;
      }
    }
    assert(verified, 'Verify npm before retrying: ' + name);
    console.log('Verified:', name, version);
  }
}

if (import.meta.main) {
  const [action, base, directory] = process.argv.slice(2);
  const releases = plan(base, directory);
  if (action === 'plan') {
    console.log(JSON.stringify(releases));
  } else {
    assert.equal(action, 'publish');
    assert.equal(process.env.GITHUB_REPOSITORY, repository);
    assert.equal(process.env.GITHUB_EVENT_NAME, 'push');
    assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
    assert(process.env.ACTIONS_ID_TOKEN_REQUEST_URL, 'GitHub OIDC is required');
    assert.deepEqual(releases, JSON.parse(process.env.RELEASE_PLAN), 'Scanned release plan changed');
    await publish(releases, directory);
  }
}
