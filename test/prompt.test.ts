import './setup.js';

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { askLine } from '../src/prompt.js';

const ENDED = /Input ended before an answer was given\. Nothing saved\./;
// A question that never settles must fail its test, not stall the suite.
const LIMIT = { timeout: 5000 };

/** An input that gets `text` and then ends. */
function piped(text: string): PassThrough {
  const input = new PassThrough();
  setImmediate(() => input.end(text));
  return input;
}

for (const [label, text, answer] of [
  ['an answer with a newline', 'value\n', 'value'],
  ['an answer without a newline', 'value', 'value'],
  ['an empty line', '\n', ''],
  ['two lines, giving the first', 'one\ntwo\n', 'one'],
] as const) {
  test(`${label} is returned when input then ends`, async () => {
    assert.equal(await askLine('? ', piped(text), new PassThrough()), answer);
  });
}

test('input that ends with no answer is an error', LIMIT, async () => {
  await assert.rejects(askLine('? ', piped(''), new PassThrough()), ENDED);
});

test('input that had already ended is an error', LIMIT, async () => {
  const input = new PassThrough();
  input.end();
  input.resume();
  await new Promise((resolve) => input.once('end', resolve));
  await assert.rejects(askLine('? ', input, new PassThrough()), ENDED);
});

test('the question is written before the answer is read', async () => {
  const output = new PassThrough();
  await askLine('Enter page number: ', piped('1\n'), output);
  assert.equal(String(output.read()), 'Enter page number: ');
});
