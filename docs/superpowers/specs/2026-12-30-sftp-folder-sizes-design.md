# SFTP: folder sizes on request, in place of the overview

Date: 2026-12-30. A delta on `2026-12-30-sftp-overview-auto-count-design.md`, which it replaces,
and on `2026-12-30-sftp-folder-overview-design.md`. Mockup:
`2026-12-30-sftp-folder-sizes-mockup.html` (three states: not measured, measuring, measured).

## Why

The whole-server count made browsing slow on a large server. Its calls ran side by side with the
user's calls, and the server and Lambda served both. The owner (2026-12-30) dropped the overview
card. The screen should show only the arrivals and the files of the open folder. A folder's size
is the one number from below a folder that matters, and the size must be recursive. File counts
below a folder and the oldest file do not matter.

## Goals

- Browsing is as fast as before the overview: nothing runs unless the user asks.
- A folder row can show the size of everything below it, measured on request.
- One simple line between the arrivals and the file list.

## Non-goals and anti-goals

- No automatic or background count, no whole-server count.
- Nothing is persisted: no Data Storage record, nothing on the device. Measured sizes live for
  the visit (component memory). Owner's open question, settled by the builder: visit only, since
  the owner asked to keep it simple. Saving can come later.
- No file counts below a folder, no oldest-file column, no "N folders inside", no age or type
  breakdowns.

## Approaches

1. **On-request measure that yields to the user (chosen).** Reuse the helper's `survey` op and
   `survey.ts` rollups, run only on a click, one call at a time, waiting while a user call runs.
2. Direct sizes only, from the depth-1 listing. Free, but not recursive, so it does not answer
   the owner's question.
3. A shell `du` over an SSH exec channel. One fast call where allowed, but many SFTP servers are
   sftp-only (chroot, no shell). Needs a fallback anyway, so it adds a path without removing one.

## Design

Layout, top to bottom: toolbar, Arrivals strip (unchanged), the folder line, the file list.

**The folder line** is one row, 24 px high in every state:

- Left: `6 folders · 41 files · 52.3 MB in this folder` from the open folder's listing (direct
  entries only; `title`: "Directly in this folder, not in its subfolders"; owner, 2026-12-30).
- Right, by state:
  - not measured: a button `Measure folder sizes`;
  - measuring: a spinner, `Measuring folder sizes · ≥ <size> so far`, and `Stop`;
  - measured: `Folders: <size> · measured <age> ago`, and `Measure again`;
  - stopped or failed: `Folder sizes stopped|failed · ≥ <size>`, the error as `title`, and
    `Continue`.
  The size is the total of all subfolders of the open folder.

**The table** has Name, Size, Modified, actions. The Files and Oldest file columns go.

- A file row's Size is the file size, as today.
- A folder row's Size, by state:
  - not measured: a `Measure` link, always visible (owner, 2026-12-30);
  - measured: the size and a share bar (share of the open folder's subfolder total);
  - being read: a spinner and `≥ <size>` in muted text;
  - not reached yet: `waiting`, muted.
- Sorting by Size sorts folders by measured size; unmeasured folders sort as 0.

**Measuring.**

- `Measure folder sizes` runs one survey rooted at the open folder. `Measure` on a row runs one
  rooted at that folder. Both use the existing `survey` op and continue from `unreached` call by
  call, as today, with the no-progress stop and Stop keeping the answer in flight.
- One survey call at a time, across the whole Browser. Before each call, the survey waits
  until no user call is in flight (`inFlight` is 0); a user call never waits for a survey. So at
  most one survey session runs beside the user's own.
- Still outside `busy`: no busy card, no "Refreshing…". It shares the stale-helper PATCH.
- Kept surveys are in memory for the visit, one per root. A row's size comes from the deepest
  kept survey that covers it. Opening a measured folder again shows its sizes at once. Starting a
  survey drops kept surveys strictly inside its root.
- A change made through the app marks covering surveys "changed"; the line then says
  `measured … · changed since`. No automatic remeasure.
- Leaving the server drops everything.

**Removed.**

- The Overview card, its component, styles and tests.
- `surveyStore.ts`, its tests, the auto start, and the load from Data Storage. No release ever
  had them, so no org holds their records.
- The Files and Oldest file columns, and their sort keys.
- Exports nothing uses any more, as the dead-code guard requires.

The helper's `survey` op is slimmed to what folder sizes use: each row is `{path, files, bytes}`,
plus `unreached`, `unreached_total` and `skipped`, with the same budgets and answer-size cap; the
ages, types, oldest, newest and largest file are gone, and the request has no `ages`. `count` and
`find` are unchanged. Released helpers have no `survey` op at all, so shipping this changes the
helper code and every saved helper is PATCHed before its next call, as any helper change is.

## Left to the builder

Exact CSS, the share-bar width, copy for errors (reuse today's), and test structure.
