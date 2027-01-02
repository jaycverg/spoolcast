import { HOME, write } from './setup.js';
import { fakeFetch, type Call } from './fake-graph.js';
import { fakeYouTube } from './fake-youtube.js';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { google, type youtube_v3 } from 'googleapis';
import { createGraph } from '../src/facebook-live.js';
import { createSites } from '../src/sites.js';
import { updateYouTubeVideo, type YouTubeVideo } from '../src/youtube-live.js';
import { checkVideos, renderCheck } from '../src/check-report.js';
import { scanQueue } from '../src/queue.js';
import { refusal, restorePosts, updateFromQueue, type UpdateDeps } from '../src/update-report.js';
import { readSaved, savePosts, type SavedPost } from '../src/saved-values.js';
import type { LiveVideo } from '../src/diff.js';
import type { Ledger } from '../src/state.js';

const LIMIT = { timeout: 10_000 };
const NOW = new Date('2027-03-01T00:00:00Z');
const DUE = '2027-03-05T00:00:00Z';
const LATER = '2027-03-06T00:00:00Z';
const minutes = (n: number, from = NOW) => new Date(from.getTime() + n * 60_000);

const META = { title: 'Title', description: 'Line one\nLine two', tags: ['a', 'b'], format: 'video', publishAt: DUE };
write('queue/chan/_meta.json', { targets: ['youtube', 'facebook'] });
write('queue/chan/clip.mp4', '');
write('queue/chan/clip.json', META);
write('queue/chan/other.mp4', '');
write('queue/chan/other.json', META);
write('queue/tube/_meta.json', { targets: ['youtube'] });
write('queue/tube/short.mp4', '');
write('queue/tube/short.json', { ...META, format: 'short' });

const posted = (videoId: string) => ({ status: 'posted' as const, videoId, at: '2027-01-01T00:00:00Z' });
const LEDGER: Ledger = {
  'chan/clip':  { youtube: posted('y-clip'), facebook: posted('f-clip') },
  'chan/other': { youtube: posted('y-other'), facebook: posted('f-other') },
  'tube/short': { youtube: posted('y-short') },
};

const resource = (): youtube_v3.Schema$Video => ({
  snippet: {
    title: 'Title', description: 'Line one\nLine two', tags: ['b', 'a'], categoryId: '27',
    defaultLanguage: 'en', defaultAudioLanguage: 'en-PH', publishedAt: '2027-01-01T00:00:00Z',
  },
  status: {
    privacyStatus: 'private', publishAt: DUE, uploadStatus: 'processed', license: 'creativeCommon',
    embeddable: true, publicStatsViewable: false, selfDeclaredMadeForKids: false, madeForKids: false,
  },
});

interface Reel { title: string; description: string; at: number; published: boolean }

/** Both sites holding what the queue says, and everything `update` is given. */
function world(ledger: Ledger = LEDGER) {
  const reel = (): Reel => ({ title: 'Title', description: 'Line one\nLine two', at: Date.parse(DUE) / 1000, published: false });
  const yt: Record<string, youtube_v3.Schema$Video> = { 'y-clip': resource(), 'y-other': resource(), 'y-short': resource() };
  yt['y-short']!.snippet!.description = 'Line one\nLine two\n\n#Shorts';
  const fb: Record<string, Reel> = { 'f-clip': reel(), 'f-other': reel() };
  const fail: { post?: string; read?: string; ignorePost?: boolean } = {};

  const node = (id: string) => ({
    id, title: fb[id]!.title, description: fb[id]!.description, published: fb[id]!.published,
    created_time: '2027-01-01T00:00:00+0000', status: { video_status: 'ready' },
  });
  const one = (id: string) => (_url: URL, _auth: string | undefined, call: Call) => {
    if (call.method !== 'POST') {
      if (fail.read === id) return { error: { message: 'Try again', code: 2 } };
      return fb[id] ? node(id) : { error: { message: 'Object does not exist', code: 100, error_subcode: 33 } };
    }
    if (fail.post === id) return { error: { message: 'Not allowed for fb-page-token', code: 200 } };
    if (!fail.ignorePost) {
      if (call.body['description'] !== undefined) fb[id]!.description = call.body['description'];
      if (call.body['scheduled_publish_time']) fb[id]!.at = Number(call.body['scheduled_publish_time']);
    }
    return { success: true };
  };
  const graph = fakeFetch({
    '/201/scheduled_posts': () => ({ data: Object.entries(fb).filter(([, r]) => !r.published).map(([id, r]) => ({
      scheduled_publish_time: r.at,
      attachments: { data: [{ media_type: 'video', target: { id } }] },
    })) }),
    '/': (url) => {
      const ids = url.searchParams.get('ids')!.split(',');
      if (fail.read && ids.includes(fail.read)) return { error: { message: 'Try again', code: 2 } };
      return Object.fromEntries(ids.filter((id) => fb[id]).map((id) => [id, node(id)]));
    },
    '/f-clip': one('f-clip'),
    '/f-other': one('f-other'),
  });
  const youtube = fakeYouTube(yt);

  const clock = { now: NOW };
  const waits: number[] = [];
  const out: string[] = [];
  const hooks: { onSaved?: () => void } = {};
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolcast-saved-'));
  const deps: UpdateDeps = {
    sites: createSites({
      store: {
        youtube:  { main: { refresh_token: 'yt-refresh-token' } },
        facebook: { page: { page_id: '201', page_token: 'fb-page-token' } },
      },
      youtube: async () => youtube.client,
      graph:   createGraph(graph.fetch),
    }),
    now:   () => clock.now,
    wait:  async (ms) => { waits.push(ms); },
    saveDir,
    print: (line) => {
      out.push(line);
      if (line.startsWith('Saved the current values')) hooks.onSaved?.();
    },
  };
  const posts = () => graph.calls.filter((c) => c.method === 'POST');
  const saved = () => fs.readdirSync(saveDir).sort().map((name) => path.join(saveDir, name));
  return {
    yt, fb, fail, youtube, graph, clock, waits, out, hooks, saveDir, deps, posts, saved,
    text: () => out.join('\n'),
    /** Every write request either site received. */
    writes: () => youtube.updates.length + posts().length,
  };
}
type World = ReturnType<typeof world>;

