import { HOME, write } from './setup.js';

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.join(import.meta.dirname, '..');

/** Run the CLI against the temporary home. */
function spoolcast(...args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
    cwd: ROOT, encoding: 'utf8', env: process.env,
  });
}

write('queue/chan/_meta.json', { targets: ['youtube'] });
write('queue/chan/clip.mp4', '');
write('queue/chan/clip.json', {
  title: 'A clip', description: 'd', publishAt: '2030-01-01 00:00 +08:00', format: 'video',
});

test('list works with no .secrets and writes nothing', () => {
  const result = spoolcast('list');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /chan\/clip +youtube +not uploaded .*A clip/);
  assert.deepEqual(fs.readdirSync(HOME), ['queue']);
});

test('run --dry-run prints its plan table', () => {
  const result = spoolcast('run', '--dry-run');
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(
    'ITEM       TARGET   ACTION        SCHEDULED AT            \n' +
    '----------------------------------------------------------\n' +
    'chan/clip  youtube  would-upload  2029-12-31T16:00:00.000Z\n',
  ), result.stdout);
});

test('a rejected flag or unknown channel exits 1 with a line saying why', () => {
  for (const [args, reason] of [
    [['list', '--nope'], /Unknown option '--nope'/],
    [['list', '--channel', 'nochan'], /Unknown channel "nochan"/],
    [['accounts', '--nope'], /Unknown option '--nope'/],
  ] as const) {
    const result = spoolcast(...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, reason);
  }
});

test('list and accounts have their own help', () => {
  assert.match(spoolcast('list', '--help').stdout, /^spoolcast list - /);
  assert.match(spoolcast('accounts', '--help').stdout, /^spoolcast accounts - /);
});
