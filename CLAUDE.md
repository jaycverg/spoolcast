# CLAUDE.md — spoolcast

Guidance for Claude Code (and other agents) working in this project. Read this before editing.
See `README.md` for full user-facing docs; this file is the engineering contract.

## What this is

A standalone Node/TypeScript CLI that uploads **scheduled** videos to YouTube channels and
Facebook Pages (and lists, checks and changes them afterwards) from a `queue/` organised **by channel**: `queue/<channel>/<video>/`. The
channel folder's `_meta.json` (preferred, or `meta.json` for backward compat) declares the
upload `targets` once (plus optional shared defaults/overrides); each child video folder
inherits them. Manual run (`spoolcast run`).
Idempotency via a per-folder/per-target ledger at `queue/state.json`, keyed by the
`<channel>/<video>` path. No web server, no daemon.

This project is **self-contained** — it must not import from or depend on the surrounding
workspace. It should remain copy-paste relocatable into its own repo.

## Toolchain

- **Node ≥ 20** (developed on v24). ESM only (`"type": "module"`).
- **TypeScript**, run directly with **`tsx`** from source; `npm run build` emits `dist/` for the
  installed `spoolcast` binary.
- Relative imports use the **`.js` extension** (NodeNext ESM resolution), even though the
  files are `.ts`. Keep this convention — `import { x } from './config.js'`.
- `tsconfig`: `strict: true`, target ES2022, module/resolution NodeNext, `src/` → `dist/`.
  `tsconfig.test.json` adds `test/` to the type check (no output).

## Commands

```bash
npm install
npm run typecheck                       # src/ and test/ — must stay clean
npm test                                # node:test via tsx; no network, temporary folders
npm run build                           # emit dist/
spoolcast run --dry-run                  # offline plan; no tokens, no network
spoolcast run                               # live upload
spoolcast run --force <key-or-prefix>    # re-post ledgered items; exact item key or a path prefix
spoolcast list [--online]                   # queued and uploaded videos; offline without --online
spoolcast check [<key-or-prefix>]           # live posts vs queue; reads only
spoolcast update <key-or-prefix>            # preview; --write changes LIVE posts
spoolcast update --restore <saved-file>     # preview; --write puts saved values back
spoolcast accounts                          # test every saved login
spoolcast auth youtube                     # one-time OAuth
spoolcast auth facebook                    # one-time FB token exchange (paste token at prompt)
spoolcast auth facebook --token <t>     # non-interactive 
```

**Always run `npm run typecheck` and `npm test` after edits**, and an offline `run --dry-run`.
Don't claim a change works without them.

## Architecture (single responsibility per module)

