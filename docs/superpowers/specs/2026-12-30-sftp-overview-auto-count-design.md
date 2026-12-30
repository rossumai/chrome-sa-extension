# SFTP overview: count the whole server by itself, and remember the count

Date: 2026-12-30. Area: SFTP (`src/sftp/`). Mockup: `2026-12-30-sftp-overview-auto-count-mockup.html`
(v2, "quieter loading": three states, first count running, cached and updating, cached and
fresh). A delta on `2026-12-30-sftp-folder-overview-design.md`, which stays the record for the
helper op, the merge and rollup, the card's contents and the table's columns.

## Why

The first delivery counted only on a click, because the design read "lazy" as "only on request".
The owner meant "without interrupting the user's flow": the count should run by itself, in the
background. On a large server a full count is long and costs server load, so the last result
must be remembered and shown at once on the next visit.

Testing the first delivery also showed sizes such as `≥ 480340.6 MB`, and the card's "Files by last
change" and "By type" sections missing while a count runs.

## Goals

- Opening a server counts the WHOLE server (root `''`) in the background, with no click, when
  no remembered count exists or the remembered one is older than 24 hours.
- The last complete count of each server is remembered in the org and shown at once on the next
  visit, by anyone who opens the Console for that org.
- Nothing on the page moves when numbers arrive: the card and the table keep their size in
  every state (measured in the mockup: the card 218 px and the table 459 px in all three).
- Loading is quiet: one small, slow pulse in the status line, nothing else animates.
- The status line says what is counted, how far it is, and that browsing goes on.
- Every section of the card, ages and types included, fills in live while counting, with "≥".
- Sizes use KB, MB, GB and TB.

## Non-goals

- A cheaper recount. SFTP has no "what changed" request, and a file overwritten in place does not
  change its folder's mtime, so every recount lists every folder. The cache saves waiting, not
  work.
- Counting a single folder on its own. The whole-server count covers every folder, so the row
  Count button and "Count everything below" go (the approved mockup has neither).
- Keeping "Changed since counting" across visits.

## Anti-goals

- Any element that changes size or position when a number arrives or a count ends.
- A spinner, shimmer or sliding bar that runs for the whole count.
- Folder names or sizes stored on the device (`chrome.storage.*`, `sessionStorage`): they are
  customer data and stay in the customer's org.

## Constraints

- Data Storage documents are capped at 16 MiB (`MAX_DOCUMENT_BYTES` in `src/rdc/stateStore.ts`).
  A large server's rows exceed that uncompressed (about 250 bytes per folder).
- Hidden collections use `HIDDEN_PREFIX` (`src/mdh/hiddenCollections.ts`), as the CIB deploy runs
  and the rdc state do; Dataset Management hides them.
- Survey calls still run side by side with the user's calls (owner, 2026-12-30), and the helper op
  is unchanged.

## Approaches

Where to remember the count:
- **The org's Data Storage, one record per server (chosen by the owner).** Shared with teammates,
  survives refreshes and new browsers, and keeps folder names in the customer's org.
- The tab's `sessionStorage`: survives a refresh only, so the expensive count is lost on every new
  tab. Rejected.
- `chrome.storage.local`: forbidden for paths by `CLAUDE.md`. Rejected.

When to recount a remembered count:
- **In the background when it is older than 24 hours, else only on Count again (chosen by the
  owner).**
- On every visit: always fresh, but minutes of calls on every visit to a large server. Rejected.

## Design

### When a count runs

