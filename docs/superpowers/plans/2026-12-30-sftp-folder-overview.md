# SFTP Folder Overview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On request, count everything below an SFTP folder (files, folders, bytes, depth, largest
file, ages, types) over as many helper calls as it takes, and show it in a card and in the file
table.

**Architecture:** A new helper op `survey` returns one row per folder read (its DIRECT files) plus
the folders left. A pure module `src/sftp/survey.ts` merges answers and rolls rows up for any
folder. `Browser.tsx` runs the call loop beside the user's own calls; a new `Overview.tsx` draws
the card; the table gains Files and Oldest file columns.

**Tech Stack:** Preact + TypeScript, CSS Modules, Vitest + jsdom, the Python 3.12 helper string in
`helperCode.ts` (paramiko).

**Spec:** `docs/superpowers/specs/2026-12-30-sftp-folder-overview-design.md` (mockup:
`2026-12-30-sftp-folder-overview-mockup.html`). Read both.

## Global Constraints

- Nothing walks until the user clicks Count everything below, a row's Count, Continue or Count again.
- Partial totals carry "≥"; never show an incomplete number without it.
- Surveys live in component memory only: never `chrome.storage.*`, never `sessionStorage`.
- Helper: `BUDGET_S` = 20 s from the call's start; answer kept under about 4 MB; symbolic links
  never walked; `.part` upload files (`_part(name)`) not counted.
- Age buckets: today (mtime ≥ local start of today), 7 days, 30 days, 1 year (now − 7/30/365 d),
  older. Labels exactly: `today`, `7 days`, `30 days`, `1 year`, `older`.
- Types: lowercased text after the last dot when it matches `^[a-z0-9]{1,8}$`, else `""`, shown
  as `other`. The card shows the 4 largest by bytes plus `other`.
- Survey calls run side by side with the user's calls and never touch the shared `busy` /
  `inFlight` state. Only one call at a time PATCHes a stale helper.
- A user call that fails while a survey runs appends: `A count is running on this server. Stop it and try again.`
- Every hand-written class contains a hyphen; new styles go in `*.module.css` (CLAUDE.md, CSS).
- Run `npm run format` then `npm run format:check` (Prettier may need two passes).
- No customer names, hosts or dataset prefixes in fixtures, comments or commits.

## Review Focus

1. Counting the sign-in folder itself (`dir === ''`, sent as `'.'`): the helper's row path is
   `'.'` and its children's paths have no prefix. Rollups must treat `'.'` as `''`.
2. A count still running when the user opens a subfolder of it: that folder's card shows the
   running survey's partial rollup with "≥", not "Not counted yet".
3. A folder the helper could not list (permission denied) deep in the tree: only its ancestors'
   rows show "≥"; sibling subtrees show final numbers.
4. Count again or another row's Count while a survey runs: the first stops after its call in
   flight, and its late answer must not land in the new survey.
5. Leaving the server mid-count (unmount): no further calls, no state update after unmount.

---

### Task 1: The helper's `survey` op

**Files:**
- Modify: `src/sftp/helperCode.ts` (`_walk`, new `_survey`, `_run` dispatch, header comment)
- Modify: `src/sftp/api.ts` (`Op`, `OpResult`)
- Test: `tests/sftp-servers.test.ts`

**Interfaces:**
- Produces (TypeScript, `api.ts`):
  - `Op` gains `| { op: 'survey'; paths: string[]; ages: [number, number, number, number] }`
  - `export type SurveyRow = { path: string; files: number; bytes: number; oldest: number | null; newest: number | null; big: [string, number] | null; ages: [number, number, number, number, number]; types: Record<string, [number, number]> }`
  - `OpResult` gains `rows?: SurveyRow[]`; `unreached`, `unreached_total` are reused; `skipped`
    becomes `skipped?: number | string[]` (a number from `find`, paths from `survey`).
- Produces (Python): `_survey(sftp, paths, ages, deadline)` returning
  `{"rows": [...], "unreached": [...], "unreached_total": n, "skipped": [paths]}`.

- [ ] **Step 1: Write the failing test** in `tests/sftp-servers.test.ts`, beside the existing
  `HELPER_CODE` assertions:

