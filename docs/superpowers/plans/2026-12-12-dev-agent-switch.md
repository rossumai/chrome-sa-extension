# Dev Agent Switch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A developer build of the SA extension (`npm run build:dev`) lets you point every Fabry
feature at a local mr-fabry or an MR's review app from a popup picker. The Web Store build
contains none of it.

**Architecture:** esbuild `define`s a compile-time constant `__DEV_AGENT__` (`true` only for
`--dev`), so minification strips every dev path from the normal build. A pure module turns the
stored choice into an agent URL by construction (no free text). `agentApi.init` takes an optional
agent-base override, and the Console passes it at boot and shows a chip on the rail.

**Tech Stack:** TypeScript, Preact + @preact/signals, esbuild (`build.js`), Vitest + jsdom,
Chrome MV3.

**Spec:** `docs/superpowers/specs/2026-12-12-dev-agent-switch-design.md`

## Global Constraints

- Allowed agent bases, built by code only: `http://localhost:4111/api/v1` and
  `https://review-pat-mr-fabry-${mr}.review.r8.lol/api/v1` with `mr` a positive integer.
  Anything else → production (`null`).
- `X-Rossum-Api-Url` stays `${domain}/api/v1` (the real org) in every mode.
- Storage key: `fabryDevAgent` in `chrome.storage.local`, value
  `{ kind: 'prod' | 'local' | 'review', mr?: number }`.
- A switch takes effect on the next Console load. The popup says "Applies when the Console
  reloads".
- Plain `npm run build` output must contain none of: `localhost:4111`, `review-pat-mr-fabry`,
  `fabryDevAgent`. The Release workflow stays on `npm run build`.
- `--dev` adds `http://localhost:4111/*` to `host_permissions` in `dist/manifest.json` only (never
  in the source `manifest.json`).
- Repo rules (CLAUDE.md): every hand-written class contains a hyphen; type changes are
  emit-neutral; `tests/dead-code.test.ts` must stay green (no unused exports or locals); JSX text
  can't use `\uXXXX`; component imports spell `.jsx`; no customer names (public repo).
- Work only in a new worktree on branch `feat/dev-agent-switch` from `origin/master` — never in
  the main checkout (it is on `feat/sidebar-builder-link` with uncommitted changes).
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. No
  push.

## Review Focus

1. **A malformed stored choice** (an old shape, `mr` as the string `"123"`, `null`, an unknown
   `kind`) should silently mean production, never throw at Console boot. → Task 1
   `devAgentBase` tests.
2. **Review picked with no MR number yet** should mean production in the Console, with the popup
   saying a number is needed. → Task 1 (`devAgentBase({kind:'review'})` → `null`), Task 2 (hint
   text).
3. **A local agent that isn't running**: Fabry's existing "offline (agent unreachable)" path
   applies, and the rail chip still shows, so the user knows why. → Task 1 chip test (shown
   whenever the label is non-null).
4. **Switching while a Console tab is open** does nothing until reload. The popup copy must say
   so. → Task 2 copy assertion.
5. **A production build that still contains dev code** (a guard written outside the
   `if (__DEV_AGENT__)` block). → Task 1 bundle guard test, run on the real entry points.

---

## Setup (before Task 1)

- [ ] Use superpowers:using-git-worktrees to create a worktree at
  `../rossum-sa-extension-dev-agent` (beside the main checkout) on new branch
  `feat/dev-agent-switch` from `origin/master` (from the main checkout).
- [ ] In the worktree: `npm ci && npm run typecheck && npm test`. Expected: all green (the
  baseline).

### Task 1: Dev build flag, agent URL override and the Console chip

**Files:**
- Create: `src/agent/devAgent.ts`
- Create: `src/types/dev-agent.d.ts`
- Modify: `build.js` (export `buildFlags`; use it in `options` and the manifest write)
- Modify: `package.json` (scripts `build:dev`, `dev:agent`)
- Modify: `vitest.config.mjs` (`define: { __DEV_AGENT__: 'true' }`)
- Modify: `src/agent/agentApi.ts:43-47` (`init`)
- Modify: `src/console/index.tsx:156-160` (storage read), `:245` (`agentApi.init` call)
- Modify: `src/console/store.ts` (new signal)
- Modify: `src/console/components/Rail.tsx` (+ `Rail.module.css`)
- Test: `tests/dev-agent.test.ts`, `tests/dev-agent-bundle.test.ts`, `tests/agent-api.test.ts` (add cases), `tests/console-dev-agent-chip.test.tsx`

