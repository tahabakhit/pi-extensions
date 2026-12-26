import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';

const entry = z.looseObject({
  uri: z.string(),
  frontmatter: z.looseObject({ name: z.string() }),
  resources: z.array(z.object({
    uri: z.string(), digest: z.string().optional(), size: z.number().optional()
  })).optional(),
});
const page = z.object({ skills: z.array(entry), nextCursor: z.string().optional() });

export async function withSkills(url, run) {
  const client = new Client({ name: 'pi-gateway', version: '0.1.0' }, {
    capabilities: { extensions: { 'io.modelcontextprotocol/skills': {} } },
  });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { redirect: 'error' },
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.any(
      [init?.signal, AbortSignal.timeout(15000)].filter(Boolean)
    ) }),
  });
  const options = { signal: AbortSignal.timeout(15000) };
  try {
    await client.connect(transport, options);
    // Aperture accepts skills/list even on versions that don't advertise it.
    const skills = [];
    let cursor;
    const seen = new Set();
    do {
      if (seen.has(cursor) || seen.size >= 100) throw new Error('Invalid skills pagination');
      seen.add(cursor);
      const result = await client.request({ method: 'skills/list', params: cursor ? { cursor } : {} }, page, options);
      skills.push(...result.skills);
      cursor = result.nextCursor;
    } while (cursor);
    return await run(skills, async uri => {
      const { contents } = await client.readResource({ uri }, options);
      if (contents.length !== 1 || contents[0].uri !== uri) throw new Error('Unexpected skill resource');
      const item = contents[0];
      return 'text' in item ? Buffer.from(item.text) : Buffer.from(item.blob, 'base64');
    });
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close();
  }
}

export async function register(pi, config) {
  const url = new URL(config.baseUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Expected a gateway HTTP(S) origin without credentials');
  }
  const endpoint = url.origin + '/v1/mcp';
  if (config.dedicated?.enabled === true) {
    const { default: createProvider } = await import('@aliou/pi-ts-aperture-provider');
    pi.registerProvider(createProvider({
      baseUrl: url.origin,
      providers: config.dedicated.providers,
      provenance: { enabled: config.shouldSendProvenanceHeaders !== false },
    }));
  }
  if (config.mcp?.enabled === true) {
    pi.registerMcpServer('aperture', { url: endpoint, exposure: 'deferred' });
  }
  return run => withSkills(endpoint, run);
}
