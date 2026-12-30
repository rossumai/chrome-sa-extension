import type { OpResult, SurveyRow } from './api.js';
import { joinPath } from './format.js';

export type Survey = {
  root: string;
  rows: Map<string, SurveyRow>;
  frontier: string[];
  skipped: string[];
  dropped: number;
  calls: number;
  ms: number;
  finishedAt: number | null;
  changed: boolean;
  error: string | null;
};

export type Rollup = {
  files: number;
  folders: number;
  bytes: number;
  depth: number;
  complete: boolean;
};

/** The helper names the sign-in folder `.`; the Console names it ''. */
function norm(path: string): string {
  return path === '.' ? '' : path;
}

export function newSurvey(root: string): Survey {
  return {
    root,
    rows: new Map(),
    frontier: [],
    skipped: [],
    dropped: 0,
    calls: 0,
    ms: 0,
    finishedAt: null,
    changed: false,
    error: null,
  };
}

/** Merges one `survey` answer into a new survey. `now` is epoch ms. */
export function addAnswer(s: Survey, r: OpResult, ms: number, now: number): Survey {
  const next: Survey = { ...s, rows: new Map(s.rows), calls: s.calls + 1, ms: s.ms + ms };
  if (!r.ok) {
    next.error = r.error ?? 'The survey failed.';
    return next;
  }
  next.error = null;
  for (const row of r.rows ?? []) next.rows.set(norm(row.path), row);
  const unreached = (r.unreached ?? []).map(norm);
  next.frontier = unreached;
  if (Array.isArray(r.skipped)) {
    const seen = new Set(s.skipped);
    next.skipped = [...s.skipped, ...r.skipped.map(norm).filter((p) => !seen.has(p))];
  }
  next.dropped =
    s.dropped + Math.max(0, (r.unreached_total ?? unreached.length) - unreached.length);
  next.finishedAt = unreached.length === 0 ? now : null;
  return next;
}

/** Whether `path` is `root` or below it; the empty root holds everything. */
export function inside(root: string, path: string): boolean {
  return root === '' || path === root || path.startsWith(root + '/');
}

function below(path: string, other: string): boolean {
  return path === '' ? other !== '' : other.startsWith(path + '/');
}

function segments(path: string): number {
  return path === '' ? 0 : path.split('/').length;
}

type Acc = {
  folders: Set<string>;
  files: number;
  bytes: number;
  complete: boolean;
};

function acc(s: Survey): Acc {
  return { folders: new Set(), files: 0, bytes: 0, complete: s.dropped === 0 };
}

function addRow(a: Acc, path: string, p: string, row: SurveyRow) {
  if (p !== path) a.folders.add(p);
  a.files += row.files;
  a.bytes += row.bytes;
}

/** A folder left to read, or one that could not be read: the total is incomplete. */
function addOpen(a: Acc, path: string, p: string) {
  if (p !== path) a.folders.add(p);
  a.complete = false;
}

function finish(a: Acc, path: string): Rollup {
  let depth = 0;
  for (const p of a.folders) depth = Math.max(depth, segments(p) - segments(path));
  const { files, bytes, complete } = a;
  return { files, folders: a.folders.size, bytes, depth, complete };
}

/**
 * Totals for `path` and everything below it; null when the survey knows nothing of it. The app
 * uses `rollupChildren`; this is the tests' oracle for it.
 */
export function rollup(s: Survey, path: string): Rollup | null {
  if (!inside(s.root, path)) return null;
  const own = s.rows.has(path) || s.frontier.includes(path) || s.skipped.includes(path);
  if (!own) return null;
  const a = acc(s);
  for (const [p, row] of s.rows) if (p === path || below(path, p)) addRow(a, path, p, row);
  for (const p of [...s.frontier, ...s.skipped])
    if (p === path || below(path, p)) addOpen(a, path, p);
  return finish(a, path);
}

/**
 * `rollup(s, joinPath(dir, name))` for each of `names`, folders directly in `dir`, in one pass
 * over the survey: a folder's rows are grouped by their first segment below `dir`.
 */
export function rollupChildren(s: Survey, dir: string, names: string[]): Map<string, Rollup> {
  const frontier = new Set(s.frontier);
  const skipped = new Set(s.skipped);
  const accs = new Map<string, { path: string; a: Acc }>();
  for (const name of names) {
    const path = joinPath(dir, name);
    if (!inside(s.root, path)) continue;
    if (s.rows.has(path) || frontier.has(path) || skipped.has(path)) {
      accs.set(name, { path, a: acc(s) });
    }
  }
  const prefix = dir === '' ? 0 : dir.length + 1;
  const childOf = (p: string) => {
    if (!below(dir, p)) return undefined;
    const rest = p.slice(prefix);
    const slash = rest.indexOf('/');
    return accs.get(slash < 0 ? rest : rest.slice(0, slash));
  };
  for (const [p, row] of s.rows) {
    const c = childOf(p);
    if (c) addRow(c.a, c.path, p, row);
  }
  for (const p of [...frontier, ...skipped]) {
    const c = childOf(p);
    if (c) addOpen(c.a, c.path, p);
  }
  const out = new Map<string, Rollup>();
  for (const [name, { path, a }] of accs) out.set(name, finish(a, path));
  return out;
}

/** The survey marked out of date when `path` lies within its root. */
export function markChanged(s: Survey, path: string): Survey {
  return inside(s.root, path) ? { ...s, changed: true } : s;
}
