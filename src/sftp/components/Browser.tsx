// One server's files: a path, the arrival strip, the file list and the preview pane. Every
// action is one invocation of the server's helper hook (api.ts `invoke`) — a file over 3 MB is
// several, one per part (transfer.ts) — and every change ends with a fresh listing in the same
// session, so the table never shows a guess. Each listing brings its subfolders' listings too,
// kept for the visit, so opening a folder seen before is instant and refreshed quietly. The first
// successful call pins the server's host key (and refreshes stale helper code); a later key
// change stops every call until the user trusts the new key.
import { h, Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { closeModal, confirmModal, promptModal } from '../../ui/Modal.jsx';
import { errorText } from '../../net/rateLimit.js';
import {
  invoke as defaultInvoke,
  pinServer as defaultPin,
  type HelperError,
  type Match,
  type Op,
  type OpResult,
} from '../api.js';
import { addressOf, type Server } from '../servers.js';
import { readLocation, writeLocation } from '../location.js';
import { dayOf, sameDay, type Entry } from '../arrivals.js';
import { base64ToBytes, bytesToBase64 } from '../preview.js';
import {
  CHUNK_BYTES,
  PREVIEW_BYTES,
  Cancelled,
  joinParts,
  partPathOf,
  rangesOf,
  type Range,
} from '../transfer.js';
import {
  firstSort,
  formatSize,
  formatWhen,
  joinPath,
  WINDOW_FROM,
  orderEntries,
  parentOf,
  rowWindow,
  segmentsOf,
  type Sort,
  type SortKey,
} from '../format.js';
import { deletedNote, folderNameProblem, folderOf, itemCount, matchParts } from '../folders.js';
import Arrivals from './Arrivals.jsx';
import { confirmFolderDelete } from './DeleteFolder.jsx';
import SearchField, { type Scope } from './SearchField.jsx';
import Preview from './Preview.jsx';
import styles from './Browser.module.css';
import ctl from '../../ui/controls.module.css';
import eb from '../../ui/ErrorBanner.module.css';

type Props = {
  server: Server;
  onServer: (s: Server) => void;
  // Injectable for tests.
  invoke?: typeof defaultInvoke;
  pinServer?: typeof defaultPin;
  now?: () => Date;
};

const DIR_ICON = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);
const NEW_FOLDER_ICON = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    aria-hidden="true"
  >
    <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M12 10.5v5M9.5 13h5" />
  </svg>
);
const FILE_ICON = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    aria-hidden="true"
  >
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </svg>
);
const DOWNLOAD_ICON = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    aria-hidden="true"
  >
    <path d="M12 4v11m-5-5 5 5 5-5M5 20h14" />
  </svg>
);
const DELETE_ICON = (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    aria-hidden="true"
  >
    <path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13" />
  </svg>
);

// `cancel` is for a call whose answer can be ignored (a search): the call runs on, unseen.
// `items` counts `done` and `total` in items, not bytes: a folder delete, stopped with Stop.
// How long "+ Subfolders" waits after the last key, and the shortest text it searches for.
const SEARCH_PAUSE_MS = 700;
const SEARCH_MIN_CHARS = 3;

type Busy = {
  label: string;
  since: number;
  quiet: boolean;
  done?: number;
  total?: number;
  items?: boolean;
  cancel?: () => void;
};

// A search below `from` (the folder open when it ran). `unreached` is what the helper could not
// walk in its budget, at most 2,000 paths, and what "Search the N folders" continues with.
// `dropped` adds up, over the calls, the folders past those 2,000 (`unreached_total` minus the
// paths returned): they are never searched, so a result with any is never complete. `folders` counts
// subfolders only: the helper also counts the folder searched, which is taken off once.
type Results = {
  query: string;
  from: string;
  matches: Match[];
  unreached: string[];
  dropped: number;
  folders: number;
  names: number;
  seconds: number;
  truncated: boolean;
};

const count = (n: number) => n.toLocaleString('en-US');
const foldersText = (n: number) => `${count(n)} folder${n === 1 ? '' : 's'}`;

// "files" when every match is a file, else "items".
function matchCount(r: Results): string {
  const n = r.matches.length;
  const noun = r.matches.every((m) => !m.dir) ? 'file' : 'item';
  return `${count(n)} ${noun}${n === 1 ? '' : 's'}`;
}

// The unfinished part of an upload (see transfer.ts) is not a file anyone put there, so it is
// not listed. The order is the render's (`orderEntries`), so a column click needs no new call.
function listed(entries: Entry[]): Entry[] {
  return entries.filter((e) => e.name !== '.' && e.name !== '..' && !/^\..+\.part$/.test(e.name));
}

