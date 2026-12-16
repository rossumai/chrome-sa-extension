// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { h, render } from 'preact';

// The suite-wide rAF polyfill (tests/setup.js) is a deliberate no-op, which
// means Preact never flushes useEffect under jsdom. App's refresh-on-mount
// behavior LIVES in an effect, so this file needs a real (immediate) rAF —
// the ui-fabry-mermaid.test.js precedent.
globalThis.requestAnimationFrame = (cb) => {
  cb(0);
  return 0;
};
globalThis.cancelAnimationFrame = () => {};

vi.mock('../src/fabry/chat.js', () => ({
  loadChats: vi.fn(),
  openChat: vi.fn(),
  startNewChat: vi.fn(),
  sendMessage: vi.fn(),
  stopStreaming: vi.fn(),
  downloadFile: vi.fn(),
}));

import * as chat from '../src/fabry/chat.js';
import * as store from '../src/fabry/store.js';
import App from '../src/fabry/components/App.jsx';
import sidebarStyles from '../src/fabry/components/Sidebar.module.css';
import appStyles from '../src/fabry/components/App.module.css';
import welcomeStyles from '../src/fabry/components/Welcome.module.css';
import threadStyles from '../src/fabry/components/Thread.module.css';

function mount(props: any) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(<App {...props} />, root);
  return root;
}

describe('Fabry App — chat-list refresh on activation', () => {
  it('remounting with the agent available refreshes the list; first boot (probe pending) does not', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));
    store.agentAvailable.value = true;
    mount({ connected: true });
    await flush(); // preact flushes effects on a macrotask
    expect(chat.loadChats).toHaveBeenCalledTimes(1); // re-activation → refresh
    vi.clearAllMocks();
    store.agentAvailable.value = null; // first-ever mount, probe still running
    mount({ connected: true });
    await flush();
    expect(chat.loadChats).not.toHaveBeenCalled(); // initFabry owns the first load
  });
});

describe('Fabry App states', () => {
  beforeEach(() => {
    store.agentAvailable.value = true;
    store.error.value = null;
    store.activeChatId.value = null;
    store.thread.value = [];
    store.liveTurn.value = null;
    store.fabryMode.value = 'chat';
  });
  it('not connected message', () => {
    expect(mount({ connected: false }).textContent).toContain('Not connected');
  });
  it('agent offline state', () => {
    store.agentAvailable.value = false;
    expect(mount({ connected: true }).textContent).toContain('offline');
  });

  it('offline state shows the session-expired message instead when the probe got a 401', () => {
    store.agentAvailable.value = false;
    store.error.value = 'Session expired. Reopen the Console from a Rossum page to reconnect.';
    const text = mount({ connected: true }).textContent;
    expect(text).toContain('Session expired');
    expect(text).not.toContain('offline');
    store.error.value = null;
  });
  it('connected renders sidebar + main', () => {
    const root = mount({ connected: true });
    expect(root.querySelector(`.${sidebarStyles.sidebar}`)).toBeTruthy();
    expect(root.querySelector(`.${appStyles.main}`)).toBeTruthy();
  });
  it('app-level error shows the banner', () => {
    store.error.value = 'Session expired. Reconnect.';
    expect(mount({ connected: true }).querySelector(`.${appStyles.error}`)!.textContent).toContain(
      'Session expired',
    );
  });
  it('empty new chat renders the centered welcome; a non-empty chat renders the thread', () => {
    expect(mount({ connected: true }).querySelector(`.${welcomeStyles.welcome}`)).toBeTruthy();
    store.activeChatId.value = 'chat_1';
    store.thread.value = [
      {
        role: 'user',
        command: false,
        text: 'hi',
        images: [],
        chip: false,
        feedback: null,
        reasoning: '',
        tools: [],
      },
    ];
    const root = mount({ connected: true });
    expect(root.querySelector(`.${welcomeStyles.welcome}`)).toBeNull();
    expect(root.querySelector(`.${threadStyles.thread}`)).toBeTruthy();
  });
});
