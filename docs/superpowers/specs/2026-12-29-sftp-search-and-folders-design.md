# SFTP: search below a folder, create folders, delete folders

Date: 2026-12-29. Area: SFTP (`src/sftp/`). Mockups: `2026-12-29-sftp-search-and-folders-mockup.html`
(every state) and `2026-12-29-sftp-search-scope-mockup.html` (the scope switch; option A was
chosen and replaces states 1 and 2 of the first mockup where they differ).

## Why

The app shows one folder at a time. To find where a file landed, a user opens folders one by
one, and "Filter by name" only filters the open folder. The app also cannot create a folder or
delete one: the helper's ops are `list`, `download`, `upload`, `delete` (a file) and `rename`.

## Goals

- Find files and folders by part of their name in the open folder and every folder below it.
- Create a folder in the open folder.
- Delete a folder with everything in it, as macOS does, after an "Are you sure" that says
  exactly what will be deleted.

## Non-goals

- Bulk operations (selecting several files): deferred by the owner.
- Search by content, date or size. Search matches names only.
- A trash or undo. The server keeps no copy; the dialog says so.
- A typed confirmation ("type the folder name") for large deletes. Left out; the owner was told
  and did not ask for it.

## Anti-goals

- A delete whose confirmation is vague ("Confirm", no totals) or whose default button deletes.
- A partial search shown as if it were complete.
- Following symbolic links during a walk: a link loop would never end, and a delete would reach
  outside the folder the user chose.

## Constraints

- Rossum stops waiting for the helper after `timeout_s`, 30 s. Every new op works to a budget of
  about 20 s and returns what it did plus what is left, so the Console can continue in a new call.
- A Lambda answer is capped near 6 MB, so answers are bounded by count (see each op).
- One call is one SSH session. The helper already keeps up to 64 READDIR requests in flight with
  `_listdir_many`; the walks use it level by level.
- Changing `HELPER_CODE` makes every saved helper stale; `Browser.tsx` already PATCHes a stale
  helper before its next call. Nothing else is needed for the rollout.
- The `.<name>.part` files of an interrupted upload are hidden in listings and stay hidden in
  search results.
- The Python is not covered by the test suite (no test runs it). It is verified against a real
  server, as the large-folder work was.

## Approaches

Three ways to do the walks were considered:

- **New ops in the helper that walk on the server (chosen).** One call reads many folders with
  64 requests in flight and stops on a time budget. Few calls, small requests.
- **Walk from the Console with repeated `list` calls.** One call per folder level, each a new SSH
  session with its sign-in. Several times slower, and the Console would have to hold the tree.
- **Delete from the Console by sending one `delete` op per file.** Thousands of paths go back and
  forth, and the Console needs the whole tree first. A single recursive delete in one call was
  also rejected: a large tree does not finish in 30 s.

For the scope switch, two placements were mocked. **A, the switch joined to the left of the
field in the toolbar**, was chosen by the owner over a bar under the field, because the scope
reads as part of the query and is visible before typing.

## Design

### Helper ops (`helperCode.ts`, `api.ts` `Op`)

All paths are relative to the sign-in folder, as today. A walk reads entries with READDIR
attributes, which describe the link itself, so a symbolic link is never a folder and is never
entered.

- **`find`** `{op: 'find', paths: string[], query: string}`. Walks breadth-first from `paths`,
  matching `query` as a case-insensitive substring of each name (files and folders).
  Answer: `{matches: [{path, name, size, mtime, dir}], unreached: string[], folders: number,
  names: number}`. It stops when the budget runs out, returning the folders not yet read as
  `unreached`, or at 2,000 matches (`truncated: true`). A folder that cannot be read is skipped
  and counted in `skipped`.
- **`mkdir`** `{op: 'mkdir', path}`. Creates one folder. The Console sends it with a `list` of the
  open folder in the same call.
- **`count`** `{op: 'count', path}`. Walks the folder. Answer: `{files, folders, bytes, depth,
  complete, top: [{name, dir, files, size}]}`, where `top` is the folder's first 5 direct
  entries (folders first, by name) with each subfolder's file count. When the budget runs out,
  `complete: false` and the totals are a lower bound.
