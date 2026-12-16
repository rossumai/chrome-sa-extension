// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

// Isolate the probe logic as a unit (initMdh has heavy side effects); test the
// exported helper that index.jsx uses. index.jsx sources availability from the
// Agent API's probeAgent(), so mock that module directly.
vi.mock('../src/agent/agentApi.js', () => ({ probeAgent: vi.fn(), init: vi.fn() }));

import { resolveAiAvailability } from '../src/mdh/index.jsx';
import * as api from '../src/mdh/api.js';
import { probeAgent } from '../src/agent/agentApi.js';

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  api.init('https://acme.rossum.app', 'tok');
});

describe('resolveAiAvailability', () => {
  it('uses a cached true without probing', async () => {
    sessionStorage.setItem('mdhAiAvailable_org1', 'true');
    expect(await resolveAiAvailability('org1')).toBe(true);
    expect(probeAgent).not.toHaveBeenCalled();
  });
  // Only `true` is cached: a false may be a 429, a timeout or a blip, and caching it would hide
  // the AI input for the rest of the session. An unavailable org re-probes once per reload.
  it('ignores a cached false and probes again', async () => {
    sessionStorage.setItem('mdhAiAvailable_org1', 'false');
    vi.mocked(probeAgent).mockResolvedValue(true);
    expect(await resolveAiAvailability('org1')).toBe(true);
    expect(probeAgent).toHaveBeenCalledTimes(1);
  });
  it('probes and caches on a miss (healthy ⇒ available)', async () => {
    vi.mocked(probeAgent).mockResolvedValue(true);
    expect(await resolveAiAvailability('org2')).toBe(true);
    expect(sessionStorage.getItem('mdhAiAvailable_org2')).toBe('true');
  });
  it('probes and does NOT cache an unavailable answer (throttled/unreachable/gated)', async () => {
    vi.mocked(probeAgent).mockResolvedValue(false);
    expect(await resolveAiAvailability('org3')).toBe(false);
    expect(sessionStorage.getItem('mdhAiAvailable_org3')).toBeNull();
  });
});
