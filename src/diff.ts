/**
 * What a video looks like on a site, and how that differs from its queue files.
 * Pure: no network, no file access.
 */

import type { Platform, ResolvedMeta } from './manifest.js';
import { appendShortsTag } from './upload-youtube.js';
import { formatDateTime } from './format.js';

/** `scheduled`: not public yet, and the site holds a publish time (which may have passed). */
export type LiveState = 'public' | 'unlisted' | 'private' | 'scheduled';

/** One video as a site reports it. */
export interface LiveVideo {
  id:             string;
  /** null when the site has none, as for most Facebook Reels. */
  title:          string | null;
  description:    string;
  /** Empty on Facebook, which has no tags. */
  tags:           string[];
  /** YouTube only; null when not reported. */
  madeForKids:    boolean | null;
  state:          LiveState;
  /** The scheduled time, or the time it was published; null when the site gives neither. */
  publishAt:      Date | null;
  /** null once a YouTube video is public: the site then keeps the publish time only. */
  uploadedAt:     Date | null;
  views:          number | null;
  likes:          number | null;
  processing:     'done' | 'pending' | 'failed';
  processingNote?: string;
  url:            string;
}

/** The values of a post that `update` can change. */
export interface EditableValues {
  /** ISO 8601. */
  publishAt?:   string;
  title?:       string;
  description?: string;
  tags?:        string[];
}

export type EditableField = keyof EditableValues;

export type Field = 'publish time' | 'title' | 'description' | 'tags' | 'made for kids' | 'processing' | 'state';

export interface Difference {
  field: Field;
  queue: string;
  site:  string;
}

/** How long after its publish time a post may still be private before that counts. */
export const PUBLISH_GRACE_MS = 15 * 60 * 1000;

/** The description `run` sends for this target, and so the one the site should hold. */
export function queueDescription(meta: ResolvedMeta, platform: Platform): string {
  return platform === 'youtube' && meta.format === 'short' ? appendShortsTag(meta.description) : meta.description;
}

/** Equal apart from line-ending style and spaces at the end of a line or of the text. */
export function sameText(a: string, b: string): boolean {
  return normalizeText(a) === normalizeText(b);
}

/** The same tags, in any order. */
export function sameTags(a: string[], b: string[]): boolean {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}

/** The first line of a description, which stands in for the title of a Reel. */
export function firstLine(text: string): string {
  return text.trim().split(/\r\n?|\n/)[0]!.trim();
}

/** A line of one text that the other does not have in that place. At least one side is set. */
export interface LineChange {
  /** In the first text, numbered from 1. */
  from?: { line: number; text: string };
  /** In the second. */
  to?:   { line: number; text: string };
}

/**
 * Every line that differs between two texts, ignoring what `sameText` ignores. Lines
 * are matched up first, so one that was inserted or removed does not make the later
 * ones differ.
 */
export function lineChanges(a: string, b: string): LineChange[] {
  const [from, to] = [normalizeText(a).split('\n'), normalizeText(b).split('\n')];
  // common[i][j]: how many lines from[i..] and to[j..] can be matched up.
  const common = Array.from({ length: from.length + 1 }, () => new Array<number>(to.length + 1).fill(0));
  for (let i = from.length - 1; i >= 0; i--) {
    for (let j = to.length - 1; j >= 0; j--) {
      common[i]![j] = from[i] === to[j]
        ? common[i + 1]![j + 1]! + 1
        : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }

  const changes: LineChange[] = [];
  let [i, j] = [0, 0];
  let removed: number[] = [];
  let added: number[] = [];
  // Between two matched lines, removed and added ones are paired as replacements.
  const flush = (): void => {
    for (let n = 0; n < Math.max(removed.length, added.length); n++) {
      const [x, y] = [removed[n], added[n]];
      changes.push({
        ...(x === undefined ? {} : { from: { line: x + 1, text: from[x]! } }),
        ...(y === undefined ? {} : { to: { line: y + 1, text: to[y]! } }),
      });
    }
    removed = [];
    added = [];
  };
  while (i < from.length || j < to.length) {
    if (i < from.length && j < to.length && from[i] === to[j]) {
      flush();
      i++;
      j++;
    } else if (j >= to.length || (i < from.length && common[i + 1]![j]! >= common[i]![j + 1]!)) {
      removed.push(i++);
    } else {
      added.push(j++);
    }
  }
  flush();
  return changes;
}

/** Whether either text has more than one line, so that differences are shown by line. */
export function isMultiline(a: string, b: string): boolean {
  return /[\r\n]/.test(a) || /[\r\n]/.test(b);
}

/** Every way the live video differs from what the queue says for this target. */
export function compareVideo(
  meta: ResolvedMeta,
  platform: Platform,
  video: LiveVideo,
  now: Date,
): Difference[] {
  const differences: Difference[] = [];
  const add = (field: Field, queue: string, site: string): void => {
    differences.push({ field, queue, site });
  };

  compareSchedule(meta, video, now, add);

  // A Facebook Reel is uploaded without a title.
  if (!(platform === 'facebook' && meta.format === 'short') && !sameText(meta.title, video.title ?? '')) {
    add('title', meta.title, video.title ?? '');
  }
  const description = queueDescription(meta, platform);
  if (!sameText(description, video.description)) add('description', description, video.description);

  if (platform === 'youtube') {
    if (!sameTags(meta.tags, video.tags)) add('tags', meta.tags.join(', '), video.tags.join(', '));
    if (video.madeForKids !== meta.madeForKids) {
      add('made for kids', yesNo(meta.madeForKids), video.madeForKids === null ? 'not reported' : yesNo(video.madeForKids));
    }
  }

  if (video.processing !== 'done') {
    const state = video.processing === 'failed' ? 'failed' : 'not finished';
    add('processing', 'finished', video.processingNote ? `${state} (${video.processingNote})` : state);
  }
  return differences;
}

function compareSchedule(
  meta: ResolvedMeta,
  video: LiveVideo,
  now: Date,
  add: (field: Field, queue: string, site: string) => void,
): void {
  if (video.state === 'public') return;
  const wanted = new Date(meta.publishAtUTC);
  const scheduled = video.state === 'scheduled' ? video.publishAt : null;

  if (scheduled && seconds(scheduled) !== seconds(wanted)) {
    const [queue, site] = [formatDateTime(wanted), formatDateTime(scheduled)];
    // Minutes can read alike while the seconds differ.
    if (queue === site) add('publish time', wanted.toISOString(), scheduled.toISOString());
    else add('publish time', queue, site);
  }
  const due = scheduled ?? wanted;
  if (now.getTime() - due.getTime() > PUBLISH_GRACE_MS) {
    add('state', `public since ${formatDateTime(due)}`, `still ${video.state}`);
  } else if (!scheduled && wanted.getTime() > now.getTime()) {
    add('publish time', formatDateTime(wanted), 'not scheduled');
  }
}

function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '');
}

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);
const yesNo = (value: boolean): string => (value ? 'yes' : 'no');
