import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import * as aperture from './aperture.js';
import { materialize, select } from './skills.js';

const adapters = new Map([['aperture', aperture]]);
const toggle = z.object({ enabled: z.boolean() });
const schema = z.strictObject({
  gateway: z.string().default('aperture'),
  baseUrl: z.string(),
  mcp: toggle.optional(),
  dedicated: toggle.extend({
    providers: z.array(z.object({ id: z.string(), enabled: z.boolean() })).optional(),
  }).optional(),
  shouldSendProvenanceHeaders: z.boolean().optional(),
  skills: z.strictObject({
    enabled: z.boolean(),
    include: z.array(z.string()).default([]),
    exclude: z.array(z.string()).default([]),
  }).optional(),
});

export async function install(pi, input) {
  const config = schema.parse(input);
  const adapter = adapters.get(config.gateway);
  if (!adapter) throw new Error('Unsupported gateway: ' + config.gateway);
  const discover = await adapter.register(pi, config);
  const roots = new Set();
  let status = config.skills?.enabled ? 'pending discovery' : 'disabled';
  pi.registerCommand('gateway', {
    description: 'Show gateway registration and skill selection',
    handler: async (_, ctx) => {
      ctx.ui.notify([
        config.gateway + ' · ' + new URL(config.baseUrl).origin,
        'Models: ' + (config.dedicated?.enabled ? 'enabled' : 'off'),
        'MCP: ' + (config.mcp?.enabled ? 'deferred' : 'off'),
        'Skills: ' + status,
      ].join('\n'), 'info');
    },
  });
  if (!config.skills?.enabled) return;
  pi.on('session_shutdown', async ({ reason }) => {
    if (reason !== 'quit' && reason !== 'reload') return;
    await Promise.all([...roots].map(root => rm(root, { recursive: true, force: true })));
    roots.clear();
  });
  pi.on('resources_discover', async (_, ctx) => {
    let root;
    try {
      return await discover(async (skills, read) => {
        const chosen = select(skills, config.skills);
        const names = list => list.map(s => s.frontmatter.name).join(', ') || 'none';
        status = 'offered: ' + names(skills) + '\nSelected: ' + names(chosen);
        if (!chosen.length) return { skillPaths: [] };
        root = await mkdtemp(join(tmpdir(), 'pi-gateway-'));
        roots.add(root);
        return { skillPaths: await materialize(root, chosen, read) };
      });
    } catch (err) {
      if (root) {
        await rm(root, { recursive: true, force: true });
        roots.delete(root);
      }
      status = 'discovery failed: ' + err.message;
      ctx.ui.notify('Gateway skills: ' + status, 'warning');
      return { skillPaths: [] };
    }
  });
}

export default async function gateway(pi) {
  const file = join(getAgentDir(), 'extensions', 'gateway.json');
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    pi.registerCommand('gateway', {
      description: 'Show gateway configuration location',
      handler: async (_, ctx) => ctx.ui.notify('Create ' + file + ' then /reload', 'info'),
    });
    return;
  }
  await install(pi, JSON.parse(raw));
}
