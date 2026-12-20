/**
 * runtime.js — Application runtime services
 * ---------------------------------------------------------------------------
 * Persistent, framework-free services shared by every UI layer:
 *
 *   SyncController  Cross-tab synchronisation of theme, favourites and playlists
 *   Runtime         Keyboard shortcuts, user idle detection and service wiring
 *
 * The runtime never reaches into rendering; it talks through AppEvents, the
 * audio engine and UIManager's public methods only.
 */

const normalizeId = (value) => (value == null ? "" : String(value));

// ////////////////////////////////////////////////////////////////////////
// Cross-tab synchronisation
// ////////////////////////////////////////////////////////////////////////
/**
 * Broadcasts local theme / favourites / playlists changes to other tabs and
 * applies remote changes to the authoritative state. Remote events are tagged
 * `remote: true` so receivers never re-broadcast them (no feedback loops), and
 * playback is never started by a remote message.
 */
class SyncController {
  constructor(runtime, scope) {
    this.runtime = runtime;
    this.scope = scope;
    this.channel = new CrossTab("mybeats-sync-v1");
    this.applying = false;
    this.installed = false;
    this.broadcastFavorites = scope.debounce(() => {
      this.channel.send("favorites", this.runtime.snapshotFavorites());
    }, 80);
    this.broadcastPlaylists = scope.debounce(() => {
      this.channel.send("playlists", this.runtime.snapshotPlaylists());
    }, 80);
  }

  install() {
    if (this.installed) return this;
    this.installed = true;

    this.scope.on(Events.FAVORITE_CHANGE, (event) => {
      if (event.detail?.remote === true) return;
      this.broadcastFavorites();
    });
    this.scope.on(Events.PLAYLIST_CHANGE, (event) => {
      if (event.detail?.remote === true) return;
      this.broadcastPlaylists();
    });
    this.scope.on(Events.THEME_CHANGE, (event) => {
      if (event.detail?.remote === true || !event.detail?.theme) return;
      this.channel.send("theme", { theme: event.detail.theme });
    });

    this.scope.add(this.channel.subscribe((kind, payload, transport) => {
      this.apply(kind, payload, transport);
    }));
    this.scope.add(() => this.close());
    return this;
  }

  close() {
    this.broadcastFavorites.cancel();
    this.broadcastPlaylists.cancel();
    this.channel.close();
  }

  apply(kind, payload, transport) {
    if (this.applying) return;
    this.applying = true;
    try {
      if (kind === "favorites") this.applyFavorites(payload);
      else if (kind === "playlists") this.applyPlaylists(payload);
      else if (kind === "theme") this.applyTheme(payload);
    } catch (error) {
      console.error(`[sync] failed to apply "${kind}"`, error);
    } finally {
      this.applying = false;
    }
  }

  applyFavorites(payload) {
    const state = this.runtime.state;
    const keys = ["favoriteSongs", "favoriteArtists", "favoriteAlbums", "favoritePlaylists"];
    if (!payload || !keys.every((key) => Array.isArray(payload[key]))) return;
    for (const key of keys) state[key] = payload[key].slice();
    AppEvents.emit(Events.FAVORITE_CHANGE, {
      type: "all",
      id: null,
      active: null,
      remote: true,
    });
  }

  applyPlaylists(payload) {
    const state = this.runtime.state;
    if (!payload || !Array.isArray(payload.playlists)) return;
    const valid = payload.playlists.every((playlist) =>
      playlist && typeof playlist.id === "string" && typeof playlist.name === "string"
      && Array.isArray(playlist.songs)
    );
    if (!valid) return;
    state.playlists = payload.playlists.map((playlist) => ({
      ...playlist,
      description: typeof playlist.description === "string" ? playlist.description : "",
      tags: Array.isArray(playlist.tags) ? playlist.tags.slice() : [],
      songs: playlist.songs.map(normalizeId),
    }));
    AppEvents.emit(Events.PLAYLIST_CHANGE, {
      action: "sync",
      id: null,
      playlist: null,
      remote: true,
    });
  }

  applyTheme(payload) {
    const theme = payload?.theme;
    if (!theme || !Prefs.isValidTheme(theme)) return;
    if (Prefs.theme() === theme) return;
    Prefs.applyTheme(theme, { persist: true, remote: true });
  }
}

// ////////////////////////////////////////////////////////////////////////
// Runtime
// ////////////////////////////////////////////////////////////////////////
class Runtime {
  /** Single authoritative keyboard map. */
  static CHORDS = Object.freeze({ h: "home", l: "library", f: "favorites", p: "playlists" });
  static VOLUME_STEP = 0.05;
  static IDLE_TIMEOUT = 45000;

  constructor(opts = {}) {
    this.state = opts.state || window.state;
    this.audioPlayer = opts.audioPlayer || window.audioPlayer;
    this.scope = null;
    this.sync = null;
    this.idle = null;
    this.booted = false;
    this.chord = null;
    this.chordTimer = null;
  }

  get ui() {
    return window.uiManager || null;
  }

  snapshotFavorites() {
    const state = this.state;
    return {
      favoriteSongs: (state.favoriteSongs || []).slice(),
      favoriteArtists: (state.favoriteArtists || []).slice(),
      favoriteAlbums: (state.favoriteAlbums || []).slice(),
      favoritePlaylists: (state.favoritePlaylists || []).slice(),
    };
  }

  snapshotPlaylists() {
    return {
      playlists: (this.state.playlists || []).map((playlist) => ({
        ...playlist,
        tags: Array.isArray(playlist.tags) ? playlist.tags.slice() : [],
        songs: Array.isArray(playlist.songs) ? playlist.songs.slice() : [],
      })),
    };
  }

