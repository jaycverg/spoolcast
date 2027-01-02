import './setup.js';
import { fakeFetch } from './fake-graph.js';
import { fakeYouTube } from './fake-youtube.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGraph, getFacebookVideos, listFacebookVideos } from '../src/facebook-live.js';
import { getYouTubeVideos, listYouTubeVideos } from '../src/youtube-live.js';

const ACCOUNT = { page_id: '201', page_token: 'page-token-value' };
const DUE = Date.parse('2027-03-05T00:00:00Z') / 1000;
const node = (id: string, over: object = {}) => ({
  id, description: `about ${id}`, created_time: '2027-01-01T00:00:00+0000', published: false,
  status: { video_status: 'ready', publishing_phase: { publish_status: 'scheduled' } }, ...over,
});
const scheduled = (...ids: string[]) => ({
  data: ids.map((id) => ({
    scheduled_publish_time: DUE,
    attachments: { data: [{ media_type: 'video', target: { id } }] },
  })),
});

test('a second page of published videos and of scheduled posts is read', async () => {
  const next = (path: string) => `https://graph.facebook.com/v21.0${path}?after=x&access_token=page-token-value`;
  const { fetch, calls } = fakeFetch({
    '/201/videos': (url) => url.searchParams.has('after')
      ? { data: [node('p2', { published: true })] }
      : { data: [node('p1', { published: true, views: 4 })], paging: { next: next('/201/videos') } },
    '/201/scheduled_posts': (url) => url.searchParams.has('after')
      ? scheduled('s2')
      : { ...scheduled('s1'), paging: { next: next('/201/scheduled_posts') } },
    '/': (url) => Object.fromEntries(url.searchParams.get('ids')!.split(',').map((id) => [id, node(id)])),
  });
  const videos = await listFacebookVideos(createGraph(fetch), ACCOUNT, ['p1']);
  assert.deepEqual([...videos.keys()], ['p1', 'p2', 's1', 's2']);
  assert.equal(videos.get('p1')!.state, 'public');
  assert.equal(videos.get('p1')!.views, 4);
  assert.equal(videos.get('s2')!.state, 'scheduled');
  assert.equal(videos.get('s2')!.publishAt!.getTime(), DUE * 1000);
  assert.ok(calls.every((c) => !c.url.includes('page-token-value')));
});

test('a published video keeps its publish time and a finished upload is told from a failed one', async () => {
  const { fetch } = fakeFetch({
    '/201/scheduled_posts': () => ({ data: [] }),
    '/': () => ({
      a: node('a', { published: true, permalink_url: '/reel/a/', status: {
        video_status: 'error', publishing_phase: { publish_time: '2027-01-02T04:00:17+0000' } } }),
      b: node('b', { status: { video_status: 'processing' } }),
    }),
  });
  const videos = await getFacebookVideos(createGraph(fetch), ACCOUNT, ['a', 'b']);
  assert.equal(videos.get('a')!.publishAt!.toISOString(), '2027-01-02T04:00:17.000Z');
  assert.equal(videos.get('a')!.processing, 'failed');
  assert.equal(videos.get('a')!.url, 'https://www.facebook.com/reel/a/');
  assert.equal(videos.get('b')!.processing, 'pending');
  assert.equal(videos.get('b')!.state, 'private');
});

test('a missing id in a batch leaves only that id out', async () => {
  const gone = { error: { message: 'gone', code: 100, error_subcode: 33 } };
  const { fetch } = fakeFetch({
    '/201/scheduled_posts': () => scheduled('a'),
    '/': () => gone,
    '/a': () => node('a'),
    '/b': () => node('b'),
  });
  const videos = await getFacebookVideos(createGraph(fetch), ACCOUNT, ['a', 'gone', 'b']);
  assert.deepEqual([...videos.keys()], ['a', 'b']);
});

test('an id the batch leaves out or answers with another node is read by itself', async () => {
  const { fetch, calls } = fakeFetch({
    '/201/scheduled_posts': () => ({ data: [] }),
    // `a` answered, `b` left out, `c` with another node, `d` null, and `gone` left out.
    '/': () => ({ a: node('a'), c: node('a'), d: null }),
    '/b': () => node('b'),
    '/c': () => node('c'),
    '/d': () => node('d'),
  });
  const videos = await getFacebookVideos(createGraph(fetch), ACCOUNT, ['a', 'b', 'c', 'd', 'gone', 'b']);
  assert.deepEqual([...videos.keys()], ['a', 'b', 'c', 'd']);
  assert.deepEqual(calls.map((c) => c.path).slice(2), ['/b', '/c', '/d', '/gone']);
});

test('an empty batch reply reads every id by itself', async () => {
  const { fetch } = fakeFetch({ '/201/scheduled_posts': () => ({ data: [] }), '/': () => ({}), '/a': () => node('a') });
  assert.deepEqual([...(await getFacebookVideos(createGraph(fetch), ACCOUNT, ['a'])).keys()], ['a']);
});

