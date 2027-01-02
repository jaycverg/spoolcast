/** `spoolcast list`: show the queue and what was uploaded. Read-only; offline without --online. */

import { PATHS } from './config.js';
import { scanQueue } from './queue.js';
import { loadState, migrateLedgerKeys } from './state.js';
import { commandArgs, parseListFlags } from './flags.js';
import { buildRows, renderRows, selectRows } from './listing.js';
import { errMsg, localTimeZone, redact } from './format.js';
import { addLive } from './online.js';
import { connectSites } from './connect.js';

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

  const now = new Date();
  let { rows, problems } = await buildRows(scan.items, ledger, now);
  if (flags.online) {
    // Narrowed first, so only this channel's accounts are read.
    const shown = channel === undefined ? rows : rows.filter((r) => r.item.split('/')[0] === channel);
    // Declared targets too: a channel with no videos may hold posts made by hand.
    const declared = [...scan.channelMetas]
      .filter(([name]) => channel === undefined || name === channel)
      .flatMap(([, meta]) => meta.targets.map((target) => target.raw));
    const live = await addLive(shown, ledger, await connectSites(), now, declared);
    rows = live.rows;
    problems = [...problems, ...live.problems];
  }
  // `--channel` is already applied online, where a hand upload has no channel in its name.
  const selected = selectRows(rows, flags.online ? { ...flags, channel: undefined } : flags);

  if (selected.rows.length === 0) console.log('Nothing to list.');
  else console.log(renderRows(selected.rows, localTimeZone(), flags.online));
  if (selected.unknownTime > 0) {
    console.log(`\n${selected.unknownTime} video(s) with no known publish time left out.`);
  }

  for (const problem of problems) console.error(problem);
  if (problems.length > 0 || scan.skipped > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('list failed:', redact(errMsg(err)));
  process.exit(1);
});
