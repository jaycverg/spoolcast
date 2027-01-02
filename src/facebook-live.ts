/** Facebook Graph API access for sign-in and for commands that read what is on the site. */

import { FB_GRAPH_BASE } from './config.js';
import { errMsg, redact } from './format.js';

export interface GraphOptions {
  /** Sent in the Authorization header, never in the URL. */
  token?:  string;
  params?: Record<string, string>;
  method?: 'GET' | 'POST';
}

/** Request helper. Every error it throws has the known credentials removed. */
export interface Graph {
  request<T>(path: string, options?: GraphOptions): Promise<T>;
  /** Every entry of a list edge, following `paging.next` to the last page. */
  list<T>(path: string, options?: GraphOptions): Promise<T[]>;
  /** Register credentials that must never appear in an error. */
  hide(...secrets: string[]): void;
  /** Remove the registered credentials from a text. */
  redact(text: string): string;
}

/** A refused Graph request, with Facebook's error code when it sent one. */
export class GraphError extends Error {
  constructor(message: string, readonly code?: number, readonly subcode?: number) {
    super(message);
    this.name = 'GraphError';
  }
}

interface GraphErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number };
}

interface GraphPage<T> {
  data?:   T[];
  paging?: { next?: string };
}

export function createGraph(fetchFn: typeof fetch = (...args) => fetch(...args)): Graph {
  const secrets = new Set<string>();
  const clean = (text: string): string => redact(text, secrets);

  async function send<T>(url: URL, { token, method = 'GET', params }: GraphOptions): Promise<T> {
    if (token) secrets.add(token);
    const init: RequestInit = {
      method,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    };
    if (method === 'POST') init.body = new URLSearchParams(params);
    else for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);

    let status: number;
    let text: string;
    try {
      const response = await fetchFn(url, init);
      status = response.status;
      text = await response.text();
    } catch (err) {
      throw new GraphError(clean(`Facebook request failed: ${errMsg(err)}`));
    }

    let body: (T & GraphErrorBody) | undefined;
    try {
      body = JSON.parse(text) as T & GraphErrorBody;
    } catch {
      body = undefined;
    }
    if (body?.error) {
      const { message, code, error_subcode: subcode } = body.error;
      const codes = `code ${code ?? 'unknown'}${subcode ? `, subcode ${subcode}` : ''}`;
      throw new GraphError(clean(`Facebook: ${message ?? 'request refused'} (${codes})`), code, subcode);
    }
    if (status < 200 || status >= 300 || body === undefined) {
      throw new GraphError(clean(`Facebook: HTTP ${status}: ${text.slice(0, 300)}`));
    }
    return body;
  }

  return {
    request<T>(path: string, options: GraphOptions = {}): Promise<T> {
      return send<T>(new URL(FB_GRAPH_BASE + path), options);
    },

    async list<T>(path: string, options: GraphOptions = {}): Promise<T[]> {
      const entries: T[] = [];
      let page = await send<GraphPage<T>>(new URL(FB_GRAPH_BASE + path), options);
      for (;;) {
        entries.push(...(page.data ?? []));
        if (!page.paging?.next) return entries;
        const next = new URL(page.paging.next);
        // The token goes in the header, so it must not follow a link elsewhere.
        if (next.origin !== new URL(FB_GRAPH_BASE).origin) {
          throw new GraphError('Facebook sent a next page on another host.');
        }
        next.searchParams.delete('access_token');
        page = await send<GraphPage<T>>(next, { token: options.token });
      }
    },

    hide(...values: string[]): void {
      for (const value of values) if (value) secrets.add(value);
    },

    redact: clean,
  };
}

export interface AppCreds {
  app_id:     string;
  app_secret: string;
}

/** The app's own access token, needed to inspect other tokens. */
export function appToken({ app_id, app_secret }: AppCreds): string {
  return `${app_id}|${app_secret}`;
}

interface TokenInfo {
  is_valid?:               boolean;
  scopes?:                 string[];
  granular_scopes?:        Array<{ scope: string; target_ids?: string[] }>;
  data_access_expires_at?: number;
}

