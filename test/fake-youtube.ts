/** A stand-in for the YouTube client, shaped like the replies the commands read. */

import type { youtube_v3 } from 'googleapis';
import type { YouTubeClient } from '../src/youtube-live.js';

export interface FakeYouTube {
  client: YouTubeClient;
  /** The ids of each `videos.list` call. */
  reads:  string[][];
  /** The request of each `videos.update` call. */
  updates: Array<{ part: string[]; requestBody: youtube_v3.Schema$Video }>;
  /** The request options of each `videos.update` call. */
  updateOptions: unknown[];
}

/** `uploads` are the pages of the uploads playlist; `videos` is what exists, by id. */
export function fakeYouTube(
  videos: Record<string, youtube_v3.Schema$Video>,
  uploads: string[][] = [Object.keys(videos)],
): FakeYouTube {
  const reads: string[][] = [];
  const updates: FakeYouTube['updates'] = [];
  const updateOptions: unknown[] = [];
  const client = {
    channels: {
      list: async () => ({ data: { items: [{ contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] } }),
    },
    playlistItems: {
      list: async ({ pageToken }: { pageToken?: string }) => {
        const page = Number(pageToken ?? 0);
        return { data: {
          items: (uploads[page] ?? []).map((videoId) => ({ contentDetails: { videoId } })),
          nextPageToken: page + 1 < uploads.length ? String(page + 1) : null,
        } };
      },
    },
    videos: {
      list: async ({ id }: { id: string[] }) => {
        reads.push(id);
        return { data: { items: id.filter((i) => videos[i]).map((i) => structuredClone({ id: i, ...videos[i] })) } };
      },
      // Like the API, a sent part is replaced: what the request leaves out is gone.
      update: async ({ part, requestBody }: FakeYouTube['updates'][number], options?: unknown) => {
        updateOptions.push(options);
        updates.push(structuredClone({ part, requestBody }));
        const video = videos[requestBody.id!] as Record<string, Record<string, unknown>>;
        for (const name of part) {
          const readOnly = name === 'snippet' ? ['publishedAt'] : ['uploadStatus', 'madeForKids'];
          const kept = Object.entries(video[name]!).filter(([key]) => readOnly.includes(key));
          video[name] = { ...structuredClone(requestBody[name as 'snippet']!), ...Object.fromEntries(kept) };
          if (name === 'snippet') video[name]!['defaultAudioLanguage'] ??= 'en-US';
        }
        return { data: {} };
      },
    },
  } as unknown as YouTubeClient;
  return { client, reads, updates, updateOptions };
}
