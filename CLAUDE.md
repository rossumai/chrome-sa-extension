# CLAUDE.md

Guidance for Claude Code working in this repository.

## Project Overview

Chrome extension (Manifest V3) enhancing the Rossum, NetSuite and Coupa UIs for solution
architects during onboarding. Published to the Chrome Web Store. Community-supported, not an
official Rossum product.

**Microsoft Edge is supported through the Chrome Web Store listing** — deliberately NOT through
an Edge Add-ons listing (owner, 2026-11-02). Edge is Chromium, and every `chrome.*` API in `src/`
exists there, so the same `dist/` runs unchanged; keep it that way when adding an API, and test
in Edge (Edge for macOS is fine) with `edge://extensions` → Load unpacked.

## Build System

esbuild bundles ES modules from `src/` into `dist/`. No transpilation, no other build tools.
`build.js` also copies static assets and injects the version (see Versioning). Config:
`format: 'iife'`, `minify: true`, `jsxFactory: 'h'`, `jsxFragment: 'Fragment'` (Preact JSX).

- `npm run build` — clean build into `dist/`; includes the rdc wasm only when its optional
  package is installed (see rdc under Console apps)
- `npm run dev` — watch mode (JS only; re-run the full build for CSS/HTML changes)
- `npm run typecheck` — `tsc --noEmit` for `src/`, then `-p tsconfig.tests.json` for `tests/`.
  Two programs, not one: see TypeScript below for why.
- `npm test` — Vitest. `tests/dead-code.test.ts` is a repo-hygiene guard, not a behaviour
  test: it derives the entry points from `build.js` and fails on an unreachable module, an
  export nothing imports, or an unused local/import. Its header lists what it deliberately
  cannot see — chiefly dead CSS, and code reachable only from a test.
- `dist/` is the loadable extension, and is gitignored. **Tests run `src/`, the browser runs
  `dist/` — rebuild before asking anyone to reload the extension.**

## Formatting

Prettier owns `src/` and `tests/`, and only `*.ts` / `*.tsx` / `*.css` there. Config is
`.prettierrc.json`; `npm run format` writes, `npm run format:check` is the gate.

- **A caret, like every dependency** (see No exact pins under Dependencies). A Prettier minor
  can still change formatting output; it arrives only through a deliberate update, and
  `format:check` fails that update rather than a tree nobody touched.
- **Deliberately NOT formatted**: every `.md` (so `CLAUDE.md`, `PRIVACY.md` and the whole dated
  record under `docs/superpowers/` keep their hand-wrapped prose), the 12 `.html`, the JSON and
  YAML, and — a consequence worth knowing — `build.js` and `vitest.config.mjs`, the only
  non-TypeScript code files in the repo.
- **`tests/fixtures/` is in `.prettierignore`.** They are golden inputs: `expected/*.html` is
  the byte-exact rendering of those `.md` files, so reformatting an input silently invalidates
  its golden and `tests/docs-render-equivalence.test.ts` starts failing for a reason that has
  nothing to do with the renderer. A golden is only evidence while its input is frozen. They are
  outside the format globs already; the ignore entry is so widening those globs cannot rewrite
  them by accident.
- **No per-language overrides — CSS is single-quoted like everything else.** An override kept
  CSS double-quoted in `9b0f9c3` so `doc-theme.css` and `print.css` stayed byte-faithful to
  upstream localpages' sheets; the owner removed it on 2026-08-25, accepting divergence from
  upstream as the direction. So `'Segoe UI'`, `[aria-pressed='true']` and `content: ''` are now
  the house style, and a future re-port of those sheets is a delimiter flip away from upstream
  rather than identical to it. Only the delimiter moved: shipped CSS was verified identical
  under a canonicalisation that neutralises quotes, and identical under one that does NOT
  except for the quotes themselves.
- **The delimiter only reaches the browser for the COPIED global sheets.** `build.js` copies
  `theme.css`, `print.css` and the popup's and DevTools' `tokens.css` verbatim, and writes the
  Console's `tokens.css` + `global.css` segments into `console.base.css` unchanged, so their
  formatting ships. Every `*.module.css` goes through esbuild, which reprints quotes as
  double (`content:"\2316"`, zero single quotes in the generated `dist/console/app.css`) —
  so formatting a CSS Module cannot change what ships at all.
- **First formatting of a file may need two passes.** Prettier 3.9.6 is not idempotent on
  `vi.fn().mockResolvedValue({…})`: pass one splits the member chain, pass two collapses it back
  (the better form) and it is stable after that. Six test files did this. `format:check` is what
  catches it — run it, do not assume one `--write` converged.

**Formatting is rendering-neutral but NOT emit-neutral, so the "diff the unminified bundles"
rule under TypeScript gives a false alarm here.** Prettier re-anchors whitespace inside JSX
text, moving a space between a text child and an explicit `" "` child — measured at ~29 sites,
`+28` in `console.js` and `-1` in `popup.js`. Preact concatenates adjacent text children, so the
rendered text is unchanged; the vnode child array is not. Verified when the formatter landed
(2026-08-25), and the way to re-verify after any reformat:

- 23 of the 30 shipped files were byte-identical.
- `console.js` and `popup.js` became **byte-identical after merging adjacent string literals**
  (`"A","B"` → `"AB"`), which is exactly and only the space-child re-anchoring.
- The five copied CSS sheets were identical after canonicalising comments, whitespace, quote
  delimiter and number format (`.02em`→`0.02em`, `0.60`→`0.6`). Canonicalise by stripping space
  only AFTER `:` and around `{};,` — keep it before `:` and between selectors, or `a :hover` and
  a descendant combinator get masked.

## TypeScript

**Every file in the repo is TypeScript: `src/` is 203 `.ts` + 159 `.tsx` + 1 `.d.ts`, and `tests/`
is 202 `.test.ts` + 120 `.test.tsx` plus `setup.ts` and `support/`. Zero `.js`/`.jsx` in either.**
Adopted for readability, not bug-finding — `tsc --checkJs` over the pre-migration repo found no
runtime defect. Why each decision was made, and the defects the work surfaced, is in the four
migration commit messages; this section is only the rules that still bind.

Rules, all in `tsconfig.json`:

- **`checkJs: false`** — was the migration ratchet; now vacuous, and guards only a future `.js`.
- **Two programs.** `tsconfig.json` covers `src/`; `tsconfig.tests.json` extends it for `tests/`
  and adds ONE thing — `@types/node`. That separation is the point: tests are the only code here
  that runs in Node (the meta-guards read `src/` off disk with `node:fs`), so `src/` stays
  node-free and a stray `process.env` in a browser bundle is still a type error. The tests program
  also has to name `src/types/**/*.d.ts` explicitly, since it reaches `src/` through imports rather
  than through `include`.
- **`setTimeout` returns a different type in each program**, so a stored handle is
  `ReturnType<typeof setTimeout>`, never `number`.
- **`strict: true`** — `noImplicitAny` is the point.
- **`erasableSyntaxOnly`** — no `enum`, `namespace` or parameter properties. A `.ts` file here is
  JavaScript plus annotations, nothing else. Still enforced on TypeScript 7.
- **`alwaysStrict: true`** — the ONE option here with a runtime effect, because esbuild reads this
  file: it emits the `"use strict"` prologue. Changing it is a behaviour change, not a type one.

Renaming and resolution:

- Renames need **no importer edits**: esbuild, vite and tsc resolve `./x.js` to `x.ts` and
  `./x.jsx` to `x.tsx`. Every component import still SPELLS `.jsx` (256 in `src`, 158 in tests) —
  deliberate, since bundling resolves them at build time and none reaches `dist/`. Do not
  mass-rewrite them.
- **Entry points are the exception**: `build.js` names all nine literally.

Conventions:

- **Type changes must be emit-neutral.** Verify by diffing UNMINIFIED bundles — minified
  byte-identity is too strict (identifier allocation shifts on rename) — and collapse whitespace
  first, because a wrapped signature is not emit. Prefer an erased cast to a runtime change:
  `x as string` over `String(x)`, `a!.b` over `a?.b`, `(window as any).f` over hoisting a `const`,
  and keep an `= {}` default rather than dropping it. Never add a guard, an operator or an
  argument to satisfy a type.
- **Do not annotate a CONTEXTUALLY typed parameter.** A callback handed straight to `map`,
  `filter`, `vi.fn` or a typed prop already has a type; writing `: any` on it is the only thing
  that takes it away. ~260 such annotations were removed on 2026-08-25 by stripping every
  contextual `: any` and putting back only the positions `tsc` then reported as implicit — the
  same two-pass check is how to keep it honest next time. Two places the annotation is still
  right, both measured: an event handler that reads `e.target` (see the `e.target` rule below —
  the alternative, `e.currentTarget`, is a different runtime object), and a mock destructuring an
  options bag the real signature marks OPTIONAL, since a required parameter is not assignable
  where the target's is optional.
- **`any` is fine where the wire genuinely is untyped** — a parsed JSON body, a raw Rossum API
  object, a Data Storage record, a markdown-it token. Say why at a **module boundary**; a callback
  over such an array (`records.map((r: any) => …)`) needs no comment. Most of the ~1,560 `any`
  annotations are that shape.
- **Reach for an existing named type before writing `any`** — the repo exports ~100, and `grep
  "^export type"` is faster than inventing a shape. Doing this after the migration surfaced four
  real defects.
- **Name an imperative handle passed by ref** (`JsonEditorHandle`), and name a prop group more
  than one component takes (`SortFilterControls`). An `any` ref hides an entire API.
- **`signal`/`useRef`/`useState` initialised to `null` need a type parameter** — untyped, they
  infer `Signal<null>`/`Ref<null>` and reject every later assignment. Do NOT change the
  initialiser instead: `useRef(undefined)` emits `void 0` where the source said `null`.
- **Class fields must be `declare`d.** `useDefineForClassFields` is on under `target: ES2022`, so
  a bare `x: T` emits a define and changes the constructor.
- `export type` is ignored by the dead-code guard, so a boundary type may be exported unused.

Components (`.tsx`):

- **Children before parents.** TS infers every default-less destructured prop as REQUIRED, so
  typing a parent whose children are untyped invents "missing required prop" errors — but check
  before dismissing one, since the fix usually belongs in the child's prop type.
- **A prop's optionality is evidence, not taste.** A wrong `?` moves the error into the body as
  "possibly undefined"; a wrong required moves it to the call site. Read both and let them
  triangulate.
- **A ref is typed from the tag it is attached to** — Preact's `ref` on a `<div>` wants
  `Ref<HTMLDivElement>` and rejects the wider `HTMLElement`.