function saveFile(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Browser({
  server,
  onServer,
  invoke = defaultInvoke,
  pinServer = defaultPin,
  now = () => new Date(),
}: Props) {
  const serverRef = useRef(server);
  serverRef.current = server;
  const [dir, setDir] = useState('');
  const shownDir = useRef('');
  // The folder the user asked for last; a slower answer for another one only fills the cache.
  const wanted = useRef('');
  const [entries, setEntries] = useState<Entry[] | null>(null);
  // Every listing seen this visit, by path, from a call or from its parent's `children`.
  const cache = useRef(new Map<string, Entry[]>());
  // The calls in flight. A quiet one (a cached folder being refreshed) shows on the toolbar line
  // only; any other one covers the file list with what it does and, for a transfer, how far.
  const [busy, setBusy] = useState<Busy | null>(null);
  const inFlight = useRef(0);
  const cancelRef = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  // The helper is a fresh or just-updated function and still starting: say why it is slow.
  const [starting, setStarting] = useState(false);
  const [, setTick] = useState(0);
  const [error, setError] = useState<HelperError | null>(null);
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  // Kept for the visit, across folders.
  const [scope, setScope] = useState<Scope>('here');
  // While set, its matches stand in for the listing. A search answer is taken only while the
  // search that asked for it is still the current one and its folder still the one wanted.
  const [results, setResults] = useState<Results | null>(null);
  const searchId = useRef(0);
  // "+ Subfolders" also searches once the user stops typing. Each search is one helper call
  // that cannot be stopped, so only one runs: text typed meanwhile waits for it, then searches,
  // and the older answer is dropped.
  const filterNow = useRef('');
  filterNow.current = filter;
  const searching = useRef(false);
  const searchAgain = useRef(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endResults = () => {
    searchId.current++;
    setResults(null);
  };
  const [day, setDay] = useState<Date | null>(null);
  const [selected, setSelected] = useState<Entry | null>(null);
  // The row where a new folder is named, and the folder just created (highlighted until the
  // next listing). `lastFailure` is what the last call's failed action said.
  const [creating, setCreating] = useState<{ name: string; problem: string | null } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const lastFailure = useRef('');
  const nameInput = useRef<HTMLInputElement | null>(null);
  // A create in flight ignores a second Enter, and an Esc or blur meanwhile is not undone by
  // a failure reopening the row.
  const creatingNow = useRef(false);
  const cancelledCreate = useRef(false);
  const cancelCreate = () => {
    cancelledCreate.current = true;
    setCreating(null);
  };
  useEffect(() => {
    if (creating) {
      nameInput.current?.focus();
      nameInput.current?.select();
    }
  }, [creating === null]);
  // null is the default order (see `orderEntries`); a picked column holds across folders.
  const [sort, setSort] = useState<Sort | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  // A large folder draws only the rows in view: what is scrolled past, how much shows, and one
  // row's height, measured once it is drawn.
  const wrap = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [rowHeight, setRowHeight] = useState(0);
  const measure = () => {
    const el = wrap.current;
    if (el) setView({ top: el.scrollTop, height: el.clientHeight });
  };
  useEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined' || !wrap.current) return;
    const ro = new ResizeObserver(measure);
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);

  // The elapsed seconds on the busy line.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy !== null]);

  // One session for `ops`. A helper whose code is older than this build is updated first, so
  // the call runs the current code; the first success pins the host key.
  const release = () => {
    if (--inFlight.current === 0) {
      setBusy(null);
      setStarting(false);
    }
  };
  // Keeps the busy state across the several calls of one transfer, so it does not flicker.
  const hold = async <T,>(fn: () => Promise<T>): Promise<T> => {
    inFlight.current++;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const call = async (
    ops: Op[],
    label: string,
    quiet = false,
    cancel?: () => void,
  ): Promise<OpResult[]> => {
    inFlight.current++;
    setBusy((b) =>
      !b
        ? { label, since: Date.now(), quiet, cancel }
        : quiet
          ? b
          : { ...b, label, quiet: false, cancel },
    );
    try {
      let s = serverRef.current;
      if (s.stale) {
        s = await pinServer(s, null);
        serverRef.current = s;
        onServer(s);
      }
      const r = await invoke(s, ops, () => setStarting(true));
      if (r.hostKey && !s.hostKey)
        pinServer(s, r.hostKey).then(onServer, () => {
          // Best effort: the next call pins it.
        });
      return r.results;
    } finally {
      release();
    }
  };

  // Compared with the folder ON SCREEN, not the `dir` this render's closure saw: a load that
  // showed a cached folder and then refreshed it would otherwise take its own refresh for a
  // change of folder and close the file the user picked in between.
  const show = (path: string, list: Entry[]) => {
    if (path !== shownDir.current) {
      endResults();
      setFilter('');
      setDay(null);
      setSelected(null);
    }
    shownDir.current = path;
    setDir(path);
    setEntries(list);
    if (alive.current) writeLocation({ hookId: server.hookId, dir: path });
  };

  // A listing into the cache, its subfolders' too.
  const keep = (path: string, listing: OpResult) => {
    const list = listed(listing.entries ?? []);
    cache.current.set(path, list);
    for (const [name, children] of Object.entries(listing.children ?? {}))
      cache.current.set(joinPath(path, name), listed(children));
    return list;
  };

  // Lists `path` after `before` in one call, with its subfolders, so opening one of them next
  // shows at once. A cached folder is shown first and refreshed quietly.
  const load = async (path: string, before: Op[] = [], done = '', label = '') => {
    setNote('');
    setFresh(null);
    lastFailure.current = '';
    wanted.current = path;
    const cached = before.length === 0 ? cache.current.get(path) : undefined;
    if (cached) {
      show(path, cached);
      setError(null);
    }
    try {
      const results = await call(
        [...before, { op: 'list', path: path || '.', depth: 1 }],
        label || `Opening ${path || server.host}`,
        !!cached,
      );
      const listing = results[results.length - 1];
      const failed = results.slice(0, -1).find((r) => !r.ok);
      if (!listing?.ok) throw new Error(listing?.error || 'The folder could not be listed.');
      const ok = !failed;
      lastFailure.current = failed ? failed.error || 'The action failed.' : '';
      const list = keep(path, listing);
      if (wanted.current !== path) return ok;
      show(path, list);
      setError(failed ? new Error(failed.error || 'The action failed.') : null);
      setNote(failed ? '' : done);
      return ok;
    } catch (e) {
      if (wanted.current === path) setError(e as HelperError);
      return false;
    }
  };

  const create = async () => {
    if (!creating || creatingNow.current) return;
    const name = creating.name;
    const problem = folderNameProblem(name, entries ?? []);
    if (problem) {
      setCreating({ name, problem });
      return;
    }
    creatingNow.current = true;
    cancelledCreate.current = false;
    let ok = false;
    try {
      ok = await load(
        dir,
        [{ op: 'mkdir', path: joinPath(dir, name) }],
        `Created ${name}`,
        `Creating ${name}`,
      );
    } finally {
      creatingNow.current = false;
    }
    if (ok) {
      setCreating(null);
      setFresh(joinPath(dir, name));
    } else if (!cancelledCreate.current) {
      const message = lastFailure.current;
      if (message) setError(null);
      setCreating({ name, problem: message || 'The folder could not be created.' });
    }
  };

  // Where a row's file is, from the folder the user signs in to: a search match carries its
  // own path, a listing's entry is in the open folder.
  const pathOf = (e: Entry) => (e as Match).path ?? joinPath(dir, e.name);

  // A changed file no longer is where its search match says.
  const dropMatch = (path: string) =>
    setResults((r) => r && { ...r, matches: r.matches.filter((m) => m.path !== path) });

  // Finds names containing the field's text in the open folder and every folder below it, in
  // one call. `more` continues an earlier search on the folders it did not reach, and appends.
  const search = async (more?: Results): Promise<void> => {
    const query = more ? more.query : filterNow.current.trim();
    if (!query) return;
    if (!more && searching.current) {
      searchId.current++;
      searchAgain.current = true;
      return;
    }
    // The folder on screen now, not the one this render's closure saw.
    const from = more ? more.from : shownDir.current;
    const id = ++searchId.current;
    const paths = more ? more.unreached : [from || '.'];
    setNote('');
    const started = Date.now();
    searching.current = true;
    try {
      const [r] = await call(
        [{ op: 'find', paths, query }],
        more
          ? `Searching the ${foldersText(more.unreached.length)}`
          : `Searching ${from || server.host}`,
        false,
        // A call cannot be stopped: Cancel only drops its answer, and the listing stays.
        () => {
          if (id !== searchId.current) return;
          searchId.current++;
          searchAgain.current = false;
          setBusy(null);
          setStarting(false);
          setNote('Search cancelled');
        },
      );
      if (id !== searchId.current || wanted.current !== from) return;
      if (!r?.ok) throw new Error(r?.error || 'The search failed.');
      const unreached = r.unreached ?? [];
      setResults({
        query,
        from,
        matches: [...(more?.matches ?? []), ...(r.matches ?? [])],
        unreached,
        dropped:
          (more?.dropped ?? 0) +
          Math.max(0, (r.unreached_total ?? unreached.length) - unreached.length),
        folders: more ? more.folders + (r.folders ?? 0) : Math.max(0, (r.folders ?? 0) - 1),
        names: (more?.names ?? 0) + (r.names ?? 0),
        seconds: (more?.seconds ?? 0) + (Date.now() - started) / 1000,
        truncated: !!more?.truncated || !!r.truncated,
      });
      setError(null);
    } catch (e) {
      if (id === searchId.current && wanted.current === from) setError(e as HelperError);
    } finally {
      searching.current = false;
      if (searchAgain.current) {
        searchAgain.current = false;
        search();
      }
    }
  };

  // Typing in "+ Subfolders" searches after a pause, from SEARCH_MIN_CHARS characters.
  useEffect(() => {
    const q = filter.trim();
    if (scope !== 'below' || q.length < SEARCH_MIN_CHARS || q === results?.query) return;
    typingTimer.current = setTimeout(() => search(), SEARCH_PAUSE_MS);
    return () => clearTimeout(typingTimer.current!);
  }, [filter, scope, dir]);

  // A page refresh reopens the folder this tab had open on this server.
  const alive = useRef(true);
  useEffect(() => {
    const loc = readLocation();
    load(loc?.hookId === server.hookId ? loc.dir : '');
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const trustNewKey = async (hostKey: string) => {
    setError(null);
    try {
      // Set the ref now: the reload runs before the parent re-renders, and a stale helper's
      // refresh would otherwise PATCH the old key back.
      serverRef.current = await pinServer(serverRef.current, hostKey);
      onServer(serverRef.current);
      await load(dir);
    } catch (e) {
      setError(e as HelperError);
    }
  };

  const transferring = (label: string, done: number, total: number, items = false) =>
    setBusy((b) => ({ label, since: b?.since ?? Date.now(), quiet: false, done, total, items }));

  // The whole file, part by part.
  const fetchFile = (
    path: string,
    name: string,
    size: number,
    label = `Downloading ${name}`,
  ): Promise<Uint8Array> =>
    hold(async () => {
      cancelRef.current = false;
      setCancelling(false);
      const parts: Uint8Array[] = [];
      let total = size;
      let offset = 0;
      do {
        if (cancelRef.current) throw new Cancelled();
        transferring(label, offset, total);
        const [r] = await call([{ op: 'download', path, offset, length: CHUNK_BYTES }], label);
        if (!r?.ok || typeof r.data !== 'string')
          throw new Error(r?.error || 'The file was empty.');
        const bytes = base64ToBytes(r.data);
        if (typeof r.size === 'number') total = r.size;
        parts.push(bytes);
        offset += bytes.length;
        if (bytes.length === 0) break;
      } while (offset < total);
      return joinParts(parts);
    });

  // The start of the file, for the preview.
  const fetchStart = async (path: string, name: string) => {
    const [r] = await call(
      [{ op: 'download', path, offset: 0, length: PREVIEW_BYTES }],
      `Reading ${name}`,
    );
    if (!r?.ok || typeof r.data !== 'string') throw new Error(r?.error || 'The file was empty.');
    const bytes = base64ToBytes(r.data);
    return { bytes, complete: bytes.length >= (r.size ?? 0) };
  };

  const download = async (e: Entry, bytes?: Uint8Array) => {
    setNote('');
    try {
      saveFile(e.name, bytes ?? (await fetchFile(pathOf(e), e.name, e.size)));
    } catch (err) {
      if (err instanceof Cancelled) setNote(`Download of ${e.name} cancelled`);
      else setError(err as HelperError);
    }
  };

  const remove = async (e: Entry) => {
    const path = pathOf(e);
    const yes = await confirmModal(
      'Delete file',
      <span>
        Delete <span class={styles.mono}>{path}</span> from {server.host}? The server keeps no copy.
        This cannot be undone.
      </span>,
    );
    if (!yes) return;
    if (selected && pathOf(selected) === path) setSelected(null);
    // A match's folder may be one whose cached listing still holds the file.
    cache.current.delete(parentOf(path));
    if (await load(dir, [{ op: 'delete', path }], `Deleted ${e.name}`, `Deleting ${e.name}`))
      dropMatch(path);
  };

  // A folder of the open one, with everything in it, after the dialog's count and an explicit
  // click on its danger button. `rmtree` deletes what it can in one call and is repeated until
  // done; each call lists the open folder again. The run ends on an error, on a call that
  // deleted nothing (so it cannot repeat for ever), or on Stop, between calls.
  const removeFolder = async (e: Entry) => {
    const path = joinPath(dir, e.name);
    const name = e.name;
    let counting = true;
    const c = await confirmFolderDelete({
      path,
      name,
      host: server.host,
      count: async () => {
        try {
          const [r] = await call([{ op: 'count', path }], `Counting what is inside ${path}`);
          return r ?? { ok: false, error: 'The folder could not be counted.' };
        } finally {
          counting = false;
        }
      },
    });
    if (!c) {
      // Closed while counting: the call runs on, unseen, like a cancelled search.
      if (counting) {
        setBusy(null);
        setStarting(false);
      }
      return;
    }
    setNote('');
    setError(null);
    const label = `Deleting ${name}`;
    const total = itemCount(c) + 1;
    let deleted = 0;
    let done = false;
    let failure: HelperError | null = null;
    await hold(async () => {
      cancelRef.current = false;
      setCancelling(false);
      try {
        while (!cancelRef.current) {
          transferring(label, deleted, total, true);
          const [r, listing] = await call(
            [
              { op: 'rmtree', path },
              { op: 'list', path: dir || '.', depth: 1 },
            ],
            label,
          );
          if (listing?.ok) {
            const list = keep(dir, listing);
            if (wanted.current === dir) show(dir, list);
          }
          if (!r?.ok) throw new Error(r?.error || 'The folder could not be deleted.');
          deleted += r.deleted ?? 0;
          if (r.error) throw new Error(r.error);
          if (r.done) {
            done = true;
            break;
          }
          if (!r.deleted) throw new Error(`Nothing more could be deleted in ${name}.`);
        }
      } catch (err) {
        failure = err as HelperError;
      }
    });
    for (const key of [...cache.current.keys()])
      if (key === path || key.startsWith(path + '/')) cache.current.delete(key);
    if (selected && (pathOf(selected) === path || pathOf(selected).startsWith(path + '/')))
      setSelected(null);
    if (failure) setError(failure);
    setNote(done ? deletedNote(name, deleted) : `Stopped. Some items are still in ${name}.`);
  };

  const rename = async (e: Entry) => {
    const from = pathOf(e);
    // promptModal resolves when the modal closes; its onSubmit is what closes it.
    const to = (await promptModal(
      'Rename or move',
      {
        initialValue: from,
        submitLabel: 'Move',
        message: 'The new path, from the folder you sign in to. The target folder must exist.',
      },
      () => closeModal(),
    )) as string | null;
    if (!to || to === from) return;
    setSelected(null);
    // The source and target folders' cached listings no longer hold.
    cache.current.delete(parentOf(from));
    cache.current.delete(parentOf(to));
    if (
      await load(
        dir,
        [{ op: 'rename', path: from, to }],
        `Moved ${e.name} to ${to}`,
        `Moving ${e.name}`,
      )
    )
      dropMatch(from);
  };

  // One file: in one call when it fits, else part by part into `.name.part`, renamed over the
  // target by the last call.
  const uploadOne = (f: File) =>
    hold(async () => {
      const path = joinPath(dir, f.name);
      const bytes = new Uint8Array(await f.arrayBuffer());
      const ranges = rangesOf(bytes.length);
      const label = `Uploading ${f.name}`;
      const op = (target: string, r: Range): Op => ({
        op: 'upload',
        path: target,
        offset: r.offset,
        data: bytesToBase64(bytes.subarray(r.offset, r.offset + r.length)),
      });
      if (ranges.length === 1) {
        await load(dir, [op(path, ranges[0])], `Uploaded ${f.name}`, label);
        return;
      }
      const part = partPathOf(path);
      cancelRef.current = false;
      setCancelling(false);
      try {
        for (const r of ranges.slice(0, -1)) {
          if (cancelRef.current) throw new Cancelled();
          transferring(label, r.offset, bytes.length);
          const [res] = await call([op(part, r)], label);
          if (!res?.ok) throw new Error(res?.error || 'The upload failed.');
        }
        if (cancelRef.current) throw new Cancelled();
        const last = ranges[ranges.length - 1];
        transferring(label, last.offset, bytes.length);
        await load(
          dir,
          [op(part, last), { op: 'rename', path: part, to: path, replace: true }],
          `Uploaded ${f.name}`,
          label,
        );
      } catch (err) {
        // Best effort: take the unfinished part away, then list the folder as it is.
        await load(dir, [{ op: 'delete', path: part }]);
        if (err instanceof Cancelled) setNote(`Upload of ${f.name} cancelled`);
        else setError(err as HelperError);
      }
    });

  const upload = async (files: File[]) => {
    const names = new Set((entries ?? []).map((e) => e.name));
    for (const f of files) {
      if (names.has(f.name)) {
        const yes = await confirmModal(
          'Replace file',
          <span>
            <span class={styles.mono}>{joinPath(dir, f.name)}</span> already exists on {server.host}
            . Replace it?
          </span>,
        );
        if (!yes) continue;
      }
      await uploadOne(f);
    }
  };

  const open = (e: Entry) => (e.dir ? load(pathOf(e)) : setSelected(e));

  // Only "This folder" filters as the user types; "+ Subfolders" waits for Enter.
  const q = scope === 'here' ? filter.trim().toLowerCase() : '';
  // Sorting a large folder is the costly part of a render, so it runs only when its inputs change,
  // not on every tick of the busy line.
  const visible: Entry[] = useMemo(
    () =>
      results
        ? orderEntries(results.matches, sort)
        : orderEntries(
            (entries ?? []).filter(
              (e) =>
                (!q || e.name.toLowerCase().includes(q)) &&
                (!day || (!e.dir && sameDay(dayOf(e), day))),
            ),
            sort,
          ),
    [entries, results, q, day, sort],
  );
  const cols = results ? 5 : 4;
  const windowed = visible.length > WINDOW_FROM;
  // jsdom has no layout, so with no measured height a large folder shows its first rows.
  const { start, end } = windowed
    ? rowWindow(visible.length, view.top, view.height || 800, rowHeight || 32)
    : { start: 0, end: visible.length };
  const rows = visible.slice(start, end);
  // The default order reads as Modified, newest first, since that is how the files run.
  const shown: Sort = sort ?? { key: 'mtime', desc: true };
  const header = (key: SortKey, label: string, cls?: string) => (
    <th
      class={cls}
      aria-sort={shown.key === key ? (shown.desc ? 'descending' : 'ascending') : undefined}
    >
      <button
        type="button"
        class={styles.sortBtn}
        onClick={() => setSort(shown.key === key ? { key, desc: !shown.desc } : firstSort(key))}
      >
        {label}
        <span class={styles.sortArrow} aria-hidden="true">
          {shown.key === key ? (shown.desc ? '\u25be' : '\u25b4') : ''}
        </span>
      </button>
    </th>
  );
  const hasFiles = (entries ?? []).some((e) => !e.dir);
  const today = now();
  const todayStart = dayOf({ mtime: today.getTime() / 1000 });
  const loading = busy !== null && !busy.quiet;
  const elapsed = busy ? Math.floor((Date.now() - busy.since) / 1000) : 0;

  return (
    <div class={styles.root}>
      <div class={styles.main}>
        <div class={styles.toolbar}>
          <nav class={styles.crumbs} aria-label="Path">
            <button type="button" onClick={() => load('')} title={addressOf(server)}>
              {server.host}
            </button>
            {segmentsOf(dir).map((s) => (
              <span class={styles.crumb}>
                <span class={styles.sep}>/</span>
                <button type="button" onClick={() => load(s.path)}>
                  {s.name}
                </button>
              </span>
            ))}
          </nav>
          {busy?.quiet ? (
            <span class={`${styles.note} ${styles.busy}`} role="status">
              <span class={styles.spinner} aria-hidden="true" />
              Refreshing{'…'}
            </span>
          ) : busy ? null : (
            note && (
              <span class={styles.note} role="status">
                {note}
              </span>
            )
          )}
          <SearchField
            value={filter}
            onInput={(v) => {
              setFilter(v);
              if (!v.trim()) endResults();
            }}
            onClear={() => {
              setFilter('');
              endResults();
            }}
            scope={scope}
            onScope={(s) => {
              setScope(s);
              if (s === 'here') endResults();
            }}
            dir={dir || server.host}
            onSubmit={() => {
              if (typingTimer.current) clearTimeout(typingTimer.current);
              if (scope === 'below') search();
            }}
          />
          <button type="button" class={ctl.btn} onClick={() => load(dir)} disabled={loading}>
            Refresh
          </button>
          <button
            type="button"
            class={ctl.btn}
            onClick={() => setCreating({ name: 'untitled folder', problem: null })}
            disabled={loading || entries === null || results !== null}
          >
            {NEW_FOLDER_ICON}
            New folder
          </button>
          <button
            type="button"
            class={`${ctl.btn} ${ctl.btnPrimary}`}
            onClick={() => fileInput.current?.click()}
            disabled={loading || entries === null || results !== null}
          >
            Upload
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const input = e.target as HTMLInputElement;
              upload([...(input.files ?? [])]);
              input.value = '';
            }}
          />
        </div>

        {error && (
          <div class={`${eb.root} ${styles.banner}`}>
            <span>
              {error.hostKeyChanged
                ? `The host key of ${server.host} changed. It was ${server.hostKey}; it is now ${error.hostKey}. If the server was not rebuilt or moved, someone may be intercepting the connection.`
                : errorText(error, 'The action failed.')}
            </span>
            {error.hostKeyChanged && error.hostKey ? (
              <button
                type="button"
                class={`${ctl.btn} ${ctl.btnSm}`}
                onClick={() => trustNewKey(error.hostKey!)}
              >
                Trust the new key
              </button>
            ) : (
              <button type="button" class={`${ctl.btn} ${ctl.btnSm}`} onClick={() => load(dir)}>
                Retry
              </button>
            )}
          </div>
        )}

        {results ? (
          <Fragment>
            <div class={`${styles.strip} ${styles.stripInfo}`} role="status">
              <span class={styles.stripText}>
                <b>{matchCount(results)}</b>
                {` match${results.matches.length === 1 ? 'es' : ''} "${results.query}" in `}
                <span class={styles.mono}>{results.from || server.host}</span>
                {` and its ${count(results.folders)} subfolder${results.folders === 1 ? '' : 's'} (${count(results.names)} names, ${results.seconds.toFixed(1)} s).`}
              </span>
              {filter.trim() !== results.query && (
                <span class={styles.stale}>Press Enter to search again</span>
              )}
            </div>
            {results.truncated ? (
              <div class={`${styles.strip} ${styles.stripWarn}`}>
                <span class={styles.stripText}>
                  Showing the first 2,000 matches. Refine the search.
                </span>
              </div>
            ) : results.unreached.length > 0 ? (
              <div class={`${styles.strip} ${styles.stripWarn}`}>
                <span class={styles.stripText}>
                  {`The search is incomplete: it ran out of time before reaching ${foldersText(results.unreached.length + results.dropped)}.`}
                  {results.dropped > 0 &&
                    ` ${count(results.dropped)} of them cannot be continued from here; to search them, search a narrower folder.`}
                </span>
                <button
                  type="button"
                  class={`${ctl.btn} ${ctl.btnSm}`}
                  disabled={loading}
                  onClick={() => search(results)}
                >
                  {`Search the ${foldersText(results.unreached.length)}`}
                </button>
              </div>
            ) : results.dropped > 0 ? (
              <div class={`${styles.strip} ${styles.stripWarn}`}>
                <span class={styles.stripText}>
                  {`The search is incomplete: ${foldersText(results.dropped)} ${results.dropped === 1 ? 'was' : 'were'} not searched. To search them, search a narrower folder.`}
                </span>
              </div>
            ) : null}
          </Fragment>
        ) : (
          hasFiles && <Arrivals entries={entries!} now={today} day={day} onDay={setDay} />
        )}

        <div
          class={styles.tableWrap}
          ref={wrap}
          onScroll={windowed ? measure : undefined}
          onDragOver={(e) => {
            if (entries === null || results) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(e) => {
            if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null))
              setDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            upload([...(e.dataTransfer?.files ?? [])]);
          }}
        >
          {dragging && (
            <div class={styles.drop}>
              Drop files to upload them to <span class={styles.mono}>{dir || server.host}</span>
            </div>
          )}
          {loading && <div class={styles.progress} aria-hidden="true" />}
          {loading && (
            <div class={styles.overlay}>
              <div class={styles.overlayCard} role="status" aria-live="polite">
                <span class={styles.bigSpinner} aria-hidden="true" />
                <div class={styles.overlayLabel}>
                  {busy!.label}
                  {'…'}
                </div>
                {busy!.total ? (
                  <Fragment>
                    <div class={styles.meter}>
                      <div
                        class={styles.meterFill}
                        style={{
                          width: `${Math.min(100, Math.round((100 * busy!.done!) / busy!.total))}%`,
                        }}
                      />
                    </div>
                    <div class={styles.overlaySub}>
                      {busy!.items
                        ? `${count(Math.min(busy!.done!, busy!.total))} of ${count(busy!.total)} items`
                        : `${formatSize(busy!.done!)} of ${formatSize(busy!.total)}`}{' '}
                      · {elapsed} s
                    </div>
                    <button
                      type="button"
                      class={`${ctl.btn} ${ctl.btnSm}`}
                      disabled={cancelling}
                      onClick={() => {
                        cancelRef.current = true;
                        setCancelling(true);
                      }}
                    >
                      {busy!.items
                        ? cancelling
                          ? 'Stopping after this call…'
                          : 'Stop'
                        : cancelling
                          ? 'Cancelling after this part…'
                          : 'Cancel'}
                    </button>
                  </Fragment>
                ) : (
                  <Fragment>
                    <div class={styles.overlaySub}>{elapsed} s</div>
                    {busy!.cancel && (
                      <button
                        type="button"
                        class={`${ctl.btn} ${ctl.btnSm}`}
                        onClick={busy!.cancel}
                      >
                        Cancel
                      </button>
                    )}
                  </Fragment>
                )}
                {starting && (
                  <div class={styles.overlayWhy}>
                    The helper is starting in this org. This can take a minute.
                  </div>
                )}
              </div>
            </div>
          )}
          <table class={styles.table + (loading ? ' ' + styles.dimmed : '')}>
            <thead>
              <tr>
                {header('name', 'Name')}
                {results && <th>Folder</th>}
                {header('size', 'Size', styles.num)}
                {header('mtime', 'Modified', styles.modified)}
                <th class={styles.actionsCol}>
                  <span class={styles.hiddenLabel}>Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {dir && !results && (
                <tr class={styles.row} onClick={() => load(parentOf(dir))}>
                  <td colSpan={cols}>
                    <span class={styles.name}>
                      <span class={styles.dirIcon}>{DIR_ICON}</span>
                      <span class={styles.mono}>..</span>
                    </span>
                  </td>
                </tr>
              )}
              {creating && !results && (
                <tr class={styles.creating}>
                  <td colSpan={cols}>
                    <span class={styles.name}>
                      <span class={styles.dirIcon}>{DIR_ICON}</span>
                      <input
                        ref={nameInput}
                        type="text"
                        class={`${styles.mono} ${styles.nameInput}`}
                        aria-label="Folder name"
                        aria-invalid={creating.problem ? 'true' : undefined}
                        value={creating.name}
                        onInput={(ev) =>
                          setCreating({
                            name: (ev.target as HTMLInputElement).value,
                            problem: null,
                          })
                        }
                        onKeyDown={(ev) => {
                          if (ev.key === 'Enter') create();
                          else if (ev.key === 'Escape') cancelCreate();
                        }}
                        onBlur={cancelCreate}
                      />
                      <span class={styles.creatingHint}>Enter to create, Esc to cancel</span>
                    </span>
                    {creating.problem && (
                      <div role="alert" class={styles.creatingProblem}>
                        {creating.problem}
                      </div>
                    )}
                  </td>
                </tr>
              )}
              {start > 0 && (
                <tr aria-hidden="true" class={styles.spacer}>
                  <td colSpan={cols} style={{ height: `${start * (rowHeight || 32)}px` }} />
                </tr>
              )}
              {entries === null ? null : visible.length === 0 ? (
                <tr>
                  <td colSpan={cols} class={styles.empty}>
                    {results
                      ? `No names below this folder contain "${results.query}".`
                      : q || day
                        ? 'No files match. Clear the filter to see the whole folder.'
                        : 'This folder is empty. Drop a file here to upload it.'}
                  </td>
                </tr>
              ) : (
                rows.map((e, i) => (
                  <tr
                    key={pathOf(e)}
                    ref={
                      windowed && i === 0 && !rowHeight
                        ? (el: HTMLTableRowElement | null) => {
                            if (el?.offsetHeight) setRowHeight(el.offsetHeight);
                          }
                        : undefined
                    }
                    class={
                      styles.row +
                      ((selected && pathOf(selected) === pathOf(e)) ||
                      (e.dir && pathOf(e) === fresh)
                        ? ' ' + styles.selected
                        : '')
                    }
                    tabIndex={0}
                    onClick={() => open(e)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' && ev.target === ev.currentTarget) open(e);
                    }}
                  >
                    <td>
                      <span class={styles.name}>
                        <span class={e.dir ? styles.dirIcon : styles.fileIcon}>
                          {e.dir ? DIR_ICON : FILE_ICON}
                        </span>
                        <span class={styles.mono}>
                          {results
                            ? matchParts(e.name, results.query).map((p) =>
                                p.hit ? <mark class={styles.hit}>{p.text}</mark> : p.text,
                              )
                            : e.name}
                        </span>
                        {!e.dir && sameDay(dayOf(e), todayStart) && (
                          <span class={styles.tagNew}>New today</span>
                        )}
                      </span>
                    </td>
                    {results && (
                      <td>
                        {(() => {
                          const where = folderOf(e as Match, results.from);
                          return (
                            <button
                              type="button"
                              class={styles.where}
                              title={`Open ${where === '.' ? results.from || server.host : joinPath(results.from, where)}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                // The folder searched is the one open: show() would keep the results.
                                endResults();
                                load(where === '.' ? results.from : joinPath(results.from, where));
                              }}
                            >
                              {where}
                            </button>
                          );
                        })()}
                      </td>
                    )}
                    <td class={styles.num}>{e.dir ? '' : formatSize(e.size)}</td>
                    <td class={styles.modified}>{formatWhen(e.mtime, today)}</td>
                    <td class={styles.num}>
                      {e.dir && !results && (
                        <span class={styles.rowActions}>
                          <button
                            type="button"
                            class={`${ctl.iconBtn} ${styles.deleteBtn}`}
                            aria-label={`Delete folder ${e.name}`}
                            title="Delete folder"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              removeFolder(e);
                            }}
                          >
                            {DELETE_ICON}
                          </button>
                        </span>
                      )}
                      {!e.dir && (
                        <span class={styles.rowActions}>
                          <button
                            type="button"
                            class={ctl.iconBtn}
                            aria-label={`Download ${e.name}`}
                            title="Download"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              download(e);
                            }}
                          >
                            {DOWNLOAD_ICON}
                          </button>
                          <button
                            type="button"
                            class={`${ctl.iconBtn} ${styles.deleteBtn}`}
                            aria-label={`Delete ${e.name}`}
                            title="Delete"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              remove(e);
                            }}
                          >
                            {DELETE_ICON}
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
              {end < visible.length && (
                <tr aria-hidden="true" class={styles.spacer}>
                  <td
                    colSpan={cols}
                    style={{ height: `${(visible.length - end) * (rowHeight || 32)}px` }}
                  />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selected && (
        <Preview
          key={pathOf(selected) + selected.mtime}
          entry={selected}
          path={pathOf(selected)}
          now={today}
          fetchStart={(path) => fetchStart(path, selected.name)}
          fetchWhole={(path) =>
            fetchFile(path, selected.name, selected.size, `Reading ${selected.name}`)
          }
          onDownload={download}
          onRename={() => rename(selected)}
          onDelete={() => remove(selected)}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
