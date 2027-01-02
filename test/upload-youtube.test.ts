import { write } from './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uploadToYouTube } from '../src/upload-youtube.js';
import type { YouTubeClient } from '../src/youtube-live.js';

test('an upload notifies subscribers', async () => {
  const requests: Array<{ notifySubscribers?: boolean; part?: string[] }> = [];
  const client = {
    videos: {
      insert: async (request: { notifySubscribers?: boolean; part?: string[]; media: { body: NodeJS.ReadableStream } }) => {
        requests.push(request);
        // Drain the file so its stream closes.
        for await (const chunk of request.media.body) void chunk;
        return { data: { id: 'vid1' } };
      },
    },
  } as unknown as YouTubeClient;

  await uploadToYouTube(write('queue/c/v.mp4', 'x'), {
    title: 't', description: 'd', tags: [], categoryId: '22', publishAtUTC: '2027-03-01T00:00:00.000Z',
    publishAtUnix: 0, madeForKids: false, playlistId: null, format: 'video',
  }, { refresh_token: 'r' }, client);

  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.notifySubscribers, true);
});
