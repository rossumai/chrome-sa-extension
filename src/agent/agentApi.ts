// Transport for the Rossum Agent API ("Mr. Fabry"). Streaming per-turn responses
// use the AI-SDK data-stream protocol; agentStream.js parses them. See spec §2/§5.
import { createSseParser } from './agentStream.js';

/** An Error carrying the HTTP status the callers branch on (401 → session expired). */
export type AgentError = Error & { status: number };

/** One parsed data-stream event. Shaped by agentStream.js, which is still JS. */
export type AgentStreamEvent = any;

export type StreamOptions = {
  onEvent?: (event: AgentStreamEvent) => void;
  signal?: AbortSignal | null;
  images?: { media_type: string; data: string }[];
  /**
   * Write-enablement for THIS turn only. `'read-write'` is the only value that exists —
   * read-only is expressed by omitting the field, which is what every other caller does.
   * The Architect implement loop is the sole caller that sets it; see the note on
   * createChat and tests/fabry-write-boundary.test.js.
   */
  mcpMode?: 'read-write';
  /**
   * The agent that runs THIS turn, sent as `agent_id`. Omitted = the service's default
   * `rossum` agent, with its Rossum tools and skills. `'sa-extension'` is the extension's
   * own agent: NO tools and no skills, so it answers only from the prompt (asked about the
   * org, it invents a tool call as text — measured 2026-11-20). Pass it only from a prompt
   * that carries all its data. Chats are shared between agents, so a chat may mix both.
   * TODO: the sa-extension agent is meant to get its own tools; once it has them, move the
   * tool-using callers to it and send less context in the prompts that build it all here.
   */
  agent?: 'sa-extension';
};

// Set by init() from the connected domain. Chats are scoped by the exact X-Rossum-Api-Url
// STRING (two spellings of one org see disjoint histories), and an unknown chat id answers
// 200 with no messages rather than 404 (both measured live, 2026-11-03).
let agentBase = '';
const IDLE_TIMEOUT = 90_000; // abort a turn after this long with no stream activity

let rossumToken = '';
let rossumApiUrl = '';

// `agentBaseOverride` comes only from a developer build's agent picker (src/agent/devAgent.ts,
// always null in the Web Store build): it moves the agent calls to a local mr-fabry or a review
// app, while X-Rossum-Api-Url stays the org, so the agent still works on the user's own org.
export function init(domain: string, token: string, agentBaseOverride?: string | null): void {
  rossumToken = token || '';
  rossumApiUrl = domain ? `${domain}/api/v1` : '';
  agentBase = agentBaseOverride || (domain ? `${domain}/svc/rossum-agent/api/v1` : '');
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return { 'X-Rossum-Token': rossumToken, 'X-Rossum-Api-Url': rossumApiUrl, ...(extra || {}) };
}

export const SESSION_EXPIRED =
  'Session expired. Reopen the Console from a Rossum page to reconnect.';

function agentError(status: number): AgentError {
  const e = new Error(status === 401 ? SESSION_EXPIRED : `Agent error ${status}`) as AgentError;
  e.status = status;
  return e;
}

/** What checkAgent learned: usable, a 401 (the user must reconnect), or anything else. */
export type AgentProbe = 'available' | 'session-expired' | 'unavailable';

// Is the agent usable with THIS session? Asks for one chat with the Rossum token: a 2xx whose
// body is a chat list proves the service is up AND this token and org may use it — a 200 that
// is not (a gateway or SPA fallback serving HTML, a login page behind a redirect) is not the
// agent. Not GET /health: it is unauthenticated, so it says nothing about the token, and SRE is
// putting health endpoints behind an IP allowlist (Data Storage's healthz has answered 403 to
// everyone since 2026-12-12). A 401 is 'session-expired'; anything else — 403, 429 (never
// retried), a throw, the 10s timeout — is 'unavailable'. Never throws.
export async function checkAgent(): Promise<AgentProbe> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(`${agentBase}/chats?limit=1&offset=0`, {
      method: 'GET',
      headers: authHeaders(),
      signal: ctrl.signal,
    });
    if (res.status === 401) return 'session-expired';
    if (!res.ok) return 'unavailable';
    const data = await res.json().catch(() => null);
    return Array.isArray(data?.chats) ? 'available' : 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(t);
  }
}

