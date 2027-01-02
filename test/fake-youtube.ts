/** A stand-in for the YouTube client, shaped like the replies the commands read. */

import type { youtube_v3 } from 'googleapis';
import type { YouTubeClient } from '../src/youtube-live.js';

export interface FakeYouTube {
  client: YouTubeClient;
  /** The ids of each `videos.list` call. */
  reads:  string[][];
}

/** `uploads` are the pages of the uploads playlist; `videos` is what exists, by id. */
export function fakeYouTube(
  videos: Record<string, youtube_v3.Schema$Video>,
  uploads: string[][] = [Object.keys(videos)],
): FakeYouTube {
  const reads: string[][] = [];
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
        return { data: { items: id.filter((i) => videos[i]).map((i) => ({ id: i, ...videos[i] })) } };
      },
    },
  } as unknown as YouTubeClient;
  return { client, reads };
}
