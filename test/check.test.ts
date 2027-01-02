import { write } from './setup.js';
import { fakeFetch } from './fake-graph.js';
import { fakeYouTube } from './fake-youtube.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkVideos, isBad, renderCheck } from '../src/check-report.js';
import { createGraph } from '../src/facebook-live.js';
import { scanQueue } from '../src/queue.js';
import { createSites } from '../src/sites.js';
import { addLive, BY_HAND } from '../src/online.js';
import { buildRows, renderRows, selectRows } from '../src/listing.js';
import type { Ledger } from '../src/state.js';

const NOW = new Date('2027-03-01T00:00:00Z');
const DUE = '2027-03-05T00:00:00Z';

write('queue/chan/_meta.json', { targets: ['youtube', 'facebook'] });
for (const name of ['clip', 'removed', 'broken', 'waiting', 'stuck']) {
  write(`queue/chan/${name}.mp4`, '');
  write(`queue/chan/${name}.json`, {
    title: `Title ${name}`, description: `About ${name}`, format: 'video',
    publishAt: name === 'stuck' ? '2027-02-01 00:00 +08:00' : DUE,
  });
}

const posted = (videoId: string) => ({ status: 'posted' as const, videoId, at: '2027-01-01T00:00:00Z' });
const ledger: Ledger = {
  'chan/clip':    { youtube: posted('y-clip'), facebook: posted('f-clip') },
  'chan/removed': { youtube: posted('y-gone'), facebook: posted('f-gone') },
  'chan/broken':  { youtube: { status: 'failed', error: 'boom access_token=abc', at: '2027-01-01T00:00:00Z' } },
  'chan/stuck':   { youtube: posted('y-stuck') },
  'old/clip':     { youtube: posted('y-old') },
};

const video = (name: string, over: object = {}) => ({
  snippet: { title: `Title ${name}`, description: `About ${name}`, publishedAt: '2027-01-01T00:00:00Z' },
  status:  { privacyStatus: 'private', publishAt: DUE, uploadStatus: 'processed', selfDeclaredMadeForKids: false },
  statistics: { viewCount: '9', likeCount: '2' },
  ...over,
});
const YOUTUBE = {
  'y-clip':  video('clip'),
  'y-stuck': video('stuck', { status: { privacyStatus: 'private', uploadStatus: 'processed', selfDeclaredMadeForKids: false } }),
  'y-hand':  video('clip'),
};

function sites({ facebookDown = false } = {}) {
  const node = { id: 'f-clip', title: 'Title clip', description: 'About clip', published: false,
    created_time: '2027-01-01T00:00:00+0000', status: { video_status: 'ready' } };
  const down = { error: { message: 'Expired fb-page-token', code: 190 } };
  const { fetch } = fakeFetch({
    '/201/videos': () => (facebookDown ? down : { data: [] }),
    '/201/scheduled_posts': () => (facebookDown ? down : { data: [{
      scheduled_publish_time: Date.parse(DUE) / 1000,
      attachments: { data: [{ media_type: 'video', target: { id: 'f-clip' } }] },
    }] }),
    '/f-clip': () => node,
  });
  return createSites({
    store: {
      youtube:  { main: { refresh_token: 'yt-refresh-token' } },
      facebook: { page: { page_id: '201', page_token: 'fb-page-token' } },
    },
    youtube: async () => fakeYouTube(YOUTUBE).client,
    graph:   createGraph(fetch),
  });
}

const items = async () => (await scanQueue())!.items;
const statuses = (lines: Array<{ item: string; target: string; status: string }>) =>
  Object.fromEntries(lines.map((l) => [`${l.item} ${l.target}`, l.status]));

test('each video and target gets its status', async () => {
  const { lines, problems } = await checkVideos(await items(), ledger, sites(), NOW);
  assert.deepEqual(problems, []);
  assert.deepEqual(statuses(lines), {
    'chan/broken facebook':  'not uploaded',
    'chan/broken youtube':   'failed',
    'chan/clip facebook':    'matches',
    'chan/clip youtube':     'matches',
    'chan/removed facebook': 'not found',
    'chan/removed youtube':  'not found',
    'chan/stuck facebook':   'not uploaded',
    'chan/stuck youtube':    'differs',
    'chan/waiting facebook': 'not uploaded',
    'chan/waiting youtube':  'not uploaded',
    'old/clip youtube':      'file missing, not compared',
  });
  assert.deepEqual(lines.filter(isBad).map((l) => l.status).sort(), ['differs', 'failed', 'not found', 'not found']);
  const report = renderCheck(lines);
  assert.match(report, /chan\/stuck youtube: differs\n {2}state: queue "public since 2027-02-01 00:00" \| site "still private"/);
  assert.match(report, /chan\/broken youtube: failed \(boom access_token=\[redacted\]\)/);
});