// The yes/no form, for callers that only show or hide an AI feature.
export async function probeAgent(): Promise<boolean> {
  return (await checkAgent()) === 'available';
}

// POST /chats — new chat session. Chats are read-only by default; write-enablement
// is a per-MESSAGE decision via streamMessage({ mcpMode: 'read-write' }) — the backend
// reads mcp_mode from the MESSAGE body, not the create body (verified live against
// svc/rossum-agent, 2026-11-03). The ONLY caller that enables writes is
// the Architect implement loop (implementTaskOne in architect/actions.js). Do NOT add
// write-enablement here.
export async function createChat(): Promise<string> {
  const res = await fetch(`${agentBase}/chats`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: '{}',
  });
  if (!res.ok) throw agentError(res.status);
  const data = await res.json();
  return data.chat_id;
}

// POST /chats/{id}/messages — stream one turn. onEvent(event) per parsed event.
// Resolves when the stream ends; aborts on `signal` or IDLE_TIMEOUT of silence.
// mcpMode: pass 'read-write' to enable write-tagged MCP tools for THIS turn only
// (the Architect implement loop is the sole caller — see agentApi.createChat above).
export async function streamMessage(
  chatId: string,
  content: string,
  { onEvent = () => {}, signal, images, mcpMode, agent }: StreamOptions = {},
): Promise<void> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  let idle: ReturnType<typeof setTimeout> | undefined;
  const resetIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(), IDLE_TIMEOUT);
  };
  const cleanup = () => {
    clearTimeout(idle);
    if (signal) signal.removeEventListener('abort', onAbort);
  };

  resetIdle();
  let res: Response;
  try {
    res = await fetch(`${agentBase}/chats/${chatId}/messages`, {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        content,
        ...(images && images.length ? { images } : {}),
        ...(mcpMode ? { mcp_mode: mcpMode } : {}),
        ...(agent ? { agent_id: agent } : {}),
      }),
      signal: ctrl.signal,
    });
  } catch (err) {
    cleanup();
    throw err;
  }

  if (!res.ok || !res.body) {
    cleanup();
    throw agentError(res.status);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      resetIdle();
      for (const ev of parser.feed(decoder.decode(value, { stream: true }))) onEvent(ev);
    }
    for (const ev of parser.flush()) onEvent(ev);
  } finally {
    cleanup();
  }
}

async function getJson(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${agentBase}${path}`, {
    ...init,
    headers: { ...authHeaders({ 'Content-Type': 'application/json' }), ...(init && init.headers) },
  });
  if (!res.ok) throw agentError(res.status);
  return res.json();
}

// GET /chats — the authenticated user's chat sessions, newest-first server-side.
export function listChats({
  limit = 50,
  offset = 0,
}: { limit?: number; offset?: number } = {}): Promise<any> {
  return getJson(`/chats?limit=${limit}&offset=${offset}`);
}

// GET /chats/{id} — full history: {chat_id, messages, created_at, files}.
export function getChat(chatId: string): Promise<any> {
  return getJson(`/chats/${chatId}`);
}

// GET /commands — needs the auth headers (401 without them); [] on any failure so the
// composer's autocomplete simply hides instead of erroring.
export async function listCommands(): Promise<any[]> {
  try {
    const res = await fetch(`${agentBase}/commands`, { headers: authHeaders() });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.commands) ? data.commands : [];
  } catch {
    return [];
  }
}

// GET /chats/{id}/files/{filename} — needs auth headers; a plain <a href> would 401.
export async function downloadChatFile(chatId: string, filename: string): Promise<Blob> {
  const res = await fetch(`${agentBase}/chats/${chatId}/files/${encodeURIComponent(filename)}`, {
    headers: authHeaders(),
  });
  if (!res.ok) throw agentError(res.status);
  return res.blob();
}
