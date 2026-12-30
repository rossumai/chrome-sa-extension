import { describe, it, expect } from 'vitest';
import { idFromUrl } from '../src/builder/ids.js';

describe('idFromUrl', () => {
  it('parses the trailing numeric id', () => {
    expect(idFromUrl('https://x/api/v1/queues/123')).toBe('123');
    expect(idFromUrl('https://x/api/v1/queues/123/')).toBe('123');
    expect(idFromUrl('https://x/api/v1/queues/123?foo=1')).toBe('123');
  });
  it('returns null for non-strings / no id', () => {
    expect(idFromUrl(null)).toBe(null);
    expect(idFromUrl('https://x/api/v1/queues/')).toBe(null);
    expect(idFromUrl(42)).toBe(null);
  });
});
