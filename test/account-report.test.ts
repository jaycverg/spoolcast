import './setup.js';
import { fakeFetch } from './fake-graph.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportAccounts, renderAccounts } from '../src/account-report.js';
import { createGraph } from '../src/facebook-live.js';
import type { YouTubeClient } from '../src/youtube-live.js';
import type { TokenStore } from '../src/tokens.js';

const APP = { app_id: '111', app_secret: 'app-secret-value' };
const NOW = new Date('2027-01-02T00:00:00Z');

const youtube = async (refreshToken: string) => ({
  channels: {
    list: async () => {
      if (refreshToken === 'bad-refresh') throw new Error(`invalid_grant for bad-refresh`);
      return { data: { items: [{
        id: 'UC1', snippet: { title: 'Chan' },
        statistics: { subscriberCount: '12', viewCount: '34', videoCount: '5' },
      }] } };
    },
  },
}) as unknown as YouTubeClient;

function graphFor(scopes: string[], dataEnds = 0) {
  return createGraph(fakeFetch({
    '/me': (_url, auth) => auth === 'Bearer bad-page-token'
      ? { error: { message: 'Expired bad-page-token', code: 190 } }
      : { id: '201', name: 'Alpha Studio', followers_count: 7 },
    '/debug_token': () => ({ data: { is_valid: true, scopes, data_access_expires_at: dataEnds } }),
  }).fetch);
}

const report = (store: TokenStore, graph = graphFor(['pages_manage_posts'])) =>
  reportAccounts(store, { youtube, graph, app: async () => APP, now: NOW });

test('working logins are reported with their totals and no problems', async () => {
  const { rows, problems } = await report({
    youtube:  { chan: { refresh_token: 'good-refresh', channel_id: 'UC1' } },
    facebook: { alpha: { page_id: '201', page_token: 'good-page-token' } },
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(
    rows.map((r) => [r.account, r.name, r.login, r.sameId, r.canPost, r.audience, r.totals]),
    [
      ['youtube:chan', 'Chan', 'works', 'yes', '—', '12 subscribers', '5 videos, 34 views'],
      ['facebook:alpha', 'Alpha Studio', 'works', 'yes', 'yes', '7 followers', '—'],
    ],
  );
  assert.equal(rows[1]!.dataAccess, 'no end date');
  assert.match(renderAccounts(rows, 'Asia/Manila'), /DATA ACCESS ENDS \(Asia\/Manila\)/);
});

test('a dead login is reported without its token and the others still run', async () => {
  const { rows, problems } = await report({
    youtube:  { dead: { refresh_token: 'bad-refresh' }, chan: { refresh_token: 'good-refresh' } },
    facebook: { dead: { page_id: '9', page_token: 'bad-page-token' } },
  });
  assert.deepEqual(rows.map((r) => r.login), ['FAILED', 'works', 'FAILED']);
  assert.deepEqual(problems, [
    'youtube:dead: invalid_grant for [redacted]',
    'facebook:dead: Facebook: Expired [redacted] (code 190)',
  ]);
});

test('another id than the saved one, and two aliases on one account, are flagged', async () => {
  const { rows, problems } = await report({
    facebook: {
      alpha: { page_id: '201', page_token: 'good-page-token' },
      other: { page_id: '999', page_token: 'good-page-token' },
    },
  });
  assert.deepEqual(rows.map((r) => r.sameId), ['yes', 'NO']);
  assert.deepEqual(problems, [
    'facebook:other: logs in to page 201, but 999 was saved.',
    'Same account (facebook 201) saved as facebook:alpha and facebook:other.',
  ]);
});

test('a token that cannot post is flagged; a passed data access date is only shown', async () => {
  const { rows, problems } = await report(
    { facebook: { alpha: { page_id: '201', page_token: 'good-page-token' } } },
    graphFor(['pages_show_list'], 1_000_000),
  );
  assert.equal(rows[0]!.canPost, 'NO');
  assert.deepEqual(problems, [
    'facebook:alpha: cannot post to this page.',
  ]);
  assert.equal(rows[0]!.dataAccess, '1970-01-12 21:46 (passed)');
});
