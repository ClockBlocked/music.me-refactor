/**
 * core/search.js — Search helpers
 * ---------------------------------------------------------------------------
 * Lightweight fuzzy matching plus persistence of the user's recent
 * search terms.
 */

class SearchUtils {
  static recentKey = StorageKeys.RECENT_SEARCHES;
  static maxRecent = 10;

  /** Case-insensitive substring match. */
  static fuzzy(text, query) {
    if (!text || !query) return false;
    return text.toLowerCase().includes(query.toLowerCase());
  }

  /** Most recent search terms, newest first. */
  static getRecent() {
    try {
      const raw = localStorage.getItem(this.recentKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  /** Record a search term, de-duplicating and capping the history. */
  static addRecent(query) {
    if (!query || query.trim() === "") return;

    const recent = this.getRecent();
    const clean = query.trim();
    const filtered = recent.filter((item) => item !== clean);
    filtered.unshift(clean);

    const trimmed = filtered.slice(0, this.maxRecent);
    try {
      localStorage.setItem(this.recentKey, JSON.stringify(trimmed));
    } catch {}
  }

  /** Forget the search history. */
  static clearRecent() {
    try {
      localStorage.removeItem(this.recentKey);
    } catch {}
  }
}
