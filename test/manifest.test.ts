import { write } from './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTarget, readManifest, resolveMeta } from '../src/manifest.js';

const channel = { targets: [], defaults: {}, overrides: {} };
const meta = write('queue/c/v.json', {
  title: 't', description: 'd', publishAt: '2020-01-01 00:00 +08:00', format: 'video',
});

test('resolveMeta reads a past video that the Facebook window check refuses', async () => {
  const target = parseTarget('facebook');
  await assert.rejects(readManifest(meta, 'v.mp4', channel, target),
    /publishAt "2020-01-01 00:00 \+08:00" is less than 10 minutes in the future/);
  assert.equal((await resolveMeta(meta, 'v.mp4', channel, target)).publishAtUTC, '2019-12-31T16:00:00.000Z');
});
