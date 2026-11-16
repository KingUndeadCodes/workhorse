/**
 * Reads a localStorage value that used to live under an older key (the app's earlier name). The first read copies it to the new
 * key and deletes the old one, so a returning user keeps their setting and the old key doesn't linger. Once every user has
 * loaded the app once, the legacy lookups that call this can be removed.
 */
export function readMigrated(key: string, legacyKey: string): string | null {
  try {
    const current = localStorage.getItem(key);
    if (current !== null) return current;
    const legacy = localStorage.getItem(legacyKey);
    if (legacy !== null) {
      localStorage.setItem(key, legacy);
      localStorage.removeItem(legacyKey);
    }
    return legacy;
  } catch {
    return null; // storage blocked: behave as if nothing was saved
  }
}
