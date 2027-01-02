/**
 * Flags of the commands that reject what they do not know. A misspelled flag must
 * stop the command, never be ignored.
 */

import { parseArgs, type ParseArgsConfig } from 'node:util';

/** The arguments after the command's own words (`list`, or `auth facebook`). */
export function commandArgs(argv: string[], ...words: string[]): string[] {
  const args = argv.slice(2);
  return words.every((word, i) => args[i] === word) ? args.slice(words.length) : args;
}

export interface ListFlags {
  channel?: string;
  last?:    number;
  /** YYYY-MM-DD, both days included. */
  from?:    string;
  to?:      string;
  online?:  boolean;
}

export function parseListFlags(args: string[]): ListFlags {
  const { values } = strict(args, {
    channel: { type: 'string' },
    last:    { type: 'string' },
    from:    { type: 'string' },
    to:      { type: 'string' },
    online:  { type: 'boolean' },
  });
  const { channel, last, from, to } = values as Record<string, string | undefined>;
  const online = values['online'] === true;
  if (last !== undefined && !/^[1-9]\d*$/.test(last)) {
    throw new Error(`--last must be a positive whole number (got "${last}").`);
  }
  checkDate('--from', from);
  checkDate('--to', to);
  if (from && to && from > to) throw new Error(`--from ${from} is after --to ${to}.`);
  return { channel, last: last === undefined ? undefined : Number(last), from, to, online };
}

export function parseCheckFlags(args: string[]): { key?: string } {
  const { positionals } = strict(args, {}, true);
  if (positionals.length > 1) throw new Error('check takes at most one <key-or-prefix>.');
  return { key: positionals[0] };
}

export interface UpdateFlags {
  key?:     string;
  restore?: string;
  write:    boolean;
}

export function parseUpdateFlags(args: string[]): UpdateFlags {
  const { values, positionals } = strict(args, {
    write:   { type: 'boolean' },
    restore: { type: 'string' },
  }, true);
  const restore = values['restore'] as string | undefined;
  if (positionals.length > 1 || (positionals.length === 1) === (restore !== undefined)) {
    throw new Error('update takes either one <key-or-prefix> or --restore <saved-file>.');
  }
  return { key: positionals[0], restore, write: values['write'] === true };
}

export function parseAccountsFlags(args: string[]): void {
  strict(args, {});
}

export interface AuthFacebookFlags {
  name?:  string;
  token?: string;
  page?:  string;
}

export function parseAuthFacebookFlags(args: string[]): AuthFacebookFlags {
  const { values, positionals } = strict(args, {
    name:  { type: 'string' },
    token: { type: 'string' },
    page:  { type: 'string' },
  }, true);
  // A stray word here is often a token pasted without --token, so it is not echoed.
  if (positionals.length > 0) {
    throw new Error('Unexpected argument. A token must follow --token.');
  }
  const { name, token, page } = values as Record<string, string | undefined>;
  if (name === '') throw new Error('--name must not be empty.');
  if (page !== undefined && !/^\d+$/.test(page)) throw new Error('--page must be a numeric page id.');
  return { name, token, page };
}

function strict(args: string[], options: NonNullable<ParseArgsConfig['options']>, allowPositionals = false) {
  return parseArgs({ args, options, strict: true, allowPositionals });
}

function checkDate(flag: string, value: string | undefined): void {
  if (value === undefined) return;
  const date = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`${flag} must be a date as YYYY-MM-DD (got "${value}").`);
  }
}
