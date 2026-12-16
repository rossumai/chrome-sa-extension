import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as agentApi from '../src/agent/agentApi.js';

function streamResponse(chunks: any) {
  const enc = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length
            ? { value: enc.encode(chunks[i++]), done: false }
            : { value: undefined, done: true },
      }),
    },
  };
}

beforeEach(() => {
  agentApi.init('https://acme.rossum.app', 'tok123');
});
afterEach(() => {
  vi.restoreAllMocks();
});

// probeAgent proves the agent is usable with an AUTHENTICATED call. /health was unauthenticated,
// so it said nothing about this token or org, and SRE is putting other services' health endpoints
// behind the same IP allowlist that made Data Storage's healthz answer 403 (2026-12-12).
describe('probeAgent', () => {
  function route(chatsStatus: number) {
    return vi.fn(async (url: string) => {
      if (url.endsWith('/health')) return { ok: false, status: 403, json: async () => null };
      if (url.includes('/chats'))
        return {
          ok: chatsStatus < 300,
          status: chatsStatus,
          json: async () => ({ chats: [], total: 0 }),
        };
      return { ok: false, status: 404, json: async () => null };
    });
  }

  it('is available when GET /chats succeeds, even with /health forbidden', async () => {
    global.fetch = route(200) as any;
    expect(await agentApi.probeAgent()).toBe(true);
  });

  it('asks for one chat with the Rossum token, never /health', async () => {
    const fetchMock = route(200);
    global.fetch = fetchMock as any;
    await agentApi.probeAgent();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0] as any;
    expect(url).toBe('https://acme.rossum.app/svc/rossum-agent/api/v1/chats?limit=1&offset=0');
    expect(opts.method ?? 'GET').toBe('GET');
    expect(opts.headers['X-Rossum-Token']).toBe('tok123');
    expect(opts.headers['X-Rossum-Api-Url']).toBe('https://acme.rossum.app/api/v1');
  });

  it.each([401, 403, 429, 500])('is unavailable when GET /chats answers %i', async (s) => {
    global.fetch = route(s) as any;
    expect(await agentApi.probeAgent()).toBe(false);
  });

  it('false on error / throw', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('net'));
    expect(await agentApi.probeAgent()).toBe(false);
  });

  // A 200 that is not a chat list (a gateway or SPA fallback serving index.html, a login page
  // reached through a redirect) is not the agent.
  it('is unavailable when GET /chats answers 200 with something that is not a chat list', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
    });
    expect(await agentApi.probeAgent()).toBe(false);
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    expect(await agentApi.probeAgent()).toBe(false);
  });

  // Fabry words a 401 as an expired session, not as the agent being offline.
  it('checkAgent tells an expired session apart from an unavailable agent', async () => {
    global.fetch = route(200) as any;
    expect(await agentApi.checkAgent()).toBe('available');
    global.fetch = route(401) as any;
    expect(await agentApi.checkAgent()).toBe('session-expired');
    global.fetch = route(403) as any;
    expect(await agentApi.checkAgent()).toBe('unavailable');
  });
});

describe('createChat', () => {
  it('returns chat_id and sends auth headers', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, status: 201, json: async () => ({ chat_id: 'chat_1' }) });
    global.fetch = fetchMock;
    expect(await agentApi.createChat()).toBe('chat_1');
    const [, opts] = fetchMock.mock.calls[0];
    expect(opts.headers['X-Rossum-Token']).toBe('tok123');
    expect(opts.headers['X-Rossum-Api-Url']).toBe('https://acme.rossum.app/api/v1');
  });
  it('throws with status on 401', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(agentApi.createChat()).rejects.toMatchObject({ status: 401 });
  });
});

describe('dev agent override (dev builds only)', () => {
  const chatOk = () =>
    vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ chat_id: 'chat_1' }) });

  it('sends agent calls to the override, but keeps the org as X-Rossum-Api-Url', async () => {
    agentApi.init('https://acme.rossum.app', 'tok123', 'http://localhost:4111/api/v1');
    const fetchMock = chatOk();
    global.fetch = fetchMock;
    await agentApi.createChat();
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('http://localhost:4111/api/v1/chats');
    expect(opts.headers['X-Rossum-Api-Url']).toBe('https://acme.rossum.app/api/v1');
  });

  it("a null override is the org's own agent", async () => {
    agentApi.init('https://acme.rossum.app', 'tok123', null);
    const fetchMock = chatOk();
    global.fetch = fetchMock;
    await agentApi.createChat();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://acme.rossum.app/svc/rossum-agent/api/v1/chats',
    );
  });
});

describe('streamMessage', () => {
  it('emits parsed events and posts content', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        streamResponse([
          'data: {"type":"start"}\n\n',
          'data: {"type":"text-delta","delta":"hi"}\n\n',
          'data: [DONE]\n\n',
        ]),
      );
    global.fetch = fetchMock;
    const events: any = [];
    await agentApi.streamMessage('chat_1', 'hello', { onEvent: (e) => events.push(e.type) });
    expect(events).toEqual(['start', 'text-delta', '__done__']);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/chats/chat_1/messages');
    expect(JSON.parse(opts.body)).toEqual({ content: 'hello' });
  });
});

