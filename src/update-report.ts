/**
 * `update` and `update --restore`: work out what differs, save it, send it and read
 * it back. Everything that touches the outside world is passed in.
 */

import path from 'node:path';
import { FB_MAX_SCHEDULE_SECS, PATHS, READ_BACK_ATTEMPTS, READ_BACK_WAIT_MS, UPDATE_MIN_LEAD_SECS } from './config.js';
import { parseTarget, resolveMeta, type Platform, type ResolvedMeta } from './manifest.js';
import type { QueuedItem } from './queue.js';
import type { Ledger } from './state.js';
import type { Sites } from './sites.js';
import {
  compareVideo, queueDescription, sameTags, sameText,
  type EditableField, type EditableValues, type LiveVideo,
} from './diff.js';
import { firstDifference, readPosts, type CheckLine } from './check-report.js';
import { SNIPPET_FIELDS, STATUS_FIELDS, type YouTubeVideo } from './youtube-live.js';
import { savePosts, type SavedPost } from './saved-values.js';
import { errMsg, formatDateTime } from './format.js';

export interface UpdateDeps {
  sites:   Sites;
  now:     () => Date;
  wait:    (ms: number) => Promise<void>;
  /** Where the values are saved before a change. */
  saveDir: string;
  print:   (line: string) => void;
}

/** One uploaded video and what it should be changed to. */
interface Post {
  account:  string;
  platform: Platform;
  videoId:  string;
  /** As read before anything was sent. */
  video:    LiveVideo;
  to:       EditableValues;
  /** Differences that are left as they are. */
  notes:    string[];
}

/** One line of the report: a post, or the reason there is none. */
interface Entry {
  item:   string;
  target: string;
  post?:  Post;
  /** Set when there is no post. */
  status?: string;
  /** This line makes the command exit 1. */
  bad?:    boolean;
}

/**
 * Change the posts under `prefix` to match the queue; without `write`, only show how.
 * @returns Whether the command succeeded; `problems` says what could not be read.
 * @throws If `prefix` names nothing, or the current values cannot be saved.
 */
export async function updateFromQueue(
  items: QueuedItem[],
  ledger: Ledger,
  prefix: string,
  write: boolean,
  deps: UpdateDeps,
): Promise<{ ok: boolean; problems: string[] }> {
  const { lines, posts, problems } = await readPosts(items, ledger, deps.sites, prefix);
  const now = deps.now();
  const entries = lines.map((line): Entry => {
    const read = posts.get(line);
    if (!read) return unread(line);
    const { account, target, meta, video, videoId } = read;
    const { to, notes } = changes(meta, target.platform, video, now);
    return { item: line.item, target: line.target, post: { account, platform: target.platform, videoId, video, to, notes } };
  });
  const ok = await carryOut(entries, write, deps);
  return { ok: ok && problems.length === 0, problems };
}

/**
 * Change posts back to saved values; without `write`, only show how. Queue files are
 * not edited: the ones that still differ are listed.
 */
export async function restorePosts(
  saved: SavedPost[],
  items: QueuedItem[],
  write: boolean,
  deps: UpdateDeps,
): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  const entries: Entry[] = saved.map(({ item, target }) => ({ item, target, status: 'not read', bad: true }));

  const accounts = new Map<string, number[]>();
  saved.forEach(({ target }, i) => {
    try {
      const account = deps.sites.account(parseTarget(target));
      accounts.set(account, [...(accounts.get(account) ?? []), i]);
    } catch (err) {
      problems.push(`could not read ${target}: ${errMsg(err)}`);
    }
  });

  for (const [account, indexes] of accounts) {
    let videos: Map<string, LiveVideo>;
    try {
      videos = await deps.sites.get(account, indexes.map((i) => saved[i]!.videoId));
    } catch (err) {
      problems.push(`could not read ${account}: ${errMsg(err)}`);
      continue;
    }
    for (const i of indexes) {
      const { item, target, videoId, values } = saved[i]!;
      const video = videos.get(videoId);
      if (!video) {
        entries[i] = { item, target, status: 'not found', bad: true };
        continue;
      }
      const to = Object.fromEntries(keys(values)
        .filter((field) => !sameValue(field, values[field], liveValue(video, field)))
        .map((field) => [field, values[field]]));
      const platform = parseTarget(target).platform;
      entries[i] = { item, target, post: { account, platform, videoId, video, to, notes: [] } };
    }
  }

  // Worked out before any write, and printed even when a write fails.
  const differing = await queueFilesThatDiffer(saved, items);
  const ok = await carryOut(entries, write, deps);
  if (differing.length > 0) {
    deps.print('');
    deps.print('Queue files were not edited. These still differ from the restored values, so the next '
      + '"update --write" will send that change again unless they are put back:');
    for (const file of differing) deps.print(`  ${file}`);
  }
  return { ok: ok && problems.length === 0, problems };
}

