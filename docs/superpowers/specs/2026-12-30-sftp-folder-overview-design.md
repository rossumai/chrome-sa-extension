# SFTP: an overview of everything below a folder

Date: 2026-12-30. Area: SFTP (`src/sftp/`). Mockup: `2026-12-30-sftp-folder-overview-mockup.html`
(three states: not counted, counting, counted). A delta on
`2026-12-29-sftp-search-and-folders-design.md`.

## Why

The app shows one folder at a time. A user cannot see how many folders, subfolders and files a
server holds, or how much data, without opening every folder. The owner wants a quick overview
that answers two questions about a folder and everything below it:

- How big is it, and where is the space? (To judge a migration or a cleanup.)
- Are files piling up? (Old files left in a folder that should be emptied.)

## What the research found

- The SFTP protocol has no request for a folder's total size or file count. OpenSSH's
  `statvfs@openssh.com` gives whole-filesystem figures only. A client has to walk the tree.
- rclone uses shell commands (`df`, `md5sum`) when the login has a shell, and turns them off on
  SFTP-only logins. Many servers here are SFTP-only, so a walk is needed on every server anyway.
- The helper already walks: `count` (used by Delete folder) returns files, folders, bytes, depth
  and the first 5 top-level items. It cannot be continued: past its 20 s budget it answers
  `complete: false` without saying which folders it did not read.

## Goals

- For the open folder, on request: total files, folders, bytes, depth and the largest file;
  files by age of last change; files and bytes by type.
- For each subfolder row: total files, total size with its share of the folder, and the age of
  its oldest file.
- Count one subfolder alone from its row.
- Any size of tree: the count continues over as many calls as it needs, with totals growing on
  screen, and can be stopped.
- Once counted, opening any folder below shows its overview at once, without a new walk.

## Non-goals

- Running `du`/`find` over an SSH shell. A possible fast path later, not part of this.
- A warning about old files. The mockup had one ("2 folders hold files older than 7 days"); the
  owner removed it. The oldest-file column stays, so piling-up is visible without a rule.
- Keeping a count after the page is closed or refreshed, or sharing it between users.
- Reusing an overview in the Delete folder dialog. Delete keeps its own `count` call.
- Disk free space (`statvfs`).

## Anti-goals

- A walk that starts without the user asking. Counting is lazy: it costs server load and Lambda
  time, so nothing walks until a Count button is clicked.
- Partial totals shown as if complete.
- A count that blocks the app: the file list stays usable while it runs.
- Following symbolic links (as in every walk today).

## Constraints

- Rossum stops waiting for the helper after 30 s; a walk works to `BUDGET_S`, 20 s, counted from
  the call's start.
- A Lambda request and answer are each capped near 6 MB.
- Folder names and sizes are customer data: nothing goes to `chrome.storage.local` or leaves the
  browser except to the helper.
- Changing `HELPER_CODE` makes every saved helper stale; the existing stale check PATCHes it
  before its next call.
- The Python is not run by the test suite. It is verified against a real server.

## Approaches

- **Extend the helper's walk so it can be continued (chosen by the owner).** One code path,
  works on every server, reuses `_walk` and `_listdir_many` (about 10,000 names per second,
  measured on 2026-12-29).
- **`du`/`find` over SSH exec when allowed, falling back to the walk.** Rejected: SFTP-only
  servers need the walk anyway, two paths can disagree, and a shell command built from a path is
  an injection risk.
- **One helper call per subfolder, in parallel.** Rejected: one large subfolder still runs past
  the budget, so continuation is needed anyway, and parallel calls load the customer's server.

## Design

### Helper (`helperCode.ts`)

A new op, `survey`, beside `count`. `count` and Delete folder do not change.

Request: `{op: 'survey', paths: [...], ages: [t1, t2, t3, t4]}`. `paths` are the folders to read
(the first call sends the one folder; later calls send what the last one left). `ages` are four
epoch-second edges from the Console (start of today, now − 7 d, now − 30 d, now − 365 d), so the
buckets follow the user's clock and timezone, not the Lambda's.

It walks breadth first with `_walk` to the budget. For every folder read it returns ONE row about
that folder's DIRECT files only:

```
rows: [{ path, files, bytes, oldest, newest, big: [name, size] | null,
         ages: [today, 7d, 30d, 1y, older], types: { ext: [files, bytes] } }]
unreached: [...folders not read], skipped: [...folders that could not be listed]
```

- `skipped` lists paths, not a count, so the Console knows which subtrees are incomplete.
  `_walk` returns only a count today; the survey needs a variant that keeps the paths
  (`find`, `count` and `rmtree` keep theirs). It is bounded by the same answer cap.
- `oldest`/`newest` are mtimes; `null` for a folder with no files.
- `ext` is the lowercased text after the last dot of the name, if it is 1 to 8 characters of
  `[a-z0-9]`; anything else counts as `""` (shown as "other").
