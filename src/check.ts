/** `spoolcast check`: do the posts on each site match the queue files? Read-only. */

import { PATHS } from './config.js';
import { scanQueue } from './queue.js';
import { loadState, migrateLedgerKeys } from './state.js';
import { commandArgs, parseCheckFlags } from './flags.js';
import { checkVideos, isBad, renderCheck } from './check-report.js';
import { connectSites } from './connect.js';
import { errMsg, redact } from './format.js';

async function main(): Promise<void> {
  const { key } = parseCheckFlags(commandArgs(process.argv, 'check'));

  const scan = await scanQueue();
  if (!scan) throw new Error(`Queue directory not found: ${PATHS.queue}`);
  const ledger = await loadState();
  // In memory only: `run` is what persists migrated keys.
  await migrateLedgerKeys(ledger, PATHS.queue);

  const { lines, problems } = await checkVideos(scan.items, ledger, await connectSites(), new Date(), key);

  console.log(renderCheck(lines));
  for (const problem of problems) console.error(problem);
  if (lines.some(isBad) || problems.length > 0 || scan.skipped > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('check failed:', redact(errMsg(err)));
  process.exit(1);
});
