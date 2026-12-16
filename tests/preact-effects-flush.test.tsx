// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { h, render } from 'preact';
import { useEffect } from 'preact/hooks';
import { cancelPreactEffects } from './support/preactEffects.js';

// Preact runs effects — and, since Preact 11, unmount cleanups too — "after paint", on a timer.
// A test file that ended with such work queued let that timer fire after vitest had torn the
// jsdom environment down; the effect's `document` / `chrome` access then threw "is not defined"
// as an unhandled error and failed a fully green run (about one full run in four, locally and
// in CI). tests/setup.ts cancels the queued work at the end of every file; this pins that.

const pastTimer = () => new Promise((r) => setTimeout(r, 80)); // past the rAF and the 35 ms fallback

function mount(node: preact.ComponentChild) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(node, root);
  return root;
}

function Effect({ onRun }: { onRun: () => void }) {
  useEffect(onRun, []);
  return null;
}

function Cleanup({ onClean }: { onClean: () => void }) {
  useEffect(() => onClean, []);
  return null;
}

describe('after-paint work in tests', () => {
  it('still runs on its own timer while a file runs (timing unchanged)', async () => {
    let ran = 0;
    mount(<Effect onRun={() => ran++} />);
    expect(ran).toBe(0); // queued: Preact defers it past paint
    await pastTimer();
    expect(ran).toBe(1);
  });

  it('a cancelled effect never runs when its timer fires', async () => {
    let ran = 0;
    mount(<Effect onRun={() => ran++} />);
    cancelPreactEffects();
    await pastTimer();
    expect(ran).toBe(0);
  });

  it('a cancelled unmount cleanup never runs either', async () => {
    let cleaned = 0;
    const root = mount(<Cleanup onClean={() => cleaned++} />);
    await pastTimer(); // the mount effect ran
    render(null, root); // Preact 11 queues the cleanup past paint
    cancelPreactEffects();
    await pastTimer();
    expect(cleaned).toBe(0);
  });

  it('Preact keeps scheduling after a cancel: the next render flushes its queue', async () => {
    // Cancelling is meant for the END of a file. Mid-file, Preact's own queue still holds the
    // cancelled component, so the next render's flush runs it too — what matters is that Preact
    // is not left waiting on a timer that will never fire (its queue would then stall for good).
    let first = 0;
    let second = 0;
    mount(<Effect onRun={() => first++} />);
    cancelPreactEffects();
    mount(<Effect onRun={() => second++} />);
    await pastTimer();
    expect(second).toBe(1);
    expect(first).toBe(1);
  });
});