/** What Facebook knows about a token (`debug_token`). */
async function inspectToken(graph: Graph, token: string, app: AppCreds): Promise<TokenInfo> {
  graph.hide(token, app.app_secret);
  const response = await graph.request<{ data?: TokenInfo }>('/debug_token', {
    token:  appToken(app),
    params: { input_token: token },
  });
  return response.data ?? {};
}

export interface Page {
  id:           string;
  name:         string;
  access_token: string;
}

/**
 * Read one Page and its token by id.
 * @throws If it cannot be read or gives no Page token.
 */
export async function readPage(graph: Graph, id: string, userToken: string): Promise<Page> {
  const page = await graph.request<Partial<Page>>(`/${id}`, {
    token:  userToken,
    params: { fields: 'id,name,access_token' },
  });
  if (!page.access_token) throw new Error(`Page ${id} gave no Page token.`);
  graph.hide(page.access_token);
  return { id: page.id ?? id, name: page.name ?? id, access_token: page.access_token };
}

export interface GrantedPages {
  pages:           Page[];
  unreadable:      Array<{ id: string; reason: string }>;
  /** Facebook did not name the granted Pages, so some may be missing here. */
  mayBeIncomplete: boolean;
}

/**
 * Every Page the user token was granted: those `/me/accounts` lists, plus the ids
 * under the `pages_*` scopes that the list leaves out, read one by one.
 */
export async function listGrantedPages(graph: Graph, userToken: string, app: AppCreds): Promise<GrantedPages> {
  const listed = await graph.list<Partial<Page> & { id: string }>('/me/accounts', {
    token:  userToken,
    params: { fields: 'id,name,access_token', limit: '100' },
  });
  const pages = new Map<string, Page>();
  for (const page of listed) {
    if (!page.access_token) continue;
    graph.hide(page.access_token);
    pages.set(page.id, { id: page.id, name: page.name ?? page.id, access_token: page.access_token });
  }

  const info = await inspectToken(graph, userToken, app);
  const pageScopes = (info.granular_scopes ?? []).filter((s) => s.scope.startsWith('pages_'));
  const mayBeIncomplete = pageScopes.length === 0 || pageScopes.some((s) => !s.target_ids?.length);

  const granted = new Set([...listed.map((p) => p.id), ...pageScopes.flatMap((s) => s.target_ids ?? [])]);
  const unreadable: GrantedPages['unreadable'] = [];
  for (const id of granted) {
    if (pages.has(id)) continue;
    try {
      pages.set(id, await readPage(graph, id, userToken));
    } catch (err) {
      unreadable.push({ id, reason: graph.redact(errMsg(err)) });
    }
  }
  return { pages: [...pages.values()], unreadable, mayBeIncomplete };
}

/** The Page a saved login belongs to, and what it may do. */
export interface FacebookPageInfo {
  id:             string;
  name:           string;
  followers:      number | null;
  canPost:        boolean;
  /** When Facebook stops giving the app this Page's data; null when no end is set. */
  dataAccessEnds: Date | null;
}

/**
 * Check a saved Page token by reading its own Page and inspecting the token.
 * @throws If Facebook refuses either request.
 */
export async function testFacebookLogin(
  graph: Graph,
  pageToken: string,
  app: AppCreds,
): Promise<FacebookPageInfo> {
  const page = await graph.request<{ id: string; name?: string; followers_count?: number }>('/me', {
    token:  pageToken,
    params: { fields: 'id,name,followers_count' },
  });
  const info = await inspectToken(graph, pageToken, app);
  const targets = info.granular_scopes?.find((s) => s.scope === 'pages_manage_posts')?.target_ids;
  const canPost = info.is_valid === true
    && (info.scopes ?? []).includes('pages_manage_posts')
    && (!targets?.length || targets.includes(page.id));
  return {
    id:             page.id,
    name:           page.name ?? '',
    followers:      page.followers_count ?? null,
    canPost,
    dataAccessEnds: info.data_access_expires_at ? new Date(info.data_access_expires_at * 1000) : null,
  };
}