- On opening a server, the Browser loads the remembered record (below), then:
  - a count in progress younger than 24 hours (by its last save) → show its partial numbers
    with "≥" and CONTINUE it from its frontier (owner, 2026-12-30: resume, do not start over);
  - else no complete count, or one older than 24 hours (`finishedAt`, by the viewer's clock) →
    show the complete one if any and start a whole-server survey;
  - else a complete count younger than 24 hours → show it; nothing runs until Count again.
- A count in progress is saved after every call, so leaving the page, a refresh, a crash or a
  teammate's visit continues it. A progress record older than 24 hours is discarded and the count
  starts over, since its rows are stale. Two viewers may continue the same progress at once; the
  last save wins (no claim document).
- Count again recounts the whole server. Stop and Continue work as today. There is one survey per
  visit; it is never rooted below `''`.
- The Browser holds the remembered complete survey and the running one side by side; the display
  uses the complete one while a recount runs and swaps in one render when the recount completes.
- While a recount runs, the card and rows keep showing the remembered numbers, without "≥", and
  the status line says it is updating. When the recount completes, its numbers replace the
  remembered ones in one render. A recount that is stopped or fails leaves the remembered numbers
  on screen.
- A first count (nothing remembered) shows its growing numbers with "≥", as today.

### Remembering it (`src/sftp/surveyStore.ts`, new)

- Collection `${HIDDEN_PREFIX}sftp_surveys` in the connected org's Data Storage.
- Two slots per server: `complete`, the last finished survey (empty frontier and no error;
  `skipped` and `dropped` are kept with it, so the card still shows "≥" and why), and `progress`,
  the running one, saved after every call and cleared when it finishes and becomes `complete`.
  A stopped count stays in `progress`; a failed one too, with its error, and Continue resumes it.
- Saved form: the survey's `rows`, `frontier`, `skipped`, `dropped`, `calls`, `ms`, `finishedAt`
  and `error`, as JSON, gzipped with
  `CompressionStream('gzip')`, base64-encoded, split into parts of at most 8 MiB of base64.
- Documents, `<id>` being `chrome-sa-extension/sftp-survey/<hookId>`:
  - parts `{_id: '<id>/<rev>/<n>', data}` for n = 0, 1, …;
  - one head `{_id: '<id>', version: 1, host, port, complete: {rev, parts, finishedAt} | null,
    progress: {rev, parts, savedAt} | null}`. A head whose `host`/`port` differ from the server's
    (the server was edited to point elsewhere) counts as nothing remembered.
- Save writes the new parts under a new `rev` first, then replaces the head (upsert), then deletes
  the parts the head no longer names; a reader never sees a head whose parts are missing.
- One save at a time per Browser; a save still running when the next call answers is followed by
  one more save with the newest survey, not one per answer.
- Load: `find` the head by `_id`, then its parts by `_id`, join, decode, ungzip, parse. A missing
  part, a bad `version` or a parse error counts as nothing remembered.
- If Data Storage refuses a read or a write, the count still runs and shows; the card's status line
  adds "Not saved: Data Storage refused it." Nothing retries automatically.
- Removing a server (its hook) does not delete its record; this is listed for later.

### The card (see the mockup)

- One layout in every state: header and status line on one line (the status ellipsises, never
  wraps), the totals row (files, folders, total size, levels deep, largest file), files by last
  change, by type. A value not known yet is a static grey block of the value's size; the largest
  file shows only when a count is complete, its place held meanwhile.
- The ages and types sections show while counting, with "≥" on every number.
- Status line copy:
  - first count: `Counting the whole server in the background · <n> folders read · <s> s · you can keep browsing`
  - recount: `Counted <relative> · updating in the background · <n> folders read · <s> s`
  - fresh: `Counted <relative>, in <duration>`
  - plus the existing Stopped, Failed and dropped-folders lines, and the "Not saved" line.
- Loading: a 6 px dot before the status text, fading slowly (`opacity` 0.7 ↔ 0.25 over 2.8 s);
  no spinner, no shimmer, no sliding bar. The bar's slot keeps its 3 px, empty. Reduced motion
  stops the dot.
- The "not counted yet" state is gone: a server always shows the card in its counted layout.

### The table

- The Files, Size and Oldest file columns are always there, with fixed widths (`table-layout:
  fixed`), counted or not.
- A folder row is done (numbers), being read (muted `≥ n`, no spinner), or waiting (static grey
  blocks in all three cells).
- The row Count button goes.

### Sizes (`format.ts` `formatSize`)

`B`, `KB`, `MB`, `GB`, `TB`, base 1024, one decimal above bytes: 480,340.6 MB reads `469.1 GB`.

## Calls made without the owner, to check

- The row Count button and "Count everything below" are removed (the whole-server count covers
  every folder, and the approved mockup has neither).
- A finished count is remembered even when some folders could not be read or were dropped.
- gzip + base64 in 8 MiB parts, with a head document written last; a progress record expires
  after 24 hours.
- The age uses the viewer's clock; the head keeps host and port, and a mismatch is ignored.
- No guard against two viewers counting one server at once; the last save wins.
- With Data Storage refused, every visit counts again (nothing can be remembered).
- A Data Storage refusal is shown once in the status line and not retried.
- "Changed since counting" stays in memory only.

## Left to the builder

- Which existing Data Storage client to reuse (`src/cib/engine.ts`, `src/rdc/sourceStore.ts` and
  `src/rdc/stateStore.ts` all talk to it with the session).
- Whether the remembered record also keeps `ages`/`types` precomputed or recomputes from rows.
- Tests: the store's round trip, parts and head order, a missing part, version and host mismatch,
  refusal, progress resume and expiry, the single-flight save;
  the Browser's three start cases (none, old, young) with a fake clock; that the card and table
  render the same elements in every state; `formatSize` units.