```ts
it('has a survey op that walks to the budget and lists skipped paths', () => {
  expect(HELPER_CODE).toContain('def _survey(sftp, paths, ages, deadline):');
  expect(HELPER_CODE).toContain('if kind == "survey":');
  expect(HELPER_CODE).toMatch(/def _walk\(sftp, roots, deadline, visit, skipped_paths=None\):/);
});
```

- [ ] **Step 2: Run it.** `npx vitest run tests/sftp-servers.test.ts` → FAIL on the new test.

- [ ] **Step 3: Change `_walk`** to take `skipped_paths=None`; where it does `skipped += 1`, also
  append `folder` when the list is given. Return shape unchanged, so `find`, `count` and `rmtree`
  need no edit.

- [ ] **Step 4: Write `_survey`.** It calls `_walk(sftp, list(paths), deadline, visit, skipped)`.
  `visit(folder, level, attrs)` builds one row from the folder's non-directory, non-`_part`
  entries: `files`, `bytes`, `oldest`/`newest` (mtime, `None` when no files), `big`
  (`[name, size]` of the largest, `None` when none), `ages` (bucket by `ages` edges, newest
  bucket first), `types` (`{ext: [files, bytes]}`). It adds `len(folder) + 120 + 24 * len(types)`
  to a running size and returns `True` (stop) once that passes `SURVEY_ANSWER_BYTES = 4_000_000`.
  Then trim `left` (the folders `_walk` returns) so the sum of `len(p) + 4` stays under
  `SURVEY_UNREACHED_BYTES = 1_500_000`, and answer `unreached_total = len(left)` before trimming.
  Add `if kind == "survey": return _survey(sftp, op.get("paths") or ["."], op.get("ages") or [0, 0, 0, 0], deadline)`
  to `_run`, and add `survey` to the header comment's list of walks.

- [ ] **Step 5: Add the TypeScript types** listed under Interfaces to `api.ts`. Run
  `npm run typecheck` → clean (fix any `skipped` reader that assumed a number by narrowing with
  `typeof`, not by a cast).

- [ ] **Step 6: Verify the Python off-suite** (no test runs Python). Write a scratch script
  OUTSIDE the repo (e.g. `/tmp/survey-check/check.py`) that stubs `paramiko`, `exec`s
  `HELPER_CODE` (extract it with `node -e` from a build, or copy the string), replaces
  `_listdir_many` with a fake tree of SFTPAttributes-like objects (`filename`, `st_mode`,
  `st_size`, `st_mtime`), and asserts: a 3-level tree gives one row per folder with direct
  totals; a folder raising `IOError` lands in `skipped`; a `.x.part` file is not counted; an
  `ages` edge splits files into the right buckets; a tiny `SURVEY_ANSWER_BYTES` (patched in the
  globals) leaves the rest in `unreached`. Run with `python3 -I /tmp/survey-check/check.py` →
  all asserts pass.

- [ ] **Step 7: Run** `npx vitest run tests/sftp-servers.test.ts` → PASS. Commit:

```bash
git add src/sftp/helperCode.ts src/sftp/api.ts tests/sftp-servers.test.ts
git commit -m "feat(sftp): helper op that surveys a tree folder by folder"
```

### Task 2: `survey.ts`, merging answers and rolling up

**Files:**
- Create: `src/sftp/survey.ts`
- Test: `tests/sftp-survey.test.ts`

**Interfaces:**
- Consumes: `SurveyRow`, `OpResult` from Task 1.
- Produces:

