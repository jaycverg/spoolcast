import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVideo, lineChanges, type LiveVideo } from '../src/diff.js';
import type { ResolvedMeta } from '../src/manifest.js';

const NOW = new Date('2027-03-01T00:00:00Z');
const DUE = '2027-03-05T00:00:00.000Z';

const meta = (over: Partial<ResolvedMeta> = {}): ResolvedMeta => ({
  title: 'Title', description: 'One\nTwo', tags: ['a', 'b'], categoryId: '22', publishAtUTC: DUE,
  publishAtUnix: Date.parse(DUE) / 1000, madeForKids: false, playlistId: null, format: 'video', ...over,
});
const live = (over: Partial<LiveVideo> = {}): LiveVideo => ({
  id: 'v', title: 'Title', description: 'One\nTwo', tags: ['b', 'a'], madeForKids: false,
  state: 'scheduled', publishAt: new Date(DUE), uploadedAt: null, views: 0, likes: 0,
  processing: 'done', url: 'u', ...over,
});
const fields = (m: ResolvedMeta, v: LiveVideo, platform: 'youtube' | 'facebook' = 'youtube', now = NOW) =>
  compareVideo(m, platform, v, now).map((d) => d.field);

test('a matching post has no differences, whatever the tag order, line endings or trailing spaces', () => {
  assert.deepEqual(fields(meta(), live({ description: 'One  \r\nTwo \n' })), []);
});

test('each field that differs is reported with both values', () => {
  const differences = compareVideo(meta(), 'youtube', live({
    title: 'Other', description: 'One\n Two', tags: ['a'], madeForKids: true,
    publishAt: new Date('2027-03-05T00:00:01Z'),
  }), NOW);
  assert.deepEqual(differences.map((d) => d.field), ['publish time', 'title', 'description', 'tags', 'made for kids']);
  assert.deepEqual(differences[1], { field: 'title', queue: 'Title', site: 'Other' });
  assert.equal(differences[0]!.queue, DUE);
  assert.equal(differences[4]!.site, 'yes');
});

test('unreported made-for-kids and unfinished or failed processing are differences', () => {
  assert.deepEqual(fields(meta(), live({ madeForKids: null })), ['made for kids']);
  assert.deepEqual(fields(meta(), live({ processing: 'pending' })), ['processing']);
  assert.deepEqual(
    compareVideo(meta(), 'youtube', live({ processing: 'failed', processingNote: 'codec' }), NOW),
    [{ field: 'processing', queue: 'finished', site: 'failed (codec)' }],
  );
});

test('a YouTube Short is expected with the #Shorts line, Facebook is not', () => {
  const short = meta({ format: 'short' });
  assert.deepEqual(fields(short, live({ description: 'One\nTwo\n\n#Shorts' })), []);
  assert.deepEqual(fields(short, live()), ['description']);
  assert.deepEqual(fields(short, live({ title: null, tags: [], madeForKids: null }), 'facebook'), []);
});

test('Facebook compares the title of a full video, not tags or made for kids', () => {
  const posted = live({ title: null, tags: [], madeForKids: null });
  assert.deepEqual(fields(meta(), posted, 'facebook'), ['title']);
});

test('the time is compared only while the video is not public', () => {
  assert.deepEqual(fields(meta(), live({ state: 'public', publishAt: new Date('2027-02-01T00:00:00Z') })), []);
});

test('a video still private more than 15 minutes after its time differs', () => {
  const at = (minutes: number) => new Date(Date.parse(DUE) + minutes * 60_000);
  for (const state of ['scheduled', 'private', 'unlisted'] as const) {
    const video = live({ state, publishAt: state === 'scheduled' ? new Date(DUE) : null });
    assert.deepEqual(fields(meta(), video, 'youtube', at(15)), [], state);
    assert.deepEqual(fields(meta(), video, 'youtube', at(16)), ['state'], state);
  }
});

test('a private video with no schedule and a future time differs', () => {
  assert.deepEqual(
    compareVideo(meta(), 'youtube', live({ state: 'private', publishAt: null }), NOW).map((d) => d.site),
    ['not scheduled'],
  );
});

test('lineChanges matches lines up before comparing them', () => {
  assert.deepEqual(lineChanges('a  \r\nb\n', 'a\nb'), []);
  assert.deepEqual(lineChanges('a\nb\nc', 'new\na\nb\nc'), [{ to: { line: 1, text: 'new' } }]);
  assert.deepEqual(lineChanges('a\nb\nc', 'a\nc'), [{ from: { line: 2, text: 'b' } }]);
  assert.deepEqual(lineChanges('a\nb\nc\nd', 'a\nB\nc\nd\ne'), [
    { from: { line: 2, text: 'b' }, to: { line: 2, text: 'B' } },
    { to: { line: 5, text: 'e' } },
  ]);
});
