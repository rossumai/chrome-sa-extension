// When the usage-data ask is on screen, and what each answer records. Pure, so the popup and the
// Console decide it identically. Spec:
// docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md §3.
//
// "Not now" is asked about again REASK_AFTER_MS later, as often as it takes. "Don't ask again"
// (offered on re-asks only) and turning usage data off from a consenting state both end the asks
// for good. CNIL calls keeping a refusal for 6 months good practice; the EDPB names repeated
// prompting with no way out a dark pattern, which is what "Don't ask again" is for.
//
// `usageDeclines` keeps its stored values: 1 = "not now", 2 = "never ask again".

export const REASK_AFTER_MS = 180 * 24 * 60 * 60 * 1000;

/** The stored facts: `consent` is undefined while storage is unresolved, null when never answered. */
export type ConsentState = {
  consent: boolean | null | undefined;
  declinedAt?: number;
  declines?: number;
};

const NEVER = 2;

/** A "Not now" that can still be re-asked. */
export function isReask(s: ConsentState): boolean {
  return s.consent === false && typeof s.declinedAt === 'number' && (s.declines ?? 1) < NEVER;
}

export function askDue(s: ConsentState, now: number): boolean {
  if (s.consent === null) return true;
  return isReask(s) && now - (s.declinedAt as number) >= REASK_AFTER_MS;
}

export function declineRecord(
  s: ConsentState,
  now: number,
  never: boolean,
): { usageDeclinedAt: number; usageDeclines: number } {
  return { usageDeclinedAt: now, usageDeclines: never || s.consent === true ? NEVER : 1 };
}

// A decline stored before the re-ask existed has neither key. Its wait starts the first time this
// release reads it.
export function legacyStamp(
  s: ConsentState,
  now: number,
): { usageDeclinedAt: number; usageDeclines: 1 } | null {
  if (s.consent !== false || s.declinedAt !== undefined || s.declines !== undefined) return null;
  return { usageDeclinedAt: now, usageDeclines: 1 };
}
