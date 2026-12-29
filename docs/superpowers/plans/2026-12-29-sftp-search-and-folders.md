# SFTP search, New folder, Delete folder: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search by name below the open folder, create a folder, and delete a folder with
everything in it, in the Console's SFTP app.

**Architecture:** Four new helper ops (`find`, `mkdir`, `count`, `rmtree`) in the Python helper
hook, each working to a time budget so one call stays under Rossum's 30 s. Pure TypeScript
modules hold names, wording and the results order; `Browser.tsx` wires them, with a joined
scope switch beside the filter field, an inline new-folder row and a delete dialog that
counts first.

**Tech Stack:** Preact + `@preact/signals`, CSS Modules, Vitest (jsdom), Python 3.12 + paramiko
3.5.1 in the helper hook.

**Spec:** `docs/superpowers/specs/2026-12-29-sftp-search-and-folders-design.md`; mockups beside
it (`…-mockup.html`, and `…-scope-mockup.html` option A for the switch).

## Global Constraints

- Every op's budget is `BUDGET_S = 20` seconds (`time.monotonic()`), under Rossum's 30 s `timeout_s`.
- `find` stops at `MAX_MATCHES = 2000`, answering `truncated: true`.
- `count`'s `top` holds at most 5 direct entries, folders first, then by name.
- A walk never enters a symbolic link (READDIR attributes describe the link; `S_ISDIR` is false).
- `.<name>.part` names are never listed and never matched (the `listed()` rule in `Browser.tsx`).
- Every hand-written class contains a hyphen; new styles go in `Browser.module.css` or a new
  `*.module.css` beside the component. Colours only from existing tokens.
- JSX text: no `\uXXXX` in raw text; use `{'…'}` or the literal character.
- Types are erasable only (`erasableSyntaxOnly`); a stored timer is `ReturnType<typeof setTimeout>`.
- Copy, verbatim from the spec:
  - switch: `This folder` / `+ Subfolders`; tooltips `Only <dir>` / `<dir> and every folder below it`
  - info strip: `N files match "q" in <dir> and its F subfolders (names names, s s).`
  - incomplete: button `Search the N folders`; truncated: `Showing the first 2,000 matches. Refine the search.`
  - stale query: `Press Enter to search again`
  - dialog title `Delete folder "<name>"?`; body `Are you sure? This deletes <path> from <host>, with everything inside it. The server keeps no copy, and this cannot be undone.`
  - empty folder body `Are you sure? This deletes the empty folder <path> from <host>.`
  - counting `Counting what is inside <path>…`; button `Delete folder and N items` / `Delete folder`
  - busy `Deleting <name>`, Stop button `Stop`; notes `Deleted <name> and N items` / `Stopped. Some items are still in <name>.`
- The repo is public: placeholders only (`sftp.example.com`, `acme`, `/in/ap`).

## Review Focus

1. A tree where `rmtree` makes no progress (permission denied on a file): the loop must end
   with the helper's error, not spin. Test in Task 5.
2. Deleting the folder that a cached listing or the preview still shows: cached paths under it
   are dropped and the preview closes. Test in Task 5.
3. A search started, then the user opens another folder before it answers: the late answer
   must not replace the listing. Test in Task 3.
4. A name with spaces, unicode or a leading dot in New folder: accepted; only empty, `.`, `..`,
   `/` and an existing name are refused. Test in Task 2.
5. Cancel or Esc during counting: the answer that arrives later opens nothing and deletes
   nothing. Test in Task 5.

---

### Task 1: Helper ops in Python, and their types

**Files:**
- Modify: `src/sftp/helperCode.ts` (add `import time`, constants, `_walk`, ops in `_run`, header comment)
- Modify: `src/sftp/api.ts:118-134` (`Op`, `OpResult`)
- Scratch (not committed): `/tmp/sftp-helper-check/check.py`

