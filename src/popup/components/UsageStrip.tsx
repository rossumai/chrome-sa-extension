import { h } from 'preact';
import styles from './UsageStrip.module.css';
import { greetingFor } from '../../usage/greeting.js';
import type { UsageChoice } from '../../usage/useUsageConsent.js';

const PRIVACY_URL = 'https://github.com/rossumai/rossum-sa-extension/blob/master/PRIVACY.md';

// The consent surface for usage data. ONE name for the feature throughout the
// UI: "usage data" — never telemetry/measuring/tracking/counting. The word
// choice is deliberate: the 2021 Audacity case showed that opt-in and
// off-by-default did not stop a revolt against "telemetry" — the framing did the
// damage, and this audience is the same technical population. Engineering names
// keep the plain "usage" prefix (src/usage/, usageConsent, sa-usage).
//
// ONE SURFACE, ONE RENDERING (2026-08-19). This replaced a blocking modal
// overlay (`UsageCard`, `.usage-overlay`) that was both the first ask and the
// reopened review; the overlay, its scrim, its dialog semantics and
// `overlayMode` are all gone. A wall in front of the product is a poor way to
// earn a yes, and once the ask is non-blocking there is nothing left for a modal
// to do.
//
// `reviewing` decides WHETHER the strip is on screen and nothing else — the
// markup is byte-identical either way (pinned by a test). It briefly carried a
// "Currently on/off" line and a close button; both were removed, which left the
// two modes with nothing to distinguish them, so the distinction went too.
//
// With no close button of its own, the way back out of a review that changed
// nothing is the footer control that opened it: it TOGGLES `reviewing`.
//
// What being non-blocking costs is a persistence rule: a strip nobody is forced
// to look at must survive repeat opens, or it is simply missed. Hence
// stripVisible keys on whether the question has been ANSWERED, never on whether
// it has been SHOWN.
//
// Two independent stored facts, deliberately not conflated:
//   usageAsked  -> has the ask ever been SHOWN? Written the first time it
//                  renders. NOT what decides whether the strip shows; it is what
//                  makes the footer control reachable.
//   usageConsent-> has the user ANSWERED, and how? true / false / absent.
//
// What is sent is shown IN the strip, as a receipt of one event (2026-12-30): the Chrome Web
// Store user-data FAQ wants the in-product disclosure to name the data types, not only a privacy
// policy. The full ledger still lives in PRIVACY.md, linked from the receipt.
//
// History: from 2026-08-19 the disclosure was only a link, to save popup height; the receipt
// reverses that, since the list of what is sent is the most persuasive content on the surface.
// There is still no "Currently on/off" line: the footer control that reopens the strip shows it.

// 2026-12-30 (spec: docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md): the
// strip became a short note. It opens with the question, says why in one line, and shows exactly what one event would send, filled in with the action the user just took.
// It names nothing the user cannot see (no feature names, no dates, no claims that can go stale).
// The quiet answer is "Not now", because a re-ask follows 180 days later; "Don't ask again"
// appears on re-asks only. Showing the payload is what Ubuntu did. A signature and the
// maintainer's picture were tried and removed (owner, 2026-12-30).

// Pure decision: is the consent surface on screen?
//   consent:    undefined -> storage unresolved; render nothing rather than flash
//               null      -> never answered; ask, and keep asking until answered
//               true/false-> answered; only a due re-ask or an explicit review reopens it
//   due:        a "Not now" is due for its re-ask (src/usage/consentRule.ts)
//   justShared: this page's own "Yes" was just given; one thank-you line, then gone
type UsageProps = {
  consent?: boolean | null;
  due?: boolean;
  reviewing?: unknown;
  justShared?: boolean;
};

export function stripVisible({ consent, due, reviewing, justShared }: UsageProps) {
  return (
    consent !== undefined &&
    (justShared === true || due === true || consent === null || reviewing === true)
  );
}

function Receipt({ event, version }: { event: string; version: string }) {
  return (
    <div class={styles.receipt}>
      <div class={styles.receiptCap}>
        <svg class={styles.eye} width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8Z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
          />
          <circle cx="8" cy="8" r="1.9" fill="currentColor" />
        </svg>
        What one event looks like
        <a class={styles.receiptLink} href={PRIVACY_URL} target="_blank" rel="noreferrer">
          Everything sent ›
        </a>
      </div>
      <dl class={styles.receiptRows}>
        <dt>feature</dt>
        <dd>{event}</dd>
        <dt>version</dt>
        <dd>{version}</dd>
        <dt>id</dt>
        <dd>a random number</dd>
      </dl>
      <div class={styles.receiptNever}>
        <svg class={styles.shield} width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
          <path
            d="M8 1.6 13.2 3.6v4.1c0 3.2-2.2 5.6-5.2 6.7-3-1.1-5.2-3.5-5.2-6.7V3.6Z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
          />
          <path
            d="m5.6 8 1.7 1.7L10.6 6.4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        Never your documents, customer data or org.
      </div>
    </div>
  );
}

