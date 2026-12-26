import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { compactTools } from '../src/tools.js';

const native = {renderCall: () => 'call', renderResult: () => 'result'};
const theme = {fg: (_, text) => text};
function render(name, args, output, options = {}, details = {}) {
  const tool = compactTools(name, () => native);
  const ctx = {args, outputPad: 1, ...options};
  const call = tool.renderCall(args, theme, ctx);
  const result = tool.renderResult({content: [{type:'text', text: output}], details}, options, theme, ctx);
  return width => [...call.render(width), ...result.render(width)];
}

test('only known built-ins change; expanded calls and results delegate to Pi', () => {
  assert.equal(compactTools('subagent_spawn', () => native), native);
  assert.equal(compactTools('read', () => undefined), undefined);
  const tool = compactTools('edit', () => native);
  assert.equal(tool.renderCall({}, theme, {expanded:true}), 'call');
  assert.equal(tool.renderResult({}, {expanded:true}, theme, {}), 'result');
});

test('one bounded row, including pending calls, read metadata and completed edit stats', () => {
  for (const name of ['read','edit','write','find','ls','grep','bash']) {
    const rows = render(name, {path:'文界😀'.repeat(12),command:'echo\nhi'}, 'abc');
    for (let w=1; w<100; w++) {
      assert.equal(rows(w).length,1);
      assert.ok(visibleWidth(rows(w)[0]) <= w);
    }
  }
  assert.match(render('read',{path:'a',offset:3},'a\nb\n')(60)[0],/a:3 +2 lines/);
  assert.match(render('edit',{path:'a'},'',{}, {diff:'-3 old\n+3 new\n+4 extra'})(60)[0], /\+2 −1/);
  assert.match(render('bash',{command:'test'},'partial',{isPartial:true})(60)[0], /… Run/);
  assert.match(render('bash',{command:'test'},'',{}, {truncation:{truncated:true}})(60)[0], /truncated/);
});

test('errors remain visible and untrusted text cannot inject controls or lines', () => {
  const lines = render('bash',{command:'\x1b[31mmake\ntest'},'\x1b[31mfailed\nmore',{isError:true})(60);
  assert.deepEqual(lines,[' × Run   make test','   failed']);
});
