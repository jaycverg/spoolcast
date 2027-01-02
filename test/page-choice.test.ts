import { HOME, write } from './setup.js';
import { fakeFetch } from './fake-graph.js';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { createGraph } from '../src/facebook-live.js';
import { authorizePage, type PageAuthOptions } from '../src/page-choice.js';

const APP = { app_id: '111', app_secret: 'app-secret-value' };
const SHORT = 'short-user-token';
const LONG = 'long-user-token';
const SECRETS = [APP.app_secret, SHORT, LONG, 'page-token-201', 'page-token-202', 'page-token-203'];
const TOKENS = path.join(HOME, '.secrets', 'tokens.json');

const page = (id: string, name: string) => ({ id, name, access_token: `page-token-${id}` });
const ALPHA = page('201', 'Alpha Studio');
const BETA = page('202', 'Beta Kitchen');
const GAMMA = page('203', 'Gamma Garden');

interface World {
  listed:   object[];
  scopes:   Array<{ scope: string; target_ids?: string[] }>;
  byId?:    Record<string, object>;
}

function setup(world: World, options: Partial<PageAuthOptions> = {}) {
  const byId = Object.fromEntries(
    Object.entries(world.byId ?? {}).map(([id, body]) => [`/${id}`, () => body]),
  );
  const fake = fakeFetch({
    '/oauth/access_token': () => ({ access_token: LONG }),
    '/me/accounts':        () => ({ data: world.listed }),
    '/debug_token':        () => ({ data: { is_valid: true, granular_scopes: world.scopes } }),
    ...byId,
  });
  const lines: string[] = [];
  const questions: string[] = [];
  const run = () => authorizePage({
    graph:      createGraph(fake.fetch),
    app:        APP,
    shortToken: SHORT,
    ask:        null,
    log:        (line) => lines.push(line),
    ...options,
  });
  return { run, lines, questions, calls: fake.calls, out: () => lines.join('\n') };
}

const saved = () => JSON.parse(fs.readFileSync(TOKENS, 'utf8')).facebook;
const seed = (facebook: object) => write('.secrets/tokens.json', { facebook });
const alias = (p: { id: string; name: string }) =>
  ({ page_id: p.id, page_token: 'old-token', page_name: p.name });

function assertNoSecrets(text: string): void {
  for (const secret of [...SECRETS, `${APP.app_id}|${APP.app_secret}`]) {
    assert.equal(text.includes(secret), false, `output holds a credential: ${text}`);
  }
}

beforeEach(() => fs.rmSync(path.join(HOME, '.secrets'), { recursive: true, force: true }));

test('a granted page left out of /me/accounts is read by id and offered', async () => {
  const asked: string[] = [];
  const run = setup({
    listed: [ALPHA],
    scopes: [{ scope: 'pages_show_list', target_ids: ['201', '202'] }],
    byId:   { '202': BETA },
  }, { ask: async (q) => { asked.push(q); return '2'; } });
  await run.run();

  assert.match(asked[0]!, /\[1\] Alpha Studio \(201\)\n {2}\[2\] Beta Kitchen \(202\)/);
  assert.equal(saved()['beta-kitchen'].page_id, '202');
  assert.equal(saved()['beta-kitchen'].page_token, 'page-token-202');
  assert.match(run.out(), /Saved page "Beta Kitchen" \(202\) as alias "beta-kitchen"/);
  assert.match(run.out(), /Replaced: nothing \(new alias\)/);
  assert.doesNotMatch(run.out(), /may be incomplete/);
  assertNoSecrets(run.out() + asked.join(''));
});

test('a granted page that cannot be read is listed with the reason', async () => {
  const run = setup({ listed: [ALPHA], scopes: [{ scope: 'pages_show_list', target_ids: ['201', '909'] }] });
  await run.run();
  assert.match(run.out(), /Could not read page 909: Facebook: Object does not exist \(code 100, subcode 33\)/);
  assert.equal(saved()['alpha-studio'].page_id, '201');
});

