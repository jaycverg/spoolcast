import './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getFacebookAccount, getYouTubeAccount } from '../src/tokens.js';

test('a missing login names the spoolcast command that adds it', () => {
  assert.throws(() => getYouTubeAccount({}),
    { message: 'No youtube accounts authorized. Run: spoolcast auth youtube' });
  assert.throws(() => getFacebookAccount({ facebook: { a: { page_id: '1', page_token: 't' } } }, 'b'),
    { message: 'No facebook account "b". Authorized: a. Run "spoolcast auth facebook --name b" to add it.' });
});
