# Usage consent in the Console, with a re-ask: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the usage-data ask in the Console as well as the popup, name what is sent in it, and ask once more 90 days after a decline.

**Architecture:** A pure rule module decides when the ask is due. One Preact hook reads and writes the consent keys for both surfaces and keeps them in sync through `chrome.storage.onChanged`. The popup's `UsageStrip` is reused in the Console above the active app.

**Tech Stack:** TypeScript, Preact + hooks, CSS Modules, Vitest + jsdom.

**Spec:** `docs/superpowers/specs/2026-12-30-usage-consent-console-and-reask-design.md`

## Global Constraints

- Re-ask wait: `90 * 24 * 60 * 60 * 1000` ms, named `REASK_AFTER_MS`.
- New `chrome.storage.local` keys: `usageDeclinedAt` (ms since epoch), `usageDeclines` (1 or 2). Never ask when `usageDeclines >= 2`.
- New strip line, verbatim: `Sends only the feature's name, the extension version and a random ID. Never your documents or customer data.`
- No new usage event; `EVENT_NAMES` is unchanged.
- Consent writes go straight to `chrome.storage.local` from the page that asked, never via the worker.
- Every hand-written class contains a hyphen; new styles are CSS Modules.
- Type changes stay emit-neutral; no `.js` files; component imports keep spelling `.jsx`.

## Review Focus

