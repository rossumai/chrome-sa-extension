// src/popup/components/DevAgentRow.tsx
// A developer build's Fabry agent picker (App renders it only when DEV_AGENT_BUILD): which agent
// every Fabry call in the Console goes to. It stores the choice under DEV_AGENT_KEY and nothing
// else; the Console reads it at boot (src/console/index.tsx) and turns it into an agent URL with
// devAgentBase, which only ever builds the local or a review-app URL.
import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { DEV_AGENT_KEY, type DevAgentChoice } from '../../agent/devAgent.js';
import tg from './Toggle.module.css';
import styles from './DevAgentRow.module.css';

type Kind = DevAgentChoice['kind'];

function asChoice(raw: any): DevAgentChoice {
  if (raw?.kind === 'local') return { kind: 'local' };
  if (raw?.kind === 'review') {
    return Number.isInteger(raw.mr) && raw.mr > 0
      ? { kind: 'review', mr: raw.mr }
      : { kind: 'review' };
  }
  return { kind: 'prod' };
}

export default function DevAgentRow() {
  const [choice, setChoice] = useState<DevAgentChoice>({ kind: 'prod' });

  useEffect(() => {
    chrome.storage.local.get([DEV_AGENT_KEY]).then(
      (stored) => setChoice(asChoice(stored[DEV_AGENT_KEY])),
      () => {},
    );
  }, []);

  const save = (next: DevAgentChoice) => {
    setChoice(next);
    chrome.storage.local.set({ [DEV_AGENT_KEY]: next });
  };

  const onKind = (e: Event) => {
    const kind = (e.target as HTMLSelectElement).value as Kind;
    save(kind === 'review' && choice.mr ? { kind, mr: choice.mr } : { kind });
  };

  const onMr = (e: Event) => {
    const n = Number((e.target as HTMLInputElement).value);
    save(Number.isInteger(n) && n > 0 ? { kind: 'review', mr: n } : { kind: 'review' });
  };

  return (
    <section data-dev-agent-row class={`${tg.toggleGroup} ${styles.row}`}>
      <span class={tg.groupLabel}>Fabry agent (dev build)</span>
      <div class={styles.controls}>
        <select class={styles.select} value={choice.kind} onChange={onKind}>
          <option value="prod">Production</option>
          <option value="local">Local :4111</option>
          <option value="review">Review app</option>
        </select>
        {choice.kind === 'review' && (
          <input
            class={styles.mr}
            type="number"
            min="1"
            step="1"
            placeholder="MR"
            aria-label="Merge request number"
            value={choice.mr ?? ''}
            onInput={onMr}
          />
        )}
      </div>
      {choice.kind === 'review' && !choice.mr && (
        <span class={styles.hint}>Enter the MR number of the mr-fabry review app.</span>
      )}
      <span class={styles.hint}>Applies when the Console reloads.</span>
    </section>
  );
}
