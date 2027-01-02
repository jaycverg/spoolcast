/** Reading a target's videos from its site, whichever site that is. */

import type { Target } from './manifest.js';
import type { LiveVideo } from './diff.js';
import { getFacebookAccount, getYouTubeAccount, type TokenStore } from './tokens.js';
import { getFacebookVideos, listFacebookVideos, type Graph } from './facebook-live.js';
import { getYouTubeVideos, listYouTubeVideos, type YouTubeClient } from './youtube-live.js';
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
}

/** Errors from `get` and `list` carry no credentials. */
export function createSites({ store, youtube, graph }: SiteSources): Sites {
  async function read(account: string, ids: string[], all: boolean): Promise<Map<string, LiveVideo>> {
    const [platform, alias] = [account.slice(0, account.indexOf(':')), account.slice(account.indexOf(':') + 1)];
    if (platform === 'youtube') {
      const { refresh_token } = getYouTubeAccount(store, alias).account;
      try {
        const client = await youtube(refresh_token);
        return await (all ? listYouTubeVideos : getYouTubeVideos)(client, ids);
      } catch (err) {
        throw new Error(redact(errMsg(err), [refresh_token]));
      }
    }
    const saved = getFacebookAccount(store, alias).account;
    graph.hide(saved.page_token);
    try {
      return await (all ? listFacebookVideos : getFacebookVideos)(graph, saved, ids);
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
    get:  (account, ids) => read(account, ids, false),
    list: (account, ids) => read(account, ids, true),
  };
}
