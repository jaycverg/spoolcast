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
  spoolcast auth youtube [--name <alias>]      Authorize a YouTube channel (needs a browser)
  spoolcast auth facebook [--name <alias>] [--token <token>]
                                               Authorize a Facebook Page
  spoolcast help [run|auth]                    Show help (same as <command> --help or -h)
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
  spoolcast auth facebook [--name <alias>] [--token <token>]

OPTIONS
  --name <alias>   Alias to save the account under, used in targets as "<platform>:<alias>".
                   Default: derived from the channel or Page name. Reusing an alias
                   replaces that account.
  --token <token>  Facebook only: short-lived user token. Prompted for when omitted.
  -h, --help       Show this message. Starts no authorization.

YOUTUBE
  Requires  .secrets/google-client.json (OAuth client of type "Desktop" from Google Cloud)
  Needs a person: opens a browser for consent and waits on 127.0.0.1:8080.

FACEBOOK
  Requires  FB_APP_ID and FB_APP_SECRET, or .secrets/fb-app.json:
            {"app_id": "...", "app_secret": "..."}
  Get a token at https://developers.facebook.com/tools/explorer with the scopes
  pages_show_list, pages_manage_posts, pages_read_engagement.
  With --token there are no prompts, unless the token manages several Pages.

RESULT
  Saves credentials to .secrets/tokens.json and prints the target string to use.
  Exit code 0 on success, 1 on failure.
`;

const TOPICS: Record<string, string> = { run: RUN, auth: AUTH };

/** Whether the arguments ask for help, in any position (`-h`, `--help`). */
export function wantsHelp(args: string[]): boolean {
  return args.includes('--help') || args.includes('-h');
}

/** Help text for a command, or the overview when there is no dedicated topic. */
export function helpFor(topic?: string): string {
  return topic !== undefined && Object.hasOwn(TOPICS, topic) ? TOPICS[topic]! : OVERVIEW;
}