- **`e.target.value` needs the handler parameter annotated**, not each access guarded.
- **CSS Modules** have no types; `src/types/vendor.d.ts` declares `*.module.css` as
  `Record<string, string>`. Exact key sets would need a build step ahead of tsc, and
  `tests/css-class-collision-boundary.test.ts` already checks the BUILT stylesheet.

Tests (`tests/**/*.test.ts`):

- **A component test is `.test.tsx` and renders JSX**; everything else stays `.test.ts`. The
  split is not cosmetic — only `.tsx` is JSX-transformed, and `.ts` keeps `<T>` reading as a type
  assertion. Both extensions are covered by the vitest glob and the tests tsconfig.
- **JSX checks props that `h()` does not.** `h(Comp, { … })` resolves through an overload that
  accepts an excess property; `<Comp … />` goes through `IntrinsicAttributes` and rejects it.
  Converting the suite (2026-08-25) turned up exactly one — a `rowCount` prop left on
  ConfigBlock after the row-scope fix moved the count to per-table `scope.rowCount`. So this is
  the reason to prefer JSX in a test, not the style.
- **`vi.mocked(x)` around a module mock.** `vi.mock('./api.js')` leaves the import typed as the
  REAL function, so `api.foo.mockResolvedValue(…)` does not type-check. `vi.mocked` is identity
  at runtime and the only thing that makes the mock surface visible.
- **A mock needs the parameters it is asserted on.** `vi.fn(async () => {})` gives
  `mock.calls[0]` an empty tuple, so `calls[0][0]` is a type error — declare `(_opts: any)`.
- **Assert null-ness ONCE, where the value is produced.** `const btn = root.querySelector('.x')!;`
  then plain `btn.click()` — not `btn!` at every use. 736 of the suite's 1,666 assertions were
  redundant on that measure (2026-08-25) and were removed by stripping every `!` and restoring
  only the positions `tsc` still objected to; run that same two-pass check rather than eyeballing
  it. Watch the binding when hoisting: `await f()!` asserts the PROMISE, so it has to be
  `(await f())!`. In `src/` the same sweep removed nothing — all 149 there are load-bearing.
- **Shared fixtures live in `tests/support/`.** A repo type with required fields gets a factory
  there (`deliverable()`, `track()`, `rect()`) rather than a partial literal per test, so a
  fixture cannot drift from the type the real loader produces.
- **When a test proves a function tolerates junk, widen the FUNCTION — but only if the body
  actually guards.** Half of what this migration turned up was a parameter typed `T` whose body
  opens with `if (!x)` or `Array.isArray(x)`; those signatures were simply narrower than their
  contracts. Verify by widening and re-running `tsc`: if a body does not really guard, it says so
  immediately. Where the input is deliberately malformed (`'not a pipeline'`, a doc with no id),
  cast at the CALL with a comment saying that is the point of the assertion.

## Architecture

Nine entry points, plus three bundles nothing imports that are script-injected on demand:
`console/mermaid` (`src/fabry/mermaidEntry.ts`, the ~1.5MB diagram renderer), `console/ruff`
(`src/builder/ruffEntry.ts`, the Builder's Python formatter, which fetches `ruff.wasm` from
beside it — see Ruff under Dependencies) and `console/doc-print` (`src/docs/printEntry.ts`).
`src/ui/lazyScript.ts` is the one loader for the first two.

| Entry | Surface |
|---|---|
| `src/rossum/index.ts` · `src/netsuite/index.ts` · `src/coupa/index.ts` | content scripts |
| `src/popup/popup.tsx` | extension popup (Preact) |
| `src/console/index.tsx` | Console page — an app rail over ten apps |
| `src/background/index.ts` | MV3 service worker |
| `src/devtools/devtools.ts` · `src/devtools/panel.tsx` | DevTools "Rossum" panel |
| `src/sidepanel/index.tsx` | Chrome side panel |

### Content scripts

**Rossum** reads toggles from `chrome.storage.local`, builds a handler array from the enabled
features, and runs ONE MutationObserver over added subtrees. Each module in
`src/rossum/features/` exports an optional `init()` (inject CSS, add listeners; called once) and
`handleNode(node)` (called for every added element; must be fast, and a no-op when irrelevant).
To add a feature: create the module, add its key to `SETTINGS_KEYS` in `index.ts`, wire
`init()`/`handleNode()`, add a popup checkbox. Disabled features add zero overhead.

**The observer sees ADDED nodes only.** A feature targeting something the SPA mounts once, early
(the header is the case that found this), never sees it through `handleNode`: the content script
is `document_idle`, so that element already exists and no mutation ever reports it. Such a
feature's `init()` must sweep the current document — as `closable-tooltips` does for poppers
already open — and when the sweep needs settings, `index.ts` calls it AFTER `observe()`, or
anything rendered in between is missed by both. `org-name.ts` is the worked example.

**The organization's name and id** (`org-name.ts`, key `orgNameEnabled`, popup label "Org info",
event `sa_rossum_org_name`; shown as `<name>: <id> [<cell>]` in the header, `<name> · org: <id>
[<cell>]` in the Console — the cell is the organization GROUP's `deployment_location` without
its `prod-` prefix (clients and SAs only ever see production cells, and "prod" beside a Sandbox
chip read as a contradiction; any other prefix is kept), one more
GET after the organization, readable by admin, manager and annotator alike (measured 2026-10-12);
the name shows without waiting for it), since orgs in one group share a hostname AND a
white-labelled logo, so only the user menu (mounted by MUI only while open) said which one you are
in. `org-name` shows it in a one-line pill on the right of the header, just left of its buttons,
on EVERY screen, the review screen included; the Console's Dataset Management and Audit Log
connection bars append it too (`src/console/orgName.ts`, through `galaxyApi.get`; the signal lives
in `src/console/store.ts`). Both take it from `GET /organizations` and only when that lists
exactly ONE organization (`currentOrg` in `src/rossum/orgName.ts`, loaded by
`src/rossum/orgSource.ts` for both, so the two can never disagree) — `auth/user`'s `organization`
is the user's HOME org, which for a service or system user the session cannot even read (404). The
pill's placement is pure (`pillSlot` in `src/rossum/orgPillSlot.ts`): the rightmost gap between
the header's controls and text that holds the WHOLE name, searching leftwards from the buttons —
moved rather than cut, because names in one group share a prefix and differ at the end, which
truncation removes first. Only when no gap holds it all is it truncated (full name on hover), in
the rightmost gap still readable. It never picks a gap in the header's left half, and it hides
only when no readable gap (60px) is left at all — a name never disappears for being long. The pill
carries its own ground and inherits NO colour: the review screen's header is white but hands its
children white text, so an inherited `color` drew the name white on white. "Powered by Rossum"
(`[data-sentry-component="PoweredBy"]`, rendered inside the navbar's right-hand actions) is hidden
while the pill is on screen and restored the moment it is not. Each placement first measures with
it removed (`display: none`), closing its space; only when that leaves no room — on a narrow
header the buttons follow the branding and slide into the gap — does it keep its space
(`visibility: hidden`) under the pill. Measuring in the same order every time is what keeps it
stable: deciding one mode by the other's outcome made the two swap on every tick. Anchors are
`data-cy` hooks and the `<header>` holding `[data-cy="userpanel"]`; note `data-cy="file-name"` is
NOT review-screen-only — the document list's rows carry it too. The token is re-read every 1.5s so
an org switch re-resolves, with a generation counter against stale answers. The result is cached
in the Rossum tab's `sessionStorage` under `rossum-sa-extension-org:<FNV-1a of the token>` for 24
hours (`cachedOrg`, written by `orgSource.ts`), so a page reload names the organization without a
request — content scripts cannot read `chrome.storage.session` by default, hence the page's own
storage.

**The organization's environment** is a second, independent switch (`orgEnvEnabled`, DEFAULT
OFF, event `sa_rossum_org_env`) drawn by the same feature: a "Sandbox" / "Production" chip before
the name inside the pill (or alone, with the name off), and a 2px line under the header in the
chip's colour. Sandbox is `organization.sandbox === true` and nothing else (`currentOrg`); the
flag marks usage outside the fair-usage policy, so a test org without it shows Production —
which is why it is opt-in rather than shown to everyone. The chip copies Rossum's own Sandbox
chip (`#d5edf2` in `#70cce1`; Production `#fde2e1` in `#f44336`) and takes over from it: Rossum
draws "Sandbox" in the navbar's badge row and nothing for production, and while ours is on
screen saying Sandbox that chip is hidden with `display: none` — never moved, React owns it —
and comes back whenever ours is not. It is matched by its "Sandbox" label OR its
`MuiChip-colorInfo` class, since the label is translated; "Developer mode" is not an
environment, and is hidden on its own by `dev-mode-chip.ts` (always on): it only repeats the
popup's Dev features switch and costs header room on a small screen. The chip never truncates,
so the pill shows only in a gap that holds the chip plus 60px of name (or the whole pill, if
shorter — `pillMinWidth`). The line stays even when the pill has no room.

**NetSuite** and **Coupa** are self-contained single files with no observer. Coupa uses two
strategies: JSON from `#initial_full_react_data` (React pages), and DOM attributes with
`IGNORE_S_CLASSES` filtering (Rails pages).

Reloading the extension does NOT re-inject content scripts into open tabs — reload the tab.
And **a rebuild alone updates only the extension PAGES**: Chrome reads the Console, popup and
other pages of an unpacked extension from disk on every load, but keeps the content scripts and
the worker it loaded until the extension is reloaded at `chrome://extensions` (measured
2026-11-16 — a new tab after a rebuild still got the old content script). A page and a content
script can then be different builds, and an old content script draws data the new page wrote (an
Academy coach, since removed, showed "Acme AP · undefined" that way). After a rebuild, reload
the extension AND the tabs. **Injected UI must remove its nodes by reference, never by id**:
an orphaned script and its successor share a tab and the ids, so removal by id lets each delete
the other's elements (measured 2026-11-16: a tether vanished until a refresh).

### Console apps (`src/console/`)

An app-switcher rail over ten apps. Adding one touches three hardcoded switch points
(`apps.tsx` APPS, `Console.tsx` render switch, `boot.ts` `isValidApp`) plus `console/index.tsx`;
a gated one also goes in `boot.ts` `GATED_APPS`. The popup's Console view numbers the apps 1–9
for its keys, so a tenth has no number.
`Console.tsx` unmounts the app you leave — except CIB deploy, which stays mounted (hidden) once
opened, because its form, log and a deploy in flight live in component state.

