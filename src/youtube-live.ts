/** YouTube Data API access for commands that read or change what is already on the site. */

import { google, type youtube_v3 } from 'googleapis';
import type { EditableValues, LiveState, LiveVideo } from './diff.js';

export type YouTubeClient = youtube_v3.Youtube;

/** Client for one channel: the shared OAuth client plus that channel's refresh token. */
export function createYouTubeClient(
  creds: { client_id: string; client_secret: string },
  refreshToken: string,
): YouTubeClient {
  const oauth2Client = new google.auth.OAuth2(creds.client_id, creds.client_secret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  return google.youtube({ version: 'v3', auth: oauth2Client });
}

/** The channel a login belongs to, with its totals. `subscribers` is null when hidden. */
export interface YouTubeChannelInfo {
  id:          string;
  title:       string;
  subscribers: number | null;
  views:       number;
  videos:      number;
}

/**
 * Check a login by reading its own channel.
 * @throws If the API refuses the login or it has no channel.
 */
export async function testYouTubeLogin(youtube: YouTubeClient): Promise<YouTubeChannelInfo> {
  const response = await youtube.channels.list({ part: ['snippet', 'statistics'], mine: true });
  const channel = response.data.items?.[0];
  if (!channel?.id) throw new Error('This login has no YouTube channel.');
  const stats = channel.statistics;
  return {
    id:          channel.id,
    title:       channel.snippet?.title ?? '',
    subscribers: stats?.hiddenSubscriberCount ? null : Number(stats?.subscriberCount ?? 0),
    views:       Number(stats?.viewCount ?? 0),
    videos:      Number(stats?.videoCount ?? 0),
  };
}

/** A YouTube video, with the API resource: an update has to send whole parts back. */
export interface YouTubeVideo extends LiveVideo {
  resource: youtube_v3.Schema$Video;
}

/** The API's limit on ids in one `videos.list` and on entries in one playlist page. */
const PAGE_SIZE = 50;

/** Read videos by id. An id the reply leaves out is not on the channel. */
export async function getYouTubeVideos(youtube: YouTubeClient, ids: string[]): Promise<Map<string, YouTubeVideo>> {
  const videos = new Map<string, YouTubeVideo>();
  const wanted = [...new Set(ids)];
  for (let from = 0; from < wanted.length; from += PAGE_SIZE) {
    const response = await youtube.videos.list({
      part: ['snippet', 'status', 'statistics'],
      id:   wanted.slice(from, from + PAGE_SIZE),
    });
    for (const resource of response.data.items ?? []) {
      if (resource.id) videos.set(resource.id, toVideo(resource.id, resource));
    }
  }
  return videos;
}

/**
 * The writable fields of each part that an update resends. A sent part that leaves one
 * out does not keep it as it was in every case: Google clears some, resets some to a
 * default and keeps others. An unset `defaultAudioLanguage` becomes "en-US".
 *
 * Leaving out `selfDeclaredMadeForKids` or `containsSyntheticMedia` keeps the current
 * value. The second is not listed: `videos.list` never returns it.
 */
export const SNIPPET_FIELDS = [
  'title', 'description', 'tags', 'categoryId', 'defaultLanguage', 'defaultAudioLanguage',
] as const;
export const STATUS_FIELDS = [
  'privacyStatus', 'publishAt', 'license', 'embeddable', 'publicStatsViewable',
  'selfDeclaredMadeForKids',
] as const;

/**
 * Change a scheduled video. Only a part holding a change is sent, and it is sent
 * whole: the values not being changed come from `video`, which must be a fresh read.
 */
export async function updateYouTubeVideo(
  youtube: YouTubeClient,
  video: YouTubeVideo,
  values: EditableValues,
): Promise<void> {
  const { publishAt, ...text } = values;
  const part: string[] = [];
  const requestBody: youtube_v3.Schema$Video = { id: video.id };
  if (Object.keys(text).length > 0) {
    part.push('snippet');
    requestBody.snippet = { ...present(video.resource.snippet, SNIPPET_FIELDS), ...text };
  }
  if (publishAt !== undefined) {
    part.push('status');
    requestBody.status = { ...present(video.resource.status, STATUS_FIELDS), privacyStatus: 'private', publishAt };
  }
  // No retries: the library resends a PUT, which would apply it later without a fresh check.
  await youtube.videos.update({ part, requestBody }, { retry: false });
}

/** The listed fields the resource has; none is made up. */
function present(source: object | undefined, fields: readonly string[]): Record<string, unknown> {
  const values = (source ?? {}) as Record<string, unknown>;
  return Object.fromEntries(fields.flatMap((field) => (values[field] == null ? [] : [[field, values[field]]])));
}

/** Every upload of the login's channel, plus the given ids its uploads list does not hold. */
export async function listYouTubeVideos(
  youtube: YouTubeClient,
  alsoIds: string[],
): Promise<Map<string, YouTubeVideo>> {
  const response = await youtube.channels.list({ part: ['contentDetails'], mine: true });
  const playlistId = response.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!playlistId) throw new Error('This login has no YouTube channel.');

  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    let page;
    try {
      page = await youtube.playlistItems.list({
        part: ['contentDetails'], playlistId, maxResults: PAGE_SIZE, pageToken,
      });
    } catch (err) {
      // A channel that never uploaded has no uploads playlist to read.
      if (pageToken === undefined && refusalReason(err) === 'playlistNotFound') break;
      throw err;
    }
    for (const item of page.data.items ?? []) {
      if (item.contentDetails?.videoId) ids.push(item.contentDetails.videoId);
    }
    pageToken = page.data.nextPageToken ?? undefined;
  } while (pageToken);

  return getYouTubeVideos(youtube, [...ids, ...alsoIds]);
}

/** The `reason` of a refused API request, e.g. "playlistNotFound". */
function refusalReason(err: unknown): string | undefined {
  const refused = err as { response?: { data?: { error?: { errors?: Array<{ reason?: string }> } } } };
  return refused.response?.data?.error?.errors?.[0]?.reason;
}

function toVideo(id: string, resource: youtube_v3.Schema$Video): YouTubeVideo {
  const { snippet, status, statistics } = resource;
  const publishedAt = toDate(snippet?.publishedAt);
  const scheduledAt = toDate(status?.publishAt);
  let state: LiveState = 'private';
  if (status?.privacyStatus === 'public') state = 'public';
  else if (status?.privacyStatus === 'unlisted') state = 'unlisted';
  else if (scheduledAt) state = 'scheduled';

  const upload = status?.uploadStatus;
  const reason = status?.failureReason ?? status?.rejectionReason ?? undefined;
  return {
    id,
    title:       snippet?.title ?? '',
    description: snippet?.description ?? '',
    tags:        snippet?.tags ?? [],
    madeForKids: status?.selfDeclaredMadeForKids ?? status?.madeForKids ?? null,
    state,
    // publishedAt is the upload time until the video is public, then the publish time.
    publishAt:   state === 'public' ? publishedAt : state === 'scheduled' ? scheduledAt : null,
    uploadedAt:  state === 'public' ? null : publishedAt,
    views:       toCount(statistics?.viewCount),
    likes:       toCount(statistics?.likeCount),
    processing:  upload === 'processed' ? 'done'
      : upload === 'failed' || upload === 'rejected' || upload === 'deleted' ? 'failed' : 'pending',
    processingNote: reason,
    url:         `https://www.youtube.com/watch?v=${id}`,
    resource,
  };
}

const toDate = (value: string | null | undefined): Date | null => (value ? new Date(value) : null);
const toCount = (value: string | null | undefined): number | null => (value == null ? null : Number(value));
