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

/** A new home holding these files. */
function homeWith(files: Record<string, unknown>): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolcast-cli-'));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return home;
}

const meta = { title: 'A clip', description: 'd', publishAt: '2030-01-01 00:00 +08:00', format: 'video' };

// With nothing posted and no saved logins, no request is made.
test('check exits 1 for a failed upload and 0 when videos were only never uploaded', () => {
  const files = { 'queue/chan/_meta.json': { targets: ['youtube'] }, 'queue/chan/clip.mp4': '', 'queue/chan/clip.json': meta };
  const never = spawnCli(['check'], { SPOOLCAST_HOME: homeWith(files) });
  assert.equal(never.status, 0, never.stderr);
  assert.match(never.stdout, /chan\/clip youtube: not uploaded/);

  const failed = spawnCli(['check'], { SPOOLCAST_HOME: homeWith({
    ...files,
    'queue/state.json': { 'chan/clip': { youtube: { status: 'failed', error: 'boom', at: '2027-01-01T00:00:00.000Z' } } },
  }) });
  assert.equal(failed.status, 1, failed.stdout);
  assert.match(failed.stdout, /chan\/clip youtube: failed \(boom\)/);
});

// With no saved logins each target that is read says so, which shows what was read.
test('list --online reads every declared target of the channels in scope', () => {
  const home = homeWith({
    'queue/one/_meta.json': { targets: ['youtube:first'] },
    'queue/one/clip.mp4': '', 'queue/one/clip.json': meta,
    'queue/two/_meta.json': { targets: ['youtube:second'] },
    'queue/two/clip.mp4': '', 'queue/two/clip.json': meta,
    'queue/empty/_meta.json': { targets: ['facebook:third'] },
  });
  const read = (...args: string[]) => {
    const result = spawnCli(['list', '--online', ...args], { SPOOLCAST_HOME: home });
    assert.equal(result.status, 1, result.stdout);
    return {
      rows:    result.stdout.split('\n').filter((l) => /^(one|two|empty)\//.test(l)).map((l) => l.split(' ')[0]),
      targets: result.stderr.split('\n').flatMap((l) => l.match(/^could not read (\S+): /)?.[1] ?? []).sort(),
    };
  };
  assert.deepEqual(read(), { rows: ['one/clip', 'two/clip'], targets: ['facebook:third', 'youtube:first', 'youtube:second'] });
  assert.deepEqual(read('--channel', 'one'), { rows: ['one/clip'], targets: ['youtube:first'] });
  assert.deepEqual(read('--channel', 'empty'), { rows: [], targets: ['facebook:third'] });
});

// Empty input stops the command before any request to Facebook.
test('auth facebook exits 1 and says so when input ends at the token question', () => {
  const result = spawnCli(['auth', 'facebook'], { FB_APP_ID: '1', FB_APP_SECRET: 'app-secret-value' });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /auth:facebook failed: Input ended before an answer was given\. Nothing saved\./);
});

test('update has its own help, rejects unknown flags and refuses a bad saved file', () => {
  assert.match(spoolcast('update', '--help').stdout, /^spoolcast update - /);
  const flag = spoolcast('update', 'chan', '--wrtie');
  assert.equal(flag.status, 1);
  assert.match(flag.stderr, /Unknown option '--wrtie'/);
  const restored = spoolcast('update', '--restore', path.join(HOME, 'queue/chan/clip.json'), '--write');
  assert.equal(restored.status, 1);
  assert.match(restored.stderr, /update failed: Not a saved file of update, nothing was done/);
});

test('update on a video that was never uploaded exits 0 and writes nothing', () => {
  const home = homeWith({ 'queue/chan/_meta.json': { targets: ['youtube'] }, 'queue/chan/clip.mp4': '', 'queue/chan/clip.json': meta });
  const files = tree(home);
  const result = spawnCli(['update', 'chan', '--write'], { SPOOLCAST_HOME: home });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /chan\/clip youtube: not uploaded/);
  assert.deepEqual(tree(home), files);
});

// With a failed entry only, no request is made.
test('update exits 1 for a failed upload', () => {
  const home = homeWith({
    'queue/chan/_meta.json': { targets: ['youtube'] }, 'queue/chan/clip.mp4': '', 'queue/chan/clip.json': meta,
    'queue/state.json': { 'chan/clip': { youtube: { status: 'failed', error: 'boom', at: '2027-01-01T00:00:00.000Z' } } },
  });
  const result = spawnCli(['update', 'chan'], { SPOOLCAST_HOME: home });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stdout, /chan\/clip youtube: failed \(boom\)/);
});

test('list, check and update exit 1 when a channel folder has no meta file', () => {
  const home = homeWith({
    'queue/chan/_meta.json': { targets: ['youtube'] }, 'queue/chan/clip.mp4': '', 'queue/chan/clip.json': meta,
    'queue/bare/clip.mp4': '',
  });
  for (const args of [['list'], ['check'], ['update', 'chan']]) {
    const result = spawnCli(args, { SPOOLCAST_HOME: home });
    assert.equal(result.status, 1, `${args[0]}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /^\[skip\] bare: /m, args[0]);
    assert.match(result.stdout, /chan\/clip[ :]/, args[0]);
  }
});

test('the overview separates every usage line from its description', () => {
  assert.match(spoolcast('--help').stdout, /\n {2}spoolcast help \[run\|list\|check\|update\|accounts\|auth\]\n +Show help/);
});
