// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// How initMdh decides `connected`. The real api.ts runs against a stubbed fetch shaped like
// production: since 2026-12-12 an IP-allowlist middleware answers Data Storage's healthz with a
// plain-text 403 for everyone (token or not), while every real endpoint still works. So
// healthz cannot prove a connection any more; an authenticated collections/list can.
vi.mock('../src/agent/agentApi.js', () => ({
  init: vi.fn(),
  probeAgent: vi.fn(() => Promise.resolve(false)),
}));

import { initMdh } from '../src/mdh/index.jsx';
import * as api from '../src/mdh/api.js';
import * as store from '../src/mdh/store.js';
import { activeApp } from '../src/console/store.js';

const DOMAIN = 'https://acme.rossum.app';

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: () =>
      typeof body === 'string'
        ? Promise.reject(new SyntaxError('not JSON'))
        : Promise.resolve(body),
  };
}

// `listStatus` is what POST collections/list answers; everything else behaves as in production.
function stubNetwork(listStatus: number) {
  const fetchMock = vi.fn((url: string) => {
    if (url.endsWith('/api/v1/internal/token_info'))
      return Promise.resolve(response(200, { organization_uuid: 'org-1' }));
    if (url.endsWith('/svc/data-storage/api/healthz'))
      return Promise.resolve(response(403, 'Forbidden'));
    if (url.endsWith('/svc/data-storage/api/v1/collections/list'))
      return Promise.resolve(
        response(listStatus, listStatus === 200 ? { result: [] } : { message: 'nope' }),
      );
    return Promise.resolve(response(404, { message: 'unexpected' }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function stubStorage() {
  globalThis.chrome = {
    storage: {
      local: {
        get: vi.fn(() => Promise.resolve({})),
        set: vi.fn(() => Promise.resolve()),
      },
    },
  } as any;
}

let addListener: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  sessionStorage.clear();
  stubStorage();
  api.init(DOMAIN, 'tok');
  store.connected.value = null;
  store.activeView.value = 'collection';
  activeApp.value = 'mdh';
  addListener = vi.spyOn(document, 'addEventListener');
});

afterEach(() => {
  addListener.mockRestore();
  vi.unstubAllGlobals();
});

const visibilityListenerAdded = () =>
  addListener.mock.calls.some(([type]: any[]) => type === 'visibilitychange');

describe('initMdh connection probe', () => {
  it('is connected when collections/list succeeds, even though healthz is forbidden', async () => {
    stubNetwork(200);
    await initMdh();
    expect(store.connected.value).toBe(true);
    expect(visibilityListenerAdded()).toBe(true);
  });

  it('proves the connection with an authenticated collections/list, never healthz', async () => {
    const fetchMock = stubNetwork(200);
    await initMdh();
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls).not.toContainEqual(expect.stringContaining('/healthz'));
    const list = fetchMock.mock.calls.find(([url]) => url.endsWith('/collections/list'));
    expect((list as any)?.[1]?.headers?.Authorization).toBe('Bearer tok');
  });

  // A 403 is a real permission problem on that call — it must never read as connected.
  it.each([401, 403, 429, 500])('is not connected when collections/list answers %i', async (s) => {
    stubNetwork(s);
    await initMdh();
    expect(store.connected.value).toBe(false);
    expect(visibilityListenerAdded()).toBe(false);
  });
});