- `.part` files of an interrupted upload are not counted (as listings hide them).
- The helper stops reading new folders once the answer would pass about 4 MB (the rows' and
  `unreached`'s path lengths plus a fixed size per row), and returns the rest as `unreached`.
- When `unreached` itself would pass the cap (a single level wider than about 50,000 folders), the
  helper returns the first part and `unreached_total`; the Console treats the rest as not
  countable from here, as search does with `dropped`. Dropped folders have no paths, so any
  drop makes every rollup of that survey incomplete.

### Console (`src/sftp/survey.ts`, pure; wiring in `Browser.tsx`)

`survey.ts` holds a `Survey` for one counted root: the rows by path, the frontier left to read,
the skipped paths and the dropped count. Pure functions:

- `addAnswer(survey, answer)`: merge rows and replace the frontier.
- `rollup(survey, path)`: for any folder at or below the root, the totals over its subtree:
  files, folders, bytes, depth, oldest, largest file, ages, types. `complete` is true when no
  frontier or skipped folder lies inside that subtree and nothing was dropped.

Wiring:

- A survey runs as calls in a loop, one after the other, until the frontier is empty or the
  user clicks Stop. The loop ends between calls; a call in flight finishes.
- **It runs side by side with the user's own calls (owner, 2026-12-30).** Browsing, uploads and
  deletes do not wait for it, so each is a second SSH session at the same time. On a server that
  allows one session per user, the user's call fails; its error then adds "A count is running on
  this server. Stop it and try again." The survey therefore keeps its own state, outside
  `Browser.tsx`'s shared `busy`/`inFlight`: it never covers the file list with the busy card, never
  shows "Refreshing…", and does not clear another call's busy state when it ends. Only one call at
  a time may PATCH a stale helper; the others wait for that PATCH.
- An error in a survey call (host key changed, 429, timeout, helper error) stops the survey and
  keeps the partial totals, with the error on the card and Continue.
- One survey runs at a time. Starting another (another root, or Count again) stops the running one.
- Finished surveys are kept in a component ref for the visit (like the listing cache), keyed by
  root. The overview for a folder is the rollup from the deepest kept survey whose root contains it.
- A change made through the app (upload, delete, rename, new folder, delete folder) keeps the
  numbers and marks EVERY kept or running survey whose root contains the changed path "Changed
  since counting", with Count again. A running survey keeps going and ends with the mark. So a
  fresh count of a subfolder can show inside a parent count marked changed; each card says which.
- Leaving the server (back to the server list) stops a running survey and drops all of them.

### The card (above the arrivals strip)

- **Not counted:** one line from the listing already loaded: "<folder> 38 files · 412 MB · 6
  subfolders directly in this folder", "Below the subfolders: not counted yet", and Count
  everything below.
- **Counting:** "Counting… 611 folders read · 7 s · call 1", Stop, the totals prefixed "≥" and
  growing after each call, and the indeterminate bar.
- **Counted:** "Counted 2 min ago in 31 s (3 calls)", Count again; totals (files, folders, total
  size, levels deep, largest file with its path); files by last change as one stacked bar with
  counts for today, 7 days, 30 days, 1 year and older, plus the oldest file's date and folder;
  by type, the four largest types by bytes plus "other", with files and bytes.
- **Stopped or incomplete:** the counted layout with "≥" on the totals and a line saying what was
  not read (folders left, folders that could not be read), with Continue when a frontier is left.

### The table

- Before counting, a folder row shows its direct item count, muted, when the listing cache has
  that subfolder (the `depth: 1` listing brings at most 25 subfolders), and a Count button in the
  Size cell on hover.
- While counting, a row whose subtree is complete shows its numbers; one still being read shows a
  spinner and "≥ n"; one not reached yet shows "waiting".
- Once counted, folder rows show recursive Files, Size with a share bar (its bytes over the open
  folder's), and an Oldest file column (relative age). Files and Size sort folders by these
  values; a folder without one sorts last.

## Calls made without the owner, to check

- Labels "7 days", "30 days", "1 year" replace the mockup's "this week", "this month", "this year",
  so the buckets are rolling windows with plain meanings.
- A new op `survey` rather than more options on `count`, so Delete folder's answers stay small.
- Surveys live in memory only, not in the tab's `sessionStorage`.
- The helper returns skipped paths; a drop marks the whole survey incomplete.
- A change marks every survey containing it, a running one included, which keeps going.
- A failed survey call stops the survey and keeps its partial totals.

## Left to the builder

- Exact answer-size accounting in the helper, and the row-size constant.
- Whether Continue after Stop resumes the same survey (it should, from its frontier).
- How the share bar's minimum width shows a tiny non-zero folder.
- Tests: `survey.ts` rollups (nested roots, frontier inside a subtree, dropped, skipped, empty
  folders), the card's three states and the table's columns. The helper is verified on a real
  server, including one tree that takes more than one call.
