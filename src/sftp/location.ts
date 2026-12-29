// The server and folder this Console tab has open, so a page refresh reopens them. Kept in
// THIS tab's sessionStorage only, never chrome.storage.local: a folder path is the customer's
// data, and it should not outlive the tab.
const KEY = 'sftpLocation';

export type Location = { hookId: number; dir: string };

export function readLocation(): Location | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return v && typeof v.hookId === 'number' && typeof v.dir === 'string' ? v : null;
  } catch {
    return null;
  }
}

// Best effort: a storage hiccup must never break browsing.
export function writeLocation(loc: Location | null): void {
  try {
    if (loc) sessionStorage.setItem(KEY, JSON.stringify(loc));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
