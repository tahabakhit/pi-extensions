import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { chartMarkdown } from '../src/charts.js';

const context = { messageType: 'assistant', isStreaming: false, availableWidth: 29 };
const block = body => `\`\`\`chart\n${body}\n\`\`\``;
const source = block('type: bar\ntitle: Latency\ndata:\nBefore 168\nAfter 42');

test('renders proportional bars only for display, recalculated at each width', () => {
  const expected = ['```text', 'Latency', 'Before ████████████████ 168', 'After  ████              42', '```'].join('\n');
  assert.equal(chartMarkdown(source, context), expected);
  assert.equal(chartMarkdown(expected, context), expected);
  assert.match(chartMarkdown(source, { ...context, availableWidth: 80 }), /Before █{32} 168/);
  assert.equal(chartMarkdown(source, { ...context, availableWidth: 16 }), source);
  assert.equal(chartMarkdown(source, { ...context, isStreaming: true }), source);
});

test('aligns wide labels, decimals and zeros within the available columns', () => {
  const rendered = chartMarkdown(block('data:\n猫 0\nA 0.50'), context);
  const [, zero, half] = rendered.split('\n');
  assert.match(zero, /^猫 +0$/);
  assert.match(half, /^A  █+ 0\.50$/);
  assert.equal(visibleWidth(zero), visibleWidth(half));
  assert.equal(visibleWidth(half) + 2, context.availableWidth);
  assert.doesNotMatch(chartMarkdown(block('data:\nA 0'), context), /█|chart/);
});

test('leaves fenced examples and unfinished blocks intact around complete charts', () => {
  const example = `~~~md\n${source}\n~~~\n\n\`\`\`\`markdown\n${source}\n\`\`\`\``;
  const partial = source.slice(0, -1);
  const input = [example, source, 'Notes', source, partial].join('\n').replaceAll('\n', '\r\n');
  const output = chartMarkdown(source, context);
  assert.equal(chartMarkdown(input, context), [example, output, 'Notes', output, partial].join('\n').replaceAll('\n', '\r\n'));
});

test('falls back to the original block for malformed, unsafe or oversized input', () => {
  for (const body of [
    'type: line\ndata:\nA 1', 'title: Test\nA 1', 'data:', 'data:\nA 1\nB -1',
    'data:\nA NaN', 'data:\nA 1ms', 'data:\n\x1b[31mA 1', 'title: ```\ndata:\nA 1',
    `data:\n${'A 1\n'.repeat(13)}`, `data:\n${' '.repeat(2048)}A 1`, `data:\n${'猫'.repeat(12)} 1`,
  ]) {
    assert.equal(chartMarkdown(block(body), context), block(body));
  }
});
