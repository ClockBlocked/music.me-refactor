class Utils {
  static slug(name) {
    return name
      ? name
          .replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase()
          .trim() || "default"
      : "default";
  }

  static clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  static shuffle(arr) {
    const shuffled = [...arr];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  static fmtTime(seconds) {
    if (!seconds || !isFinite(seconds)) return "0:00";
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${minutes}:${secs.toString().padStart(2, "0")}`;
  }

  static id(val) {
    return val == null ? "" : String(val);
  }

  static newId(prefix = "id") {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  }

  static esc(str = "") {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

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

  static async albumQueue(artistId, albumId) {
    if (!window.MusicStore || !window.MusicStore.loadAlbum) return [];
    const album = await window.MusicStore.loadAlbum(artistId, albumId).catch(() => null);
    if (!album) return [];
    return (album.songs || [])
      .map((song) => window.MusicStore.songCache.get(String(song.id)))
      .filter(Boolean);
  }
}

class IdUtils {
  static norm(value) {
    return Utils.id(value);
  }

  static sample(arr, count) {
    return Utils.shuffle(arr).slice(0, count);
  }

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
