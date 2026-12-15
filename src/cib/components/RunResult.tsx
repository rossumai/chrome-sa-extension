// src/cib/components/RunResult.tsx
// Step 5: what the last run did. Everything shown comes from the engine as it is (verdict(),
// blockers, notes, progress); this component only arranges it.
import { h, Fragment } from 'preact';
import { phasePercent, phasesOf, phaseStates, splitVerdict, stopNote } from '../view.js';
import type { PhaseLog, RunMode } from '../view.js';
import type { Choice, Resolutions, UpgradeItem } from '../upgrade.js';
import styles from './App.module.css';
import ctl from '../../ui/controls.module.css';
import seg from '../../ui/Segmented.module.css';
import inp from '../../ui/Input.module.css';

export type RunView = {
  mode: RunMode;
  running: boolean;
  failed: boolean;
  // the message of the error a run threw
  error?: string;
  runId: string;
  status: string;
  clock: string;
  detail?: string;
  phases: PhaseLog;
  outcome: {
    status: string;
    verdict: { tone: 'ok' | 'warn' | 'fail'; text: string };
    blockers?: string[];
    notes: string[];
    details: string;
    stats?: { objects: number; started: number; invoked: number; pending: number };
    // an upgrade's objects, in plan order
    upgrade?: UpgradeItem[];
    // hooks deployed without client_secret, with their page in the Rossum UI
    needSecret?: { name: string; page: string }[];
  } | null;
  // an upgrade plan's conflicts can be settled before Upgrade: the admin's choices so far
  choose?: { resolutions: Resolutions; set: (r: Resolutions) => void };
  log: string;
  // a Coupa check function is still in the org
  probeLeft: boolean;
};

const TITLES: Record<RunMode, [running: string, stopped: string, result: string]> = {
  check: ['Checking', 'Check stopped', 'Check result'],
  deploy: ['Deploying', 'Deploy stopped', 'Deploy result'],
  'upgrade-check': ['Checking the upgrade to', 'Upgrade check stopped', 'Upgrade plan'],
  upgrade: ['Upgrading to', 'Upgrade stopped', 'Upgrade result'],
};

export const runTitle = (run: RunView, version: string): string => {
  const [running, stopped, result] = TITLES[run.mode];
  if (run.running) return `${running} CIB ${version}`;
  if (run.failed && !run.outcome) return stopped;
  return result;
};

const ACTION: Record<UpgradeItem['action'], string> = {
  update: 'update',
  create: 'create',
  same: 'no change',
  removed: 'removed from the release',
};

const show = (v: unknown) => (v === undefined ? 'nothing' : JSON.stringify(v));
// JSON only: a string is typed with its quotes, so `123` and `"123"` cannot be confused
const parse = (t: string): { value: unknown } | undefined => {
  try {
    return { value: JSON.parse(t) };
  } catch {
    return undefined;
  }
};

// one conflict's choice: the organization's value (the default), the release's, or one typed in
function ChoiceRow({
  item,
  c,
  choose,
}: {
  item: string;
  c: Choice;
  choose: NonNullable<RunView['choose']>;
}) {
  const r = choose.resolutions[item]?.[c.path];
  const pick = !r ? 'org' : r.own !== undefined ? 'own' : 'release';
  const put = (x?: { value?: unknown; own?: string; take?: 'release' }) => {
    const { [c.path]: _old, ...rest } = choose.resolutions[item] ?? {};
    choose.set({
      ...choose.resolutions,
      [item]: x ? { ...rest, [c.path]: { org: c.org, ...x } } : rest,
    });
  };
  const seed = c.org !== undefined ? c.org : c.release;
  const opts: [string, string, () => void][] = [
    ['org', 'Keep the organization’s', () => put()],
    ['release', 'Take the release’s', () => put({ value: c.release, take: 'release' })],
    ['own', 'Own value', () => put({ value: seed, own: show(seed) })],
  ];
  return (
    <div class={styles.choice} data-choice={c.path}>
      <div class={seg.root} role="group" aria-label={`Value of ${c.path}`}>
        {opts.map(([k, label, on]) => (
          <button
            type="button"
            class={seg.opt + (pick === k ? ' ' + seg.on : '')}
            aria-pressed={pick === k}
            data-pick={k}
            title={k === 'org' ? show(c.org) : k === 'release' ? show(c.release) : undefined}
            onClick={on}
          >
            {label}
          </button>
        ))}
      </div>
      {pick === 'own' && (
        <input
          class={inp.input}
          value={r!.own}
          aria-label={`Own value of ${c.path} (JSON)`}
          aria-invalid={r!.value === undefined}
          onInput={(e: any) => put({ ...parse(e.target.value), own: e.target.value })}
        />
      )}
      <span class={styles.choiceNote} data-choice-note>
        {pick === 'own' && r!.value === undefined
          ? 'Not valid JSON: the organization’s value is kept'
          : pick !== 'org'
            ? `Replaces all of ${c.path}`
            : ''}
      </span>
    </div>
  );
}