One task, because `tests/dead-code.test.ts` fails on a module reachable only from tests: the
module and its first consumer (the Console) have to land together.

**Interfaces:**
- Produces:
  - `export type DevAgentChoice = { kind: 'prod' | 'local' | 'review'; mr?: number }`
  - `export const DEV_AGENT_BUILD: boolean` (`= __DEV_AGENT__`)
  - `export function devAgentBase(choice: unknown): string | null`
  - `export function devAgentLabel(choice: unknown): string | null` (`'local'`, `'MR 123'`, or
    `null`)
  - `export const DEV_AGENT_KEY = 'fabryDevAgent'`
  - In `build.js`: `function buildFlags(argv: string[]): { define: { __DEV_AGENT__: 'true' | 'false' }, hostPermissions: string[] }`,
    added to `module.exports`. `hostPermissions` is `['http://localhost:4111/*']` for `--dev`,
    otherwise `[]`.
  - `export function init(domain: string, token: string, agentBaseOverride?: string | null): void` (agentApi)
  - in `src/console/store.ts`: `export const devAgentChip = signal<string | null>(null)`

- [ ] **Step 1: Write the failing unit tests** in `tests/dev-agent.test.ts`:

```ts
import { devAgentBase, devAgentLabel, DEV_AGENT_KEY } from '../src/agent/devAgent.js';
const { buildFlags } = require('../build.js');

it('local', () => expect(devAgentBase({ kind: 'local' })).toBe('http://localhost:4111/api/v1'));
it('review', () =>
  expect(devAgentBase({ kind: 'review', mr: 123 })).toBe(
    'https://review-pat-mr-fabry-123.review.r8.lol/api/v1'));
it.each([
  undefined, null, 'local', {}, { kind: 'prod' }, { kind: 'other' },
  { kind: 'review' }, { kind: 'review', mr: 0 }, { kind: 'review', mr: -4 },
  { kind: 'review', mr: 1.5 }, { kind: 'review', mr: '123' },
])('production for %j', (c) => expect(devAgentBase(c)).toBeNull());
it('labels', () => {
  expect(devAgentLabel({ kind: 'local' })).toBe('local');
  expect(devAgentLabel({ kind: 'review', mr: 7 })).toBe('MR 7');
  expect(devAgentLabel({ kind: 'review' })).toBeNull();
  expect(devAgentLabel({ kind: 'prod' })).toBeNull();
});
it('key', () => expect(DEV_AGENT_KEY).toBe('fabryDevAgent'));
it('build flags', () => {
  expect(buildFlags(['node', 'build.js'])).toEqual({
    define: { __DEV_AGENT__: 'false' }, hostPermissions: [] });
  expect(buildFlags(['node', 'build.js', '--dev', '--watch'])).toEqual({
    define: { __DEV_AGENT__: 'true' }, hostPermissions: ['http://localhost:4111/*'] });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run tests/dev-agent.test.ts`
Expected: FAIL (module `src/agent/devAgent.js` not found).

- [ ] **Step 3: Implement**
  - `src/types/dev-agent.d.ts`: `declare const __DEV_AGENT__: boolean;`
  - `src/agent/devAgent.ts`: the exports above. **Every URL literal and the key's use must sit
    inside `if (__DEV_AGENT__) { … }`**, with the function returning `null` after the block, so
    `define false` + minify drops them. `DEV_AGENT_KEY` may be a top-level `const` (it's used
    only from dev-gated code, and the bundle test checks that).
  - `build.js`: `buildFlags(process.argv)` right after `isWatch`. Spread `define` into `options`,
    and append `hostPermissions` to `manifest.host_permissions` before writing
    `dist/manifest.json`. Keep the `require.main` early return working (the tests `require` the
    file). Print `dev agent build: ON` when the flag is set.
  - `package.json`: `"build:dev": "node build.js --dev"`, `"dev:agent": "node build.js --watch --dev"`.
  - `vitest.config.mjs`: add `define: { __DEV_AGENT__: 'true' }` at the top level of the
    config.

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run tests/dev-agent.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the bundle guard** `tests/dev-agent-bundle.test.ts`. It bundles the
  **real entry points** `src/console/index.tsx` and `src/popup/popup.tsx` with
  `esbuild.build({ bundle: true, minify: true, write: false, format: 'iife', outdir: <os tmpdir>, jsxFactory: 'h', jsxFragment: 'Fragment', define: buildFlags(argv).define })`
  once with `[]` and once with `['--dev']`, and joins the `.js` outputs.
  - `define false`: the output contains none of `localhost:4111`, `review-pat-mr-fabry`,
    `fabryDevAgent`.
  - `define true`: the output contains all three.

  Use a 60 s timeout per test. Bundling the Console takes a few seconds.