export default function UsageStrip({
  consent,
  due,
  reask,
  reviewing,
  justShared,
  event,
  version,
  wide,
  onAnswer,
}: UsageProps & {
  /** The ask follows an earlier "Not now": offer "Don't ask again". */
  reask?: boolean;
  /** The action the user just took, in plain words: "you opened this popup". */
  event: string;
  version: string;
  /** The Console's layout: the receipt beside the message instead of below it. */
  wide?: boolean;
  onAnswer: (choice: UsageChoice) => void;
}) {
  if (!stripVisible({ consent, due, reviewing, justShared })) return null;
  const cls = `${styles.usageStrip}${wide ? ` ${styles.isWide}` : ''}`;

  if (justShared) {
    return (
      // Never laid out wide: the thank-you is one row, the check mark at its end.
      <section class={`${styles.usageStrip} ${styles.isThanks}`} aria-live="polite">
        <div>
          <div class={styles.thanksTitle}>Thank you. That helps a lot.</div>
          <div class={styles.thanksNote}>You can turn it off any time from the footer.</div>
        </div>
        <span class={styles.thanksMark} aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 16 16">
            <path
              d="m3.5 8.4 2.9 2.9 6.1-6.6"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
      </section>
    );
  }

  const sharing = consent === true;
  const showNever = reask === true && !sharing;
  const closing = showNever
    ? 'Prefer not to? "Don\'t ask again" hides this for good.'
    : 'It takes one click, and you can turn it off any time.';

  return (
    <section class={cls} aria-labelledby="usage-strip-lead">
      <div class={styles.message}>
        <p class={styles.usageStripText}>
          <b id="usage-strip-lead" class={styles.question}>
            Will you share which features you use?
          </b>
          <span class={styles.greeting}>{greetingFor(new Date())}</span> We shape this extension
          around how people actually use it, so your use helps decide what we build next and what we
          retire. {closing}
        </p>
        <div class={styles.usageStripActions}>
          <button
            class={styles.usageStripYes}
            data-testid="usage-strip-accept"
            onClick={() => onAnswer('yes')}
          >
            <svg class={styles.heart} width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M8 13.6S2 10 2 5.9A3 3 0 0 1 8 4.6a3 3 0 0 1 6 1.3C14 10 8 13.6 8 13.6Z"
                fill="currentColor"
              />
            </svg>
            {sharing ? 'Keep sharing usage data' : 'Yes, share usage data'}
          </button>
          <button
            class={styles.usageStripNo}
            data-testid="usage-strip-decline"
            onClick={() => onAnswer('notNow')}
          >
            {sharing ? 'Turn off' : 'Not now'}
          </button>
          {showNever && (
            <button
              class={styles.usageStripNever}
              data-testid="usage-strip-never"
              onClick={() => onAnswer('never')}
            >
              Don't ask again
            </button>
          )}
        </div>
      </div>
      <Receipt event={event} version={version} />
    </section>
  );
}

// Always-reachable entry point back into the strip. Lives in the footer because
// that is the only region rendered on every page, supported or not. It does NOT
// flip the setting: clicking TOGGLES the strip, so a change of mind happens next
// to the explanation rather than as a silent state flip — and, since the strip
// carries no close button, this is also how a reader who changed nothing gets
// back out.
export function UsageFooterButton({
  asked,
  consent,
  neverAsk,
  onToggle,
}: {
  asked?: boolean;
  consent?: boolean | null;
  /** The user chose "Don't ask again" (or turned it off): say no more asks are coming. */
  neverAsk?: boolean;
  onToggle: () => void;
}) {
  // Renders as soon as the ask has been shown once — including when it was never
  // answered, otherwise there would be no way back to it.
  if (asked !== true) return null;
  const on = consent === true;
  return (
    <button
      type="button"
      class={`${styles.footerUsage}${on ? ` ${styles.isOn}` : ''}`}
      data-testid="usage-footer-button"
      title={
        on
          ? "Usage data is on. Click to see what's sent, or turn it off."
          : neverAsk
            ? "Usage data is off and we won't ask again. Click to see what it does, or turn it on."
            : 'Usage data is off. Click to see what it does.'
      }
      onClick={onToggle}
    >
      <span class={styles.footerUsageDot} aria-hidden="true"></span>
      Usage data {on ? 'on' : 'off'}
    </button>
  );
}
