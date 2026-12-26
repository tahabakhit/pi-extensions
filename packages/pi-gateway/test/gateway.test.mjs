import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { install } from '../src/index.js';

function host() {
  const events = {};
  const messages = [];
  return {
    events, messages,
    ui: { notify: message => messages.push(message) },
    on: (key, callback) => { events[key] = callback; },
    registerCommand: (key, command) => { events[key] = command.handler; },
    registerMcpServer(name, config) { this.mcp = { name, ...config }; },
    registerProvider(provider) { this.provider = provider; },
  };
}

test('dedicated provider and deferred tools are independent of skill discovery', async () => {
  const pi = host();
  await install(pi, { baseUrl: 'https://example.org/v1/', mcp: { enabled: true }, dedicated: { enabled: true } });
  assert.deepEqual(pi.mcp, { name: 'aperture', url: 'https://example.org/v1/mcp', exposure: 'deferred' });
  assert.equal(pi.provider.id, 'aperture');
  assert.equal(pi.events.resources_discover, undefined);
});

test('rejects invalid configuration before enabling a gateway', async () => {
  const pi = host();
  for (const options of [{gateway:'other'}, {baseUrl:'file:///tmp'}, {skills:{enabled:true,include:'*'}}]) {
    await assert.rejects(install(pi, { baseUrl:'https://example.org', ...options }));
  }
  assert.deepEqual(pi.events, {});
});

async function fixture(t, options = {}) {
  const pi = host();
  const reads = [];
  const uri = 'skill://review/SKILL.md';
  const other = 'skill://review/' + (options.path ?? 'references/guide.md');
  const skill = { uri, frontmatter: { name:'review' }, resources:[{uri, digest:options.digest}, {uri:other}] };
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return res.writeHead(202).end();
    let result;
    if (method === 'initialize') {
      result = { protocolVersion:'2025-11-25', capabilities:{resources:{}}, serverInfo:{name:'mock', version:'1'} };
    } else if (method === 'skills/list') {
      result = params.cursor ? { skills:[skill] } : {
        skills:[{uri:'skill://hidden/SKILL.md',frontmatter:{name:'hidden'}}],nextCursor:'second',
      };
    } else if (method === 'resources/read') {
      reads.push(params.uri);
      const file = params.uri === uri
        ? { text:'---\nname: ' + (options.name ?? 'review') + '\ndescription: Review code\n---\nCheck it.' }
        : { blob:Buffer.from('guide').toString('base64') };
      result = { contents:[{uri:params.uri, ...file}] };
    }
    res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({ jsonrpc:'2.0', id, result }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  await install(pi, {
    baseUrl:'http://127.0.0.1:' + server.address().port,
    skills:{enabled:true, include:options.include ?? ['*'], exclude:['hidden']},
  });
  t.after(() => pi.events.session_shutdown({reason:'quit'}));
  const {skillPaths} = await pi.events.resources_discover({}, pi);
  await pi.events.gateway('', pi);
  return {pi, reads, skillPaths};
}

test('paginates, filters before reading, preserves files and cleans up', async t => {
  const {pi, reads, skillPaths} = await fixture(t);
  assert.equal(skillPaths.length, 1, pi.messages.join('; '));
  assert.deepEqual(reads,['skill://review/SKILL.md','skill://review/references/guide.md']);
  assert.match(pi.messages[0], /offered: hidden, review\nSelected: review/);
  assert.match(await readFile(skillPaths[0],'utf8'), /Check it/);
  assert.equal(await readFile(join(dirname(skillPaths[0]), 'references/guide.md'),'utf8'), 'guide');
  await pi.events.session_shutdown({reason:'reload'});
  await assert.rejects(stat(skillPaths[0]), {code:'ENOENT'});
});

test('empty allowlist reads nothing', async t => {
  const {reads, skillPaths} = await fixture(t, {include:[]});
  assert.deepEqual(reads, []);
  assert.deepEqual(skillPaths, []);
});

for (const options of [{path:'%2e%2e/escape'}, {name:'hidden'}, {digest:'sha256:bad'}]) {
  test('rejects unsafe skill: ' + JSON.stringify(options), async t => {
    const {pi, skillPaths} = await fixture(t, options);
    assert.deepEqual(skillPaths, []);
    assert.match(pi.messages[0], /discovery failed/);
  });
}
