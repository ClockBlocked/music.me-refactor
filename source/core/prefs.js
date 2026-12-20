/**
 * core/prefs.js — User preferences
 * ---------------------------------------------------------------------------
 * Reads and writes the small preference document kept in localStorage and
 * owns the named theme catalogue.
 */

class Prefs {
  static KEY = StorageKeys.PREFS;
  static prefCache = null;

  /** Every theme the UI can switch to. */
  static THEMES = {
    dark: {
      label: "Dark",
      dark: true,
      preview: { bg: "53 59 69", card: "44 49 60", text: "171 178 191", accent: "198 120 221" },
    },
    onedark: {
      label: "One Dark",
      dark: true,
      preview: { bg: "41 48 60", card: "36 42 54", text: "176 186 202", accent: "170 126 218" },
    },
    mocha: {
      label: "Mocha",
      dark: true,
      preview: { bg: "58 58 61", card: "49 49 52", text: "188 188 191", accent: "168 142 200" },
    },
    tokoyonight: {
      label: "Tokoyo Night",
      dark: true,
      preview: { bg: "49 62 55", card: "42 53 46", text: "180 193 181", accent: "109 168 129" },
    },
    moon: {
      label: "Moon",
      dark: true,
      preview: { bg: "232 224 212", card: "226 218 206", text: "38 30 22", accent: "148 102 130" },
    },
    light: {
      label: "Light",
      dark: false,
      preview: { bg: "218 228 240", card: "212 222 235", text: "16 24 38", accent: "72 118 190" },
    },
    bloom: {
      label: "Bloom",
      dark: false,
      preview: { bg: "236 222 204", card: "230 215 196", text: "44 34 20", accent: "172 112 68" },
    },
  };

  static DEFAULT_THEME = "dark";
  static DEFAULT_LIGHT = "light";

  /** Read (and cache) the stored preference document. */
  static loadPrefs() {
    if (Prefs.prefCache) return Prefs.prefCache;
    try {
      const raw = localStorage.getItem(Prefs.KEY);
      Prefs.prefCache = raw ? JSON.parse(raw) : {};
    } catch {
      Prefs.prefCache = {};
    }
    return Prefs.prefCache;
  }

  /** Replace the stored preference document. */
  static savePrefs(prefs) {
    Prefs.prefCache = prefs;
    try {
      localStorage.setItem(Prefs.KEY, JSON.stringify(prefs));
    } catch {}
  }

  /** Read one preference, falling back when it is unset. */
  static get(key, fallback = null) {
    const prefs = Prefs.loadPrefs();
    return key in prefs ? prefs[key] : fallback;
  }

  /** Write one preference. */
  static set(key, value) {
    const prefs = Prefs.loadPrefs();
    prefs[key] = value;
    Prefs.savePrefs(prefs);
  }

  static isValidTheme(name) {
    return !!Prefs.THEMES[name];
  }

  static theme() {
    const saved = Prefs.get("theme", null);
    return Prefs.isValidTheme(saved) ? saved : Prefs.DEFAULT_THEME;
  }

  /** Theme catalogue as an array, convenient for pickers. */
  static listThemes() {
    return Object.entries(Prefs.THEMES).map(([key, config]) => ({ key, ...config }));
  }

  /**
   * Apply a theme to the document, persist it unless `persist` is false and
   * emit `themechange` exactly once. Remote (cross-tab) applications set
   * `remote: true` so the event is not broadcast again.
   */
  static applyTheme(name, { persist = true, remote = false } = {}) {
    if (!Prefs.isValidTheme(name)) name = Prefs.DEFAULT_THEME;
    const config = Prefs.THEMES[name];

    document.documentElement.setAttribute("data-theme", name);
    document.body.classList.toggle("dark", config.dark);
    document
      .querySelectorAll(".theme-toggle-btn")
      .forEach((button) => button.classList.toggle("dark", config.dark));

    if (persist) {
      Prefs.set("theme", name);
      if (config.dark) Prefs.set("lastDarkTheme", name);
      else Prefs.set("lastLightTheme", name);
      try {
        localStorage.setItem("theme", config.dark ? "dark" : "light");
      } catch {
        /* storage unavailable */
      }
    }

    AppEvents.emit(Events.THEME_CHANGE, { theme: name, dark: config.dark, remote });
    return { theme: name, dark: config.dark };
  }

  /** The next theme to use when the theme toggle is pressed. */
  static nextToggle() {
    const current = Prefs.theme();
    const config = Prefs.THEMES[current];

    if (config.dark) {
      const lastLight = Prefs.get("lastLightTheme", null);
      return Prefs.isValidTheme(lastLight) && !Prefs.THEMES[lastLight].dark
        ? lastLight
        : Prefs.DEFAULT_LIGHT;
    }

    const lastDark = Prefs.get("lastDarkTheme", null);
    return Prefs.isValidTheme(lastDark) && Prefs.THEMES[lastDark].dark
      ? lastDark
      : Prefs.DEFAULT_THEME;
  }

  /**
   * Apply the stored theme and accent on startup. When no theme preference
   * has been saved yet, a previously persisted inline `theme` key is honoured.
   */
  static init() {
    const savedTheme = Prefs.get("theme", null);
    let theme = Prefs.isValidTheme(savedTheme) ? savedTheme : null;
    if (!theme) {
      try {
        const inline = localStorage.getItem("theme");
        theme = Prefs.isValidTheme(inline) ? inline : Prefs.DEFAULT_THEME;
      } catch {
        theme = Prefs.DEFAULT_THEME;
      }
    }
    Prefs.applyTheme(theme, { persist: true });

    const savedAccent = Prefs.get("accent", "coral");
    document.documentElement.setAttribute("data-accent", savedAccent);
    Prefs.set("accent", savedAccent);
  }
}
