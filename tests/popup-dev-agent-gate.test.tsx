// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { h, render } from 'preact';
import App from '../src/popup/components/App.jsx';

// App renders the Fabry agent picker only in a developer build (DEV_AGENT_BUILD, which the Web
// Store build compiles to false). A getter, so each test can flip the build kind.
const build = vi.hoisted(() => ({ dev: true }));
vi.mock('../src/agent/devAgent.js', async (importOriginal) => {
  const real: any = await importOriginal();
  return {
    ...real,
    get DEV_AGENT_BUILD() {
      return build.dev;
    },
  };
});

async function waitFor(cond: any, timeout = 2000) {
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
      session: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
      },
    } as any,
    tabs: { query: vi.fn(async () => []), reload: vi.fn() },
    runtime: {
      getManifest: () => ({ version: '1.0', version_name: 'test' }),
      getURL: (p: any) => `chrome-extension://test-id/${p}`,
      sendMessage: vi.fn(),
    },
    // Token-less Rossum tab: every in-page reader resolves here with no network.
    scripting: {
      executeScript: vi.fn(async () => [
        {
          result: {
            token: null,
            domain: 'https://org.rossum.app',
            annotationId: null,
            queueId: null,
          },
        },
      ]),
    },
  } as any;
  document.body.innerHTML = '';
});

afterEach(() => {
  render(null, document.body);
});

const ROSSUM_TAB = { id: 2, url: 'https://org.rossum.app/documents' };

async function mountApp(seed: any) {
  // usageAsked: keep the unrelated consent overlay from writing to storage.
  Object.assign(state, { usageAsked: true }, seed);
  render(<App tab={ROSSUM_TAB} />, document.body);
  await waitFor(() => document.body.querySelector('#orgNameEnabled'));
}

describe('the Fabry agent picker in the popup', () => {
  it('is in a developer build', async () => {
    build.dev = true;
    await mountApp({});
    expect(document.body.querySelector('[data-dev-agent-row]')).not.toBeNull();
  });

  it('is not in the Web Store build', async () => {
    build.dev = false;
    await mountApp({});
    expect(document.body.querySelector('[data-dev-agent-row]')).toBeNull();
  });
});
