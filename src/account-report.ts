/** `accounts`: check every saved login against the site it belongs to. */

import type { TokenStore } from './tokens.js';
import { testFacebookLogin, type AppCreds, type Graph } from './facebook-live.js';
import { testYouTubeLogin, type YouTubeClient } from './youtube-live.js';
import { errMsg, formatDateTime, formatTable, redact } from './format.js';

export interface AccountSources {
  /** A client for one saved refresh token. */
  youtube:  (refreshToken: string) => Promise<YouTubeClient>;
  graph:    Graph;
  app:      () => Promise<AppCreds>;
  now:      Date;
}

export interface AccountRow {
  account:    string;
  name:       string;
  login:      'works' | 'FAILED';
  sameId:     'yes' | 'NO' | 'not recorded' | '—';
  canPost:    'yes' | 'NO' | '—';
  audience:   string;
  totals:     string;
  dataAccess: string;
}

/** One row per saved account, and one line for everything that is wrong. */
export async function reportAccounts(
  store: TokenStore,
  sources: AccountSources,
): Promise<{ rows: AccountRow[]; problems: string[] }> {
  const rows: AccountRow[] = [];
  const problems: string[] = [];
  /** Aliases by the account they log in to. */
  const owners = new Map<string, string[]>();
  const own = (platform: string, id: string | undefined, account: string): void => {
    if (id) owners.set(`${platform} ${id}`, [...(owners.get(`${platform} ${id}`) ?? []), account]);
  };

  const failed = (account: string, name: string | undefined, reason: string): void => {
    rows.push({
      account, name: name ?? '—', login: 'FAILED', sameId: '—', canPost: '—',
      audience: '—', totals: '—', dataAccess: '—',
    });
    problems.push(`${account}: ${reason}`);
  };

  for (const [alias, saved] of Object.entries(store.youtube ?? {})) {
    const account = `youtube:${alias}`;
    try {
      const channel = await testYouTubeLogin(await sources.youtube(saved.refresh_token));
      const sameId = compareIds(saved.channel_id, channel.id);
      if (sameId === 'NO') {
        problems.push(`${account}: logs in to channel ${channel.id}, but ${saved.channel_id} was saved.`);
      }
      rows.push({
        account,
        name:       channel.title,
        login:      'works',
        sameId,
        canPost:    '—',
        audience:   channel.subscribers === null ? 'hidden' : `${channel.subscribers} subscribers`,
        totals:     `${channel.videos} videos, ${channel.views} views`,
        dataAccess: '—',
      });
      own('youtube', channel.id, account);
    } catch (err) {
      failed(account, saved.channel_title, redact(errMsg(err), [saved.refresh_token]));
      own('youtube', saved.channel_id, account);
    }
  }

  for (const [alias, saved] of Object.entries(store.facebook ?? {})) {
    const account = `facebook:${alias}`;
    sources.graph.hide(saved.page_token);
    try {
      const page = await testFacebookLogin(sources.graph, saved.page_token, await sources.app());
      const sameId = compareIds(saved.page_id, page.id);
      const ends = page.dataAccessEnds;
      if (sameId === 'NO') {
        problems.push(`${account}: logs in to page ${page.id}, but ${saved.page_id} was saved.`);
      }
      if (!page.canPost) problems.push(`${account}: cannot post to this page.`);
      rows.push({
        account,
        name:       page.name,
        login:      'works',
        sameId,
        canPost:    page.canPost ? 'yes' : 'NO',
        audience:   page.followers === null ? '—' : `${page.followers} followers`,
        totals:     '—',
        // Shown, not flagged: tokens past this date still answer these reads.
        dataAccess: !ends ? 'no end date' : formatDateTime(ends) + (ends <= sources.now ? ' (passed)' : ''),
      });
      own('facebook', page.id, account);
    } catch (err) {
      failed(account, saved.page_name, sources.graph.redact(errMsg(err)));
      own('facebook', saved.page_id, account);
    }
  }

  for (const [owner, aliases] of owners) {
    if (aliases.length > 1) problems.push(`Same account (${owner}) saved as ${aliases.join(' and ')}.`);
  }
  return { rows, problems };
}

/** The table `accounts` prints. */
export function renderAccounts(rows: AccountRow[], timeZone: string): string {
  return formatTable(
    ['ACCOUNT', 'NAME', 'LOGIN', 'SAME ID', 'CAN POST', 'AUDIENCE', 'TOTALS', `DATA ACCESS ENDS (${timeZone})`]
      .map((title) => ({ title })),
    rows.map((r) => [r.account, r.name, r.login, r.sameId, r.canPost, r.audience, r.totals, r.dataAccess]),
  );
}

function compareIds(saved: string | undefined, live: string): AccountRow['sameId'] {
  if (!saved) return 'not recorded';
  return saved === live ? 'yes' : 'NO';
}
