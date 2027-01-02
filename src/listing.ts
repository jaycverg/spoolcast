/** `list`: one row per video and target, built from the queue and the ledger only. */

import fs from 'node:fs/promises';
import path from 'node:path';
import { PATHS, VIDEO_EXTENSIONS } from './config.js';
import { parseTarget, resolveMeta } from './manifest.js';
import type { QueuedItem } from './queue.js';
import type { Ledger, LedgerEntry } from './state.js';
import type { ListFlags } from './flags.js';
import { errMsg, formatDateTime, formatTable } from './format.js';

export type ListState =
  | 'scheduled' | 'publish time passed' | 'posted' | 'failed' | 'not uploaded'
  // From the site, with --online.
  | 'public' | 'unlisted' | 'private' | 'not found' | 'not read';

export interface ListRow {
  item:       string;
  target:     string;
  state:      ListState;
  uploadedAt: Date | null;
  publishAt:  Date | null;
  title:      string;
  link:       string;
  /** The rest is filled in from the site. */
  views?:     number | null;
  likes?:     number | null;
  notes?:     string[];
  /** What `--last` counts as one video, when it is not the item. */
  video?:     string;
  /** The publish time is the site's, so it orders a row with no upload time. */
  online?:    boolean;
}

/** Titles of rows that have no readable queue files. */
export const METADATA_NOT_READ = '(metadata not read)';
export const FILE_MISSING = '(file missing)';

/**
 * One row for each item and channel target, plus every ledger entry those do not
 * cover. `problems` holds one line for each row whose metadata could not be read.
 */
export async function buildRows(
  items: QueuedItem[],
  ledger: Ledger,
  now: Date,
): Promise<{ rows: ListRow[]; problems: string[] }> {
  const rows: ListRow[] = [];
  const problems: string[] = [];
  const byKey = new Map(items.map((item) => [item.key, item]));
  const keys = new Set([...byKey.keys(), ...Object.keys(ledger)]);

  for (const key of keys) {
    const item = byKey.get(key);
    const targets = new Set([
      ...(item?.channelMeta.targets.map((t) => t.raw) ?? []),
      ...Object.keys(ledger[key] ?? {}),
    ]);
    // Only a ledger entry without a queue item needs the file looked up.
    const orphanTitle = item ? '' : (await videoExists(key)) ? METADATA_NOT_READ : FILE_MISSING;

    for (const target of targets) {
      const entry = ledger[key]?.[target];
      let title = orphanTitle;
      let publishAt: Date | null = null;
      let isShort = false;
      if (item) {
        try {
          const meta = await resolveMeta(item.metaPath, item.videoPath, item.channelMeta, parseTarget(target));
          title = meta.title;
          publishAt = new Date(meta.publishAtUTC);
          isShort = meta.format === 'short';
        } catch (err) {
          title = METADATA_NOT_READ;
          problems.push(`Could not read ${key} for ${target}: ${errMsg(err)}`);
        }
      }
      rows.push({
        item:       key,
        target,
        state:      stateOf(entry, publishAt, now),
        uploadedAt: entry?.status === 'posted' ? new Date(entry.at) : null,
        publishAt,
        title,
        link:       linkOf(target, entry, isShort),
      });
    }
  }
  return { rows, problems };
}

/**
 * Apply `--channel`, `--from`/`--to` (publish time, whole local days) and `--last`
 * (newest uploaded videos), and order by upload time, newest first.
 * `unknownTime` counts the videos a date filter left out for having no publish time.
 */
