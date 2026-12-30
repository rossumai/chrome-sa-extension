import { describe, it, expect } from 'vitest';
import { joinPath } from '../src/sftp/format.js';
import type { OpResult, SurveyRow } from '../src/sftp/api.js';
import {
  addAnswer,
  inside,
  markChanged,
  newSurvey,
  rollup,
  rollupChildren,
  type Survey,
} from '../src/sftp/survey.js';

function row(path: string, files: number, bytes: number): SurveyRow {
  return { path, files, bytes };
}

function answer(rows: SurveyRow[], extra: Partial<OpResult> = {}): OpResult {
  return { ok: true, rows, unreached: [], unreached_total: 0, ...extra };
}

function standard(extra: Partial<OpResult> = {}): Survey {
  const rows = [row('.', 2, 20), row('a', 3, 30), row('a/b', 4, 40), row('c', 0, 0)];
  return addAnswer(newSurvey(''), answer(rows, extra), 100, 1000);
}

describe('addAnswer', () => {
  it('stores the root row under the empty path and takes the frontier from unreached', () => {
    const s = addAnswer(
      newSurvey(''),
      answer([row('.', 1, 5), row('a', 2, 6)], { unreached: ['x', 'y/z'], unreached_total: 2 }),
      50,
      1000,
    );
    expect([...s.rows.keys()]).toEqual(['', 'a']);
    expect(s.frontier).toEqual(['x', 'y/z']);
    expect(s.finishedAt).toBeNull();
  });

  it('normalises the dot in the frontier and in skipped', () => {
    const s = addAnswer(
      newSurvey(''),
      answer([row('.', 1, 5)], { unreached: ['.'], unreached_total: 1, skipped: ['.', 'q'] }),
      1,
      1,
    );
    expect(s.frontier).toEqual(['']);
    expect(s.skipped).toEqual(['', 'q']);
  });

  it('sets finishedAt when nothing is left, and adds up calls and time', () => {
    const first = addAnswer(
      newSurvey(''),
      answer([row('.', 1, 5)], { unreached: ['a'], unreached_total: 1 }),
      40,
      1000,
    );
    expect(first.finishedAt).toBeNull();
    const second = addAnswer(first, answer([row('a', 1, 5)]), 60, 2000);
    expect(second.finishedAt).toBe(2000);
    expect(second.calls).toBe(2);
    expect(second.ms).toBe(100);
    expect(second.frontier).toEqual([]);
    expect(first.calls).toBe(1);
  });

  it('counts the unreached folders it was not told about', () => {
    const s = addAnswer(
      newSurvey(''),
      answer([row('.', 1, 5)], { unreached: ['a'], unreached_total: 2500 }),
      1,
      1,
    );
    expect(s.dropped).toBe(2499);
  });

  it('keeps an error and the rows already read', () => {
    const s = addAnswer(standard(), { ok: false, error: 'boom' }, 5, 3000);
    expect(s.error).toBe('boom');
    expect(s.rows.size).toBe(4);
  });
});

describe('rollup', () => {
  it('totals the whole tree', () => {
    const r = rollup(standard(), '');
    expect(r).toMatchObject({ files: 9, folders: 3, depth: 2, complete: true });
    expect(r?.bytes).toBe(90);
  });

  it('totals a folder below the root', () => {
    expect(rollup(standard(), 'a')).toMatchObject({ files: 7, folders: 1, depth: 1 });
  });

  it('is incomplete above a skipped folder only', () => {
    const s = standard({ skipped: ['a/b'] });
    expect(rollup(s, 'a')?.complete).toBe(false);
    expect(rollup(s, 'c')?.complete).toBe(true);
    expect(rollup(s, '')?.complete).toBe(false);
  });

  it('counts a frontier folder and marks it incomplete', () => {
    const s = standard({ unreached: ['a/b/c'], unreached_total: 1 });
    const r = rollup(s, 'a');
    expect(r?.folders).toBe(2);
    expect(r?.depth).toBe(2);
    expect(r?.complete).toBe(false);
  });

  it('is incomplete everywhere when unreached folders were dropped', () => {
    const s = standard({ unreached: ['z'], unreached_total: 5 });
    expect(rollup(s, 'c')?.complete).toBe(false);
  });

  it('answers an unread folder from the frontier or skipped as incomplete zeros', () => {
    const s = standard({ unreached: ['d'], unreached_total: 1, skipped: ['e'] });
    expect(rollup(s, 'd')).toMatchObject({ files: 0, folders: 0, complete: false });
    expect(rollup(s, 'e')).toMatchObject({ files: 0, complete: false });
  });

  it('is null for a path outside the root or never seen', () => {
    const s = addAnswer(newSurvey('a'), answer([row('a', 1, 1)]), 1, 1);
    expect(rollup(s, 'c')).toBeNull();
    expect(rollup(s, 'a/zzz')).toBeNull();
  });
});

describe('rollupChildren', () => {
  const tree = (root: string, prefix: string): Survey =>
    addAnswer(
      newSurvey(root),
      answer(
        [
          row(root || '.', 1, 1),
          row(prefix + 'a', 2, 20),
          row(prefix + 'a/x', 3, 30),
          row(prefix + 'a/x/y', 1, 5),
          row(prefix + 'ab', 4, 40),
          row(prefix + 'c', 0, 0),
        ],
        {
          unreached: [prefix + 'f', prefix + 'c/deep'],
          unreached_total: 2,
          skipped: [prefix + 's', prefix + 'a/bad'],
        },
      ),
      10,
      1000,
    );
  const names = ['a', 'ab', 'c', 'f', 's', 'missing'];

  it('equals rollup for each folder in the empty root, a skipped and a frontier one included', () => {
    const s = tree('', '');
    const got = rollupChildren(s, '', names);
    for (const name of names) expect(got.get(name) ?? null).toEqual(rollup(s, name));
    expect([...got.keys()].sort()).toEqual(['a', 'ab', 'c', 'f', 's']);
    expect(got.get('a')!.complete).toBe(false);
    expect(got.get('ab')!.complete).toBe(true);
  });

  it('equals rollup for each folder below a deeper folder', () => {
    const s = tree('top', 'top/');
    const got = rollupChildren(s, 'top', names);
    for (const name of names)
      expect(got.get(name) ?? null).toEqual(rollup(s, joinPath('top', name)));
    expect(got.get('a')!.folders).toBe(3);
  });

  it('is empty for a folder outside the root', () => {
    expect(rollupChildren(tree('top', 'top/'), 'other', names).size).toBe(0);
  });
});

describe('roots', () => {
  it('inside: the empty root holds everything, others hold themselves and below', () => {
    expect(inside('', 'x/y')).toBe(true);
    expect(inside('a', 'a')).toBe(true);
    expect(inside('a', 'a/b')).toBe(true);
    expect(inside('a', 'ab')).toBe(false);
  });

  it('markChanged marks a survey whose root contains the path, not a sibling', () => {
    const a = newSurvey('a');
    expect(markChanged(newSurvey(''), 'a/b/f.csv').changed).toBe(true);
    expect(markChanged(a, 'a/b/f.csv').changed).toBe(true);
    expect(markChanged(newSurvey('c'), 'a/b/f.csv').changed).toBe(false);
    expect(a.changed).toBe(false);
  });
});
