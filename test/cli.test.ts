import { HOME, write } from './setup.js';

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.join(import.meta.dirname, '..');

/** Run the CLI against the temporary home. */
function spoolcast(...args: string[]) {
  return spawnCli(args);
}

function spawnCli(args: string[], env: NodeJS.ProcessEnv = {}, input = '') {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env }, input,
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
    [['check', '--nope'], /Unknown option '--nope'/],
    [['check', 'nochan'], /No video matches "nochan"/],
  ] as const) {
    const result = spoolcast(...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, reason);
  }
});

test('list, check and accounts have their own help', () => {
  assert.match(spoolcast('check', '--help').stdout, /^spoolcast check - /);
  assert.match(spoolcast('list', '--help').stdout, /^spoolcast list - /);
  assert.match(spoolcast('accounts', '--help').stdout, /^spoolcast accounts - /);
});

/** Every path under a folder, sorted. */
const tree = (dir: string) => (fs.readdirSync(dir, { recursive: true }) as string[]).sort();

test('list reads a legacy folder key under the stem key and leaves the ledger as it was', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolcast-legacy-'));
  const put = (relative: string, content: unknown) => {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  };
  put('queue/chan/_meta.json', { targets: ['youtube'] });
  put('queue/chan/sub/clip.mp4', '');
  put('queue/chan/sub/meta.json', {
    title: 'Old clip', description: 'd', publishAt: '2020-01-01 00:00 +08:00', format: 'video',
  });
  const state = put('queue/state.json', {
    'chan/sub': { youtube: { status: 'posted', videoId: 'vid-1', at: '2019-12-01T00:00:00.000Z' } },
  });
  const bytes = fs.readFileSync(state);
  const files = tree(home);

  const result = spawnCli(['list'], { SPOOLCAST_HOME: home });

  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout.split('\n').filter((line) => line.startsWith('chan/'));
  assert.equal(rows.length, 1, result.stdout);
  assert.match(rows[0]!, /^chan\/sub\/clip +youtube +publish time passed .*Old clip .*vid-1/);
  assert.deepEqual(fs.readFileSync(state), bytes);
  assert.deepEqual(tree(home), files);
});

// Empty input stops the command before any request to Facebook.
test('auth facebook exits 1 and says so when input ends at the token question', () => {
  const result = spawnCli(['auth', 'facebook'], { FB_APP_ID: '1', FB_APP_SECRET: 'app-secret-value' });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /auth:facebook failed: Input ended before an answer was given\. Nothing saved\./);
});