- [ ] **Step 6: Write the failing wiring tests**
  - In `tests/agent-api.test.ts`: after
    `agentApi.init('https://acme.rossum.app', 'tok', 'http://localhost:4111/api/v1')`,
    `createChat()` calls `fetch` with URL `http://localhost:4111/api/v1/chats` and header
    `X-Rossum-Api-Url: https://acme.rossum.app/api/v1`.
  - With the override `null`, the URL is `https://acme.rossum.app/svc/rossum-agent/api/v1/chats`.
  - `tests/console-dev-agent-chip.test.tsx`: rendering `<Rail />` with `devAgentChip` set to
    `'local'` shows the text `DEV AGENT · local`. Set to `'MR 7'` it shows `DEV AGENT · MR 7`.
    With `null` no element `[data-dev-agent]` exists.


- [ ] **Step 7: Run to verify they fail**

Run: `npx vitest run tests/agent-api.test.ts tests/console-dev-agent-chip.test.tsx tests/dev-agent-bundle.test.ts`
Expected: FAIL. The override is ignored, there's no chip, and the `define true` bundle case
can't find the strings, because nothing imports the module yet.

- [ ] **Step 8: Implement the wiring**
  - `init`: `agentBase = agentBaseOverride || (domain ? `${domain}/svc/rossum-agent/api/v1` : '')`.
    `rossumApiUrl` is unchanged.
  - Console boot:
    - add `DEV_AGENT_KEY` to the `chrome.storage.local.get([...])` list **only inside**
      `if (DEV_AGENT_BUILD)`, by building the key list conditionally;
    - compute `const devBase = DEV_AGENT_BUILD ? devAgentBase(stored[DEV_AGENT_KEY]) : null`;
    - call `agentApi.init(domain, token, devBase)`;
    - set `devAgentChip` from `devAgentLabel(...)`.
  - Rail: when `devAgentChip` is non-null, render at the bottom of the rail a
    `<div data-dev-agent class={styles.devAgent} title="Fabry calls go to a development agent">DEV AGENT · {label}</div>`.
    Use a warning-coloured chip (`--warning-bg` / `--warning-fg` / `--warning-border` tokens).
    The module class name needs no hyphen: CSS Module names are exempt.


- [ ] **Step 9: Run to verify they pass**

Run: `npx vitest run tests/dev-agent.test.ts tests/agent-api.test.ts tests/console-dev-agent-chip.test.tsx tests/dev-agent-bundle.test.ts`
Expected: PASS, including both bundle cases. The Console now imports the module, so the
`define true` bundle contains the strings.

- [ ] **Step 10: Full gates, then commit**

Run: `npm run typecheck && npm test && npm run format:check`
Expected: all green, including `tests/dead-code.test.ts`.

```bash
git add src/agent/devAgent.ts src/types/dev-agent.d.ts build.js package.json vitest.config.mjs src/agent/agentApi.ts src/console/index.tsx src/console/store.ts src/console/components/Rail.tsx src/console/components/Rail.module.css tests/dev-agent.test.ts tests/dev-agent-bundle.test.ts tests/agent-api.test.ts tests/console-dev-agent-chip.test.tsx
git commit -m "feat(dev): dev-agent build flag, agent URL override and DEV AGENT chip"
```

### Task 2: The popup's Fabry agent picker

**Files:**
- Create: `src/popup/components/DevAgentRow.tsx` (+ `DevAgentRow.module.css`)
- Modify: `src/popup/components/App.tsx` (render it in dev builds only, in the Rossum card after
  the Behavior group)
- Test: `tests/popup-dev-agent-row.test.tsx`

**Interfaces:**
- Consumes: `DevAgentChoice`, `DEV_AGENT_KEY`, `DEV_AGENT_BUILD` (Task 1).
- Produces: `export default function DevAgentRow(): JSX.Element`. It reads and writes
  `chrome.storage.local[DEV_AGENT_KEY]` itself.

