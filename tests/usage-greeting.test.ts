import { describe, it, expect } from 'vitest';
import { greetingFor } from '../src/usage/greeting.js';

const at = (h: number, m = 0) => new Date(2026, 11, 30, h, m);

describe('greetingFor (the local hour)', () => {
  it('says good morning from 05:00 to 11:59', () => {
    expect(greetingFor(at(5))).toBe('Good morning!');
    expect(greetingFor(at(11, 59))).toBe('Good morning!');
  });

  it('says good afternoon from 12:00 to 17:59', () => {
    expect(greetingFor(at(12))).toBe('Good afternoon!');
    expect(greetingFor(at(17, 59))).toBe('Good afternoon!');
  });

  it('says good evening from 18:00 to 04:59', () => {
    expect(greetingFor(at(18))).toBe('Good evening!');
    expect(greetingFor(at(0))).toBe('Good evening!');
    expect(greetingFor(at(4, 59))).toBe('Good evening!');
  });
});
