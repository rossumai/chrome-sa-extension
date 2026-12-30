// @vitest-environment jsdom
//
// The usage-data ask in the Console, above the active app. Spec:
// docs/superpowers/specs/2026-12-30-usage-consent-periodic-ask-design.md.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import UsageAsk from '../src/console/components/UsageAsk.jsx';
import { activeApp } from '../src/console/store.js';

let stored: Record<string, unknown>;
let sets: Record<string, unknown>[];
let listeners: ((changes: any, area: string) => void)[];
let root: HTMLElement;

const strip = () => root.querySelector('[data-testid="usage-strip-accept"]');

async function mount() {
  await act(async () => {
    render(<UsageAsk />, root);
  });
  await act(async () => {});
}

beforeEach(() => {
  stored = {};
  sets = [];
  listeners = [];
  activeApp.value = 'sftp';
  (globalThis as any).chrome = {
    runtime: { getManifest: () => ({ version: '1.0', version_name: 'abc1234' }) },
    storage: {
      local: {
        get: async (keys: string[]) =>
          Object.fromEntries(keys.filter((k) => k in stored).map((k) => [k, stored[k]])),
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

describe('UsageAsk', () => {
  it('shows the ask when it is due', async () => {
    await mount();
    expect(strip()).not.toBeNull();
  });

  it('shows nothing to a user who already answered', async () => {
    stored = { usageConsent: true };
    await mount();
    expect(root.textContent).toBe('');
  });

  it('says thank you after yes, in place of the question', async () => {
    await mount();
    await act(async () => (strip() as HTMLButtonElement).click());
    expect(strip()).toBeNull();
    expect(root.textContent).toContain('Thank you. That helps a lot.');
    expect(sets).toContainEqual({ usageConsent: true });
  });

  it('names the open app as the example event, with the build', async () => {
    await mount();
    expect(root.textContent).toContain('you opened Browse SFTP servers');
    expect(root.textContent).toContain('abc1234');
  });

  it('offers "Don\'t ask again" on a re-ask 180 days after Not now', async () => {
    stored = {
      usageConsent: false,
      usageDeclinedAt: Date.now() - 181 * 24 * 60 * 60 * 1000,
      usageDeclines: 1,
    };
    await mount();
    expect(root.querySelector('[data-testid="usage-strip-never"]')).not.toBeNull();
  });

  it('hides it when another surface answers', async () => {
    await mount();
    await act(async () => {
      listeners.forEach((l) =>
        l(
          {
            usageConsent: { newValue: false },
            usageDeclinedAt: { newValue: Date.now() },
            usageDeclines: { newValue: 1 },
          },
          'local',
        ),
      );
    });
    expect(strip()).toBeNull();
  });

  it('writes usageAsked once when shown', async () => {
    await mount();
    await act(async () => {});
    expect(sets.filter((s) => 'usageAsked' in s)).toEqual([{ usageAsked: true }]);
  });
});
