import { describe, it, expect } from 'vitest';
import { arrivalDays, gapDays, DAYS, type Entry } from '../src/sftp/arrivals.js';
import { base64ToBytes, bytesToBase64, mediaOf, parseCsv, previewOf } from '../src/sftp/preview.js';
import {
  firstSort,
  formatSize,
  formatWhen,
  joinPath,
  orderEntries,
  parentOf,
  rowWindow,
  segmentsOf,
} from '../src/sftp/format.js';
import { joinParts, partPathOf, rangesOf } from '../src/sftp/transfer.js';

// Thursday 2026-11-19, 15:00 local time.
const NOW = new Date(2026, 10, 19, 15, 0);
const at = (daysAgo: number, hour = 9): number =>
  new Date(2026, 10, 19 - daysAgo, hour, 30).getTime() / 1000;
const file = (name: string, daysAgo: number, size = 100): Entry => ({
  name,
  size,
  mtime: at(daysAgo),
  dir: false,
});

describe('arrivals', () => {
  it('buckets files into the last 14 local days, oldest first', () => {
    const days = arrivalDays(
      [file('a', 0), file('b', 0), file('c', 3), file('old', 20), { ...file('d', 0), dir: true }],
      NOW,
    );
    expect(days).toHaveLength(DAYS);
    expect(days[DAYS - 1].files.map((f) => f.name)).toEqual(['a', 'b']);
    expect(days[DAYS - 4].files.map((f) => f.name)).toEqual(['c']);
    expect(days.reduce((n, d) => n + d.files.length, 0)).toBe(3);
  });

  it('marks weekends', () => {
    const days = arrivalDays([], NOW);
    // 2026-11-15 is a Sunday, 2026-11-14 a Saturday.
    expect(days.filter((d) => d.weekend).map((d) => d.start.getDate())).toEqual([7, 8, 14, 15]);
  });

  it('reports weekday gaps only after the first arrival', () => {
    // Files on Mon 16, Wed 18, Thu 19; nothing on Tue 17. Nothing before Mon 16 at all.
    const days = arrivalDays([file('a', 3), file('b', 1), file('c', 0)], NOW);
    expect(gapDays(days).map((d) => d.start.getDate())).toEqual([17]);
    expect(gapDays(arrivalDays([], NOW))).toEqual([]);
  });
});

describe('preview', () => {
  const enc = (t: string) => new TextEncoder().encode(t);

  it('parses quoted CSV fields', () => {
    const { rows, total } = parseCsv('a,b\n"x, y","say ""hi"""\r\n"multi\nline",2\n', ',');
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['multi\nline', '2'],
    ]);
    expect(total).toBe(3);
  });

  it('shows a CSV as a table and counts its rows beyond the cap', () => {
    const body = ['id;name', ...Array.from({ length: 250 }, (_, i) => `${i};n${i}`)].join('\n');
    const p = previewOf('vendors.csv', enc(body));
    expect(p.kind).toBe('table');
    if (p.kind !== 'table') return;
    expect(p.separator).toBe(';');
    expect(p.rows[0]).toEqual(['id', 'name']);
    expect(p.rows).toHaveLength(201);
    expect(p.totalRows).toBe(250);
  });

  it('shows other text as text, without a byte-order mark', () => {
    expect(previewOf('a.xml', enc('\ufeff<a/>'))).toEqual({
      kind: 'text',
      text: '<a/>',
      truncated: false,
    });
  });

  it('refuses binary files', () => {
    expect(previewOf('a.pdf', new Uint8Array([37, 80, 68, 70, 0, 1]))).toEqual({ kind: 'binary' });
  });

  it('round-trips base64, also past one chunk', () => {
    const bytes = new Uint8Array(70_000).map((_, i) => i % 256);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
});

describe('format', () => {
  it('joins and splits paths relative to the sign-in folder', () => {
    expect(joinPath('', 'upload')).toBe('upload');
    expect(joinPath('upload/in', 'a.csv')).toBe('upload/in/a.csv');
    expect(parentOf('upload/in')).toBe('upload');
    expect(parentOf('upload')).toBe('');
    expect(segmentsOf('upload/in')).toEqual([
      { name: 'upload', path: 'upload' },
      { name: 'in', path: 'upload/in' },
    ]);
    expect(segmentsOf('')).toEqual([]);
  });

  it('formats sizes and times', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(182344)).toBe('178.1 KB');
    expect(formatSize(8 * 1024 * 1024)).toBe('8.0 MB');
    expect(formatSize(1023)).toBe('1023 B');
    expect(formatSize(1024 ** 3)).toBe('1.0 GB');
    expect(formatSize(480340.6 * 1024 * 1024)).toBe('469.1 GB');
    expect(formatSize(2.5 * 1024 ** 4)).toBe('2.5 TB');
    // The unit follows the rounded value, so nothing reads 1024.0 of a smaller unit.
    expect(formatSize(1048575)).toBe('1.0 MB');
    expect(formatSize(1024 * 1024 - 40)).toBe('1.0 MB');
    expect(formatSize(1024 * 1024 - 60)).toBe('1023.9 KB');
    expect(formatSize(1024 ** 3 - 1)).toBe('1.0 GB');
    expect(formatWhen(at(0, 9), NOW)).toBe('Today 09:30');
    expect(formatWhen(at(1, 9), NOW)).toBe('Yesterday 09:30');
    expect(formatWhen(at(2, 9), NOW)).toBe('17 Nov 09:30');
    expect(formatWhen(new Date(2025, 0, 5).getTime() / 1000, NOW)).toBe('5 Jan 2025');
  });
});

