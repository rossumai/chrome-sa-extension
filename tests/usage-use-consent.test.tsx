// @vitest-environment jsdom
//
// The one reader and writer of usage consent for the popup and the Console. Spec:
// docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useUsageConsent, type UsageConsent } from '../src/usage/useUsageConsent.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_000 * DAY;

let stored: Record<string, unknown>;
let sets: Record<string, unknown>[];
let listeners: ((changes: any, area: string) => void)[];
let getFails: boolean;
let root: HTMLElement;
let latest: UsageConsent;

function Probe() {
  latest = useUsageConsent(() => NOW);
  return null;
}

async function mount() {
  await act(async () => {
    render(<Probe />, root);
  });
  await act(async () => {});
}

beforeEach(() => {
  stored = {};
  sets = [];
  listeners = [];
  getFails = false;
  (globalThis as any).chrome = {
    storage: {
      local: {
        get: async (keys: string[]) => {
          if (getFails) throw new Error('storage gone');
          return Object.fromEntries(keys.filter((k) => k in stored).map((k) => [k, stored[k]]));
        },
        set: async (obj: Record<string, unknown>) => {
          sets.push(obj);
          Object.assign(stored, obj);
        },
        remove: async () => {},
      },
      session: { remove: async () => {} },
      onChanged: {
        addListener: (fn: any) => listeners.push(fn),
        removeListener: (fn: any) => (listeners = listeners.filter((l) => l !== fn)),
      },
    },
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = document.getElementById('root')!;
});

afterEach(() => {
  render(null, root);
  delete (globalThis as any).chrome;
});

describe('useUsageConsent', () => {
  it('asks a user who never answered', async () => {
    await mount();
    expect(latest.consent).toBeNull();
    expect(latest.due).toBe(true);
  });

  it('legacy decline is stamped once and not due', async () => {
    stored = { usageConsent: false };
    await mount();
    expect(sets).toEqual([{ usageDeclinedAt: NOW, usageDeclines: 1 }]);
    expect(latest.due).toBe(false);
  });

  it('a 180-day-old "Not now" is due, and is a re-ask', async () => {
    stored = { usageConsent: false, usageDeclinedAt: NOW - 180 * DAY, usageDeclines: 1 };
    await mount();
    expect(sets).toEqual([]);
    expect(latest.due).toBe(true);
    expect(latest.reask).toBe(true);
  });

  it('a first ask is not a re-ask', async () => {
    await mount();
    expect(latest.reask).toBe(false);
  });

  it('reports a user who asked never to be asked again', async () => {
    stored = { usageConsent: false, usageDeclinedAt: 0, usageDeclines: 2 };
    await mount();
    expect(latest.neverAsk).toBe(true);
    expect(latest.due).toBe(false);
  });

  it("answer('notNow') on a consenting user writes usageDeclines: 2", async () => {
    stored = { usageConsent: true };
    await mount();
    await act(async () => latest.answer('notNow'));
    expect(sets).toContainEqual({ usageConsent: false, usageDeclinedAt: NOW, usageDeclines: 2 });
    expect(latest.consent).toBe(false);
    expect(latest.due).toBe(false);
  });

  it("answer('notNow') on a first ask writes usageDeclines: 1", async () => {
    await mount();
    await act(async () => latest.answer('notNow'));
    expect(sets).toContainEqual({ usageConsent: false, usageDeclinedAt: NOW, usageDeclines: 1 });
    expect(latest.due).toBe(false);
  });

  it("answer('never') on a re-ask writes usageDeclines: 2", async () => {
    stored = { usageConsent: false, usageDeclinedAt: NOW - 180 * DAY, usageDeclines: 1 };
    await mount();
    await act(async () => latest.answer('never'));
    expect(sets).toContainEqual({ usageConsent: false, usageDeclinedAt: NOW, usageDeclines: 2 });
    expect(latest.due).toBe(false);
    expect(latest.neverAsk).toBe(true);
  });

  it("answer('yes') writes only the flag and marks the thank-you", async () => {
    await mount();
    expect(latest.justShared).toBe(false);
    await act(async () => latest.answer('yes'));
    expect(sets).toEqual([{ usageConsent: true }]);
    expect(latest.consent).toBe(true);
    expect(latest.due).toBe(false);
    expect(latest.justShared).toBe(true);
  });

  it('a yes given in another surface shows no thank-you here', async () => {
    await mount();
    await act(async () => {
      listeners.forEach((l) => l({ usageConsent: { newValue: true } }, 'local'));
    });
    expect(latest.justShared).toBe(false);
  });

  it('an onChanged event with usageConsent: true clears due', async () => {
    await mount();
    expect(latest.due).toBe(true);
    await act(async () => {
      listeners.forEach((l) => l({ usageConsent: { newValue: true } }, 'local'));
    });
    expect(latest.consent).toBe(true);
    expect(latest.due).toBe(false);
  });

  it('ignores changes in another storage area', async () => {
    await mount();
    await act(async () => {
      listeners.forEach((l) => l({ usageConsent: { newValue: true } }, 'session'));
    });
    expect(latest.due).toBe(true);
  });

  it('a rejected read leaves due false and asked true', async () => {
    getFails = true;
    await mount();
    expect(latest.due).toBe(false);
    expect(latest.asked).toBe(true);
  });

  it('markAsked writes usageAsked once', async () => {
    await mount();
    await act(async () => latest.markAsked());
    await act(async () => latest.markAsked());
    expect(sets.filter((s) => 'usageAsked' in s)).toEqual([{ usageAsked: true }]);
    expect(latest.asked).toBe(true);
  });

  it('the onChanged listener is removed on unmount', async () => {
    await mount();
    expect(listeners).toHaveLength(1);
    await act(async () => {
      render(null, root);
    });
    expect(listeners).toHaveLength(0);
  });
});
