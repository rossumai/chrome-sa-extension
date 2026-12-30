// When the usage-data ask is on screen, and what each answer records. Spec:
// docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md §3.
import { describe, it, expect } from 'vitest';
import {
  askDue,
  declineRecord,
  isReask,
  legacyStamp,
  REASK_AFTER_MS,
} from '../src/usage/consentRule.js';

const DAY = 24 * 60 * 60 * 1000;

describe('askDue', () => {
  it('asks a user who never answered', () => expect(askDue({ consent: null }, 0)).toBe(true));

  it('never asks while storage is unresolved', () =>
    expect(askDue({ consent: undefined }, 0)).toBe(false));

  it('never asks a consenting user', () => expect(askDue({ consent: true }, 0)).toBe(false));

  it('re-asks a "Not now" at exactly 180 days, not before', () => {
    expect(REASK_AFTER_MS).toBe(180 * DAY);
    const s = { consent: false, declinedAt: 1000, declines: 1 };
    expect(askDue(s, 1000 + 180 * DAY - 1)).toBe(false);
    expect(askDue(s, 1000 + 180 * DAY)).toBe(true);
  });

  it('keeps re-asking after any number of "Not now" answers', () =>
    expect(askDue({ consent: false, declinedAt: 0, declines: 1 }, 10_000 * DAY)).toBe(true));

  it('never asks after "Don\'t ask again" or a footer opt-out', () =>
    expect(askDue({ consent: false, declinedAt: 0, declines: 2 }, 10_000 * DAY)).toBe(false));

  it('does not ask an unstamped legacy decline', () =>
    expect(askDue({ consent: false }, 10_000 * DAY)).toBe(false));
});

describe('isReask', () => {
  it('is true only for a user who said "Not now" before', () => {
    expect(isReask({ consent: false, declinedAt: 0, declines: 1 })).toBe(true);
    expect(isReask({ consent: null })).toBe(false);
    expect(isReask({ consent: true })).toBe(false);
    expect(isReask({ consent: false, declinedAt: 0, declines: 2 })).toBe(false);
  });
});

describe('declineRecord', () => {
  it('"Not now" records 1, every time', () => {
    expect(declineRecord({ consent: null }, 5, false)).toEqual({
      usageDeclinedAt: 5,
      usageDeclines: 1,
    });
    expect(declineRecord({ consent: false, declinedAt: 0, declines: 1 }, 7, false)).toEqual({
      usageDeclinedAt: 7,
      usageDeclines: 1,
    });
  });

  it('"Don\'t ask again" records 2', () =>
    expect(declineRecord({ consent: false, declinedAt: 0, declines: 1 }, 8, true)).toEqual({
      usageDeclinedAt: 8,
      usageDeclines: 2,
    }));

  it('turning off a consenting user records 2, so they are never re-asked', () =>
    expect(declineRecord({ consent: true }, 9, false)).toEqual({
      usageDeclinedAt: 9,
      usageDeclines: 2,
    }));
});

describe('legacyStamp', () => {
  it('stamps a decline with no date once', () => {
    expect(legacyStamp({ consent: false }, 3)).toEqual({ usageDeclinedAt: 3, usageDeclines: 1 });
    expect(legacyStamp({ consent: false, declinedAt: 3, declines: 1 }, 4)).toBeNull();
    expect(legacyStamp({ consent: null }, 4)).toBeNull();
    expect(legacyStamp({ consent: true }, 4)).toBeNull();
  });
});
