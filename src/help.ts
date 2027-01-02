/**
 * Help text for the `spoolcast` CLI.
 *
 * Written so a caller with no other context (a person or a coding agent) can go from
 * `--help` to a valid queue: each topic states side effects, file shapes, output and
 * exit codes. Keep it in step with the flags the entry modules actually parse.
 */

const OVERVIEW = `spoolcast - upload scheduled videos from a local queue folder to YouTube and Facebook

USAGE
  spoolcast run --dry-run                      Preview the plan. Offline, changes nothing. Start here.
  spoolcast run [--force <key-or-prefix>]      LIVE: upload every queued item not yet posted
  spoolcast list [--channel <folder>] [--last <n>] [--from <date>] [--to <date>] [--online]
                                               Show queued and uploaded videos. Offline
                                               unless --online
  spoolcast check [<key-or-prefix>]            Compare the posts on each site with the queue
  spoolcast accounts                           Check every saved login
  spoolcast auth youtube [--name <alias>]      Authorize a YouTube channel (needs a browser)
  spoolcast auth facebook [--name <alias>] [--token <token>] [--page <page-id>]
                                               Authorize a Facebook Page
  spoolcast help [run|list|check|accounts|auth]      Show help (same as <command> --help or -h)
  spoolcast --version                          Print the installed version

WORKFLOW
  1. Authorize each account once with "spoolcast auth ...".
  2. Create the queue files described below.
  3. Run "spoolcast run --dry-run" and check the table and any [skip] warnings.
  4. Run "spoolcast run". Items already posted are skipped, so re-running is safe.

QUEUE LAYOUT (relative to the current directory, or to $SPOOLCAST_HOME if set)
  queue/<channel>/_meta.json                   Channel settings; "targets" is required
  queue/<channel>/<video>.mp4                  Video (.mp4 or .mov)
  queue/<channel>/<video>.json                 Its metadata (same name as the video)
  queue/<channel>/<folder>/<video>.mp4         Or grouped in a sub-folder, where a shared
  queue/<channel>/<folder>/meta.json           meta.json also works
  queue/state.json                             Upload history. Managed by the tool; do not edit
  .secrets/                                    Credentials. Never print or commit

  Do not rename or move a queued video after uploading: its path is its identity, and a
  new path is uploaded again.

CHANNEL SETTINGS  (_meta.json)
  {"targets": ["youtube:mychannel", "facebook:mypage"]}

  A target is "<platform>" or "<platform>:<alias>", platform being youtube or facebook.
  The alias is needed only when several accounts are authorized on that platform.

VIDEO METADATA  (<video>.json)
  {"title": "My video", "description": "About it", "publishAt": "2030-01-31 18:00 +08:00"}

  Required  title, description, publishAt (include a UTC offset; Facebook accepts only
            10 minutes to 6 months ahead)
  Optional  tags (string[]), categoryId (string), madeForKids (boolean),
            playlistId (string), format ("video" or "short"; default: portrait is short),
            overrides (object keyed by platform or target, holding any of these fields)

MORE
  spoolcast run --help
  spoolcast auth --help
  https://github.com/jaycverg/spoolcast
`;

const RUN = `spoolcast run - upload every queued video to its channel's targets

USAGE
  spoolcast run --dry-run [--force <key-or-prefix>]
  spoolcast run [--force <key-or-prefix>]

OPTIONS
  --dry-run                Print the plan and exit. No network, no credentials, no writes.
  --force <key-or-prefix>  Upload matching items AGAIN even if already posted. This creates
                           duplicates on the platform. Matches one item key, or every item
                           under a path prefix.
  -h, --help               Show this message. Uploads nothing.

  Other options are ignored, not rejected: a misspelled --dry-run performs a LIVE upload.

BEHAVIOR
  Without --dry-run this uploads for real, with no confirmation prompt.
  An item key is the video's path under queue/ without its extension: mychannel/my-video
  Each item is tracked per target. Posted targets are skipped; failed ones are retried.
  New YouTube uploads notify the channel's subscribers.
  YouTube's default daily quota allows about 6 uploads.

OUTPUT
  --dry-run prints a table: ITEM, TARGET, ACTION, SCHEDULED AT (UTC).
  A live run prints one line per item and target:
    [<item>/<target>] ✓ posted ...              (stdout)
    [<item>/<target>] Already posted ...        (stdout)
    [<item>/<target>] ✗ failed: <reason>        (stderr)
  Items with missing or invalid files are reported as "[skip] ..." on stderr.
  Results are saved in queue/state.json: item -> target -> status "posted" or "failed".

EXIT CODES
  0  The run finished. Individual uploads may still have FAILED: check stderr or
     queue/state.json.
  1  The run could not proceed (for example, no queue/ directory).

EXAMPLES
  spoolcast run --dry-run
  spoolcast run
  spoolcast run --force mychannel/my-video
`;