- [ ] **Step 1: Write the failing test** `tests/popup-dev-agent-row.test.tsx` (mock
  `chrome.storage.local.get/set` the way the other popup tests do):
  - It loads with no stored value → the select shows `Production`, and there's no MR field.
  - Choosing `Local :4111` → `set` is called with
    `{ fabryDevAgent: { kind: 'local' } }`.
  - Choosing `Review app`, with no number → `set` with `{ fabryDevAgent: { kind: 'review' } }`,
    and the hint `Enter the MR number` is visible.
  - Typing `123` → `set` with `{ fabryDevAgent: { kind: 'review', mr: 123 } }`.
  - The text `Applies when the Console reloads` is always visible.
  - In an `App` render with `vi.mock('../src/agent/devAgent.js', …)` setting
    `DEV_AGENT_BUILD: false`, no `DevAgentRow` (`[data-dev-agent-row]`) is rendered.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/popup-dev-agent-row.test.tsx`
Expected: FAIL (component missing).

- [ ] **Step 3: Implement**
  - `DevAgentRow`: a `<section data-dev-agent-row>` with label `Fabry agent`, a `<select>`
    (Production / Local :4111 / Review app) and, for Review, a number `<input>` (min 1, step 1).
    Non-integer or empty input saves `{ kind: 'review' }` without `mr`. Add the hint lines above.
  - `App.tsx`: `{DEV_AGENT_BUILD && <DevAgentRow />}`.

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/popup-dev-agent-row.test.tsx tests/dev-agent-bundle.test.ts`
Expected: PASS. Bundle guard: the plain popup bundle still contains no dev strings.

- [ ] **Step 5: Gates and commit**

Run: `npm run typecheck && npm test && npm run format:check` → green.
```bash
git add src/popup/components/DevAgentRow.tsx src/popup/components/DevAgentRow.module.css src/popup/components/App.tsx tests/popup-dev-agent-row.test.tsx
git commit -m "feat(dev): add the popup's Fabry agent picker to dev builds"
```

### Task 3: Docs and a real-browser check

**Files:**
- Modify: `CLAUDE.md`
  - "Chrome Storage Keys": add a bullet **Dev builds only** — `fabryDevAgent`.
  - "Build System": add `npm run build:dev` / `npm run dev:agent`, a dev build that adds the
    Fabry agent picker and the localhost permission, never released.
  - "Fabry Chat": one line saying a dev build can point the agent at local or a review app.
- Create: `docs/superpowers/specs/2026-12-12-dev-agent-switch-design.md` (the design record)
- Create: `docs/superpowers/plans/2026-12-12-dev-agent-switch.md` (this plan)

- [ ] **Step 1: Write the doc changes and copy the spec and plan in.** Grep both for customer
  names first; they must contain none.
- [ ] **Step 2: Build both ways**

Run: `npm run build && ! grep -rq "localhost:4111" dist && npm run build:dev && grep -q "localhost:4111" dist/manifest.json && echo OK`
Expected: `OK`.
- [ ] **Step 3: Manual check in Chrome** (load `dist/` unpacked, reload the extension and the
  Rossum tab):
  1. The popup on a Rossum tab shows **Fabry agent: Production**.
  2. Pick `Local :4111`, then open the Console. The rail shows `DEV AGENT · local`. With no local
     mr-fabry running, Fabry Chat says it is offline.
  3. Switch back to Production and reload the Console. The chip is gone and Fabry works as
     before.
- [ ] **Step 4: Gates and commit**

Run: `npm run typecheck && npm test && npm run format:check` → green.
```bash
git add CLAUDE.md docs/superpowers/specs/2026-12-12-dev-agent-switch-design.md docs/superpowers/plans/2026-12-12-dev-agent-switch.md
git commit -m "docs(dev): document the dev agent build"
```

---

## As built (read this before reusing the plan)

- **The gate moved.** Tasks 1–2 gate on an exported `DEV_AGENT_BUILD` constant. That left the
  picker and the chip in the Web Store build as unreachable code: esbuild inlines an imported
  constant only AFTER tree-shaking. The code gates on the `__DEV_AGENT__` define itself at every
  use site, and `DEV_AGENT_BUILD` was removed. Do not reintroduce it (CLAUDE.md, Build System).
- **The bundle guard reads `dist/`.** `tests/dev-agent-bundle.test.ts` checks the built `dist/`
  rather than bundling the Console in-test, which starved other test workers. Run
  `npm run build`, not `build:dev`, before `npm test`.
- **Added after the plan:** the toolbar's DEV badge and the " (dev)" name (`markDevBuild`,
  `buildFlags().nameSuffix`).
