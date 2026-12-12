import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import { devAgentBase, devAgentLabel, DEV_AGENT_KEY, markDevBuild } from '../src/agent/devAgent.js';

// build.js returns before building when it is required, so this reads buildFlags and builds nothing.
const { buildFlags } = createRequire(import.meta.url)('../build.js') as {
  buildFlags: (argv: string[]) => {
    define: { __DEV_AGENT__: 'true' | 'false' };
    hostPermissions: string[];
    nameSuffix: string;
  };
};

describe('devAgentBase', () => {
  it('local', () => expect(devAgentBase({ kind: 'local' })).toBe('http://localhost:4111/api/v1'));

  it('review app of an MR', () =>
    expect(devAgentBase({ kind: 'review', mr: 123 })).toBe(
      'https://review-pat-mr-fabry-123.review.r8.lol/api/v1',
    ));

  it.each([
    undefined,
    null,
    'local',
    {},
    { kind: 'prod' },
    { kind: 'other' },
    { kind: 'review' },
    { kind: 'review', mr: 0 },
    { kind: 'review', mr: -4 },
    { kind: 'review', mr: 1.5 },
    { kind: 'review', mr: '123' },
  ])('production (null) for %j', (choice) => expect(devAgentBase(choice)).toBeNull());
});

describe('devAgentLabel', () => {
  it('names a dev agent, and nothing for production', () => {
    expect(devAgentLabel({ kind: 'local' })).toBe('local');
    expect(devAgentLabel({ kind: 'review', mr: 7 })).toBe('MR 7');
    expect(devAgentLabel({ kind: 'review' })).toBeNull();
    expect(devAgentLabel({ kind: 'prod' })).toBeNull();
    expect(devAgentLabel(undefined)).toBeNull();
  });
});

it('stores the choice under fabryDevAgent', () => expect(DEV_AGENT_KEY).toBe('fabryDevAgent'));

describe('buildFlags', () => {
  it('a plain build turns the dev agent off and adds no permission', () =>
    expect(buildFlags(['node', 'build.js'])).toEqual({
      define: { __DEV_AGENT__: 'false' },
      hostPermissions: [],
      nameSuffix: '',
    }));

  it('--dev turns it on and allows the local agent', () =>
    expect(buildFlags(['node', 'build.js', '--dev', '--watch'])).toEqual({
      define: { __DEV_AGENT__: 'true' },
      hostPermissions: ['http://localhost:4111/*'],
      nameSuffix: ' (dev)',
    }));
});

describe('markDevBuild', () => {
  it('puts an orange DEV badge on the toolbar icon', () => {
    const action = { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() };
    markDevBuild(action);
    expect(action.setBadgeText).toHaveBeenCalledWith({ text: 'DEV' });
    expect(action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#d97706' });
  });

  it('does nothing without chrome.action (an old Chrome, or a test)', () => {
    expect(() => markDevBuild(undefined)).not.toThrow();
  });
});
