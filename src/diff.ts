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
