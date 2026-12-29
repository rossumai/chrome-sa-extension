// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import App from '../src/sftp/components/App.jsx';
import Servers from '../src/sftp/components/Servers.jsx';
import Browser from '../src/sftp/components/Browser.jsx';
import Modal from '../src/ui/Modal.jsx';
import { createBody, serverFromHook, type Server } from '../src/sftp/servers.js';
import type { Invocation } from '../src/sftp/api.js';
import { bytesToBase64 } from '../src/sftp/preview.js';

const NOW = new Date(2026, 10, 19, 15, 0);
const ts = (daysAgo: number) => new Date(2026, 10, 19 - daysAgo, 9, 30).getTime() / 1000;

function server(id = 7, settings: Record<string, any> = {}): Server {
  const body = createBody({
    host: 'sftp.example.com',
    port: 22,
    user: 'acme',
    auth: 'password',
    secret: 'x',
  });
  return serverFromHook({
    ...body,
    id,
    url: `https://example.rossum.app/api/v1/hooks/${id}`,
    settings: { ...body.settings, ...settings },
  })!;
}

let root: HTMLElement | null = null;
async function mount(node: any) {
  root = document.createElement('div');
  document.body.appendChild(root);
  await act(async () => {
    render(node, root!);
  });
  await act(async () => {});
  return root;
}
afterEach(() => {
  sessionStorage.clear();
  if (root) render(null, root);
  root?.remove();
  root = null;
});

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