- **Dataset Management** (`src/mdh/`) — Preact SPA over Rossum Data Storage: collections,
  records, a CodeMirror+JSON5 aggregation-pipeline editor, indexes, one import and one export
  wizard, and a Stages view that debugs a pipeline stage by stage. Signals in `store.ts`, REST in
  `api.ts`, plus an LRU cache, background prefetch and streamed export.
  **Search indexes are the exception: they speak Master Data Hub V2**
  (`{domain}/svc/master-data-hub/api/v2/datasets/{name}/search_indexes`), not Data Storage,
  whose `search_indexes/*` endpoints carry `Sunset: 2027-12-31`. V2 returns no operation id for
  writes, so progress is polled off the resource by `hooks/useIndexReconcile.ts` rather than
  `useOperationStatus`. Everything else in the app is still Data Storage.
  A collection created by `insert` rather than `collections/create` has NO search index at all —
  not even `default` — so `$search` against it returns zero rows with `status: completed`.
  Regular indexes differ per collection too: some carry a hidden wildcard index `__dynamic_index`
  on `{"$**": 1}` (so every scalar path is already indexed) and some carry only `_id_` (so every
  query is a full scan). What creates it is not established — treat it as an observation.
- **Audit Log Viewer** (`src/audit/`) — one generic shell driven by per-source descriptors in
  `sources/`. Only `audit_logs` is registered; the descriptor shape exists to host more.
- **Builder** (`src/builder/`) — a queue's schema as an editable grid, beside right-hand
  panels for a field, a native Rule, an MDH hook's settings and a custom engine's fields.
  **Public, with a `beta` badge** — NOT behind `experimentalUnlocked`: the owner gated it, then
  reversed that (`f7998e0`); its opens count as `sa_console_app_builder`. **Only the schema is
  staged**: field edits, the schema's name and the engine fields go into an undoable draft
  (⌘Z / ⇧⌘Z) and nothing reaches the org until Save, which runs local checks, the
  `modified_at` stale check, engine field creates and patches, schema validate and PATCH, then
  engine field deletes — the API refuses a datapoint without its engine field, and the delete
  of an engine field a saved schema still uses. A failed stage keeps the engine-field delete marks.
  **Everything else writes at once**, on its own click:
  - creating a workspace, a queue (with a copied, shared or empty schema) or a schema no
    queue uses;
  - deleting a queue, in a dialog: "Delete in 24 h" is a plain `DELETE` (Rossum's default; the
    queue stays listed in `deletion_requested`, marked Deleting) and "Delete now" adds
    `delete_after=0`, for good;
  - deleting a schema, which has no grace window: it is fetched first and its `{ name,
    content }` kept in memory (the last one only — never storage, lost on reload), so Undo
    can POST it back, under a new ID;
  - a rule's and a hook's own Save, each refusing when the object's `modified_at` moved since
    it was loaded (a hook PATCH replaces the whole `settings` object);
  - Revalidate: `content/validate` runs the annotation's formulas, hooks and rules as a
    reviewer's edit would; a `to_review` document is started first and handed back with
    `cancel` after.

  A picked annotation fills a Value column, and the open rule is evaluated on it by Rossum's
  INTERNAL `POST /v1/internal/rules/evaluate_rules` (the endpoint behind Rossum's own
  rule-editor preview; shapes read off its public web-app bundle, undocumented — see
  `ruleEval.ts`); it evaluates and saves nothing. Mr. Fabry's four assistants (rule, field,
  hook settings, whole schema) are read-only agent turns: a reply lands in the draft as one
  undoable edit (or in the open rule's or hook's editor), and only the user's Save writes it.
  Layout is tuned for a 13" screen (1440px): the grid drops columns while a panel is open
  rather than scroll sideways.
- **Galaxy** (`src/galaxy/`) — the live org as a 3D force graph on raw three.js + d3-force-3d.
  `3d-force-graph` is deliberately avoided: its ngraph engine uses `new Function`, which the
  Console page's MV3 CSP forbids.
- **Inspector** (`src/inspector/`) — read-only "what happened to this annotation, and why" as one
  progressively-filling Diagnosis Report: a deterministic evidence model and verdict
  (`evidence.ts`), then a Fabry narrative with `[e:<id>]` citations (`synthesize.ts`).
- **Fabry Chat** (`src/fabry/`) — chat over the Rossum Agent API at
  `${domain}/svc/rossum-agent/api/v1` (the `tools.rossum.cloud` service was retired on
  2026-11-03 and its chats were not migrated). Chats are scoped by the exact
  `X-Rossum-Api-Url` string, an unknown chat id answers 200 with no messages (never 404), and
  the service has no personas. **Two agents**, picked per message by `agent_id`
  (`streamMessage({ agent })`): the default `rossum` agent has the Rossum tools and skills;
  `sa-extension` (since 2026-11-20) has NO tools and no skills and answers only from the
  prompt — asked about the org, it writes a fake tool call as text and invents the result. So
  only callers whose prompt carries all their data send it: the MDH query and verify, MDH
  explain-empty, the Builder's hook and schema assistants, Architect titles and the Audit Log
  summary. The Builder's field and rule assistants write TxScript and stay on `rossum` for its
  skills. All agents share one chat history. **TODO**: once `sa-extension` gets tools of its
  own, move every caller to it and stop building the whole context into the prompt (schema
  fields, samples, audit rows, hook settings). There is **no 👍/👎
  feedback**: `PUT /feedback`'s `turn_index` addresses the raw stored history while
  `GET /chats` drops text-less tool-only steps, so a thread index mis-targets feedback on any
  tool-using turn (live-confirmed 2026-07-13). The plumbing was kept dormant for a year and
  deleted on 2026-08-20 — restoring it means restoring `chat.sendFeedback`,
  `agentApi.submitFeedback` and `thread.serverMessageIndex` from git, and it should wait for a
  stable per-message feedback id regardless. Plus **Architect**: per-org
  Markdown deliverables kept in a Data Storage collection, rendered as ONE scrolling
  specification (`components/SpecView.tsx`) and checked against live org state.
