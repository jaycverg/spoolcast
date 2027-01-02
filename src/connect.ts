/** The real site clients, built from the saved logins. */

import { createSites, type Sites } from './sites.js';
import { loadGoogleClient, loadTokens } from './tokens.js';
import { createGraph } from './facebook-live.js';
import { createYouTubeClient } from './youtube-live.js';

export async function connectSites(): Promise<Sites> {
  return createSites({
    store:   await loadTokens(),
    youtube: async (refreshToken) => createYouTubeClient(await loadGoogleClient(), refreshToken),
    graph:   createGraph(),
  });
}