export function selectRows(
  rows: ListRow[],
  { channel, last, from, to }: ListFlags,
): { rows: ListRow[]; unknownTime: number } {
  let selected = channel === undefined ? rows : rows.filter((r) => r.item.split('/')[0] === channel);

  const videoOf = (r: ListRow): string => r.video ?? r.item;

  const unknown = new Set<string>();
  if (from !== undefined || to !== undefined) {
    const start = from === undefined ? -Infinity : dayStart(from, 0);
    const end = to === undefined ? Infinity : dayStart(to, 1);
    selected = selected.filter((r) => {
      if (!r.publishAt) {
        unknown.add(videoOf(r));
        return false;
      }
      return r.publishAt.getTime() >= start && r.publishAt.getTime() < end;
    });
  }

  // Upload time, or the site's publish time where the site no longer tells the upload time.
  const newestAt = new Map<string, number>();
  for (const r of selected) {
    const at = r.uploadedAt ?? (r.online ? r.publishAt : null);
    if (at) newestAt.set(videoOf(r), Math.max(newestAt.get(videoOf(r)) ?? 0, at.getTime()));
  }
  if (last !== undefined) {
    const newest = new Set(
      [...newestAt].sort((a, b) => b[1] - a[1]).slice(0, last).map(([video]) => video),
    );
    selected = selected.filter((r) => newest.has(videoOf(r)));
  }

  const sorted = [...selected].sort((a, b) =>
    (newestAt.get(videoOf(b)) ?? 0) - (newestAt.get(videoOf(a)) ?? 0)
    || a.item.localeCompare(b.item)
    || a.target.localeCompare(b.target));
  return { rows: sorted, unknownTime: unknown.size };
}

/**
 * The rows `list` shows. With `--online`, `--channel` was already applied when the
 * sites were read, and a hand upload has no channel in its item name.
 */
export function selectListed(rows: ListRow[], flags: ListFlags): { rows: ListRow[]; unknownTime: number } {
  return selectRows(rows, flags.online ? { ...flags, channel: undefined } : flags);
}

/** The table `list` prints; the header names the timezone of both times. */
export function renderRows(rows: ListRow[], timeZone: string, online = false): string {
  const time = (date: Date | null): string => (date ? formatDateTime(date) : '—');
  const count = (value: number | null | undefined): string => (value == null ? '—' : String(value));
  const head = ['ITEM', 'TARGET', 'STATE', `UPLOADED (${timeZone})`, `PUBLISH (${timeZone})`];
  const site = online ? ['VIEWS', 'LIKES', 'NOTE'] : [];
  return formatTable(
    [...head, ...site, 'TITLE', 'LINK'].map((title) => ({ title })),
    rows.map((r) => [
      r.item, r.target, r.state, time(r.uploadedAt), time(r.publishAt),
      ...(online ? [count(r.views), count(r.likes), r.notes?.join(', ') ?? ''] : []),
      r.title, r.link,
    ]),
  );
}

function stateOf(entry: LedgerEntry | undefined, publishAt: Date | null, now: Date): ListState {
  if (!entry) return 'not uploaded';
  if (entry.status === 'failed') return 'failed';
  if (!publishAt) return 'posted';
  return publishAt.getTime() > now.getTime() ? 'scheduled' : 'publish time passed';
}

function linkOf(target: string, entry: LedgerEntry | undefined, isShort: boolean): string {
  if (entry?.status !== 'posted') return '—';
  if (entry.url) return entry.url;
  if (target.startsWith('youtube')) return `https://www.youtube.com/watch?v=${entry.videoId}`;
  return isShort
    ? `https://www.facebook.com/reel/${entry.videoId}`
    : `https://www.facebook.com/watch/?v=${entry.videoId}`;
}

/** Local midnight at the start of a YYYY-MM-DD day, moved `offset` days. */
function dayStart(day: string, offset: number): number {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, date + offset).getTime();
}

/** Whether the video file behind a ledger key is still in the queue. */
export async function videoExists(key: string): Promise<boolean> {
  for (const ext of VIDEO_EXTENSIONS) {
    for (const name of [key + ext, key + ext.toUpperCase()]) {
      if (await fs.access(path.join(PATHS.queue, name)).then(() => true, () => false)) return true;
    }
  }
  return false;
}
