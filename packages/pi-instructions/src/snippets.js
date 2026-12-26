import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PLACEMENTS = ['prepend', 'append'];

// A snippet file is Markdown with a small frontmatter block. Only flat `key: value`
// lines are read; anything richer belongs in the body.
export function parseSnippet(id, raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return null;
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z][\w-]*)\s*:\s*(.*)$/);
    if (pair) meta[pair[1].toLowerCase()] = pair[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  const body = match[2].trim();
  if (!body) return null;
  const order = Number.parseInt(meta.order ?? '', 10);
  return {
    id,
    name: meta.name || id.replace(/\.md$/i, ''),
    description: meta.description ?? '',
    placement: meta.placement === 'prepend' ? 'prepend' : 'append',
    order: Number.isFinite(order) ? order : 9999,
    body,
  };
}

// Later directories override earlier ones by filename, so a user file replaces a
// bundled snippet of the same name. Unreadable or malformed files are reported, not fatal.
export function loadSnippets(dirs, fs = { existsSync, readdirSync, readFileSync }) {
  const byId = new Map();
  const problems = [];
  for (const dir of dirs) {
    let files;
    try {
      if (!fs.existsSync(dir)) continue;
      files = fs.readdirSync(dir).sort();
    } catch (error) {
      problems.push(`${dir}: ${error.message}`);
      continue;
    }
    for (const file of files) {
      if (!file.toLowerCase().endsWith('.md')) continue;
      try {
        const snippet = parseSnippet(file, fs.readFileSync(join(dir, file), 'utf8'));
        if (snippet) byId.set(file, { ...snippet, source: dir });
        else problems.push(`${join(dir, file)}: missing frontmatter or body`);
      } catch (error) {
        problems.push(`${join(dir, file)}: ${error.message}`);
      }
    }
  }
  const byOrder = (a, b) => a.order - b.order || a.name.localeCompare(b.name);
  const snippets = [...byId.values()];
  return {
    snippets: PLACEMENTS.flatMap(placement => snippets.filter(s => s.placement === placement).sort(byOrder)),
    problems,
  };
}

export function compose(text, active) {
  const bodies = placement => active.filter(s => s.placement === placement).map(s => s.body);
  return [...bodies('prepend'), text, ...bodies('append')].join('\n\n');
}
