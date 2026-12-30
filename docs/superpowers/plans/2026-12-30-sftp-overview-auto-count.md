# SFTP Overview Auto-Count Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Count the whole SFTP server by itself in the background, remember the count (and a count
in progress) in the org's Data Storage, keep the page still while numbers arrive, and show sizes
in GB/TB.

**Architecture:** A new `src/sftp/surveyStore.ts` saves and loads a server's survey record (a head
plus gzip+base64 parts) through rdc's `dataStorageFor`. `Browser.tsx` drops per-folder counts for
one whole-server survey, started from the remembered record's state, saved after every call.
`Overview.tsx` gets one fixed layout for every state.

**Tech Stack:** Preact + TypeScript, CSS Modules, Vitest + jsdom, `CompressionStream`/`DecompressionStream`.

**Spec:** `docs/superpowers/specs/2026-12-30-sftp-overview-auto-count-design.md` (mockup
`2026-12-30-sftp-overview-auto-count-mockup.html`, v2), a delta on
`docs/superpowers/specs/2026-12-30-sftp-folder-overview-design.md`. Read both specs.

## Global Constraints

- One survey per visit, always rooted at `''` (the whole server). No row Count button, no
  "Count everything below".
- Start rule on open: progress younger than 24 h → continue it; else no complete or complete older
  than 24 h → show complete (if any) and start; else show complete only. Ages by the viewer's
  `now()`; 24 h = `24 * 3600 * 1000` ms.
- Collection `${HIDDEN_PREFIX}sftp_surveys`; record id `chrome-sa-extension/sftp-survey/<hookId>`;
  parts `<id>/<rev>/<n>`; parts at most `8 * 1024 * 1024` characters of base64; head
  `{_id, version: 1, host, port, complete: {rev, parts, finishedAt} | null, progress: {rev, parts, savedAt} | null}`.
- Save order: parts, then head (upsert), then delete parts the head no longer names.
- Survey calls still run side by side with user calls, outside `busy`/`inFlight`.
- The card and table render the same elements in every state; only text and placeholders change.
- Only animation: a 6 px dot, opacity 0.7 ↔ 0.25 over 2.8 s, stopped under reduced motion.
- Status copy exactly: `Counting the whole server in the background · <n> folders read · <s> s · you can keep browsing`;
  `Counted <relative> · updating in the background · <n> folders read · <s> s`; `Counted <relative>, in <duration>`;
  `Not saved: Data Storage refused it.`
- Folder names never reach `chrome.storage.*` or `sessionStorage`.
- Every hand-written class contains a hyphen; CSS Modules only; `npm run format` then
  `npm run format:check` (two passes may be needed).
- Commits on master: subject, at most 3 lines of why, blank line,
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. A server edited to another host: a head with other `host`/`port` is ignored and a count starts.
2. A refresh in the middle of a first count: the next open continues from the saved frontier, not
   from scratch, and shows the saved partial numbers at once.
3. A recount that is stopped: the remembered complete numbers stay on screen (no "≥"), and the
   stopped progress is what the next visit continues.
4. Data Storage answering 403 on load and on save: the count still runs and shows; the
   "Not saved" line appears once; no retry loop.
5. Answers arriving faster than saves finish: saves never overlap, and the last answer is the
   last thing saved.

---

### Task 1: Sizes in GB and TB

**Files:** Modify `src/sftp/format.ts` (`formatSize`); Test `tests/sftp-pure.test.ts`.

- [ ] **Step 1: Failing tests:** `formatSize(480340.6 * 1024 * 1024)` → `'469.1 GB'`;
  `formatSize(1024 ** 3)` → `'1.0 GB'`; `formatSize(2.5 * 1024 ** 4)` → `'2.5 TB'`;
  `formatSize(1023)` → `'1023 B'`; existing KB/MB assertions unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/sftp-pure.test.ts` → FAIL.
- [ ] **Step 3: Implement**, base 1024, one decimal above bytes, TB the largest unit.
- [ ] **Step 4: Run** → PASS; commit `fix(sftp): show sizes in GB and TB`.

### Task 2: The survey store

**Files:** Create `src/sftp/surveyStore.ts`; Test `tests/sftp-survey-store.test.ts`.

**Interfaces:**
- Consumes: `Survey` (`src/sftp/survey.ts`), `DataStorage` and `dataStorageFor(domain, token, collection)`
  from `src/rdc/sourceStore.ts`, `HIDDEN_PREFIX`.
- Produces:

```ts
export const SURVEY_COLLECTION: string; // `${HIDDEN_PREFIX}sftp_surveys`
export const STALE_MS = 24 * 3600 * 1000;
export type Remembered = { complete: Survey | null; progress: Survey | null; progressSavedAt: number | null };
export async function encodeSurvey(s: Survey): Promise<string[]>;      // gzip+base64, split in parts
export async function decodeSurvey(parts: string[], root: string): Promise<Survey>;
export async function loadSurveys(ds: DataStorage, hookId: number, host: string, port: number): Promise<Remembered>;
export async function saveSurvey(ds: DataStorage, hookId: number, host: string, port: number,
  slot: 'complete' | 'progress', s: Survey | null, now: number): Promise<void>; // null clears the slot