1. A profile with `usageConsent: false` and neither new key (every decline before this release): stamped once with `usageDeclinedAt: now, usageDeclines: 1`, not asked now, and never re-stamped. Task 1 and Task 3 test it.
2. The user answers in the popup while a Console tab is open: the Console strip disappears without a reload. Task 3 tests the `onChanged` path; Task 6 tests the Console hides it.
3. Storage read rejects: no strip, no crash, footer control still rendered (today's popup fallback). Task 3 tests it.
4. A user turns usage data off from the footer review: `usageDeclines: 2`, never re-asked. Task 1 and Task 3 test it.
5. Clock edge: declined exactly 90 days ago is due, 90 days minus 1 ms is not. Task 1 tests it.

---

### Task 1: The pure re-ask rule

**Files:**
- Create: `src/usage/consentRule.ts`
- Test: `tests/usage-consent-rule.test.ts`

**Interfaces:**
- Produces:
  - `export const REASK_AFTER_MS: number`
  - `export type ConsentState = { consent: boolean | null | undefined; declinedAt?: number; declines?: number }`
  - `export function askDue(s: ConsentState, now: number): boolean`
  - `export function declineRecord(s: ConsentState, now: number): { usageDeclinedAt: number; usageDeclines: number }` — the keys to write on a "No thanks".
  - `export function legacyStamp(s: ConsentState, now: number): { usageDeclinedAt: number; usageDeclines: 1 } | null` — non-null only for `consent === false` with both keys absent.

- [ ] **Step 1: Write the failing tests**

```ts
const DAY = 24 * 60 * 60 * 1000;
it('asks a user who never answered', () => expect(askDue({ consent: null }, 0)).toBe(true));
it('never asks while storage is unresolved', () => expect(askDue({ consent: undefined }, 0)).toBe(false));
it('never asks a consenting user', () => expect(askDue({ consent: true }, 0)).toBe(false));
it('re-asks one decline at exactly 90 days, not before', () => {
  const s = { consent: false, declinedAt: 1000, declines: 1 };
  expect(askDue(s, 1000 + 90 * DAY - 1)).toBe(false);
  expect(askDue(s, 1000 + 90 * DAY)).toBe(true);
});
it('never asks after two declines', () =>
  expect(askDue({ consent: false, declinedAt: 0, declines: 2 }, 10_000 * DAY)).toBe(false));
it('does not ask an unstamped legacy decline', () => expect(askDue({ consent: false }, 10_000 * DAY)).toBe(false));
it('first decline records 1, the re-ask decline records 2', () => {
  expect(declineRecord({ consent: null }, 5)).toEqual({ usageDeclinedAt: 5, usageDeclines: 1 });
  expect(declineRecord({ consent: false, declinedAt: 0, declines: 1 }, 7)).toEqual({ usageDeclinedAt: 7, usageDeclines: 2 });
});
it('turning off a consenting user records 2, so they are never re-asked', () =>
  expect(declineRecord({ consent: true }, 9)).toEqual({ usageDeclinedAt: 9, usageDeclines: 2 }));
it('stamps a legacy decline once', () => {
  expect(legacyStamp({ consent: false }, 3)).toEqual({ usageDeclinedAt: 3, usageDeclines: 1 });
  expect(legacyStamp({ consent: false, declinedAt: 3, declines: 1 }, 4)).toBeNull();
  expect(legacyStamp({ consent: null }, 4)).toBeNull();
  expect(legacyStamp({ consent: true }, 4)).toBeNull();
});
```

- [ ] **Step 2: Run** `npx vitest run tests/usage-consent-rule.test.ts` — expected FAIL, module not found.
- [ ] **Step 3: Implement** the three functions in `src/usage/consentRule.ts`. `askDue` treats a missing `declines` with a present `declinedAt` as 1.
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `feat(usage): the rule for when to ask about usage data again`

### Task 2: Move `writeConsent` to `src/usage/` and let it write the decline record

**Files:**
- Create: `src/usage/consent.ts` (moved from `src/popup/usageConsent.ts`, keeping its comment)
- Delete: `src/popup/usageConsent.ts`
- Modify: `src/popup/components/App.tsx` (import path only)
- Move test: `tests/popup-usage-consent.test.ts` → `tests/usage-consent.test.ts` (import path)

**Interfaces:**
- Produces: `export function writeConsent(value: boolean, deps?: Partial<typeof defaultDeps>, extra?: Record<string, unknown>): Promise<unknown>` — `extra` is merged into the `false` branch's single `setLocal` call; the `true` branch ignores it.

- [ ] **Step 1: Add the failing test** to the moved file:

```ts
it('a decline writes its record in the same set as the flag', async () => {
  const d = makeDeps();
  await writeConsent(false, d, { usageDeclinedAt: 5, usageDeclines: 1 });
  expect(d.calls).toContainEqual(['set', { usageConsent: false, usageDeclinedAt: 5, usageDeclines: 1 }]);
  expect(d.calls.length).toBe(3);
});
```

- [ ] **Step 2: Run** `npx vitest run tests/usage-consent.test.ts` — expected FAIL on the new test only.
- [ ] **Step 3: Implement** the move and the `extra` parameter.
- [ ] **Step 4: Run** `npx vitest run tests/usage-consent.test.ts tests/dead-code.test.ts && npm run typecheck` — expected PASS.
- [ ] **Step 5: Commit** `refactor(usage): writeConsent lives in src/usage and records a decline`

### Task 3: One hook for both surfaces

**Files:**
- Create: `src/usage/useUsageConsent.ts`
- Test: `tests/usage-use-consent.test.tsx`

**Interfaces:**
- Consumes: `askDue`, `declineRecord`, `legacyStamp` (Task 1); `writeConsent(value, deps, extra)` (Task 2).
- Produces:

```ts
export type UsageConsent = {
  consent: boolean | null | undefined; // undefined = storage unresolved
  asked: boolean | undefined;
  due: boolean;                         // askDue(...) at read time
  markAsked: () => void;                // writes usageAsked: true once
  answer: (yes: boolean) => void;       // writeConsent + declineRecord on "No"
};
export function useUsageConsent(now?: () => number): UsageConsent;
```

Reads `['usageConsent', 'usageAsked', 'usageDeclinedAt', 'usageDeclines']` once on mount. If `legacyStamp` is non-null it writes it and uses it as state. Subscribes to `chrome.storage.onChanged` (area `local`) for those four keys in the same effect that unsubscribes on unmount. On a rejected read: `consent: null`, `asked: true`, `due: false` (the popup's current fallback, now meaning "do not ask"). `answer` updates local state immediately, then writes.

- [ ] **Step 1: Write failing tests** with a `globalThis.chrome` stub (`storage.local.get/set`, `storage.onChanged.addListener/removeListener`), rendering a probe component:
  - `legacy decline is stamped once and not due` — get returns `{ usageConsent: false }`; expect one `set({ usageDeclinedAt: now, usageDeclines: 1 })` and `due === false`.
  - `a 90-day-old single decline is due`.
  - `answer(false) on a consenting user writes usageDeclines: 2`.
  - `answer(false) on a first ask writes usageDeclines: 1`.
  - `an onChanged event with usageConsent: true clears due` (Review Focus 2).
  - `a rejected read leaves due false and asked true` (Review Focus 3).
  - `the onChanged listener is removed on unmount`.
- [ ] **Step 2: Run** `npx vitest run tests/usage-use-consent.test.tsx` — expected FAIL.
- [ ] **Step 3: Implement** `useUsageConsent`.
- [ ] **Step 4: Run** the same command — expected PASS.
- [ ] **Step 5: Commit** `feat(usage): one hook reads and writes usage consent for every page`

### Task 4: The strip names what is sent and knows about a due re-ask

**Files:**
- Modify: `src/popup/components/UsageStrip.tsx`
- Modify: `tests/popup-usage-strip.test.tsx`

**Interfaces:**
- Produces: `UsageStrip` props become `{ consent?: boolean | null; due?: boolean; reviewing?: unknown; onAnswer }`; `stripVisible({ consent, due, reviewing })` returns `consent !== undefined && (due === true || consent === null || reviewing === true)`.

- [ ] **Step 1: Update tests first.**
  - In "states the reason…": replace the `never your documents or customer data` regex with `expect(text).toContain("Sends only the feature's name, the extension version and a random ID. Never your documents or customer data.")`.
  - In "carries no ledger of its own": delete the `not.toContain('extension version')` line; keep the other two.
  - "stays three short elements" stays as is (the line goes inside the `<p>`).
  - Add `shows a due re-ask to a user who declined`: `show({ consent: false, due: true })` renders the strip; `show({ consent: false, due: false })` renders nothing.
- [ ] **Step 2: Run** `npx vitest run tests/popup-usage-strip.test.tsx` — expected FAIL on the copy and the new test.
- [ ] **Step 3: Implement.** The first sentence keeps "Sharing usage data shows which features people actually use, so effort goes where it helps." and the new line follows it in the same `<p>`, on its own line (a `<br />` or a `<span>` with a module class). Update the file's header comment: the "what is sent" line is back (2026-12-30 spec, citing the CWS FAQ).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/popup-usage-strip-css.test.ts` — expected PASS.
- [ ] **Step 5: Commit** `feat(popup): the usage-data ask says what is sent`

### Task 5: The popup uses the hook

**Files:**
- Modify: `src/popup/components/App.tsx:83-176` (the consent state, the `usageAsked` effect, the read effect's consent part, `onUsageAnswer`)
- Test: existing popup App tests that stub consent storage (find with `grep -ln usageConsent tests/popup-*.test.tsx`)

**Interfaces:**
- Consumes: `useUsageConsent()` (Task 3); `stripVisible`'s new `due` (Task 4).

- [ ] **Step 1:** Replace the local `consent`/`asked` state and their read with `const usage = useUsageConsent();`. `askOnScreen = stripVisible({ consent: usage.consent, due: usage.due })`; the `usageAsked` effect calls `usage.markAsked()`; `onUsageAnswer` calls `usage.answer(value)` and `setReviewingUsage(false)`. Pass `due={usage.due}` to `UsageStrip`. Keep `track('sa_popup_open')` in its effect.
- [ ] **Step 2: Run** `npm test` — expected PASS. Fix any popup test whose `chrome` stub lacks `storage.onChanged` by adding a no-op `addListener/removeListener`.
- [ ] **Step 3: Commit** `refactor(popup): read usage consent through the shared hook`

### Task 6: The ask in the Console

**Files:**
- Create: `src/console/components/UsageAsk.tsx`, `src/console/components/UsageAsk.module.css`
- Modify: `src/console/components/Console.tsx` (wrap `{view}` and the CIB keep-alive in a column)
- Test: `tests/console-usage-ask.test.tsx`

**Interfaces:**
- Consumes: `useUsageConsent()` (Task 3); `UsageStrip` (Task 4).
- Produces: `export default function UsageAsk(): JSX.Element | null` — renders `UsageStrip` with `due`, `reviewing={false}`, `onAnswer={usage.answer}`, and calls `markAsked()` the first time it is on screen.

`Console.tsx` returns `<Rail />` then `<div class={styles.main}>` holding `<UsageAsk />`, `{view}` and the CIB block. `.main` is `flex: 1; min-width: 0; display: flex; flex-direction: column;` and its app child must fill the remaining height (`flex: 1; min-height: 0`); check that every app's root (`AppShell.module.css` `.root`) still fills the space.

- [ ] **Step 1: Write failing tests:** `shows the ask when it is due`, `hides it after Share usage data`, `hides it when another surface answers` (fire the stubbed `onChanged` listener with `{ usageConsent: { newValue: false } }` and matching decline keys), `writes usageAsked once when shown`.
- [ ] **Step 2: Run** `npx vitest run tests/console-usage-ask.test.tsx` — expected FAIL.
- [ ] **Step 3: Implement** `UsageAsk` and the `Console.tsx` column.
- [ ] **Step 4: Run** `npm run typecheck && npm test && npm run format:check` — expected PASS.
- [ ] **Step 5: Layout audit (manual).** `npm run build` on `master` and on the branch, load each `dist/` unpacked, and compare at 1440×900, light and dark: Dataset Management, Builder, Galaxy, Fabry and SFTP, each with the strip shown (clear `usageConsent` in the extension's storage) and hidden. Nothing may scroll that did not scroll before; with the strip hidden, the screenshots must match.
- [ ] **Step 6: Commit** `feat(console): ask about usage data above the active app`

### Task 7: Documentation

**Files:**
- Modify: `PRIVACY.md` (section "Usage data — off unless you turn it on", section "Your choices")
- Modify: `CLAUDE.md` (Chrome Storage Keys › Usage: add `usageDeclinedAt`, `usageDeclines`; Popup paragraph unchanged)
- Modify: `CLAUDE.md` (Where the design detail lives › Usage data: add the new spec as the newest delta)

- [ ] **Step 1:** In `PRIVACY.md`, replace "enable it in the extension popup" with "enable it in the extension popup or the Console", and "Enable or disable usage data at any time in the extension popup." with "Enable or disable usage data at any time in the extension popup. If you decline when asked, we ask once more after 90 days, then never again. If you turn usage data off yourself, we never ask again."
- [ ] **Step 2: Run** `npx vitest run tests/usage-boundary.test.ts` — expected PASS.
- [ ] **Step 3: Commit** `docs(usage): consent in the Console and the one re-ask`