| File | Responsibility | Don't put here |
|------|----------------|----------------|
| `src/help.ts` | Help text per command. Update it whenever a flag, metadata field, output line or exit code changes. | Flag parsing for commands. |
| `src/config.ts` | All paths, scopes, Graph API version, schedule-window and `update` timing constants, accepted video extensions (`VIDEO_EXTENSIONS`). | Logic. |
| `src/video.ts` | List **all** video files in a folder by extension (`listVideoFiles`, regardless of stem — a folder may hold several); resolve a single video's meta file as `<video-stem>.json` (preferred) or the shared sibling `meta.json` (`resolveMetaForVideo`, named wins); derive MIME from extension (`videoMimeType`). | Probing, upload logic. |
| `src/tokens.ts` | Keyed token store (N accounts/platform); account resolution (`getYouTubeAccount`/`getFacebookAccount`); legacy-shape migration; reads `google-client.json` / FB app creds. **Atomic writes.** | Upload logic. |
| `src/state.ts` | Ledger I/O + `isPosted`/`markPosted`/`markFailed`; one-time legacy-key migration (`migrateLedgerKeys`: folder key → stem key). **Atomic writes.** | Business rules about *when* to post. |
| `src/manifest.ts` | `resolveMeta` (merge, no window check) and `readManifest` (that plus the Facebook window check). Read + validate the channel meta (`readChannelManifest`: resolves `_meta.json` preferred / `meta.json` fallback via `CHANNEL_META_FILENAMES`; required `targets` + shared defaults/overrides) and a video meta file (`readManifest(metaPath, videoPath, …)`); `parseTarget`; `publishAt` → UTC & Unix; merge channel + video layers (precedence below); FB window guard; auto-detect `format` from the video's dimensions when absent. | Network calls. |
| `src/probe.ts` | Dependency-free ISO-BMFF box parser (MP4 **and** QuickTime/`.mov` — same atom layout): read display dimensions from `moov`→`trak`→`tkhd`, honouring the rotation matrix. Headers only — never the `mdat` payload. | Network calls, format policy (caller decides portrait ⇒ short). |
| `src/upload-youtube.ts` | `videos.insert` (resumable, notifies subscribers) + thumbnail + playlist + `#Shorts` hint (`appendShortsTag`, also used by `diff.ts`). Takes a `YouTubeAccount`. Returns `{videoId, url}`. | Token loading, ledger writes. |
| `src/upload-facebook.ts` | Long-form: 3-phase resumable `/videos` upload (start/transfer/finish) + scheduling. Takes a `FacebookAccount`. Returns `{videoId}`. | Token loading, ledger writes. |
| `src/upload-facebook-reel.ts` | Short-form: `/video_reels` flow (start → rupload binary → finish, `video_state=SCHEDULED`). Takes a `FacebookAccount`. Returns `{videoId}`. | Token loading, ledger writes. |
| `src/queue.ts` | `scanQueue`: **video items** (per channel: videos directly in the channel folder **and** in each sub-folder); `ledgerKey` (stem-based); `matchesKey` (key or folder prefix). | Uploading, ledger writes. |
| `src/run.ts` | `run` orchestration: scan through `queue.ts`, migrate legacy keys, read each channel's `targets`, decide skip/upload per target, dispatch by `format`, pass the resolved `videoPath`/`metaPath` into uploads, write ledger, CLI flags. | Platform API details. |
| `src/cli.ts` | Command dispatch (dynamic import: importing an entry module runs it); help is answered before dispatch. | Command logic. |
| `src/flags.ts` | Strict `parseArgs` for `list`, `check`, `update`, `accounts`, `auth facebook`: unknown flags are rejected. | `run`'s flags. |
| `src/format.ts` | Tables, local date/time, `errMsg`, `redact` (removes tokens and secrets from text). | Command logic. |
| `src/prompt.ts` | `askLine`: one question; fails when input ends. | Choosing what to do with the answer. |
| `src/youtube-live.ts` | Client builder; login test; list and read videos; `updateYouTubeVideo` (sends whole parts, no retry). | Comparing, ledger access. |
| `src/facebook-live.ts` | `createGraph` (token in header, paging, cleaned errors); login test; granted Pages; list, read, change videos. | Comparing, ledger access. |
| `src/sites.ts`, `src/connect.ts` | One interface over both sites (`account`, `get`, `list`, `update`); `connect.ts` builds it from the saved logins. | Command logic. |
| `src/diff.ts` | Pure comparison of a resolved queue item with a live post. | Network or file access. |
| `src/list.ts`, `src/check.ts`, `src/update.ts`, `src/accounts.ts` | Entry modules: parse flags, load, call the report module, set the exit code. | Logic worth testing (they cannot be imported). |
| `src/listing.ts`, `src/online.ts` | `list` rows from queue + ledger; `--online` merges in what the sites hold. | Writes of any kind. |
| `src/check-report.ts` | Read each uploaded post once per account and report differences (also the reading half of `update`). | Writes of any kind. |
| `src/update-report.ts` | Preview, save, re-read, send, read back; `--restore`. Dependencies are passed in. | Building site clients. |
| `src/saved-values.ts` | Write and strictly validate `queue/before-update-<time>.json`. | Deciding what to save. |
| `src/account-report.ts` | One row per saved login and the problems found. | Saving tokens. |
| `src/auth-youtube.ts` | Loopback OAuth; saves one channel. | Upload logic. |
| `src/auth-facebook.ts`, `src/page-choice.ts` | Token exchange, Page choice (`--page`, never a silent pick under another alias), save. | Request plumbing. |

Upload modules **must not** touch the ledger — `run.ts` owns recording outcomes. Keep that
separation so a failed upload is always recorded as `failed`, never silently `posted`.

**Video items & meta filename:** a **video item** = one video file + its meta file. Items are
discovered (`queue.ts`) in two places per channel: (1) directly under the channel folder, and
(2) inside each immediate sub-folder. A folder may hold **several** videos, each its own item.
Each item's meta is its stem-named `<video>.json` (preferred) or, **in a sub-folder only**, the
shared sibling `meta.json` (`resolveMetaForVideo`, named wins over shared — no error). The
channel folder's `_meta.json`/`meta.json` is the **channel meta**, so a channel-root video must
carry its own `<video>.json` (no shared-meta fallback there). An item with no resolvable meta is
skipped with a warning. Per-video thumbnails follow the same rule: `<video>.jpg` preferred, then
`thumbnail.jpg`.