test('a pages_* scope without ids says the list may be incomplete and names --page', async () => {
  const run = setup({ listed: [ALPHA], scopes: [{ scope: 'pages_show_list' }] });
  await run.run();
  assert.match(run.out(), /may be incomplete/);
  assert.match(run.out(), /--page <id>/);
});

test('ids under other scopes are not read as pages', async () => {
  const run = setup({
    listed: [ALPHA],
    scopes: [
      { scope: 'pages_show_list', target_ids: ['201'] },
      { scope: 'business_management', target_ids: ['555'] },
    ],
    byId: { '555': page('555', 'Not A Page') },
  });
  await run.run();
  assert.equal(run.calls.some((c) => c.path === '/555'), false);
  assert.deepEqual(Object.keys(saved()), ['alpha-studio']);
});

test('--page reads a page that is not in the list, and nothing else', async () => {
  const run = setup({ listed: [ALPHA], scopes: [], byId: { '203': GAMMA } }, { pageId: '203', name: 'garden' });
  await run.run();
  assert.equal(saved()['garden'].page_id, '203');
  assert.equal(run.calls.some((c) => c.path === '/me/accounts'), false);
});

test('--page saves nothing when the page gives no token', async () => {
  const run = setup({ listed: [ALPHA], scopes: [], byId: { '203': { id: '203', name: 'Gamma Garden' } } }, { pageId: '203' });
  await assert.rejects(run.run(), /Page 203 gave no Page token/);
  assert.equal(fs.existsSync(TOKENS), false);
});

test('a single page under another name is asked about, not taken', async () => {
  seed({ 'beta-kitchen': alias(BETA) });
  const asked: string[] = [];
  const run = setup({ listed: [ALPHA], scopes: [{ scope: 'pages_show_list' }] },
    { name: 'beta-kitchen', ask: async (q) => { asked.push(q); return ''; } });
  await assert.rejects(run.run(), /Invalid selection/);
  assert.equal(asked.length, 1);
  assert.equal(saved()['beta-kitchen'].page_id, '202');
});

test('with no terminal, nothing is saved and the pages and --page form are listed', async () => {
  seed({ 'beta-kitchen': alias(BETA) });
  const before = fs.readFileSync(TOKENS, 'utf8');
  const run = setup({ listed: [ALPHA], scopes: [] }, { name: 'beta-kitchen' });
  await assert.rejects(run.run(), (err: Error) => {
    assert.match(err.message, /Nothing saved/);
    assert.match(err.message, /\[1\] Alpha Studio \(201\)/);
    assert.match(err.message, /spoolcast auth facebook --page <id>/);
    assertNoSecrets(err.message);
    return true;
  });
  assert.equal(fs.readFileSync(TOKENS, 'utf8'), before);
});

test('a single page is taken when --name is its own name', async () => {
  const run = setup({ listed: [ALPHA], scopes: [] }, { name: 'alpha-studio' });
  await run.run();
  assert.equal(saved()['alpha-studio'].page_id, '201');
});

test('a single page is taken when the alias already holds that page', async () => {
  seed({ shop: alias(ALPHA) });
  const run = setup({ listed: [ALPHA], scopes: [] }, { name: 'shop' });
  await run.run();
  assert.equal(saved().shop.page_token, 'page-token-201');
  assert.match(run.out(), /Replaced: the same page \(token renewed\)/);
});

test('the replaced page is named', async () => {
  seed({ shop: alias(BETA) });
  const run = setup({ listed: [ALPHA, BETA], scopes: [] }, { name: 'shop', ask: async () => '1' });
  await run.run();
  assert.match(run.out(), /Replaced: page "Beta Kitchen" \(202\)/);
});

test('no page at all is an error that names --page', async () => {
  const run = setup({ listed: [], scopes: [] });
  await assert.rejects(run.run(), /No pages found.*--page <id>/s);
  assert.equal(fs.existsSync(TOKENS), false);
});