**Interfaces:**
- Produces (TypeScript, `api.ts`):
  ```ts
  export type Match = Entry & { path: string };   // path: relative to the sign-in folder
  export type CountTop = { name: string; dir: boolean; files: number; size: number };
  // added to Op:
  | { op: 'find'; paths: string[]; query: string }
  | { op: 'mkdir'; path: string }
  | { op: 'count'; path: string }
  | { op: 'rmtree'; path: string }
  // added to OpResult (all optional):
  matches?: Match[]; unreached?: string[]; folders?: number; names?: number;
  truncated?: boolean; skipped?: number;
  files?: number; bytes?: number; depth?: number; complete?: boolean; top?: CountTop[];
  deleted?: number; done?: boolean;
  ```
- Produces (Python): `_find(sftp, paths, query, deadline)`, `_count(sftp, path, deadline)`,
  `_rmtree(sftp, path, deadline)`; `deadline = time.monotonic() + BUDGET_S`, set once per op.

- [ ] **Step 1: Write the scratch check**

`check.py` reads `HELPER_CODE` out of `helperCode.ts` (the text between ``String.raw` `` and the
closing backtick), `exec`s it, and drives `_find`, `_count` and `_rmtree` against a real local
folder through a fake `sftp` object whose `remove`, `rmdir`, `mkdir` call `os` and whose
`_listdir_many` is replaced on the exec'd namespace by one built on `os.lstat`/`os.scandir`
returning `paramiko.SFTPAttributes.from_stat(...)` with `filename` set (or the `IOError`).
Build the tree in a temp dir: `a/b/c/x.pdf`, `a/INV_1042.pdf`, `a/.INV_1042.pdf.part`,
`a/link -> /` (symlink), `top.txt`. Assert:
- `_find(sftp, ['.'], 'inv_1042', far)` → one match, `path == 'a/INV_1042.pdf'`; no `.part`; the link is not entered.
- `_find(..., deadline=time.monotonic())` → `unreached == ['.']`, no matches.
- `_count(sftp, 'a', far)` → `files == 4` (`x.pdf`, `INV_1042.pdf`, the `.part` file and the link: a delete removes all four), `folders == 2`, `depth == 2`, `complete` true, `top[0].name == 'b'`.
- `_rmtree(sftp, 'a', far)` → `done` true, `a` gone, and the link target (`/`) untouched.
- `_rmtree` with `deadline` already passed → `done` false, `deleted == 0`, tree intact.

- [ ] **Step 2: Run it to see it fail**

Run: `python3 -I /tmp/sftp-helper-check/check.py`
Expected: FAIL, `NameError: _find`.

- [ ] **Step 3: Implement the ops**

`_walk` is breadth-first by levels, each level one `_listdir_many` call, checking the deadline
between levels; folders not read are returned as the remainder. `_find` and `_count` use it.
`_rmtree` does not: it is depth-first and deletes as it goes, so a re-run only reads what is left:

```python
def _rmtree(sftp, path, deadline):
    deleted = 0
    def clear(folder):  # True when folder is empty and removed
        nonlocal deleted
        [attrs] = _listdir_many(sftp, [folder])
        if isinstance(attrs, Exception):
            raise attrs
        for a in attrs:
            if time.monotonic() > deadline:
                return False
            child = _join(folder, a.filename)
            if stat.S_ISDIR(a.st_mode or 0):
                if not clear(child):
                    return False
            else:
                sftp.remove(child)
                deleted += 1
        sftp.rmdir(folder)
        deleted += 1
        return True
    done = clear(path)
    return {"deleted": deleted, "done": done}
```

`deleted` counts the chosen folder too, so a full run equals `files + folders + 1`; the Console
caps the bar at full. `mkdir` is `sftp.mkdir(path); return {}`. Each match carries `_entry(a)`
plus `path`. The `query` is lower-cased once; a name matches when `query in name.lower()`.
Update the file's header comment to name the four ops and the budget.

- [ ] **Step 4: Run it to see it pass**

Run: `python3 -I /tmp/sftp-helper-check/check.py`
Expected: all assertions pass, exit 0.

- [ ] **Step 5: Add the types and check**

Add the `Op`/`OpResult` members above. Run: `npm run typecheck && npx vitest run tests/sftp-servers.test.ts`
Expected: no errors; the stale-helper tests still pass (they compare against `HELPER_CODE`).

- [ ] **Step 6: Commit**

```bash
git add src/sftp/helperCode.ts src/sftp/api.ts
git commit -m "feat(sftp): helper ops to find, count, create and delete folders"
```

### Task 2: Pure helpers for names, matches and the delete wording

**Files:**
- Create: `src/sftp/folders.ts`
- Test: `tests/sftp-pure.test.ts` (new `describe('folders')` and `describe('search')`)

**Interfaces:**
- Consumes: `Entry` (`arrivals.ts`), `Match`, `OpResult` (`api.ts`), `formatSize` (`format.ts`).
- Produces:
  ```ts
  export function folderNameProblem(name: string, entries: Entry[]): string | null;
  export function matchParts(name: string, query: string): { text: string; hit: boolean }[];
  export function folderOf(match: Match, from: string): string; // '.' for `from` itself
  export function itemCount(c: OpResult): number;               // files + folders
  export function deleteButtonLabel(c: OpResult): string;
  export function countFacts(c: OpResult): { files: string; folders: string } | null; // null = empty
  ```

- [ ] **Step 1: Write the failing tests**

```ts
expect(folderNameProblem('', [])).toBe('Type a name.');
expect(folderNameProblem('.', [])).toBe('"." is not a folder name.');
expect(folderNameProblem('..', [])).toBe('".." is not a folder name.');
expect(folderNameProblem('a/b', [])).toBe('A name cannot contain "/".');
expect(folderNameProblem('archive', [{ name: 'archive', size: 0, mtime: 0, dir: true }]))
  .toBe('A folder named "archive" is already here.');
expect(folderNameProblem('a.csv', [{ name: 'a.csv', size: 1, mtime: 0, dir: false }]))
  .toBe('A file named "a.csv" is already here.');
for (const ok of ['untitled folder', 'Příjem', '.hidden']) expect(folderNameProblem(ok, [])).toBeNull();

expect(matchParts('old_inv_1042.pdf', 'INV_1042')).toEqual([
  { text: 'old_', hit: false }, { text: 'inv_1042', hit: true }, { text: '.pdf', hit: false }]);
expect(matchParts('a.pdf', '')).toEqual([{ text: 'a.pdf', hit: false }]);

const m = (path: string) => ({ name: path.split('/').pop()!, path, size: 0, mtime: 0, dir: false });
expect(folderOf(m('in/ap/x.pdf'), 'in/ap')).toBe('.');
expect(folderOf(m('in/ap/archive/2026-12/x.pdf'), 'in/ap')).toBe('archive/2026-12');
expect(folderOf(m('x.pdf'), '')).toBe('.');

const c = { ok: true, files: 1284, folders: 12, bytes: 432_640_000, depth: 3, complete: true };
expect(itemCount(c)).toBe(1296);
expect(deleteButtonLabel(c)).toBe('Delete folder and 1,296 items');
expect(deleteButtonLabel({ ok: true, files: 0, folders: 0, complete: true })).toBe('Delete folder');
expect(countFacts(c)).toEqual({ files: '1,284 (412.6 MB)', folders: '12, down to 3 levels deep' });
expect(countFacts({ ...c, complete: false })).toEqual({
  files: 'at least 1,284 (412.6 MB)', folders: 'at least 12' });
expect(countFacts({ ok: true, files: 0, folders: 0, complete: true })).toBeNull();
```

Check `formatSize(432_640_000)` in `format.ts` first and use its exact output in the size
string; numbers use `toLocaleString('en-US')`. One folder reads `1 folder`, one file `1 (…)`.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run tests/sftp-pure.test.ts`
Expected: FAIL, cannot resolve `../src/sftp/folders.js`.

- [ ] **Step 3: Implement `src/sftp/folders.ts`** with the signatures above. `matchParts` is
case-insensitive and marks every occurrence.

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run tests/sftp-pure.test.ts && npm run typecheck`
Expected: PASS, no type errors. `tests/dead-code.test.ts` will flag the unused exports until
Task 3–5 use them; run it at the end of Task 5, not here.

- [ ] **Step 5: Commit**

```bash
git add src/sftp/folders.ts tests/sftp-pure.test.ts
git commit -m "feat(sftp): folder names, search matches and delete wording"
```

### Task 3: The scope switch and search results

**Files:**
- Create: `src/sftp/components/SearchField.tsx`, `src/sftp/components/SearchField.module.css`
- Modify: `src/sftp/components/Browser.tsx` (toolbar filter → `SearchField`; results state; table)
- Modify: `src/sftp/components/Browser.module.css` (`.where`, `.hit`, strips)
- Test: `tests/sftp-app.test.tsx` (new `describe('searching')`)

**Interfaces:**
- Consumes: `matchParts`, `folderOf` (Task 2); `Op` `find`, `OpResult.matches/unreached/folders/names/truncated` (Task 1).
- Produces:
  ```ts
  export type Scope = 'here' | 'below';
  export default function SearchField(props: {
    value: string; onInput: (v: string) => void; onClear: () => void;
    scope: Scope; onScope: (s: Scope) => void; dir: string; onSubmit: () => void;
  }): JSX.Element;
  ```
  In `Browser.tsx`: `type Results = { query: string; from: string; matches: Match[];
  unreached: string[]; folders: number; names: number; seconds: number; truncated: boolean }`
  held in `useState<Results | null>(null)`.

`SearchField` is two `aria-pressed` buttons in a `role="group"` (`aria-label="Where to search"`)
joined to the left of the existing `FilterInput` (passes `onKeyDown` for Enter), as in mockup A.
In `Browser.tsx`: with `scope === 'here'` the filter works as today. With `'below'`, Enter runs
`call([{ op: 'find', paths: [dir || '.'], query }], `Searching ${dir || server.host}`)`, guarded
by `wanted.current` like `load` so a late answer for a folder the user left is dropped.
Results render instead of the listing with a Folder column (button, opens `joinPath(from, folderOf)`);
rows sort with `orderEntries`. `show()` for a new path, `onClear`, an empty value or switching to
`'here'` sets results to `null`. "Search the N folders" runs `find` on `unreached` and appends.
New folder and Upload are `disabled` while results are shown.

- [ ] **Step 1: Write the failing tests**

```ts
it('searches below the folder on Enter and lists matches with their folder', …
  // invoke answers list for '.', then for find: { ok: true, matches: [
  //   { name: 'INV_1042.pdf', path: 'INV_1042.pdf', … }, { name: 'INV_1042.xml', path: 'failed/INV_1042.xml', … }],
  //   unreached: [], folders: 3, names: 40 }
  // click '+ Subfolders', type 'inv_1042', press Enter
  expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'find', paths: ['.'], query: 'inv_1042' }]);
  expect(el.textContent).toContain('2 files match "inv_1042" in sftp.example.com and its 3 subfolders');
  expect(button(el, 'failed')).toBeTruthy();          // Folder column
  expect(el.querySelectorAll('mark').length).toBe(2); // highlighted parts
  expect(button(el, 'Upload').disabled).toBe(true);