/** Print the plan and, with `write`, save, send and confirm it. */
async function carryOut(entries: Entry[], write: boolean, deps: UpdateDeps): Promise<boolean> {
  const { print } = deps;
  const counts = new Map<string, number>();
  const count = (status: string): void => { counts.set(status, (counts.get(status) ?? 0) + 1); };
  const pending: Array<Entry & { post: Post; before: EditableValues }> = [];
  let ok = true;

  for (const entry of entries) {
    const { item, target, post } = entry;
    if (!post) {
      print(`${item} ${target}: ${entry.status}`);
      count(entry.status!);
      if (entry.bad) ok = false;
      continue;
    }
    const fields = keys(post.to);
    const refused = fields.length > 0 ? refusal(post.video, post.to, post.platform, deps.now()) : undefined;
    const status = fields.length === 0 ? 'no changes'
      : refused ? (write ? 'skipped' : 'would be skipped')
        : write ? 'to change' : 'would change';
    print(`${item} ${target}: ${status}${refused ? ` (${refused})` : ''}`);
    for (const field of fields) print(`  ${describeChange(field, liveValue(post.video, field), post.to[field])}`);
    for (const note of post.notes) print(`  ${note}`);
    if (write && (refused || post.notes.length > 0)) ok = false;
    // A post to be sent is counted by its result.
    if (!write || status !== 'to change') count(status);
    if (write && fields.length > 0 && !refused) {
      const before = Object.fromEntries(fields.map((field) => [field, liveValue(post.video, field)]));
      pending.push({ ...entry, post, before });
    }
  }

  if (pending.length > 0) {
    await save(pending.map(({ item, target, post, before }) => ({ item, target, videoId: post.videoId, values: before })), deps);
    for (const { item, target, post, before } of pending) {
      const { status, detail } = await send(post, before, deps);
      print(`${item} ${target}: ${status}${detail ? ` (${detail})` : ''}`);
      count(status);
      if (status !== 'updated' || detail) ok = false;
    }
  }

  print('');
  print([...counts].map(([status, n]) => `${n} ${status}`).join('; '));
  if (!write && counts.has('would change')) print('Nothing was changed. Add --write to send the changes.');
  return ok;
}

async function save(posts: SavedPost[], deps: UpdateDeps): Promise<void> {
  let file: string;
  try {
    file = await savePosts(deps.saveDir, posts, deps.now());
  } catch (err) {
    throw new Error(`Could not save the current values, so nothing was sent: ${errMsg(err)}`);
  }
  deps.print('');
  deps.print(`Saved the current values to ${file}`);
  deps.print(`To put them back: spoolcast update --restore ${shellWord(file)} --write`);
  deps.print('');
}

/**
 * Change one post: read it again, send only if it may still change, and read it back.
 * Once the request has gone out, no failure claims that nothing changed.
 */
async function send(post: Post, before: EditableValues, deps: UpdateDeps): Promise<{ status: string; detail?: string }> {
  const { account, videoId, to, platform } = post;
  let fresh: LiveVideo | undefined;
  try {
    fresh = (await deps.sites.get(account, [videoId])).get(videoId);
  } catch (err) {
    return { status: 'not sent', detail: `could not read it again: ${errMsg(err)}` };
  }
  if (!fresh) return { status: 'not sent', detail: 'it is no longer found' };

  const refused = refusal(fresh, to, platform, deps.now());
  if (refused) return { status: 'skipped', detail: refused };
  const edited = keys(to).filter((field) => !sameValue(field, before[field], liveValue(fresh, field)));
  if (edited.length > 0) {
    return { status: 'skipped', detail: `edited on the site since it was read: ${edited.map(label).join(', ')}` };
  }

  try {
    await deps.sites.update(account, fresh, to);
  } catch (err) {
    return { status: 'result unknown', detail: `the change was sent and the request failed: ${errMsg(err)}` };
  }

  let waiting = 'it was not read back';
  for (let attempt = 1; attempt <= READ_BACK_ATTEMPTS; attempt++) {
    try {
      const after = (await deps.sites.get(account, [videoId])).get(videoId);
      const old = after ? keys(to).filter((field) => !sameValue(field, to[field], liveValue(after, field))) : [];
      if (after && old.length === 0) {
        const others = otherChanges(fresh, after, to);
        return others.length === 0
          ? { status: 'updated' }
          : { status: 'updated', detail: `but these also changed on the site: ${others.join(', ')}` };
      }
      waiting = after ? `the site still shows another ${old.map(label).join(', ')}` : 'the video was not found';
    } catch (err) {
      waiting = `it could not be read: ${errMsg(err)}`;
    }
    if (attempt < READ_BACK_ATTEMPTS) await deps.wait(READ_BACK_WAIT_MS);
  }
  return { status: 'not confirmed', detail: `the change was sent, but ${waiting}` };
}