export function startPlan(r: Remembered, now: number): { show: Survey | null; run: 'continue' | 'start' | 'none' };
export function savingQueue(save: (s: Survey) => Promise<void>): { push(s: Survey): void; idle(): Promise<void> };
```

Decisions:
- A decoded survey keeps `rows`, `frontier`, `skipped`, `dropped`, `calls`, `ms`, `finishedAt`,
  `error`; `changed` is always `false` on load.
- `loadSurveys` returns all-null for: no head, `version !== 1`, other host/port, a missing part, a
  decode error. It THROWS when `ds` throws (the caller shows "Not saved").
- `saveSurvey` reads the head first so it keeps the other slot, writes the parts with
  `insert` (one document each), then `replace_one` with `upsert: true` on the head, then
  `delete_many` of the replaced slot's old `_id`s.
- `startPlan`: progress with `now - progressSavedAt < STALE_MS` → `{show: progress, run: 'continue'}`;
  else complete with `now - finishedAt < STALE_MS` → `{show: complete, run: 'none'}`;
  else `{show: complete, run: 'start'}`.
- `savingQueue` runs one save at a time; pushes during a save collapse into one more save of the
  newest survey; `idle()` resolves when nothing is pending.

- [ ] **Step 1: Failing tests** with an in-memory fake `DataStorage` (a `Map` of documents handling
  `find` by `_id` / `_id: {$in}`, `insert`, `replace_one` with upsert, `delete_many`):
  round trip of a survey with 3 rows; a survey whose base64 passes one part (patch the part size
  through a small exported constant or a parameter) gives 2 parts and still round-trips; saving
  `progress` keeps an existing `complete`; old parts are deleted after the head is replaced, and the
  head is written after the parts (record the op order); a missing part, `version: 2` and another
  host each load as all-null; `ds` throwing on `find` makes `loadSurveys` reject; `startPlan` for
  each of its three cases at the 24 h boundary; `savingQueue` with a slow save and three pushes
  saves twice, the second with the third push's survey.
- [ ] **Step 2: Run** `npx vitest run tests/sftp-survey-store.test.ts` → FAIL. If jsdom lacks
  `CompressionStream`, the tests import it from `node:stream/web` into `globalThis` in the test
  file only; never in `src/`.
- [ ] **Step 3: Implement.** Base64 via the existing `bytesToBase64` in `src/sftp/preview.ts` if it
  fits, else a local helper.
- [ ] **Step 4: Run** → PASS; `npm run typecheck`. `tests/dead-code.test.ts` will flag the module
  until Task 4 imports it; that is expected. Commit `feat(sftp): remember a server's count in Data Storage`.

### Task 3: One layout for the card

**Files:** Modify `src/sftp/components/Overview.tsx`, `Overview.module.css`; Test `tests/sftp-overview.test.tsx`.

**Interfaces:**
- Produces new props (replacing `direct`, `survey`, `onCount`):

```ts
type Props = {
  name: string;                 // open folder's name, '' at the root
  host: string;                 // shown when name is ''
  shown: Survey | null;         // where the numbers come from (remembered or running)
  rollup: Rollup | null;        // of `shown` for the open folder
  running: Survey | null;       // the survey being counted, if any
  elapsed?: number;             // seconds of the running count
  saveError: boolean;
  now: Date;
  onCountAgain: () => void; onStop: () => void; onContinue: () => void;
};
```

Decisions:
- Title: `Everything below <name>`, or `Everything on <host>` at the root.
- Status: running and `shown === running` → first-count copy; running and `shown !== running` →
  recount copy (relative from `shown.finishedAt`); not running → `Counted <relative>, in <duration>`
  (duration as `2 min 10 s` / `41 s`), or the existing Stopped / Failed text. `<n>` is
  `running.rows.size`. `saveError` appends ` · Not saved: Data Storage refused it.`
- Numbers carry "≥" exactly when `!rollup.complete` or `shown === running`.
- `rollup === null` (nothing counted yet): every value is a placeholder block of fixed width; the
  ages bar and the type rows show placeholders of the same height. Largest file shows only when
  complete; else a placeholder with the label `largest file · when the count ends`.
- Ages and types render while running.
- Remove the "not counted yet" one-liner, the spinner and the sliding bar; keep the 3 px slot.
- The header never wraps (`white-space: nowrap`; the status ellipsises).

