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
  spoolcast update <key-or-prefix> [--write]   Preview changing the posts to match the queue;
                                               --write makes the changes (LIVE)
  spoolcast update --restore <saved-file> [--write]
                                               Put back what an update changed
  spoolcast accounts                           Check every saved login
  spoolcast auth youtube [--name <alias>]      Authorize a YouTube channel (needs a browser)
  spoolcast auth facebook [--name <alias>] [--token <token>] [--page <page-id>]
                                               Authorize a Facebook Page
  spoolcast help [run|list|check|update|accounts|auth]
                                               Show help (same as <command> --help or -h)
  spoolcast --version                          Print the installed version

WORKFLOW
  1. Authorize each account once with "spoolcast auth ...".
  2. Create the queue files described below.
  3. Run "spoolcast run --dry-run" and check the table and any [skip] warnings.
  4. Run "spoolcast run". Items already posted are skipped, so re-running is safe.
  5. Later, "spoolcast check" compares the live posts with the queue. To change a scheduled
     post, edit its .json, then preview with "spoolcast update <key>" and send with --write.

QUEUE LAYOUT (relative to the current directory, or to $SPOOLCAST_HOME if set)
  queue/<channel>/_meta.json                   Channel settings; "targets" is required
  queue/<channel>/<video>.mp4                  Video (.mp4 or .mov)
  queue/<channel>/<video>.json                 Its metadata (same name as the video)
  queue/<channel>/<folder>/<video>.mp4         Or grouped in a sub-folder, where a shared
  queue/<channel>/<folder>/meta.json           meta.json also works
  queue/state.json                             Upload history. Managed by the tool; do not edit
  queue/before-update-<time>.json              Old values saved by "update --write"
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
  spoolcast list --help
  spoolcast check --help
  spoolcast update --help
  spoolcast accounts --help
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
  0  Everything was read. A video "not found" on its site does not change this.
  1  A flag was rejected, something could not be read, or a queue folder or video was
     skipped with a "[skip]" line (a line says what).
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
  A long description is shown at its first line that differs, with the number of
  other lines that do.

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

const UPDATE = `spoolcast update - change posts on each site to match the queue files

USAGE
  spoolcast update <key-or-prefix> [--write]
  spoolcast update --restore <saved-file> [--write]

  Without --write it is a preview: it reads the posts, shows old -> new and changes
  nothing. With --write it changes LIVE posts, with no confirmation prompt.
  <key-or-prefix> is one item key or a folder above it. Unknown options are rejected.

OPTIONS
  --write                 Send the changes.
  --restore <saved-file>  Change the posts back to the values in a file an earlier
                          --write saved. Also a preview without --write.
  -h, --help              Show this message. Changes nothing.

CHANGED
  Publish time and description on both sites; title and tags on YouTube. Facebook
  titles, made for kids, category, format, playlist and thumbnail are never changed:
  change those on the site. A difference in made for kids or a Facebook title, a post
  still private 15 minutes after its publish time, and processing that failed or has
  not finished are reported and left as they are.
  A long description is shown as every line that changes, old -> new.
  The YouTube description of a Short keeps its #Shorts line. No subscriber is notified.
  Changing the title, description or tags of a YouTube video that has no audio language
  makes YouTube set it to US English. That cannot be undone here; the preview says so
  for each such video.

SKIPPED
  Only scheduled posts change. A post is skipped, with the reason, when it is public,
  unlisted or not scheduled; when its current or new publish time is less than 15
  minutes away; when Facebook's new time is more than 6 months ahead; or, with
  --write, when a field about to change was edited on the site after it was read.

SAFETY
  Before the first change, --write saves the current values of everything it will
  change to queue/before-update-<time>.json and prints the command that previews
  restoring them; add --write to restore. No earlier saved file is overwritten. If
  the save fails, or the file could not be restored from, nothing is sent. Restoring
  covers every post in the file, so the ones that were not changed, or may not have
  been, are named after the run.
  Each post is read again just before it changes, and read back afterwards for up to
  60 seconds.

RESTORE
  Same preview, skips and read-back. With --write it first saves the current values
  to a new file. It does not edit queue files: it lists the ones that still differ,
  which the next "update --write" would send again.

OUTPUT
  Each video and target: "no changes", "would change" or "to change" (each field under
  it), "would be skipped" or "skipped", "differs, left as is" (only in ways update does
  not change; each is listed), "not found", "failed" (the upload failed), "not read",
  "not uploaded", or "file missing, not compared". With --write, then one result per
  changed post: "updated", "skipped", "not sent", "not confirmed" (the change was sent
  but did not read back), or "result unknown" (the request failed, so the change may or
  may not have been made). After the last two, look with "spoolcast check". "updated
  (but these also changed on the site: ...)" names settings that changed although the
  queue did not ask for it.
  One post failing does not stop the rest; running again sends only what still differs.

EXIT CODES
  0  Preview: every post was read, with or without changes to send.
     --write: everything that differed was changed and confirmed.
  1  Something could not be read, failed or is not found, the key matches nothing, a
     "[skip]" line was printed, the saved file was refused or the current values could
     not be saved; or, with --write, a post was skipped, not sent, not confirmed or
     "result unknown", another setting changed with it, or a difference remains that
     update does not change.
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

const TOPICS: Record<string, string> = { run: RUN, list: LIST, check: CHECK, update: UPDATE, accounts: ACCOUNTS, auth: AUTH };

/** Whether the arguments ask for help, in any position (`-h`, `--help`). */
export function wantsHelp(args: string[]): boolean {
  return args.includes('--help') || args.includes('-h');
}

/** Help text for a command, or the overview when there is no dedicated topic. */
export function helpFor(topic?: string): string {
  return topic !== undefined && Object.hasOwn(TOPICS, topic) ? TOPICS[topic]! : OVERVIEW;
}