const items = async () => (await scanQueue())!.items;
const update = async (w: World, write: boolean, key = 'chan/clip', ledger = LEDGER) =>
  updateFromQueue(await items(), ledger, key, write, w.deps);
const restore = async (w: World, file: string, write: boolean) =>
  restorePosts(await readSaved(file), await items(), write, w.deps);

/** Old values on both sites for the time, description, title and tags. */
function stale(w: World, id = 'clip') {
  const video = w.yt[`y-${id}`]!;
  video.status!.publishAt = LATER;
  video.snippet!.description = 'Line one\nOld line';
  video.snippet!.title = 'Old title';
  video.snippet!.tags = ['a'];
  w.fb[`f-${id}`]!.at = Date.parse(LATER) / 1000;
  w.fb[`f-${id}`]!.description = 'Line one\nOld line';
}

test('a preview shows old and new values and writes nothing', LIMIT, async () => {
  const w = world();
  stale(w);
  assert.deepEqual(await update(w, false), { ok: true, problems: [] });
  assert.equal(w.writes(), 0);
  assert.deepEqual(w.saved(), []);
  assert.match(w.text(), /chan\/clip youtube: would change\n {2}publish time: 2027-03-06 08:00 → 2027-03-05 08:00\n {2}title: "Old title" → "Title"\n {2}description, line 2: "Old line" → "Line two"\n {2}tags: "a" → "a, b"\n/);
  assert.match(w.text(), /chan\/clip facebook: would change\n {2}publish time: .*\n {2}description, line 2: .*\nchan\/clip youtube/);
  assert.match(w.text(), /2 would change\nNothing was changed\. Add --write/);
});

test('--write saves the old values, sends whole parts and reads them back', LIMIT, async () => {
  const w = world();
  stale(w);
  assert.deepEqual(await update(w, true), { ok: true, problems: [] });

  assert.deepEqual(w.youtube.updates, [{
    part: ['snippet', 'status'],
    requestBody: {
      id: 'y-clip',
      snippet: {
        title: 'Title', description: 'Line one\nLine two', tags: ['a', 'b'], categoryId: '27',
        defaultLanguage: 'en', defaultAudioLanguage: 'en-PH',
      },
      status: {
        privacyStatus: 'private', publishAt: new Date(DUE).toISOString(), license: 'creativeCommon',
        embeddable: true, publicStatsViewable: false, selfDeclaredMadeForKids: false,
      },
    },
  }]);
  assert.deepEqual(w.posts().map((c) => [c.path, c.body, c.authorization]), [[
    '/f-clip',
    { scheduled_publish_time: String(Date.parse(DUE) / 1000), description: 'Line one\nLine two' },
    'Bearer fb-page-token',
  ]]);

  const [file] = w.saved();
  assert.equal(w.saved().length, 1);
  assert.deepEqual(await readSaved(file!), [
    { item: 'chan/clip', target: 'facebook', videoId: 'f-clip',
      values: { publishAt: new Date(LATER).toISOString(), description: 'Line one\nOld line' } },
    { item: 'chan/clip', target: 'youtube', videoId: 'y-clip',
      values: { publishAt: new Date(LATER).toISOString(), title: 'Old title', description: 'Line one\nOld line', tags: ['a'] } },
  ]);
  // The printed command only previews; the words after it say how to restore.
  assert.ok(w.out.includes(`To put them back, preview first: spoolcast update --restore ${file}`), w.text());
  assert.ok(w.out.includes('then run the same command with --write added.'), w.text());
  assert.doesNotMatch(w.text(), /also holds/);
  assert.deepEqual(w.youtube.updateOptions, [{ retry: false }]);
  assert.match(w.text(), /chan\/clip facebook: updated\nchan\/clip youtube: updated\n\n2 updated$/);
  assert.doesNotMatch(w.text() + fs.readFileSync(file!, 'utf8'), /fb-page-token|yt-refresh-token/);
});

