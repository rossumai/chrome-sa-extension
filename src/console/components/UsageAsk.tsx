// The usage-data ask in the Console: the popup's own strip, above the active app, while the ask
// is due (never answered, or a "Not now" 180 days old), and for the rest of the visit after a
// yes, to say thank you. Spec:
// docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md, a delta on
// docs/superpowers/specs/2026-12-30-usage-consent-console-and-reask-design.md §5.4.
//
// There is no footer control here: changing an answer stays in the popup's footer. An answer
// given in the popup hides this strip through the hook's chrome.storage.onChanged listener.
import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import UsageStrip from '../../popup/components/UsageStrip.jsx';
import { useUsageConsent } from '../../usage/useUsageConsent.js';
import { APPS } from '../apps.jsx';
import { activeApp } from '../store.js';
import styles from './UsageAsk.module.css';

export default function UsageAsk() {
  const usage = useUsageConsent();
  const { due, justShared } = usage;

  // Recorded once the ask is on screen, as the popup does, so the popup's footer control (which
  // only renders once the ask has been shown) is reachable after a Console-only ask.
  useEffect(() => {
    if (due && usage.asked === false) usage.markAsked();
  }, [due, usage.asked]);

  if (!due && !justShared) return null;
  const manifest = chrome.runtime.getManifest();
  const app = APPS.find((a) => a.id === activeApp.value);
  return (
    <div class={styles.ask}>
      <UsageStrip
        consent={usage.consent}
        due={due}
        reask={usage.reask}
        reviewing={false}
        justShared={justShared}
        event={app ? `you opened ${app.description}` : 'you opened the Console'}
        version={manifest.version_name || manifest.version}
        wide
        onAnswer={usage.answer}
      />
    </div>
  );
}