- **`rmtree`** `{op: 'rmtree', path}`. Deletes while it walks, depth first: it lists a folder,
  removes its files, goes into each subfolder, and removes each folder once it is empty, the
  chosen folder last. It stops when the budget runs out. The next call starts again from the top,
  and since everything removed is gone, it only reads what is left; files that arrived after the
  count are deleted too. A symbolic link is removed as a link. Answer: `{deleted, done}`, where
  `deleted` counts this call only (the Console adds them up). (Builder check, my call: a walk
  first and delete after would never delete anything in a tree that takes longer than the budget
  to walk.)

### Search (`Browser.tsx`)

- The filter field becomes a joined control: a two-button switch, "This folder" and
  "+ Subfolders", on the left of the field. The tooltips name the folder (`/in/ap` and every
  folder below it). The scope is kept for the visit; it starts at "This folder".
- "This folder" works exactly as the filter does today: instant, no call.
- "+ Subfolders": typing does not search. Enter runs `find` from the open folder. While it runs,
  the existing busy card shows "Searching /in/ap" with the elapsed seconds and Cancel.
- Results replace the listing. The table gains a Folder column (the path relative to the open
  folder, `.` for the folder itself); a click on it opens that folder. A click on a file row opens
  the preview, a click on a folder row opens the folder. Files keep Download and Delete. Folder
  rows in results have no Delete (my call): delete a folder from its parent's listing, where the
  view needs no updating beyond the usual refresh. The
  matched part of each name is highlighted. Sorting works as in a listing.
- An info strip says "N files match "q" in /in/ap and its F subfolders (names, seconds)".
- If `unreached` is not empty, a warning strip says the search is incomplete and offers
  "Search the N folders", which runs `find` on them and appends the matches. With
  `truncated`, the strip says "Showing the first 2,000 matches. Refine the search."
- While results are shown, New folder and Upload are disabled. Clearing the field (× or an empty
  text), switching to "This folder" or opening another folder ends the results view and shows
  the folder listing again. If the text is edited but not empty, the old results stay and the
  strip says "Press Enter to search again".

### New folder

- A "New folder" button sits before Upload. It adds a row at the top of the listing with a name
  input, "untitled folder" selected, and an Enter / Esc hint.
- Enter creates; Esc or a click outside the row cancels. Before any call, the row refuses an
  empty name, `.`, `..`, a name with `/`, and a name already in the folder, with a message in the
  row. A server error appears in the same place.
- After creating, the listing refreshes in the same call and the new folder is highlighted.

### Delete folder

- Folder rows get a Delete action, shown on hover and focus like the file actions, with
  `aria-label="Delete folder <name>"`.
- The click opens the dialog at once with "Counting what is inside /path…" and the danger button
  disabled, and runs `count`. Cancel or Esc closes it and ignores the answer.
- Then the dialog (an `alertdialog`, title `Delete folder "<name>"?`) says: "Are you sure? This
  deletes /path from <host>, with everything inside it. The server keeps no copy, and this cannot
  be undone." Below it, the totals in a danger-tinted box (files with their size, folders and
  depth) and the `top` entries with "and N more items". With `complete: false`, the totals read
  "at least". An empty folder gets one sentence and no totals.
- Cancel has the focus. The danger button says "Delete folder and N items" (N = files + folders),
  or "Delete folder" for an empty one.
- On confirm, the Console repeats `rmtree` until `done`. The busy card shows "Deleting <name>",
  a bar of `deleted` against the counted total (capped at full), the elapsed seconds and Stop.
  Stop ends the run after the call in flight. A call that answers `deleted: 0` and `done: false`
  ends the run with an error, so the loop cannot repeat for ever. Each call is followed by a refresh of the open
  folder, so the list matches the server.
- The toolbar note says "Deleted <name> and N items" or, after Stop or an error, "Stopped. Some
  items are still in <name>." with the error if any.

## Left to the builder

- The exact budget (about 20 s) and whether `count` and `find` share a walker.
- How `top` is chosen when the folder has only files.
- Cache invalidation: the cached listings of the deleted folder and of every folder under it are
  dropped; how to do that in `cache` is the builder's call.
- Test shape: the pure parts (name validation, the results table, the dialog's wording from a
  `count` answer, the `rmtree` loop and Stop) go in `tests/sftp-pure.test.ts` and
  `tests/sftp-app.test.tsx` with a mocked `invoke`.