```ts
export type Survey = {
  root: string;                 // '' for the sign-in folder
  rows: Map<string, SurveyRow>; // keyed by normalised path ('.' -> '')
  frontier: string[];           // folders left to read, normalised
  skipped: string[];
  dropped: number;              // unreached_total - unreached.length, summed
  calls: number;
  ms: number;                   // time spent in calls
  finishedAt: number | null;    // epoch ms when the frontier emptied
  changed: boolean;
  error: string | null;
};
export type TypeTotal = { ext: string; files: number; bytes: number }; // ext '' = other
export type Rollup = {
  files: number; folders: number; bytes: number; depth: number;
  oldest: { mtime: number; folder: string } | null;
  big: { path: string; size: number } | null;
  ages: [number, number, number, number, number];
  types: TypeTotal[];           // the 4 largest by bytes, then one { ext: '' } with the rest
  complete: boolean;
};
export function newSurvey(root: string): Survey;
export function ageEdges(now: Date): [number, number, number, number]; // epoch seconds
export function addAnswer(s: Survey, r: OpResult, ms: number, now: number): Survey; // new object
export function rollup(s: Survey, path: string): Rollup | null; // null: path not under root, or its own row not read and not in frontier
export function inside(root: string, path: string): boolean;    // '' contains everything
export function surveyFor(surveys: Map<string, Survey>, path: string): Survey | null; // deepest root containing path
export function markChanged(surveys: Map<string, Survey>, path: string): Map<string, Survey>;
```

- [ ] **Step 1: Write the failing tests** in `tests/sftp-survey.test.ts` (build rows with a local
  `row(path, files, bytes, extra?)` helper):
  - `ageEdges(new Date(2026, 11, 30, 15, 0))` → `[startOfDay/1000, now/1000 - 7*86400, - 30*86400, - 365*86400]`.
  - `addAnswer` stores the helper's root row `'.'` under `''` (names below the root come bare,
    e.g. `'a'`), and takes `frontier` from `unreached`.
  - `rollup(s, '')` over rows `''`(2 files), `a`(3), `a/b`(4), `c`(0) → files 9, folders 3,
    depth 2, `complete: true`.
  - `rollup(s, 'a')` → files 7, folders 1, depth 1.
  - with `a/b` in `skipped`: `rollup('a').complete === false`, `rollup('c').complete === true`,
    `rollup('').complete === false`.
  - with `a/b/c` in `frontier`: `rollup('a').folders` counts it, `complete === false`.
  - `dropped > 0` → every rollup `complete === false`.
  - types: six extensions → five entries, the last `{ ext: '' }` holding the two smallest plus
    any `""` ext; sorted by bytes descending before it.
  - `oldest` picks the smallest mtime and names its folder; `big` joins folder and name (`a/b/x.zip`).
  - `addAnswer` with an empty `unreached` sets `finishedAt` to `now`; `calls` and `ms` add up.
  - `surveyFor` with roots `''` and `a`: `'a/b'` → the `a` survey, `'c'` → the `''` survey.
  - `markChanged(map, 'a/b/f.csv')` marks both `''` and `a`, not a sibling root `c`.

- [ ] **Step 2: Run** `npx vitest run tests/sftp-survey.test.ts` → FAIL (module missing).

- [ ] **Step 3: Implement** `src/sftp/survey.ts`. `rollup` scans `rows` once for keys equal to
  `path` or starting with `path + '/'` (or all keys when `path === ''`); depth is the extra `/`
  count. Use `joinPath` from `format.ts`.

- [ ] **Step 4: Run** the tests → PASS. `npm run typecheck` → clean. Commit:

```bash
git add src/sftp/survey.ts tests/sftp-survey.test.ts
git commit -m "feat(sftp): merge survey answers and total any folder below"
```

### Task 3: Sorting folders by their totals

**Files:**
- Modify: `src/sftp/format.ts` (`SortKey`, `firstSort`, `orderEntries`)
- Test: `tests/sftp-pure.test.ts`

**Interfaces:**
- Produces: `SortKey = 'name' | 'files' | 'size' | 'oldest' | 'mtime'`;
  `export type FolderTotals = (name: string) => { files: number; bytes: number; oldest: number | null } | null;`
  `orderEntries(entries, sort, totals?: FolderTotals)`. `firstSort('files')` and
  `firstSort('oldest')` are `desc: true` and `desc: false` (oldest first).

- [ ] **Step 1: Write failing tests** in `tests/sftp-pure.test.ts`:
  - with `totals`, sort `{key:'size', desc:true}` orders folders by `bytes` descending; a folder
    whose `totals` is `null` comes after every counted folder; files still follow folders, by size.
  - `{key:'files', desc:true}` orders folders by `files`; files keep name order.
  - `{key:'oldest', desc:false}` orders folders by `oldest` ascending, `null` last; files by mtime.
  - without `totals`, every existing assertion still holds (folders A to Z under Size).