**Layout & manifests:** `queue/<channel>/_meta.json` (preferred, or `meta.json` — first of
`CHANNEL_META_FILENAMES` present wins) is the **channel meta** — `readChannelManifest`
validates a required non-empty `targets` array, pulls out `overrides`, and treats every other
top-level key as a shared `defaults` (`OverrideFields`). A video meta file (`<video>.json` or a
sub-folder's `meta.json`) is the **video meta** — `readManifest(metaPath, videoPath, channelMeta,
target)`; its own `targets` is now **optional and ignored** (targets are a channel concern).
`run.ts` iterates `channelMeta.targets`,
never the video's. The merged content fields use a single ordered spread (weakest first, later
wins): `{ ...channel.defaults, ...channel.overrides[platform], ...channel.overrides[target.raw],
...videoBase, ...video.overrides[platform], ...video.overrides[target.raw] }` — i.e. precedence
**highest → lowest**: video target-override > video platform-override > video base > channel
target-override > channel platform-override > channel default. Dry-run passes `target = null`, so
only `channel.defaults` + the video base merge (still fully offline).

**Accounts:** `tokens.json` is keyed `{ youtube: { <alias>: {...} }, facebook: { <alias>: {...} } }`.
A channel `targets` entry is `"<platform>"` or `"<platform>:<alias>"`; `parseTarget` splits it.
`run.ts` resolves the account (`getYouTubeAccount`/`getFacebookAccount`) and **passes it into**
the upload function — upload modules never load tokens. A bare platform resolves to the sole
account, or throws if multiple are authorized. One channel can list several targets and fan out.

**Format dispatch:** `meta.format` is `"video"` or `"short"`. When omitted it is **auto-detected**
in `manifest.ts` via `probe.ts` — a portrait frame (`height > width`, after the rotation matrix) ⇒
`short`, else `video`; an explicit `format` (base or override) always wins, and an unparseable file
falls back to `"video"`. Detection reads only local file headers, so `--dry-run` stays offline
(invariant #4). `run.ts` routes a
Facebook target to `uploadReelToFacebook` when `format === 'short'`, else `uploadToFacebook`.
YouTube uses the same `uploadToYouTube` for both (Shorts are auto-classified by the file's
aspect ratio + duration; `format: "short"` only adds a `#Shorts` description hint). A Facebook
post is **either** a video **or** a reel per item — both share the `facebook` ledger key, so
the ledger stays `youtube`/`facebook` regardless of format.

## Invariants — do not break these

1. **Video-stem path = ledger key, immutable.** The ledger keys on the queue-relative path to the
   video file's stem (`<channel>/<video>` for a channel-root item, `<channel>/<sub>/<video>` for a
   sub-folder item — see `ledgerKey` in `queue.ts`). Never rename, move, or delete queue folders or
   video files in code; renaming any segment orphans history and re-uploads. Legacy folder-level
   keys are migrated to this scheme on load by `migrateLedgerKeys` (only when a folder holds a
   single, unambiguous video) — keep that migration so existing posted history keeps matching.
2. **Per-target idempotency, keyed by the raw target string.** The ledger key is the exact
   target as written in `meta.json` (`"youtube:mychannel"`, not the resolved channel). An item
   can be `posted` on one target and `failed` on another; only the failed one retries. Don't
   collapse status to item-level, and don't key the ledger by resolved account (it must stay
   offline-computable for `--dry-run`).
3. **Atomic ledger & token writes.** Both `saveState` and `saveTokens` write a temp file then
   `rename`. Preserve this — a crash mid-write must not corrupt JSON.
4. **`--dry-run` is fully offline.** It must never load tokens or hit the network. Reading the
   local ledger (`loadState()` — now `queue/state.json`) is allowed — it is a plain file read, so
   the dry-run plan reflects posted/skip status. The line is tokens + network, *not* local state.
   The dry-run branch ends in an early return before any token load or upload call. Keep it that way.
   `list` without `--online` is offline in the same sense.
5. **Never mark a failed upload as posted.** Only call `markPosted` after the upload promise
   resolves with a real video id. `upload-facebook.ts` guards against a malformed (but HTTP
   200) start-phase response that lacks `video_id` — keep that guard.
6. **Schedule formats are platform-specific.** YouTube wants RFC 3339 UTC (`publishAtUTC`);
   Facebook wants **Unix seconds** (`publishAtUnix`). Don't mix seconds and milliseconds.
7. **Facebook window:** scheduled time must be **10 min – 6 months** ahead (`FB_MIN/MAX_SCHEDULE_SECS`
   in `config.ts`). Validate in `manifest.ts` only for the `facebook` platform — this applies to
   both videos and reels.
