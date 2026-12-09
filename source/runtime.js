/**
 * runtime.js — Application runtime
 * ---------------------------------------------------------------------------
 * Small, framework-free controllers shared by the UI layers. Everything here
 * talks to the page through the event bus and the audio player rather than
 * reaching into UI classes directly.
 *
 *   Bus                  Window event bus (subscribe / publish)
 *   Clickables           Namespaced jQuery click binding
 *   FavoritesController  Toggle favourites and sync their icons
 *   QueueController      Ordered playback queue
 *   PlaylistController   Playlist CRUD, ordering and playback
 *   Runtime              Wires the controllers and global shortcuts
 */

(function (window, $) {
  "use strict";

  /** Normalise any id-like value to a string. */
  const normalizeId = (value) => (value == null ? "" : String(value));

  const NS = ".mbRuntime";

  // ////////////////////////////////////////////////////////////////////////
  // Bus
  // ////////////////////////////////////////////////////////////////////////
  const Bus = {
    listeners: new Map(),

    /** Subscribe to a window event; returns an unsubscribe function. */
    sub(event, fn) {
      if (typeof event !== "string" || typeof fn !== "function") return () => {};

      let handlers = this.listeners.get(event);
      if (!handlers) {
        handlers = new Set();
        this.listeners.set(event, handlers);
      }

      if (handlers.has(fn)) return () => {};

      window.addEventListener(event, fn);
      handlers.add(fn);
      return () => this.unsub(event, fn);
    },

    /** Remove a previously registered handler. */
    unsub(event, fn) {
      if (!event || typeof fn !== "function") return;

      const handlers = this.listeners.get(event);
      if (handlers) {
        handlers.delete(fn);
        if (!handlers.size) this.listeners.delete(event);
      }

      window.removeEventListener(event, fn);
    },

    /** Publish a window event with an optional detail payload. */
    pub(event, detail) {
      if (!event) return;
      window.dispatchEvent(new CustomEvent(event, { detail }));
    },
  };

  // ////////////////////////////////////////////////////////////////////////
  // Clickables
  // ////////////////////////////////////////////////////////////////////////
  const Clickables = {
    NS,

    /** Bind `handler`, replacing any previous binding for the same key. */
    on(el, event, key, handler) {
      if (!el) return;
      const $el = el instanceof $ ? el : $(el);
      const namespaced = `${event}.${key}${NS}`;
      $el.off(namespaced).on(namespaced, handler);
    },

    off(el, event, key) {
      if (!el) return;
      const $el = el instanceof $ ? el : $(el);
      $el.off(`${event}.${key}${NS}`);
    },

    offKey(el, key) {
      if (!el) return;
      const $el = el instanceof $ ? el : $(el);
      $el.off(`.${key}${NS}`);
    },

    /** Remove every namespaced binding from the document and window. */
    resetAll() {
      $(document).off(NS);
      $(window).off(NS);
    },
  };

  // ////////////////////////////////////////////////////////////////////////
  // FavoritesController
  // ////////////////////////////////////////////////////////////////////////
  class FavoritesController {
    constructor(store, state) {
      this.store = store || null;
      this.state = state || {};
    }

    /** Whether `id` is currently a favourite of `type`. */
    has(type, id) {
      if (!this.store) return false;
      const key = normalizeId(id);

      switch (type) {
        case "song":
          return this.store.isSong ? this.store.isSong(key) : false;
        case "artist":
          return this.store.isArtist ? this.store.isArtist(key) : false;
        case "album":
          return this.store.isAlbum ? this.store.isAlbum(key) : false;
        case "playlist":
          return this.store.isPlaylist ? this.store.isPlaylist(key) : false;
        default:
          return false;
      }
    }

    /** Toggle a favourite and broadcast the change. Returns success. */
    toggle(type, id) {
      if (!this.store) return false;
      const key = normalizeId(id);

      switch (type) {
        case "song": {
          const song = this.state && this.state.getSongById ? this.state.getSongById(key) : null;
          if (song) this.store.toggleSong(song);
          break;
        }
        case "artist":
          this.store.toggleArtist(key);
          break;
        case "album":
          this.store.toggleAlbum(key);
          break;
        case "playlist":
          this.store.togglePlaylist(key);
          break;
        default:
          return false;
      }

      Bus.pub(Events.FAVORITES_CHANGED, {
        type,
        id: key,
        active: this.has(type, key),
      });

      return true;
    }

    /** Reflect a favourite's state on every matching heart icon. */
    syncIcon(type, id, active) {
      const value = normalizeId(id);
      if (!value) return;

      const selector = `[data-favorite-${type}="${$.escapeSelector(value)}"]`;
      $(selector).each(function () {
        const $node = $(this);
        $node.toggleClass(StateClasses.FAVORITED, !!active);
        $node.toggleClass(StateClasses.IS_FAVORITE, !!active);
        $node.attr("aria-pressed", String(!!active));
      });
    }
  }

  // ////////////////////////////////////////////////////////////////////////
  // QueueController
  // ////////////////////////////////////////////////////////////////////////
  class QueueController {
    constructor(state, audioPlayer) {
      this.state = state || {};
      this.state.queue = Array.isArray(this.state.queue) ? this.state.queue : [];
      this.state.queueIndex = Number.isInteger(this.state.queueIndex)
        ? this.state.queueIndex
        : -1;
      this.audioPlayer = audioPlayer || { playSong() {} };
      this._persistTimer = null;
    }

    /** Debounced persistence through the state's own `persist()` hook. */
    _schedulePersist() {
      if (!this.state || typeof this.state.persist !== "function") return;

      clearTimeout(this._persistTimer);
      this._persistTimer = setTimeout(() => {
        this.state.persist();
      }, 50);
    }

    /** Insert `song` at `position`, or append it when no position is given. */
    add(song, position) {
      if (!song) return;

      if (position == null) this.state.queue.push(song);
      else this.state.queue.splice(position, 0, song);

      this._schedulePersist();
      Bus.pub(Events.QUEUE_CHANGED, { action: "add", song, position });
    }

    /** Remove and return the song at `index`. */
    remove(index) {
      if (index < 0 || index >= this.state.queue.length) return null;

      const removed = this.state.queue.splice(index, 1)[0];
      if (index < this.state.queueIndex) this.state.queueIndex--;

      this._schedulePersist();
      Bus.pub(Events.QUEUE_CHANGED, { action: "remove", index, song: removed });
      return removed;
    }

    /** Clear the queue, keeping the song that is currently playing. */
    clear() {
      const current = this.state.queue[this.state.queueIndex] || this.state.currentSong;
      this.state.queue = current ? [current] : [];
      this.state.queueIndex = current ? 0 : -1;

      this._schedulePersist();
      Bus.pub(Events.QUEUE_CHANGED, { action: "clear" });
    }

    /** The next song, honouring repeat-all; null at the end of the queue. */
    getNext() {
      const queue = this.state.queue;
      if (!queue.length) return null;

      const next = this.state.queueIndex + 1;
      if (next < queue.length) return queue[next];
      if (this.state.repeatMode === "all") return queue[0];
      return null;
    }

    /** Jump to a queue position and start playback. */
    jumpTo(index) {
      if (index < 0 || index >= this.state.queue.length) return;

      const song = this.state.queue[index];
      this.state.queueIndex = index;
      this.audioPlayer.playSong(song, this.state.queue, true, "queue");
      Bus.pub(Events.QUEUE_CHANGED, { action: "jump", index, song });
    }
  }

  // ////////////////////////////////////////////////////////////////////////
  // PlaylistController
  // ////////////////////////////////////////////////////////////////////////
  class PlaylistController {
    constructor(state, audioPlayer) {
      this.state = state || {};
      this.state.playlists = Array.isArray(this.state.playlists) ? this.state.playlists : [];
      this.audioPlayer = audioPlayer || { playSong() {} };
      this._persistTimer = null;
    }

    _schedulePersist() {
      if (!this.state || typeof this.state.persist !== "function") return;

      clearTimeout(this._persistTimer);
      this._persistTimer = setTimeout(() => {
        this.state.persist();
      }, 50);
    }

    /** Prefer the popup toast system, falling back to the state toast. */
    _toast(type, message) {
      if (window.popups && window.popups.toast) {
        window.popups.toast({ type, message });
      } else if (window.state && window.state.showToast) {
        window.state.showToast(message);
      }
    }

    /** Find a playlist by id. */
    get(id) {
      const targetId = normalizeId(id);
      return this.state.playlists.find(
        (playlist) => normalizeId(playlist.id) === targetId
      );
    }

    /** Create a playlist. Returns the new record, or null if unnamed. */
    create(opts = {}) {
      const name = (opts.name || "").trim();
      if (!name) {
        this._toast("warning", "Please enter a playlist name");
        return null;
      }

      const playlist = {
        id: `pl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        name,
        description: opts.description || "",
        tags: Array.isArray(opts.tags) ? opts.tags : [],
        songs: [],
        created: new Date().toISOString(),
      };

      this.state.playlists.push(playlist);
      this._schedulePersist();
      Bus.pub(Events.PLAYLISTS_CHANGED, { action: "create", playlist });
      this._toast("success", `Created "${playlist.name}"`);
      return playlist;
    }

    /** Rename a playlist. Returns success. */
    rename(id, name) {
      const playlist = this.get(id);
      const clean = (name || "").trim();
      if (!playlist || !clean) return false;

      playlist.name = clean;
      this._schedulePersist();
      Bus.pub(Events.PLAYLISTS_CHANGED, { action: "rename", id, name: clean });
      return true;
    }

    /** Delete a playlist. Returns success. */
    remove(id) {
      const playlist = this.get(id);
      if (!playlist) return false;

      const name = playlist.name;
      this.state.playlists = this.state.playlists.filter(
        (candidate) => normalizeId(candidate.id) !== normalizeId(id)
      );

      this._schedulePersist();
      Bus.pub(Events.PLAYLISTS_CHANGED, { action: "delete", id, name });
      this._toast("info", `Deleted "${name}"`);
      return true;
    }

    /** Append a song id, rejecting duplicates. Returns success. */
    addSong(id, song) {
      const playlist = this.get(id);
      if (!playlist || !song) return false;

      const songId = normalizeId(song.id);
      const exists = playlist.songs.some((sid) => normalizeId(sid) === songId);
      if (exists) {
        this._toast("warning", `"${song.title}" is already in "${playlist.name}"`);
        return false;
      }

      playlist.songs.push(songId);
      this._schedulePersist();
      Bus.pub(Events.PLAYLISTS_CHANGED, { action: "song:add", id, songId });
      this._toast("success", `Added "${song.title}" to "${playlist.name}"`);
      return true;
    }

    /** Remove a song id. Returns success. */
    removeSong(id, songId) {
      const playlist = this.get(id);
      if (!playlist) return false;

      const before = playlist.songs.length;
      playlist.songs = playlist.songs.filter(
        (sid) => normalizeId(sid) !== normalizeId(songId)
      );
      if (playlist.songs.length === before) return false;

      this._schedulePersist();
      Bus.pub(Events.PLAYLISTS_CHANGED, {
        action: "song:remove",
        id,
        songId: normalizeId(songId),
      });
      return true;
    }

    /** Replace the track order. Returns success. */
    reorder(id, newOrder) {
      const playlist = this.get(id);
      if (!playlist || !Array.isArray(newOrder)) return false;

      playlist.songs = newOrder.map(normalizeId);
      this._schedulePersist();
      Bus.pub(Events.PLAYLISTS_CHANGED, { action: "reorder", id });
      return true;
    }

    /** Resolve a playlist's song ids into song records. */
    buildQueue(id) {
      const playlist = this.get(id);
      if (!playlist) return [];

      return playlist.songs
        .map((songId) =>
          this.state.getSongById ? this.state.getSongById(songId) : null
        )
        .filter(Boolean);
    }

    /** Play a playlist, optionally shuffled. */
    play(id, opts = {}) {
      let queue = this.buildQueue(id);
      if (!queue.length) {
        this._toast("warning", "Playlist is empty");
        return;
      }

      if (opts.shuffle) queue = Utils.shuffle(queue);
      this.audioPlayer.playSong(queue[0], queue, true, "playlist");
      Bus.pub(Events.PLAYLISTS_CHANGED, { action: "play", id });
    }
  }

  // ////////////////////////////////////////////////////////////////////////
  // Runtime
  // ////////////////////////////////////////////////////////////////////////
  class Runtime {
    constructor(opts = {}) {
      this.state = opts.state || {};
      this.audioPlayer = opts.audioPlayer || { playSong() {} };
      this.clickables = Clickables;
      this.favorites = new FavoritesController(opts.favoritesStore, this.state);
      this.queue = new QueueController(this.state, this.audioPlayer);
      this.playlists = new PlaylistController(this.state, this.audioPlayer);

      this._booted = false;
      this._keyboardHandler = null;
      this._documentHandler = null;
      this._favoritesUnsub = null;
    }

    /** Attach global keyboard, document and favourites listeners. */
    boot() {
      if (this._booted) return this;
      this._booted = true;

      this._bindKeyboard();
      this._bindDocument();
      this._bindFavoritesSync();
      return this;
    }

    /** Re-attach the document listener after a DOM replacement. */
    reinit() {
      if (this._documentHandler) {
        $(document).off("click.runtimeDoc", this._documentHandler);
        this._documentHandler = null;
      }
      this._bindDocument();
      return this;
    }

    /** Remove every listener this runtime installed. */
    destroy() {
      if (this._keyboardHandler) {
        $(window).off("keydown.runtimeKey", this._keyboardHandler);
        this._keyboardHandler = null;
      }

      if (this._documentHandler) {
        $(document).off("click.runtimeDoc", this._documentHandler);
        this._documentHandler = null;
      }

      if (this._favoritesUnsub) {
        this._favoritesUnsub();
        this._favoritesUnsub = null;
      }

      Clickables.resetAll();
      this._booted = false;
      return this;
    }

    /** Ctrl/Cmd+K opens search; Ctrl/Cmd+N opens the player drawer. */
    _bindKeyboard() {
      if (this._keyboardHandler) return;

      this._keyboardHandler = (event) => {
        const target = event.target || null;
        const tag = ((target && target.tagName) || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || (target && target.isContentEditable)) {
          return;
        }

        const mod = event.ctrlKey || event.metaKey;
        if (!mod) return;

        if (event.code === "KeyK") {
          event.preventDefault();
          if (window.uiManager && window.uiManager.openSearch) window.uiManager.openSearch();
        } else if (event.code === "KeyN") {
          event.preventDefault();
          if (window.uiManager && window.uiManager.openPlayerDrawer) {
            window.uiManager.openPlayerDrawer();
          }
        }
      };

      $(window).on("keydown.runtimeKey", this._keyboardHandler);
    }

    /** Close open dropdowns when the user clicks outside them. */
    _bindDocument() {
      if (this._documentHandler) return;

      this._documentHandler = (event) => {
        const target = event.target || null;
        if (!target) return;

        const dropdowns = document.querySelectorAll('[data-popup="dropdown"]');
        for (let i = 0; i < dropdowns.length; i++) {
          const dropdown = dropdowns[i];
          if (dropdown === target || dropdown.contains(target)) continue;

          if (window.popups && window.popups.closeType) {
            window.popups.closeType("dropdown");
          }
          break;
        }
      };

      $(document).on("click.runtimeDoc", this._documentHandler);
    }

    /** Keep heart icons in sync with favourite changes from anywhere. */
    _bindFavoritesSync() {
      if (this._favoritesUnsub) return;

      this._favoritesUnsub = Bus.sub(Events.FAVORITES_CHANGED, (event) => {
        const detail = event && event.detail ? event.detail : event;
        const payload = detail && detail.detail ? detail.detail : detail;
        if (payload && payload.type && payload.id != null) {
          this.favorites.syncIcon(payload.type, payload.id, payload.active);
        }
      });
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
})(window, jQuery);