test('only the part holding a change is sent, with its other values as they were', LIMIT, async () => {
  const cases: Array<[string, (v: youtube_v3.Schema$Video) => void, string]> = [
    ['description', (v) => { v.snippet!.description = 'Old'; }, 'snippet'],
    ['tags', (v) => { v.snippet!.tags = ['a']; }, 'snippet'],
    ['publish time', (v) => { v.status!.publishAt = LATER; }, 'status'],
  ];
  for (const [name, edit, part] of cases) {
    const w = world();
    edit(w.yt['y-clip']!);
    assert.equal((await update(w, true)).ok, true, `${name}: ${w.text()}`);
    assert.deepEqual(w.youtube.updates.map((u) => u.part), [[part]], name);
    const now = w.yt['y-clip']!;
    assert.equal(now.snippet!.categoryId, '27', name);
    assert.equal(now.snippet!.defaultAudioLanguage, 'en-PH', name);
    assert.equal(now.status!.license, 'creativeCommon', name);
    assert.equal(w.posts().length, 0, name);
  }
});

test('a field the live video does not have is not made up', LIMIT, async () => {
  const w = world();
  const video = w.yt['y-clip']!;
  delete video.snippet!.defaultLanguage;
  delete video.snippet!.defaultAudioLanguage;
  delete video.status!.license;
  video.snippet!.title = 'Old title';
  video.status!.publishAt = LATER;
  await update(w, true);
  const sent = w.youtube.updates[0]!.requestBody;
  assert.deepEqual(Object.keys(sent.snippet!).sort(), ['categoryId', 'description', 'tags', 'title']);
  assert.ok(!('license' in sent.status!));
});

test('a Short keeps its #Shorts line', LIMIT, async () => {
  const w = world();
  w.yt['y-short']!.snippet!.description = 'Old';
  await update(w, true, 'tube/short');
  assert.equal(w.youtube.updates[0]!.requestBody.snippet!.description, 'Line one\nLine two\n\n#Shorts');
});

test('when the values cannot be saved nothing is sent', LIMIT, async () => {
  const w = world();
  stale(w);
  w.deps.saveDir = path.join(w.saveDir, 'missing');
  await assert.rejects(update(w, true), /Could not save the current values, so nothing was sent/);
  assert.equal(w.writes(), 0);
});

test('saves at the same instant do not replace each other, and queue/ scans them as nothing', LIMIT, async () => {
  const before = await scanQueue();
  const post = (title: string): SavedPost => ({ item: 'chan/clip', target: 'youtube', videoId: 'y-clip', values: { title } });
  const queue = path.join(HOME, 'queue');
  const files = [
    await savePosts(queue, [post('one')], NOW),
    await savePosts(queue, [post('two')], NOW),
    await savePosts(queue, [post('three')], NOW),
  ];
  assert.equal(new Set(files).size, 3);
  assert.deepEqual(await Promise.all(files.map(async (f) => (await readSaved(f))[0]!.values.title)), ['one', 'two', 'three']);
  assert.deepEqual(fs.readdirSync(queue).filter((n) => n.startsWith('before-update')).length, 3);
  assert.deepEqual(await scanQueue(), before);
  for (const file of files) fs.unlinkSync(file);
});

test('a post that went public, moved or was edited after the preview read is not written', LIMIT, async () => {
  const cases: Array<[(w: World) => void, RegExp]> = [
    [(w) => { w.yt['y-clip']!.status!.privacyStatus = 'public'; }, /youtube: skipped \(it is already public\)/],
    [(w) => { w.yt['y-clip']!.status!.publishAt = '2027-03-07T00:00:00Z'; }, /youtube: skipped \(edited on the site since it was read: publish time\)/],
    [(w) => { w.yt['y-clip']!.snippet!.description = 'Typed on the site'; }, /youtube: skipped \(edited on the site since it was read: description\)/],
    [(w) => { w.yt['y-clip']!.snippet!.title = 'Typed on the site'; }, /youtube: skipped \(edited on the site since it was read: title\)/],
    [(w) => { w.yt['y-clip']!.snippet!.tags = ['new']; }, /youtube: skipped \(edited on the site since it was read: tags\)/],
    [(w) => { delete w.yt['y-clip']; }, /youtube: not sent \(it is no longer found\)/],
  ];
  for (const [edit, reason] of cases) {
    const w = world();
    stale(w);
    w.hooks.onSaved = () => edit(w);
    assert.equal((await update(w, true)).ok, false);
    assert.match(w.text(), reason);
    assert.equal(w.youtube.updates.length, 0, String(reason));
    // The other site is still done.
    assert.equal(w.posts().length, 1, String(reason));
  }
});

test('time running out between the save and the write skips the post', LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.description = 'Old';
  w.hooks.onSaved = () => { w.clock.now = minutes(-14, new Date(DUE)); };
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /youtube: skipped \(its publish time .* less than 15 minutes away\)/);
  assert.equal(w.writes(), 0);
});

test('a post that may not change is skipped before anything is saved', LIMIT, async () => {
  const w = world();
  stale(w);
  w.yt['y-clip']!.status!.privacyStatus = 'public';
  w.fb['f-clip']!.published = true;
  assert.equal((await update(w, false)).ok, true);
  assert.match(w.text(), /youtube: would be skipped \(it is already public\)/);
  w.out.length = 0;
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /youtube: skipped \(it is already public\)/);
  assert.equal(w.writes(), 0);
  assert.deepEqual(w.saved(), []);
});

