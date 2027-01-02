import { HOME, write } from './setup.js';
import { fakeFetch } from './fake-graph.js';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { beforeEach, test } from 'node:test';
import { createGraph, type Graph } from '../src/facebook-live.js';
import { authorizePage, type PageAuthOptions } from '../src/page-choice.js';
import { askLine } from '../src/prompt.js';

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
  return { run, lines, questions, fetch: fake.fetch, calls: fake.calls, out: () => lines.join('\n') };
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

// A login saved by another command while this one waits on Facebook or on the answer.
const store = () => JSON.parse(fs.readFileSync(TOKENS, 'utf8'));
const yt = { refresh_token: 'yt-refresh' };
const twoPages: World = { listed: [ALPHA, BETA], scopes: [] };

/** Answer "1", after another command has written the token store. */
const answerAfter = (other: object) => async () => {
  write('.secrets/tokens.json', other);
  return '1';
};

for (const [label, before, meanwhile] of [
  ['a YouTube login', { facebook: {} }, { facebook: {}, youtube: { main: yt } }],
  ['another Facebook alias', { facebook: {} }, { facebook: { other: alias(GAMMA) } }],
  ['a token file that did not exist', null, { youtube: { main: yt }, facebook: { other: alias(GAMMA) } }],
] as const) {
  test(`${label} saved while the page question waits is kept`, async () => {
    if (before) write('.secrets/tokens.json', before);
    const run = setup(twoPages, { ask: answerAfter(meanwhile) });
    await run.run();
    const { 'alpha-studio': added, ...others } = store().facebook;
    assert.equal(added.page_id, '201');
    assert.deepEqual({ ...store(), facebook: others }, meanwhile);
  });
}

test('the replaced page is the one in the file at the save', async () => {
  seed({ shop: alias(ALPHA) });
  const run = setup(twoPages, { name: 'shop', ask: answerAfter({ facebook: { shop: alias(GAMMA) } }) });
  await run.run();
  assert.match(run.out(), /Replaced: page "Gamma Garden" \(203\)/);
});

test('an alias removed while the page question waits is reported as new', async () => {
  seed({ shop: alias(BETA) });
  const run = setup(twoPages, { name: 'shop', ask: answerAfter({ facebook: {} }) });
  await run.run();
  assert.match(run.out(), /Replaced: nothing \(new alias\)/);
});

/** A setup where another command writes the token store while Facebook answers `route`. */
function savedDuring(route: string, other: object, world: World, options: Partial<PageAuthOptions> = {}) {
  const inner = createGraph(setup(world).fetch);
  const meanwhile = (requested: string) => {
    if (requested === route) write('.secrets/tokens.json', other);
  };
  const graph: Graph = {
    ...inner,
    request: (path, opts) => { meanwhile(path); return inner.request(path, opts); },
    list:    (path, opts) => { meanwhile(path); return inner.list(path, opts); },
  };
  return setup(world, { ...options, graph });
}

for (const [label, route, world, options] of [
  ['the page list is read', '/me/accounts', { listed: [ALPHA], scopes: [] }, {}],
  ['--page is read', '/201', { listed: [], scopes: [], byId: { '201': ALPHA } }, { pageId: '201' }],
] as Array<[string, string, World, Partial<PageAuthOptions>]>) {
  test(`a login saved while ${label} is kept`, async () => {
    seed({});
    const run = savedDuring(route, { youtube: { main: yt }, facebook: { other: alias(GAMMA) } }, world, options);
    await run.run();
    assert.deepEqual(store().youtube, { main: yt });
    assert.deepEqual(Object.keys(store().facebook), ['other', 'alpha-studio']);
  });
}

test('a lone page is not taken over an alias that changed page while the list was read', async () => {
  seed({ shop: alias(ALPHA) });
  const run = savedDuring('/me/accounts', { facebook: { shop: alias(BETA) } },
    { listed: [ALPHA], scopes: [] }, { name: 'shop' });
  await assert.rejects(run.run(), /no terminal to ask/);
  assert.equal(saved().shop.page_id, '202');
});

test('input ending at the page question saves nothing', { timeout: 5000 }, async () => {
  const input = new PassThrough();
  input.end();
  const run = setup(twoPages, { ask: (q) => askLine(q, input, new PassThrough()) });
  await assert.rejects(run.run(), /Input ended before an answer was given\. Nothing saved\./);
  assert.equal(fs.existsSync(TOKENS), false);
});

// Facebook may echo what it was sent. These values match no generic token pattern.
const echo = `refused for ${SHORT} and ${LONG} with ${APP.app_secret}`;
const refusal = () => ({ error: { message: echo, code: 190 } });

function refused(routes: Record<string, () => object>) {
  const fake = fakeFetch({ '/oauth/access_token': () => ({ access_token: LONG }), ...routes });
  const lines: string[] = [];
  const run = (graph = createGraph(fake.fetch), options: Partial<PageAuthOptions> = {}) =>
    authorizePage({ graph, app: APP, shortToken: SHORT, ask: null, log: (l) => lines.push(l), ...options });
  return { run, lines, fetch: fake.fetch };
}

function assertHidden(err: Error, lines: string[]): boolean {
  assert.match(err.message, /refused for \[redacted\]/);
  assertNoSecrets(`${err.message}\n${lines.join('\n')}`);
  return true;
}

test('a refused exchange puts no credential in the error or the log', async () => {
  // No long-lived token exists yet, so the reply can only echo what was sent.
  const { run, lines } = refused({
    '/oauth/access_token': () => ({ error: { message: `refused for ${SHORT} with ${APP.app_secret}`, code: 190 } }),
  });
  await assert.rejects(run(), (err: Error) => assertHidden(err, lines));
});

test('a refused page list puts no credential in the error or the log', async () => {
  const { run, lines } = refused({ '/me/accounts': refusal });
  await assert.rejects(run(), (err: Error) => assertHidden(err, lines));
});

test('a page that is refused by id is logged without credentials', async () => {
  const { run, lines } = refused({
    '/me/accounts': () => ({ data: [ALPHA] }),
    '/debug_token': () => ({ data: { granular_scopes: [{ scope: 'pages_show_list', target_ids: ['909'] }] } }),
    '/909':         refusal,
  });
  await run();
  assert.match(lines.join('\n'), /Could not read page 909: Facebook: refused for \[redacted\]/);
  assertNoSecrets(lines.join('\n'));
});

// The request helper also registers a token it sends, so the stand-in here refuses
// before sending: only what authorizePage registered itself can be removed.
test('the long-lived token is hidden as soon as it is received', async () => {
  const { run, lines, fetch } = refused({});
  const inner = createGraph(fetch);
  const graph: Graph = {
    ...inner,
    request: (route, opts) => route === '/203'
      ? Promise.reject(new Error(inner.redact(echo)))
      : inner.request(route, opts),
  };
  await assert.rejects(run(graph, { pageId: '203' }), (err: Error) => assertHidden(err, lines));
});
