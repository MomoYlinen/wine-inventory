// Offline cache: localStorage with JSON. Every access is guarded: private mode
// and a full quota must never break the app.
const APP = 'viinikellari:';
/** Bump the version when a cached shape changes; older entries are then ignored. */
export const CACHE_PREFIX = `${APP}v1:`;

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    // ignored: the cache is a convenience
  }
}

export function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export function remove(key: string): void {
  try {
    localStorage.removeItem(CACHE_PREFIX + key);
  } catch {
    // ignored
  }
}

/** Removes every key of the app (any version): the list, wine pages and the member. */
export function clearAll(): void {
  try {
    const mine: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null && k.startsWith(APP)) mine.push(k);
    }
    for (const k of mine) localStorage.removeItem(k);
  } catch {
    // ignored
  }
}
