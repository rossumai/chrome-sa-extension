// The one reader and writer of usage consent, for every page that asks (the popup and the
// Console). Spec: docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md.
//
// Writes go straight to chrome.storage.local from the page itself (see src/usage/consent.ts for
// why never through the worker). The page also listens to chrome.storage.onChanged, so an answer
// given in the popup hides the Console's ask and the other way round.
import { useEffect, useRef, useState } from 'preact/hooks';
import { askDue, declineRecord, isReask, legacyStamp, type ConsentState } from './consentRule.js';
import { writeConsent } from './consent.js';

/** The three answers: share, ask again later, or never ask again (offered on re-asks only). */
export type UsageChoice = 'yes' | 'notNow' | 'never';

export type UsageConsent = {
  consent: boolean | null | undefined; // undefined = storage unresolved
  asked: boolean | undefined;
  due: boolean;
  /** The ask on screen follows an earlier "Not now", so it may offer "Don't ask again". */
  reask: boolean;
  /** The user chose "Don't ask again", or turned usage data off. */
  neverAsk: boolean;
  /** This page's own "Yes" was just given: show one thank-you line for the rest of the visit. */
  justShared: boolean;
  markAsked: () => void;
  answer: (choice: UsageChoice) => void;
};

const KEYS = ['usageConsent', 'usageAsked', 'usageDeclinedAt', 'usageDeclines'];

type Stored = ConsentState & { asked: boolean | undefined; failed: boolean };

function fromStorage(vals: Record<string, any>): Stored {
  const c = vals.usageConsent;
  return {
    consent: c === true ? true : c === false ? false : null,
    asked: vals.usageAsked === true,
    declinedAt: typeof vals.usageDeclinedAt === 'number' ? vals.usageDeclinedAt : undefined,
    declines: typeof vals.usageDeclines === 'number' ? vals.usageDeclines : undefined,
    failed: false,
  };
}

export function useUsageConsent(now: () => number = Date.now): UsageConsent {
  const [s, setS] = useState<Stored>({ consent: undefined, asked: undefined, failed: false });
  const askedWritten = useRef(false);
  const [justShared, setJustShared] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.resolve(chrome.storage.local.get(KEYS))
      .then((vals) => {
        if (!live) return;
        let next = fromStorage(vals);
        const stamp = legacyStamp(next, now());
        if (stamp) {
          Promise.resolve(chrome.storage.local.set(stamp)).catch(() => {});
          next = { ...next, declinedAt: stamp.usageDeclinedAt, declines: stamp.usageDeclines };
        }
        setS(next);
      })
      .catch(() => {
        // This read gates the ask, so a rejection must never leave the page blank: fall back to
        // "not consented, don't ask" — the popup's footer control still reaches usage data.
        if (live) setS({ consent: null, asked: true, failed: true });
      });

    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local' || !KEYS.some((k) => k in changes)) return;
      setS((prev) => {
        const vals: Record<string, unknown> = {
          usageConsent: prev.consent,
          usageAsked: prev.asked,
          usageDeclinedAt: prev.declinedAt,
          usageDeclines: prev.declines,
        };
        for (const k of KEYS) if (k in changes) vals[k] = changes[k].newValue;
        return { ...fromStorage(vals), failed: prev.failed };
      });
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, []);

  const markAsked = () => {
    if (s.asked === true || askedWritten.current) return;
    askedWritten.current = true;
    Promise.resolve(chrome.storage.local.set({ usageAsked: true })).catch(() => {});
    setS((prev) => ({ ...prev, asked: true }));
  };

  const answer = (choice: UsageChoice) => {
    if (choice === 'yes') {
      setS((prev) => ({ ...prev, consent: true, asked: true }));
      setJustShared(true);
      Promise.resolve(writeConsent(true)).catch(() => {});
      return;
    }
    setJustShared(false);
    const record = declineRecord(s, now(), choice === 'never');
    setS((prev) => ({
      ...prev,
      consent: false,
      asked: true,
      declinedAt: record.usageDeclinedAt,
      declines: record.usageDeclines,
    }));
    Promise.resolve(writeConsent(false, {}, record)).catch(() => {});
  };

  return {
    consent: s.consent,
    asked: s.asked,
    due: !s.failed && askDue(s, now()),
    reask: isReask(s),
    neverAsk: s.consent === false && (s.declines ?? 0) >= 2,
    justShared,
    markAsked,
    answer,
  };
}