describe('the server list', () => {
  it('lists the saved servers and opens one', async () => {
    const el = await mount(<App connected={true} listServers={async () => [server(7)]} />);
    expect(el.textContent).toContain('acme@sftp.example.com:22');
    expect(el.textContent).toContain('not opened yet');
  });

  it('says what to do with no servers', async () => {
    const el = await mount(<App connected={true} listServers={async () => []} />);
    expect(el.textContent).toContain('No servers yet');
  });

  it('asks for the Console from a Rossum page when not connected', async () => {
    const el = await mount(<App connected={false} listServers={async () => []} />);
    expect(el.textContent).toContain('Open the Console from a Rossum page');
  });

  it('adds a server with its password and opens it', async () => {
    const createServer = vi.fn(async (_input: any) => server(9));
    const onSaved = vi.fn();
    const el = await mount(
      <Servers
        servers={[]}
        loadError=""
        onRetry={() => {}}
        onOpen={() => {}}
        onSaved={onSaved}
        onRemoved={() => {}}
        createServer={createServer}
      />,
    );
    await act(async () => button(el, 'Add server').click());
    const inputs = [...el.querySelectorAll('input')] as HTMLInputElement[];
    const type = (i: HTMLInputElement, v: string) => {
      i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await act(async () => {
      type(inputs[0], 'sftp.example.com');
      type(inputs[2], 'acme');
      type(inputs[3], 'pw');
    });
    await act(async () => {
      el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
    });
    expect(createServer.mock.calls[0][0]).toEqual({
      host: 'sftp.example.com',
      port: 22,
      user: 'acme',
      auth: 'password',
      secret: 'pw',
    });
    expect(onSaved).toHaveBeenCalledWith(server(9), true);
  });

  describe('a pasted address', () => {
    const open = async () => {
      const createServer = vi.fn(async (_input: any) => server(9));
      const el = await mount(
        <Servers
          servers={[]}
          loadError=""
          onRetry={() => {}}
          onOpen={() => {}}
          onSaved={() => {}}
          onRemoved={() => {}}
          createServer={createServer}
        />,
      );
      await act(async () => button(el, 'Add server').click());
      const inputs = [...el.querySelectorAll('input')] as HTMLInputElement[];
      return {
        el,
        createServer,
        host: inputs[0],
        port: inputs[1],
        user: inputs[2],
        secret: inputs[3],
      };
    };
    const type = async (i: HTMLInputElement, v: string) =>
      act(async () => {
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const paste = async (i: HTMLInputElement, v: string) => {
      await type(i, v);
      await act(async () => {
        i.dispatchEvent(new Event('paste', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 0));
      });
    };
    const blur = async (i: HTMLInputElement) =>
      act(async () => {
        i.dispatchEvent(new Event('blur'));
      });
    const save = () => button(document.body, 'Save and open');

    it('is split into host, port and user, says so, and saves the parts', async () => {
      const { el, createServer, host, port, user, secret } = await open();
      await paste(host, 'sftp://acme@files.example.com:2222/inbound');
      expect([host.value, port.value, user.value]).toEqual(['files.example.com', '2222', 'acme']);
      const notice = el.querySelector('[role="status"]')!.textContent!;
      expect(notice).toContain('sftp://acme@files.example.com:2222/inbound');
      expect(notice).toContain('Port 2222');
      expect(notice).toContain('User acme');
      expect(notice).toContain('/inbound is not saved');
      expect(el.textContent).toContain('Saved as acme@files.example.com:2222');
      await type(secret, 'pw');
      await act(async () => {
        el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
      });
      expect(createServer.mock.calls[0][0]).toEqual({
        host: 'files.example.com',
        port: 2222,
        user: 'acme',
        auth: 'password',
        secret: 'pw',
      });
    });

    it('is not split while typing, only when the field is left', async () => {
      const { el, host, user } = await open();
      await type(host, 'acme@files.example.com');
      expect(host.value).toBe('acme@files.example.com');
      expect(el.querySelector('[role="status"]')).toBeNull();
      expect(save().disabled).toBe(true);
      await blur(host);
      expect([host.value, user.value]).toEqual(['files.example.com', 'acme']);
    });

    it('names a value it replaced, and moves a password to the Password field', async () => {
      const { el, host, user, secret } = await open();
      await type(user, 'acme-ops');
      await paste(host, 'sftp://acme:s3cret@files.example.com');
      expect(user.value).toBe('acme');
      expect(secret.value).toBe('s3cret');
      const notice = el.querySelector('[role="status"]')!.textContent!;
      expect(notice).toContain('User acme, replacing acme-ops');
      expect(notice).toContain('moved to the Password field');
      expect(notice).not.toContain('s3cret');
    });

    it('refuses another protocol and keeps Save off', async () => {
      const { el, host, user, secret } = await open();
      await type(user, 'acme');
      await type(secret, 'pw');
      await paste(host, 'ftp://files.example.com');
      expect(host.value).toBe('ftp://files.example.com');
      expect(el.querySelector('[role="status"]')!.textContent).toContain('ftp:// is not SFTP');
      expect(save().disabled).toBe(true);
    });
  });
});

describe('browsing a server', () => {
  const listing = (entries: any[]): Invocation => ({
    hostKey: 'ssh-ed25519 SHA256:k',
    results: [{ ok: true, entries }],
  });

  it('lists the folder, pins the host key on the first open, and opens a subfolder', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].path === '.'
        ? listing([
            { name: 'upload', size: 0, mtime: ts(0), dir: true },
            { name: 'a.csv', size: 10, mtime: ts(1), dir: false },
          ])
        : listing([{ name: 'b.csv', size: 20, mtime: ts(0), dir: false }]),
    );
    const pinned = server(7, { host_key: 'ssh-ed25519 SHA256:k' });
    const pinServer = vi.fn(async () => pinned);
    const onServer = vi.fn();
    const el = await mount(
      <Browser
        server={server(7)}
        onServer={onServer}
        invoke={invoke as any}
        pinServer={pinServer}
        now={() => NOW}
      />,
    );
    expect(el.textContent).toContain('a.csv');
    expect(el.textContent).toContain('Arrivals');
    expect(pinServer).toHaveBeenCalledWith(server(7), 'ssh-ed25519 SHA256:k');
    expect(onServer).toHaveBeenCalledWith(pinned);

    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('upload'))!;
    await act(async () => row.click());
    await act(async () => {});
    expect(invoke.mock.calls[1][1]).toEqual([{ op: 'list', path: 'upload', depth: 1 }]);
    expect(el.textContent).toContain('b.csv');
    expect(el.textContent).toContain('New today');
  });

  it('sorts by a clicked column, and reverses on a second click', async () => {
    const invoke = vi.fn(async () =>
      listing([
        { name: 'b.csv', size: 10, mtime: ts(0), dir: false },
        { name: 'a.csv', size: 30, mtime: ts(1), dir: false },
        { name: 'c.csv', size: 20, mtime: ts(2), dir: false },
      ]),
    );
    const el = await mount(
      <Browser
        server={server(7, { host_key: 'ssh-ed25519 SHA256:k' })}
        onServer={() => {}}
        invoke={invoke as any}
        now={() => NOW}
      />,
    );
    const names = () =>
      [...el.querySelectorAll('tbody tr')].map(
        (r) => r.querySelector('td span span:nth-child(2)')!.textContent,
      );
    const th = (label: string) =>
      [...el.querySelectorAll('th')].find((t) => t.textContent?.includes(label))!;
    expect(names()).toEqual(['b.csv', 'a.csv', 'c.csv']);
    expect(th('Modified').getAttribute('aria-sort')).toBe('descending');

    await act(async () => th('Name').querySelector('button')!.click());
    expect(names()).toEqual(['a.csv', 'b.csv', 'c.csv']);
    expect(th('Name').getAttribute('aria-sort')).toBe('ascending');
    expect(th('Modified').hasAttribute('aria-sort')).toBe(false);

    await act(async () => th('Size').querySelector('button')!.click());
    expect(names()).toEqual(['a.csv', 'c.csv', 'b.csv']);
    await act(async () => th('Size').querySelector('button')!.click());
    expect(names()).toEqual(['b.csv', 'c.csv', 'a.csv']);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('draws only the first rows of a large folder, in the picked order', async () => {
    const files = Array.from({ length: 5000 }, (_, i) => ({
      name: `f-${String(i).padStart(4, '0')}.csv`,
      size: i,
      mtime: ts(0) - i,
      dir: false,
    }));
    const el = await mount(
      <Browser
        server={server(7, { host_key: 'ssh-ed25519 SHA256:k' })}
        onServer={() => {}}
        invoke={(async () => listing(files)) as any}
        now={() => NOW}
      />,
    );
    const drawn = () => [...el.querySelectorAll('tbody tr:not([aria-hidden])')];
    expect(drawn().length).toBeLessThan(100);
    expect(drawn()[0].textContent).toContain('f-0000.csv');
    // The spacer stands in for every row not drawn, so the scroll range is the whole folder.
    const spacer = el.querySelector('tbody tr[aria-hidden] td') as HTMLElement;
    expect(parseInt(spacer.style.height)).toBe((5000 - drawn().length) * 32);

    const size = [...el.querySelectorAll('th button')].find((b) =>
      b.textContent?.includes('Size'),
    )!;
    await act(async () => (size as HTMLElement).click());
    expect(drawn()[0].textContent).toContain('f-4999.csv');
  });

  it('updates a stale helper before calling it, and shows the call while it runs', async () => {
    const stale = serverFromHook({
      ...server(7).raw,
      settings: { ...server(7).raw.settings, host_key: 'ssh-ed25519 SHA256:k' },
      config: { runtime: 'python3.12', code: '# old' },
    })!;
    const fresh = server(7, { host_key: 'ssh-ed25519 SHA256:k' });
    const order: string[] = [];
    let finish!: (v: Invocation) => void;
    const invoke = vi.fn((s: Server) => {
      order.push(`invoke stale=${s.stale}`);
      return new Promise<Invocation>((r) => (finish = r));
    });
    const pinServer = vi.fn(async () => {
      order.push('pin');
      return fresh;
    });
    const el = await mount(
      <Browser
        server={stale}
        onServer={() => {}}
        invoke={invoke as any}
        pinServer={pinServer}
        now={() => NOW}
      />,
    );
    expect(order).toEqual(['pin', 'invoke stale=false']);
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Opening sftp.example.com');
    await act(async () => finish(listing([])));
    await act(async () => {});
    expect(el.querySelector('[role="status"]')).toBe(null);
    expect(el.textContent).toContain('This folder is empty');
  });

  it('renames a file through the dialog and lists the folder again', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops.length === 1
        ? listing([{ name: 'a.csv', size: 10, mtime: ts(0), dir: false }])
        : {
            hostKey: 'ssh-ed25519 SHA256:k',
            results: [
              { ok: true },
              { ok: true, entries: [{ name: 'b.csv', size: 10, mtime: ts(0), dir: false }] },
            ],
          },
    );
    const s = server(7, { host_key: 'ssh-ed25519 SHA256:k' });
    const el = await mount(
      <div>
        <Browser server={s} onServer={() => {}} invoke={invoke as any} now={() => NOW} />
        <Modal />
      </div>,
    );
    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('a.csv'))!;
    await act(async () => row.click());
    await act(async () => button(el, 'Rename or move').click());
    const input = [...document.querySelectorAll('input')].find((i) => i.value === 'a.csv')!;
    input.value = 'b.csv';
    await act(async () => button(document.body, 'Move').click());
    await act(async () => {});
    expect(invoke.mock.calls.at(-1)![1]).toEqual([
      { op: 'rename', path: 'a.csv', to: 'b.csv' },
      { op: 'list', path: '.', depth: 1 },
    ]);
    expect(el.textContent).toContain('Moved a.csv to b.csv');
  });

  it('opens a preloaded subfolder at once and refreshes it quietly', async () => {
    let finish!: (v: Invocation) => void;
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        hostKey: 'ssh-ed25519 SHA256:k',
        results: [
          {
            ok: true,
            entries: [{ name: 'upload', size: 0, mtime: ts(0), dir: true }],
            children: { upload: [{ name: 'cached.csv', size: 1, mtime: ts(0), dir: false }] },
          },
        ],
      })
      .mockImplementationOnce(() => new Promise<Invocation>((r) => (finish = r)));
    const s = server(7, { host_key: 'ssh-ed25519 SHA256:k' });
    const el = await mount(
      <Browser server={s} onServer={() => {}} invoke={invoke} now={() => NOW} />,
    );
    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('upload'))!;
    await act(async () => row.click());
    // Shown from the cache while the refresh is still running, with no overlay over it.
    expect(el.textContent).toContain('cached.csv');
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Refreshing');
    expect(el.textContent).not.toContain('Opening upload');
    await act(async () =>
      finish(listing([{ name: 'fresh.csv', size: 1, mtime: ts(0), dir: false }])),
    );
    await act(async () => {});
    expect(el.textContent).toContain('fresh.csv');
    expect(el.textContent).not.toContain('cached.csv');
  });

  it('keeps the file the user picked while a cached folder was refreshing', async () => {
    let finish!: (v: Invocation) => void;
    const file = { name: 'scan.txt', size: 3, mtime: ts(0), dir: false };
    const invoke = vi.fn((_s: Server, ops: any[]) => {
      if (ops[0].op === 'download')
        return Promise.resolve({ hostKey: 'k', results: [{ ok: true, size: 3, data: 'YWJj' }] });
      if (ops[0].path === '.')
        return Promise.resolve({
          hostKey: 'k',
          results: [
            {
              ok: true,
              entries: [{ name: 'upload', size: 0, mtime: ts(0), dir: true }],
              children: { upload: [file] },
            },
          ],
        });
      return new Promise<Invocation>((r) => (finish = r));
    });
    const s = server(7, { host_key: 'k' });
    const el = await mount(
      <Browser server={s} onServer={() => {}} invoke={invoke as any} now={() => NOW} />,
    );
    const folder = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('upload'))!;
    await act(async () => folder.click());
    // The cached listing is on screen and its refresh still running: pick the file.
    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('scan.txt'))!;
    await act(async () => row.click());
    expect(el.querySelector('aside')).not.toBe(null);
    await act(async () => finish(listing([file])));
    await act(async () => {});
    expect(el.querySelector('aside')).not.toBe(null);
  });

  it('downloads a large file in parts, joined in order', async () => {
    const MB = 1024 * 1024;
    const size = 7 * MB;
    const b64 = (n: number, fill: number) => bytesToBase64(new Uint8Array(n).fill(fill));
    const invoke = vi.fn(async (_s: Server, ops: any[]) => {
      if (ops[0].op === 'list')
        return listing([{ name: 'big.bin', size, mtime: ts(0), dir: false }]);
      const { offset, length } = ops[0];
      const n = Math.min(length, size - offset);
      return { hostKey: 'k', results: [{ ok: true, size, data: b64(n, offset / (3 * MB)) }] };
    });
    const saved: Blob[] = [];
    // jsdom has no object URLs; the download hands its Blob here.
    (URL as any).createObjectURL = (b: Blob) => (saved.push(b), 'blob:x');
    (URL as any).revokeObjectURL = () => {};
    const s = server(7, { host_key: 'k' });
    const el = await mount(
      <Browser server={s} onServer={() => {}} invoke={invoke as any} now={() => NOW} />,
    );
    const dl = el.querySelector('[aria-label="Download big.bin"]') as HTMLButtonElement;
    await act(async () => dl.click());
    for (let i = 0; i < 10 && !saved.length; i++) await act(async () => {});
    const parts = invoke.mock.calls.slice(1).map((c) => c[1][0]);
    expect(parts.map((p: any) => p.offset)).toEqual([0, 3 * MB, 6 * MB]);
    const bytes = new Uint8Array(await saved[0].arrayBuffer());
    expect(bytes.length).toBe(size);
    expect([bytes[0], bytes[3 * MB], bytes[size - 1]]).toEqual([0, 1, 2]);
  });

  it('draws an image whole in the preview, reading all of it', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'list'
        ? listing([{ name: 'scan.png', size: png.length, mtime: ts(0), dir: false }])
        : { hostKey: 'k', results: [{ ok: true, size: png.length, data: bytesToBase64(png) }] },
    );
    const made: Blob[] = [];
    (URL as any).createObjectURL = (b: Blob) => (made.push(b), 'blob:image');
    (URL as any).revokeObjectURL = () => {};
    const s = server(7, { host_key: 'k' });
    const el = await mount(
      <Browser server={s} onServer={() => {}} invoke={invoke as any} now={() => NOW} />,
    );
    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('scan.png'))!;
    await act(async () => row.click());
    for (let i = 0; i < 5 && !el.querySelector('img'); i++) await act(async () => {});
    // The whole file, not the text preview's first 512 KB.
    expect(invoke.mock.calls[1][1][0]).toMatchObject({
      op: 'download',
      offset: 0,
      length: 3 * 1024 * 1024,
    });
    expect(el.querySelector('img')!.getAttribute('src')).toBe('blob:image');
    expect(made[0].type).toBe('image/png');
    expect(el.textContent).not.toContain('binary file');
  });

  it('shows a PDF in the browser viewer, in a wider pane, with Open in a tab', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7\n%\u00e2\n');
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'list'
        ? listing([{ name: 'INV-001.pdf', size: pdf.length, mtime: ts(0), dir: false }])
        : { hostKey: 'k', results: [{ ok: true, size: pdf.length, data: bytesToBase64(pdf) }] },
    );
    const made: Blob[] = [];
    (URL as any).createObjectURL = (b: Blob) => (made.push(b), 'blob:pdf');
    (URL as any).revokeObjectURL = () => {};
    const s = server(7, { host_key: 'k' });
    const el = await mount(
      <Browser server={s} onServer={() => {}} invoke={invoke as any} now={() => NOW} />,
    );
    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('INV-001'))!;
    await act(async () => row.click());
    for (let i = 0; i < 5 && !el.querySelector('iframe'); i++) await act(async () => {});
    expect(el.querySelector('iframe')!.getAttribute('src')).toBe('blob:pdf#navpanes=0&view=FitH');
    expect(made[0].type).toBe('application/pdf');
    const open = [...el.querySelectorAll('a')].find((a) => a.textContent === 'Open in a tab')!;
    expect(open.getAttribute('href')).toBe('blob:pdf');
    expect(open.getAttribute('target')).toBe('_blank');
    expect(el.textContent).not.toContain('binary file');
  });

  it('stops on a changed host key until the user trusts the new one', async () => {
    const changed = Object.assign(new Error("The server's host key changed."), {
      hostKeyChanged: true,
      hostKey: 'ssh-ed25519 SHA256:new',
    });
    const invoke = vi.fn().mockRejectedValueOnce(changed).mockResolvedValue(listing([]));
    const pinServer = vi.fn(async (s: Server, _k: string | null) => s);
    const el = await mount(
      <Browser
        server={server(7, { host_key: 'ssh-ed25519 SHA256:old' })}
        onServer={() => {}}
        invoke={invoke}
        pinServer={pinServer}
        now={() => NOW}
      />,
    );
    expect(el.textContent).toContain('SHA256:old');
    expect(el.textContent).toContain('SHA256:new');
    await act(async () => button(el, 'Trust the new key').click());
    await act(async () => {});
    expect(pinServer.mock.calls[0][1]).toBe('ssh-ed25519 SHA256:new');
    expect(el.textContent).toContain('This folder is empty');
  });

  // The reload after Trust ran with the server from before it, so a stale helper's refresh
  // PATCHed the OLD key back and the warning returned.
  it('keeps a trusted key when the helper is refreshed on the next call', async () => {
    let pinned: string | null = 'ssh-ed25519 SHA256:old';
    const pinServer = vi.fn(async (s: Server, k: string | null) => {
      pinned = k ?? s.hostKey;
      return { ...server(7, { host_key: pinned }), stale: true };
    });
    const invoke = vi.fn(async (): Promise<Invocation> => {
      if (pinned === 'ssh-ed25519 SHA256:new')
        return { hostKey: pinned, results: [{ ok: true, entries: [] }] };
      throw Object.assign(new Error("The server's host key changed."), {
        hostKeyChanged: true,
        hostKey: 'ssh-ed25519 SHA256:new',
      });
    });
    let setServer: (s: Server) => void = () => {};
    function Host() {
      const [s, set] = useState<Server>({
        ...server(7, { host_key: 'ssh-ed25519 SHA256:old' }),
        stale: true,
      });
      setServer = set;
      return (
        <Browser
          server={s}
          onServer={(next) => setServer(next)}
          invoke={invoke}
          pinServer={pinServer}
          now={() => NOW}
        />
      );
    }
    const el = await mount(<Host />);
    await act(async () => button(el, 'Trust the new key').click());
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(pinned).toBe('ssh-ed25519 SHA256:new');
    expect(el.textContent).toContain('This folder is empty');
  });
});

