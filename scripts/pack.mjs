// Pack the actual publishable workspaces, without running lifecycle scripts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { join, resolve } from 'node:path';

if (process.argv.length !== 3) throw Error('Usage: node scripts/pack.mjs NEW_OUTPUT_DIRECTORY');
const dest = resolve(process.argv[2]);
const root = resolve(import.meta.dirname, '..', 'packages');
fs.mkdirSync(dest, { mode: 0o700 });
const hashes = [];
for (const name of fs.readdirSync(root).sort()) {
  const cwd = join(root, name);
  const manifest = JSON.parse(fs.readFileSync(join(cwd, 'package.json')));
  if (manifest.name !== '@tahabakhit/' + name || manifest.private ||
      manifest.publishConfig?.access !== 'public' || manifest.license !== 'MIT' ||
      !manifest.pi?.extensions?.length) throw Error('Review release metadata: ' + name);
  const result = JSON.parse(execFileSync('npm', [
    'pack', '--offline', '--json', '--ignore-scripts', '--pack-destination', dest,
  ], { cwd, encoding: 'utf8' }));
  const pack = Array.isArray(result) ? result[0] : result[manifest.name];
  const paths = pack.files.map(file => file.path);
  for (const entry of ['LICENSE', 'README.md', ...manifest.pi.extensions]) {
    if (!paths.includes(entry.replace(/^\.\//, ''))) throw Error(name + ': missing ' + entry);
  }
  for (const path of paths) {
    if (!/^(?:package\.json|LICENSE|(?:(?:goal|plan|btw|compact|persistent)\/)?(?:(?:README|PROGRESS|CHANGELOG)\.md|(?:(?:src|progress)\/)?[\w-]+\.(?:js|ts)))$/.test(path))
      throw Error(name + ': unexpected packed path ' + path);
  }
  const digest = createHash('sha256').update(fs.readFileSync(join(dest, pack.filename))).digest('hex');
  hashes.push(digest + '  ' + pack.filename);
  console.log(pack.filename, paths.length, 'files');
}
fs.writeFileSync(join(dest, 'SHA256SUMS'), hashes.join('\n') + '\n', { flag: 'wx' });