test('15 minutes and 6 months are the edges', () => {
  const video = (publishAt: Date | null, state: LiveVideo['state'] = 'scheduled') => ({ state, publishAt }) as LiveVideo;
  const far = minutes(60);
  const of = (current: Date, next?: Date, platform: 'youtube' | 'facebook' = 'youtube') =>
    refusal(video(current), next ? { publishAt: next.toISOString() } : {}, platform, NOW);
  const second = 1 / 60;

  assert.equal(of(minutes(15)), undefined);
  assert.match(of(minutes(15 - second))!, /^its publish time .* less than 15 minutes/);
  assert.equal(of(minutes(15 + second)), undefined);
  assert.match(of(minutes(-1))!, /^its publish time/);
  assert.equal(of(far, minutes(15)), undefined);
  assert.match(of(far, minutes(15 - second))!, /^the new publish time .* less than 15 minutes/);
  assert.equal(of(far, minutes(15 + second)), undefined);

  const sixMonths = minutes(6 * 30 * 24 * 60);
  assert.equal(of(far, sixMonths, 'facebook'), undefined);
  assert.match(of(far, minutes(second, sixMonths), 'facebook')!, /more than 6 months/);
  assert.equal(of(far, minutes(second, sixMonths), 'youtube'), undefined);

  assert.equal(refusal(video(far, 'public'), {}, 'youtube', NOW), 'it is already public');
  assert.equal(refusal(video(far, 'unlisted'), {}, 'youtube', NOW), 'it is unlisted, not scheduled');
  assert.equal(refusal(video(null, 'private'), {}, 'youtube', NOW), 'it is not scheduled');
});

test('a change that never reads back is not confirmed', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Old';
  w.fail.ignorePost = true;
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /facebook: not confirmed \(the change was sent, but the site still shows another description\)/);
  assert.equal(w.posts().length, 1);
  assert.deepEqual(w.waits, Array(12).fill(5000));
});

test('old values on the first reads are waited out', LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.tags = ['a'];
  const list = w.youtube.client.videos.list.bind(w.youtube.client.videos);
  let old: unknown;
  let staleReads = 2;
  w.youtube.client.videos.list = (async (params: never) => {
    const reply = await list(params);
    if (w.youtube.updates.length === 0) old = structuredClone(reply);
    else if (staleReads-- > 0) return old;
    return reply;
  }) as never;
  assert.equal((await update(w, true)).ok, true, w.text());
  assert.match(w.text(), /youtube: updated\n/);
  assert.deepEqual(w.waits, [5000, 5000]);
});

test('a read-back that fails leaves the result unconfirmed', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Old';
  w.deps.wait = async () => {};
  const post = w.deps.sites.update;
  w.deps.sites.update = async (...args) => { await post(...args); w.fail.read = 'f-clip'; };
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /facebook: not confirmed \(the change was sent, but it could not be read: Facebook: Try again/);
});

test('a failed request says the result is unknown, and a rerun sends only what still differs', LIMIT, async () => {
  const w = world();
  stale(w);
  w.fail.post = 'f-clip';
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /facebook: result unknown \(the request failed, so the change may or may not have been made: Facebook: Not allowed for \[redacted\] \(code 200\)\)/);
  assert.match(w.text(), /it is not known whether they changed\. [^\n]*\n {2}chan\/clip facebook\n/);
  assert.doesNotMatch(w.text(), /which were not changed/);
  assert.doesNotMatch(w.text(), /fb-page-token|nothing was/i);
  assert.match(w.text(), /youtube: updated/);

  delete w.fail.post;
  w.out.length = 0;
  assert.equal((await update(w, true)).ok, true, w.text());
  assert.equal(w.youtube.updates.length, 1);
  assert.equal(w.posts().length, 2);
  assert.match(w.text(), /youtube: no changes/);
  assert.equal(w.saved().length, 2);
});

test('one video that cannot be read again does not stop the others', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Old';
  w.fb['f-other']!.description = 'Old';
  w.hooks.onSaved = () => { w.fail.read = 'f-clip'; };
  assert.equal((await update(w, true, 'chan')).ok, false);
  assert.match(w.text(), /chan\/clip facebook: not sent \(could not read it again: Facebook: Try again/);
  assert.match(w.text(), /chan\/other facebook: updated/);
  assert.deepEqual(w.posts().map((c) => c.path), ['/f-other']);
});

test('another setting changing with the update is reported', LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.description = 'Old';
  const send = w.youtube.client.videos.update.bind(w.youtube.client.videos);
  w.youtube.client.videos.update = (async (params: never) => {
    const reply = await send(params);
    w.yt['y-clip']!.status!.embeddable = false;
    w.yt['y-clip']!.snippet!.title = 'Changed too';
    return reply;
  }) as never;
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /youtube: updated \(but these also changed on the site: title, embeddable\)/);
});