  /** Install runtime services once. Repeated calls are no-ops. */
  boot() {
    if (this.booted) return this;
    this.booted = true;
    this.scope = AppEvents.scope("runtime");

    this.sync = new SyncController(this, this.scope).install();
    this.scope.listen(window, "keydown", (event) => this.handleKey(event));

    this.idle = Gestures.idle(this.scope, {
      timeout: Runtime.IDLE_TIMEOUT,
      onIdle: (idleFor) => {
        document.documentElement.dataset.userIdle = "true";
        AppEvents.emit(Events.USER_IDLE, { idleFor: Math.round(idleFor) });
      },
      onActive: () => {
        delete document.documentElement.dataset.userIdle;
        AppEvents.emit(Events.USER_ACTIVE, { idleFor: 0 });
      },
    });

    window.MyBeats = window.MyBeats || {};
    window.MyBeats.diagnostics = AppEvents.diagnostics;
    return this;
  }

  /** Tear down every runtime resource; `boot()` can be called again. */
  destroy() {
    if (!this.booted) return this;
    this.chord = null;
    this.chordTimer = null;
    if (this.idle) this.idle.dispose();
    if (this.sync) this.sync.close();
    if (this.scope) this.scope.dispose();
    this.scope = null;
    this.sync = null;
    this.idle = null;
    delete document.documentElement.dataset.userIdle;
    this.booted = false;
    return this;
  }

  isEditable(target) {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
  }

  handleKey(event) {
    const ui = this.ui;
    const audio = ui?.audioPlayer || this.audioPlayer;
    const state = this.state;
    const target = event.target instanceof Element ? event.target : null;
    const key = event.key;
    const lower = typeof key === "string" ? key.toLowerCase() : "";
    const mod = event.ctrlKey || event.metaKey;
    const editable = this.isEditable(target);

    // Modifier shortcuts work everywhere, including inside text fields.
    if (mod && !event.altKey) {
      if (event.code === "KeyK" || lower === "k") {
        event.preventDefault();
        ui?.openSearch?.("shortcut");
      } else if (event.code === "KeyN" || lower === "n") {
        event.preventDefault();
        ui?.openPlayerDrawer?.();
      }
      return;
    }
    if (event.altKey) return;

    if (key === "Escape") {
      this.cancelChord();
      if (ui?.handleEscape?.()) event.preventDefault();
      return;
    }

    // Never steal typing or shortcuts meant for editable controls.
    if (editable) return;

    const interactive = target?.closest?.("button, a[href], [role='button'], [role='menuitem'], [role='textbox']");
    if (interactive && (key === " " || key === "Enter")) return;

    if (this.chord === "g") {
      this.cancelChord();
      const destination = Runtime.CHORDS[lower];
      if (destination && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (destination === "home") ui?.navigate?.("home");
        else ui?.navigate?.(destination);
        return;
      }
    }

    if (lower === "g" && !event.shiftKey && !mod) {
      this.chord = "g";
      this.chordTimer = this.scope.timeout(() => {
        this.chord = null;
        this.chordTimer = null;
      }, 900);
      return;
    }

    const plain = !event.shiftKey && !mod;
    let handled = true;
    const seekDelta = (delta) => {
      if (audio && typeof audio.seekBy === "function") audio.seekBy(delta);
    };
    const nudgeVolume = (delta) => {
      if (!audio || !state) return;
      const next = Math.min(1, Math.max(0, Math.round((state.volume + delta) * 100) / 100));
      audio.setVolume(next);
    };

    if (key === " ") {
      if (state?.isVideoOpen) ui?.videoController?.togglePlayback?.();
      else audio?.togglePlay();
    } else if (plain && lower === "k") {
      if (state?.isVideoOpen) ui?.videoController?.togglePlayback?.();
      else audio?.togglePlay();
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      const direction = key === "ArrowLeft" ? -1 : 1;
      if (event.shiftKey) seekDelta(direction * 10);
      else if (direction < 0) audio?.skipBack();
      else audio?.skipForward();
    } else if (plain && key === "ArrowUp") {
      nudgeVolume(Runtime.VOLUME_STEP);
    } else if (plain && key === "ArrowDown") {
      nudgeVolume(-Runtime.VOLUME_STEP);
    } else if (plain && lower === "m") {
      audio?.toggleMute();
    } else if (plain && lower === "s") {
      audio?.toggleShuffle();
    } else if (plain && lower === "r") {
      audio?.cycleRepeat();
    } else if (plain && lower === "l") {
      const song = state?.currentSong;
      if (song) window.favoritesPlaylists?.toggleSong(song);
    } else if (plain && lower === "q") {
      ui?.playerManager?.toggleQueue?.();
    } else if (plain && (lower === "n" || key === ".")) {
      audio?.skipForward();
    } else if (plain && (lower === "p" || key === ",")) {
      audio?.skipBack();
    } else if (plain && (lower === "j" || key === "[")) {
      seekDelta(-10);
    } else if (plain && key === "]") {
      seekDelta(10);
    } else if (key === "?" && !mod) {
      ui?.showShortcutsHelp?.();
    } else {
      handled = false;
    }

    if (handled) event.preventDefault();
  }

  cancelChord() {
    this.chord = null;
    if (this.chordTimer != null) this.scope?.clear(this.chordTimer);
    this.chordTimer = null;
  }
}

// ////////////////////////////////////////////////////////////////////////
// Public API
// ////////////////////////////////////////////////////////////////////////
window.MyBeats = window.MyBeats || {};

/** Create, remember and return the application runtime. */
window.MyBeats.createRuntime = function (opts) {
  const runtime = new Runtime(opts);
  window.MyBeats.runtime = runtime;
  return runtime;
};
