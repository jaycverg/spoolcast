import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  commandArgs, parseAccountsFlags, parseAuthFacebookFlags, parseCheckFlags, parseListFlags,
  parseUpdateFlags,
} from '../src/flags.js';

test('commandArgs drops the command words', () => {
  assert.deepEqual(commandArgs(['node', 'cli', 'auth', 'facebook', '--page', '1'], 'auth', 'facebook'), ['--page', '1']);
});

test('list flags', () => {
  assert.deepEqual(
    parseListFlags(['--channel', 'c', '--last', '5', '--from', '2027-01-01', '--to', '2027-01-01']),
    { channel: 'c', last: 5, from: '2027-01-01', to: '2027-01-01', online: false },
  );
  assert.equal(parseListFlags(['--online']).online, true);
});

test('every command rejects an unknown flag', () => {
  for (const parse of [parseListFlags, parseCheckFlags, parseUpdateFlags, parseAccountsFlags, parseAuthFacebookFlags]) {
    assert.throws(() => parse(['--nope']), /Unknown option '--nope'/, parse.name);
  }
});

test('--last must be a positive whole number', () => {
  for (const bad of ['0', '-1', '1.5', 'five', '']) {
    assert.throws(() => parseListFlags([`--last=${bad}`]), /--last must be a positive whole number/, bad);
  }
});

test('invalid dates and a reversed range are rejected', () => {
  for (const bad of ['2027-02-30', '2027-13-01', '27-01-01', 'today']) {
    assert.throws(() => parseListFlags(['--from', bad]), /--from must be a date/, bad);
    assert.throws(() => parseListFlags(['--to', bad]), /--to must be a date/, bad);
  }
  assert.throws(() => parseListFlags(['--from', '2027-02-02', '--to', '2027-02-01']), /is after/);
});

test('a pasted token without --token is rejected and not echoed', () => {
  assert.throws(() => parseAuthFacebookFlags(['stray-token-value']),
    { message: 'Unexpected argument. A token must follow --token.' });
});

test('--page must be a numeric id', () => {
  assert.throws(() => parseAuthFacebookFlags(['--page', 'me']), /numeric page id/);
});

test('update takes a key or a saved file, not both', () => {
  assert.deepEqual(parseUpdateFlags(['c/v', '--write']), { key: 'c/v', restore: undefined, write: true });
  assert.throws(() => parseUpdateFlags([]), /either one/);
  assert.throws(() => parseUpdateFlags(['c/v', '--restore', 'f']), /either one/);
});
