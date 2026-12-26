import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';

const validName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function select(skills, { include = [], exclude = [] }) {
  return skills.filter(({ frontmatter: { name } }) =>
    (include.includes('*') || include.includes(name)) && !exclude.includes(name));
}

// Resource URIs are opaque MCP identifiers. Never fetch them as external URLs.
function relativeFile(base, uri) {
  if (!uri.startsWith(base)) throw new Error('Resource outside skill');
  const path = decodeURIComponent(uri.slice(base.length));
  if (path.split('/').some(part => !part || part === '.' || part === '..' ||
    /[\\:*?"<>|#\x00-\x1f]/.test(part) || /[. ]$/.test(part))) {
    throw new Error('Unsafe skill path');
  }
  return path;
}

export async function materialize(root, skills, read) {
  const paths = [];
  let bytes = 0;
  for (const { uri, frontmatter: { name }, resources = [] } of skills) {
    if (!validName.test(name) || name.length > 64 || !uri.endsWith('/SKILL.md')) {
      throw new Error('Invalid skill descriptor');
    }
    const dir = join(root, name);
    await mkdir(dir);
    const base = uri.slice(0, -'SKILL.md'.length);
    const files = resources.some(file => file.uri === uri) ? resources : [{ uri }, ...resources];
    for (const file of files) {
      const path = join(dir, relativeFile(base, file.uri));
      const data = await read(file.uri);
      bytes += data.length;
      if (bytes > 32 * 1024 * 1024) throw new Error('Skill selection exceeds 32 MiB');
      if ((file.size !== undefined && file.size !== data.length) ||
          (file.digest && file.digest !== 'sha256:' + createHash('sha256').update(data).digest('hex'))) {
        throw new Error('Skill integrity check failed');
      }
      if (file.uri === uri) {
        const { frontmatter } = parseFrontmatter(data.toString('utf8'));
        if (frontmatter.name !== name || typeof frontmatter.description !== 'string' || !frontmatter.description.trim()) {
          throw new Error('Invalid or mismatched skill frontmatter');
        }
        paths.push(path);
      }
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data, { flag: 'wx', mode: 0o600 });
    }
  }
  return paths;
}
