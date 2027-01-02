import { write } from './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanQueue, matchesKey } from '../src/queue.js';
import { selectListed, buildRows, renderRows, selectRows } from '../src/listing.js';
import type { Ledger } from '../src/state.js';

write('queue/chan/_meta.json', { targets: ['youtube', 'facebook'] });
for (const [name, publishAt] of [
  ['early', '2027-03-01 00:00 +08:00'],
  ['late', '2027-03-02 23:59 +08:00'],
  ['after', '2027-03-03 00:00 +08:00'],
  ['waiting', '2027-04-01 12:00 +08:00'],
] as const) {
  write(`queue/chan/${name}.mp4`, '');
  write(`queue/chan/${name}.json`, { title: `Title ${name}`, description: 'd', publishAt, format: 'video' });
}

const posted = (videoId: string, at: string) => ({ status: 'posted' as const, videoId, at });
const ledger: Ledger = {
  'chan/early':  { youtube: posted('y1', '2027-01-01T00:00:00Z'), facebook: posted('f1', '2027-01-01T00:00:00Z') },
  'chan/late':   { youtube: posted('y2', '2027-01-03T00:00:00Z'), facebook: { status: 'failed', error: 'x', at: '2027-01-09T00:00:00Z' } },
  'chan/after':  { youtube: posted('y3', '2027-01-02T00:00:00Z') },
  'gone/clip':   { youtube: posted('y4', '2027-01-04T00:00:00Z') },
};
const NOW = new Date('2027-03-02T00:00:00+08:00');

async function rows() {
  const scan = (await scanQueue())!;
  return (await buildRows(scan.items, ledger, NOW)).rows;
}
const names = (list: Array<{ item: string; target: string }>) => list.map((r) => `${r.item} ${r.target}`);

test('one row per item and target, with the state and title', async () => {
  const all = await rows();
  const row = (item: string, target: string) => all.find((r) => r.item === item && r.target === target)!;
  assert.equal(all.length, 9);
  assert.equal(row('chan/early', 'youtube').state, 'publish time passed');
  assert.equal(row('chan/late', 'youtube').state, 'scheduled');
  assert.equal(row('chan/late', 'facebook').state, 'failed');
  assert.equal(row('chan/late', 'facebook').uploadedAt, null);
  assert.equal(row('chan/waiting', 'youtube').state, 'not uploaded');
  assert.equal(row('chan/early', 'youtube').title, 'Title early');
  assert.equal(row('chan/early', 'youtube').link, 'https://www.youtube.com/watch?v=y1');
  assert.equal(row('gone/clip', 'youtube').title, '(file missing)');
  assert.equal(row('gone/clip', 'youtube').state, 'posted');
});

test('--from and --to include both days and count videos with no publish time', async () => {
  const result = selectRows(await rows(), { from: '2027-03-01', to: '2027-03-02' });
  assert.deepEqual(names(result.rows), [
    'chan/late facebook', 'chan/late youtube', 'chan/early facebook', 'chan/early youtube',
  ]);
  assert.equal(result.unknownTime, 1);
});

test('--from alone and --to alone', async () => {
  const from = selectRows(await rows(), { from: '2027-03-03' }).rows;
  assert.deepEqual([...new Set(from.map((r) => r.item))], ['chan/after', 'chan/waiting']);
  const to = selectRows(await rows(), { to: '2027-03-01' }).rows;
  assert.deepEqual([...new Set(to.map((r) => r.item))], ['chan/early']);
});

test('--last counts videos by newest upload and ignores failed attempts', async () => {
  const result = selectRows(await rows(), { last: 2 });
  assert.deepEqual(names(result.rows), ['gone/clip youtube', 'chan/late facebook', 'chan/late youtube']);
});

test('--channel keeps that channel only', async () => {
  assert.deepEqual(names(selectRows(await rows(), { channel: 'gone' }).rows), ['gone/clip youtube']);
});

test('the header names the timezone', async () => {
  const header = renderRows(await rows(), 'Asia/Manila').split('\n')[0]!;
  assert.match(header, /UPLOADED \(Asia\/Manila\) +PUBLISH \(Asia\/Manila\)/);
});

test('matchesKey takes an exact key or a folder above it, not a name prefix', () => {
  assert.equal(matchesKey('a/b/c', 'a/b/c'), true);
  assert.equal(matchesKey('a/b/c', 'a/b'), true);
  assert.equal(matchesKey('a/bc', 'a/b'), false);
});

test('hand uploads stay listed under --channel once the sites were narrowed to it', () => {
  const row = (item: string) => ({
    item, target: 'youtube', state: 'public' as const, uploadedAt: null,
    publishAt: new Date('2027-01-01T00:00:00Z'), title: '', link: '', online: true,
  });
  const rows = [row('chan/a'), row('by hand')];
  assert.deepEqual(selectListed(rows, { channel: 'chan', online: true }).rows.map((r) => r.item), ['by hand', 'chan/a']);
  assert.deepEqual(selectListed(rows, { channel: 'chan' }).rows.map((r) => r.item), ['chan/a']);
});