/** A preview succeeds and `--write` does not, and neither saves nor sends anything. */
async function leftAsIs(w: World, note: RegExp, key = 'chan/clip') {
  assert.equal((await update(w, false, key)).ok, true, w.text());
  assert.match(w.text(), note);
  assert.doesNotMatch(w.text(), /no changes|Add --write/);
  w.out.length = 0;
  assert.equal((await update(w, true, key)).ok, false, w.text());
  assert.match(w.text(), note);
  assert.equal(w.writes(), 0);
  assert.deepEqual(w.saved(), []);
}

test('a Facebook title and made for kids are reported and never sent', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.title = 'Old title';
  w.yt['y-clip']!.status!.selfDeclaredMadeForKids = true;
  await leftAsIs(w, /facebook: differs, left as is\n {2}the title differs and cannot be changed here on Facebook\nchan\/clip youtube: differs, left as is\n {2}made for kids differs[^\n]*\n\n2 differs, left as is$/);
});

test('a post still private after its publish time is reported, not called unchanged', LIMIT, async () => {
  const w = world();
  w.clock.now = minutes(20, new Date(DUE));
  delete w.yt['y-clip']!.status!.publishAt;
  await leftAsIs(w, /youtube: differs, left as is\n {2}it should be public since 2027-03-05 08:00 but is still private, which update does not change; look on the site/);
  assert.match(w.text(), /facebook: differs, left as is\n {2}it should be public since 2027-03-05 08:00 but is still scheduled,/);
});

test('processing that failed or is not finished is reported', LIMIT, async () => {
  const cases: Array<[object, RegExp]> = [
    [{ uploadStatus: 'failed', failureReason: 'codec' }, /youtube: differs, left as is\n {2}processing is failed \(codec\), which update does not change; look on the site/],
    [{ uploadStatus: 'uploaded' }, /youtube: differs, left as is\n {2}processing is not finished, which/],
  ];
  for (const [status, note] of cases) {
    const w = world({ 'chan/clip': { youtube: posted('y-clip') } });
    Object.assign(w.yt['y-clip']!.status!, status);
    const ledger: Ledger = { 'chan/clip': { youtube: posted('y-clip') } };
    assert.equal((await update(w, false, 'chan/clip', ledger)).ok, true);
    assert.match(w.text(), note);
    w.out.length = 0;
    assert.equal((await update(w, true, 'chan/clip', ledger)).ok, false);
    assert.equal(w.writes(), 0);
  }
});

test('every changed line of a long description is shown, and an inserted one moves no other', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Line one\nLine two';
  w.yt['y-clip']!.snippet!.description = 'Added on the site\nLine one\nOld line';
  w.yt['y-short']!.snippet!.description = 'Line one\nLine two';
  await update(w, false);
  assert.match(w.text(), /youtube: would change\n {2}description, line 1 removed: "Added on the site"\n {2}description, line 3 \(new line 2\): "Old line" → "Line two"\n\n/);
  w.out.length = 0;
  await update(w, false, 'tube/short');
  assert.match(w.text(), /would change\n {2}description, new line 3 added: ""\n {2}description, new line 4 added: "#Shorts"\n\n/);
});

test('check shows the first differing line and says how many more differ', LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.description = 'Line one\nOld line\nExtra';
  w.fb['f-clip']!.description = 'Line one\nOld line';
  w.yt['y-short']!.snippet!.description = 'Line one\nLine two';
  const { lines } = await checkVideos(await items(), LEDGER, w.deps.sites, NOW);
  const text = renderCheck(lines);
  assert.match(text, /chan\/clip youtube: differs\n {2}description, line 2: queue "Line two" \| site "Old line" \(1 more line differs\)\n/);
  assert.match(text, /chan\/clip facebook: differs\n {2}description, line 2: queue "Line two" \| site "Old line"\n/);
  assert.match(text, /tube\/short youtube: differs\n {2}description, line 3: queue "" \| site \(none\) \(1 more line differs\)/);
});

test('a saved post that was not changed is named, since restoring would touch it', LIMIT, async () => {
  const w = world();
  stale(w);
  w.hooks.onSaved = () => { w.yt['y-clip']!.snippet!.title = 'Typed on the site'; };
  await update(w, true);
  assert.match(w.text(), /which were not changed\. [^\n]*\n {2}chan\/clip youtube\n\n1 updated; 1 skipped$/);
  assert.doesNotMatch(w.text(), /not known whether/);
});

test('a YouTube update is sent once, even when the library would retry it', LIMIT, async () => {
  let sent = 0;
  const client = google.youtube({
    version: 'v3',
    adapter: async (config: object) => {
      sent++;
      return { config, status: 503, statusText: 'Unavailable', headers: {}, data: {}, request: { responseURL: '' } };
    },
  } as never);
  const video = { id: 'y-clip', resource: resource() } as YouTubeVideo;
  await assert.rejects(updateYouTubeVideo(client, video, { title: 'New' }));
  assert.equal(sent, 1);
});

test('values that could not be restored from stop the update before anything is sent', LIMIT, async () => {
  const ledger: Ledger = { 'chan/clip': { youtube: posted('y-clip') }, 'chan/other': { youtube: posted('y-clip') } };
  const w = world(ledger);
  stale(w);
  await assert.rejects(update(w, true, 'chan', ledger),
    /so nothing was sent: Not a saved file of update.*appear twice \(chan\/other youtube\)/);
  assert.equal(w.writes(), 0);
  assert.deepEqual(w.saved(), []);
});

