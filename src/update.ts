/** `spoolcast update`: change posts to match the queue, or restore what was changed. */

import { setTimeout as sleep } from 'node:timers/promises';
import { PATHS } from './config.js';
import { scanQueue } from './queue.js';
import { loadState, migrateLedgerKeys } from './state.js';
import { commandArgs, parseUpdateFlags } from './flags.js';
import { restorePosts, updateFromQueue, type UpdateDeps } from './update-report.js';
import { readSaved } from './saved-values.js';
import { connectSites } from './connect.js';
import { errMsg, redact } from './format.js';

async function main(): Promise<void> {
  const { key, restore, write } = parseUpdateFlags(commandArgs(process.argv, 'update'));
  // Read first: a bad file stops the command before any request.
  const saved = restore === undefined ? undefined : await readSaved(restore);

  const scan = await scanQueue();
  if (!scan) throw new Error(`Queue directory not found: ${PATHS.queue}`);

  const deps: UpdateDeps = {
    sites:   await connectSites(),
    now:     () => new Date(),
    wait:    (ms) => sleep(ms),
    saveDir: PATHS.queue,
    print:   (line) => console.log(line),
  };

  let result;
  if (saved) {
    result = await restorePosts(saved, scan.items, write, deps);
  } else {
    const ledger = await loadState();
    // In memory only: `run` is what persists migrated keys.
    await migrateLedgerKeys(ledger, PATHS.queue);
    result = await updateFromQueue(scan.items, ledger, key!, write, deps);
  }

  for (const problem of result.problems) console.error(problem);
  if (!result.ok || scan.skipped > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('update failed:', redact(errMsg(err)));
  process.exit(1);
});
