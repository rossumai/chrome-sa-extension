// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

// initFabry decides Fabry Chat's availability from agentApi.checkAgent(). An expired session
// (401) must read as "Session expired", as it did when /health passed and loadChats got the 401.
vi.mock('../src/agent/agentApi.js', () => ({
  checkAgent: vi.fn(),
  listCommands: vi.fn(() => Promise.resolve([])),
  SESSION_EXPIRED: 'Session expired. Reopen the Console from a Rossum page to reconnect.',
}));
vi.mock('../src/fabry/chat.js', () => ({ loadChats: vi.fn(), openChat: vi.fn() }));

import { initFabry } from '../src/fabry/index.jsx';
import * as agentApi from '../src/agent/agentApi.js';
import * as chat from '../src/fabry/chat.js';
import * as store from '../src/fabry/store.js';

beforeEach(() => {
  vi.clearAllMocks();
  store.agentAvailable.value = null;
  store.error.value = null;
  globalThis.chrome = {
    storage: { local: { get: vi.fn(() => Promise.resolve({})), set: vi.fn() } },
  } as any;
});

describe('initFabry agent probe', () => {
  it('available: loads the chat list', async () => {
    vi.mocked(agentApi.checkAgent).mockResolvedValue('available');
    await initFabry();
    expect(store.agentAvailable.value).toBe(true);
    expect(chat.loadChats).toHaveBeenCalled();
  });

  it('session expired: not available, and says so rather than "offline"', async () => {
    vi.mocked(agentApi.checkAgent).mockResolvedValue('session-expired');
    await initFabry();
    expect(store.agentAvailable.value).toBe(false);
    expect(store.error.value).toMatch(/^Session expired/);
    expect(chat.loadChats).not.toHaveBeenCalled();
  });

  it('unavailable: not available, no error message (the offline screen)', async () => {
    vi.mocked(agentApi.checkAgent).mockResolvedValue('unavailable');
    await initFabry();
    expect(store.agentAvailable.value).toBe(false);
    expect(store.error.value).toBeNull();
  });
});
