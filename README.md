# spoolcast

[![npm](https://img.shields.io/npm/v/spoolcast.svg)](https://www.npmjs.com/package/spoolcast)
[![license](https://img.shields.io/npm/l/spoolcast.svg)](./LICENSE)

**A spool folder for social video.** Drop a folder into `queue/`, run one command, and every video
is uploaded to YouTube and Facebook as *scheduled/private* so the platform publishes it
automatically at the time you set — long-form, **YouTube Shorts**, and **Facebook Reels**.

Like a print spooler, it tracks what it has already processed. State lives in a ledger
(`queue/state.json`), so the tool **auto-discovers new folders** and **never re-uploads something
already posted** — you never tell it which folders to process.

```bash
npx spoolcast run --dry-run    # see the plan, offline
npx spoolcast run              # upload everything not yet posted
npx spoolcast check            # do the live posts match your queue files?
```

- **Stack:** Node ≥ 20, TypeScript (ESM). One runtime dependency (`googleapis`).
- **Platforms:** YouTube Data API v3 + Facebook Graph API. **Multiple channels and Pages** —
  authorize each once, then reference it by alias in `targets`.
- **Run model:** manual, one-shot. No daemon and no scheduler of its own — pair it with cron or
  `launchd` if you want it unattended.
- **Idempotent by design:** safe to re-run at any time; a partial failure retries only the
  target that failed.

---

## Install

```bash
npm install -g spoolcast     # then: spoolcast run
npx spoolcast run            # or run it without installing
```

`spoolcast` reads `./queue` and `./.secrets` **relative to the directory you run it in**, so keep
one directory per content library and run the command from inside it. Set `SPOOLCAST_HOME` to
point at a different working root (useful for cron jobs, where cwd isn't yours to control):

```bash
SPOOLCAST_HOME=~/vlog spoolcast run
```

---

## How it works

```
queue/
  state.json          # the posted-ledger, keyed by the video-stem path (git-ignored)
  mychannel/         # a channel folder
    _meta.json        # { "targets": [...] } + optional shared defaults/overrides (required; `meta.json` also accepted)
    promo.mp4         # a channel-root video item …
    promo.json        #   … with its own stem-named meta (channel-root needs this; required)
    promo.jpg         #   optional thumbnail for promo.mp4 (YouTube only)
    2026-06-20_demo/  # a video sub-folder (may hold several videos)
      clipA.mp4       # a video — any .mp4/.mov, any name (required)
      clipA.json      #   stem-named meta (preferred), OR fall back to meta.json below
      clipB.mp4       # a second video in the same folder
      meta.json       # shared meta for videos without their own <stem>.json
      thumbnail.jpg   # optional shared thumbnail (or clipA.jpg per video), YouTube only
```

Content is organised **by channel**: each top-level folder under `queue/` is a channel whose
channel meta (`_meta.json`, preferred, or `meta.json`) declares the upload `targets` once. A
**video item** is one video file plus its meta file; items inherit the channel's targets. On each
run the tool:

1. Scans `queue/` for **channel** folders — each must have a channel meta (`_meta.json` preferred,
   `meta.json` accepted) with a non-empty `targets` array (a channel with a missing/invalid meta or
   empty targets is skipped whole).
2. Within each channel, collects **video items** from two places: videos directly under the
   channel folder, and videos inside each sub-folder. A folder may hold several videos. Each
   video's meta is its stem-named `<video>.json` (preferred) or — in a sub-folder — the shared
   `meta.json` (see [Video `meta.json`](#video-metajson)). A video with no resolvable meta is skipped.
3. For every item × each target in its **channel's** `targets`:
   - **already posted** (per the ledger) → skip,
   - **not posted / previously failed** → upload, then record the outcome.
4. Writes results to `queue/state.json`, keyed by the video-stem path (files are
   **never moved or deleted**).

### Scheduling semantics

| Platform | Format | Mechanism | Time format | Window |
|----------|--------|-----------|-------------|--------|
| YouTube  | video / short | `videos.insert`, `privacyStatus: "private"` + `publishAt` | RFC 3339 UTC | — |
| Facebook | video  | `POST /{page-id}/videos`, `published: false` + `scheduled_publish_time` | Unix seconds | **10 min – 6 months** ahead |
| Facebook | reel   | `POST /{page-id}/video_reels` (start → rupload → finish), `video_state: SCHEDULED` + `scheduled_publish_time` | Unix seconds | **10 min – 6 months** ahead |

`publishAt` in `meta.json` is written once (with a timezone offset) and converted to each
platform's required format automatically.

New YouTube uploads **notify the channel's subscribers**.

### Short-form: Shorts & Reels

Set `"format": "short"` in `meta.json` for vertical short-form content (or omit it and let the
tool auto-detect — see below). Per platform:

- **YouTube Shorts** — there is **no Shorts API**. A normal upload becomes a Short
  automatically when the file is **vertical (9:16, ≤ 1:1)** and **≤ 3 minutes**. With
  `format: "short"` the tool also appends a `#Shorts` hint to the description. So getting a
  Short is about the *file*, not a different endpoint.
- **Facebook Reels** — a genuinely different endpoint (`/{page-id}/video_reels`) with its own
  upload protocol. Reels must be **9:16, 1080×1920 (min 540×960), 3–90 s, .mp4/.mov**. The tool
  routes `format: "short"` Facebook targets to the Reels flow automatically.

**Auto-detection.** If `format` is omitted, it is inferred from the video's display dimensions:
a **portrait** frame (`height > width`) becomes `short`, otherwise `video`. The check parses the
MP4/MOV box structure locally (no dependencies, headers only — never the payload) and honours the
track **rotation matrix**, so portrait phone footage stored as a rotated landscape frame is
classified correctly. Detection is offline (works under `--dry-run`) and best-effort: an
unparseable file warns and falls back to `"video"`. An explicit `format` always wins.

`format` can also be set per platform via `overrides` (e.g. post as a YouTube Short but a regular
Facebook video); an override likewise takes precedence over auto-detection.

### The ledger (`queue/state.json`)

Idempotency is **per-item, per-target** — the immutable key is the video-stem path
(`<channel>/<video>` for a channel-root item, `<channel>/<sub>/<video>` for a sub-folder item).
The ledger lives at `queue/state.json`, so it is git-ignored along with the rest of `queue/`.

```json
{
  "mychannel/2026-06-20_demo/clipA": {
    "youtube:mychannel":  { "status": "posted", "videoId": "abc123", "url": "https://youtu.be/abc123", "at": "2026-06-13T10:00:00.000Z" },
    "facebook:mychannel": { "status": "failed", "error": "…", "at": "2026-06-13T10:00:05.000Z" }
  }
}
```

- New items are simply keys not yet in the ledger → picked up automatically.
- A **partial failure** (YouTube posted, Facebook failed) only retries the failed target next run.
- Writes are atomic (temp file + rename), so an interrupted run can't corrupt the ledger.
- ⚠️ **Do not rename a channel folder, sub-folder, or video file after it's posted** — it would
  look new and re-upload. (Legacy folder-level keys from older versions are migrated automatically
  on first run, so existing posted history keeps matching the new per-video keys.)

---

## Quick start

```bash
npm install -g spoolcast
mkdir -p ~/vlog && cd ~/vlog     # your content library — queue/ and .secrets/ live here
```

### 1. Set up each platform (see [below](#set-up-each-platform))

You must create a Google OAuth client and a Meta app yourself; these can't be scripted.
**Step-by-step guides:** [`docs/setup-youtube.md`](docs/setup-youtube.md) ·
[`docs/setup-facebook.md`](docs/setup-facebook.md). Then authorize each platform once:

```bash
spoolcast auth youtube                       # opens a browser consent screen
spoolcast auth facebook                      # paste your short-lived user token at the prompt
```

Both write to `.secrets/tokens.json`.

### 2. Add content

Create a **channel** folder under `queue/` (e.g. `queue/mychannel/`) with a `_meta.json`
declaring its `targets` (and any shared defaults/overrides) — see
[Channel meta](#channel-meta). Then add video items, either:

- **directly in the channel folder** — drop `clip.mp4` next to a stem-named `clip.json`
  (channel-root videos must carry their own `<video>.json`; the channel `_meta.json` is reserved);
- **in a sub-folder** — create a folder per batch and drop one or more videos in it; each video
  uses its own `<video>.json` or falls back to a shared `meta.json` in that sub-folder.

The video-stem path is the ledger key (e.g. `mychannel/2026-06-20_demo/clipA`), so a date prefix
on sub-folders reads well and sorts naturally. Per-video thumbnails are `<video>.jpg`, or a shared
`thumbnail.jpg` (YouTube only).

### 3. Preview, then run

```bash
spoolcast run --dry-run    # offline plan: per-target action (would-upload / skip-posted) + time
spoolcast run              # live: uploads everything not already posted
```

---

## After uploading: list, check, update

Your queue files stay the record of what each post should be. To change a scheduled post, edit its
`.json` and run `update`. Editing the file alone changes nothing online.

| Command                                | Asks the sites | Changes posts  |
|----------------------------------------|----------------|----------------|
| `spoolcast list`                       | no             | no             |
| `spoolcast list --online`              | yes            | no             |
| `spoolcast check`                      | yes            | no             |
| `spoolcast update <key>`               | yes            | no (a preview) |
| `spoolcast update <key> --write`       | yes            | **yes**        |
| `spoolcast accounts`                   | yes            | no             |

`<key>` is a video's path under `queue/` without its extension (`mychannel/my-video`), or a folder
above it (`mychannel`).

### list: what is uploaded and scheduled

```bash
spoolcast list --last 5                              # the 5 most recently uploaded videos
spoolcast list --from 2027-01-01 --to 2027-01-31     # by publish date, both days included
spoolcast list --channel mychannel --online          # ask the sites too
```

- One row per video and target. Without `--online` it reads only `queue/`.
- `--online` shows what each site holds now (`scheduled`, `public`, `private`, `not found`, …),
  views, likes (YouTube), videos uploaded by hand (`by hand`) and likely duplicates
  (`possible copy`).

### check: do the live posts match the queue?

```bash
spoolcast check                 # everything
spoolcast check mychannel       # one channel
```

It compares the publish time, title (not on Reels), description, and on YouTube the tags and
made-for-kids setting, and reports videos that failed processing or never went public. It exits 1
when anything differs or could not be read, so a script can act on it.

### update: change scheduled posts

```bash
spoolcast update mychannel/my-video            # preview: old -> new, changes nothing
spoolcast update mychannel/my-video --write    # make the changes, with no confirmation prompt
```

- Changes the publish time and description on both sites, and the title and tags on YouTube.
  Facebook titles, made for kids, category, format, playlist and thumbnail are changed on the
  site itself.
- Only scheduled posts change. A post that is public, not scheduled, or within 15 minutes of
  publishing is skipped, as is one that was edited on the site while the command ran. So is one
  whose new time is less than 15 minutes away or, on Facebook, more than 6 months ahead.
- `--write` first saves the old values to `queue/before-update-<time>.json` and prints the command
  to put them back:

  ```bash
  spoolcast update --restore queue/before-update-<time>.json            # preview
  spoolcast update --restore queue/before-update-<time>.json --write    # restore
  ```

  Restoring does not edit your `.json` files. Put them back too, or the next `update --write`
  sends the change again (the command lists the files that still differ).
- A YouTube video with no audio language gets US English when its title, description or tags are
  changed. The preview says so, and it cannot be undone here.
- Subscribers are not notified.

### accounts: do the saved logins work?

```bash
spoolcast accounts
```

One row per saved account: the channel or Page name, whether the login works, and for Facebook
whether it can post. It exits 1 when something is wrong: a failed login, a different channel or
Page than the one saved, a Page it cannot post to, or one account saved under two aliases.

`spoolcast help <command>` describes every flag, output word and exit code.

---

## meta reference

There are **two** kinds of meta file: a **channel** meta (one per channel folder, declares the
`targets`) and a **video** `meta.json` (one per video folder, the content fields).

### Channel meta

Lives at `queue/<channel>/_meta.json` (preferred — the leading underscore makes the channel
manifest easy to spot; plain `meta.json` is also accepted, and `_meta.json` wins if both exist).
Only `targets` is required; any other top-level field is an optional **shared default** that fills
gaps the video metas leave open.

```json
{
  "targets": ["youtube:mychannel", "facebook:mychannel"],
  "categoryId": "22",
  "overrides": {
    "facebook": { "description": "Follow the channel for more! 🔔" }
  }
}
```

| Field       | Required | Notes |
|-------------|:--------:|-------|
| `targets`   | ✅ | Non-empty array. Each entry is `"youtube"`, `"facebook"`, or a specific account: `"youtube:<alias>"` / `"facebook:<alias>"`. A bare platform resolves to the sole authorized account (errors if you have more than one). See [Multiple channels & Pages](#multiple-channels--pages). |
| *(any other top-level field)* | ❌ | A shared **default** for every video in the channel — e.g. `categoryId`, `tags`, `madeForKids`, `playlistId`, even `description` or `format`. A video's own value always wins. |
| `overrides` | ❌ | Shared per-platform / per-target override blocks (same shape as a video's `overrides`). |

### Video `meta.json`

Each video's meta is resolved by stem: for `clip.mp4` the tool prefers a sibling `clip.json`,
otherwise (in a sub-folder) falls back to the shared `meta.json`. The stem-named file **wins**
when both are present, so a folder can keep a shared `meta.json` default plus per-video overrides.
A video sitting directly in the channel folder must use its own `<video>.json` — there the
`_meta.json`/`meta.json` is the channel manifest, not a video meta. **Long-form video:**

```json
{
  "title": "Product Demo",
  "description": "A quick walkthrough of the new product features released this June.",
  "tags": ["demo", "product", "june2026"],
  "categoryId": "22",
  "publishAt": "2026-06-20 22:00 +08:00",
  "madeForKids": false,
  "playlistId": null,
  "format": "video",
  "overrides": {
    "facebook": { "description": "Check out our latest product demo! 🚀" }
  }
}
```

**Short-form (YouTube Short + Facebook Reel):**

```json
{
  "title": "Quick Tip #1",
  "description": "A 30-second product tip.",
  "format": "short",
  "publishAt": "2026-06-21 20:00 +08:00",
  "overrides": {
    "facebook": { "description": "Quick tip! Save this 🔖" }
  }
}
```

| Field         | Required | Applies to | Notes |
|---------------|:--------:|------------|-------|
| `title`       | ✅ | both | |
| `description` | ✅ | both | For Facebook Reels this is the caption. |
| `publishAt`   | ✅ | both | ISO 8601 with offset, e.g. `2026-06-20 22:00 +08:00` (PHT). Converted to UTC for YT and Unix seconds for FB. |
| `format`      | ❌ | both | `"video"` or `"short"` (`"short"` → YouTube Short + Facebook Reel). If omitted, auto-detected from the video's dimensions (portrait ⇒ `short`); falls back to `"video"`. |
| `tags`        | ❌ | YouTube | Defaults to `[]`. |
| `categoryId`  | ❌ | YouTube | Defaults to `"22"` (People & Blogs). |
| `madeForKids` | ❌ | YouTube | Defaults to `false`. |
| `playlistId`  | ❌ | YouTube | If set, the video is added to this playlist after upload. |
| `overrides`   | ❌ | per-platform | Shallow-merges over the base fields for that platform/target (incl. `format`). |
| `targets`     | — | — | **Optional and ignored** — targets are declared once in the channel meta. Any value here is silently dropped. |

### How channel + video fields merge

For each `(video, target)`, content fields resolve by this precedence (**highest wins**):

1. video `overrides["<platform>:<alias>"]`
2. video `overrides["<platform>"]`
3. video base field
4. channel `overrides["<platform>:<alias>"]`
5. channel `overrides["<platform>"]`
6. channel base field (shared default)

In short: the **video layer wins entirely over the channel layer; the channel only fills gaps.**
`format` auto-detection (portrait ⇒ `short`) is the fallback only when no layer sets `format`.

**`publishAt` examples** — `22:00 +08:00` (Manila) resolves to `14:00:00Z`. Use `Z` for UTC
directly. For Facebook the time must be **10 minutes to 6 months** in the future or the run
fails for that target (YouTube has no such lower bound).

**Files per item:**
- One video file — required; any `.mp4` or `.mov`, any filename. A folder may hold **several**
  videos; each is its own item, keyed by its stem.
- A meta file — required; the stem-named `<video>.json` (preferred), or a shared `meta.json` in
  the same sub-folder. A channel-root video must use `<video>.json`. No resolvable meta ⇒ the
  video is skipped with a warning.
- A thumbnail — optional; `<video>.jpg` (preferred) or a shared `thumbnail.jpg`. Set as the
  YouTube custom thumbnail (ignored by Facebook).

---

## Multiple channels & Pages

Each YouTube channel / Facebook Page is authorized once and stored under an **alias** in
`.secrets/tokens.json` (one token per channel — a YouTube token is locked to the single channel
chosen at consent).

**Authorize each channel** — run the auth flow once per channel, picking a different channel at
the consent screen each time. The alias is derived from the channel title (or pass `--name`):

```bash
spoolcast auth youtube                       # → saves e.g. alias "mychannel"
spoolcast auth youtube --name gaming      # → saves under alias "gaming"
```

It prints the alias and the exact target string to use. Facebook Pages work identically via
`spoolcast auth facebook` (alias from the Page name, or `--name`).

**Reference an account in the channel's `targets`** using `platform:alias`. A single channel
folder can fan a clip out to several accounts at once:

```json
{ "targets": ["youtube:mychannel", "youtube:gaming", "facebook:mypage"] }
```

- Every video in that channel is posted as a Short to **two** YouTube channels and a Reel to one
  Page — one channel can **fan out** to many accounts.
- A **bare** `"youtube"` resolves to your only authorized channel; with more than one authorized,
  a bare platform errors and asks you to qualify it as `youtube:<alias>`.
- The **ledger keys on the video-stem path × the exact target string** — `"youtube:mychannel"`
  and `"youtube:gaming"` are tracked independently. Don't change a target string after it's posted
  (same rule as not renaming a folder), or it'll re-post.
- `overrides` (in either the channel or a video meta) can be keyed by platform (`"youtube"`) or by
  a specific account (`"youtube:gaming"`); the account-specific override wins — handy for a
  per-channel title.

List what's authorized, and check each login, with `spoolcast accounts`.

---

## CLI

| Command | What it does |
|---------|--------------|
| `spoolcast run` | Upload every queued video × its channel's targets not already posted. |
| `spoolcast run --dry-run` | Print the plan table — the `ITEM` column shows the video-stem key; per-target action (`would-upload` / `would-upload (short\|reel)` / `skip (posted)`) and scheduled time, honouring `--force`. **Fully offline** — reads the local ledger only; no token load, no network. |
| `spoolcast run --force <key-or-prefix>` | Re-post matching items even if ledgered as posted. Matches an exact item key (e.g. `mychannel/2026-06-20_demo/clipA`) or any key under a path prefix (e.g. `mychannel/2026-06-20_demo` forces every video in that folder). |
| `spoolcast list [--channel <folder>] [--last <n>] [--from <date>] [--to <date>] [--online]` | Show queued and uploaded videos; offline unless `--online`. |
| `spoolcast check [<key-or-prefix>]` | Compare the posts on each site with the queue. Changes nothing. |
| `spoolcast update <key-or-prefix> [--write]` | Preview changing the posts to match the queue; `--write` changes them. |
| `spoolcast update --restore <saved-file> [--write]` | Put back what an update changed (preview without `--write`). |
| `spoolcast accounts` | Check every saved login. |
| `spoolcast auth youtube` | Authorize a YouTube channel (loopback on `127.0.0.1:8080`); run once per channel. Alias via `--name <alias>`. |
| `spoolcast auth facebook [--name <alias>] [--token <t>] [--page <page-id>]` | Authorize a Facebook Page (paste the token at the prompt). With both `--token` and `--page` it asks nothing. Unknown options are rejected. |
| `spoolcast --help`, `spoolcast <command> --help` | Usage, queue file formats, output and exit codes, written to be enough for a coding agent. `-h` and `spoolcast help <command>` work too. Never uploads or authorizes. |

**Quota awareness:** a YouTube `videos.insert` costs **1600 quota units**; the default daily
quota is **10,000** → roughly **6 uploads/day**. The tool warns if a single run attempts more
than 6 YouTube uploads. Request a quota increase from Google if you need more.

---

## Set up each platform

Do this once per platform, from your working directory (the one that holds `queue/`). These steps
happen on each platform's own site, so the tool can't do them for you.

| Platform  | Status            | Command                   | Credentials file                  | Full guide                                           |
|-----------|-------------------|---------------------------|-----------------------------------|------------------------------------------------------|
| YouTube   | Supported         | `spoolcast auth youtube`  | `.secrets/google-client.json`     | [`docs/setup-youtube.md`](docs/setup-youtube.md)     |
| Facebook  | Supported         | `spoolcast auth facebook` | `.secrets/fb-app.json`            | [`docs/setup-facebook.md`](docs/setup-facebook.md)   |

Authorized accounts are saved in `.secrets/tokens.json`. Never commit `.secrets/`.

### YouTube

1. In the [Google Cloud Console](https://console.cloud.google.com), create a project and enable
   **YouTube Data API v3**.
2. Set up the **OAuth consent screen** as **External**, and add the channel's Google account as a
   **test user**.
3. Click **Publish app**. While the app is in *Testing*, Google expires your authorization after 7 days.
4. Create an **OAuth client ID** of type **Desktop app**, download the JSON, and save it as
   `.secrets/google-client.json`.
5. Run `spoolcast auth youtube` and choose the channel in the browser. Repeat for each channel.

### Facebook

1. In [Meta for Developers](https://developers.facebook.com), create a **Business** type app.
2. Save its ID and secret as `.secrets/fb-app.json`: `{ "app_id": "…", "app_secret": "…" }`
   (or set `FB_APP_ID` and `FB_APP_SECRET`).
3. In the [Graph API Explorer](https://developers.facebook.com/tools/explorer), generate a user token
   with `pages_show_list`, `pages_manage_posts` and `pages_read_engagement`.
4. Run `spoolcast auth facebook`, paste the token, and choose the Page. Repeat for each Page. A Page
   missing from the list can be named with `--page <page-id>`
   ([details](docs/setup-facebook.md#a-page-is-missing-from-the-list)).

Posting to a Page you own works without Meta's App Review.

---

## Verifying a real upload

The first live upload is worth watching end-to-end (neither scheduled-FB nor YouTube quota can
be exercised without real credentials):

1. `spoolcast run --dry-run` — confirm the schedule times look right and which targets are
   pending (`would-upload`) vs already posted (`skip (posted)`).
2. `spoolcast run` — confirm `✓ posted` for each target and the ledger entry in `queue/state.json`.
3. Confirm in **YouTube Studio** (video listed as *Scheduled* with the right time) and
   **Facebook Page → Publishing Tools → Scheduled posts**.
4. Run `spoolcast check` — every uploaded video should say `matches` (processing can take a few
   minutes to finish).
5. Re-run `spoolcast run` — everything should be skipped (idempotency).

---

## Your working directory

This is all `spoolcast` needs. Both paths are resolved from the directory you run the command in
(or from `SPOOLCAST_HOME`):

```
~/vlog/                      # anywhere you like — run `spoolcast` from here
├── .secrets/                # credentials — keep out of version control
│   ├── google-client.json       # you download this from GCP
│   ├── fb-app.json              # optional (or use FB_APP_ID / FB_APP_SECRET)
│   └── tokens.json              # written by `spoolcast auth …`
└── queue/                   # your content, organised by channel
    ├── state.json               # the posted-ledger, keyed by the video-stem path
    ├── before-update-<time>.json  # old values saved by `update --write`
    └── <channel>/               # channel folder — _meta.json declares targets
        ├── _meta.json           # channel meta (or meta.json; _meta.json preferred)
        ├── <video>.mp4          # channel-root item: needs its own <video>.json
        ├── <video>.json
        └── <sub>/               # sub-folder: 1+ videos, each <video>.json or shared meta.json
            ├── <video>.mp4
            ├── <video>.json
            └── meta.json        # shared fallback for videos lacking <video>.json
```

> If you keep `queue/` inside a git repo, git-ignore both `queue/` and `.secrets/`.

---

## Development

```bash
git clone https://github.com/jaycverg/spoolcast.git
cd spoolcast && npm install
npm run typecheck              # type-check src/ and test/
npm test                       # automated tests; temporary folders, no network
npm run build                  # emit dist/
npm start -- run --dry-run     # run from source via tsx
```

<details>
<summary>Source layout</summary>

```
src/
├── cli.ts                # command dispatcher, help, --version
├── help.ts               # help text per command
├── flags.ts              # strict flag parsing for list, check, update, accounts, auth facebook
├── config.ts             # working-root resolution, scopes, Graph API version, time limits
├── format.ts             # tables, local dates, safe error messages
├── prompt.ts             # questions asked on the command line
├── tokens.ts             # load/save tokens; read google-client / fb-app creds
├── state.ts              # ledger load/save (atomic); isPosted / markPosted / markFailed; legacy-key migration
├── queue.ts              # scan queue/ for video items; ledger keys
├── manifest.ts           # read + validate channel & video meta; merge layers; publishAt → UTC + Unix; format auto-detect
├── video.ts              # list folder videos (.mp4/.mov); resolve a video's meta; MIME helper
├── probe.ts              # dependency-free MP4/MOV parser: display dimensions (honours rotation)
├── run.ts                # `run`: dispatch uploads (video vs short), record the ledger
├── upload-youtube.ts     # videos.insert (resumable) + thumbnail + playlist + Shorts hint
├── upload-facebook.ts    # long-form: 3-phase resumable /videos upload + schedule
├── upload-facebook-reel.ts  # reels: /video_reels start → rupload → finish + schedule
├── youtube-live.ts       # YouTube client; read and change videos already on the site
├── facebook-live.ts      # Graph API requests; read and change videos; granted Pages
├── sites.ts              # one way to read and change either site
├── connect.ts            # builds the site clients from the saved logins
├── diff.ts               # compare a queue item with a live post
├── list.ts, listing.ts, online.ts          # `list` and `list --online`
├── check.ts, check-report.ts               # `check`
├── update.ts, update-report.ts, saved-values.ts  # `update` and `--restore`
├── accounts.ts, account-report.ts          # `accounts`
├── auth-youtube.ts       # one-time loopback OAuth
└── auth-facebook.ts, page-choice.ts        # token exchange + Page selection
```

</details>

---

## Security notes

- `.secrets/` and `queue/` are git-ignored. **Never commit tokens or app secrets.**
- The ledger lives at `queue/state.json`, so it is git-ignored along with the rest of `queue/`.
  It contains only folder paths, platform video IDs, and timestamps — no secrets — but it is not
  committed; back it up yourself if you want a record of what was posted.
- `queue/before-update-*.json` files hold old titles, descriptions, tags, publish times and video
  ids — no secrets. Delete them once you no longer want to restore.
- The Facebook page token is non-expiring; treat `.secrets/tokens.json` as a credential.

## Limitations

- **`update` changes scheduled posts only**, and never Facebook titles, made for kids, category,
  format, playlist or thumbnails.
- **Nothing is ever deleted** from YouTube or Facebook by this tool.
- **`run` ignores options it does not know**: a misspelled `--dry-run` uploads for real.
- **Reels are single-shot uploads** — the whole file is read into memory (fine for ≤90 s
  vertical clips; long-form video uses the chunked `/videos` path instead).
- **No built-in scheduler** — run it manually, or wire `spoolcast run` into cron/`launchd`
  yourself (the ledger makes repeated runs safe).

---

## License

[MIT](LICENSE)
