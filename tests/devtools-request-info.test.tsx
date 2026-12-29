// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { h, render } from 'preact';
import RequestInfo from '../src/devtools/RequestInfo.jsx';
import type { RequestStep } from '../src/devtools/store.js';
import styles from '../src/devtools/RequestInfo.module.css';

const DOMAIN = 'https://acme.rossum.app';
const NOW = 1_700_000_100_000;

function mount(requests: RequestStep[], extra: Record<string, any> = {}) {
  const root = document.createElement('div');
  const onCopyUrl = vi.fn((_url: string) => {});
  const onCopyCurl = vi.fn((_apiPath: string) => {});
  render(
    <RequestInfo
      requests={requests}
      domain={DOMAIN}
      now={NOW}
      hidesResults={false}
      onCopyUrl={onCopyUrl}
      onCopyCurl={onCopyCurl}
      {...extra}
    />,
    root,
  );
  const steps = [...root.querySelectorAll('.' + styles.step)].map((el) => el.textContent);
  return { root, steps, onCopyUrl, onCopyCurl, text: root.textContent };
}

const button = (root: Element, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent!.includes(label))!;

describe('RequestInfo', () => {
  it('shows the method, full path, status and timing of the request behind the JSON', () => {
    const { steps } = mount([
      { apiPath: '/api/v1/annotations/4521', purpose: 'shown', status: 200, ms: 142 },
    ]);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toContain('GET');
    expect(steps[0]).toContain('/api/v1/annotations/4521');
    expect(steps[0]).toContain('200');
    expect(steps[0]).toContain('142 ms');
  });

  it('names the host and the auth header it sent, never the token', () => {
    const { text } = mount([{ apiPath: '/api/v1/queues/1', purpose: 'shown', status: 200 }]);
    expect(text).toContain(DOMAIN);
    expect(text).toContain('Authorization: Token ••••');
  });

  it('lists a lookup before the request whose result is shown, and says which link it followed', () => {
    const { steps } = mount([
      { apiPath: '/api/v1/queues/5', purpose: 'lookup', follows: 'schema', ms: 61 },
      { apiPath: '/api/v1/schemas/9', purpose: 'shown', status: 200, ms: 88 },
    ]);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain('/api/v1/queues/5');
    expect(steps[0]).toContain('schema');
    expect(steps[1]).toContain('/api/v1/schemas/9');
    expect(steps[1]).toMatch(/shown below/i);
  });

  it('says a cache hit made no request, and how old the cached copy is', () => {
    const { steps } = mount([
      { apiPath: '/api/v1/queues/1', purpose: 'shown', cachedAt: NOW - 12_000 },
    ]);
    expect(steps[0]).toMatch(/no request/i);
    expect(steps[0]).toContain('12s ago');
  });

  it('marks a request the server never answered as failed', () => {
    const { steps } = mount([
      { apiPath: '/api/v1/queues/5', purpose: 'lookup', follows: 'schema', failed: true },
    ]);
    expect(steps[0]).toMatch(/failed/i);
  });

  it('notes that an annotation content view hides the duplicate results tree', () => {
    const shown: RequestStep = {
      apiPath: '/api/v1/annotations/4521/content',
      purpose: 'shown',
      status: 200,
    };
    expect(mount([shown], { hidesResults: true }).text).toMatch(/results/);
    expect(mount([shown]).text).not.toMatch(/results/);
  });

  it('copies the full URL and the curl of the request whose result is shown', () => {
    const { root, onCopyUrl, onCopyCurl } = mount([
      { apiPath: '/api/v1/queues/5', purpose: 'lookup', follows: 'schema' },
      { apiPath: '/api/v1/schemas/9', purpose: 'shown', status: 200 },
    ]);
    button(root, 'Copy URL').click();
    expect(onCopyUrl).toHaveBeenCalledWith('https://acme.rossum.app/api/v1/schemas/9');
    button(root, 'curl').click();
    expect(onCopyCurl).toHaveBeenCalledWith('/api/v1/schemas/9');
  });

  it('stays inside the panel when its content changes while open near the right edge', () => {
    // jsdom has no layout: a 300px-wide popover, placed wherever its inline `left` says.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const left = parseFloat(this.style.left) || 0;
        return { left, right: left + 300, width: 300, top: 0, bottom: 0, height: 0 } as DOMRect;
      });
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 500, configurable: true });
    const root = document.createElement('div');
    const draw = (requests: RequestStep[]) =>
      render(
        <RequestInfo
          requests={requests}
          domain={DOMAIN}
          now={NOW}
          hidesResults={false}
          x={400}
          onCopyUrl={() => {}}
          onCopyCurl={() => {}}
        />,
        root,
      );
    const lookup: RequestStep = {
      apiPath: '/api/v1/queues/5',
      purpose: 'lookup',
      follows: 'schema',
    };
    draw([lookup]);
    const el = root.querySelector<HTMLElement>('.' + styles.info)!;
    expect(el.style.left).toBe('192px'); // 500 - 8 - 300
    draw([lookup, { apiPath: '/api/v1/schemas/9', purpose: 'shown', status: 200 }]);
    expect(el.style.left).toBe('192px');
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    rect.mockRestore();
  });

  it('offers no copy buttons when the lookup failed and nothing was shown', () => {
    const { root } = mount([
      { apiPath: '/api/v1/queues/5', purpose: 'lookup', follows: 'schema', status: 403 },
    ]);
    expect(root.querySelectorAll('button')).toHaveLength(0);
  });
});
