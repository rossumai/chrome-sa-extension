import type { Entry } from './arrivals.js';
import type { Match, OpResult } from './api.js';
import { formatSize } from './format.js';

export function folderNameProblem(name: string, entries: Entry[]): string | null {
  if (!name) return 'Type a name.';
  if (name === '.') return '"." is not a folder name.';
  if (name === '..') return '".." is not a folder name.';
  if (name.includes('/')) return 'A name cannot contain "/".';

  const existing = entries.find((e) => e.name === name);
  if (existing) {
    return existing.dir
      ? `A folder named "${name}" is already here.`
      : `A file named "${name}" is already here.`;
  }

  return null;
}

export function matchParts(name: string, query: string): { text: string; hit: boolean }[] {
  if (!query) return [{ text: name, hit: false }];

  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const result: { text: string; hit: boolean }[] = [];
  let pos = 0;

  while (pos < name.length) {
    const idx = lowerName.indexOf(lowerQuery, pos);
    if (idx === -1) {
      result.push({ text: name.slice(pos), hit: false });
      break;
    }

    if (idx > pos) {
      result.push({ text: name.slice(pos, idx), hit: false });
    }

    result.push({ text: name.slice(idx, idx + query.length), hit: true });
    pos = idx + query.length;
  }

  return result;
}

export function folderOf(match: Match, from: string): string {
  const matchDir = match.path.slice(0, -match.name.length).replace(/\/$/, '');
  if (matchDir === from) return '.';
  if (from === '') return matchDir;
  if (matchDir.startsWith(from + '/')) {
    return matchDir.slice(from.length + 1);
  }
  return '.';
}

export function itemCount(c: OpResult): number {
  return (c.files ?? 0) + (c.folders ?? 0);
}

// An incomplete count is a lower bound, so the button says "at least".
export function deleteButtonLabel(c: OpResult): string {
  const count = itemCount(c);
  if (count === 0) return 'Delete folder';
  const prefix = c.complete ? '' : 'at least ';
  return `Delete folder and ${prefix}${count.toLocaleString('en-US')} item${count === 1 ? '' : 's'}`;
}

// The note after a finished delete. `deleted` is summed over the rmtree calls and counts the
// folder itself, so the items inside are one fewer.
export function deletedNote(name: string, deleted: number): string {
  const items = Math.max(0, deleted - 1);
  if (items === 0) return `Deleted ${name}`;
  return `Deleted ${name} and ${items.toLocaleString('en-US')} item${items === 1 ? '' : 's'}`;
}

export function countFacts(c: OpResult): { files: string; folders: string } | null {
  if (itemCount(c) === 0) return null;

  const files = c.files ?? 0;
  const folders = c.folders ?? 0;
  const size = formatSize(c.bytes ?? 0);
  const complete = c.complete ?? false;
  const depth = c.depth ?? 0;

  const prefix = complete ? '' : 'at least ';

  const filesStr = `${prefix}${files.toLocaleString('en-US')} (${size})`;
  let foldersStr: string;

  if (complete) {
    if (folders === 1) {
      foldersStr = '1 folder';
    } else if (depth === 1) {
      foldersStr = `${folders.toLocaleString('en-US')} folders`;
    } else {
      foldersStr = `${folders.toLocaleString('en-US')}, down to ${depth} levels deep`;
    }
  } else {
    foldersStr = `${prefix}${folders.toLocaleString('en-US')}`;
  }

  return { files: filesStr, folders: foldersStr };
}