test('a save that fails part way leaves no file behind', LIMIT, async (t) => {
  const w = world();
  stale(w);
  t.mock.method(fsp, 'rename', async () => { throw new Error('disk full'); });
  await assert.rejects(update(w, true), /so nothing was sent: disk full/);
  assert.equal(w.writes(), 0);
  assert.deepEqual(w.saved(), []);
});

test('a Facebook post that goes public during the update is not plainly updated', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Old';
  const send = w.deps.sites.update;
  w.deps.sites.update = async (...args) => { await send(...args); w.fb['f-clip']!.published = true; };
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /facebook: updated \(but these also changed on the site: publish time, state\)/);
});

test("YouTube's own made-for-kids value changing is reported", LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.description = 'Old';
  const send = w.deps.sites.update;
  w.deps.sites.update = async (...args) => { await send(...args); w.yt['y-clip']!.status!.madeForKids = true; };
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /youtube: updated \(but these also changed on the site: YouTube's own made for kids\)/);
});

test('a video the read-back does not find is not confirmed', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Old';
  const send = w.deps.sites.update;
  w.deps.sites.update = async (...args) => { await send(...args); delete w.fb['f-clip']; };
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /facebook: not confirmed \(the change was sent, but the video was not found\)/);
});

test('--restore says why an account could not be used or read', LIMIT, async () => {
  const w = world();
  const file = await savePosts(w.saveDir, [
    { item: 'chan/clip', target: 'youtube:gone', videoId: 'y-clip', values: { title: 'T' } },
    { item: 'chan/clip', target: 'facebook', videoId: 'f-clip', values: { description: 'T' } },
  ], NOW);
  w.fail.read = 'f-clip';
  const { ok, problems } = await restore(w, file, true);
  assert.equal(ok, false);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.match(problems[0]!, /^could not read youtube:gone: .*gone/);
  assert.match(problems[1]!, /^could not read facebook:page: Facebook: Try again/);
  assert.match(w.text(), /chan\/clip youtube:gone: not read\nchan\/clip facebook: not read/);
  assert.equal(w.writes(), 0);
});

test('failed and missing posts fail the command and get no request; never uploaded does not', LIMIT, async () => {
  const w = world();
  const ledger: Ledger = { 'chan/clip': { youtube: { status: 'failed', error: 'boom', at: '2027-01-01T00:00:00Z' } } };
  assert.equal((await update(w, true, 'chan/other', {})).ok, true);
  assert.match(w.text(), /chan\/other youtube: not uploaded/);
  assert.equal((await update(w, true, 'chan/clip', ledger)).ok, false);
  assert.match(w.text(), /chan\/clip youtube: failed \(boom\)/);
  delete w.yt['y-clip'];
  delete w.fb['f-clip'];
  assert.equal((await update(w, false)).ok, false);
  assert.match(w.text(), /chan\/clip youtube: not found/);
  assert.equal(w.writes(), 0);
  await assert.rejects(update(w, false, 'chan/cli'), /No video matches "chan\/cli"/);
});

/** Update both posts of chan/clip from old values and return the saved file. */
async function updated(w: World): Promise<string> {
  stale(w);
  await update(w, true);
  w.out.length = 0;
  return w.saved()[0]!;
}

test('--restore previews, then puts the saved values back after saving the current ones', LIMIT, async () => {
  const w = world();
  const file = await updated(w);
  const bytes = fs.readFileSync(file);
  w.clock.now = minutes(1);

  assert.deepEqual(await restore(w, file, false), { ok: true, problems: [] });
  assert.match(w.text(), /chan\/clip youtube: would change\n {2}publish time: 2027-03-05 08:00 → 2027-03-06 08:00\n {2}title: "Title" → "Old title"/);
  assert.equal(w.writes(), 2);
  assert.equal(w.saved().length, 1);
  assert.match(w.text(), /still differ[^\n]*\n {2}queue\/chan\/clip\.json$/);

  assert.deepEqual(await restore(w, file, true), { ok: true, problems: [] });
  assert.equal(w.yt['y-clip']!.snippet!.title, 'Old title');
  assert.deepEqual(w.yt['y-clip']!.snippet!.tags, ['a']);
  assert.equal(w.yt['y-clip']!.status!.publishAt, new Date(LATER).toISOString());
  assert.equal(w.yt['y-clip']!.snippet!.categoryId, '27');
  assert.equal(w.fb['f-clip']!.description, 'Line one\nOld line');
  assert.equal(w.saved().length, 2);
  assert.deepEqual(fs.readFileSync(file), bytes);
  const newer = await readSaved(w.saved().find((f) => f !== file)!);
  assert.equal(newer.find((p) => p.target === 'youtube')!.values.title, 'Title');
});

