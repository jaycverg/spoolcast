/** `list --online`: the offline rows, brought up to date with what each site holds. */

import { parseTarget } from './manifest.js';
import type { Ledger } from './state.js';
import type { Sites } from './sites.js';
import { firstLine, type LiveState, type LiveVideo } from './diff.js';
import { FILE_MISSING, type ListRow, type ListState } from './listing.js';
import { errMsg } from './format.js';

/** What the ITEM column says for a video on a site that the ledger does not know. */
export const BY_HAND = 'by hand';

/** One site account and the targets that post to it. */
interface Pass {
  targets: Set<string>;
  rows:    ListRow[];
}

/**
 * Read each account that the rows and the declared targets post to, once, and
 * merge what it holds into the rows. Adds a row for every video the ledger does not know. An account that cannot be
 * read leaves its uploaded rows as `not read` and adds one line to `problems`.
 */
export async function addLive(
  rows: ListRow[],
  ledger: Ledger,
  sites: Sites,
  now: Date,
  declared: string[] = [],
): Promise<{ rows: ListRow[]; problems: string[] }> {
  const problems: string[] = [];
  const passes = new Map<string, Pass>();
  const result: ListRow[] = [];
  const unusable = new Set<string>();

  /** The pass that reads this target, or undefined when it has no usable account. */
  const passFor = (target: string): Pass | undefined => {
    if (unusable.has(target)) return undefined;
    let account: string;
    try {
      account = sites.account(parseTarget(target));
    } catch (err) {
      unusable.add(target);
      problems.push(`could not read ${target}: ${errMsg(err)}`);
      return undefined;
    }
    const pass = passes.get(account) ?? { targets: new Set<string>(), rows: [] };
    pass.targets.add(target);
    passes.set(account, pass);
    return pass;
  };

  for (const row of rows) {
    const pass = passFor(row.target);
    if (pass) pass.rows.push(row);
    else result.push(unread(row, ledger));
  }
  declared.forEach(passFor);

  // Every ledger id, so a video another channel uploaded is not taken for a hand upload.
  const known = new Set(Object.values(ledger).flatMap((entries) =>
    Object.entries(entries).flatMap(([target, entry]) =>
      entry.status === 'posted' ? [`${target.split(':')[0]} ${entry.videoId}`] : [])));

  for (const [account, pass] of passes) {
    const platform = account.split(':')[0]!;
    const ids = pass.rows.flatMap((row) => idOf(row, ledger) ?? []);
    let videos: Map<string, LiveVideo>;
    try {
      videos = await sites.list(account, ids);
    } catch (err) {
      problems.push(`could not read ${[...pass.targets].join(', ')}: ${errMsg(err)}`);
      result.push(...pass.rows.map((row) => unread(row, ledger)));
      continue;
    }

    const copies = possibleCopies(videos.values());
    const target = [...pass.targets].sort()[0]!;
    for (const row of pass.rows) {
      const id = idOf(row, ledger);
      if (!id) {
        result.push(row);
        continue;
      }
      const video = videos.get(id);
      result.push(video ? found(row, video, copies.has(id), now) : { ...row, state: 'not found' });
    }
    for (const video of videos.values()) {
      if (known.has(`${platform} ${video.id}`)) continue;
      result.push({
        item:       BY_HAND,
        target,
        video:      `${account} ${video.id}`,
        state:      liveState(video.state, video.publishAt, now),
        uploadedAt: video.uploadedAt,
        publishAt:  video.publishAt,
        title:      video.title || firstLine(video.description),
        link:       video.url,
        views:      video.views,
        likes:      video.likes,
        notes:      copies.has(video.id) ? ['possible copy'] : [],
        online:     true,
      });
    }
  }
  return { rows: result, problems };
}

/**
 * Ids of videos that share a title with another of the same account, or, for those
 * without a title (Reels), the first line of the description.
 */
export function possibleCopies(videos: Iterable<LiveVideo>): Set<string> {
  const groups = new Map<string, string[]>();
  for (const video of videos) {
    const title = video.title?.trim();
    const key = title ? `title ${title}` : firstLine(video.description) && `line ${firstLine(video.description)}`;
    if (key) groups.set(key, [...(groups.get(key) ?? []), video.id]);
  }
  return new Set([...groups.values()].filter((ids) => ids.length > 1).flat());
}

function idOf(row: ListRow, ledger: Ledger): string | undefined {
  const entry = ledger[row.item]?.[row.target];
  return entry?.status === 'posted' ? entry.videoId : undefined;
}

function unread(row: ListRow, ledger: Ledger): ListRow {
  return idOf(row, ledger) ? { ...row, state: 'not read' } : row;
}

function found(row: ListRow, video: LiveVideo, copy: boolean, now: Date): ListRow {
  const missing = row.title === FILE_MISSING;
  return {
    ...row,
    state:      liveState(video.state, video.publishAt, now),
    uploadedAt: row.uploadedAt ?? video.uploadedAt,
    // A public video whose publish time the site omits keeps the queue's.
    publishAt:  video.publishAt ?? (video.state === 'public' ? row.publishAt : null),
    title:      video.title || (missing ? firstLine(video.description) : row.title),
    views:      video.views,
    likes:      video.likes,
    notes:      [...(missing ? ['file missing'] : []), ...(copy ? ['possible copy'] : [])],
    online:     true,
  };
}

/** A schedule that has passed without publishing leaves the video private. */
function liveState(state: LiveState, publishAt: Date | null, now: Date): ListState {
  if (state !== 'scheduled') return state;
  return publishAt && publishAt.getTime() > now.getTime() ? 'scheduled' : 'private';
}
