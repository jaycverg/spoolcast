import { write } from './setup.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';
import {
  getFacebookAccount, getYouTubeAccount, loadFbAppCreds, loadGoogleClient, loadTokens,
} from '../src/tokens.js';

test('a missing login names the spoolcast command that adds it', () => {
  assert.throws(() => getYouTubeAccount({}),
    { message: 'No youtube accounts authorized. Run: spoolcast auth youtube' });
  assert.throws(() => getFacebookAccount({ facebook: { a: { page_id: '1', page_token: 't' } } }, 'b'),
    { message: 'No facebook account "b". Authorized: a. Run "spoolcast auth facebook --name b" to add it.' });
});

// Node's own JSON error quotes the text around the fault.
const FAULTY = '{"a": Zq9secretZq9}';
const SECRET_FILES: Array<[string, () => Promise<unknown>]> = [
  ['tokens.json', loadTokens],
  ['fb-app.json', loadFbAppCreds],
  ['google-client.json', loadGoogleClient],
];

for (const [name, load] of SECRET_FILES) {
  test(`a malformed ${name} is named and none of it is quoted`, async () => {
    assert.throws(() => JSON.parse(FAULTY), /Zq9/);
    const file = write(`.secrets/${name}`, FAULTY);
    await assert.rejects(load(), (err: Error) => {
      assert.equal(err.message, `${file} is not valid JSON.`);
      assert.doesNotMatch(inspect(err), /Zq9/);
      return true;
    });
  });
}
