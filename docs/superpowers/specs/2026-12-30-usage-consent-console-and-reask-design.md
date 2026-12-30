# Usage data: ask in the Console, say what is sent, ask once more after a decline

Date: 2026-12-30. A delta on `2026-08-19-usage-tracking-simplification-design.md`, which stays the
base record for the consent surface. This spec supersedes one line of it: §5 "nobody is
re-asked".

## 1. Why

GA4 shows about 53 users who shared usage data between 2026-08-03 and 2026-12-29. The Chrome Web
Store reports more than 220 active users. So roughly three in four users send nothing, and every
usage decision (which app to improve, which to retire) rests on a quarter of the audience.

Three causes are in reach:

- The ask lives only in the popup. The Console is where people spend their time, and it never asks.
- The strip does not say what is sent. The 2026-08-19 spec removed that line to save popup height
  and noted it might cost acceptances. The Chrome Web Store user-data FAQ also asks for the
  in-product disclosure to "describe the types of user data to be collected", and says it "must not
  be located only in a privacy policy". Today it is only in `PRIVACY.md`.
- A "No thanks" is final. Someone who declined on day one, before they knew the extension, is
  never asked again.

## 2. Goals, non-goals, anti-goals

Goals:

- The same ask appears in the Console as in the popup, non-blocking.
- The ask names what is sent: the feature's name, the extension version, a random ID.
- A user who declined from the ask is asked once more, 90 days later, then never again.

Non-goals:

- No change to what is collected, to `EVENT_NAMES`, or to the GA4 transport.
- No managed-policy (`chrome.storage.managed`) consent for company-deployed profiles.

Anti-goals (a failure even if it works):

- Anything that makes "No" harder than "Yes", or locks a feature behind consent.
- A user who turned usage data OFF themselves is asked again.
- Asking more than twice in total, by any path.
- The ask showing in the popup and the Console at once after it was answered in one of them.

## 3. Constraints

- Consent stays opt-in, one click each way (CWS: "a specific action clearly agreeing").
- `writeConsent` must keep writing straight to `chrome.storage.local` from the page that asked
  (see the comment in `src/popup/usageConsent.ts`: the popup can die before a worker wakes).
- `track()` already gates on `usageConsent` in every context (`src/usage/track.ts`), so the Console
  needs no new sending path.
- Moving or adding a sheet's rules changes the cascade; any Console layout change needs the
  side-by-side screenshot audit described under CSS Architecture in `CLAUDE.md`.

## 4. Approaches considered for the Console ask

1. **A slim strip above the active app (chosen, my call).** The same `UsageStrip` component,
   full width, between the top of the window and the app, right of the rail. Most visible, and
   identical to the popup's wording. Cost: `Console.tsx` renders `<Rail />` and `{view}` as siblings
   in `#app`, so the view needs a column wrapper. Every app's height shrinks by the strip's height
   while it shows, which needs the layout audit.
2. **A card pinned to the bottom of the rail.** No layout change for the apps. But the rail is
   76px wide, so the card must pop out over the app and covers its corner, and it reads as a
   notification to dismiss rather than a question.
3. **A modal on Console open.** Rejected: the 2026-08-19 spec removed the blocking overlay on
   purpose ("a wall in front of the product is a poor way to earn a yes").

## 5. Design

### 5.1 Storage

Two new keys in `chrome.storage.local`, beside the existing `usageConsent` and `usageAsked`:

| Key | Value | Written when |
|---|---|---|
| `usageDeclinedAt` | ms since epoch | the user answers "No thanks" |
| `usageDeclines` | integer, 1 or 2 | the user answers "No thanks", or turns usage data off |

Rules, in one pure module `src/usage/consentRule.ts` (DOM-free, unit-tested):

- `askDue({ consent, declinedAt, declines, now })` is true when
  - `consent` is absent (never answered), or
  - `consent === false`, `declines === 1` and `now - declinedAt >= 90 days`.
- Answering "No thanks" to the ask writes `usageConsent: false`, `usageDeclinedAt: now` and
  `usageDeclines: previous + 1` (so 1 the first time, 2 at the re-ask).
- Answering "No thanks" while consent was `true` (the user opened the strip from the footer and
  turned it off) writes `usageDeclines: 2`. An active opt-out is never re-asked.
- "Share usage data" writes `usageConsent: true` and leaves the two new keys alone; they are only
  read while consent is `false`.

### 5.2 Existing declines

Every decline before this release has `usageConsent: false` and neither new key. The first page
that reads such a profile (popup or Console) writes `usageDeclinedAt: now` and `usageDeclines: 1`.
So each old decline gets its one re-ask 90 days after the user first runs this release, not on
release day. The write is idempotent: it only happens when both keys are absent.

We cannot tell an old "No thanks" from an old footer opt-out, because neither stored anything
else. Both get one re-ask. That is the one place this design asks someone who may have turned it
off actively, at most once. Accepted (owner, 2026-12-30): every old decline gets the one re-ask.

### 5.3 The strip

`UsageStrip` gets one line inside its `<p>`, after the current text:

> Sends only the feature's name, the extension version and a random ID. Never your documents or
> customer data.

The current "never your documents or customer data" clause moves into that line, so the copy says
it once. The "What's sent ›" link to `PRIVACY.md` stays. `stripVisible` becomes
`askDue(...) || reviewing`.

### 5.4 The Console

- `Console.tsx` wraps `{view}` in a column with the strip on top. The strip renders only while
  `askDue` is true.
- `writeConsent` moves from `src/popup/usageConsent.ts` to `src/usage/consent.ts`, so the popup and
  the Console share it. The popup imports it from there.
- The Console listens to `chrome.storage.onChanged` for the four keys, and so does the popup while
  open. An answer in one surface hides the strip in the other.
- The Console writes `usageAsked: true` the first time it shows the strip, like the popup does, so
  the popup's footer control stays reachable.
- The Console has no footer control of its own. Changing an answer stays in the popup's footer.

### 5.5 PRIVACY.md

- "Off unless you turn it on": "enable it in the extension popup" becomes "in the extension popup
  or the Console".
- "Your choices" gains: "If you decline when asked, we ask once more after 90 days, then never
  again. If you turn usage data off yourself, we never ask again."

## 6. Tests

- `tests/popup-usage-strip.test.tsx`: the test that asserts the strip never says "extension
  version" is reversed to assert the new line; the copy regexes are updated; the `['P','DIV']`
  shape test still holds, because the line goes inside the `<p>`.
- New: `consentRule` cases (never answered; declined 89 and 90 days ago; declined twice; footer
  opt-out; legacy decline gets stamped once and only once).
- New: the Console shows the strip when the ask is due, hides it on an answer, and hides it when
  another surface answers (a storage change event).
- `tests/usage-boundary.test.*` keeps passing unchanged, since no event is added.

## 7. Left to the builder

- The strip's exact styling in the Console's wider layout (it can reuse the popup module's
  classes or get a Console module beside it).
- Whether the column wrapper in `Console.tsx` is a new component or inline markup.
