// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { h, render } from 'preact';
import DevAgentRow from '../src/popup/components/DevAgentRow.jsx';

// The developer build's Fabry agent picker (spec 2026-12-12-dev-agent-switch-design.md). It
// reads and writes chrome.storage.local.fabryDevAgent itself; the Console reads it at boot.

async function waitFor(cond: () => unknown, timeout = 2000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

let state: any;
beforeEach(() => {
  state = {};
  globalThis.chrome = {
    storage: {
      local: {
        get: vi.fn(async () => ({ ...state })),
        set: vi.fn(async (obj) => Object.assign(state, obj)),
      },
    },
  } as any;
  document.body.innerHTML = '';
});

afterEach(() => {
  render(null, document.body);
});

async function mount(seed: any = {}) {
  Object.assign(state, seed);
  render(<DevAgentRow />, document.body);
  await waitFor(() => document.body.querySelector('[data-dev-agent-row] select'));
  return document.body.querySelector<HTMLSelectElement>('[data-dev-agent-row] select')!;
}

function choose(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

const mrInput = () =>
  document.body.querySelector<HTMLInputElement>('[data-dev-agent-row] input[type="number"]');

describe('DevAgentRow', () => {
  it('starts on Production when nothing is stored, with no MR field', async () => {
    const select = await mount();
    expect(select.value).toBe('prod');
    expect(select.selectedOptions[0].textContent).toBe('Production');
    expect(mrInput()).toBeNull();
  });

  it('shows a stored review choice with its MR number', async () => {
    const select = await mount({ fabryDevAgent: { kind: 'review', mr: 42 } });
    await waitFor(() => select.value === 'review');
    expect(mrInput()!.value).toBe('42');
  });

  it('stores Local :4111', async () => {
    const select = await mount();
    choose(select, 'local');
    await waitFor(() => (chrome.storage.local.set as any).mock.calls.length > 0);
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({ fabryDevAgent: { kind: 'local' } });
  });

  it('stores Review app without a number and asks for one', async () => {
    const select = await mount();
    choose(select, 'review');
    await waitFor(() => mrInput());
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
      fabryDevAgent: { kind: 'review' },
    });
    expect(document.body.textContent).toContain('Enter the MR number');
  });

  it('stores the MR number typed in', async () => {
    const select = await mount();
    choose(select, 'review');
    await waitFor(() => mrInput());
    const input = mrInput()!;
    input.value = '123';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(
      () => (chrome.storage.local.set as any).mock.lastCall?.[0]?.fabryDevAgent?.mr === 123,
    );
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
      fabryDevAgent: { kind: 'review', mr: 123 },
    });
    expect(document.body.textContent).not.toContain('Enter the MR number');
  });

  it('a number that is not a positive whole one is stored as no number', async () => {
    const select = await mount();
    choose(select, 'review');
    await waitFor(() => mrInput());
    const input = mrInput()!;
    input.value = '1.5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => (chrome.storage.local.set as any).mock.calls.length > 1);
    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({
      fabryDevAgent: { kind: 'review' },
    });
  });

  it('says a switch applies on the next Console load', async () => {
    await mount();
    expect(document.body.textContent).toContain('Applies when the Console reloads');
  });
});
