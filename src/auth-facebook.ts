/**
 * One-time Facebook Page token exchange flow: `spoolcast auth facebook`.
 *
 * Get a short-lived user token from Graph API Explorer
 * (scopes: pages_show_list, pages_manage_posts, pages_read_engagement) and pass it
 * as --token <value>, or paste it at the prompt. The chosen Page's id and token are
 * stored in .secrets/tokens.json (see page-choice.ts).
 */

import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { loadFbAppCreds } from './tokens.js';
import { createGraph } from './facebook-live.js';
import { authorizePage } from './page-choice.js';
import { commandArgs, parseAuthFacebookFlags } from './flags.js';
import { errMsg } from './format.js';

const graph = createGraph();

async function question(text: string): Promise<string> {
  const rl = readline.createInterface({ input, output });
  try {
    return await rl.question(text);
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const flags = parseAuthFacebookFlags(commandArgs(process.argv, 'auth', 'facebook'));
  const app = await loadFbAppCreds();
  graph.hide(app.app_secret);

  let shortToken = flags.token;
  if (!shortToken) {
    console.log('\nGet a short-lived user token from:');
    console.log('  https://developers.facebook.com/tools/explorer');
    console.log('Required scopes: pages_show_list, pages_manage_posts, pages_read_engagement\n');
    shortToken = (await question('Paste your short-lived user token: ')).trim();
  }
  if (!shortToken) {
    throw new Error('No user token provided.');
  }

  await authorizePage({
    graph,
    app,
    shortToken,
    name:   flags.name,
    pageId: flags.page,
    ask:    input.isTTY ? question : null,
    log:    (line) => console.log(line),
  });
}

main().catch((err) => {
  console.error('auth:facebook failed:', graph.redact(errMsg(err)));
  process.exit(1);
});
