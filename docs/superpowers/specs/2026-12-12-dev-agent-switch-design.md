# Dev agent switch for the SA extension — design

Date: 2026-12-12 · Status: draft for approval · Repo: rossumai/rossum-sa-extension

## Why

Every Fabry feature in the extension talks to the agent behind the current Rossum page
(`${domain}/svc/rossum-agent/api/v1`, `src/agent/agentApi.ts:46`). So a change to mr-fabry's
`sa-extension` agent can't be tried in the real extension UI until it is deployed. This adds the
backbone for extension ↔ Fabry development: a developer build can point Fabry at a **local
mr-fabry** or an **MR's review app**. First users: the schema-edit change (draft in `user_data`)
and the Mongo-skill experiment.

## Goals

- A dev build (`npm run build:dev`) shows a **Fabry agent** picker in the popup: Production
  (default) / Local `:4111` / Review app MR `<IID>`. You switch at any time, with no rebuild.
- Every agent caller (Fabry Chat, Architect, Builder assistants, MDH query and explain-empty,
  Audit, Inspector) uses the chosen agent, because they all go through `agentApi`.
- A **DEV AGENT** badge in the Console whenever the choice isn't Production.

## Non-goals

- Nothing in the Chrome Web Store build: no picker, no localhost permission, no override code
  path reachable.
- No free-text URL. No change to Fabry's behaviour, prompts or the write boundary.

## Anti-goals

- The Rossum token sent anywhere except the org itself, `http://localhost:4111` or
  `https://review-pat-mr-fabry-<digits>.review.r8.lol`.
- A dev build that silently talks to a dev agent without saying so.

## Approaches

- **A. URL fixed at build time** (`RS_DEV_AGENT_URL=… npm run build`): simplest, but every
  switch between local / review / production means rebuild + reload. Not chosen.
- **B. The build enables a picker; the choice is made in the UI** (**chosen**). The picker is in
  the **popup** (user's choice over the Console page), next to the existing switches.

## Design

- **Build.** `build.js --dev` (script `build:dev`; `dev` watch mode gets a `--dev` variant too):
  - esbuild `define: { __DEV_AGENT__: 'true' }` (`'false'` otherwise), so minify strips every
    dev path from the normal build;
  - adds `http://localhost:4111/*` to `host_permissions` in `dist/manifest.json` only.
    `*.r8.lol` is already allowed.

  The Release workflow keeps running plain `npm run build`.
- **Choice.** `chrome.storage.local` key `fabryDevAgent`: `{ kind: 'prod' | 'local' | 'review',
  mr?: number }`. A pure function `devAgentBase(choice)` turns it into a URL by construction:
  - `local` → `http://localhost:4111/api/v1`
  - `review` → `https://review-pat-mr-fabry-${mr}.review.r8.lol/api/v1`, `mr` a positive integer
  - anything else or invalid → `null` (production)

  It is read only when `__DEV_AGENT__` is true.
- **Transport.** `agentApi.init(domain, token, agentBaseOverride?)`: the override replaces only
  `agentBase`. `X-Rossum-Api-Url` stays `${domain}/api/v1`, the real org. The Console's boot
  (`src/console/index.tsx:245`) passes it in.
- **When a switch takes effect** (my call): on the next Console load. The popup row says
  "applies when the Console reloads", which avoids half-switched state (chat lists, open
  streams). Chat history lives on each agent server, so local/review chats are separate from
  production ones. That's expected.
- **Popup.** In dev builds only, one row: a select (Production / Local :4111 / Review app) plus a
  number field for the MR IID when Review is picked.
- **Badge.** A Console header chip "DEV AGENT · local" / "DEV AGENT · MR 123", with a hyphenated
  class name per the repo's CSS rule.
- **Repo conventions.**
  - Add the key to CLAUDE.md "Chrome Storage Keys" and add a short CLAUDE.md note on the dev
    build.
  - No usage events, so `PRIVACY.md` is untouched. The dev build is never published.

## Tests

- `devAgentBase`: each kind, an invalid MR (0, negative, non-integer, string), unknown kind →
  `null`.
- `agentApi`: the override changes the agent URL but not `X-Rossum-Api-Url`.
- A **dist guard**, like the write-boundary dist grep:
  - a plain `npm run build` contains no `localhost:4111`, no `review-pat-mr-fabry` and no
    `fabryDevAgent`;
  - a `--dev` build contains them.
- The popup row renders only when `__DEV_AGENT__` is true.
- `npm run typecheck`, `npm test`, `npm run format:check` pass, including `tests/dead-code.test.ts`.

## Where the work happens

A new git worktree from `origin/master` on branch `feat/dev-agent-switch`, outside the current
checkout (which is on `feat/sidebar-builder-link` with uncommitted changes). Commits on that branch
only when the user asks. This doc moves into the repo's `docs/superpowers/specs/` with the work.

## Left to the builder

The exact popup row markup and copy, the chip's look, and how `build.js` passes the flag (argv vs
env).

## As built (delta)

- The chip sits at the foot of the Console's **rail**, not in a header, with a CSS Module class
  (`Rail.module.css` `.devAgent`), so no hyphenated class is needed.
- Dev-only code is gated on the `__DEV_AGENT__` define at each use site. An exported constant
  left the picker in the Web Store build as dead code (see the plan's "As built").
- Added: an orange **DEV** badge on the toolbar icon and the name "Rossum SA extension (dev)".