it('does not search on typing, and keeps "This folder" instant', …
  // scope 'here': type text → invoke not called again; scope 'below': type → not called until Enter
it('offers to search the folders a call did not reach, and appends the matches', …
  // first find → unreached: ['archive'] → strip has 'Search the 1 folders'; click →
  expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'find', paths: ['archive'], query: 'inv' }]);
it('says when the text changed after a search, and leaves results on clear', …
  // edit text → 'Press Enter to search again'; click ×  → folder listing back, no Folder column
it('drops a late search answer after the user opened another folder', … // Review Focus 3
  // find answer resolved via a deferred promise after clicking a folder row → listing of that folder stays
```

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run tests/sftp-app.test.tsx -t searching`
Expected: FAIL, `+ Subfolders` button not found.

- [ ] **Step 3: Implement `SearchField` and the results view** as described above. The
highlight is `<mark class={styles.hit}>`. The switch buttons carry the tooltips from Global
Constraints.

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run tests/sftp-app.test.tsx && npm run typecheck`
Expected: PASS, including every existing browsing test.

- [ ] **Step 5: Commit**

```bash
git add src/sftp/components tests/sftp-app.test.tsx
git commit -m "feat(sftp): search by name below the open folder"
```

### Task 4: New folder

**Files:**
- Modify: `src/sftp/components/Browser.tsx`, `src/sftp/components/Browser.module.css`
- Test: `tests/sftp-app.test.tsx` (new `describe('new folder')`)

**Interfaces:**
- Consumes: `folderNameProblem` (Task 2), `Op` `mkdir` (Task 1).

State `creating: { name: string; problem: string | null } | null`. "New folder" (before Upload,
folder-plus icon) sets it to `{ name: 'untitled folder', problem: null }` and the row's input is
focused with its text selected. Enter: `folderNameProblem` → shown in the row, or
`load(dir, [{ op: 'mkdir', path: joinPath(dir, name) }], `Created ${name}`, `Creating ${name}`)`,
then highlight the new row (`selected`-style class, not the preview). An `ok: false` mkdir
result shows its error in the row and keeps the row. Esc or blur cancels.

- [ ] **Step 1: Write the failing tests**

```ts
it('creates a folder from the inline row and lists the folder again', …
  // click 'New folder' → input value 'untitled folder', document.activeElement is that input
  // set value 'reports', Enter →
  expect(invoke.mock.calls.at(-1)![1]).toEqual([
    { op: 'mkdir', path: 'reports' }, { op: 'list', path: '.', depth: 1 }]);
  expect(el.textContent).toContain('Created reports');
it('refuses an existing name in the row without a call', …
  // listing has folder 'archive'; type 'archive', Enter →
  expect(el.textContent).toContain('A folder named "archive" is already here.');
  expect(invoke).toHaveBeenCalledTimes(1);
it('cancels on Escape', … // row gone, no call
it('shows the server error in the row', … // mkdir result { ok: false, error: 'Permission denied' }
```

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run tests/sftp-app.test.tsx -t "new folder"`
Expected: FAIL, `New folder` button not found.

- [ ] **Step 3: Implement** as described.

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run tests/sftp-app.test.tsx && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sftp/components tests/sftp-app.test.tsx
git commit -m "feat(sftp): create a folder"
```

### Task 5: Delete folder

**Files:**
- Modify: `src/ui/Modal.tsx` (`ModalContent.role?: 'dialog' | 'alertdialog'`, default `'dialog'`, used at line ~375)
- Create: `src/sftp/components/DeleteFolder.tsx`, `src/sftp/components/DeleteFolder.module.css`
- Modify: `src/sftp/components/Browser.tsx` (folder row action, `rmtree` loop, cache, note)
- Test: `tests/sftp-app.test.tsx` (new `describe('deleting a folder')`)

**Interfaces:**
- Consumes: `itemCount`, `deleteButtonLabel`, `countFacts` (Task 2); ops `count`, `rmtree` and `OpResult` count fields (Task 1).
- Produces:
  ```ts
  // Opens the dialog at once, runs `count`, resolves the count on confirm, null on Cancel/Esc/×.
  export function confirmFolderDelete(opts: {
    path: string; name: string; host: string; count: () => Promise<OpResult>;
  }): Promise<OpResult | null>;
  ```

The dialog body renders from a local signal: counting (`ModalLoading`, danger button
`disabled`), then the message, the facts box (danger tint) and the `top` list with
`and N more items` (N = `itemCount − top.length`), or the empty-folder sentence. Cancel gets
initial focus. A `count` error shows in the dialog with only Cancel. An answer after the modal
closed does nothing. `role: 'alertdialog'`.

In `Browser.tsx`: folder rows get the Delete icon button (`aria-label="Delete folder <name>"`),
not in results. On confirm, inside `hold`: loop `call([{ op: 'rmtree', path }, { op: 'list', path: dir || '.', depth: 1 }], label)`,
showing each call's listing as `load` does (the spec's refresh after every call), until
`done`, with `transferring('Deleting <name>', sum, itemCount + 1)` (bar capped at full), Stop =
the existing cancel (`cancelRef`) relabelled `Stop` for this run, checked between calls. End the
loop on `ok: false` (its error) or on `deleted === 0 && !done` (error `Nothing more could be
deleted in <name>.`). Then drop every `cache` key equal to `path` or starting with `path + '/'`,
and close the preview if it is inside; set the note from Global Constraints.

- [ ] **Step 1: Write the failing tests**

```ts
it('counts, asks with the totals, and deletes in calls until done', …
  // count → { ok: true, files: 3, folders: 1, bytes: 30, depth: 2, complete: true,
  //           top: [{ name: 'b', dir: true, files: 1, size: 10 }, …] }
  // rmtree → first { ok: true, deleted: 2, done: false }, then { ok: true, deleted: 3, done: true }
  // hover row 'archive', click 'Delete folder archive'
  expect(document.querySelector('[role="alertdialog"]')).toBeTruthy();
  expect(document.body.textContent).toContain(
    'Are you sure? This deletes archive from sftp.example.com, with everything inside it.');
  expect(document.activeElement?.textContent).toBe('Cancel');
  await act(async () => button(document.body, 'Delete folder and 4 items').click());
  expect(invoke.mock.calls.filter(([, ops]) => ops[0].op === 'rmtree')).toHaveLength(2);
  expect(el.textContent).toContain('Deleted archive and 4 items');
it('asks with one sentence for an empty folder', … // button 'Delete folder'
it('deletes nothing when Cancel is pressed while counting', … // Review Focus 5
  // count resolves after Cancel → no rmtree call, no dialog open
it('stops after the call in flight when Stop is pressed', …
  // → 'Stopped. Some items are still in archive.'; one rmtree call
it('ends with an error when a call deletes nothing', … // Review Focus 1
  // rmtree → { ok: true, deleted: 0, done: false } → error banner 'Nothing more could be deleted in archive.'
it('forgets the cached listings under the deleted folder', … // Review Focus 2
  // open archive/b (cached), go up, delete archive → re-open path triggers a non-quiet call
```

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run tests/sftp-app.test.tsx -t "deleting a folder"`
Expected: FAIL, no `Delete folder archive` button.

- [ ] **Step 3: Implement** `role` in `Modal.tsx`, `DeleteFolder.tsx`, and the Browser wiring.

- [ ] **Step 4: Run the full gates**

Run: `npm run typecheck && npm test && npm run format:check && npm run build`
Expected: all pass (dead-code guard included; run `npm run format` twice if `format:check`
still fails after one pass).

- [ ] **Step 5: Commit**

```bash
git add src/ui/Modal.tsx src/sftp/components tests/sftp-app.test.tsx
git commit -m "feat(sftp): delete a folder with everything in it"
```

### Task 6: Docs and a live check

**Files:**
- Modify: `CLAUDE.md` (SFTP paragraph: the four ops, the 20 s budget, search, New folder, Delete folder; and the SFTP line under "Where the design detail lives")

- [ ] **Step 1: Update `CLAUDE.md`** with one or two sentences per item, in its existing style.

- [ ] **Step 2: Live check** (the owner, in a test org on a test server): load `dist/` unpacked,
reload the extension and the tab, open a server, and check: the helper is patched once; a
search below a large folder answers or reports unreached folders; New folder creates; Delete
folder on a tree of a few hundred files counts, asks and finishes in several calls; Stop leaves
a smaller tree.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md docs/superpowers
git commit -m "docs(sftp): search and folder operations"
```