describe('the file order', () => {
  const dir = (name: string, daysAgo: number): Entry => ({ ...file(name, daysAgo, 0), dir: true });
  const entries = [
    file('b.csv', 1, 300),
    dir('zeta', 5),
    file('a.csv', 3, 900),
    dir('alpha', 0),
    file('c.csv', 0, 300),
  ];
  const names = (sort: Parameters<typeof orderEntries>[1]) =>
    orderEntries(entries, sort).map((e) => e.name);

  it('puts folders by name first, then files newest first, by default', () => {
    expect(names(null)).toEqual(['alpha', 'zeta', 'c.csv', 'b.csv', 'a.csv']);
  });

  it('orders both groups by the picked column, folders always first', () => {
    expect(names({ key: 'name', desc: true })).toEqual([
      'zeta',
      'alpha',
      'c.csv',
      'b.csv',
      'a.csv',
    ]);
    expect(names({ key: 'mtime', desc: false })).toEqual([
      'zeta',
      'alpha',
      'a.csv',
      'b.csv',
      'c.csv',
    ]);
  });

  it('keeps folders A to Z by size, and breaks ties by name', () => {
    expect(names({ key: 'size', desc: true })).toEqual([
      'alpha',
      'zeta',
      'a.csv',
      'b.csv',
      'c.csv',
    ]);
    expect(names({ key: 'size', desc: false })).toEqual([
      'alpha',
      'zeta',
      'b.csv',
      'c.csv',
      'a.csv',
    ]);
  });

  describe('with measured sizes', () => {
    const measured: Record<string, number> = { zeta: 50, alpha: 10, mid: 0 };
    const withMid = [...entries, dir('mid', 1), dir('unknown', 2)];
    const totals = (name: string) => measured[name] ?? null;
    const order = (sort: Parameters<typeof orderEntries>[1]) =>
      orderEntries(withMid, sort, totals).map((e) => e.name);

    it('orders folders by measured size, an unmeasured one as 0, files by size after them', () => {
      expect(order({ key: 'size', desc: true })).toEqual([
        'zeta',
        'alpha',
        'mid',
        'unknown',
        'a.csv',
        'b.csv',
        'c.csv',
      ]);
      expect(order({ key: 'size', desc: false })).toEqual([
        'mid',
        'unknown',
        'alpha',
        'zeta',
        'b.csv',
        'c.csv',
        'a.csv',
      ]);
    });
  });

  it('sorts names A to Z, and sizes and times biggest and newest first, on a first click', () => {
    expect(firstSort('name')).toEqual({ key: 'name', desc: false });
    expect(firstSort('size')).toEqual({ key: 'size', desc: true });
    expect(firstSort('mtime')).toEqual({ key: 'mtime', desc: true });
  });
});

describe('the rows a large folder draws', () => {
  it('draws the rows in view and the overscan on each side', () => {
    expect(rowWindow(10_000, 0, 330, 33, 5)).toEqual({ start: 0, end: 15 });
    expect(rowWindow(10_000, 3300, 330, 33, 5)).toEqual({ start: 95, end: 115 });
  });

  it('stops at the last row', () => {
    expect(rowWindow(100, 3000, 330, 33, 5)).toEqual({ start: 85, end: 100 });
    expect(rowWindow(100, 99_999, 330, 33, 5)).toEqual({ start: 100, end: 100 });
  });
});

