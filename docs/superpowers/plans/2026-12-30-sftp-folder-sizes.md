# SFTP folder sizes on request: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the SFTP overview card and its automatic, remembered count with a folder line and recursive folder sizes measured on request.

**Architecture:** Browser keeps surveys per root in memory and runs them only on a click, one call at a time, waiting while a user call is in flight. The helper's `survey` op and `survey.ts` rollups are reused unchanged. The Overview component, `surveyStore.ts` and the Files/Oldest columns are removed.

**Tech Stack:** Preact + signals, TypeScript, CSS Modules, Vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-30-sftp-folder-sizes-design.md` (mockup beside it).

## Global Constraints

- Nothing runs unless the user clicks Measure; no Data Storage reads or writes; nothing on the device.
- One survey call at a time per Browser; it starts only when `inFlight` is 0; a user call never waits for it.
- The folder line is one row with a fixed height in every state; the table's columns are Name, Size, Modified, actions.
- Copy, verbatim: `<n> files · <size> in this folder`; title `Files directly in this folder, not in its subfolders`; `Measure folder sizes`; `Measuring folder sizes · ≥ <size> so far`; `Stop`; `Folders: <size> · measured <age> ago`; `Measure again`; `Continue`; row link `Measure`; row `waiting`.
- Every hand-written CSS class contains a hyphen; styles in CSS Modules; no customer names.
- `npm test` fully green (dead-code guard included), `npm run typecheck`, `npm run format:check`, `npm run build`.

## Review Focus

1. User opens another folder while a measure runs: the survey keeps running, the new folder's rows show sizes the kept survey covers, and the user's listing call is not delayed by a queued survey call.
2. A user call starts while a survey call is waiting to start: the survey call waits until the user call ends.
3. Measure on a row, then Measure folder sizes on the parent: the row's survey is dropped and replaced by the parent's.
4. Upload into a measured folder: the line says "changed since"; no remeasure starts.
5. Stop, then Continue: resumes from the frontier; the in-flight answer is kept.

---

### Task 1: Folder sizes on request

**Files:**
- Modify: `src/sftp/components/Browser.tsx`, `Browser.module.css`, `src/sftp/format.ts`, `src/sftp/survey.ts` (remove exports nothing uses)
- Delete: `src/sftp/components/Overview.tsx`, `Overview.module.css`, `src/sftp/surveyStore.ts`, `tests/sftp-overview.test.tsx`, `tests/sftp-survey-store.test.ts`
- Test: `tests/sftp-app.test.tsx`, `tests/sftp-pure.test.ts`, `tests/sftp-survey.test.ts`

**Interfaces:**
- Consumes: `newSurvey`, `addAnswer`, `rollup`, `rollupChildren`, `markChanged`, `inside` from `survey.ts`; the `survey` op in `api.ts` (unchanged).
- Produces: `SortKey = 'name' | 'size' | 'mtime'`; Browser drops its `dataStorage` prop.

- [ ] **Step 1: Failing tests** in `tests/sftp-app.test.tsx` (fake `invoke`):
  - opening a server makes no `survey` call; the folder line reads `2 files · 3.0 KB in this folder` for a listing of two files of 1 KB and 2 KB; the button `Measure folder sizes` shows;
  - the table head is exactly Name, Size, Modified (plus the actions cell); no Files or Oldest file header;
  - clicking `Measure folder sizes` sends one `survey` with `paths` equal to the open folder; while it runs the line shows `Measuring folder sizes · ≥ … so far` and `Stop`; after a complete answer the line shows `Folders: <size> · measured` and `Measure again`, and each folder row shows its size;
  - a row's `Measure` sends one `survey` rooted at that folder; only that row fills;
  - a survey call does not start while a user call is in flight (hold a listing open, click Measure, assert no `survey` call until the listing resolves) — Review Focus 2;
  - two clicks on different rows send their survey calls one after another, never two at once;
  - Review Focus 1, 3, 4, 5 as tests.
- [ ] **Step 2: Run** `npx vitest run tests/sftp-app.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Remove the overview, the auto start, the Data Storage wiring and the two columns; add the folder line, the row states and the yielding single-call queue. Replace old tests that drive removed behaviour; keep their intent where it still applies (Stop/Continue, no-progress stop, change marking, one-session hint). Delete the files listed.
- [ ] **Step 4: Run** `npm run format && npm run format:check && npm run typecheck && npm test && npm run build` → all pass.
- [ ] **Step 5: Commit** `feat(sftp): folder sizes on request, in place of the overview`.

### Task 2: Docs

**Files:** Modify `CLAUDE.md`.

- [ ] **Step 1:** Replace the SFTP "Overview" paragraph with the folder line and folder sizes on request (owner, 2026-12-30), including: one survey call at a time, waiting for user calls; memory only for the visit; old `_SA_EXTENSION__sftp_surveys` records left untouched. Fix the storage paragraph (SFTP persists nothing besides its hooks and `sftpLocation`). Put the new spec first in the SFTP entry under "Where the design detail lives".
- [ ] **Step 2: Gates** `npm run format:check && npm test`.
- [ ] **Step 3: Commit** `docs(sftp): folder sizes on request`.
