import { Service } from '@angular/core';

/**
 * The browser's `localStorage`, behind one guard. Storage can be missing, full or blocked (a
 * private window), so a read that fails answers `null` and a write or remove that fails does
 * nothing: a caller that can do without remembering never has to handle it. Strings only; what
 * they hold, and how it is named and checked, is the caller's concern.
 */
@Service()
export class LocalStorageService {
  getItem(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  setItem(key: string, value: string): void {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Not remembering is acceptable; breaking the caller over it is not.
    }
  }

  removeItem(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing was stored that could be removed.
    }
  }
}