test('one unreadable target is reported without its token and the other is still compared', async () => {
  const { lines, problems } = await checkVideos(await items(), ledger, sites({ facebookDown: true }), NOW, 'chan/clip');
  assert.deepEqual(statuses(lines), { 'chan/clip facebook': 'not read', 'chan/clip youtube': 'matches' });
  assert.deepEqual(problems, ['could not read facebook: Facebook: Expired [redacted] (code 190)']);
});

test('a target with no saved account could not be read', async () => {
  const none = createSites({ store: {}, youtube: async () => fakeYouTube({}).client, graph: createGraph(fakeFetch({}).fetch) });
  const { lines, problems } = await checkVideos(await items(), ledger, none, NOW, 'chan/clip');
  assert.deepEqual(lines.map((l) => l.status), ['not read', 'not read']);
  assert.equal(problems.length, 2);
  assert.match(problems[0]!, /^could not read chan\/clip for facebook: No facebook accounts authorized/);
});

test('a key that matches nothing is refused', async () => {
  await assert.rejects(checkVideos(await items(), ledger, sites(), NOW, 'chan/cli'), /No video matches "chan\/cli"/);
});

async function online(options = {}) {
  const { rows } = await buildRows(await items(), ledger, NOW);
  return addLive(rows, ledger, sites(options), NOW);
}

test('list --online takes state, views and hand uploads from the site', async () => {
  const { rows, problems } = await online();
  assert.deepEqual(problems, []);
  const row = (item: string, target: string) => rows.find((r) => r.item === item && r.target === target)!;
  assert.deepEqual([row('chan/clip', 'youtube').state, row('chan/clip', 'youtube').views, row('chan/clip', 'youtube').likes],
    ['scheduled', 9, 2]);
  assert.equal(row('chan/removed', 'youtube').state, 'not found');
  assert.equal(row('chan/removed', 'facebook').state, 'not found');
  assert.equal(row('chan/stuck', 'youtube').state, 'private');
  assert.equal(row('chan/broken', 'youtube').state, 'failed');
  assert.equal(row('old/clip', 'youtube').state, 'not found');
  assert.deepEqual(rows.filter((r) => r.item === BY_HAND).map((r) => [r.target, r.title, r.state, r.notes]),
    [['youtube', 'Title clip', 'scheduled', ['possible copy']]]);
  assert.deepEqual(row('chan/clip', 'youtube').notes, ['possible copy']);
  assert.deepEqual(row('chan/clip', 'facebook').notes, []);
  assert.match(renderRows(rows, 'Asia/Manila', true), /VIEWS +LIKES +NOTE +TITLE/);
  assert.doesNotMatch(renderRows(rows, 'Asia/Manila'), /VIEWS/);
});

test('a video another channel uploaded to a shared account is not a hand upload', async () => {
  const { rows } = await buildRows(await items(), ledger, NOW);
  const narrowed = rows.filter((r) => r.item.startsWith('old/'));
  // y-hand belongs to another channel; y-stuck is left unknown, so it alone is a hand upload.
  const { 'chan/stuck': _, ...rest } = ledger;
  const shared = { ...rest, 'other/clip': { youtube: posted('y-hand') } };
  const live = await addLive(narrowed, shared, sites(), NOW);
  assert.deepEqual(live.rows.filter((r) => r.item === BY_HAND).map((r) => r.link), ['https://www.youtube.com/watch?v=y-stuck']);
});

test('list --online keeps the other targets when one cannot be read, and never says not found for it', async () => {
  const { rows, problems } = await online({ facebookDown: true });
  assert.deepEqual(problems, ['could not read facebook: Facebook: Expired [redacted] (code 190)']);
  assert.deepEqual(
    rows.filter((r) => r.target === 'facebook').map((r) => r.state).sort(),
    ['not read', 'not read', 'not uploaded', 'not uploaded', 'not uploaded'],
  );
  assert.equal(rows.find((r) => r.item === 'chan/clip' && r.target === 'youtube')!.state, 'scheduled');
});

test('--last orders a public video with no upload time by its publish time, and counts hand uploads', () => {
  const row = (item: string, publishAt: string, over: object = {}) => ({
    item, target: 'youtube', state: 'public' as const, uploadedAt: null,
    publishAt: new Date(publishAt), title: '', link: '', online: true, ...over,
  });
  const rows = [
    row('chan/a', '2027-01-03T00:00:00Z'),
    row(BY_HAND, '2027-01-05T00:00:00Z', { video: 'youtube:main one' }),
    row(BY_HAND, '2027-01-01T00:00:00Z', { video: 'youtube:main two' }),
  ];
  assert.deepEqual(selectRows(rows, { last: 2 }).rows.map((r) => r.video ?? r.item), ['youtube:main one', 'chan/a']);
});