/** Why a post must not be changed now, or undefined when it may. */
export function refusal(video: LiveVideo, to: EditableValues, platform: Platform, now: Date): string | undefined {
  if (video.state === 'public') return 'it is already public';
  if (video.state === 'unlisted') return 'it is unlisted, not scheduled';
  if (video.state !== 'scheduled' || !video.publishAt) return 'it is not scheduled';
  const lead = (date: Date): number => date.getTime() - now.getTime();
  const tooSoon = UPDATE_MIN_LEAD_SECS * 1000;
  if (lead(video.publishAt) < tooSoon) {
    return `its publish time ${formatDateTime(video.publishAt)} has passed or is less than 15 minutes away`;
  }
  if (to.publishAt === undefined) return undefined;
  const next = new Date(to.publishAt);
  if (lead(next) < tooSoon) {
    return `the new publish time ${formatDateTime(next)} has passed or is less than 15 minutes away`;
  }
  if (platform === 'facebook' && lead(next) > FB_MAX_SCHEDULE_SECS * 1000) {
    return 'the new publish time is more than 6 months ahead, which Facebook does not allow';
  }
  return undefined;
}

/** What the queue would change on a post, and what it differs in but leaves alone. */
function changes(
  meta: ResolvedMeta,
  platform: Platform,
  video: LiveVideo,
  now: Date,
): { to: EditableValues; notes: string[] } {
  const to: EditableValues = {};
  const notes: string[] = [];
  for (const { field } of compareVideo(meta, platform, video, now)) {
    if (field === 'publish time') to.publishAt = meta.publishAtUTC;
    else if (field === 'description') to.description = queueDescription(meta, platform);
    else if (field === 'tags') to.tags = meta.tags;
    else if (field === 'title' && platform === 'youtube') to.title = meta.title;
    else if (field === 'title') notes.push('the title differs and cannot be changed here on Facebook');
    else if (field === 'made for kids') notes.push('made for kids differs and is not changed here; change it on the site');
  }
  return { to, notes };
}

/** The settings besides `changed` that two reads of a post do not agree on. */
function otherChanges(before: LiveVideo, after: LiveVideo, changed: EditableValues): string[] {
  const names = (['publishAt', 'title', 'description', 'tags'] as const)
    .filter((field) => changed[field] === undefined
      && !sameValue(field, liveValue(before, field), liveValue(after, field)))
    .map(label);
  if (before.state !== after.state) names.push('state');
  if (before.madeForKids !== after.madeForKids) names.push('made for kids');

  // Settings a YouTube update resends, which only its resource shows.
  const parts = [['snippet', SNIPPET_FIELDS], ['status', STATUS_FIELDS]] as const;
  for (const [part, fields] of parts) {
    for (const field of fields) {
      if (['title', 'description', 'tags', 'publishAt'].includes(field)) continue;
      const read = (video: LiveVideo): unknown =>
        ((video as Partial<YouTubeVideo>).resource?.[part] as Record<string, unknown> | undefined)?.[field];
      if (read(before) !== read(after)) names.push(field);
    }
  }
  return names;
}

function liveValue(video: LiveVideo, field: EditableField): any {
  if (field === 'publishAt') return video.publishAt?.toISOString();
  if (field === 'title') return video.title ?? '';
  return video[field];
}

function sameValue(field: EditableField, a: any, b: any): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (field === 'publishAt') return Math.floor(Date.parse(a) / 1000) === Math.floor(Date.parse(b) / 1000);
  if (field === 'tags') return sameTags(a, b);
  return sameText(a, b);
}

function describeChange(field: EditableField, from: any, to: any): string {
  if (field === 'publishAt') {
    const [old, next] = [from ? formatDateTime(new Date(from)) : 'not scheduled', formatDateTime(new Date(to))];
    // Minutes can read alike while the seconds differ.
    return old === next ? `publish time: ${from} → ${to}` : `publish time: ${old} → ${next}`;
  }
  const text = (value: any): string => (field === 'tags' ? value.join(', ') : value);
  const { line, left, right } = firstDifference(text(from), text(to));
  return `${field}${line ? `, line ${line}` : ''}: ${left} → ${right}`;
}

/** The meta files whose values differ from the saved ones. */
async function queueFilesThatDiffer(saved: SavedPost[], items: QueuedItem[]): Promise<string[]> {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const files = new Set<string>();
  for (const { item: key, target, values } of saved) {
    const item = byKey.get(key);
    if (!item) continue;
    const file = path.relative(PATHS.root, item.metaPath);
    try {
      const parsed = parseTarget(target);
      const meta = await resolveMeta(item.metaPath, item.videoPath, item.channelMeta, parsed);
      const queue: EditableValues = {
        publishAt: meta.publishAtUTC, title: meta.title, tags: meta.tags,
        description: queueDescription(meta, parsed.platform),
      };
      if (keys(values).some((field) => !sameValue(field, values[field], queue[field]))) files.add(file);
    } catch {
      // It cannot be compared, so it is named rather than passed over.
      files.add(file);
    }
  }
  return [...files].sort();
}

function unread(line: CheckLine): Entry {
  return {
    item:   line.item,
    target: line.target,
    status: `${line.status}${line.detail ? ` (${line.detail})` : ''}`,
    bad:    line.status !== 'not uploaded' && line.status !== 'file missing, not compared',
  };
}

const keys = (values: EditableValues): EditableField[] => Object.keys(values) as EditableField[];
const label = (field: EditableField): string => (field === 'publishAt' ? 'publish time' : field);

/** A path as one shell word. */
const shellWord = (text: string): string =>
  /^[\w./:@-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