- **CIB deploy** (`src/cib/`) — deploys the Coupa Integration Baseline into the connected org.
  It bundles NO CIB content: at run time it reads the LATEST release of the public
  `rossumai/rossum-coupa-integration` repo (GitHub's `/releases/latest`), its prd2 org folder
  and `deploy/` settings from `raw.githubusercontent.com`, and compiles them in the browser into
  a create plan (`release.ts`). Only v2.x releases have `deploy/`; a release without it is
  refused, and the v1.x path through the deploy tool's `_config/` was removed (2026-11-02).
  **Nothing about the target is chosen**: the organization is the one `GET /organizations`
  lists (`currentOrg`) and the region is its group's `deployment_location`, both read by
  `readTarget` in `cib.ts`; when either is unknown the page shows an error and cannot run. The
  checkpoint stores the release tag, so a resume keeps the release it started with even after a
  newer one is published, and step 1 shows that release while the run ID has such a checkpoint
  (an older checkpoint without the tag resumes with the latest). `cib.ts`
  checks (read-only), then creates, patches and invokes, only on the user's Deploy click. It
  is **the one path that writes a whole configuration in one run** — not the only write path:
  the Builder, the DevTools panel's Save, the popup's Unlock, Dataset Management and SFTP write
  too, each one object or one collection per user action. Progress is a checkpoint
  document in the org's `_SA_EXTENSION__cib_deploy_runs` collection (the Coupa secret only as a placeholder),
  so a re-run with the same run id resumes; a complete deploy keeps it, marked `complete`, as the
  record of what was installed (and a run id with a complete record is refused). **Upgrade**
  (`upgrade.ts`) brings an installed org to the latest release by a three-way merge of the
  installed release (that record; without one, a tag the admin names or confirms from the page's
  closest-release guess, with the Coupa values read from the org's schemas), the latest one and the
  live org — lists of objects merge entry by entry on `id` or a `//` label: a
  change is applied only where the org still holds the installed value, a field the customer
  changed too is a conflict left alone, new objects are created, removed ones only listed. Check
  upgrade writes nothing; Upgrade runs under `cib-upgrade-<tag>` and its run becomes the new
  record. The
  optional Coupa check function is a hook the user deploys and tears down by hand.
- **Academy** (`src/academy/`) — the onboarding training, behind `experimentalUnlocked`: ONE
  fictional client project (Acme Freight AP) in six missions, built by the trainee in their own
  org. Every task is checked by finding the run's own objects by exact name (`?name=` is exact
  on queues and rules) and reading their shape, and a failed check says what to fix. The pure
  core is `src/training/` (`track.ts` curriculum, `checks.ts` assertions, `load.ts` reads,
  `progress.ts`). **The Academy page is the whole of it** (owner, 2026-11-18): the coach card on
  Rossum pages, its tether and the page-world save signal were removed, so checks run when the
  page opens, on window focus and on Check now — nothing in a Rossum tab. Every run gets a code (`barge-17`), and the
  names follow a fake Acme convention built from it — `AF · AP Invoices · barge-17`,
  `af_vendor_master_barge_17`, `AF · PO required · barge-17` — so a new run leaves an old run's
  objects out of every check. Start over asks whether to delete the run's objects or keep them.
  Progress (with the run code) lives in THIS browser only; "Continue an earlier run" takes a
  run code and re-derives progress from the org. Checks re-read every mission up to the current
  one, so undone work (a deleted queue — Rossum keeps it 24 h as `deletion_requested`, still
  answering `?name=`, and the check treats it as gone) makes its mission incomplete again. The Academy's Open Rossum always opens Documents
  (owner, 2026-11-16) — Rossum has no `/queues` page — so the trainee learns the way. A task is complete exactly while its latest
  check passes — no remembered passes, no "changed" state (owner, 2026-11-16) — and a mission
  opens once every earlier one is complete. Spec:
  `2026-11-13-academy-client-project-design.md`.
- **rdc** (`src/rdc/`) — the **deployments UI**, behind `experimentalUnlocked` like the Academy
  (`gated` in `Rail.tsx`; `boot.ts` keeps the gated set, so a locked boot or re-lock falls back
  to Dataset Management). The connected org is the target: the one organization
  `GET /organizations` lists (`currentOrg`), else the page says so and stops. The admin chooses
  one source org and gives a token for it (checked with one read, kept in component state only,
  never stored); rdc's sync engine, compiled to WebAssembly, then reads BOTH orgs into one
  project with `sync({ noPush: true })` and shows rdc's log (ANSI colour rendered by `ansi.ts`)
  and the counts per kind. **A read changes no configuration, but the page writes rdc's sync
  state**: rdc does no storage I/O for it (owner, 2026-11-12); `keepStateInOrgs` (`deploy.ts`)
  hands `project.useStateStore` the page's store (`stateStore.ts`), which keeps each env's
  opaque snapshot in that env's OWN org — the source's in the source org with the typed token,
  the target's in the target with the session — as one document
  `{_id: 'chrome-sa-extension/rdc-deployments/<targetOrgId>/<env>', rev, snapshot: <base64>}` in
  `_SA_EXTENSION__rdc_state`, so lockfiles and trees survive a refresh. Every Data Storage call of
  this page goes through `dataStorageFor`, whose base is `dataStorageBaseOf` — rdc's
  `derive_data_storage_base`: an `api.` host prefix is dropped, so a source at
  `https://api.elis.rossum.ai` talks to `https://elis.rossum.ai/svc/data-storage/api`. Load is one `find` by
  `_id`; save is one `insert_one` (first) or `replace_one` filtered on `{_id, rev: expectedRev}`
  — a compare-and-swap, `false` when another run moved the rev. A failed or answerless write is
  settled by reading back; anything else throws. Snapshots over the 16 MiB document limit are
  refused by name and size; a document of the old blob format counts as absent, and its first
  save replaces it and deletes its `<key>/<env>/blob/…` documents. Never log a snapshot. A build
  without `useStateStore` stays in memory and says so, with Plan and Write disabled. Every target read moves rdc's
  base, after which rdc no longer sees an edit made directly in the target, so the target is read
  twice: a `dryRun` (loads the stored tree, writes nothing), then the pull; **the source read runs
  at the same time** as that pair (`Promise.allSettled`): when one fails the other finishes (rdc
  cannot abort a sync, and a finished read has saved its state) and the error names both
  outcomes; prompts from the two queue and are answered one at a time, each labelled with its
  org; leaving the step answers every queued prompt `null` and starts no further run. The mapping
  is loaded before both and saved after both. The files that differ
  are added to a `kind: 'directEdits'` document (paths only) that a finished Write empties. rdc holds a Web
  Lock `rdc:<api_base>:<org_id>` per run; `runErrorFor` (`core.ts`) words its errors. A prompt rdc
  raises is shown with its choices and the last log line; Cancel, or leaving the page, answers
  `null`. The page also stores the chosen source (URL, org id, org name, short name; never its
  token): a `kind: 'source'` document upserted into the connected org's hidden
  `_SA_EXTENSION__rdc_deployments` collection (`sourceStore.ts`) and loaded on the next visit;
  when Data Storage refuses, the page says so and keeps the source for the visit only. The source
  token carries from the source form to step 1 in memory and is forgotten when the deployment is
  left. A finished read's project is owned by `App.tsx` and freed when replaced or left.
  **Plan** works on a scratch copy, `new rdc.Project(project.files())`, with no Data Storage
  state (nothing is saved): `migrate(source, target, { mirror, carry })` for real there, then
  `sync(target, { dryRun: true, interactive: false })`, whose `CycleOutcome.plan` is what Write
  would send to the org — an earlier write's unpushed leftovers included, which migrate's own
  result cannot show (its `ObjectChange` describes the target TREE). The read's project is not
  touched until Write. **Review** lists `plan.items` by change (created, updated, deleted —
  rdc asks before it deletes —, both changed, read back), `plan.recovered` and `plan.problems`,
  with rdc's dry-run log in a `<details>`; it never parses log lines. It also warns, first,
  about every direct edit whose object (rdc's `MigrateFile.kind`/`.slug`) the plan sends
  (`plan.ts` `overwrittenEdits`): the deployment
  overwrites them. **Hooks' token owner** (owner, 2026-11-13): rdc never carries `token_owner` across
  envs, and its store-extension install (`POST /hooks/create`, rdc `build_install_body`) refuses
  a hook without one, so when the plan creates a hook with `extension_source: "rossum_store"`
  (`tokenOwner.ts` `storeHookCreates`) Review asks which target user owns the hooks' tokens
  (`users.ts`, `GET /users` with the session) and keeps Write disabled until one is chosen. The
  choice is written as `[hooks."*"] token_owner` into `envs/target/overlay.toml` before the
  migrate — in Plan's scratch copy (`runPlan.ts`, which plans again on a change) and in Write
  (`writeTokenOwner`) — so it is persisted with the target's state and pre-selected next time;
  it then applies to every hook the deployment writes. There is **no per-object Keep** (owner, 2026-11-03), and Write never puts
  target files back. **Write**, after the admin types the org's name, runs the migrate for real
  on the read's project (which drops the page's plan), then `sync(target, {})` — the app's only
  push, and **never with `allowDeletes`**, so rdc's delete gate asks first. Done lists
  `CycleOutcome.skipped` with rdc's reasons; a direct-edit warning is cleared exactly for an
  object the plan sent and `skipped` does not name (`remainingAfterWrite`; pruned files carry
  the same identity). rdc leaves `.rdc/mapping.toml` to the host, so the page keeps one `kind: 'mapping'`
  document **per source org** (filter `{kind, domain, orgId}`: a read of another source scaffolds
  an empty mapping, which must not overwrite this one's rows); a mapping that cannot be loaded
  or saved fails the read. The direct-edit list's load-merge-save runs under a Web Lock of the
  page's own, so two tabs cannot drop each other's additions; between browsers there is no
  compare-and-swap. `runs.ts` counts the page's runs in flight, so a lock refusal while an
  abandoned read is still finishing says "this tab", not "another tab". Both methods are feature-detected
  (`typeof … === 'function'`); without them the page says so and writes nothing. Still work in
  progress (`WIP` in `deploy.ts`): picking single objects, line-by-line diffs, hook secrets
  (none are sent), own values and the deployment history.
  Design: `2026-10-27-rdc-deployments-design.md`, with `2026-11-03-rdc-data-storage-state-design.md`
  for the state, the key and direct edits.
  **The wasm is an OPTIONAL dependency**, `@mrtnzlml/rdc-wasm` on GitHub Packages (`.npmrc`
  maps the `@mrtnzlml` scope there). That registry needs a token even to install a public
  package, so without one `npm ci` skips it and exits 0, and `build.js` builds without it (the
  app then says it is not in this build). PR CI has no token and builds without it; the
  **Release** workflow installs it with the `RDC_WASM_TOKEN` secret (a classic token with
  `read:packages`) and fails if `dist/` lacks the wasm, so the Web Store build always has it. To
  have it locally, put a classic token with `read:packages` in `~/.npmrc` as
  `//npm.pkg.github.com/:_authToken=<token>` (never in the repo's `.npmrc`), then `npm
  install` and build. `build.js` copies `rdc_wasm.js` + `rdc_wasm_bg.wasm` to
  `dist/console/rdc/`. **An unreleased rdc**: build it into the git-ignored `.rdc-wasm-local/`
  (commands in the data-storage-state spec, §7) and run `RDC_WASM_DIR=.rdc-wasm-local/pkg npm run
  build` (and `npm test`); never `npm link` or `npm install <path>`, which rewrite `package.json`. **To bump**: `npm install @mrtnzlml/rdc-wasm@<version>` with the token,
  and re-read the package's `rdc_wasm.d.ts` — `src/rdc/wasm.ts` keeps a hand-written subset of
  it, because tsc must pass without the package. For the same reason the glue is loaded at
  run time with `import(chrome.runtime.getURL(…))`, which esbuild leaves alone in the iife
  bundle.
- **SFTP** (`src/sftp/`) — browse the SFTP servers an org imports from and exports to.
  Public, with no badge: the experimental gate was removed (2026-12-28). **An extension cannot open a TCP socket**
  (`chrome.sockets` is Chrome Apps only, Direct Sockets is for Isolated Web Apps, and `fetch`
  speaks HTTP), so every SFTP call runs in a **helper hook** in the connected org: a function
  hook (`helperCode.ts`, Python 3.12), active, subscribed to `invocation.manual` ONLY and
  attached to no queue, so Rossum never runs it on a document. The Console calls
  `POST /hooks/{id}/invoke` with `{ops}`; one call is one SSH session (connect, check the
  pinned host key, sign in, run the ops in order, close), and every change ends with a fresh
  listing in the same call. **One hook per saved server** (`servers.ts`): `settings` hold
  `kind: 'sa-extension-sftp'`, host, port, user, sign-in method and the pinned host key; the
  password or private key is in `secrets`. Measured 2026-11-19: GET answers `secrets: null`,
  PATCH MERGES secrets, and only `/invoke` hands `settings` and `secrets` to the function —
  `/hooks/{id}/test` passes neither, so it cannot be used. Nobody can read a saved password
  back, but anyone who can open the Console for the org can use the server. The hook runs with
  `third_party_library_pack: 'professional_services'`, which ships `paramiko` 3.5.1 (the
  default pack has no SSH library; measured 2026-11-20), so nothing is installed at run time;
  each hook also carries a `description` saying what it is and how to remove it. A fresh or
  patched function answers "Initializing" for a few seconds; `api.ts` `invoke` waits that out
  (not a 429, which is never retried). **Rossum stops waiting for a function after its
  `timeout_s`, 30 s**, answering "Read timeout on endpoint URL" — so the helper caps the TCP
  connect at 10 s for ALL of the host's addresses together (`socket.create_connection` would
  wait 10 s per address, and a host with three addresses hit exactly 30 s), and a server that
  does not answer is reported with the helper's outbound IP, to allowlist. The helper RETURNS
  errors as `error` rather than raising them, because a raised one reaches the Console only as
  "Hook invocation failed". **Files of any size move in 3 MB parts** (`transfer.ts`), one call
  each, because a Lambda request and answer are capped near 6 MB and base64 adds a third: a
  download joins the parts in the Console; a multi-part upload writes a hidden `.<name>.part`
  (never listed) that its last call renames over the target, so an interrupted upload leaves no
  half-written file under the real name. Measured 2026-11-20: 3–5 s per part, so about a
  minute for 50 MB; Cancel stops between parts. The preview reads only the first 512 KB — except
  an image or a PDF (`mediaOf`, by extension), which it reads whole up to 10 MB and shows from a
  blob URL: an image in an `<img>` (so an SVG's scripts never run), a PDF in Chrome's own
  viewer in an `<iframe>` with `#navpanes=0&view=FitH`, as the DevTools panel's preview does
  (the extension CSP's `object-src 'self'` would refuse an `<embed>` of a blob). A PDF widens
  the pane, and both get Open in a tab. The
  first successful call pins the host key; a helper whose code or library pack is older than
  the build (`stale`) is PATCHed BEFORE its next call, so the call runs current code (PATCH
  merges `config`, keeping `timeout_s` and the rest). A later key change stops every call until
  the user clicks "Trust the new key". A running call covers the file list with a card saying
  what it does and the elapsed seconds (a transfer adds MB done and Cancel). Every listing is
  `depth: 1`: it brings its subfolders' listings too, kept for the visit, so opening a folder
  seen before shows it at once and refreshes it quietly ("Refreshing…" on the toolbar, no
  card); an answer for a folder the user has since left only fills the cache. **Large
  folders**: the helper keeps up to 64 READDIR requests in flight across the folder and its
  subfolders (`_listdir_many`, on paramiko's internal request API), because `listdir_attr` waits
  one round trip per ~100 names — measured 2026-12-29 on OpenSSH 8.4 at ~160 ms away: 32,293
  names in 3.5 s instead of 50 s, past Rossum's 30 s. Subfolders together bring at most 20,000
  names (`MAX_CHILD_ENTRIES`, for the ~6 MB answer cap); one over the budget is listed when
  opened. The table sorts and filters in a `useMemo` and draws only the rows in view above 300
  (`rowWindow`, spacer rows for the rest): 50,000 rows render and sort in under 50 ms. The first view
  lists
  the org's servers (Add, Edit, Remove — Remove deletes the hook, never files); "SFTP servers"
  in the bar goes back to it, and there is no disconnect. Opening a server shows the arrival
  strip (`arrivals.ts`: files per day over 14 days, weekdays with none after the first
  arrival called out), the file list, and a preview pane (`preview.ts`: CSV as a table, text
  as text, binary refused). Besides list, download, upload, delete and rename, the helper has four
  folder ops: `find` (names containing a string, below the given folders), `mkdir`, `count` and
  `rmtree`. `find` and `count` read breadth first (`_walk`, `WALK_BATCH` folders per parallel
  read); `rmtree` goes depth first. All three stop at `BUDGET_S` = 20 s, counted from the call's
  start (connect and sign-in included) and checked between READDIR replies too; a folder whose
  listing did not finish counts as not read. `find` answers with the folders left (`unreached`),
  `count` with `complete: false`, `rmtree` with `done: false`, so the Console continues in a new
  call. `find` stops at `MAX_MATCHES` 2,000 and lists at most `MAX_UNREACHED` 2,000 unreached
  folders; the Console adds up the ones past that (`unreached_total` minus those listed) and keeps
  a warning naming them, so such a search never reads as complete.
  **Search**: a switch joined to the left of the name field, "This folder" (filters the listing
  as you type, no call) or "+ Subfolders" (`find` from the open folder, on Enter or 700 ms after
  the last key from 3 characters; one search runs at a time, and text typed meanwhile searches
  when it ends, dropping the older answer); results add a Folder column, a note says how many folders were not reached with a button to search just
  those, and Cancel only drops the answer (a call cannot be stopped). **New folder** is an inline
  row in the table; `folderNameProblem` checks the name against the listing before any call.
  **Delete folder** first `count`s (files, folders, and the first 5 top-level items, folders
  first, by name), then an
  `alertdialog` asks "Are you sure?" with the totals, Cancel focused so Enter never deletes;
  `rmtree` then repeats, one call each, until `done`, with a Stop between calls, and ends on an
  error or a call that deleted nothing. An incomplete count makes the button say "at least", and
  the done note counts what the `rmtree` calls deleted, not the count. It deletes depth first as it walks, so a stopped run
  leaves a smaller tree. `_deletable` refuses an empty, absolute or `.`/`..` path, and the root
  must be a real folder by `lstat`. A link READDIR reports is not walked, and `rmtree` also
  `lstat`s each subfolder before entering it, so a server whose READDIR reports a link's target
  only gets the link removed.
  **Folder sizes on request** (owner, 2026-12-30), in place of the overview card and its
  whole-server count, which made browsing slow on a large server. Between the arrivals strip and
  the file list is ONE line, 24 px in every state: on the left `<n> folders · <n> files ·
  <size> in this folder`, from the open folder's listing (direct entries; title: not its
  subfolders); on the
  right the folder sizes' state and its one button — `Measure folder sizes`; while measuring a
  spinner, "Measuring folder sizes…" until the first answer, then "· ≥ <size> so far", and Stop;
  `Folders: <size> · measured <age> ago` (plus "· changed since") and Measure again; or `Folder
  sizes stopped|failed · ≥ <size>`, the error as `title`, and Continue. The size is the sum over
  the open folder's subfolders. The table is Name, Size, Modified and actions; a folder row's Size
  is its RECURSIVE size and a share bar once measured, a spinner and muted "≥ n" while read,
  "waiting" before it is reached, muted "≥ n" when its measure stopped or failed, else a
  `Measure` link, always shown. Size sorts folders by measured size, an unmeasured one as 0.
  **Nothing runs without a click**: Measure folder sizes surveys the open folder, a row's
  Measure that folder. The helper's `survey` op (beside `count`, which Delete folder keeps) reads
  breadth first to `BUDGET_S` and returns one row per folder read about its DIRECT files,
  `{path, files, bytes}`, plus `unreached`, `unreached_total` and `skipped` (PATHS, unlike
  `find` and `count`); rows, `unreached` and `skipped` together stop at about 4 MB of JSON, the
  rest going to `unreached`. The Console continues from `unreached` call by call until none is
  left, Stop (the call in flight finishes and its answer is kept) or an error; a call that reads
  nothing and leaves the same folders ends it with an error. `survey.ts` (pure) merges answers
  and `rollupChildren` sums each folder's subtree. **One survey call at a time across the
  Browser, and only while no user call is in flight** (`turn`, re-checked after the shared
  stale-helper PATCH): a user call never waits for one, so a server sees at most one survey
  session beside the user's. Surveys stay outside `busy`: no busy card, no "Refreshing…". Kept
  surveys are one per root in component memory for the visit (`Map<root, Survey>`); a row's
  numbers come from the deepest kept survey covering it, so a measured folder opened again shows
  its sizes at once, and starting a survey drops the kept ones strictly inside its root. The line
  speaks for every survey covering the open folder or one of its subfolders, a row's own
  included: Stop stops all of them and Continue resumes them from their frontiers. A change made
  through the app marks covering surveys "changed since"; nothing is remeasured by itself. On a
  server allowing one session per user a user call may fail meanwhile; while a measure still runs,
  its error then says sizes are being measured and the banner adds Stop measuring. Leaving the
  server drops everything, and nothing is saved. Sizes use B, KB, MB, GB and TB
  (`formatSize`). Specs: `2026-12-30-sftp-folder-sizes-design.md` (mockup beside it), a delta on
  `2026-12-29-sftp-search-and-folders-design.md`, a delta on `2026-11-20-sftp-console-app-design.md`;
  it replaces `2026-12-30-sftp-folder-overview-design.md` and
  `2026-12-30-sftp-overview-auto-count-design.md`, neither of which reached a release.

**Help window** (`src/help/`) — A movable, resizable floating window showing in-app help for pages
that opt in. The window itself (`HelpWindow`) is a shared component; help content is per-app.
`HelpFigure` renders the real UI components frozen as figures with numbered pin callouts at the
top-right corner of each target (set by `data-help` attributes on the live components). Figures
scale to fit the window width. `tests/cib-help.test.tsx` asserts every callout target resolves; a
missing `data-help` target renders no pin (only its note). The window's rectangle is remembered in
`helpWindowRect` (default: 480px wide, docked right at y=48, h = vh − 48 − 12; min 360×320). Renaming
a `data-help` attribute breaks the test, not the render.

Auth: the popup (or the worker) runs `readAuthInfo` in the Rossum tab via
`chrome.scripting.executeScript`, stages a single-use `consoleAuth_<uuid>` in
`chrome.storage.local`, and opens `console/console.html?authId=…`. The Console reads and
immediately removes it, then keeps credentials in `sessionStorage`, so the token is never left at
rest. A 24h TTL sweep purges entries that were never consumed.

### Other surfaces

- **Service worker** — three jobs: stage auth and open the Console for the legacy MDH web app (a
  content script cannot `chrome.tabs.create` an extension page); be the ONLY sender of usage
  events; scope the side panel per tab.
- **Popup** — detects the site and dims irrelevant sections. All tab IO goes through
  `chrome.scripting.executeScript`, never `tabs.sendMessage`, so popup actions survive
  content-script orphaning across upgrades. On Rossum tabs it widens to show the MDH provenance
  card, and warns when the open annotation is held in `reviewing` by another user — one-click
  Unlock is `PATCH status:'to_review'`, the only non-holder-capable release.
  Off Rossum, NetSuite and Coupa it shows `OffSite.tsx` — the open Rossum tabs, named by
  the org-name feature's cache in each tab, with Console and token per row and Enter / 1–9
  to switch (or, with none open, the recently visited organizations). On a Console tab it
  shows `ConsoleView.tsx`: that tab's org and its apps in the rail's order (both read
  `src/console/apps.tsx`). It reaches the Console tab with
  `chrome.extension.getViews({ type: 'tab', tabId })` and switches its app with the
  `sa-console-set-app` event (`src/popup/consoleTab.ts`). The unlock notice takes the line
  under the header off-site and the footer's left group on a site — never a footer item.
- **Side panel** — hosts the *same* `MdhProvenancePanel` component as the popup; it exists
  because a Chrome popup closes on blur. Scoped to Rossum tabs by the worker.
- **DevTools panel** — shows and PATCHes the API resource behind the current Rossum page. Auth
  via `inspectedWindow.eval`; in-panel tabs, a GET-only request bar, Copy as curl, inline
  resource-name hints, diff→confirm→PATCH save. Read-only resources hide Save; every
  sub-resource is read-only except an annotation's whole `/content`, which is shown without
  its duplicate `results` tree and saved with `PATCH /content`. A toolbar under the tabs
  holds view controls — Soft-wrap (Alt+Z) and, on queue, hook, schema and rule tabs, a version
  rail diffing each version against the one before it; the bottom bar is for requests only.
  The request bar's placeholder names the active tab's GET, and an (i) on the active tab opens
  every GET behind its JSON (`RequestInfo.tsx`, from the tab's `requests` log written by
  `loadResource`): a lookup that only finds the object (a queue's `schema` link), then the one
  whose result is shown — or that a cached copy was served and no request was made.
  Nothing leaves the browser.

## Safety invariants

Enforced by tests, not by convention. Do not weaken them.

- **Write boundary** — Fabry Chat is strictly read-only. ONLY `src/fabry/architect/**` (the
  implement loop) may send `mcp_mode: 'read-write'`, and only the transport
  `src/agent/agentApi.ts` may name it. There is **no server-side write-lock** — the backend
  honours whatever the client sends, so the boundary is entirely client-side. Guarded by
  `tests/fabry-write-boundary.test.ts` plus a `dist/` grep.
- **Training never mutates** — no request the Academy makes can change the org,
  with ONE exception: Start over › "Delete them and start a new run" (owner, 2026-11-16), in
  `src/academy/cleanup.ts`, on a confirmed click, deleting only the current run's own objects
  found by exact name (never a hook another queue uses, never a schema another queue uses, never
  the workspace). "Read-only" is not the same as "only GETs": the dataset checks POST to Data
  Storage's `collections/list` and `data/aggregate`, because that service takes queries as JSON
  bodies — do not "fix" them into GETs (they would 404). Guarded by
  `tests/training-write-boundary.test.ts`, which looks for mutating endpoints and verbs, not for
  non-GET requests.
- **Usage data** — the worker is the only sender, gated on `usageConsent === true`. Events are
  name-only by construction (no caller can supply a field), so the leak guard is structural.
  Adding an event means adding it to `EVENT_NAMES` **and** to `PRIVACY.md` in backticks; a test
  enforces the pairing. Only `src/usage/ga4Config.ts` may name `google-analytics.com`.
- A **read-only agent framing** (standing notices) is defense-in-depth, never a
  guarantee.
- **No customer identifies itself in this repo.** It is PUBLIC and shipped to the Chrome Web
  Store, so every fixture, comment, spec, commit message and PR body has to be readable by the
  customer sitting next to the one it came from. That covers organisation names, their
  `<org>.rossum.app` hostnames, the name of one of their hooks, and their dataset naming
  convention — a distinctive prefix identifies an org as surely as its name does. A bug found on
  a real org is described by its SHAPE: "ninety collections sharing a long prefix", "a hook whose
  cascade sits under the legacy `configs` key" — never by whose org it was. Use the placeholders
  already in the suite: `acme` / `example` / `x` / `y` / `org`, and `partner-sandbox.rossum.app`
  where a realistic host is wanted. `elis.rossum.ai` is Rossum's own dashboard, not a customer.
  **Deliberately NOT test-enforced**, unlike everything else in this section: the only mechanical
  check is a denylist of customer names, and committing that list to a public repo is precisely
  the disclosure it would exist to prevent. A positive check (hosts must match the placeholder
  allowlist) catches hostnames but not an `acme_po_north_uat`-shaped name, so this one is
  read-and-comply — grep the diff before pushing, and remember that a merged commit cannot be
  taken back out of a public history.
- **Retiring a feature must never delete customer data** — stop reading a field, do not drop it.
- **Every hand-written class contains a hyphen.** `minify: true` shortens CSS Modules' local
  class names to one or two characters in each emitted module sheet (`app.css`, `popup.css`, …),
  and esbuild guarantees those are unique only among THEMSELVES — not against hand-written
  classes. A generated `.k` once painted a 320px blurred hero blob across the Inspector's
  `class="k"` cells, and a generated `.on` an empty square on every active segmented control.
  A minified name never contains a hyphen, so a hand-written class with one cannot be hit;
  asserted against the BUILT sheets by `tests/css-class-collision-boundary.test.ts` (see CSS
  Architecture).

## Conventions & traps

- **Pure core, impure glue.** Geometry, prompts, parsers, state machines and decisions live in
  DOM-free unit-tested modules; DOM and network wiring is a thin layer over them.
- **One home per grammar.** Annotation-URL parsing lives only in `src/rossum/annotationUrl.ts`,
  MDH placeholder syntax only in `src/mdh/placeholderSyntax.ts`. `src/popup/tab-readers.ts` keeps
  a deliberate copy, because its functions are serialized into the page by `executeScript` and
  cannot close over an import — both carry a comment saying so.
- **Additive keys and sibling documents** keep older builds working; that is the migration
  convention for the Architect's Data Storage collection.
- **jsdom has no layout.** CSS geometry, scroll and overflow bugs pass every test. Measure in a
  real browser, or with a scratchpad harness that links the live stylesheet.
- **Writing `scrollTop` to a non-scrolling element is accepted and silently ignored** — no error,
  no movement. Which element owns the scroll range depends on the layout, so measure both
  candidates; `view.scrollDOM.scrollTop` on CodeMirror does nothing in several layouts here.
- **A raw control byte makes a source file binary to git AND invisible to grep** — `git diff
  --numstat` reports `- -` and ugrep skips it, so a whole component can go unreviewed. Write
  escapes, not literal bytes; `file <path>` must not say `data`.
- **`chrome.storage.local.get([keys])` returns only the keys you ask for** — a preference written
  but missing from the boot read list reads back `undefined` for ever.
- **A listener must be owned by the effect that owns the element**, or a remount leaves it bound
  to a destroyed node — silent, and invisible to unit tests.
- **Deleting dead CSS has three traps, all silent, none visible to jsdom.** (a) A rule whose
  selector *list* is grouped must lose only the dead selectors — deleting the whole rule
  detaches the survivors from their block, and braces still balance afterwards. (b) A selector
  is dead when it names *any* class no code emits, not only when every class is dead:
  `.live .dead` matches nothing either. (c) Splicing a note into an existing CSS comment closes
  it early, and the orphaned prose then swallows the next rule. Verify by comparing Chrome's own
  CSSOM (`sheet.cssRules`) before and after, plus computed styles over real markup — a
  hand-rolled CSS parser is what these traps defeat.
- **`CSSStyleRule` has a `cssRules` property** (empty, there for CSS nesting), so `if
  (r.cssRules) recurse()` descends into every ordinary rule and records none. Test
  `selectorText` first when walking a stylesheet.
- **esbuild READS `tsconfig.json`**, so a compiler option can change what ships (see
  `alwaysStrict` under TypeScript). Verify a "types only" change by diffing built output.
- **A test that names or walks a source file by extension goes blind when that file is renamed**
  — and blind looks exactly like passing. `tests/fabry-write-boundary.test.ts` once passed while
  ignoring four `read-write` mentions in the transport it exists to guard. Three shapes do it: an
  extension filter, an allowlist literal, and a direct `readFileSync`. Mutation-test a guard
  after touching what it scans.
- **A source scanner that works LINE by line goes blind the moment a statement wraps.**
  `tests/dead-code.test.ts` stripped import lines with `!/^\s*import\s/`, so a wrapped import
  left its member names on continuation lines the filter could not see — the declaration then
  counted as a use and every unused import in a wrapped statement passed. It was already blind
  on 48 statements before Prettier, and would have been on 125 after. Strip whole STATEMENTS
  with a newline-spanning regex, the way `importGraph` in the same file always did. Proven by
  mutating one unused import and checking both line shapes; if a guard only fails in one of
  them, the guard is the bug.
- Guard Chrome-only APIs for jsdom (`CSS.escape`, `scrollIntoView`), and use the repo's own tween
  (`src/mdh/smoothScroll.ts`) for navigation jumps rather than `behavior: 'smooth'`, whose
  duration scales with distance (measured ≥1481ms vs 198ms).
- **A 429 is never "empty" and never retried automatically.** The Inspector, Galaxy, Builder and
  popup-provenance transports throw `rateLimitError` from `src/net/rateLimit.ts` (the DevTools,
  Dataset Management, Audit, changelog, Academy and content-script transports do not yet), and
  code that maps an error to an empty result (`safe()` in the Inspector, `loadSchemaForQueue` in
  the popup, the Builder's side lists) must let a 429 through or record it. The Inspector's
  queue lists use `safeList()`, which returns a `RATE_LIMITED` marker for their OWN 429, so
  another request's 429 cannot make a 500 read as throttled; the Builder records which side
  list failed, so its banner's Retry reloads exactly those. The user retries — Refresh, reopen,
  Retry. The API ignores `fields=` on list endpoints (measured 2026-10-13), so a "cheap" list
  check downloads every full object; `/queues/{id}?fields=hooks` and `/schemas?queue={id}` are
  the small ones.

## Chrome Storage Keys

- **Feature toggles** — `schemaAnnotationsEnabled`, `expandFormulasEnabled`,
  `expandReasoningFieldsEnabled`, `scrollLockEnabled`, `resourceIdsEnabled`,
  `orgEnvEnabled`, `netsuiteFieldNamesEnabled`, `coupaFieldNamesEnabled` — all DEFAULT OFF,
  since an absent key reads as disabled. **`orgNameEnabled` is the one exception and defaults
  ON**: absent means enabled and only an explicit `false` disables it, so it is read as
  `!== false` in `src/rossum/index.ts`, `src/console/index.tsx` and the popup — all through
  ONE helper, `orgNameOn` in `src/rossum/orgName.ts`, since the popup coercing it
  (`!!vals[key]`) showed the switch off while the feature ran. It is also the one key read on
  BOTH sides: it governs the header name and the Console's connection bars. `closable-tooltips`,
  `dataset-mgmt-suggest`, `track-viewed` and `dev-mode-chip` are always on, with no toggle and
  no key.
- **The one gate** — `experimentalUnlocked`: 5 quick clicks on the popup's version hash, hiding
  the rail apps marked `gated` in `apps.tsx` (Academy, rdc), mirrored live via `chrome.storage.onChanged`.
- **Auth staging** — `consoleAuth_<uuid>`: single-use, 24h TTL, removed on read.
- **Global prefs** — `mdhPipelineWidth`, `mdhSidebarWidth`, `mdhUploadsColumnWidths`,
  `mdhOverviewChartsScale`, `mdhResultsView`, `mdhStages*`, `mdhStatsMode`,
  `mdhShowHiddenCollections`, `mdhProvenanceFilter`, `fabrySidebarWidth`,
  `fabryArchDocView`, `fabryArchRailOpen`, `fabryArchRailWidth`, `fabryArchPdfOptions`,
  `devtoolsLineWrap`, `builderPanelWide`, `helpWindowRect`.
- **Per-tab navigation**, read session-first from `sessionStorage` with a `chrome.storage.local`
  seed (`src/console/tabState.ts`), all content-free — `consoleActiveApp`, `mdhActiveView`,
  `mdhSelectedCollection`, `mdhActivePanel`, `mdhOpsSearch`, `fabryActiveChat`, `fabryMode`,
  `fabryArchitectActive`.
- **Other** — `mdhLastPipeline::<scope>::<collection>` (per org and per collection),
  `auditActiveSource`, `auditFiltersBySource`, `rossumViewedAnnotations` (cap 12),
  `academyProgress` (per org origin, cap 3).
- **Usage** — `usageConsent` (`true`/`false`/**absent**, where absent means never answered),
  `usageClientId` (minted lazily by the worker on the first event, deleted on revoke),
  `usageAsked`, `usageDeclinedAt` and `usageDeclines` (a "Not now" is asked again every 180 days; never
  after "Don't ask again", offered only on a re-ask, or after turning it off; `usageDeclines` 1 is
  "not now", 2 is "never"; `src/usage/consentRule.ts`); plus
  `usageSessionId` in `chrome.storage.session`.
- The Builder persists only `builderPanelWide`; the schema it keeps for Undo after a delete is
  a signal, never storage.
- Galaxy, CIB deploy, rdc and SFTP persist nothing on the device (CIB keeps its credentials in component
  state only; its checkpoint lives in the org; rdc's sync state lives in each org; SFTP's servers are hooks in the org, and its
  folder sizes live in memory for the visit). SFTP keeps only
  `sftpLocation` (the open server's hook id and folder) in the tab's `sessionStorage`, so a
  refresh reopens that folder; never `chrome.storage.local`, since a path is customer data. Chat content, and Architect deliverable text, versions and
  transcripts, never touch storage — they live in the org's own Data Storage collection.
- **Orphaned** keys, read and written by nothing, deliberately left in existing profiles:
  `trainingUnlocked`, `trainingProgress`, `fabryArchSplitRatio`, `fabryArchConsoleHeight`, `fabrySidebarOpen`,
  `usageSnapshotDay`, `inspectAnnotationEnabled`, `rawObjectEditorEnabled`,
  `fabryDeepVerifyEnabled`, `fabryArchitectImplementEnabled`, `annotateForMeEnabled`,
  `inspectorRecents`, `consoleInspectorAnn`.

## CSS Architecture

**Every style we write is a CSS Module** (`*.module.css` beside its component, imported as
`styles` and used as `styles.x`), on every surface: Console, popup, side panel and DevTools panel.
The hand-written monoliths (`console.css`, `popup.css`, `panel.css`, `sidepanel.css`) are gone
(2026-11-19, spec `2026-11-19-css-modules-everywhere-design.md`), because a hand-written global
class could collide with a minified module name — see the hyphen invariant below.

Each bundle that imports modules gets one sheet from esbuild, linked LAST by its page:
`dist/console/app.css`, `dist/popup/popup.css`, `dist/sidepanel/sidepanel.css`,
`dist/devtools/panel.css`. The Console's JS bundle and sheet are `app.*`, renamed from
`console.*` because the name `console.js` set off a false-positive security check;
`console.html` kept its name. Shared primitives (buttons, inputs, tabs, segmented controls,
modals, banners, empty states, pagination, …) are modules under `src/ui/`; an area imports
them and never re-declares them.

**What stays global, and only this:**

- **Tokens** — every `:root` variable, its `@media (prefers-color-scheme: dark)` override and the
  `html`/`body` base, one `tokens.css` per surface: `src/console/tokens.css`,
  `src/popup/tokens.css` (the side panel links the popup's) and `src/devtools/tokens.css`. A
  test holds each to those selectors. The Console's semantic families are uneven: `--success`
  and `--danger` each carry the full `-hover`/`-bg`/`-fg`/`-border` set; `--warning` carries
  `-bg`/`-fg`/`-border` but no `-hover`; `--accent` carries only `-hover` — **no `--accent-bg`,
  `--accent-fg` or `--accent-border` exist**. The accent-paired tint is a separate family,
  `--info-bg`/`--info-fg`/`--info-border` (no base `--info`, no `--info-hover`). So an
  accent-coloured control on a tinted background must reach for a status family or a surface
  token (`--bg-card`), not an accent tint — and `--info-bg` itself measures under the 4.5:1
  floor for `--accent` text in light mode (4.05:1, measured; see `.statsSchemaMore button` in
  `src/mdh/components/StatsSchema.module.css`).
- **`src/console/global.css`** — the box-sizing reset, `#app`, the Architect's `.docs-section`
  divider and its print block (`body:has(.docs-pane)`). `build.js` merges it with the Console's
  tokens into **`dist/console/console.base.css`** (`CONSOLE_GLOBAL_PARTS`): each
  `/* @order N */` comment starts a segment, and segments are emitted by N, the former
  monolith's rule order. A rule's cascade position is its N, not its file.
- **The document renderer's sheets** — `doc-theme.css` (copied from `src/docs/theme.css`, the
  ported localpages sheet — no longer a superset of upstream's since **DELTA H**, 2026-08-20,
  pruned 38 rules whose features this port dropped, and since 2026-08-25 its string delimiters
  are Prettier's single quotes rather than upstream's double; its header still describes
  re-porting from upstream, which is history, not a plan — see Localpages divergence below),
  `github-markdown.css` (copied from the `github-markdown-css` package), `hljs-github.css`
  (light + dark concatenated by `build.js`) and the print page's `src/docs/print.css`. They
  style markdown-it / highlight.js output, scoped in practice to
  `.markdown-body`/`.docs-*`/`.source-*`.
- **Third-party DOM** (CodeMirror's `.cm-*`) is styled from the owning module with
  `:global(.cm-…)` under a module class, never from a global sheet.

Content scripts are outside all of this: they inject their styles from `init()`, so styles are
in the DOM only while the feature is on, and all their classes are prefixed
`rossum-sa-extension-*`.

**The hyphen invariant.** esbuild's minified module names match `[A-Za-z_][A-Za-z0-9_]*` —
never a hyphen — and are unique only among modules. So every class our code puts in the DOM
outside `styles.x` (a class string in `src/`, or a class selector in a built global sheet) must
contain a hyphen: `is-on`, `is-loading`, `docs-pane`. A bare `on` once drew Academy's legend
swatch on every active segmented control, and a bare `k` a 320px blur across the Inspector.
`tests/css-class-collision-boundary.test.ts` enforces it against the BUILT sheets plus a
whole-statement scan of `src/`; its `ALLOWLIST` holds only the renderer's and SpecView's
`permanent` names (`active`, `toc`, `wide`, …), which are not renamed because that would change
rendered HTML and the docs goldens.

**Every global sheet starts with a header** saying it is global on purpose: do not expand it
unless a rule cannot live in a module (a `:root` token, a third-party or markdown-rendered DOM),
new styles go in a `*.module.css` beside their component, and any class added must contain a
hyphen. Tests check the header on every Console partial and every `tokens.css`.

**Moving a rule between sheets changes the cascade, and jsdom cannot see it.** `app.css` loads
after `console.base.css`, so a rule moved into a module may now win where it lost, or the
reverse. The migration was accepted only after an independent audit per area: build `master`
and the branch, load each `dist/` unpacked in Chrome for Testing, screenshot the same screens
and states (hover, open menus, modals, error banners) light and dark at 1440×900, and diff
`getComputedStyle` over the area's elements. Do the same for any change that moves rules. A
test that needs a module class queries `'.' + styles.x` (see
`tests/mdh-search-index-panel.test.tsx`) or a `data-*` hook.

**A label and its control go in one `ModalField`, never as two `ModalBody` children.** The
body's gap separates SECTIONS, so a bare label sits as far from its own input as from the
section above it — measured 16px, and most of the 177px it took to reach a modal's first real
choice. `<ModalField label="Name">` closes that to 3px; `grow` marks the one field whose
control absorbs the spare height under a stable card. Hand-placed `style="margin-top:8px"` on a
label is the anti-pattern it replaces, and a test asserts none survives in the four converted
modals. The shared header is 45px (`8px 12px 8px 18px`, floored by the close button's 28×28
target, not by the padding), the title 15px/600, and `ModalFieldLabel` sits on
`--text-primary` at 600 — as `--text-secondary` it measured 4.21:1 at 11px, under the 4.5:1
floor. Five consumers (BulkUpdate, BulkDelete, ImportConfirm, RecordEditor, PdfDialog) still
have ungrouped labels; see the 2026-09-07 spec.

**A modal that changes size as the user works opts into a stable card**:
`<ModalBody stable>` gives `.card` a definite `height: min(85vh, 720px)`, and the body's one
flexible child absorbs every appearing/disappearing block — nothing above it moves. Pair it with
`<ModalActions footer>` (returned as a fragment sibling of the body, so the buttons are a
card-level flex child rather than the body's last scrolling row) and, for a JSON editor inside,
`<JsonEditor fill>`, whose `.jsonEditorFill :global(.cm-editor) { min-height: 0 }` stops the
editor growing with its document and hands overflow to CodeMirror's own scroller. Both index create
modals use all three; measurements are in the regular-index spec, section 7b. The default is
unchanged for the other 13 modal consumers — and `.overlay { align-items: center }` means any
card that DOES grow moves its own top edge by half the delta, so growth is never local.

## Dependencies

- **preact** + **@preact/signals** — all UI and reactive state
- **codemirror** + **@codemirror/lang-json** + **@codemirror/lang-markdown** — the pipeline
  editor, and the Architect's per-deliverable Markdown source editors
- **markdown-it** + **markdown-it-github-alerts** + **markdown-it-anchor** + **highlight.js** +
  **github-markdown-css** — the document renderer. A golden-file test compares it byte-for-byte
  against checked-in fixtures, but that guard is NARROW — two fixtures, ~124 lines — so it is
  necessary, not sufficient: markdown-it 14 -> 15 passed it while still changing linkify
  behaviour it cannot see. When one of these moves, probe the specific behaviour the code
  compensates for, not just the fixtures (anchor 9 -> 10 was A/B-rendered identical, 2026-10-07).
- **No exact pins** (owner, 2026-10-07). The render family, Prettier, TypeScript and
  `@types/chrome` were pinned until then; all are carets now. Every CI and release job runs
  `npm ci`, so `package-lock.json` already fixes what builds — a pin only changed what a
  deliberate `npm update` picks, and that update runs through the gates anyway.
- The CodeMirror family needs carets for a reason beyond that: an exact pin on
  `@codemirror/state` installs a SECOND copy
  beside the one `codemirror` resolves (measured: three copies, all bundled), and CodeMirror
  breaks `instanceof` across every editor. `tsc` catches it; the tests do not. All 8 sub-packages
  `src/` imports are declared, so they no longer depend on transitive hoisting.
- **json5** — lenient parsing for the pipeline editor (trailing commas, unquoted keys)
- **beautiful-mermaid** — diagrams; one flat ~1.5MB module, so it ships as its own lazy entry
- **three** + **d3-force-3d** — Galaxy (~360KB)
- **@codemirror/lang-python** — Python highlighting in the Builder's formula editor
- **@astral-sh/ruff-wasm-web** — the Builder's Format button: Ruff's Python formatter as
  WebAssembly, its own lazy bundle `console/ruff` (`src/builder/ruffEntry.ts`), script-injected
  on first use. `build.js` copies the `.wasm` to `dist/console/ruff.wasm`. **It is most of the
  download** (measured 2026-10-27, `zip -9` of `dist/` without rdc's optional wasm):
  `ruff.wasm` is 10.9MB raw and 3.8MB of the 5.4MB zip; without Ruff the zip is 1.5MB. The
  owner accepted that cost for the Format button. Its glue has no `eval`/`new Function`;
  compiling the wasm needs the manifest's `'wasm-unsafe-eval'` (see the CSP below) — the
  default MV3 CSP refuses it. Not yet confirmed in a live Console; Ruff itself was
  smoke-tested in Node.
- **@types/node** (dev) — for the tests program only; see Two programs under TypeScript. Pin it
  to the major of the Node in use, or it types APIs the runtime does not have.
- **typescript** (dev) — type-checking only; esbuild does the building. After a major bump,
  confirm your tsconfig options are still ENFORCED (plant an `enum`); zero errors is equally
  consistent with an option having been dropped.
- **esbuild** (dev)

All are CSP-clean (no `eval`, no `new Function`) — check the BUILT bundles, and note that
`\beval\(` also matches `chrome.devtools.inspectedWindow.eval(`, a DevTools API method.

**The extension-page CSP is the MV3 default plus `'wasm-unsafe-eval'` and nothing else**
(`manifest.json`: `script-src 'self' 'wasm-unsafe-eval'; object-src 'self';`, pinned by
`tests/rdc-csp.test.ts`). It is there for WebAssembly — the rdc app's sync engine and the
Builder's Ruff formatter: the default `script-src 'self'` refuses to compile any wasm
(measured in Chrome for Testing 156; Chrome's CSP docs say the same). It allows compiling wasm
and nothing more — `eval`, `new Function` and remote scripts are still refused, so every bundle
must stay CSP-clean exactly as before. It applies to every extension page (Console, popup,
DevTools panel, side panel). Never add `'unsafe-eval'` (Chrome rejects it for extension pages
anyway).

## JSX escape sequences

`\uXXXX` DOES NOT work in JSX raw text children or attribute values — it renders as the six
literal characters, because JSX text is parsed as HTML-like content, not as a JS string literal.
What works: wrap it in an expression (`{'–'}`), paste the literal character (`–`), or use an HTML
entity in a text child (`&ndash;` — text only, not attributes). `\uXXXX` is fine inside template
literals and ordinary strings, and inside an attribute whose whole value is an expression. Common
offenders: en/em dash, ellipsis, arrows, chevrons, checkmarks. When mixing with expressions,
write `{a}{'–'}{b}`.

## Versioning

Fully automated in `build.js` — never edit the version in the source `manifest.json`, which holds
a `0.0` placeholder. At build time `git rev-parse --short HEAD` becomes `version_name` and
`git rev-list --count HEAD` becomes the Chrome-compatible `version`. The popup displays the hash
via `chrome.runtime.getManifest().version_name`.

## Release Process

The **Release** GitHub Actions workflow (`.github/workflows/release.yml`), triggered manually:
Actions → **Release** → **Run workflow** (on `master`). The `test` job runs
`npm ci → npm run build → npm test`, and publishes nothing if it fails; the `release` job then
rebuilds, zips `dist/`, and uploads and publishes to the Chrome Web Store. Chrome review still
applies, usually days.

Because the version comes from the commit count, every new commit is a valid higher version, and
re-running from the same commit fails the upload as a duplicate — advance a commit to re-release.
One-time credential setup is in
[`docs/chrome-web-store-release.md`](docs/chrome-web-store-release.md). Manual ZIP upload via the
Developer Dashboard remains the fallback.

## Browser Automation

Use `agent-browser` (`agent-browser --help` for all commands): `open <url>`, then `snapshot -i`
for interactive elements with refs (`@e1`, `@e2`), then `click @e1` / `fill @e2 "text"`.
Re-snapshot after the page changes.

## Where the design detail lives

`docs/superpowers/specs/` holds a dated design record per change, and `docs/superpowers/plans/`
the plan that executed it. **They are dated records, not current documentation** — a later spec
may have replaced an earlier one's design, so read the newest spec for an area first and treat
older ones as history. Currently authoritative per area:

- **Architect** — `2026-08-19-architect-unified-specification-view-design.md` (the view),
  `2026-08-18-architect-version-history-design.md`,
  `2026-07-14-architect-implement-loop-design.md`, plus
  `2026-07-13-fabry-architect-design.md` for the data model and check loop (its UI is superseded)
- **Document rendering, print, PDF** — `2026-08-17-localpages-port-architect-design.md`
  (still the base record for the renderer, sanitizer, print and PDF; but every part of it that
  treats matching upstream localpages as a requirement is retired — see Localpages divergence
  below)
- **Usage data** — `2026-12-30-usage-consent-periodic-ask-design.md` (the note, the
  receipt, the 180-day re-ask and "Don't ask again"), a delta on
  `2026-12-30-usage-consent-console-and-reask-design.md` (the ask in the Console), a delta on
  `2026-08-19-usage-tracking-simplification-design.md`, a delta on
  `2026-08-03-feature-usage-measurement-design.md` (kept as the base record)
- **Fabry Chat** — `2026-07-10-fabry-chat-console-design.md`,
  `2026-07-11-fabry-deep-verify-design.md`, `2026-07-13-fabry-agent-questions-design.md`,
  `2026-08-11-fabry-public-single-gate-design.md`
- **Onboarding training (Academy)** — `2026-11-13-academy-client-project-design.md` (curriculum,
  checks, UI; §17 removed the coach on Rossum pages), a delta on `2026-08-07-partner-onboarding-training-design.md` (gate, storage
  cap, signed receipt)
- **Inspector** — `2026-07-03-inspector-overhaul-design.md`
- **MDH** — `2026-11-23-mdh-loading-states-design.md` (the query's loading states: status chip,
  skeleton, stale answer, slow/timeout notices, Cancel; step 2 retires `store.loading`),
  `2026-09-24-mdh-provenance-lookup-fields-design.md` (the Matching provenance card:
  lookup fields read from their saved result, one list in schema order),
  `2026-09-23-mdh-pagination-window-design.md` (record pagination: the trailing
  `$skip`/`$limit` run is the UI's, everything before it is the user's query),
  `2026-09-22-mdh-stats-sampling-design.md` (Collection Stats: budgeted-sample profiling,
  current record for the Stats tab), `2026-09-01-mdh-regular-index-guidance-design.md` (regular-index
  presets and wildcard guidance),
  `2026-08-31-mdh-fuzzy-index-builder-design.md` (search-index presets and Check),
  `2026-08-28-mdh-search-index-v2-migration-design.md` (search indexes),
  `2026-08-12-mdh-stage-link-highlight-design.md`,
  `2026-08-07-mdh-provenance-side-panel-design.md`,
  `2026-06-30-unified-dataset-import-design.md`, `2026-07-04-export-unify-design.md`
- **DevTools panel** — `2026-07-10-devtools-rossum-panel-design.md`,
  `2026-07-17-devtools-request-bar-curl-design.md`,
  `2026-12-04-devtools-request-info-design.md` (the (i) popover and the placeholder)
- **Modals (shared)** — `2026-09-07-modal-header-rhythm-design.md` (header metrics, `ModalField`,
  the label-contrast fix)
- **Popup** — `2026-07-16-popup-unlock-reviewing-annotation-design.md`,
  `2026-11-13-popup-off-site-view-design.md` (the views off Rossum, NetSuite and Coupa)
- **Configuration changelog** — `2026-09-29-config-changelog-in-context-design.md` (the
  DevTools version rail and diff for the open object; the pure core in `src/changelog/`)
- **Galaxy** — `2026-06-04-galaxy-3d-org-birdview-design.md`
- **CIB deploy** — `2026-11-24-cib-deploy-without-secret-design.md` (deploy and upgrade without
  the Coupa client secret), a delta on `2026-11-16-cib-upgrade-design.md` (the install record, Upgrade, the
  `app.js` bundle rename), a delta on `2026-11-02-cib-deploy-auto-target-design.md` (latest
  release, session organization and region read, not chosen), itself a delta on
  `2026-10-24-cib-deploy-console-design.md`
- **Builder** — `2026-10-27-builder-delta-design.md` (what was built beyond the first spec:
  rules, hooks, engines, Mr. Fabry, Revalidate, the immediate writes, the public beta), a delta
  on `2026-10-18-builder-schema-editor-design.md` (kept as the base record for the grid,
  editing model and Save)
- **Release automation** — `2026-06-12-chrome-web-store-auto-release-design.md`
- **API calls and 429s** — `2026-10-13-api-call-reduction-design.md` (the Inspector request
  scope, Galaxy's abort on 429, the popup's background checks)
- **SFTP** — `2026-12-30-sftp-folder-sizes-design.md` (the folder line and recursive folder sizes
  measured on request; it replaces `2026-12-30-sftp-overview-auto-count-design.md` and
  `2026-12-30-sftp-folder-overview-design.md`, which never reached a release), a delta on `2026-12-29-sftp-search-and-folders-design.md` (search
  below a folder, New folder, Delete folder), a delta on `2026-12-28-sftp-address-split-design.md` (a pasted
  `sftp://user@host:port` split into the form's fields), itself a delta on
  `2026-11-20-sftp-console-app-design.md`
- **In-app help** — `2026-11-03-app-help-drawer-design.md` (the floating help window: its last section, "Delta, 2026-11-03", replaces the drawer)

## Localpages divergence

`src/docs/` began as a port of an upstream tool called localpages, and for a while matching it
byte-for-byte was an explicit goal. **It is not any more.** On 2026-08-25 the owner ended it for
the stylesheets by dropping the Prettier CSS quote override, then confirmed the divergence
"applies to everything", the renderer included. Both landed in the commit this section arrived in.

What that does and does not change:

- **A divergence is a decision to record, not a bug to fix.** Nothing needs to be justified
  against upstream any more, and no toolchain choice here should bend to keep upstream fidelity.
- **`tests/docs-render-equivalence.test.ts` keeps every assertion.** Only its claim changed: the
  fixtures are OUR goldens now, not evidence of a match. It is still the only thing that catches
  drift in markdown-it, the plugins, slugify, alert markup, figure wrapping and the `.md`→`.html`
  rewrite. Regenerate the goldens when rendering changes ON PURPOSE and say why; never re-derive
  them from a newer upstream, which would quietly re-adopt upstream's choices as our expectations.
- **`tests/fixtures/localpages/` stays.** It has a second consumer the decision does not touch:
  `tests/docs-sanitize.test.ts` uses `expected/*.html` as a realistic corpus for sanitizer
  idempotence — worth having whoever rendered it, and what caught `tabindex="-1"` disappearing
  from every heading. Deleting the fixtures as "upstream leftovers" would take that guard too.
  The directory name is provenance, not a live dependency.
- **The render family's exact pins are gone** (owner, 2026-10-07): the lockfile already fixes
  what builds, so they guarded nothing `npm ci` did not. See No exact pins under Dependencies.
- Prose that still frames a decision as upstream fidelity — the `theme.css` header, parts of
  `2026-08-17-localpages-port-architect-design.md` — is history. Read it as why the code looks the
  way it does, not as a constraint to preserve.
