// src/devtools/RequestInfo.tsx
// The (i) popover on the active tab: every GET behind the JSON it shows, in order — a lookup
// that only finds the object (a queue's `schema` link), then the request whose result is
// shown, or a note that a cached copy was served and no request was made.
import { h } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { RequestStep } from './store.js';
import styles from './RequestInfo.module.css';

function age(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

function Outcome({ step, now }: { step: RequestStep; now: number }) {
  if (step.cachedAt != null)
    return (
      <span
        class={styles.note}
      >{`No request: served from cache, fetched ${age(now - step.cachedAt)}`}</span>
    );
  if (step.failed) return <span class={`${styles.status} ${styles.bad}`}>failed</span>;
  return (
    <span class={styles.meta}>
      {step.status != null ? (
        <span class={`${styles.status}${step.status >= 400 ? ' ' + styles.bad : ''}`}>
          {step.status}
        </span>
      ) : null}
      {step.ms != null ? <span>{`${step.ms} ms`}</span> : null}
    </span>
  );
}

export default function RequestInfo({
  requests,
  domain,
  now,
  hidesResults,
  x = 0,
  y = 0,
  onCopyUrl,
  onCopyCurl,
}: {
  requests: RequestStep[];
  domain: string;
  now: number;
  hidesResults: boolean;
  x?: number;
  y?: number;
  onCopyUrl: (url: string) => void;
  onCopyCurl: (apiPath: string) => void;
}) {
  const shown = requests.find((r) => r.purpose === 'shown');
  const many = requests.length > 1;
  // Anchored under the (i); slid left when it would run off the panel's right edge.
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // From the width, not the current right edge: a re-run starts from an already-slid left.
    const room = window.innerWidth - 8 - el.getBoundingClientRect().width;
    el.style.left = `${Math.max(8, Math.min(x, room))}px`;
  }, [x, requests]);
  return (
    <div
      ref={ref}
      class={styles.info}
      style={`left:${x}px;top:${y}px`}
      role="dialog"
      aria-label="Request behind this JSON"
    >
      <ol class={styles.steps}>
        {requests.map((r, i) => (
          <li key={i} class={styles.step}>
            <div class={styles.line}>
              {many ? <span class={styles.num}>{i + 1}</span> : null}
              <span class={styles.method}>GET</span>
              <span class={styles.path}>{r.apiPath}</span>
              <Outcome step={r} now={now} />
            </div>
            {r.purpose === 'lookup' ? (
              <div
                class={styles.why}
              >{`Finds the object to show: follows its ${r.follows} link`}</div>
            ) : many ? (
              <div class={styles.why}>Its result is shown below</div>
            ) : null}
          </li>
        ))}
      </ol>
      <dl class={styles.facts}>
        <dt>Host</dt>
        <dd>{domain}</dd>
        <dt>Auth</dt>
        <dd>{'Authorization: Token ••••'}</dd>
      </dl>
      {hidesResults ? (
        <p class={styles.hint}>
          The editor hides <code>results</code>, an identical copy of <code>content</code> that the
          server also returns.
        </p>
      ) : null}
      {shown ? (
        <div class={styles.actions}>
          <button onClick={() => onCopyUrl(`${domain}${shown.apiPath}`)}>Copy URL</button>
          <button onClick={() => onCopyCurl(shown.apiPath)}>Copy as curl</button>
        </div>
      ) : null}
    </div>
  );
}
