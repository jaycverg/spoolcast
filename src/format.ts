/** Text output shared by the commands: tables, local dates and safe error messages. */

/** A table column. `min` is its width when no cell is wider; the title's length by default. */
export interface Column {
  title: string;
  min?:  number;
}

/** An aligned table: header, a dashed rule, then one line per row. */
export function formatTable(columns: Column[], rows: string[][]): string {
  const widths = columns.map((column, i) =>
    Math.max(column.min ?? column.title.length, ...rows.map((row) => row[i]!.length)));
  const line = (cells: string[]): string =>
    cells.map((cell, i) => cell.padEnd(widths[i]!, ' ')).join('  ');
  const header = line(columns.map((column) => column.title));
  return [header, '-'.repeat(header.length), ...rows.map(line)].join('\n');
}

/** "YYYY-MM-DD HH:mm" in the computer's timezone. */
export function formatDateTime(date: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ` +
    `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** The name of the computer's timezone, e.g. "Europe/Paris". */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The message of anything thrown. */
export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Remove credentials from text that is about to be printed: every known secret (also
 * in its URL-encoded form), credential query parameters, and strings shaped like
 * Google or Facebook access tokens.
 */
export function redact(text: string, secrets: Iterable<string> = []): string {
  // Longest first, so a secret that contains another is removed whole.
  const known = [...secrets].filter(Boolean).sort((a, b) => b.length - a.length);
  let out = text;
  for (const secret of known) {
    out = out.replaceAll(secret, '[redacted]').replaceAll(encodeURIComponent(secret), '[redacted]');
  }
  return out
    .replace(/\b(access_token|client_secret|fb_exchange_token|input_token|refresh_token)=[^&\s"']+/g, '$1=[redacted]')
    .replace(/\b(ya29\.[\w-]+|EAA[A-Za-z0-9]{20,})/g, '[redacted]');
}
