// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { h, render } from 'preact';
import { Panel } from '../src/devtools/panel.jsx';
import JsonCodeEditor from '../src/devtools/JsonCodeEditor.jsx';
import * as store from '../src/devtools/store.js';
import * as api from '../src/devtools/api.js';
import * as history from '../src/devtools/history.js';
import styles from '../src/devtools/panel.module.css';
import shared from '../src/devtools/shared.module.css';
import req from '../src/devtools/RequestBar.module.css';
import rail from '../src/devtools/HistoryRail.module.css';
import diff from '../src/devtools/DiffConfirm.module.css';
import preview from '../src/devtools/PreviewPane.module.css';
import vdiff from '../src/devtools/VersionDiff.module.css';
import info from '../src/devtools/RequestInfo.module.css';

async function waitFor(fn: any, tries = 100) {
  for (let i = 0; i < tries; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error('waitFor timed out');
}

const RES = { type: 'queue', id: '1', apiPath: '/api/v1/queues/1', label: 'Queue' };
const RES2 = { type: 'hook', id: '2', apiPath: '/api/v1/hooks/2', label: 'Hook' };

function mount() {
  const root = document.createElement('div');
  render(<Panel />, root);
  return root;
}
function rerender(root: any) {
  render(<Panel />, root);
}

beforeEach(() => {
  store.tabs.value = [];
  store.activeId.value = null;
  store.linkMenu.value = null;
  store.tabMenu.value = null;
  store._resetToast();
  store.curlMenu.value = false;
  store.requestInfo.value = null;
  globalThis.URL.createObjectURL = () => 'blob:mock';
  globalThis.URL.revokeObjectURL = () => {};
});

describe('DevTools Panel', () => {
  it('shows the hint in the default tab when no Rossum resource is detected', () => {
    store.syncPageTab(null); // permanent default tab, no resource
    const root = mount();
    expect(root.querySelector('.' + shared.emptyHint)).not.toBeNull();
    // The default tab is always visible.
    expect(root.querySelector('.' + styles.tabbar)).not.toBeNull();
    const pageTab = root.querySelector('.' + styles.tabPage)!;
    expect(pageTab).not.toBeNull();
    expect(pageTab.querySelector('.rawjson-tab-label')!.textContent).toBe('Page');
    // The default tab has no close button.
    expect(pageTab.querySelector('.' + styles.tabClose)).toBeNull();
  });

  it('shows no Save pill for a read-only tab (even when dirty)', () => {
    const t = store.openTab(RES, 'page');
    store.patchTab(t.id, { original: { id: 1 }, buffer: '{"id":2}', dirty: true, readOnly: true });
    const root = mount();
    expect(root.querySelector('.' + styles.savepill)).toBeNull();
    expect(root.querySelector('.' + styles.save)).toBeNull();
  });

  it('shows the Save pill with a change count only when the buffer is dirty', () => {
    const t = store.openTab(RES, 'page');
    store.patchTab(t.id, {
      original: { name: 'A' },
      buffer: JSON.stringify({ name: 'B' }),
      dirty: true,
    });
    const root = mount();
    const pill = root.querySelector('.' + styles.savepill);
    expect(pill).not.toBeNull();
    expect(pill!.textContent.toLowerCase()).toContain('unsaved');
    expect(root.querySelector('.' + styles.save)).not.toBeNull();
  });

  it('shows no Save pill when the tab is clean', () => {
    const t = store.openTab(RES, 'page');
    store.patchTab(t.id, { original: { name: 'A' }, buffer: '{"name":"A"}', dirty: false });
    const root = mount();
    expect(root.querySelector('.' + styles.savepill)).toBeNull();
  });

  it('Save opens the diff overlay', async () => {
    const t = store.openTab(RES, 'page');
    store.patchTab(t.id, {
      original: { name: 'A' },
      buffer: JSON.stringify({ name: 'B' }),
      dirty: true,
    });
    const root = mount();
    root.querySelector<HTMLElement>('.' + styles.save)!.click();
    for (let i = 0; i < 50 && !root.querySelector('.' + diff.overlay); i++) await Promise.resolve();
    expect(root.querySelector('.' + diff.overlay)).not.toBeNull();
  });

  it('never renders an Undo button', () => {
    const t = store.openTab(RES, 'page');
    store.patchTab(t.id, { original: { name: 'A' } });
    const root = mount();
    expect(root.querySelector('.rawjson-undo')).toBeNull();
  });

  it('renders a PreviewPane (not the editor) and no Save for a preview tab', () => {
    const t = store.openTab(
      {
        type: 'documents',
        id: '5',
        apiPath: '/api/v1/documents/5/content',
        label: 'Content',
        readOnly: true,
      },
      'page',
    );
    store.patchTab(t.id, {
      preview: {
        kind: 'blob',
        contentType: 'application/pdf',
        size: 3,
        filename: 'd.pdf',
        blob: { size: 3 },
      },
      readOnly: true,
    });
    const root = mount();
    expect(root.querySelector('.' + preview.preview)).not.toBeNull();
    expect(root.querySelector('.cm-editor')).toBeNull();
    expect(root.querySelector('.' + styles.save)).toBeNull();
  });

  describe('tab bar', () => {
    it('renders a tab per open resource and highlights the active one', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      const root = mount();
      const tabEls = root.querySelectorAll('.' + styles.tab);
      expect(tabEls.length).toBe(2);
      expect(root.querySelector('.' + styles.tab + '.' + styles.active)!.textContent).toContain(
        'Hook',
      );
    });

    it('clicking a tab switches the active resource shown', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      const root = mount();
      expect(
        root.querySelector('.' + styles.tab + '.' + styles.active + ' .rawjson-tab-label')!
          .textContent,
      ).toContain('Hook');
      const tabEls = [...root.querySelectorAll('.' + styles.tab)];
      const firstTab = tabEls.find((el) => el.textContent.includes('Queue'));
      (firstTab as HTMLElement).click();
      rerender(root);
      expect(
        root.querySelector('.' + styles.tab + '.' + styles.active + ' .rawjson-tab-label')!
          .textContent,
      ).toContain('Queue');
      expect(store.activeId.value).toBe(a.id);
    });

    it('closing a link tab (x) removes it and activates a neighbor; the page tab has no close button', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      const root = mount();
      // page tab: no close button
      const pageTabEl = [...root.querySelectorAll('.' + styles.tab)].find((el) =>
        el.textContent.includes('Queue'),
      );
      expect(pageTabEl!.querySelector('.' + styles.tabClose)).toBeNull();
      // link tab: has a close button that removes it
      const linkTabEl = [...root.querySelectorAll('.' + styles.tab)].find((el) =>
        el.textContent.includes('Hook'),
      );
      linkTabEl!.querySelector<HTMLElement>('.' + styles.tabClose)!.click();
      rerender(root);
      expect(root.querySelectorAll('.' + styles.tab).length).toBe(1);
      expect(store.tabs.value.length).toBe(1);
      expect(store.activeId.value).toBe(a.id);
    });
  });

  it('capture-phase Cmd+F with real editor calls preventDefault and focus', async () => {
    // Mount a real editor so store.views.active is a genuine EditorView.
    const t = store.openTab(RES, 'page');
    store.patchTab(t.id, { buffer: '{"a":1}' });
    const edRoot = document.createElement('div');
    document.body.appendChild(edRoot);
    render(<JsonCodeEditor tabId={t.id} />, edRoot);
    await waitFor(() => store.views.active);
    const view = store.views.active;
    const focusSpy = vi.spyOn(view, 'focus');
    // Mount Panel to install the capture keydown listener.
    const panelRoot = mount();
    // Dispatch capture-phase Cmd+F.
    const ev = new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(focusSpy).toHaveBeenCalled();
    // Assert store.views.active is a real EditorView (has .state property).
    expect(view).not.toBeNull();
    expect(view.state).not.toBeUndefined();
    focusSpy.mockRestore();
    // Cleanup.
    render(null, edRoot);
    render(null, panelRoot);
    edRoot.remove();
    panelRoot.remove();
  });

  it('capture-phase Cmd+F without active view does NOT prevent default', async () => {
    // Mount Panel without any active editor. Earlier tests' panels are never
    // unmounted, and Preact 11 runs their editors' unmount cleanup (which clears
    // store.views.active) after paint, so wait for that before dispatching.
    const panelRoot = mount();
    await waitFor(() => store.views.active === null);
    // Dispatch capture-phase Cmd+F when store.views.active is null.
    const ev = new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    // Cleanup.
    render(null, panelRoot);
    panelRoot.remove();
  });

  describe('toolbar', () => {
    it('sits between the tab bar and the content, and Wrap toggles line wrapping', () => {
      store.lineWrap.value = false;
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 }, buffer: '{"id":1}' });
      const root = mount();
      const bar = root.querySelector('.' + styles.toolbar)!;
      expect(bar.previousElementSibling!.classList.contains(styles.tabbar)).toBe(true);
      expect(root.querySelector('.' + styles.bottombar + ' .rawjson-wrap')).toBeNull(); // requests only
      const btn = bar.querySelector<HTMLButtonElement>('.rawjson-wrap')!;
      expect(btn.textContent).toBe('Soft-wrap');
      expect(btn.getAttribute('aria-pressed')).toBe('false');
      btn.click();
      expect(store.lineWrap.value).toBe(true);
      rerender(root);
      expect(btn.getAttribute('aria-pressed')).toBe('true');
      store.lineWrap.value = false;
    });

    it('toggles wrapping with Alt+Z, read from the key code (macOS types "Ω")', () => {
      store.lineWrap.value = false;
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 }, buffer: '{"id":1}' });
      const root = mount();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Ω', code: 'KeyZ', altKey: true }));
      expect(store.lineWrap.value).toBe(true);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true }));
      expect(store.lineWrap.value).toBe(true); // Ctrl+Z is undo, not wrap
      render(null, root);
      store.lineWrap.value = false;
    });

    it('is absent on the empty page tab and on a file preview, never an empty row', () => {
      store.syncPageTab(null);
      const root = mount();
      expect(root.querySelector('.' + styles.toolbar)).toBeNull();
      const t = store.openTab(RES, 'link');
      store.patchTab(t.id, { preview: { kind: 'blob', contentType: 'application/pdf', size: 1 } });
      rerender(root);
      expect(root.querySelector('.' + styles.toolbar)).toBeNull();
    });
  });

  describe('context menu', () => {
    it('renders the context menu when linkMenu is set and clicking it opens a tab and clears the menu', async () => {
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      store.linkMenu.value = { url: 'https://acme.rossum.app/api/v1/schemas/9', x: 10, y: 10 };
      const root = mount();
      await waitFor(() => root.querySelector('.' + styles.linkmenu));
      const menu = root.querySelector<HTMLElement>('.' + styles.linkmenu)!;
      expect(menu).not.toBeNull();
      expect(menu.style.left).toBe('10px');
      expect(menu.style.top).toBe('10px');
      const button = menu.querySelector('button')!;
      expect(button).not.toBeNull();
      expect(button.textContent).toContain('Open in new tab');
      button.click();
      await waitFor(() => !store.linkMenu.value);
      expect(store.linkMenu.value).toBeNull();
      expect(store.tabs.value.length).toBeGreaterThan(1);
    });

    it('Copy link, under Open in new tab, copies the link and closes the menu', async () => {
      const writeText = vi.fn(() => Promise.resolve());
      (globalThis.navigator as any).clipboard = { writeText };
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      const url = 'https://acme.rossum.app/api/v1/schemas/9';
      store.linkMenu.value = { url, x: 10, y: 10 };
      const tabsBefore = store.tabs.value.length;
      const root = mount();
      await waitFor(() => root.querySelector('.' + styles.linkmenu));
      const buttons = [
        ...root.querySelectorAll<HTMLButtonElement>('.' + styles.linkmenu + ' button'),
      ];
      expect(buttons.map((b) => b.textContent)).toEqual(['Open in new tab', 'Copy link']);
      buttons[1].click();
      expect(writeText).toHaveBeenCalledWith(url);
      await waitFor(() => store.toast.value?.message === 'Link copied');
      expect(store.linkMenu.value).toBeNull();
      expect(store.tabs.value.length).toBe(tabsBefore);
    });

    it('an outside mousedown clears the link menu even if not currently rendered', async () => {
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      store.linkMenu.value = { url: 'https://acme.rossum.app/api/v1/schemas/9', x: 1, y: 1 };
      const root = mount();
      expect(store.linkMenu.value).not.toBeNull();
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await waitFor(() => !store.linkMenu.value);
      expect(store.linkMenu.value).toBeNull();
    });

    it('setActive clears the link menu', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.linkMenu.value = { url: 'https://acme.rossum.app/api/v1/schemas/9', x: 1, y: 1 };
      expect(store.linkMenu.value).not.toBeNull();
      store.setActive(a.id);
      expect(store.linkMenu.value).toBeNull();
    });

    it('closeTab clears the link menu', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.linkMenu.value = { url: 'https://acme.rossum.app/api/v1/schemas/9', x: 1, y: 1 };
      expect(store.linkMenu.value).not.toBeNull();
      store.closeTab(b.id);
      expect(store.linkMenu.value).toBeNull();
    });
  });

  describe('tab context menu', () => {
    it('renders the tab menu when tabMenu is set and shows Close + Close Other Tabs when multiple tabs exist', async () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.tabMenu.value = { id: b.id, x: 5, y: 5 };
      const root = mount();
      await waitFor(() => root.querySelector('.' + styles.tabmenu));
      const menu = root.querySelector<HTMLElement>('.' + styles.tabmenu)!;
      expect(menu).not.toBeNull();
      expect(menu.style.left).toBe('5px');
      expect(menu.style.top).toBe('5px');
      const buttons = menu.querySelectorAll('button');
      expect(buttons.length).toBe(2);
      expect(buttons[0].textContent).toContain('Close');
      expect(buttons[1].textContent).toContain('Close Other Tabs');
    });

    it('clicking Close Other Tabs closes other link tabs but keeps the page tab', async () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      const c = store.openTab(
        { type: 'user', id: '3', apiPath: '/api/v1/users/3', label: 'User' },
        'link',
      );
      store.patchTab(c.id, { original: { id: 3 } });
      store.tabMenu.value = { id: b.id, x: 5, y: 5 };
      const root = mount();
      await waitFor(() => root.querySelector('.' + styles.tabmenu));
      const menu = root.querySelector('.' + styles.tabmenu);
      const closeOtherBtn = [...menu!.querySelectorAll('button')].find((btn) =>
        btn.textContent.includes('Close Other Tabs'),
      );
      closeOtherBtn!.click();
      rerender(root);
      expect(store.tabs.value.length).toBe(2);
      expect(store.tabs.value.some((t) => t.id === a.id)).toBe(true); // page tab kept
      expect(store.tabs.value.some((t) => t.id === b.id)).toBe(true);
      expect(store.tabs.value.some((t) => t.id === c.id)).toBe(false);
      expect(store.activeId.value).toBe(b.id);
      expect(store.tabMenu.value).toBeNull();
    });

    it('the tab menu Close button closes a link tab', async () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.tabMenu.value = { id: b.id, x: 5, y: 5 };
      const root = mount();
      await waitFor(() => root.querySelector('.' + styles.tabmenu));
      const menu = root.querySelector('.' + styles.tabmenu);
      const closeBtn = [...menu!.querySelectorAll('button')].find(
        (btn) => btn.textContent.trim() === 'Close',
      );
      expect(closeBtn).not.toBeUndefined();
      closeBtn!.click();
      rerender(root);
      expect(store.tabs.value.some((t) => t.id === b.id)).toBe(false);
      expect(store.tabMenu.value).toBeNull();
    });

    it('an outside mousedown clears the tab menu', async () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.tabMenu.value = { id: b.id, x: 5, y: 5 };
      const root = mount();
      expect(store.tabMenu.value).not.toBeNull();
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await waitFor(() => !store.tabMenu.value);
      expect(store.tabMenu.value).toBeNull();
    });

    it('the page tab context menu never offers Close (it is not closeable)', async () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.tabMenu.value = { id: a.id, x: 5, y: 5 };
      const root = mount();
      await waitFor(() => root.querySelector('.' + styles.tabmenu));
      const menu = root.querySelector('.' + styles.tabmenu)!;
      const closeBtn = [...menu.querySelectorAll('button')].find(
        (btn) => btn.textContent.trim() === 'Close',
      );
      expect(closeBtn).toBeUndefined(); // no plain "Close" for the page tab
      // With other tabs present it still offers "Close Other Tabs".
      const closeOthers = [...menu.querySelectorAll('button')].find((btn) =>
        btn.textContent.includes('Close Other Tabs'),
      );
      expect(closeOthers).not.toBeUndefined();
    });

    it('right-clicking the sole default tab opens no menu (nothing to do)', () => {
      store.syncPageTab(null);
      const root = mount();
      const pageTabEl = root.querySelector('.' + styles.tabPage);
      pageTabEl!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect(store.tabMenu.value).toBeNull();
    });

    it('setActive clears the tab menu', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.tabMenu.value = { id: b.id, x: 5, y: 5 };
      expect(store.tabMenu.value).not.toBeNull();
      store.setActive(a.id);
      expect(store.tabMenu.value).toBeNull();
    });

    it('closeTab clears the tab menu', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      store.tabMenu.value = { id: b.id, x: 5, y: 5 };
      expect(store.tabMenu.value).not.toBeNull();
      store.closeTab(b.id);
      expect(store.tabMenu.value).toBeNull();
    });

    it('page tab has the page-tab class and is not draggable', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const root = mount();
      const pageTab = [...root.querySelectorAll('.' + styles.tab)].find((el) =>
        el.textContent.includes('Queue'),
      );
      expect(pageTab!.classList.contains(styles.tabPage)).toBe(true);
      expect((pageTab as HTMLElement).draggable).toBe(false);
    });

    it('link tabs have the draggable attribute', () => {
      const a = store.openTab(RES, 'page');
      store.patchTab(a.id, { original: { id: 1 } });
      const b = store.openTab(RES2, 'link');
      store.patchTab(b.id, { original: { id: 2 } });
      const root = mount();
      const linkTab = [...root.querySelectorAll('.' + styles.tab)].find((el) =>
        el.textContent.includes('Hook'),
      );
      expect((linkTab as HTMLElement).draggable).toBe(true);
    });
  });

  describe('Copy as curl', () => {
    it('copies a redacted curl for the active resource', async () => {
      const writeText = vi.fn((_text: string) => Promise.resolve());
      (globalThis.navigator as any).clipboard = { writeText };
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      const root = mount();
      root.querySelector<HTMLElement>('.' + styles.curl)!.click();
      await waitFor(() => writeText.mock.calls.length > 0);
      expect(writeText.mock.calls[0][0]).toContain('$ROSSUM_TOKEN');
      expect(writeText.mock.calls[0][0]).toContain('/api/v1/queues/1');
    });

    it('shows a success toast once the clipboard write resolves', async () => {
      (globalThis.navigator as any).clipboard = { writeText: () => Promise.resolve() };
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      const root = mount();
      root.querySelector<HTMLElement>('.' + styles.curl)!.click();
      await waitFor(() => root.querySelector('.' + styles.toast));
      expect(root.querySelector('.' + styles.toast)!.textContent).toMatch(/curl copied/);
    });

    it('shows a failure toast (not a success one) when the clipboard write rejects', async () => {
      (globalThis.navigator as any).clipboard = {
        writeText: () => Promise.reject(new Error('denied')),
      };
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      const root = mount();
      root.querySelector<HTMLElement>('.' + styles.curl)!.click();
      await waitFor(() => root.querySelector('.' + styles.toast));
      const text = root.querySelector('.' + styles.toast)!.textContent;
      expect(text).toMatch(/copy failed/i);
      expect(text).not.toMatch(/copied$/);
    });

    it('copies with the live token from the split-button caret menu', async () => {
      const writeText = vi.fn((_text: string) => Promise.resolve());
      (globalThis.navigator as any).clipboard = { writeText };
      api.init('https://elis.rossum.app', 'tok_live_123');
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      store.curlMenu.value = true;
      const root = mount();
      const menuBtn = [...root.querySelectorAll('.' + styles.curlmenu + ' button')].find((b) =>
        /live token/i.test(b.textContent),
      );
      expect(menuBtn).not.toBeNull();
      (menuBtn as HTMLElement).click();
      await waitFor(() => writeText.mock.calls.length > 0);
      expect(writeText.mock.calls[0][0]).toContain('tok_live_123');
    });
  });

  describe('Request info', () => {
    const SHOWN = { apiPath: '/api/v1/queues/1', purpose: 'shown' as const, status: 200, ms: 42 };
    const infoBtn = (root: Element) => root.querySelector<HTMLElement>('.' + styles.tabInfo);

    it('puts an (i) on the active tab once it has made a request, and on no other tab', () => {
      const page = store.openTab(RES, 'page');
      store.patchTab(page.id, { original: { id: 1 }, requests: [SHOWN] });
      const link = store.openTab(RES2, 'link');
      store.patchTab(link.id, { original: { id: 2 }, requests: [] });
      let root = mount();
      expect(infoBtn(root)).toBeNull(); // the active link tab has no request yet
      store.setActive(page.id);
      root = mount();
      const btns = root.querySelectorAll('.' + styles.tabInfo);
      expect(btns).toHaveLength(1);
      expect(btns[0].closest('.' + styles.tab)!.classList.contains(styles.active)).toBe(true);
    });

    it('opens the popover with the request on click, and closes it on a second click', async () => {
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 }, requests: [SHOWN] });
      const root = mount();
      infoBtn(root)!.click();
      await waitFor(() => root.querySelector('.' + info.info));
      expect(root.querySelector('.' + info.info)!.textContent).toContain('/api/v1/queues/1');
      infoBtn(root)!.click();
      await waitFor(() => !root.querySelector('.' + info.info));
    });

    it('closes the popover on Escape and on a mousedown outside it', async () => {
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 }, requests: [SHOWN] });
      const root = mount();
      document.body.appendChild(root);
      infoBtn(root)!.click();
      await waitFor(() => root.querySelector('.' + info.info));
      root
        .querySelector('.' + info.info)!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(store.requestInfo.value).not.toBeNull(); // a click inside keeps it open
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await waitFor(() => !root.querySelector('.' + info.info));
      infoBtn(root)!.click();
      await waitFor(() => root.querySelector('.' + info.info));
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      await waitFor(() => !root.querySelector('.' + info.info));
      root.remove();
    });

    it('closes the popover when another tab is activated', () => {
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { requests: [SHOWN] });
      const link = store.openTab(RES2, 'link');
      store.requestInfo.value = { id: t.id, x: 0, y: 0 };
      store.setActive(link.id);
      expect(store.requestInfo.value).toBeNull();
    });

    it('copies the full URL of the shown request', async () => {
      const writeText = vi.fn((_text: string) => Promise.resolve());
      (globalThis.navigator as any).clipboard = { writeText };
      api.init('https://acme.rossum.app', 'tok');
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 }, requests: [SHOWN] });
      const root = mount();
      infoBtn(root)!.click();
      await waitFor(() => root.querySelector('.' + info.info));
      [...root.querySelectorAll<HTMLElement>('.' + info.info + ' button')]
        .find((b) => b.textContent === 'Copy URL')!
        .click();
      await waitFor(() => writeText.mock.calls.length > 0);
      expect(writeText).toHaveBeenCalledWith('https://acme.rossum.app/api/v1/queues/1');
    });

    it('notes the hidden results tree only when the content actually loaded', async () => {
      const CONTENT = {
        type: 'annotation',
        id: '5',
        apiPath: '/api/v1/annotations/5/content',
        label: 'Content',
      };
      const step = { apiPath: CONTENT.apiPath, purpose: 'shown' as const, status: 404 };
      const t = store.openTab(CONTENT, 'page');
      store.patchTab(t.id, { error: 'Not found (404)', requests: [step] });
      const root = mount();
      infoBtn(root)!.click();
      await waitFor(() => root.querySelector('.' + info.info));
      expect(root.querySelector('.' + info.info)!.textContent).not.toMatch(/results/);
      store.patchTab(t.id, {
        error: null,
        original: { content: [] },
        requests: [{ ...step, status: 200 }],
      });
      rerender(root);
      await waitFor(() => /results/.test(root.querySelector('.' + info.info)!.textContent));
    });

    it("names the active tab's request in the request bar's placeholder", () => {
      const t = store.openTab(RES, 'page');
      store.patchTab(t.id, { original: { id: 1 } });
      const root = mount();
      expect(root.querySelector<HTMLInputElement>('.' + req.input)!.placeholder).toBe(
        'queues/1  —  type to search endpoints',
      );
    });
  });

  it('surfaces a request-bar error via the auto-clearing toast', async () => {
    store.syncPageTab(null);
    const root = mount();
    const input = root.querySelector<HTMLInputElement>('.' + req.input)!;
    // Try to submit an invalid URL to trigger an error
    input.value = 'https://other-org.rossum.app/api/v1/queues/1';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitFor(() => root.querySelector('.' + styles.toast));
    expect(root.querySelector('.' + styles.toast)).not.toBeNull();
  });
});