8. **OAuth refresh token.** The YouTube consent URL must keep `access_type=offline` +
   `prompt=consent`, or Google won't return a refresh token on re-auth.
9. **Reels use a different host & protocol.** `/video_reels` start/finish go to
   `FB_GRAPH_BASE`; the binary upload goes to `FB_REELS_RUPLOAD_BASE` with `Authorization: OAuth`,
   `offset`, and `file_size` headers — **not** the `/videos` chunked protocol. Don't merge the two
   adapters. Reels finish uses `video_state=SCHEDULED` (not `published=false`).
10. **`list`, `check`, `update` and `accounts` only read the ledger.** Legacy-key migration is
    applied in memory there; only `run` saves `state.json`.
11. **`update` previews by default.** Nothing is sent without `--write`.
12. **Save before writing.** `update --write` (and `--restore --write`) saves every value it is
    about to change, atomically and in a form it can read back, before the first request. A failed
    save stops the command.
13. **Read again right before each write.** Skip a post that is no longer scheduled, is within 15
    minutes of its current or new time, or has a field to be changed that no longer equals the
    saved value.
14. **Never resend a write automatically** (`retry: false` on `videos.update`): a late resend would
    skip the fresh read. A failed request is reported as `result unknown`.
15. **A YouTube part is sent whole**, with the other values from that fresh read; what a sent part
    leaves out is not reliably kept. The one expected side effect, an unset
    `defaultAudioLanguage` becoming `en-US`, is announced in the preview.
16. **Only a definite answer means `not found`** (Facebook error 100/33, or an id absent from a
    successful YouTube reply). Any other error is `could not read`.
17. **No token or app secret in any output**: errors go through `redact` in `list`, `check`,
    `update`, `accounts` and `auth facebook`. `run` and `auth youtube` do not yet.

## Secrets & git

- `.secrets/` and `queue/` are git-ignored. **Never** write secrets outside `.secrets/`, never
  hardcode tokens/app IDs, never log full token values.
- The ledger now lives at `queue/state.json`, so it is **git-ignored** (via the `queue/` rule)
  and no longer tracked. It still holds only folder paths, video IDs, and timestamps — no
  secrets — but it is not committed.

## Conventions

- Match the existing style: `node:`-prefixed builtins, `async/await`, narrow `interface`s for
  external JSON shapes, JSDoc on exported functions.
- Validate external input (`meta.json`, API responses) and throw clear, actionable errors —
  follow the message style already in `manifest.ts` / `tokens.ts`.
- Keep `config.ts` the single source of truth for paths/constants; don't scatter literals.
- No new runtime dependencies without a reason — Facebook uses the built-in `fetch`/`FormData`
  (Node ≥ 18); only `googleapis` is a prod dep.

## Tests

`npm test` runs `test/*.test.ts` with Node's built-in runner through `tsx`; no test framework.

- Every test file imports `./setup.js` **first**: it points `SPOOLCAST_HOME` at a new temporary
  folder before any module reads it, and refuses all network access.
- Site replies are faked (`test/fake-youtube.ts`, `test/fake-graph.ts`). Logic takes its API client
  as a parameter so tests can pass a fake; entry modules cannot be imported, so keep them thin.
- A guard (a skip, a refusal, an exit code) needs a test that fails when the guard is removed.

## Known limitations (intentional, not bugs)

- Reels are uploaded single-shot (whole file read into memory); fine for ≤90 s clips.
- No internal scheduler — manual run or external cron/`launchd`.
- `update` changes scheduled posts only, and not Facebook titles, made for kids, category, format,
  playlist or thumbnail. Nothing is deleted from either site.
- `run` and `auth youtube` ignore unknown flags; the other commands reject them.
- A folder may hold **multiple** videos (each `.mp4`/`.mov`, see `VIDEO_EXTENSIONS` in `config.ts`;
  `listVideoFiles` in `video.ts`), each pairing with its stem-named `<video>.json` or the shared
  sibling `meta.json`. Videos may sit directly under the channel folder or in a sub-folder; a
  channel-root video needs its own `<video>.json` (the channel `_meta.json`/`meta.json` is
  reserved). A video with no resolvable meta is skipped with a warning. A channel whose channel meta
  (`_meta.json` or `meta.json`) is missing/invalid (or has empty `targets`) is skipped whole.
- No video-side validation of Reel constraints (9:16, 3–90 s) — Facebook rejects non-conforming
  files at upload; we surface that error rather than pre-checking.
