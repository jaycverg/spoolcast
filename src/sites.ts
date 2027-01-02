/** Reading a target's videos from its site, whichever site that is. */

import type { Target } from './manifest.js';
import type { EditableValues, LiveVideo } from './diff.js';
import { getFacebookAccount, getYouTubeAccount, type FacebookAccount, type TokenStore } from './tokens.js';
import { getFacebookVideos, listFacebookVideos, updateFacebookVideo, type Graph } from './facebook-live.js';
import { getYouTubeVideos, listYouTubeVideos, updateYouTubeVideo, type YouTubeClient, type YouTubeVideo } from './youtube-live.js';
import { errMsg, redact } from './format.js';

export interface SiteSources {
  store:   TokenStore;
  /** A client for one saved refresh token. */
  youtube: (refreshToken: string) => Promise<YouTubeClient>;
  graph:   Graph;
}

export interface Sites {
  /**
   * The saved account a target posts to, as "<platform>:<alias>". Targets that share
   * one are read once.
   * @throws If no saved account matches.
   */
  account(target: Target): string;
  /** The videos with these ids. One left out is not on the site. */
  get(account: string, ids: string[]): Promise<Map<string, LiveVideo>>;
  /** Every video of the account, plus these ids. */
  list(account: string, ids: string[]): Promise<Map<string, LiveVideo>>;
  /** Change a post. `video` must be what `get` just returned for it. */
  update(account: string, video: LiveVideo, values: EditableValues): Promise<void>;
}

/** Errors from `get`, `list` and `update` carry no credentials. */
export function createSites({ store, youtube, graph }: SiteSources): Sites {
  /** Run one request for an account with the client of its platform. */
  async function on<T>(
    account: string,
    youtubeWork: (client: YouTubeClient) => Promise<T>,
    facebookWork: (saved: FacebookAccount) => Promise<T>,
  ): Promise<T> {
    const [platform, alias] = [account.slice(0, account.indexOf(':')), account.slice(account.indexOf(':') + 1)];
    if (platform === 'youtube') {
      const { refresh_token } = getYouTubeAccount(store, alias).account;
      try {
        return await youtubeWork(await youtube(refresh_token));
      } catch (err) {
        throw new Error(redact(errMsg(err), [refresh_token]));
      }
    }
    const saved = getFacebookAccount(store, alias).account;
    graph.hide(saved.page_token);
    try {
      return await facebookWork(saved);
    } catch (err) {
      throw new Error(graph.redact(errMsg(err)));
    }
  }

  return {
    account(target) {
      const { key } = target.platform === 'youtube'
        ? getYouTubeAccount(store, target.account)
        : getFacebookAccount(store, target.account);
      return `${target.platform}:${key}`;
    },
    get: (account, ids) => on(account,
      (client) => getYouTubeVideos(client, ids),
      (saved) => getFacebookVideos(graph, saved, ids)),
    list: (account, ids) => on(account,
      (client) => listYouTubeVideos(client, ids),
      (saved) => listFacebookVideos(graph, saved, ids)),
    // A YouTube video from `get` carries the resource an update resends.
    update: (account, video, values) => on(account,
      (client) => updateYouTubeVideo(client, video as YouTubeVideo, values),
      (saved) => updateFacebookVideo(graph, saved, video.id, values)),
  };
}