describe('streamMessage — error & abort exit paths', () => {
  it('rejects (and cleans up) when fetch throws', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(agentApi.streamMessage('c1', 'hi', { onEvent: () => {} })).rejects.toThrow('boom');
  });

  it('throws with .status on a non-ok response', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500, body: null });
    await expect(agentApi.streamMessage('c1', 'hi', { onEvent: () => {} })).rejects.toMatchObject({
      status: 500,
    });
  });

  it('aborts before fetching when the signal is already aborted', async () => {
    global.fetch = vi.fn().mockImplementation((_u, opts) => {
      if (opts.signal?.aborted) {
        const e = new Error('aborted');
        e.name = 'AbortError';
        return Promise.reject(e);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { getReader: () => ({ read: async () => ({ done: true }) }) },
      });
    });
    const ac = new AbortController();
    ac.abort();
    await expect(
      agentApi.streamMessage('c1', 'hi', { signal: ac.signal, onEvent: () => {} }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('listChats / getChat / downloadChatFile', () => {
  it('listChats GETs with pagination and auth headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ chats: [{ chat_id: 'chat_1' }], total: 1, limit: 50, offset: 0 }),
    });
    global.fetch = fetchMock;
    const out = await agentApi.listChats();
    expect(out.total).toBe(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/chats?limit=50&offset=0');
    expect(opts.headers['X-Rossum-Token']).toBe('tok123');
  });
  it('listChats throws with status on 401', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await expect(agentApi.listChats()).rejects.toMatchObject({ status: 401 });
  });
  it('getChat returns the detail', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ chat_id: 'chat_1', messages: [], created_at: 'x', files: [] }),
    });
    const out = await agentApi.getChat('chat_1');
    expect(out.chat_id).toBe('chat_1');
    expect(vi.mocked(global.fetch).mock.calls[0][0]).toContain('/chats/chat_1');
  });
  it('downloadChatFile returns a blob and URL-encodes the filename', async () => {
    const blob = new Blob(['x']);
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => blob });
    expect(await agentApi.downloadChatFile('chat_1', 'a b.csv')).toBe(blob);
    expect(vi.mocked(global.fetch).mock.calls[0][0]).toContain('/chats/chat_1/files/a%20b.csv');
  });
});

describe('listCommands', () => {
  it('returns [] on failure (degradation, never throws)', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('net'));
    expect(await agentApi.listCommands()).toEqual([]);
  });
});

describe('streamMessage images option', () => {
  it('adds top-level images only when non-empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamResponse(['data: [DONE]\n\n']));
    global.fetch = fetchMock;
    await agentApi.streamMessage('c1', 'look', {
      onEvent: () => {},
      images: [{ media_type: 'image/png', data: 'AAA=' }],
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      content: 'look',
      images: [{ media_type: 'image/png', data: 'AAA=' }],
    });
    await agentApi.streamMessage('c1', 'plain', { onEvent: () => {} });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ content: 'plain' });
  });
});

describe('streamMessage agent option', () => {
  it('sends agent_id only when an agent is chosen', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamResponse(['data: [DONE]\n\n']));
    global.fetch = fetchMock;
    await agentApi.streamMessage('c1', 'hi', { onEvent: () => {}, agent: 'sa-extension' });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      content: 'hi',
      agent_id: 'sa-extension',
    });
    await agentApi.streamMessage('c1', 'hi', { onEvent: () => {} });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ content: 'hi' });
  });
});

describe('base URL', () => {
  it('derives the agent base from the connected domain', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ status: 'healthy' }) });
    global.fetch = fetchMock;
    await agentApi.listChats();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://acme.rossum.app/svc/rossum-agent/api/v1/chats?limit=50&offset=0',
    );
  });
  it('pins X-Rossum-Api-Url to ${domain}/api/v1 (chats are scoped by this exact string)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ chats: [], total: 0 }) });
    global.fetch = fetchMock;
    await agentApi.listChats();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://acme.rossum.app/svc/rossum-agent/api/v1/chats?limit=50&offset=0',
    );
    expect(fetchMock.mock.calls[0][1].headers['X-Rossum-Api-Url']).toBe(
      'https://acme.rossum.app/api/v1',
    );
  });
});

describe('listCommands auth', () => {
  it('sends the auth headers (the service 401s without them)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ commands: [{ name: '/usage' }] }) });
    global.fetch = fetchMock;
    expect(await agentApi.listCommands()).toEqual([{ name: '/usage' }]);
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      'X-Rossum-Token': 'tok123',
      'X-Rossum-Api-Url': 'https://acme.rossum.app/api/v1',
    });
  });
});
