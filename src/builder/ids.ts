// Trailing numeric id out of a Rossum hyperlinked URL ('.../queues/123' -> '123'). Moved here from
// the retired Galaxy app's graph module (2026-12-30), where the Builder borrowed it.
export function idFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const m = url.match(/\/(\d+)\/?(?:[?#].*)?$/);
  return m ? m[1] : null;
}