describe('transfers in parts', () => {
  it('cuts a file into ordered parts, the last one short', () => {
    expect(rangesOf(7, 3)).toEqual([
      { offset: 0, length: 3 },
      { offset: 3, length: 3 },
      { offset: 6, length: 1 },
    ]);
    expect(rangesOf(6, 3)).toHaveLength(2);
    expect(rangesOf(0, 3)).toEqual([{ offset: 0, length: 0 }]);
  });

  it('writes a multi-part upload to a hidden part file beside the target', () => {
    expect(partPathOf('upload/a.csv')).toBe('upload/.a.csv.part');
    expect(partPathOf('a.csv')).toBe('.a.csv.part');
  });

  it('joins parts in order', () => {
    expect(joinParts([new Uint8Array([1, 2]), new Uint8Array([]), new Uint8Array([3])])).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it('previews the start of a file by whole lines only, without a row count', () => {
    const enc = (t: string) => new TextEncoder().encode(t);
    const p = previewOf('a.csv', enc('id,name\n1,a\n2,b\n3,c'), false);
    expect(p).toMatchObject({ kind: 'table', totalRows: null });
    if (p.kind === 'table')
      expect(p.rows).toEqual([
        ['id', 'name'],
        ['1', 'a'],
        ['2', 'b'],
      ]);
    expect(previewOf('a.txt', enc('one\ntwo\nthr'), false)).toEqual({
      kind: 'text',
      text: 'one\ntwo\n',
      truncated: true,
    });
  });
});

describe('files the pane shows whole', () => {
  it('knows images and PDFs by extension', () => {
    expect(mediaOf('scan.PNG')).toEqual({ kind: 'image', type: 'image/png' });
    expect(mediaOf('a.jpeg')).toEqual({ kind: 'image', type: 'image/jpeg' });
    expect(mediaOf('logo.svg')).toEqual({ kind: 'image', type: 'image/svg+xml' });
    expect(mediaOf('INV-001.PDF')).toEqual({ kind: 'pdf', type: 'application/pdf' });
    expect(mediaOf('a.csv')).toBe(null);
    expect(mediaOf('png')).toBe(null);
  });
});

describe('folders', () => {
  it('validates folder names', async () => {
    const { folderNameProblem } = await import('../src/sftp/folders.js');
    expect(folderNameProblem('', [])).toBe('Type a name.');
    expect(folderNameProblem('.', [])).toBe('"." is not a folder name.');
    expect(folderNameProblem('..', [])).toBe('".." is not a folder name.');
    expect(folderNameProblem('a/b', [])).toBe('A name cannot contain "/".');
    expect(folderNameProblem('archive', [{ name: 'archive', size: 0, mtime: 0, dir: true }])).toBe(
      'A folder named "archive" is already here.',
    );
    expect(folderNameProblem('a.csv', [{ name: 'a.csv', size: 1, mtime: 0, dir: false }])).toBe(
      'A file named "a.csv" is already here.',
    );
    for (const ok of ['untitled folder', 'Příjem', '.hidden'])
      expect(folderNameProblem(ok, [])).toBeNull();
  });
});

describe('search', () => {
  it('highlights case-insensitive matches in a name', async () => {
    const { matchParts } = await import('../src/sftp/folders.js');
    expect(matchParts('old_inv_1042.pdf', 'INV_1042')).toEqual([
      { text: 'old_', hit: false },
      { text: 'inv_1042', hit: true },
      { text: '.pdf', hit: false },
    ]);
    expect(matchParts('a.pdf', '')).toEqual([{ text: 'a.pdf', hit: false }]);
  });

  it('extracts the folder from a match relative to a starting folder', async () => {
    const { folderOf } = await import('../src/sftp/folders.js');
    const m = (path: string) => ({
      name: path.split('/').pop()!,
      path,
      size: 0,
      mtime: 0,
      dir: false,
    });
    expect(folderOf(m('in/ap/x.pdf'), 'in/ap')).toBe('.');
    expect(folderOf(m('in/ap/archive/2026-12/x.pdf'), 'in/ap')).toBe('archive/2026-12');
    expect(folderOf(m('x.pdf'), '')).toBe('.');
    expect(folderOf(m('a/b/x.pdf'), '')).toBe('a/b');
  });

  it('counts items and formats delete messages and summaries', async () => {
    const { itemCount, deleteButtonLabel, countFacts } = await import('../src/sftp/folders.js');
    const c = { ok: true, files: 1284, folders: 12, bytes: 432_640_000, depth: 3, complete: true };
    expect(itemCount(c)).toBe(1296);
    expect(deleteButtonLabel(c)).toBe('Delete folder and 1,296 items');
    expect(deleteButtonLabel({ ok: true, files: 0, folders: 0, complete: true })).toBe(
      'Delete folder',
    );
    expect(deleteButtonLabel({ ...c, complete: false })).toBe(
      'Delete folder and at least 1,296 items',
    );
    expect(deleteButtonLabel({ ok: true, files: 1, folders: 0, complete: true })).toBe(
      'Delete folder and 1 item',
    );
    expect(countFacts(c)).toEqual({
      files: '1,284 (412.6 MB)',
      folders: '12, down to 3 levels deep',
    });
    expect(countFacts({ ...c, complete: false })).toEqual({
      files: 'at least 1,284 (412.6 MB)',
      folders: 'at least 12',
    });
    expect(countFacts({ ok: true, files: 0, folders: 0, complete: true })).toBeNull();
  });

  it('words the done note from what rmtree deleted, the folder itself taken off', async () => {
    const { deletedNote } = await import('../src/sftp/folders.js');
    expect(deletedNote('archive', 1)).toBe('Deleted archive');
    expect(deletedNote('archive', 2)).toBe('Deleted archive and 1 item');
    expect(deletedNote('archive', 1301)).toBe('Deleted archive and 1,300 items');
  });
});
