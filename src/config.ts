import path from 'node:path';

/**
 * The working root that holds `queue/` and `.secrets/`.
 *
 * Resolved from the invoking process's cwd, never from this module's location:
 * once installed as a package the source lives under `node_modules/`, and
 * anchoring there would hide the user's queue and write tokens inside the
 * dependency tree. `SPOOLCAST_HOME` overrides it so the tool can be driven from
 * another directory (cron jobs, CI, a queue on external storage).
 */
const ROOT = process.env.SPOOLCAST_HOME
  ? path.resolve(process.env.SPOOLCAST_HOME)
  : process.cwd();

/** Absolute paths used throughout the tool. */
export const PATHS = {
  root:           ROOT,
  secrets:        path.join(ROOT, '.secrets'),
  googleClient:   path.join(ROOT, '.secrets', 'google-client.json'),
  fbApp:          path.join(ROOT, '.secrets', 'fb-app.json'),
  tokens:         path.join(ROOT, '.secrets', 'tokens.json'),
  state:          path.join(ROOT, 'queue', 'state.json'),
  queue:          path.join(ROOT, 'queue'),
} as const;

/**
 * Accepted video file extensions (lowercase, leading dot), in preference order.
 * One video per queue folder; the file is resolved by extension regardless of
 * its stem (see `resolveVideoFile` in `video.ts`).
 */
export const VIDEO_EXTENSIONS = ['.mp4', '.mov'] as const;

/**
 * Channel-level meta filenames (`queue/<channel>/…`), in preference order.
 * `_meta.json` is preferred so the channel manifest is easy to spot at a glance;
 * plain `meta.json` is still accepted for backward compatibility. The first that
 * exists wins (see `readChannelManifest` in `manifest.ts`).
 */
export const CHANNEL_META_FILENAMES = ['_meta.json', 'meta.json'] as const;

/**
 * Shared (folder-default) video meta filename used inside a sub-folder as the
 * fallback when a video has no stem-named `<video>.json` (see
 * `resolveMetaForVideo` in `video.ts`). Deliberately plain `meta.json` so it
 * stays distinct from the channel manifest's `_meta.json`.
 */
export const SHARED_META_FILENAME = 'meta.json';

/** YouTube OAuth 2.0 scopes needed for upload and channel management. */
export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube',
] as const;

/** Facebook Graph API version — pin so breaking changes don't hit silently. */
export const FB_GRAPH_VERSION = 'v21.0';

/** Base URL for the standard Graph API (used for Reels start/finish phases). */
export const FB_GRAPH_BASE = `https://graph.facebook.com/${FB_GRAPH_VERSION}`;

/** Base URL for resumable Facebook video uploads (long-form /videos endpoint). */
export const FB_VIDEO_UPLOAD_BASE = `https://graph-video.facebook.com/${FB_GRAPH_VERSION}`;

/** Base URL for the Reels binary upload host (rupload), used in the Reels upload phase. */
export const FB_REELS_RUPLOAD_BASE = `https://rupload.facebook.com/video-upload/${FB_GRAPH_VERSION}`;

/** Loopback port used during YouTube OAuth flow. */
export const YOUTUBE_OAUTH_PORT = 8080;

/**
 * Minimum seconds a Facebook scheduled post must be in the future.
 * The platform requires at least 10 minutes from now.
 */
export const FB_MIN_SCHEDULE_SECS = 10 * 60;

/** `update` changes a post only when its current and new publish times are this far ahead. */
export const UPDATE_MIN_LEAD_SECS = 15 * 60;

/** How often `update` reads a post back after changing it, and the pause between reads: 60 seconds in all. */
export const READ_BACK_ATTEMPTS = 13;
export const READ_BACK_WAIT_MS = 5000;

/**
 * Maximum seconds a Facebook scheduled post can be in the future.
 * The platform caps at 6 months.
 */
export const FB_MAX_SCHEDULE_SECS = 6 * 30 * 24 * 60 * 60;
