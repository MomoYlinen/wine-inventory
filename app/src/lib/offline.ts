// Offline cache: localStorage with JSON. Every access is guarded: private mode
// and a full quota must never break the app.
const PREFIX = 'viinikellari:';

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // ignored: the cache is a convenience
  }
}

export function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}
