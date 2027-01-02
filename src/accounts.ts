/** `spoolcast accounts`: which accounts are saved, and do their logins work. Read-only. */

import { loadFbAppCreds, loadGoogleClient, loadTokens } from './tokens.js';
import { createGraph } from './facebook-live.js';
import { createYouTubeClient } from './youtube-live.js';
import { commandArgs, parseAccountsFlags } from './flags.js';
import { renderAccounts, reportAccounts } from './account-report.js';
import { errMsg, localTimeZone, redact } from './format.js';

async function main(): Promise<void> {
  parseAccountsFlags(commandArgs(process.argv, 'accounts'));

  const { rows, problems } = await reportAccounts(await loadTokens(), {
    youtube: async (refreshToken) => createYouTubeClient(await loadGoogleClient(), refreshToken),
    graph:   createGraph(),
    app:     loadFbAppCreds,
    now:     new Date(),
  });

  if (rows.length === 0) console.log('No accounts saved. Run: spoolcast auth youtube|facebook');
  else console.log(renderAccounts(rows, localTimeZone()));
  if (problems.length > 0) {
    console.error('');
    for (const problem of problems) console.error(problem);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('accounts failed:', redact(errMsg(err)));
  process.exit(1);
});
