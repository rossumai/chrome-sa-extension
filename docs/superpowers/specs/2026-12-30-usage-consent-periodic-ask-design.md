# Usage data: a short note, asked again every 180 days

Date: 2026-12-30. A delta on `2026-12-30-usage-consent-console-and-reask-design.md`, which stays
the record for the ask in the Console. This spec replaces its "ask once more after 90 days, then
never" rule, its strip copy and its "what is sent" line. Approved by the owner on 2026-12-30 from
a browser mockup.

## 1. Why

A single re-ask leaves most decliners silent for good. Wikipedia asks its readers for donations
again and again, and says so openly. The owner wants the same here: ask again periodically, and
make the ask more persuasive without pressure.

What the research supports:

- Reciprocity raises opt-in (the UK organ-donor trial). A signature and an initials avatar were
  built and then removed by the owner (2026-12-30): the note is unsigned.
- Showing the data itself raises trust (Ubuntu's report preview reached about 67% opt-in).
- CNIL treats keeping a refusal for 6 months as good practice. EDPB 03/2022 names "continuous
  prompting" a dark pattern; a "Don't ask again" choice is the answer to it.

## 2. Goals, non-goals, anti-goals

Goals:

- "Not now" is asked again every 180 days, with no limit on the number of asks.
- "Don't ask again" stops the asks for good. It appears only on a re-ask.
- The ask shows one concrete example event and links to the full list.

Non-goals: no change to what is collected, to `EVENT_NAMES` or to the transport.

Anti-goals:

- "No" harder than "Yes", or a feature behind consent.
- A user who turned usage data off from the footer, or chose "Don't ask again", is asked again.
- Copy that goes stale: no dates, feature names, changelog lines or "last week".
- Copy that guilts: no "asking once more", no "you said not now on …", no "this is free".

## 3. The rule (`src/usage/consentRule.ts`)

- `REASK_AFTER_MS` = 180 days.
- `usageDeclines` keeps its stored meaning for older profiles: 1 = "not now" (re-askable),
  2 = "never".
- `isReask(s)`: `consent === false`, a `declinedAt` stamp, and `declines` below 2.
- `askDue(s, now)`: never answered, or a re-ask whose stamp is 180 days old.
- `declineRecord(s, now, never)`: `{usageDeclinedAt: now, usageDeclines: never ? 2 : 1}`. A
  turn-off by a sharing user (`consent === true`) also records 2, since that was a choice made
  from the footer.
- `legacyStamp` is unchanged: a `false` profile with neither key gets
  `{usageDeclinedAt: now, usageDeclines: 1}`, so it is re-asked 180 days from the upgrade.

## 4. The note

The strip is a short, unsigned note:

- No header: the note opens with the question. A 3px gradient bar runs along the top of the
  card. No emoji.
- Question, bold: "Will you share which features you use?"
- Body: "<Greeting>! We shape this extension around how people actually use it, so your use helps
  decide what we build next and what we retire. It takes one click, and you can turn it off any
  time."
- The greeting follows local time (`src/usage/greeting.ts`): "Good morning" 05:00–11:59,
  "Good afternoon" 12:00–17:59, "Good evening" otherwise.
- On a re-ask the last sentence is: `Prefer not to? "Don't ask again" hides this for good.`
- Buttons: "Yes, share usage data", "Not now", and on a re-ask "Don't ask again". The quiet
  button is always "Not now". A footer review keeps "Keep sharing usage data" / "Turn off".
- After yes, for the rest of the visit: "Thank you. That helps a lot." and "You can turn it off
  any time from the footer."

## 5. The receipt

"What one event looks like", with "Everything sent ›" linking to `PRIVACY.md`:

- `feature`: the action just taken, in plain words — "you opened this popup" in the popup;
  "you opened <description from `src/console/apps.tsx`>" in the Console.
- `version`: the build's `version_name`.
- `id`: "a random number".
- Then: "Never your documents, customer data or org."

## 6. Surfaces

- Popup: the note stacks, receipt below. The action row wraps, so three buttons fit at 380px.
- Console (`UsageAsk.tsx`): `wide`, a grid of the message and a 360px receipt. It shows while
  the ask is due or a yes was just given.
- The footer control, when the user chose "Don't ask again", says "Usage data is off and we won't
  ask again."

## 7. Left to the builder

Styling details beyond the above follow the mockup. The Console maps the popup tokens the strip
reads onto its own in `UsageAsk.module.css`.