const AUTH = `spoolcast auth - authorize an account to upload to

USAGE
  spoolcast auth youtube [--name <alias>]
  spoolcast auth facebook [--name <alias>] [--token <token>] [--page <page-id>]

OPTIONS
  --name <alias>   Alias to save the account under, used in targets as "<platform>:<alias>".
                   Default: derived from the channel or Page name. Reusing an alias
                   replaces that account.
  --token <token>  Facebook only: short-lived user token. Prompted for when omitted.
  --page <page-id> Facebook only: save this Page, even when Facebook leaves it out of
                   the list.
  -h, --help       Show this message. Starts no authorization.

YOUTUBE
  Requires  .secrets/google-client.json (OAuth client of type "Desktop" from Google Cloud)
  Needs a person: opens a browser for consent and waits on 127.0.0.1:8080.

FACEBOOK
  Requires  FB_APP_ID and FB_APP_SECRET, or .secrets/fb-app.json:
            {"app_id": "...", "app_secret": "..."}
  Get a token at https://developers.facebook.com/tools/explorer with the scopes
  pages_show_list, pages_manage_posts, pages_read_engagement.
  Facebook options it does not know are rejected.
  With --token and --page there are no prompts. Without --page it asks which Page to
  save when there are several, or when --name names neither the only Page nor one
  already saved under that alias. With no terminal to ask in, it saves nothing, lists
  the Pages and exits 1. It always prints the Page saved and the one it replaced.

RESULT
  Saves credentials to .secrets/tokens.json and prints the target string to use.
  Exit code 0 on success, 1 on failure.
`;

const LIST = `spoolcast list - show queued and uploaded videos

USAGE
  spoolcast list [--channel <folder>] [--last <n>] [--from <YYYY-MM-DD>] [--to <YYYY-MM-DD>]
                 [--online]

  Reads queue/ only: no network, no credentials. With --online it also reads
  .secrets/ and asks YouTube and Facebook. It never changes anything.

OPTIONS
  --channel <folder>   Only this channel.
  --last <n>           Only the n most recently uploaded videos.
  --from <date>        Only publish times on or after this day.
  --to <date>          Only publish times on or before this day.
  --online             Read every account the channels in scope post to, also for a
                       channel with no videos.
  -h, --help           Show this message.

  Days are in the computer's timezone. Unknown options are rejected.

OUTPUT
  One row per video and target, newest upload first: ITEM, TARGET, STATE, UPLOADED,
  PUBLISH, TITLE, LINK. The header names the timezone.
  STATE is "scheduled", "publish time passed", "failed" or "not uploaded"; "posted"
  when the publish time is not known. A ledger entry whose video is gone is listed
  with the title "(file missing)". A date filter leaves out videos with no known
  publish time and prints how many.

  With --online, STATE of an uploaded video comes from the site: "scheduled",
  "public", "private", "unlisted", "not found", or "not read" when the account could
  not be read. VIEWS, LIKES (YouTube) and NOTE are added. Videos on a site that were
  not uploaded from this queue have the item "by hand"; under --channel they are
  those of that channel's accounts. NOTE says "file missing" and "possible copy"
  (same title, or same first description line for Reels, twice on one account).
  UPLOADED shows "—" for a public YouTube video with no upload record, which sorts
  by publish time.

EXIT CODES
  0  Everything was read.
  1  A flag was rejected, or something could not be read (a line says what).
`;

const CHECK = `spoolcast check - compare the posts on each site with the queue files

USAGE
  spoolcast check [<key-or-prefix>]

  Reads queue/ and .secrets/ and asks YouTube and Facebook. Changes nothing.
  <key-or-prefix> is one item key or a folder above it; without it, everything.

COMPARED
  Publish time (while not public), title (not for Reels), description (with the
  #Shorts line on YouTube Shorts), and on YouTube tags (any order) and made for kids.
  Trailing spaces and line-ending style are ignored. A video still private 15 minutes
  after its publish time, or whose processing failed or has not finished, differs.

OUTPUT
  One line per video and target: "matches", "differs" (each field under it),
  "not found" (gone from the site), "failed" (the upload failed), "not read",
  "not uploaded", or "file missing, not compared". Then the totals.

EXIT CODES
  0  Nothing differs; "not uploaded" and "file missing, not compared" do not count.
  1  Something differs, failed, is not found or could not be read, the key matches
     nothing, or a queue folder or video was skipped with a "[skip]" line, even one
     outside the key (a line says what).
`;

const ACCOUNTS = `spoolcast accounts - check every saved login

USAGE
  spoolcast accounts

  Reads .secrets/ and asks YouTube and Facebook. Changes nothing. Takes no options.

OUTPUT
  One row per account: ACCOUNT, NAME, LOGIN ("works" or "FAILED"), SAME ID (is it
  still the channel or Page that was saved), CAN POST (Facebook), AUDIENCE, TOTALS
  (YouTube videos and views), DATA ACCESS ENDS (Facebook; marked "(passed)" once
  that date is behind, which does not change the exit code).
  Problems are listed under the table, including one account saved under two aliases.

EXIT CODES
  0  Every login works and nothing is flagged.
  1  Something failed or is flagged (a line says what).
`;

const TOPICS: Record<string, string> = { run: RUN, list: LIST, check: CHECK, accounts: ACCOUNTS, auth: AUTH };

/** Whether the arguments ask for help, in any position (`-h`, `--help`). */
export function wantsHelp(args: string[]): boolean {
  return args.includes('--help') || args.includes('-h');
}

/** Help text for a command, or the overview when there is no dedicated topic. */
export function helpFor(topic?: string): string {
  return topic !== undefined && Object.hasOwn(TOPICS, topic) ? TOPICS[topic]! : OVERVIEW;
}
