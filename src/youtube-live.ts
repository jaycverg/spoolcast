/** YouTube Data API access for commands that read or change what is already on the site. */

import { google, type youtube_v3 } from 'googleapis';

export type YouTubeClient = youtube_v3.Youtube;

/** Client for one channel: the shared OAuth client plus that channel's refresh token. */
export function createYouTubeClient(
  creds: { client_id: string; client_secret: string },
  refreshToken: string,
): YouTubeClient {
  const oauth2Client = new google.auth.OAuth2(creds.client_id, creds.client_secret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  return google.youtube({ version: 'v3', auth: oauth2Client });
}

/** The channel a login belongs to, with its totals. `subscribers` is null when hidden. */
export interface YouTubeChannelInfo {
  id:          string;
  title:       string;
  subscribers: number | null;
  views:       number;
  videos:      number;
}

/**
 * Check a login by reading its own channel.
 * @throws If the API refuses the login or it has no channel.
 */
export async function testYouTubeLogin(youtube: YouTubeClient): Promise<YouTubeChannelInfo> {
  const response = await youtube.channels.list({ part: ['snippet', 'statistics'], mine: true });
  const channel = response.data.items?.[0];
  if (!channel?.id) throw new Error('This login has no YouTube channel.');
  const stats = channel.statistics;
  return {
    id:          channel.id,
    title:       channel.snippet?.title ?? '',
    subscribers: stats?.hiddenSubscriberCount ? null : Number(stats?.subscriberCount ?? 0),
    views:       Number(stats?.viewCount ?? 0),
    videos:      Number(stats?.videoCount ?? 0),
  };
}
