// Preact runs effects — and, since Preact 11, unmount cleanups too — "after paint": hooks'
// afterNextFrame waits for a requestAnimationFrame or a 35 ms timeout, then a setTimeout. A test
// file that ended with that work queued left a timer that could fire after vitest tore the jsdom
// environment down; the effect's `document` / `chrome` access then threw "is not defined" as an
// unhandled error and failed a fully green run (seen in about one full run in four, in files that
// change every time: mdh-*, sidepanel-app, devtools-version-diff).
//
// Preact's public `options.requestAnimationFrame` hook decides how that work is scheduled.
// `trackPreactEffects` routes it through here with the SAME timing as Preact's own fallback, so no
// test sees a behaviour change while it runs. `cancelPreactEffects`, called by tests/setup.ts at the
// end of every file, marks whatever is still queued as done without running it: the components
// belong to a finished file, and a timer that fires later now does nothing — the way a page unload
// drops its pending callbacks. Flushing instead (running the work) was tried and rejected: running
// effects at a new moment exposed ordering assumptions in existing tests.
import { options } from 'preact';

const RAF_TIMEOUT = 35; // preact/hooks' own value

type Pending = { flush: () => void; done: boolean };
const pending: Pending[] = [];

function run(p: Pending): void {
  if (p.done) return;
  p.done = true;
  const i = pending.indexOf(p);
  if (i >= 0) pending.splice(i, 1);
  p.flush();
}

/** Install the tracking scheduler (tests/setup.ts, once per test file). */
export function trackPreactEffects(): void {
  // A NEW function each time: Preact reschedules when the hook's identity changes, so a cancel
  // (which reinstalls) cannot leave its queue waiting on a timer that will never run it.
  options.requestAnimationFrame = (flush: () => void) => {
    const p: Pending = { flush, done: false };
    pending.push(p);
    // preact/hooks' afterNextFrame, step for step, with `run(p)` in place of the callback.
    const raf = globalThis.requestAnimationFrame;
    const cancel = globalThis.cancelAnimationFrame;
    let frame: number | undefined;
    const done = () => {
      clearTimeout(timeout);
      if (frame !== undefined) cancel?.(frame);
      setTimeout(() => run(p));
    };
    const timeout = setTimeout(done, RAF_TIMEOUT);
    if (typeof raf === 'function') frame = raf(done);
  };
}

/** Drop every queued after-paint flush without running it (the end of a test file). */
export function cancelPreactEffects(): void {
  for (const p of pending.splice(0)) p.done = true;
  trackPreactEffects();
}