- [ ] **Step 2: Run** `npx vitest run tests/sftp-pure.test.ts` → the new tests FAIL.

- [ ] **Step 3: Implement** in `orderEntries`. Unknown folders sort last in both directions.

- [ ] **Step 4: Run** → PASS. Commit:

```bash
git add src/sftp/format.ts tests/sftp-pure.test.ts
git commit -m "feat(sftp): sort folders by counted files, size and oldest file"
```

### Task 4: The overview card

**Files:**
- Create: `src/sftp/components/Overview.tsx`, `src/sftp/components/Overview.module.css`
- Test: `tests/sftp-overview.test.tsx`

**Interfaces:**
- Consumes: `Survey`, `Rollup` (Task 2), `formatSize` (`format.ts`), `ctl` buttons from
  `src/ui/` as `Browser.tsx` imports them.
- Produces: `export default function Overview(props: { name: string; direct: { files: number; bytes: number; folders: number }; survey: Survey | null; rollup: Rollup | null; running: boolean; now: Date; onCount: () => void; onStop: () => void; onContinue: () => void })`

Copy is the spec's and the mockup's. States, decided by props:
- `!survey || !rollup` → one line: `<name>`, `38 files · 412 MB · 6 subfolders directly in this folder`,
  `Below the subfolders: not counted yet`, button `Count everything below`.
- `running` → header `Everything below <name>`, `Counting… <n> folders read · <s> s · call <k>`
  (n = `survey.rows.size`), button `Stop`, totals with "≥", the indeterminate bar.
- finished, `complete` → `Counted <relative> in <s> s (<k> calls)`, `Count again`; totals (files,
  folders, total size, levels deep, largest file with path); `Files by last change` stacked bar
  with the five labels and `· oldest <date> in <folder>`; `By type`.
- finished, not complete, or `survey.error` → the counted layout with "≥" and one line: the error
  text, or `<n> folders not read yet` / `<n> folders could not be read`; `Continue` when the
  frontier is not empty.
- `survey.changed` → `Changed since counting` beside `Count again`.

- [ ] **Step 1: Write failing tests** rendering `<Overview … />` for each state above, asserting the
  exact strings, the "≥" prefix only when not complete, the five age labels, `other` as the last
  type, and that each button calls its handler.
- [ ] **Step 2: Run** `npx vitest run tests/sftp-overview.test.tsx` → FAIL.
- [ ] **Step 3: Implement** the component and its module, matching the mockup's metrics (card shell
  as `Arrivals.module.css` `.strip`; 20px/600 totals; 12px stacked bar; type rows with 6px track).
  Respect `prefers-reduced-motion` for the bar, as `Browser.module.css` does.
- [ ] **Step 4: Run** → PASS. Commit:

```bash
git add src/sftp/components/Overview.tsx src/sftp/components/Overview.module.css tests/sftp-overview.test.tsx
git commit -m "feat(sftp): overview card for a counted folder"
```

### Task 5: Wiring the count into the browser

**Files:**
- Modify: `src/sftp/components/Browser.tsx`, `src/sftp/components/Browser.module.css`
- Test: `tests/sftp-app.test.tsx` (new `describe('counting below a folder')`)

**Interfaces:**
- Consumes: everything above; Browser's existing `invoke` and `now` props.
- Produces: no exports.

Decisions:
- `ready(): Promise<Server>` replaces the inline stale check in `call`; it keeps one shared
  `patching` promise, so concurrent calls PATCH once. The survey loop uses `ready()` and the
  `invoke` prop directly, never `call`/`hold`/`busy`.
- State: `surveys: Map<string, Survey>` (useState), `runningRoot` ref, `surveyId` ref (incremented
  on every start, stop and unmount; an answer whose id is stale is dropped — Review Focus 4, 5).
- `startSurvey(root, resume?: Survey)`: loops `invoke(server, [{op:'survey', paths, ages: ageEdges(now())}])`
  with `paths = resume ? frontier : [root || '.']`, `addAnswer` after each, until the frontier is
  empty, Stop, or an error (set `survey.error`, keep rows).