test('--restore names no queue file when the queue agrees with the restored values', LIMIT, async () => {
  const w = world();
  const file = await savePosts(w.saveDir, [
    { item: 'chan/clip', target: 'youtube', videoId: 'y-clip', values: { title: 'Title', tags: ['a', 'b'] } },
  ], NOW);
  w.yt['y-clip']!.snippet!.title = 'Old title';
  assert.equal((await restore(w, file, true)).ok, true);
  assert.equal(w.yt['y-clip']!.snippet!.title, 'Title');
  assert.doesNotMatch(w.text(), /still differ/);
});

test('--restore compares with the site as it was just read, not with the file it restores', LIMIT, async () => {
  const w = world();
  const file = await updated(w);
  w.clock.now = minutes(1);
  w.hooks.onSaved = () => { w.yt['y-clip']!.snippet!.description = 'Typed on the site'; };
  assert.equal((await restore(w, file, true)).ok, false);
  assert.match(w.text(), /youtube: skipped \(edited on the site since it was read: description\)/);
  assert.equal(w.youtube.updates.length, 1);
  assert.equal(w.yt['y-clip']!.snippet!.description, 'Typed on the site');
});

test('--restore skips a public post and fails for a removed one', LIMIT, async () => {
  const w = world();
  const file = await updated(w);
  w.yt['y-clip']!.status!.privacyStatus = 'public';
  delete w.fb['f-clip'];
  assert.equal((await restore(w, file, true)).ok, false);
  assert.match(w.text(), /facebook: not found/);
  assert.match(w.text(), /youtube: skipped \(it is already public\)/);
  assert.equal(w.writes(), 2);
});

test('a saved file that is not whole and well formed is refused', LIMIT, async () => {
  const good = { item: 'chan/clip', target: 'youtube', videoId: 'y-clip', values: { title: 'T' } };
  const file = (posts: unknown, over: object = {}) => ({ kind: 'spoolcast-before-update', version: 1, posts, ...over });
  const bad = (over: object) => file([good, { ...good, videoId: 'y-2', ...over }]);
  const cases: Array<[unknown, RegExp]> = [
    [JSON.stringify(file([good])).slice(0, -20), /nothing was done/],
    ['', /nothing was done/],
    [[good], /expected "kind"/],
    [file([good], { kind: 'other' }), /expected "kind"/],
    [file([good], { version: 2 }), /expected "kind"/],
    [file([]), /non-empty/],
    [file({}), /non-empty/],
    [bad({ item: '' }), /post 2: "item"/],
    [bad({ target: 7 }), /post 2: "target"/],
    [bad({ target: 'tiktok' }), /post 2: Invalid target/],
    [bad({ videoId: '123/comments' }), /post 2: "videoId"/],
    [bad({ videoId: 'y-clip' }), /post 2: .*twice/],
    [bad({ values: {} }), /post 2: "values"/],
    [bad({ values: null }), /post 2: "values"/],
    [bad({ values: { privacyStatus: 'public' } }), /"privacyStatus" cannot be restored/],
    [bad({ target: 'facebook', values: { title: 'T' } }), /"title" cannot be restored on facebook/],
    [bad({ values: { publishAt: 'tomorrow' } }), /"publishAt" has the wrong form/],
    [bad({ values: { publishAt: '2027-03-05' } }), /"publishAt" has the wrong form/],
    [bad({ values: { title: ' ' } }), /"title" has the wrong form/],
    [bad({ values: { description: 4 } }), /"description" has the wrong form/],
    [bad({ values: { tags: 'a,b' } }), /"tags" has the wrong form/],
  ];
  for (const [content, reason] of cases) {
    await assert.rejects(readSaved(write('broken.json', content)), reason, JSON.stringify(content));
  }
  assert.equal((await readSaved(write('broken.json', file([good])))).length, 1);
});

test('a Facebook reply that does not say it succeeded leaves the result unknown', LIMIT, async () => {
  const w = world();
  w.fb['f-clip']!.description = 'Old';
  w.deps.sites = createSites({
    store:   { facebook: { page: { page_id: '201', page_token: 'fb-page-token' } } },
    youtube: async () => w.youtube.client,
    graph:   createGraph((async (input: URL, init?: RequestInit) => (init?.method === 'POST'
      ? new Response('{"success":false}')
      : w.graph.fetch(input, init))) as typeof fetch),
  });
  const ledger: Ledger = { 'chan/clip': { facebook: posted('f-clip') } };
  assert.equal((await update(w, true, 'chan/clip', ledger)).ok, false);
  assert.match(w.text(), /facebook: result unknown \(.*did not answer that the change succeeded/);
});

test('--restore sends nothing for values the site already has', LIMIT, async () => {
  const w = world();
  const file = await savePosts(w.saveDir, [
    { item: 'chan/clip', target: 'youtube', videoId: 'y-clip', values: { title: 'Title', tags: ['a', 'b'] } },
  ], NOW);
  assert.deepEqual(await restore(w, file, true), { ok: true, problems: [] });
  assert.match(w.text(), /chan\/clip youtube: no changes/);
  assert.equal(w.writes(), 0);
  assert.equal(w.saved().length, 1);
});

test('a failed YouTube request does not show the refresh token', LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.title = 'Old';
  w.youtube.client.videos.update = (async () => { throw new Error('invalid_grant for yt-refresh-token'); }) as never;
  assert.equal((await update(w, true)).ok, false);
  assert.match(w.text(), /youtube: result unknown \(.*invalid_grant for \[redacted\]\)/);
});

