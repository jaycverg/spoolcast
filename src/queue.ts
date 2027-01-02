/**
 * The queue on disk: which video items exist and what their ledger keys are.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { PATHS } from './config.js';
import { listVideoFiles, resolveMetaForVideo } from './video.js';
import { readChannelManifest, type ChannelMeta } from './manifest.js';
import { errMsg } from './format.js';

/**
 * A queued video item (one video + its meta) that passed validation, ready to upload or plan.
 * - `key`         — ledger key & display name: the relative path to the video stem.
 * - `videoPath`   — absolute path to the video file.
 * - `metaPath`    — absolute path to the resolved meta file (stem-named or shared).
 * - `channelMeta` — the parsed channel meta (supplies targets + shared layers).
 */
export interface QueuedItem {
  key:         string;
  videoPath:   string;
  metaPath:    string;
  channelMeta: ChannelMeta;
}

/** Everything found in queue/. `skipped` counts the "[skip]" warnings already printed. */
export interface QueueScan {
  channels: string[];
  /** The meta of each channel that has a valid one, with or without videos. */
  channelMetas: Map<string, ChannelMeta>;
  items:    QueuedItem[];
  skipped:  number;
}

/**
 * Scan queue/ two levels deep. Top level: each directory child is a channel (the
 * queue/state.json file is naturally excluded by the isDirectory filter).
 * A channel or video that cannot be used is warned about and left out.
 *
 * @returns The scan, or null when the queue directory cannot be read.
 */
export async function scanQueue(): Promise<QueueScan | null> {
  const queueEntries = await fs.readdir(PATHS.queue, { withFileTypes: true }).catch(() => null);
  if (!queueEntries) return null;

  const channels = queueEntries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  // Collect valid video items across all channels, keyed by their video stem path.
  const items: QueuedItem[] = [];
  const channelMetas = new Map<string, ChannelMeta>();
  let skipped = 0;
  for (const channel of channels) {
    const channelPath = path.join(PATHS.queue, channel);

    // Read + validate the channel meta. Missing/invalid meta or empty targets
    // skips the whole channel.
    let channelMeta: ChannelMeta;
    try {
      channelMeta = await readChannelManifest(channelPath);
    } catch (err) {
      console.warn(`[skip] ${channel}: ${errMsg(err)}`);
      skipped++;
      continue;
    }
    channelMetas.set(channel, channelMeta);

    // Two sources of video items per channel:
    //   1. videos directly under the channel folder (channel-root items), and
    //   2. videos inside each immediate sub-folder.
    // The channel-root `_meta.json`/`meta.json` is the channel manifest, so a channel-root
    // video must carry its own `<stem>.json` (no shared-meta fallback). Sub-folder videos
    // may fall back to the sub-folder's `meta.json`.
    const locations: Array<{ dir: string; allowSharedMeta: boolean }> = [
      { dir: channelPath, allowSharedMeta: false },
    ];
    const channelEntries = await fs.readdir(channelPath, { withFileTypes: true }).catch(() => []);
    for (const sub of channelEntries.filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
      locations.push({ dir: path.join(channelPath, sub), allowSharedMeta: true });
    }

    for (const { dir, allowSharedMeta } of locations) {
      for (const videoPath of await listVideoFiles(dir)) {
        const key = ledgerKey(videoPath);
        const metaPath = await resolveMetaForVideo(videoPath, allowSharedMeta);
        if (!metaPath) {
          const want = allowSharedMeta ? 'meta.json or <video-name>.json' : '<video-name>.json';
          console.warn(`[skip] ${key}: missing ${want} for ${path.basename(videoPath)}`);
          skipped++;
          continue;
        }
        items.push({ key, videoPath, metaPath, channelMeta });
      }
    }
  }

  return { channels, channelMetas, items, skipped };
}

/**
 * The ledger key for a video item: the queue-relative path to the video file with
 * its extension stripped, using POSIX separators (e.g. "channel/sub/clip").
 */
export function ledgerKey(videoPath: string): string {
  const rel   = path.relative(PATHS.queue, videoPath);
  const noExt = rel.slice(0, rel.length - path.extname(rel).length);
  return noExt.split(path.sep).join('/');
}

/** Whether `prefix` names this item key, exactly or as a folder above it. */
export function matchesKey(key: string, prefix: string): boolean {
  return key === prefix || key.startsWith(prefix + '/');
}
