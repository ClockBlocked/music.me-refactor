/**
 * core/utils.js — Shared utilities
 * ---------------------------------------------------------------------------
 * Stateless helpers used across every layer of the application:
 *
 *   Utils    Formatting, escaping, ids, shuffling and async library helpers
 *   IdUtils  Normalisation and colour conversion helpers
 */

// ////////////////////////////////////////////////////////////////////////
// Utils
// ////////////////////////////////////////////////////////////////////////
class Utils {
  /** Turn a display name into a URL/file-safe slug. */
  static slug(name) {
    return name
      ? name
          .replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase()
          .trim() || "default"
      : "default";
  }

  /** Constrain `value` to the inclusive range [`min`, `max`]. */
  static clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /** Return a shuffled copy of `arr` (Fisher–Yates, non-mutating). */
  static shuffle(arr) {
    const shuffled = [...arr];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  /** Format seconds as `m:ss`. */
  static fmtTime(seconds) {
    if (!seconds || !isFinite(seconds)) return "0:00";
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${minutes}:${secs.toString().padStart(2, "0")}`;
  }

  /** Normalise any id-like value to a string. */
  static id(val) {
    return val == null ? "" : String(val);
  }

  /** Generate a unique, prefixed id. */
  static newId(prefix = "id") {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  }

  /** Escape a value for safe interpolation into HTML markup. */
  static esc(str = "") {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Smoothly swap an element's inner content:
   * fade/slide the old content out, replace it, then animate the new content in.
   * Falls back to an instant swap when reduced motion is requested.
   */
  static flowSwap(el, html, { outMs = 160, inMs = 380 } = {}) {
    if (!el) return;

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduceMotion) {
      el.innerHTML = html;
      return;
    }

    el.classList.remove("flow-in", "flow-in-active");
    el.classList.add("flow-out");

    setTimeout(() => {
      if (!el.isConnected) return;
      el.innerHTML = html;
      el.classList.remove("flow-out");
      el.classList.add("flow-in");
      requestAnimationFrame(() => {
        requestAnimationFrame(() => el.classList.add("flow-in-active"));
      });
      setTimeout(() => {
        el.classList.remove("flow-in", "flow-in-active");
      }, inMs);
    }, outMs);
  }

  /** Format a raw duration value from the library (number or string). */
  static fmtDuration(raw) {
    if (raw === null || raw === undefined || raw === "") return "";

    if (typeof raw === "string") {
      const text = raw.trim();
      if (!text) return "";
      if (text.includes(":") || /[a-zA-Z]/.test(text)) return text;
      const parsed = Number(text);
      if (!Number.isFinite(parsed)) return text;
      return Utils.fmtTime(parsed);
    }

    if (!Number.isFinite(raw) || raw <= 0) return String(raw);
    return Utils.fmtTime(raw);
  }

  /** Load an album and return its resolved song records. */
  static async albumQueue(artistId, albumId) {
    if (!window.MusicStore || !window.MusicStore.loadAlbum) return [];
    const album = await window.MusicStore.loadAlbum(artistId, albumId).catch(() => null);
    if (!album) return [];
    return (album.songs || [])
      .map((song) => window.MusicStore.songCache.get(String(song.id)))
      .filter(Boolean);
  }
}

// ////////////////////////////////////////////////////////////////////////
// IdUtils
// ////////////////////////////////////////////////////////////////////////
class IdUtils {
  /** Normalise an id to a string. */
  static norm(value) {
    return Utils.id(value);
  }

  /** Pick `count` random entries from `arr`. */
  static sample(arr, count) {
    return Utils.shuffle(arr).slice(0, count);
  }

  /** Convert an `h s l` string (or `{h,s,l}` object) into `{r,g,b}`. */
  static hslToRgb(hslString) {
    let h, s, l;

    if (typeof hslString === "string") {
      const parts = hslString.split(" ").map((part) => parseFloat(part));
      h = parts[0];
      s = parts[1];
      l = parts[2];
    } else if (hslString && typeof hslString === "object") {
      h = hslString.h;
      s = hslString.s;
      l = hslString.l;
    } else {
      return { r: 255, g: 107, b: 107 };
    }

    h = ((h % 360) + 360) % 360;
    s = s / 100;
    l = l / 100;

    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;

    let r, g, b;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];

    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255),
    };
  }
}