describe('searching', () => {
  const answer = (result: any): Invocation => ({
    hostKey: 'ssh-ed25519 SHA256:k',
    results: [{ ok: true, ...result }],
  });
  const root = [
    { name: 'archive', size: 0, mtime: ts(0), dir: true },
    { name: 'a.csv', size: 10, mtime: ts(1), dir: false },
  ];
  const match = (path: string) => ({
    name: path.slice(path.lastIndexOf('/') + 1),
    path,
    size: 10,
    mtime: ts(0),
    dir: false,
  });
  const browse = (invoke: any) =>
    mount(
      <Browser
        server={server(7, { host_key: 'ssh-ed25519 SHA256:k' })}
        onServer={() => {}}
        invoke={invoke}
        now={() => NOW}
      />,
    );
  const field = (el: HTMLElement) => el.querySelector('input[type="text"]') as HTMLInputElement;
  const type = async (el: HTMLElement, v: string) =>
    act(async () => {
      const i = field(el);
      i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const enter = async (el: HTMLElement) => {
    await act(async () => {
      field(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => {});
  };
  const finds = (invoke: any) => invoke.mock.calls.filter(([, ops]: any) => ops[0].op === 'find');

  it('searches below the folder on Enter and lists matches with their folder', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'find'
        ? answer({
            matches: [match('INV_1042.pdf'), match('failed/INV_1042.xml')],
            unreached: [],
            folders: 4,
            names: 40,
          })
        : answer({ entries: root }),
    );
    const el = await browse(invoke);
    const group = el.querySelector('[role="group"][aria-label="Where to search"]')!;
    expect(button(el, 'This folder').getAttribute('aria-pressed')).toBe('true');
    expect(button(el, '+ Subfolders').title).toBe('sftp.example.com and every folder below it');
    expect(group.contains(button(el, 'This folder'))).toBe(true);
    await act(async () => button(el, '+ Subfolders').click());
    expect(button(el, '+ Subfolders').getAttribute('aria-pressed')).toBe('true');
    await type(el, 'inv_1042');
    await enter(el);
    expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'find', paths: ['.'], query: 'inv_1042' }]);
    expect(el.textContent).toContain(
      '2 files match "inv_1042" in sftp.example.com and its 3 subfolders',
    );
    expect(button(el, 'failed')).toBeTruthy();
    expect(el.querySelectorAll('mark').length).toBe(2);
    expect(button(el, 'Upload').disabled).toBe(true);
    // The listing's own rows are gone.
    expect(el.textContent).not.toContain('a.csv');

    await act(async () => button(el, 'failed').click());
    await act(async () => {});
    expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'list', path: 'failed', depth: 1 }]);
    expect(el.querySelectorAll('mark').length).toBe(0);
  });

  it('does not search on typing, and keeps "This folder" instant', async () => {
    const invoke = vi.fn(async () => answer({ entries: root }));
    const el = await browse(invoke);
    await type(el, 'a.c');
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain('a.csv');
    expect(el.textContent).not.toContain('archive');
    await enter(el);
    expect(invoke).toHaveBeenCalledTimes(1);

    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'arch');
    expect(invoke).toHaveBeenCalledTimes(1);
    await enter(el);
    expect(finds(invoke)).toHaveLength(1);
  });

  it('searches 700 ms after the last key, from 3 characters', async () => {
    vi.useFakeTimers();
    try {
      const invoke = vi.fn(async (_s: Server, ops: any[]) =>
        ops[0].op === 'find'
          ? answer({ matches: [match('inv.pdf')], unreached: [], folders: 1, names: 1 })
          : answer({ entries: root }),
      );
      const el = await browse(invoke);
      await act(async () => button(el, '+ Subfolders').click());
      await type(el, 'in');
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
      expect(finds(invoke)).toHaveLength(0);
      await type(el, 'inv');
      await act(async () => {
        vi.advanceTimersByTime(699);
      });
      expect(finds(invoke)).toHaveLength(0);
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      await act(async () => {});
      expect(finds(invoke)).toHaveLength(1);
      expect(finds(invoke)[0][1]).toEqual([{ op: 'find', paths: ['.'], query: 'inv' }]);
      expect(el.textContent).toContain('1 file matches "inv"');
      // The answer does not start another search.
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(finds(invoke)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('searches at once on Enter, without a second search after the pause', async () => {
    vi.useFakeTimers();
    try {
      const invoke = vi.fn(async (_s: Server, ops: any[]) =>
        ops[0].op === 'find'
          ? answer({ matches: [], unreached: [], folders: 1, names: 0 })
          : answer({ entries: root }),
      );
      const el = await browse(invoke);
      await act(async () => button(el, '+ Subfolders').click());
      await type(el, 'inv');
      await enter(el);
      expect(finds(invoke)).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(2000);
      });
      expect(finds(invoke)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs one search at a time, then the latest text, dropping the older answer', async () => {
    vi.useFakeTimers();
    try {
      const pending: ((v: Invocation) => void)[] = [];
      const invoke = vi.fn((_s: Server, ops: any[]) =>
        ops[0].op === 'find'
          ? new Promise<Invocation>((resolve) => pending.push(resolve))
          : Promise.resolve(answer({ entries: root })),
      );
      const el = await browse(invoke);
      await act(async () => button(el, '+ Subfolders').click());
      await type(el, 'inv');
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      expect(finds(invoke)).toHaveLength(1);
      await type(el, 'inv_1');
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      // The first search is still running, so the second waits for it.
      expect(finds(invoke)).toHaveLength(1);
      await act(async () =>
        pending[0](answer({ matches: [match('inv.pdf')], unreached: [], folders: 1, names: 1 })),
      );
      await act(async () => {});
      expect(el.textContent).not.toContain('"inv"');
      expect(finds(invoke)).toHaveLength(2);
      expect(finds(invoke)[1][1]).toEqual([{ op: 'find', paths: ['.'], query: 'inv_1' }]);
      await act(async () =>
        pending[1](answer({ matches: [match('inv_1.pdf')], unreached: [], folders: 1, names: 1 })),
      );
      await act(async () => {});
      expect(el.textContent).toContain('1 file matches "inv_1"');
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers to search the folders a call did not reach, and appends the matches', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) => {
      if (ops[0].op !== 'find') return answer({ entries: root });
      return ops[0].paths[0] === '.'
        ? answer({ matches: [match('inv.pdf')], unreached: ['archive'], folders: 2, names: 2 })
        : answer({ matches: [match('archive/inv.xml')], unreached: [], folders: 3, names: 5 });
    });
    const el = await browse(invoke);
    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'inv');
    await enter(el);
    // The helper counts the folder searched; it is not a subfolder.
    expect(el.textContent).toContain('and its 1 subfolder (2 names');
    await act(async () => button(el, 'Search the 1 folder').click());
    await act(async () => {});
    expect(invoke.mock.calls.at(-1)![1]).toEqual([
      { op: 'find', paths: ['archive'], query: 'inv' },
    ]);
    expect(el.textContent).toContain('inv.pdf');
    expect(el.textContent).toContain('inv.xml');
    expect(button(el, 'Search the 1 folder')).toBeUndefined();
    // A continuation starts in real subfolders, so all of its folders count.
    expect(el.textContent).toContain('and its 4 subfolders (7 names');
  });

  it('keeps a warning for the folders past the 2,000 a continuation can send', async () => {
    const first = Array.from({ length: 2000 }, (_, i) => `f${i}`);
    const invoke = vi.fn(async (_s: Server, ops: any[]) => {
      if (ops[0].op !== 'find') return answer({ entries: root });
      if (ops[0].paths[0] === '.')
        return answer({
          matches: [],
          unreached: first,
          unreached_total: 2500,
          folders: 1,
          names: 2,
        });
      if (ops[0].paths[0] === 'f0')
        return answer({
          matches: [match('f1/inv.pdf')],
          unreached: ['f1/a'],
          unreached_total: 1,
          folders: 2000,
          names: 9,
        });
      return answer({ matches: [], unreached: [], unreached_total: 0, folders: 1, names: 0 });
    });
    const el = await browse(invoke);
    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'inv');
    await enter(el);
    expect(el.textContent).toContain(
      'The search is incomplete: it ran out of time before reaching 2,500 folders. 500 of them cannot be continued from here',
    );
    await act(async () => button(el, 'Search the 2,000 folders').click());
    await act(async () => {});
    expect(invoke.mock.calls.at(-1)![1][0].paths).toHaveLength(2000);
    expect(el.textContent).toContain('before reaching 501 folders. 500 of them');
    await act(async () => button(el, 'Search the 1 folder').click());
    await act(async () => {});
    // Every folder that can be sent was searched; the 500 never were.
    expect(button(el, 'Search the 1 folder')).toBeUndefined();
    expect(el.textContent).toContain(
      'The search is incomplete: 500 folders were not searched. To search them, search a narrower folder.',
    );
  });

  it('ends the results when the Folder button names the folder searched', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'find'
        ? answer({ matches: [match('inv.pdf')], unreached: [], folders: 1, names: 2 })
        : answer({ entries: root }),
    );
    const el = await browse(invoke);
    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'inv');
    await enter(el);
    await act(async () => button(el, '.').click());
    await act(async () => {});
    expect(el.querySelectorAll('mark').length).toBe(0);
    expect(el.textContent).toContain('a.csv');
  });

  it('cancels a running search: its late answer opens no results', async () => {
    let finish!: (v: Invocation) => void;
    const invoke = vi.fn((_s: Server, ops: any[]) =>
      ops[0].op === 'find'
        ? new Promise<Invocation>((r) => (finish = r))
        : Promise.resolve(answer({ entries: root })),
    );
    const el = await browse(invoke);
    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'inv');
    await enter(el);
    expect(el.textContent).toContain('Searching sftp.example.com');
    await act(async () => button(el, 'Cancel').click());
    expect(el.textContent).not.toContain('Searching sftp.example.com');
    await act(async () =>
      finish(answer({ matches: [match('inv.pdf')], unreached: [], folders: 1, names: 2 })),
    );
    await act(async () => {});
    expect(el.textContent).not.toContain('inv.pdf');
    expect(el.textContent).toContain('a.csv');
    expect(button(el, 'Upload').disabled).toBe(false);
  });

  it('says when the text changed after a search, and leaves results on clear', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'find'
        ? answer({ matches: [match('failed/a.xml')], unreached: [], folders: 2, names: 4 })
        : answer({ entries: root }),
    );
    const el = await browse(invoke);
    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'a.x');
    await enter(el);
    await type(el, 'a.xm');
    expect(el.textContent).toContain('Press Enter to search again');
    expect(button(el, 'failed')).toBeTruthy();
    await act(async () => (el.querySelector('[aria-label="Clear filter"]') as HTMLElement).click());
    expect(el.textContent).toContain('a.csv');
    expect(button(el, 'failed')).toBeUndefined();
    expect([...el.querySelectorAll('th')].some((t) => t.textContent === 'Folder')).toBe(false);
  });

  it('drops a late search answer after the user opened another folder', async () => {
    let finish!: (v: Invocation) => void;
    const invoke = vi.fn((_s: Server, ops: any[]) => {
      if (ops[0].op === 'find') return new Promise<Invocation>((r) => (finish = r));
      return Promise.resolve(
        answer({
          entries:
            ops[0].path === 'archive'
              ? [{ name: 'old.csv', size: 1, mtime: ts(3), dir: false }]
              : root,
        }),
      );
    });
    const el = await browse(invoke);
    await act(async () => button(el, '+ Subfolders').click());
    await type(el, 'inv');
    await enter(el);
    const row = [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes('archive'))!;
    await act(async () => row.click());
    await act(async () => {});
    expect(el.textContent).toContain('old.csv');
    await act(async () =>
      finish(answer({ matches: [match('inv.pdf')], unreached: [], folders: 1, names: 2 })),
    );
    await act(async () => {});
    expect(el.textContent).toContain('old.csv');
    expect(el.textContent).not.toContain('inv.pdf');
  });
});

