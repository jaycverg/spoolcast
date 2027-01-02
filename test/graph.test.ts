import './setup.js';
import { fakeFetch } from './fake-graph.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGraph, GraphError } from '../src/facebook-live.js';
import { redact } from '../src/format.js';

const NEXT = 'https://graph.facebook.com/v25.0/me/accounts?after=abc&access_token=user-token-value';

test('the token goes in the header, and paging drops it from the next URL', async () => {
  const fake = fakeFetch({
    '/me/accounts': (url) => url.searchParams.has('after')
      ? { data: [2] }
      : { data: [1], paging: { next: NEXT } },
  });
  const entries = await createGraph(fake.fetch).list('/me/accounts', { token: 'user-token-value' });
  assert.deepEqual(entries, [1, 2]);
  assert.equal(fake.calls.length, 2);
  for (const call of fake.calls) {
    assert.equal(call.authorization, 'Bearer user-token-value');
    assert.equal(call.url.includes('user-token-value'), false);
  }
});

test('a next page on another host is not followed', async () => {
  const fake = fakeFetch({
    '/me/accounts': () => ({ data: [1], paging: { next: 'https://elsewhere.invalid/me/accounts' } }),
  });
  await assert.rejects(createGraph(fake.fetch).list('/me/accounts', { token: 't' }), /another host/);
  assert.equal(fake.calls.length, 1);
});

test('a refused request gives the message and codes, without known credentials', async () => {
  const fake = fakeFetch({
    '/me': () => ({ error: { message: 'Bad token user-token-value for secret a|b', code: 190 } }),
  });
  const graph = createGraph(fake.fetch);
  graph.hide('a|b');
  await assert.rejects(graph.request('/me', { token: 'user-token-value' }), (err: GraphError) => {
    assert.equal(err.message, 'Facebook: Bad token [redacted] for secret [redacted] (code 190)');
    assert.equal(err.code, 190);
    return true;
  });
});

test('a network failure that quotes the URL is cleaned', async () => {
  const graph = createGraph(async (input) => { throw new Error(`cannot fetch ${String(input)}`); });
  graph.hide('s3cret|value');
  await assert.rejects(
    graph.request('/oauth/access_token', { params: { client_secret: 's3cret|value' } }),
    (err: Error) => !err.message.includes('s3cret') && err.message.includes('client_secret=[redacted]'),
  );
});

test('a reply that is not JSON is reported with its status, cleaned', async () => {
  const graph = createGraph(async () => new Response('oops user-token-value', { status: 502 }));
  await assert.rejects(graph.request('/me', { token: 'user-token-value' }),
    { message: 'Facebook: HTTP 502: oops [redacted]' });
});

test('redact removes token-shaped strings it was never told about', () => {
  assert.equal(
    redact('ya29.abc-def and EAAabcdefghij0123456789xyz'),
    '[redacted] and [redacted]',
  );
});