const AUDIO = /^ {2}YouTube will set the audio language to US English because none is set; this cannot be undone here$/gm;
const audioLines = (w: World) => w.text().match(AUDIO)?.length ?? 0;

/** chan/clip without an audio language, and `edit` made to its YouTube post. */
function unspoken(edit: (video: youtube_v3.Schema$Video) => void): World {
  const w = world();
  delete w.yt['y-clip']!.snippet!.defaultAudioLanguage;
  edit(w.yt['y-clip']!);
  return w;
}

test('a text change to a video with no audio language says YouTube will set one', LIMIT, async () => {
  const cases: Array<[string, (v: youtube_v3.Schema$Video) => void]> = [
    ['title', (v) => { v.snippet!.title = 'Old'; }],
    ['description', (v) => { v.snippet!.description = 'Old'; }],
    ['tags', (v) => { v.snippet!.tags = ['a']; }],
  ];
  for (const [name, edit] of cases) {
    const w = unspoken(edit);
    assert.deepEqual(await update(w, false), { ok: true, problems: [] }, name);
    assert.equal(audioLines(w), 1, name);
    w.out.length = 0;
    assert.deepEqual(await update(w, true), { ok: true, problems: [] }, `${name}: ${w.text()}`);
    assert.equal(audioLines(w), 1, name);
    assert.match(w.text(), /chan\/clip youtube: updated\n\n1 no changes; 1 updated$/, name);
    assert.equal(w.yt['y-clip']!.snippet!.defaultAudioLanguage, 'en-US', name);
  }
});

test('the audio language line is left out when none would be set', LIMIT, async () => {
  const cases: Array<[string, World]> = [
    ['time only', unspoken((v) => { v.status!.publishAt = LATER; })],
    ['no change', unspoken(() => {})],
    ['skipped', unspoken((v) => { v.snippet!.title = 'Old'; v.status!.privacyStatus = 'public'; })],
  ];
  const set = world();
  stale(set);
  cases.push(['a language is set', set]);
  const facebook = unspoken(() => {});
  facebook.fb['f-clip']!.description = 'Old';
  cases.push(['facebook only', facebook]);
  for (const [name, w] of cases) {
    await update(w, false);
    assert.equal(audioLines(w), 0, `${name}: ${w.text()}`);
  }
});

test('only an unset audio language becoming en-US with a text change is expected', LIMIT, async () => {
  const cases: Array<[string, string | undefined, string, (v: youtube_v3.Schema$Video) => void]> = [
    ['another language appears', undefined, 'fr', (v) => { v.snippet!.title = 'Old'; }],
    ['a set language changes', 'en-PH', 'en-US', (v) => { v.snippet!.title = 'Old'; }],
    ['only the time was sent', undefined, 'en-US', (v) => { v.status!.publishAt = LATER; }],
  ];
  for (const [name, from, to, edit] of cases) {
    const w = unspoken(edit);
    if (from) w.yt['y-clip']!.snippet!.defaultAudioLanguage = from;
    const send = w.deps.sites.update;
    w.deps.sites.update = async (...args) => {
      await send(...args);
      w.yt['y-clip']!.snippet!.defaultAudioLanguage = to;
    };
    assert.equal((await update(w, true)).ok, false, name);
    assert.match(w.text(), /youtube: updated \(but these also changed on the site: defaultAudioLanguage\)/, name);
  }

  // en-US is expected of the audio language only, not of another setting.
  const w = unspoken((v) => { v.snippet!.title = 'Old'; });
  const send = w.deps.sites.update;
  w.deps.sites.update = async (...args) => {
    await send(...args);
    w.yt['y-clip']!.snippet!.defaultLanguage = 'en-US';
  };
  assert.equal((await update(w, true)).ok, false, w.text());
  assert.match(w.text(), /youtube: updated \(but these also changed on the site: defaultLanguage\)/);
});

test('--restore says YouTube will set the audio language too', LIMIT, async () => {
  const w = unspoken(() => {});
  const file = await savePosts(w.saveDir, [
    { item: 'chan/clip', target: 'youtube', videoId: 'y-clip', values: { title: 'Old title' } },
  ], NOW);
  assert.equal((await restore(w, file, false)).ok, true);
  assert.equal(audioLines(w), 1, w.text());
  w.out.length = 0;
  assert.deepEqual(await restore(w, file, true), { ok: true, problems: [] }, w.text());
  assert.match(w.text(), /youtube: updated\n\n1 updated/);
});

test('a line break inside a tag or a title is shown quoted, not by line', LIMIT, async () => {
  const w = world();
  w.yt['y-clip']!.snippet!.tags = ['a', 'b\n'];
  const { lines } = await checkVideos(await items(), LEDGER, w.deps.sites, NOW, 'chan/clip');
  assert.match(renderCheck(lines), /chan\/clip youtube: differs\n {2}tags: queue "a, b" \| site "a, b\\n"\n/);
  await update(w, false);
  assert.match(w.text(), /chan\/clip youtube: would change\n {2}tags: "a, b\\n" → "a, b"\n/);
});