describe('new folder', () => {
  const root = [
    { name: 'archive', size: 0, mtime: ts(0), dir: true },
    { name: 'a.csv', size: 10, mtime: ts(1), dir: false },
  ];
  const mk = (mkdir: any = { ok: true }) =>
    vi.fn(async (_s: Server, ops: any[]) => ({
      hostKey: 'ssh-ed25519 SHA256:k',
      results:
        ops[0].op === 'mkdir'
          ? [mkdir, { ok: true, entries: root }]
          : [{ ok: true, entries: root }],
    }));
  const browse = (invoke: any) =>
    mount(
      <Browser
        server={server(7, { host_key: 'ssh-ed25519 SHA256:k' })}
        onServer={() => {}}
        invoke={invoke}
        now={() => NOW}
      />,
    );
  const nameField = (el: HTMLElement) =>
    el.querySelector('input[aria-label="Folder name"]') as HTMLInputElement;
  const open = async (el: HTMLElement) => {
    await act(async () => button(el, 'New folder').click());
    await act(async () => {});
  };
  const key = async (el: HTMLElement, k: string, v?: string) => {
    await act(async () => {
      const i = nameField(el);
      if (v !== undefined) {
        i.value = v;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await act(async () => {
      nameField(el).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    });
    await act(async () => {});
  };

  it('creates a folder from the inline row and lists the folder again', async () => {
    const invoke = mk();
    const el = await browse(invoke);
    await open(el);
    expect(nameField(el).value).toBe('untitled folder');
    expect(document.activeElement).toBe(nameField(el));
    await key(el, 'Enter', 'reports');
    expect(invoke.mock.calls.at(-1)![1]).toEqual([
      { op: 'mkdir', path: 'reports' },
      { op: 'list', path: '.', depth: 1 },
    ]);
    expect(el.textContent).toContain('Created reports');
    expect(nameField(el)).toBeNull();
  });

  it('refuses an existing name in the row without a call', async () => {
    const invoke = mk();
    const el = await browse(invoke);
    await open(el);
    await key(el, 'Enter', 'archive');
    expect(el.textContent).toContain('A folder named "archive" is already here.');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('cancels on Escape', async () => {
    const invoke = mk();
    const el = await browse(invoke);
    await open(el);
    await key(el, 'Escape');
    expect(nameField(el)).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('sends one mkdir for a double Enter, and stays closed after a cancel', async () => {
    let release: (v: any) => void = () => {};
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'mkdir'
        ? new Promise((r) => (release = r))
        : { hostKey: 'ssh-ed25519 SHA256:k', results: [{ ok: true, entries: root }] },
    );
    const el = await browse(invoke);
    await open(el);
    await key(el, 'Enter', 'reports');
    await key(el, 'Enter');
    expect(invoke.mock.calls.filter(([, o]: any) => o[0].op === 'mkdir')).toHaveLength(1);
    await key(el, 'Escape');
    await act(async () =>
      release({
        hostKey: 'ssh-ed25519 SHA256:k',
        results: [
          { ok: false, error: 'Permission denied' },
          { ok: true, entries: root },
        ],
      }),
    );
    await act(async () => {});
    expect(nameField(el)).toBeNull();
  });

  it('shows the server error in the row', async () => {
    const invoke = mk({ ok: false, error: 'Permission denied' });
    const el = await browse(invoke);
    await open(el);
    await key(el, 'Enter', 'reports');
    expect(nameField(el)).not.toBeNull();
    expect(el.querySelector('[role="alert"]')!.textContent).toBe('Permission denied');
  });
});

describe('a page refresh', () => {
  const invoke = vi.fn(async (_s: Server, ops: any[]) => ({
    hostKey: 'ssh-ed25519 SHA256:k',
    results: [
      {
        ok: true,
        entries:
          ops[0].path === 'upload/in'
            ? [{ name: 'deep.csv', size: 1, mtime: ts(0), dir: false }]
            : [{ name: 'top.csv', size: 1, mtime: ts(0), dir: false }],
      },
    ],
  }));
  const pinned = server(7, { host_key: 'ssh-ed25519 SHA256:k' });
  const browse = () =>
    mount(<Browser server={pinned} onServer={() => {}} invoke={invoke as any} now={() => NOW} />);
  const home = (el: HTMLElement) => button(el, 'SFTP servers');

  it('reopens the server this tab had open, and forgets it on going back to the list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    sessionStorage.setItem('sftpLocation', JSON.stringify({ hookId: 7, dir: 'upload/in' }));
    const el = await mount(<App connected={true} listServers={async () => [server(8), pinned]} />);
    expect(home(el).getAttribute('aria-current')).toBeNull();
    await act(async () => home(el).click());
    expect(home(el).getAttribute('aria-current')).toBe('page');
    expect(sessionStorage.getItem('sftpLocation')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('opens the remembered folder, and remembers the folder on screen', async () => {
    sessionStorage.setItem('sftpLocation', JSON.stringify({ hookId: 7, dir: 'upload/in' }));
    const el = await browse();
    expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'list', path: 'upload/in', depth: 1 }]);
    expect(el.textContent).toContain('deep.csv');
    await act(async () => button(el, 'upload').click());
    await act(async () => {});
    expect(JSON.parse(sessionStorage.getItem('sftpLocation')!)).toEqual({
      hookId: 7,
      dir: 'upload',
    });
  });

  it('opens the root of a server other than the remembered one', async () => {
    sessionStorage.setItem('sftpLocation', JSON.stringify({ hookId: 9, dir: 'upload/in' }));
    const el = await browse();
    expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'list', path: '.', depth: 1 }]);
    expect(el.textContent).toContain('top.csv');
  });
});

describe('deleting a folder', () => {
  const root = [
    { name: 'archive', size: 0, mtime: ts(0), dir: true },
    { name: 'a.csv', size: 10, mtime: ts(1), dir: false },
  ];
  const counted = {
    ok: true,
    files: 3,
    folders: 1,
    bytes: 30,
    depth: 2,
    complete: true,
    top: [
      { name: 'b', dir: true, files: 1, size: 10 },
      { name: 'x.csv', dir: false, files: 1, size: 10 },
    ],
  };
  const answer = (...results: any[]): Invocation => ({
    hostKey: 'ssh-ed25519 SHA256:k',
    results,
  });
  // `rmtree` answers in order; every other op lists `root`.
  const mk = (count: any, rmtree: any[], entries: any = root) =>
    vi.fn(async (_s: Server, ops: any[]) => {
      if (ops[0].op === 'count') return answer(count);
      if (ops[0].op === 'rmtree') return answer(rmtree.shift(), { ok: true, entries });
      return answer({ ok: true, entries });
    });
  const browse = (invoke: any) =>
    mount(
      <div>
        <Browser
          server={server(7, { host_key: 'ssh-ed25519 SHA256:k' })}
          onServer={() => {}}
          invoke={invoke}
          now={() => NOW}
        />
        <Modal />
      </div>,
    );
  const rmtrees = (invoke: any) =>
    invoke.mock.calls.filter(([, ops]: any) => ops[0].op === 'rmtree');
  // A delete run is several calls, each a few awaits.
  const settle = async () => {
    for (let i = 0; i < 6; i++) await act(async () => {});
  };
  const ask = async (el: HTMLElement, name = 'archive') => {
    const b = el.querySelector(`[aria-label="Delete folder ${name}"]`) as HTMLButtonElement;
    await act(async () => b.click());
    await act(async () => {});
  };

  it('counts, asks with the totals, and deletes in calls until done', async () => {
    const invoke = mk(counted, [
      { ok: true, deleted: 2, done: false },
      { ok: true, deleted: 3, done: true },
    ]);
    const el = await browse(invoke);
    await ask(el);
    expect(invoke.mock.calls.at(-1)![1]).toEqual([{ op: 'count', path: 'archive' }]);
    expect(document.querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(document.body.textContent).toContain('Delete folder "archive"?');
    expect(document.body.textContent).toContain(
      'Are you sure? This deletes archive from sftp.example.com, with everything inside it.',
    );
    expect(document.body.textContent).toContain('3 (30 B)');
    expect(document.body.textContent).toContain('and 2 more items');
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(rmtrees(invoke)).toHaveLength(0);
    await act(async () => button(document.body, 'Delete folder and 4 items').click());
    await settle();
    expect(rmtrees(invoke)).toHaveLength(2);
    expect(rmtrees(invoke)[0][1]).toEqual([
      { op: 'rmtree', path: 'archive' },
      { op: 'list', path: '.', depth: 1 },
    ]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(el.textContent).toContain('Deleted archive and 4 items');
  });

  it('says "at least" for an incomplete count, and reports what was really deleted', async () => {
    const invoke = mk({ ...counted, complete: false }, [
      { ok: true, deleted: 4, done: false },
      { ok: true, deleted: 6, done: true },
    ]);
    const el = await browse(invoke);
    await ask(el);
    await act(async () => button(document.body, 'Delete folder and at least 4 items').click());
    await settle();
    expect(rmtrees(invoke)).toHaveLength(2);
    expect(el.textContent).toContain('Deleted archive and 9 items');
  });

  it('asks with one sentence for an empty folder', async () => {
    const invoke = mk(
      { ok: true, files: 0, folders: 0, bytes: 0, depth: 0, complete: true, top: [] },
      [{ ok: true, deleted: 1, done: true }],
    );
    const el = await browse(invoke);
    await ask(el);
    expect(document.body.textContent).toContain(
      'Are you sure? This deletes the empty folder archive from sftp.example.com.',
    );
    expect(document.body.textContent).not.toContain('with everything inside it');
    await act(async () => button(document.body, 'Delete folder').click());
    await settle();
    expect(rmtrees(invoke)).toHaveLength(1);
  });

  it('shows Counting with the danger button disabled, and a count error with only Cancel', async () => {
    let finish!: (v: Invocation) => void;
    const invoke = vi.fn((_s: Server, ops: any[]) =>
      ops[0].op === 'count'
        ? new Promise<Invocation>((r) => (finish = r))
        : Promise.resolve(answer({ ok: true, entries: root })),
    );
    const el = await browse(invoke);
    await ask(el);
    expect(document.body.textContent).toContain('Counting what is inside archive');
    expect(button(document.body, 'Delete folder').disabled).toBe(true);
    await act(async () => finish(answer({ ok: false, error: 'Permission denied' })));
    await act(async () => {});
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain(
      'Permission denied',
    );
    expect(button(document.body, 'Delete folder')).toBeUndefined();
    expect(button(document.body, 'Cancel')).toBeTruthy();
  });

  it('deletes nothing when Cancel is pressed while counting', async () => {
    let finish!: (v: Invocation) => void;
    const invoke = vi.fn((_s: Server, ops: any[]) =>
      ops[0].op === 'count'
        ? new Promise<Invocation>((r) => (finish = r))
        : Promise.resolve(answer({ ok: true, entries: root })),
    );
    const el = await browse(invoke);
    await ask(el);
    await act(async () => button(document.body, 'Cancel').click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(el.textContent).not.toContain('Counting what is inside');
    await act(async () => finish(answer(counted)));
    await act(async () => {});
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(rmtrees(invoke)).toHaveLength(0);
  });

  it('deletes nothing when Escape is pressed after counting', async () => {
    const invoke = mk(counted, [{ ok: true, deleted: 5, done: true }]);
    const el = await browse(invoke);
    await ask(el);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await act(async () => {});
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(rmtrees(invoke)).toHaveLength(0);
    expect(el.textContent).not.toContain('Deleted archive');
  });

  it('stops after the call in flight when Stop is pressed', async () => {
    let finish!: (v: Invocation) => void;
    const invoke = vi.fn((_s: Server, ops: any[]) => {
      if (ops[0].op === 'count') return Promise.resolve(answer(counted));
      if (ops[0].op === 'rmtree') return new Promise<Invocation>((r) => (finish = r));
      return Promise.resolve(answer({ ok: true, entries: root }));
    });
    const el = await browse(invoke);
    await ask(el);
    await act(async () => button(document.body, 'Delete folder and 4 items').click());
    expect(el.textContent).toContain('Deleting archive');
    expect(el.textContent).toContain('0 of 5 items');
    await act(async () => button(el, 'Stop').click());
    await act(async () =>
      finish(answer({ ok: true, deleted: 2, done: false }, { ok: true, entries: root })),
    );
    await settle();
    expect(rmtrees(invoke)).toHaveLength(1);
    expect(el.textContent).toContain('Stopped. Some items are still in archive.');
  });

  it('ends with an error when a call deletes nothing', async () => {
    const invoke = mk(counted, [
      { ok: true, deleted: 0, done: false },
      { ok: true, deleted: 0, done: false },
    ]);
    const el = await browse(invoke);
    await ask(el);
    await act(async () => button(document.body, 'Delete folder and 4 items').click());
    await settle();
    expect(rmtrees(invoke)).toHaveLength(1);
    expect(el.textContent).toContain('Nothing more could be deleted in archive.');
    expect(el.textContent).toContain('Stopped. Some items are still in archive.');
  });

  it('ends with the helper error when a call fails part-way', async () => {
    const invoke = mk(counted, [
      { ok: true, deleted: 2, done: false, error: 'Permission denied: archive/b/c.csv' },
      { ok: true, deleted: 3, done: true },
    ]);
    const el = await browse(invoke);
    await ask(el);
    await act(async () => button(document.body, 'Delete folder and 4 items').click());
    await settle();
    expect(rmtrees(invoke)).toHaveLength(1);
    expect(el.textContent).toContain('Permission denied: archive/b/c.csv');
    expect(el.textContent).toContain('Stopped. Some items are still in archive.');
  });

  it('forgets the cached listings under the deleted folder', async () => {
    let hold: Promise<Invocation> | null = null;
    const invoke = vi.fn((_s: Server, ops: any[]) => {
      if (ops[0].op === 'count') return Promise.resolve(answer(counted));
      if (ops[0].op === 'rmtree')
        return Promise.resolve(
          answer({ ok: true, deleted: 5, done: true }, { ok: true, entries: root }),
        );
      if (hold && ops[0].path === 'archive') return hold;
      return Promise.resolve(
        answer({
          ok: true,
          entries:
            ops[0].path === 'archive' ? [{ name: 'b', size: 0, mtime: ts(0), dir: true }] : root,
          children:
            ops[0].path === 'archive'
              ? { b: [{ name: 'c.csv', size: 1, mtime: ts(0), dir: false }] }
              : { archive: [{ name: 'b', size: 0, mtime: ts(0), dir: true }] },
        }),
      );
    });
    const el = await browse(invoke);
    const row = (name: string) =>
      [...el.querySelectorAll('tr')].find((r) => r.textContent?.includes(name))!;
    await act(async () => row('archive').click());
    await act(async () => {});
    await act(async () => row('..').click());
    await act(async () => {});
    await ask(el);
    await act(async () => button(document.body, 'Delete folder and 4 items').click());
    await settle();
    expect(el.textContent).toContain('Deleted archive and 4 items');
    hold = new Promise<Invocation>(() => {});
    await act(async () => row('archive').click());
    expect(el.textContent).toContain('Opening archive');
  });

  it('offers no folder Delete on search results', async () => {
    const invoke = vi.fn(async (_s: Server, ops: any[]) =>
      ops[0].op === 'find'
        ? answer({
            ok: true,
            matches: [{ name: 'archive', path: 'x/archive', size: 0, mtime: ts(0), dir: true }],
            unreached: [],
            folders: 2,
            names: 3,
          })
        : answer({ ok: true, entries: root }),
    );
    const el = await browse(invoke);
    expect(el.querySelector('[aria-label="Delete folder archive"]')).toBeTruthy();
    await act(async () => button(el, '+ Subfolders').click());
    const i = el.querySelector('input[type="text"]') as HTMLInputElement;
    await act(async () => {
      i.value = 'arch';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => {});
    expect([...el.querySelectorAll('th')].some((t) => t.textContent === 'Folder')).toBe(true);
    expect(el.querySelector('[aria-label="Delete folder archive"]')).toBeNull();
  });
});