- Card: rendered above `Arrivals` when no search results are shown, with `surveyFor(surveys, dir)`
  and its `rollup(…, dir)`; `direct` comes from the current `entries`. Count → `startSurvey(dir)`;
  Count again → the same; Continue → `startSurvey(root, survey)`.
- Table: a `Files` column after Name; for a folder row, `rollup(survey, joinPath(dir, name))` gives
  Files, Size with a share bar (bytes over the open folder's rollup bytes, min width 2px when > 0)
  and an `Oldest file` column (shown only when a survey covers `dir`; `formatWhen`-style relative
  age). States: complete → numbers; row read but incomplete → `≥ n` (spinner while running);
  in frontier → `waiting`. Before any survey: muted `<n> items` from `cache.current.get(path)`,
  and a hover `Count` button (stopPropagation) that starts `startSurvey(path)`.
- Header clicks for `files` and `oldest` use `firstSort`; `orderEntries` gets the `FolderTotals`
  built from the rollups.
- After an upload, delete, rename, new folder or delete folder succeeds, `markChanged(surveys, path)`.
- While a survey runs, the error banner appends the one-session hint (Global Constraints).

- [ ] **Step 1: Write failing tests** with a fake `invoke` answering `list` with a fixed root
  listing and `survey` from a queue of answers:
  - nothing calls `survey` until `Count everything below` is clicked.
  - two survey answers (first with `unreached`) → two calls; totals show "≥" after the first and
    none after the second; the second call's `paths` equal the first's `unreached`.
  - the root survey sends `paths: ['.']`; a row `'.'` counts as the root (Review Focus 1).
  - while the second answer is pending, clicking a folder issues a `list` call and the file list
    is not covered by the busy card (no `role="status"` overlay card).
  - opening a subfolder during the count shows its partial rollup, not the not-counted line
    (Review Focus 2).
  - an answer with `skipped: ['a/b']` → row `a` shows `≥`, row `c` shows final numbers (Review Focus 3).
  - Stop → no further survey call after the pending one resolves; Continue resumes from the frontier.
  - Count again during a run: the old run's late answer does not change the new survey's totals
    (Review Focus 4).
  - unmount during a pending survey call, then resolve it → no further call, no error (Review Focus 5).
  - a row's `Count` starts a survey rooted at that folder and does not open it.
  - uploading a file after a finished count shows `Changed since counting`.
  - a failing `list` call during a run shows the one-session hint.
  - two calls starting on a stale helper PATCH it once.
- [ ] **Step 2: Run** `npx vitest run tests/sftp-app.test.tsx` → the new tests FAIL.
- [ ] **Step 3: Implement** the decisions above.
- [ ] **Step 4: Run** `npm test` → PASS (whole suite, including `dead-code` and
  `css-class-collision-boundary`). `npm run typecheck` → clean. Commit:

```bash
git add src/sftp/components/Browser.tsx src/sftp/components/Browser.module.css tests/sftp-app.test.tsx
git commit -m "feat(sftp): count everything below a folder, side by side with browsing"
```

### Task 6: Docs and a real-server check

**Files:**
- Modify: `CLAUDE.md` (the SFTP bullet: the `survey` op, lazy counting, side-by-side calls, the
  one-session hint, memory-only surveys; add the spec to "Where the design detail lives" › SFTP)

- [ ] **Step 1: Update `CLAUDE.md`** as listed, in its style (facts, owner decisions dated 2026-12-30).
- [ ] **Step 2: Gates.** `npm run format && npm run format:check && npm run typecheck && npm test && npm run build` → all pass.
- [ ] **Step 3: Real server.** Load `dist/` unpacked, reload the extension and the Rossum tab, open
  the Console › SFTP on a test server with a tree that needs more than one call (create one with
  a few thousand folders if needed). Check: the helper is PATCHed once; Count fills over several
  calls; browsing works meanwhile; totals match `find <dir> -type f | wc -l` and `du -sb` on the
  server where a shell is available; Stop and Continue; light and dark at 1440×900 against the
  mockup.
- [ ] **Step 4: Commit.**

```bash
git add CLAUDE.md
git commit -m "docs(sftp): the folder overview"
```
