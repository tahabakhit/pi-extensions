import { readFileSync } from 'node:fs';
import { parseFrontmatter } from '@earendil-works/pi-coding-agent';

// Pi exposes command paths but not its argument expander. Modes and snippets
// have no arguments: keep defaults, remove positional and all-argument slots.
function withoutArguments(body) {
  return body.replace(/\$\{(?:\d+|ARGUMENTS|@):-([^}]*)\}|\$\{@:\d+(?::\d+)?\}|\$(?:ARGUMENTS|@|\d+)/g,
    (_, fallback) => fallback ?? '').trim();
}

export function loadPrompts(pi) {
  const snippets = [];
  const problems = [];
  const seen = new Set();
  for (const { name, source, sourceInfo, description } of pi.getCommands()) {
    if (source !== 'prompt' || seen.has(name)) continue;
    seen.add(name);
    try {
      const path = sourceInfo.path;
      const template = parseFrontmatter(readFileSync(path, 'utf8'));
      const body = withoutArguments(template.body);
      if (!body) throw new Error('No instructions without arguments');
      const placement = template.frontmatter.placement === 'append' ? 'append' : 'prepend';
      snippets.push({ id: name, name, description, path, body, placement });
    } catch (error) {
      problems.push(name + ': ' + error.message);
    }
  }
  return { snippets, problems };
}

export function compose(text, active) {
  const bodies = placement => active.filter(s => s.placement === placement).map(s => s.body);
  return [...bodies('prepend'), text, ...bodies('append')].join('\n\n');
}
