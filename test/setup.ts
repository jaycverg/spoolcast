/**
 * Import this first in every test file. It points SPOOLCAST_HOME at a new
 * temporary folder before any module reads it, and refuses all network access.
 */

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolcast-test-'));

process.env['SPOOLCAST_HOME'] = HOME;
process.env['TZ'] = 'Asia/Manila';
delete process.env['FB_APP_ID'];
delete process.env['FB_APP_SECRET'];

globalThis.fetch = async () => {
  throw new Error('A test tried to reach the network.');
};
net.Socket.prototype.connect = function connect(): never {
  throw new Error('A test tried to reach the network.');
};

/** Write a file under the temporary home, creating its folders. */
export function write(relative: string, content: unknown): string {
  const file = path.join(HOME, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}
