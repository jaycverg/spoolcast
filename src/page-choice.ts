/** `auth facebook`: exchange the token, choose one Page and save it under an alias. */

import { loadTokens, saveTokens, type FacebookAccount } from './tokens.js';
import { listGrantedPages, readPage, type AppCreds, type Graph, type GrantedPages, type Page } from './facebook-live.js';

export interface PageAuthOptions {
  graph:      Graph;
  app:        AppCreds;
  shortToken: string;
  /** `--name` */
  name?:      string;
  /** `--page` */
  pageId?:    string;
  /** Ask a question; null when there is no terminal to ask in. */
  ask:        ((question: string) => Promise<string>) | null;
  log:        (line: string) => void;
}

/** Save one granted Page's token. Nothing is written unless a Page was chosen. */
export async function authorizePage(options: PageAuthOptions): Promise<void> {
  const { graph, app, shortToken, name, pageId, log } = options;
  graph.hide(shortToken, app.app_secret);

  log('\nExchanging for a long-lived user token…');
  // The exchange takes its values in the URL; no error text includes the URL.
  const exchange = await graph.request<{ access_token?: string }>('/oauth/access_token', {
    params: {
      grant_type:        'fb_exchange_token',
      client_id:         app.app_id,
      client_secret:     app.app_secret,
      fb_exchange_token: shortToken,
    },
  });
  const userToken = exchange.access_token;
  if (!userToken) throw new Error('Facebook returned no long-lived token.');
  graph.hide(userToken);
  log('Long-lived user token obtained ✓');

  let page: Page;
  if (pageId) {
    page = await readPage(graph, pageId, userToken);
  } else {
    log('Fetching granted pages…');
    const granted = await listGrantedPages(graph, userToken, app);
    reportGaps(granted, log);
    page = await choosePage(granted, (await loadTokens()).facebook ?? {}, options);
  }

  const alias = name ?? slugify(page.name) ?? 'default';
  // Read again just before writing, so a login saved while this command waited is kept.
  const store = await loadTokens();
  const previous = store.facebook?.[alias];
  store.facebook = {
    ...store.facebook,
    [alias]: { page_id: page.id, page_token: page.access_token, page_name: page.name },
  };
  await saveTokens(store);

  log(`\n✓ Saved page "${page.name}" (${page.id}) as alias "${alias}".`);
  log(`  Replaced: ${describeReplaced(previous, page)}`);
  log(`  Use it in meta.json as a target: "facebook:${alias}"`);
  const all = Object.keys(store.facebook);
  if (all.length > 1) log(`  Authorized Facebook pages: ${all.join(', ')}`);
}

/** Say which granted Pages could not be offered. */
function reportGaps({ unreadable, mayBeIncomplete }: GrantedPages, log: (line: string) => void): void {
  for (const { id, reason } of unreadable) log(`Could not read page ${id}: ${reason}`);
  if (mayBeIncomplete) {
    log('This list may be incomplete: Facebook did not name the granted pages.');
    log('If a page is missing, run: spoolcast auth facebook --page <id>');
  }
}

/**
 * A single Page is taken without asking only when no alias was named, or the alias
 * is that Page's own name or already holds it. Anything else is asked, so a Page
 * is never saved under another's alias because Facebook left one out of the list.
 */
async function choosePage(
  { pages }: GrantedPages,
  saved: Record<string, FacebookAccount>,
  { name, ask }: PageAuthOptions,
): Promise<Page> {
  if (pages.length === 0) {
    throw new Error(
      'No pages found for this user token. Make sure you selected the pages_show_list scope, ' +
      'or name the page with --page <id>.'
    );
  }

  const only = pages.length === 1 ? pages[0]! : undefined;
  if (only && (name === undefined || name === slugify(only.name) || saved[name]?.page_id === only.id)) {
    return only;
  }

  const listing = pages.map((p, i) => `  [${i + 1}] ${p.name} (${p.id})`).join('\n');
  if (!ask) {
    throw new Error(
      `Nothing saved: there is no terminal to ask which page to use.\nAvailable pages:\n${listing}\n` +
      'Run again with: spoolcast auth facebook --page <id>'
    );
  }
  const answer = await ask(`\nAvailable pages:\n${listing}\n\nEnter page number: `);
  const page = pages[Number(answer.trim()) - 1];
  if (!page) throw new Error(`Invalid selection: "${answer.trim()}". Nothing saved.`);
  return page;
}

function describeReplaced(previous: FacebookAccount | undefined, page: Page): string {
  if (!previous) return 'nothing (new alias)';
  if (previous.page_id === page.id) return 'the same page (token renewed)';
  return `page "${previous.page_name ?? 'unknown'}" (${previous.page_id})`;
}

/** Slugify a page name into a safe alias key (lowercase, alphanumerics + dashes). */
function slugify(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const slug = name.toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || undefined;
}