test('a single read answered with another video or none is a failed read, not a missing video', async () => {
  for (const [answer, reason] of [[node('z'), /read of video a with video z/], [{}, /read of video a with no video/], [null, /read of video a with no video/]] as const) {
    const { fetch } = fakeFetch({ '/201/scheduled_posts': () => ({ data: [] }), '/': () => ({}), '/a': () => answer });
    await assert.rejects(getFacebookVideos(createGraph(fetch), ACCOUNT, ['a']), reason);
  }
});

test('any other error on a single id is a failed read, not a missing video', async () => {
  const { fetch } = fakeFetch({
    '/201/scheduled_posts': () => ({ data: [] }),
    '/': () => ({ error: { message: 'batch', code: 1 } }),
    '/a': () => ({ error: { message: 'Please slow down', code: 100, error_subcode: 99 } }),
  });
  await assert.rejects(getFacebookVideos(createGraph(fetch), ACCOUNT, ['a']), /Please slow down/);
});

test('ids are read 50 at a time', async () => {
  const ids = Array.from({ length: 51 }, (_, i) => `id${i}`);
  const batches: number[] = [];
  const { fetch } = fakeFetch({
    '/201/scheduled_posts': () => ({ data: [] }),
    '/': (url) => {
      const asked = url.searchParams.get('ids')!.split(',');
      batches.push(asked.length);
      return Object.fromEntries(asked.map((id) => [id, node(id)]));
    },
  });
  assert.equal((await getFacebookVideos(createGraph(fetch), ACCOUNT, ids)).size, 51);
  assert.deepEqual(batches, [50, 1]);

  const youtube = fakeYouTube(Object.fromEntries(ids.map((id) => [id, {}])));
  assert.equal((await getYouTubeVideos(youtube.client, ids)).size, 51);
  assert.deepEqual(youtube.reads.map((r) => r.length), [50, 1]);
});

test('YouTube reads every playlist page plus the ids the playlist lacks', async () => {
  const youtube = fakeYouTube({ a: {}, b: {}, c: {} }, [['a'], ['b']]);
  const videos = await listYouTubeVideos(youtube.client, ['c', 'a', 'removed']);
  assert.deepEqual([...videos.keys()], ['a', 'b', 'c']);
  assert.deepEqual(youtube.reads, [['a', 'b', 'c', 'removed']]);
});

/** A refusal shaped like the API client's error. */
const refusal = (reason: string) =>
  Object.assign(new Error(`refused: ${reason}`), { response: { data: { error: { errors: [{ reason }] } } } });

function refusingPlaylist(reason: string, onPage = 0) {
  const youtube = fakeYouTube({ a: {}, b: {} }, [['a'], ['b']]);
  const read = youtube.client.playlistItems.list.bind(youtube.client.playlistItems) as (p: object) => Promise<unknown>;
  youtube.client.playlistItems.list = (async (params: { pageToken?: string }) => {
    if (Number(params.pageToken ?? 0) === onPage) throw refusal(reason);
    return read(params);
  }) as never;
  return youtube.client;
}

test('a channel with no uploads playlist has no uploads, and the asked ids are still read', async () => {
  assert.deepEqual([...(await listYouTubeVideos(refusingPlaylist('playlistNotFound'), [])).keys()], []);
  assert.deepEqual([...(await listYouTubeVideos(refusingPlaylist('playlistNotFound'), ['b'])).keys()], ['b']);
});

test('any other refusal of the playlist, or losing it part way, is a failed read', async () => {
  await assert.rejects(listYouTubeVideos(refusingPlaylist('playlistItemsNotAccessible'), []), /playlistItemsNotAccessible/);
  await assert.rejects(listYouTubeVideos(refusingPlaylist('playlistNotFound', 1), []), /playlistNotFound/);
});

test('YouTube publishedAt is the upload time until public, then the publish time', async () => {
  const at = '2027-01-01T00:00:00Z';
  const youtube = fakeYouTube({
    waiting: { snippet: { publishedAt: at }, status: { privacyStatus: 'private', publishAt: '2027-03-05T00:00:00Z', uploadStatus: 'processed' } },
    out:     { snippet: { publishedAt: at }, status: { privacyStatus: 'public', uploadStatus: 'rejected', rejectionReason: 'claim' } },
  });
  const videos = await getYouTubeVideos(youtube.client, ['waiting', 'out']);
  const waiting = videos.get('waiting')!, out = videos.get('out')!;
  assert.deepEqual([waiting.state, waiting.uploadedAt!.toISOString(), waiting.publishAt!.toISOString(), waiting.processing],
    ['scheduled', '2027-01-01T00:00:00.000Z', '2027-03-05T00:00:00.000Z', 'done']);
  assert.deepEqual([out.state, out.uploadedAt, out.publishAt!.toISOString(), out.processing, out.processingNote],
    ['public', null, '2027-01-01T00:00:00.000Z', 'failed', 'claim']);
});