- [ ] **Step 1: Failing tests:** for `shown: null`, a running first count, a recount with a
  remembered complete survey, a fresh complete one, a stopped one: the same set of
  `[data-ov]` hooks (title, status, five stats, ages, types) renders in every case; the exact status
  copy above; "≥" only in the cases named; ages and types present while running; `Not saved` text
  with `saveError`; no element with a spinner class; buttons call their handlers (Stop while
  running, Count again otherwise, Continue when a stopped survey has a frontier).
- [ ] **Step 2: Run** `npx vitest run tests/sftp-overview.test.tsx` → FAIL.
- [ ] **Step 3: Implement**, matching the mockup's metrics and the quiet dot.
- [ ] **Step 4: Run** → PASS (Browser.tsx may not type-check until Task 4: update its `<Overview>`
  call minimally to the new props so `npm run typecheck` passes). Commit
  `feat(sftp): one still layout for the overview card`.

### Task 4: Count the whole server by itself

**Files:** Modify `src/sftp/components/Browser.tsx`, `Browser.module.css`, `src/sftp/survey.ts`
(remove what becomes unused); Test `tests/sftp-app.test.tsx`, `tests/sftp-survey.test.ts`.

**Interfaces:**
- Consumes Task 2 (`loadSurveys`, `saveSurvey`, `startPlan`, `savingQueue`, `SURVEY_COLLECTION`)
  and Task 3's props. Browser gets an optional prop `dataStorage?: DataStorage` (tests inject a fake;
  default `dataStorageFor(domain.value, token.value, SURVEY_COLLECTION)`).

Decisions:
- State: `remembered: Survey | null` (complete) and `running: Survey | null`, replacing the
  `surveys` map (`running` also holds a stopped or failed survey until the next start). Rollups and
  row totals come from `shown = remembered ?? running`: a recount displays `remembered` until it
  completes, a first count displays itself.
- On mount: `loadSurveys`, then `startPlan`; `continue` resumes the progress survey; `start` runs a
  new `newSurvey('')`. A load that throws sets `saveError` and starts a count.
- After every answer: `savingQueue.push(next)` into the `progress` slot. On completion: save
  `complete`, then clear `progress`, then set `remembered = running`, `running = null`. A save that
  throws sets `saveError` (once) and stops further saves this visit.
- Stop leaves `progress` saved; Count again starts a new `newSurvey('')` (clearing nothing until it
  completes).
- Table: Files, Size, Oldest file always present with fixed widths (`table-layout: fixed`); folder
  rows: done → numbers; being read → muted `≥ n`; waiting or nothing counted → static placeholder
  blocks. Remove the row Count button and its styles.
- Keep: side-by-side calls, `ready()`, the one-session hint, no-progress stop, change marking
  (`markChanged` on the running and remembered survey; in memory only).
- Remove exports of `survey.ts` that no code uses any more (e.g. `surveyFor` if unused), with their
  tests; `npm test` must be fully green (dead-code included).

- [ ] **Step 1: Failing tests** (fake `invoke`, fake `dataStorage`, fixed `now`):
  - no record → a `survey` call starts without any click, `paths: ['.']`;
  - complete record 2 h old → no `survey` call; its numbers show without "≥";
  - complete record 30 h old → numbers show and a recount starts; while it runs the numbers stay
    the remembered ones; after it completes the new ones show; the store saved `complete`, then
    cleared `progress`;
  - progress record 1 h old → the first `survey` call's `paths` equal its frontier (Review Focus 2);
  - head for another host → count starts (Review Focus 1);
  - recount stopped → remembered numbers stay, without "≥" (Review Focus 3);
  - `dataStorage` rejecting with 403 on find and insert → count runs, `Not saved` shows once, no
    further store calls after the first refusal (Review Focus 4);
  - three answers while a slow save runs → saves never overlap; the last saved survey is the third
    (Review Focus 5);
  - the table has the three columns before any answer, and no element with the row-Count class.
- [ ] **Step 2: Run** `npx vitest run tests/sftp-app.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Replace the old count tests that clicked "Count everything below" or a
  row's Count with their auto-start equivalents; keep their intent (races, unmount, Stop/Continue,
  no-progress, hint).
- [ ] **Step 4: Run** `npm test` (all green), `npm run typecheck`, `npm run build`. Commit
  `feat(sftp): count the whole server by itself and remember it`.

### Task 5: Docs

**Files:** Modify `CLAUDE.md`.

- [ ] **Step 1:** Rewrite the SFTP "Overview" paragraph for the new behaviour (auto whole-server
  count, the 24 h rule, resume from progress, the `_SA_EXTENSION__sftp_surveys` record and its
  format, the still layout, the quiet dot) — owner decisions dated 2026-12-30. Fix the storage
  section: SFTP now keeps survey records in the org's Data Storage (still nothing on the device).
  Add the new spec first under "Where the design detail lives" › SFTP.
- [ ] **Step 2: Gates** `npm run format && npm run format:check && npm run typecheck && npm test && npm run build`.
- [ ] **Step 3: Commit** `docs(sftp): the overview counts by itself and remembers`.