// the objects an upgrade changes or reports; unchanged ones only as a count
function UpgradeList({ items, choose }: { items: UpgradeItem[]; choose?: RunView['choose'] }) {
  const shown = items.filter(
    (i) => i.action !== 'same' || i.conflicts.length || i.removed.length || i.resolved?.length,
  );
  const same = items.length - shown.length;
  return (
    <div class={styles.issues} data-upgrade>
      <div class={styles.groupHead}>
        Objects <span class={styles.count}>{shown.length}</span>
        {same ? ` · ${same} unchanged` : ''}
      </div>
      {shown.map((i) => (
        <div
          class={`${styles.issue} ${i.conflicts.length ? styles.issueBlock : styles.issueNote}`}
          data-item={i.action}
        >
          <span>{i.conflicts.length ? '!' : i.action === 'create' ? '+' : '~'}</span>
          <span>
            <b>{ACTION[i.action]}</b> {i.type} {i.name}
            {!!i.fields.length && ` · ${i.fields.join(', ')}`}
            {!!(i.conflicts.length + i.removed.length + (i.resolved?.length ?? 0)) && (
              <details open={!!choose && !!i.conflicts.length}>
                <summary>
                  {[
                    i.conflicts.length &&
                      `${i.conflicts.length} ${i.conflicts.length === 1 ? 'conflict' : 'conflicts'}, kept as in the organization${choose ? ' unless you choose' : ''}`,
                    i.resolved?.length && `${i.resolved.length} set as chosen`,
                    i.removed.length && `${i.removed.length} parts removed from the release`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </summary>
                <ul>
                  {i.conflicts.map((x, n) => (
                    <li>
                      {x}
                      {choose && i.choices?.[n] && (
                        <ChoiceRow item={i.key} c={i.choices[n]} choose={choose} />
                      )}
                    </li>
                  ))}
                  {i.resolved?.map((x) => (
                    <li>{x}</li>
                  ))}
                  {i.removed.map((x) => (
                    <li>{x}: not in the release any more, kept</li>
                  ))}
                </ul>
              </details>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

const ICON = { ok: '✓', warn: '!', fail: '✕' };

export default function RunResult({ run }: { run: RunView }) {
  const o = run.outcome;
  const PHASES = phasesOf(run.mode);
  const states = phaseStates(
    run.phases,
    run.running ? 'running' : run.failed ? 'fail' : 'ok',
    PHASES,
  );
  const v = o && splitVerdict(o.verdict.text);
  const notes = [
    ...(o?.notes ?? []),
    ...(o?.status === 'done' && run.probeLeft
      ? ['The Coupa check function is still deployed. Remove it in step 3.']
      : []),
  ];
  const lines = run.log.trimEnd().split('\n').length;
  const copy = () => navigator.clipboard?.writeText(run.log).catch(() => {});
  return (
    <div class={styles.stepBody}>
      {run.running && (
        // one line of fixed height: release file paths differ in length on every progress event,
        // and a wrapping line moved everything below it. Cut at the START, where the repo and tag
        // repeat, so the file name stays readable
        <div class={`${styles.hint} ${styles.detail}`} title={run.detail} data-detail>
          <span dir="ltr">{run.detail}</span>
        </div>
      )}
      {run.error && !run.running && (
        <div class={`${styles.verdict} ${styles.fail}`} data-verdict data-help="verdict">
          <span class={styles.verdictIco}>⏸</span>
          <div>
            <b>Stopped with an error</b>
            <div class={styles.errText}>{run.error}</div>
            <div>{stopNote(run.mode, run.phases.current, run.runId)}</div>
          </div>
        </div>
      )}
      {o && v && (
        <div class={`${styles.verdict} ${styles[o.verdict.tone]}`} data-verdict data-help="verdict">
          <span class={styles.verdictIco}>{ICON[o.verdict.tone]}</span>
          <div>
            <b>{v.head}</b>
            {v.rest && <div>{v.rest}</div>}
          </div>
        </div>
      )}
      {o?.stats && (
        <div class={styles.stats}>
          <div class={styles.stat} data-stat="objects">
            <b>{o.stats.objects}</b>
            <span>objects created</span>
          </div>
          <div class={styles.stat} data-stat="imports">
            <b>
              {o.stats.started} / {o.stats.invoked}
            </b>
            <span>imports started</span>
          </div>
          <div
            class={`${styles.stat} ${o.stats.pending ? styles.statWarn : ''}`}
            data-stat="missing"
            data-warn={o.stats.pending ? 'true' : 'false'}
          >
            <b>{o.stats.pending}</b>
            <span>
              {o.stats.pending === 1 ? 'dataset still missing' : 'datasets still missing'}
            </span>
          </div>
        </div>
      )}
      {o?.upgrade && <UpgradeList items={o.upgrade} choose={run.choose} />}
      {!!o?.needSecret?.length && (
        <div class={styles.issues} data-need-secret>
          <div class={styles.groupHead}>
            Add client_secret to these hooks <span class={styles.count}>{o.needSecret.length}</span>
          </div>
          {o.needSecret.map((x) => (
            <div class={`${styles.issue} ${styles.issueNote}`}>
              <span>!</span>
              <span>
                <a href={x.page} target="_blank" rel="noreferrer">
                  {x.name}
                </a>{' '}
                · Secrets: <code>client_secret</code>
              </span>
            </div>
          ))}
        </div>
      )}
      {!!o?.blockers?.length && (
        <div class={styles.issues}>
          <div class={styles.groupHead}>
            Blockers <span class={styles.count}>{o.blockers.length}</span>
          </div>
          {o.blockers.map((b) => (
            <div class={`${styles.issue} ${styles.issueBlock}`}>
              <span>✕</span>
              <span>{b}</span>
            </div>
          ))}
        </div>
      )}
      {!!notes.length && (
        <div class={styles.issues}>
          <div class={styles.groupHead}>
            {o?.blockers?.length ? 'Notes, not blocking' : 'Notes'}{' '}
            <span class={styles.count}>{notes.length}</span>
          </div>
          {notes.map((n) => (
            <div class={`${styles.issue} ${styles.issueNote}`}>
              <span>i</span>
              <span>{n}</span>
            </div>
          ))}
        </div>
      )}
      <div class={styles.phaseBar}>
        {states.map((s, i) => (
          <span
            class={`${styles.seg} ${styles['seg_' + s]}`}
            style={
              s === 'now' ? `--p:${phasePercent(run.phases.counts[PHASES[i][0]])}%` : undefined
            }
          ></span>
        ))}
      </div>
      <ul class={styles.phaseList} data-help="phases">
        {PHASES.map(([k, label, ro], i) => {
          const c = run.phases.counts[k];
          return (
            <li class={styles['ph_' + states[i]]} data-phase={k} data-state={states[i]}>
              <span class={styles.phMark}>
                {states[i] === 'done'
                  ? '✓'
                  : states[i] === 'fail'
                    ? '!'
                    : states[i] === 'now'
                      ? ''
                      : i + 1}
              </span>
              {label}
              {ro && <span class={styles.ro}>read-only</span>}
              <span class={styles.phCount}>{c ? `${c.done}/${c.total}` : ''}</span>
            </li>
          );
        })}
      </ul>
      {o && o.details !== '{}' && (
        <details class={styles.log}>
          <summary>Details (JSON)</summary>
          <pre class={styles.pre}>{o.details}</pre>
        </details>
      )}
      {run.log && (
        <div class={styles.log} data-log>
          <div class={styles.logHead}>
            <span>Log · {lines === 1 ? '1 line' : `${lines} lines`}</span>
            <button type="button" class={`${ctl.btn} ${ctl.btnSm}`} onClick={copy}>
              Copy
            </button>
          </div>
          <pre class={styles.pre}>
            {run.log.split('\n').map((l, i) => {
              // the time, greyed, so the messages read as one column
              const m = /^(\d\d:\d\d:\d\d) /.exec(l);
              return (
                <>
                  {i ? '\n' : ''}
                  {m ? (
                    <>
                      <span class={styles.logTime}>{m[1]}</span>
                      {l.slice(8)}
                    </>
                  ) : (
                    l
                  )}
                </>
              );
            })}
          </pre>
        </div>
      )}
    </div>
  );
}