describe('DevTools Panel history', () => {
  const HOOK = { type: 'hook', id: '48', apiPath: '/api/v1/hooks/48', label: 'Hook' };

  function withHistory(status: any, total: number) {
    history.histories.value = {
      [HOOK.apiPath]: { status, total, entries: [], users: new Map() },
    };
  }

  beforeEach(() => {
    history.histories.value = {};
    history.railOpen.value = false;
    history.selected.value = null;
  });

  it('shows the versions button only when history loaded and is non-empty', () => {
    const t = store.openTab(HOOK, 'page');
    store.patchTab(t.id, { original: { id: 48 }, buffer: '{"id":48}' });
    withHistory('ready', 14);
    const root = mount();
    expect(root.querySelector('.' + styles.toolbar + ' .rawjson-hist-btn')!.textContent).toContain(
      '14 versions',
    );
    expect(root.querySelector('.' + styles.tabbar + ' .rawjson-hist-btn')).toBeNull();

    withHistory('forbidden', 0);
    rerender(root);
    expect(root.querySelector('.rawjson-hist-btn')).toBeNull();

    withHistory('ready', 0);
    rerender(root);
    expect(root.querySelector('.rawjson-hist-btn')).toBeNull();
  });

  it('clears the selected version when the page tab follows the page to another object', async () => {
    const t = store.syncPageTab(HOOK as any).tab;
    store.patchTab(t.id, { original: { id: 48 }, buffer: '{"id":48}' });
    withHistory('ready', 3);
    history.railOpen.value = true;
    history.selected.value = {
      version_id: 9,
      object_type: 'hook',
      object_id: 48,
      version_event: 'update',
      changed_fields: ['config'],
      version_created_at: '2026-09-29T09:00:00Z',
      modifier_id: null,
    };
    const root = mount();
    expect(root.querySelector('.' + vdiff.histdiff)).not.toBeNull();
    // Same page tab (same id), another hook.
    const next = { type: 'hook', id: '51', apiPath: '/api/v1/hooks/51', label: 'Hook' };
    expect(store.syncPageTab(next as any).tab.id).toBe(t.id);
    rerender(root);
    await waitFor(() => history.selected.value === null);
    expect(history.comparedId.value).toBeNull();
  });

  it('keeps unsaved edits across the version view and hides Save there', () => {
    const t = store.openTab(HOOK, 'page');
    store.patchTab(t.id, {
      original: { name: 'A' },
      buffer: '{"name":"B"}',
      dirty: true,
    });
    withHistory('ready', 2);
    history.railOpen.value = true;
    history.selected.value = {
      version_id: 9,
      object_type: 'hook',
      object_id: 48,
      version_event: 'update',
      changed_fields: ['name'],
      version_created_at: '2026-09-29T09:00:00Z',
      modifier_id: null,
    };
    const root = mount();
    expect(root.querySelector('.' + vdiff.histdiff)).not.toBeNull();
    expect(root.querySelector('.' + styles.savepill)).toBeNull();

    // The rail's Live row is the way back (there is no Back to live button).
    expect(root.querySelector('.rawjson-histdiff-back')).toBeNull();
    history.comparedId.value = 5;
    const live = [...root.querySelectorAll<HTMLButtonElement>('.' + rail.row)].find((b) =>
      b.textContent!.includes('Live'),
    )!;
    live.click();
    expect(history.selected.value).toBeNull();
    expect(history.comparedId.value).toBeNull();
    rerender(root);
    expect(root.querySelector('.' + vdiff.histdiff)).toBeNull();
    expect(root.querySelector('.' + styles.savepill)).not.toBeNull();
    expect(store.tabs.value.find((x) => x.id === t.id)!.buffer).toBe('{"name":"B"}');
  });
});
