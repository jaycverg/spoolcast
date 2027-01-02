/** `spoolcast list`: show the queue and what was uploaded. Offline and read-only. */

import { PATHS } from './config.js';
import { scanQueue } from './queue.js';
import { loadState, migrateLedgerKeys } from './state.js';
import { commandArgs, parseListFlags } from './flags.js';
import { buildRows, renderRows, selectRows } from './listing.js';
import { errMsg, localTimeZone } from './format.js';

async function main(): Promise<void> {
  const flags = parseListFlags(commandArgs(process.argv, 'list'));

  const scan = await scanQueue();
  if (!scan) throw new Error(`Queue directory not found: ${PATHS.queue}`);
  const ledger = await loadState();
  // In memory only: `run` is what persists migrated keys.
  await migrateLedgerKeys(ledger, PATHS.queue);

  const { channel } = flags;
  // A channel whose folder is gone still has ledger entries to show.
  const known = new Set([...scan.channels, ...Object.keys(ledger).map((key) => key.split('/')[0]!)]);
  if (channel !== undefined && !known.has(channel)) {
    throw new Error(`Unknown channel "${channel}". Known: ${[...known].sort().join(', ')}`);
  }

  const { rows, problems } = await buildRows(scan.items, ledger, new Date());
  const selected = selectRows(rows, flags);

  if (selected.rows.length === 0) console.log('Nothing to list.');
  else console.log(renderRows(selected.rows, localTimeZone()));
  if (selected.unknownTime > 0) {
    console.log(`\n${selected.unknownTime} video(s) with no known publish time left out.`);
  }

  for (const problem of problems) console.error(problem);
  if (problems.length > 0 || scan.skipped > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('list failed:', errMsg(err));
  process.exit(1);
});
