/** `check`: compare what each site holds with the queue files. */

import { parseTarget, resolveMeta, type ResolvedMeta, type Target } from './manifest.js';
import { matchesKey, type QueuedItem } from './queue.js';
import type { Ledger } from './state.js';
import type { Sites } from './sites.js';
import { compareVideo, isMultiline, lineChanges, type Difference, type LineChange, type LiveVideo } from './diff.js';
import { videoExists } from './listing.js';
import { errMsg, redact } from './format.js';

export interface CheckLine {
  item:        string;
  target:      string;
  status:      'matches' | 'differs' | 'not found' | 'not read' | 'failed' | 'not uploaded' | 'file missing, not compared';
  detail?:     string;
  differences: Difference[];
}

/** Statuses that make the command exit 1. */
const BAD: ReadonlySet<CheckLine['status']> = new Set(['differs', 'not found', 'not read', 'failed']);

export function isBad(line: CheckLine): boolean {
  return BAD.has(line.status);
}

interface Wanted {
  line:    CheckLine;
  target:  Target;
  meta:    ResolvedMeta;
  videoId: string;
}

/** An uploaded video that was read from its site, with what the queue says for it. */
export interface ReadPost extends Wanted {
  account: string;
  video:   LiveVideo;
}

/**
 * One line for each video and target under `prefix` (all without one), and what the
 * site holds for those that were uploaded. Each account is read once. A line with a
 * post in `posts` still has the status "not read", for the caller to set.
 * `problems` holds why something could not be read.
 * @throws If `prefix` names nothing in the queue or the ledger.
 */
export async function readPosts(
  items: QueuedItem[],
  ledger: Ledger,
  sites: Sites,
  prefix?: string,
): Promise<{ lines: CheckLine[]; posts: Map<CheckLine, ReadPost>; problems: string[] }> {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const keys = [...new Set([...byKey.keys(), ...Object.keys(ledger)])]
    .filter((key) => prefix === undefined || matchesKey(key, prefix))
    .sort();
  if (prefix !== undefined && keys.length === 0) throw new Error(`No video matches "${prefix}".`);

  const lines: CheckLine[] = [];
  const problems: string[] = [];
  const accounts = new Map<string, Wanted[]>();
  const unusable = new Set<string>();

  for (const key of keys) {
    const item = byKey.get(key);
    const exists = item !== undefined || await videoExists(key);
    const targets = new Set([
      ...(item?.channelMeta.targets.map((t) => t.raw) ?? []),
      ...Object.keys(ledger[key] ?? {}),
    ]);
    for (const raw of [...targets].sort()) {
      const entry = ledger[key]?.[raw];
      const line: CheckLine = { item: key, target: raw, status: 'not read', differences: [] };
      lines.push(line);
      if (!exists) {
        line.status = 'file missing, not compared';
      } else if (!entry) {
        line.status = 'not uploaded';
      } else if (entry.status === 'failed') {
        line.status = 'failed';
        line.detail = redact(entry.error);
      } else if (!item) {
        line.detail = 'its metadata could not be read';
      } else {
        let target: Target;
        let meta: ResolvedMeta;
        try {
          target = parseTarget(raw);
          meta = await resolveMeta(item.metaPath, item.videoPath, item.channelMeta, target);
        } catch (err) {
          line.detail = errMsg(err);
          problems.push(`could not read ${key} for ${raw}: ${line.detail}`);
          continue;
        }
        try {
          const account = sites.account(target);
          accounts.set(account, [...(accounts.get(account) ?? []), { line, target, meta, videoId: entry.videoId }]);
        } catch (err) {
          // The account fails for every video alike, so it is said once.
          if (!unusable.has(raw)) problems.push(`could not read ${raw}: ${errMsg(err)}`);
          unusable.add(raw);
        }
      }
    }
  }

  const posts = new Map<CheckLine, ReadPost>();
  for (const [account, wanted] of accounts) {
    let videos: Map<string, LiveVideo>;
    try {
      videos = await sites.get(account, wanted.map((w) => w.videoId));
    } catch (err) {
      const targets = [...new Set(wanted.map((w) => w.target.raw))].join(', ');
      problems.push(`could not read ${targets}: ${errMsg(err)}`);
      continue;
    }
    for (const one of wanted) {
      const video = videos.get(one.videoId);
      if (video) posts.set(one.line, { ...one, account, video });
      else one.line.status = 'not found';
    }
  }
  return { lines, posts, problems };
}

/** One line for each video and target under `prefix`, comparing the uploaded ones. */
export async function checkVideos(
  items: QueuedItem[],
  ledger: Ledger,
  sites: Sites,
  now: Date,
  prefix?: string,
): Promise<{ lines: CheckLine[]; problems: string[] }> {
  const { lines, posts, problems } = await readPosts(items, ledger, sites, prefix);
  for (const [line, { target, meta, video }] of posts) {
    line.differences = compareVideo(meta, target.platform, video, now);
    line.status = line.differences.length ? 'differs' : 'matches';
  }
  return { lines, problems };
}

/** The report `check` prints: one line per video and target, differences under it. */
export function renderCheck(lines: CheckLine[]): string {
  const out: string[] = [];
  const counts = new Map<string, number>();
  for (const line of lines) {
    counts.set(line.status, (counts.get(line.status) ?? 0) + 1);
    out.push(`${line.item} ${line.target}: ${line.status}${line.detail ? ` (${line.detail})` : ''}`);
    for (const difference of line.differences) out.push(`  ${describe(difference)}`);
  }
  out.push('', [...counts].map(([status, n]) => `${n} ${status}`).join('; '));
  return out.join('\n');
}

/** One line for one difference: a long text is shown at its first line that differs. */
function describe({ field, queue, site }: Difference): string {
  // A line break inside a title or a tag is shown quoted: by line there may be nothing to show.
  if (field !== 'description' || !isMultiline(queue, site)) return `${field}: queue ${quote(queue)} | site ${quote(site)}`;
  const [first, ...rest] = lineChanges(queue, site);
  const text = (side: LineChange['from']): string => (side === undefined ? '(none)' : quote(side.text));
  const more = rest.length === 0 ? ''
    : ` (${rest.length} more ${rest.length === 1 ? 'line differs' : 'lines differ'})`;
  return `${field}, line ${(first!.from ?? first!.to)!.line}: queue ${text(first!.from)} | site ${text(first!.to)}${more}`;
}

const quote = (text: string): string => JSON.stringify(text);
