/** Facebook Graph API access for sign-in and for commands that read what is on the site. */

import { FB_GRAPH_BASE } from './config.js';
import { errMsg, redact } from './format.js';
import type { EditableValues, LiveState, LiveVideo } from './diff.js';
import type { FacebookAccount } from './tokens.js';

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

const VIDEO_FIELDS = 'id,title,description,created_time,published,scheduled_publish_time,views,permalink_url,status';
/** The most ids Facebook takes in one `?ids=` read. */
const ID_BATCH = 50;

interface VideoNode {
  id:                      string;
  title?:                  string;
  description?:            string;
  created_time?:           string;
  published?:              boolean;
  scheduled_publish_time?: string;
  views?:                  number;
  permalink_url?:          string;
  status?: {
    video_status?:     string;
    publishing_phase?: { publish_status?: string; publish_time?: string };
  };
}

interface ScheduledPost {
  scheduled_publish_time?: number;
  attachments?: { data?: Array<{ media_type?: string; target?: { id?: string } }> };
}

/**
 * Read videos by id. An id left out of the result does not exist.
 * @throws If Facebook refuses for any other reason.
 */
export async function getFacebookVideos(
  graph: Graph,
  account: FacebookAccount,
  ids: string[],
): Promise<Map<string, LiveVideo>> {
  const schedule = await scheduledTimes(graph, account);
  return toVideos(await readNodes(graph, account.page_token, ids), schedule);
}

/**
 * Change a scheduled video's publish time and/or description. Titles are not changed.
 * @throws If Facebook refuses, or does not answer that it succeeded.
 */
export async function updateFacebookVideo(
  graph: Graph,
  account: FacebookAccount,
  id: string,
  { publishAt, description }: EditableValues,
): Promise<void> {
  const params: Record<string, string> = {};
  if (publishAt !== undefined) params['scheduled_publish_time'] = String(Math.floor(Date.parse(publishAt) / 1000));
  if (description !== undefined) params['description'] = description;
  const reply = await graph.request<{ success?: boolean }>(`/${id}`, {
    method: 'POST', token: account.page_token, params,
  });
  if (reply.success !== true) throw new GraphError('Facebook did not answer that the change succeeded.');
}

/** Every published and scheduled video of the Page, plus the given ids those lists lack. */
export async function listFacebookVideos(
  graph: Graph,
  account: FacebookAccount,
  alsoIds: string[],
): Promise<Map<string, LiveVideo>> {
  const published = await graph.list<VideoNode>(`/${account.page_id}/videos`, {
    token:  account.page_token,
    params: { fields: VIDEO_FIELDS, limit: '100' },
  });
  const schedule = await scheduledTimes(graph, account);
  const listed = new Set(published.map((node) => node.id));
  const rest = [...schedule.keys(), ...alsoIds].filter((id) => !listed.has(id));
  return toVideos([...published, ...await readNodes(graph, account.page_token, rest)], schedule);
}

/** Scheduled publish time (Unix seconds) by video id, from the Page's scheduled posts. */
async function scheduledTimes(graph: Graph, account: FacebookAccount): Promise<Map<string, number>> {
  const posts = await graph.list<ScheduledPost>(`/${account.page_id}/scheduled_posts`, {
    token:  account.page_token,
    params: { fields: 'id,scheduled_publish_time,attachments{media_type,type,target}', limit: '100' },
  });
  const times = new Map<string, number>();
  for (const post of posts) {
    for (const attachment of post.attachments?.data ?? []) {
      const id = attachment.target?.id;
      if (attachment.media_type === 'video' && id && post.scheduled_publish_time) {
        times.set(id, post.scheduled_publish_time);
      }
    }
  }
  return times;
}

/**
 * Read video nodes in batches. Any id a batch does not answer with its own node,
 * including every id of a refused batch, is read by itself.
 */
async function readNodes(graph: Graph, token: string, ids: string[]): Promise<VideoNode[]> {
  const nodes: VideoNode[] = [];
  const wanted = [...new Set(ids)];
  for (let from = 0; from < wanted.length; from += ID_BATCH) {
    const batch = wanted.slice(from, from + ID_BATCH);
    let reply: Record<string, VideoNode | null> = {};
    try {
      reply = await graph.request<Record<string, VideoNode | null>>('/', {
        token,
        params: { ids: batch.join(','), fields: VIDEO_FIELDS },
      });
    } catch (err) {
      // One missing id fails the whole batch.
      if (!(err instanceof GraphError)) throw err;
    }
    for (const id of batch) {
      const node = reply[id]?.id === id ? reply[id] : await readNode(graph, token, id);
      if (node) nodes.push(node);
    }
  }
  return nodes;
}

/**
 * One video, or null when Facebook says there is no such object (100/33).
 * @throws On any other refusal, and on an answer that is not this video: neither
 *         shows that the video is gone.
 */
async function readNode(graph: Graph, token: string, id: string): Promise<VideoNode | null> {
  let node: VideoNode | null;
  try {
    node = await graph.request<VideoNode | null>(`/${id}`, { token, params: { fields: VIDEO_FIELDS } });
  } catch (err) {
    if (err instanceof GraphError && err.code === 100 && err.subcode === 33) return null;
    throw err;
  }
  if (node?.id !== id) {
    throw new GraphError(`Facebook answered the read of video ${id} with ${node?.id ? `video ${node.id}` : 'no video'}.`);
  }
  return node;
}

function toVideos(nodes: VideoNode[], schedule: Map<string, number>): Map<string, LiveVideo> {
  return new Map(nodes.map((node) => [node.id, toVideo(node, schedule.get(node.id))]));
}

function toVideo(node: VideoNode, scheduledSecs: number | undefined): LiveVideo {
  const phase = node.status?.publishing_phase;
  const scheduledAt = scheduledSecs !== undefined ? new Date(scheduledSecs * 1000)
    : node.scheduled_publish_time ? new Date(node.scheduled_publish_time) : null;
  const state: LiveState = node.published ? 'public' : scheduledAt ? 'scheduled' : 'private';
  const videoStatus = node.status?.video_status;
  const link = node.permalink_url ?? `/watch/?v=${node.id}`;
  return {
    id:          node.id,
    title:       node.title ?? null,
    description: node.description ?? '',
    tags:        [],
    madeForKids: null,
    state,
    publishAt:   state === 'public' ? (phase?.publish_time ? new Date(phase.publish_time) : null) : scheduledAt,
    uploadedAt:  node.created_time ? new Date(node.created_time) : null,
    views:       node.views ?? null,
    likes:       null,
    processing:  videoStatus === 'ready' ? 'done' : videoStatus === 'error' ? 'failed' : 'pending',
    url:         new URL(link, 'https://www.facebook.com').href,
  };
}
