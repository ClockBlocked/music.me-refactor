(function (window, $) {
  "use strict";

  const normalizeId = (value) => (value == null ? "" : String(value));
  const NS = ".mbRuntime";

  const Bus = {
    listeners: new Map(),

    sub: (event, fn) => {
      if (typeof event !== "string" || typeof fn !== "function") return () => {};

      let handlers = Bus.listeners.get(event);

      if (!handlers) {
        handlers = new Set();
        Bus.listeners.set(event, handlers);
      }

      if (handlers.has(fn)) return () => {};

      window.addEventListener(event, fn);
      handlers.add(fn);

      return () => Bus.unsub(event, fn);
    },

    unsub: (event, fn) => {
      if (!event || typeof fn !== "function") return;

      const handlers = Bus.listeners.get(event);

      if (handlers) {
        handlers.delete(fn);
        if (!handlers.size) Bus.listeners.delete(event);
      }

      window.removeEventListener(event, fn);
    },

    pub: (event, detail) => {
      if (!event) return;

      window.dispatchEvent(new CustomEvent(event, { detail }));
    },
  };

  const Clickables = {
    NS,

    resolve: (el) => (el instanceof $ ? el : $(el)),

    name: (event, key) => `${event}.${key}${NS}`,

    on: (el, event, key, handler) => {
      if (!el) return;

      const namespaced = Clickables.name(event, key);
      Clickables.resolve(el).off(namespaced).on(namespaced, handler);
    },

    off: (el, event, key) => {
      if (!el) return;

      Clickables.resolve(el).off(Clickables.name(event, key));
    },

    offKey: (el, key) => {
      if (!el) return;

      Clickables.resolve(el).off(`.${key}${NS}`);
    },

    resetAll: () => {
      $(document).off(NS);
      $(window).off(NS);
    },
  };

  class FavoritesController {
    constructor(store, state) {
      this.store = store || null;
      this.state = state || {};
    }

    lookup = {
      song: "isSong",
      artist: "isArtist",
      album: "isAlbum",
      playlist: "isPlaylist",
    };

    favorites = {
      has: (type, id) => {
        if (!Object.hasOwn(this.lookup, type)) return false;

        const check = this.store?.[this.lookup[type]];

        if (typeof check !== "function") return false;

        return check.call(this.store, normalizeId(id));
      },

      toggle: (type, id) => {
        if (!this.store || !Object.hasOwn(this.lookup, type)) return false;

        const key = normalizeId(id);
        const toggles = {
          song: () => {
            const song = this.state?.getSongById?.(key) || null;
            if (song) this.store.toggleSong(song);
          },
          artist: () => this.store.toggleArtist(key),
          album: () => this.store.toggleAlbum(key),
          playlist: () => this.store.togglePlaylist(key),
        };

        toggles[type]();

        Bus.pub(Events.FAVORITES_CHANGED, {
          type,
          id: key,
          active: this.favorites.has(type, key),
        });

        return true;
      },

      syncIcon: (type, id, active) => {
        const value = normalizeId(id);
        if (!value) return;

        const selector = `[data-favorite-${type}="${$.escapeSelector(value)}"]`;

        $(selector).each(function () {
          const $node = $(this);

          $node.toggleClass(StateClasses.FAVORITED, !!active);
          $node.toggleClass(StateClasses.IS_FAVORITE, !!active);
          $node.attr("aria-pressed", String(!!active));
        });
      },
    };

    has(type, id) { return this.favorites.has(type, id); }
    toggle(type, id) { return this.favorites.toggle(type, id); }
    syncIcon(type, id, active) { return this.favorites.syncIcon(type, id, active); }
  }

  class QueueController {
    constructor(state, audioPlayer) {
      this.state = state || {};
      this.state.queue = Array.isArray(this.state.queue) ? this.state.queue : [];
      this.state.queueIndex = Number.isInteger(this.state.queueIndex)
        ? this.state.queueIndex
        : -1;
      this.audioPlayer = audioPlayer || { playSong() {} };
    }

    timers = {
      persist: null,

      schedule: () => {
        if (typeof this.state?.persist !== "function") return;

        clearTimeout(this.timers.persist);
        this.timers.persist = setTimeout(() => {
          this.state.persist();
        }, 50);
      },
    };

    queue = {
      add: (song, position) => {
        if (!song) return;

        if (position == null) {
          this.state.queue.push(song);
        } else {
          this.state.queue.splice(position, 0, song);
        }

        this.timers.schedule();
        Bus.pub(Events.QUEUE_CHANGED, { action: "add", song, position });
      },

      remove: (index) => {
        if (index < 0 || index >= this.state.queue.length) return null;

        const [removed] = this.state.queue.splice(index, 1);
        if (index < this.state.queueIndex) this.state.queueIndex--;

        this.timers.schedule();
        Bus.pub(Events.QUEUE_CHANGED, { action: "remove", index, song: removed });

        return removed;
      },

      clear: () => {
        const current = this.state.queue[this.state.queueIndex] || this.state.currentSong;

        this.state.queue = current ? [current] : [];
        this.state.queueIndex = current ? 0 : -1;

        this.timers.schedule();
        Bus.pub(Events.QUEUE_CHANGED, { action: "clear" });
      },

      next: () => {
        const queue = this.state.queue;
        if (!queue.length) return null;

        const next = this.state.queueIndex + 1;

        if (next < queue.length) return queue[next];
        if (this.state.repeatMode === "all") return queue[0];

        return null;
      },

      jump: (index) => {
        if (index < 0 || index >= this.state.queue.length) return;

        const song = this.state.queue[index];
        this.state.queueIndex = index;
        this.audioPlayer.playSong(song, this.state.queue, true, "queue");
        Bus.pub(Events.QUEUE_CHANGED, { action: "jump", index, song });
      },
    };

    add(song, position) { return this.queue.add(song, position); }
    remove(index) { return this.queue.remove(index); }
    clear() { return this.queue.clear(); }
    getNext() { return this.queue.next(); }
    jumpTo(index) { return this.queue.jump(index); }
  }

  class PlaylistController {
    constructor(state, audioPlayer) {
      this.state = state || {};
      this.state.playlists = Array.isArray(this.state.playlists) ? this.state.playlists : [];
      this.audioPlayer = audioPlayer || { playSong() {} };
    }

    timers = {
      persist: null,

      schedule: () => {
        if (typeof this.state?.persist !== "function") return;

        clearTimeout(this.timers.persist);
        this.timers.persist = setTimeout(() => {
          this.state.persist();
        }, 50);
      },
    };

    notify = {
      toast: (type, message) => {
        window.popups?.toast({ type, message });
      },
    };

    find = {
      byId: (id) => {
        const target = normalizeId(id);

        return this.state.playlists.find(
          (playlist) => normalizeId(playlist.id) === target
        );
      },

      songs: (id) => {
        const playlist = this.find.byId(id);
        if (!playlist) return [];

        return playlist.songs
          .map((songId) => this.state.getSongById?.(songId) || null)
          .filter(Boolean);
      },
    };

    items = {
      create: (options = {}) => {
        const name = (options.name || "").trim();

        if (!name) {
          this.notify.toast("warning", "Please enter a playlist name");
          return null;
        }

        const playlist = {
          id: `pl_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          name,
          description: options.description || "",
          tags: Array.isArray(options.tags) ? options.tags : [],
          songs: [],
          created: new Date().toISOString(),
        };

        this.state.playlists.push(playlist);
        this.timers.schedule();
        Bus.pub(Events.PLAYLISTS_CHANGED, { action: "create", playlist });
        this.notify.toast("success", `Created "${playlist.name}"`);

        return playlist;
      },

      rename: (id, name) => {
        const playlist = this.find.byId(id);
        const clean = (name || "").trim();

        if (!playlist || !clean) return false;

        playlist.name = clean;
        this.timers.schedule();
        Bus.pub(Events.PLAYLISTS_CHANGED, { action: "rename", id, name: clean });

        return true;
      },

      remove: (id) => {
        const playlist = this.find.byId(id);
        if (!playlist) return false;

        const name = playlist.name;

        this.state.playlists = this.state.playlists.filter(
          (candidate) => normalizeId(candidate.id) !== normalizeId(id)
        );

        this.timers.schedule();
        Bus.pub(Events.PLAYLISTS_CHANGED, { action: "delete", id, name });
        this.notify.toast("info", `Deleted "${name}"`);

        return true;
      },

      addSong: (id, song) => {
        const playlist = this.find.byId(id);
        if (!playlist || !song) return false;

        const songId = normalizeId(song.id);
        const exists = playlist.songs.some((sid) => normalizeId(sid) === songId);

        if (exists) {
          this.notify.toast("warning", `"${song.title}" is already in "${playlist.name}"`);
          return false;
        }

        playlist.songs.push(songId);
        this.timers.schedule();
        Bus.pub(Events.PLAYLISTS_CHANGED, { action: "song:add", id, songId });
        this.notify.toast("success", `Added "${song.title}" to "${playlist.name}"`);

        return true;
      },

      removeSong: (id, songId) => {
        const playlist = this.find.byId(id);
        if (!playlist) return false;

        const before = playlist.songs.length;

        playlist.songs = playlist.songs.filter(
          (sid) => normalizeId(sid) !== normalizeId(songId)
        );

        if (playlist.songs.length === before) return false;

        this.timers.schedule();
        Bus.pub(Events.PLAYLISTS_CHANGED, {
          action: "song:remove",
          id,
          songId: normalizeId(songId),
        });

        return true;
      },

      reorder: (id, order) => {
        const playlist = this.find.byId(id);

        if (!playlist || !Array.isArray(order)) return false;

        playlist.songs = order.map(normalizeId);
        this.timers.schedule();
        Bus.pub(Events.PLAYLISTS_CHANGED, { action: "reorder", id });

        return true;
      },

      play: (id, options = {}) => {
        let queue = this.find.songs(id);

        if (!queue.length) {
          this.notify.toast("warning", "Playlist is empty");
          return;
        }

        if (options.shuffle) queue = Utils.shuffle(queue);

        this.audioPlayer.playSong(queue[0], queue, true, "playlist");
        Bus.pub(Events.PLAYLISTS_CHANGED, { action: "play", id });
      },
    };

    get(id) { return this.find.byId(id); }
    create(options) { return this.items.create(options); }
    rename(id, name) { return this.items.rename(id, name); }
    remove(id) { return this.items.remove(id); }
    addSong(id, song) { return this.items.addSong(id, song); }
    removeSong(id, songId) { return this.items.removeSong(id, songId); }
    reorder(id, order) { return this.items.reorder(id, order); }
    buildQueue(id) { return this.find.songs(id); }
    play(id, options) { return this.items.play(id, options); }
  }

  class Runtime {
    constructor(options = {}) {
      this.state = options.state || {};
      this.audioPlayer = options.audioPlayer || { playSong() {} };
      this.clickables = Clickables;
      this.favorites = new FavoritesController(options.favoritesStore, this.state);
      this.queue = new QueueController(this.state, this.audioPlayer);
      this.playlists = new PlaylistController(this.state, this.audioPlayer);
    }

    status = {
      booted: false,
      keyboard: null,
      document: null,
      unsubscribe: null,
    };

    bindings = {
      keyboard: () => {
        if (this.status.keyboard) return;

        this.status.keyboard = (event) => {
          const target = event.target || null;
          const tag = (target?.tagName || "").toUpperCase();
          const editing = tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable;

          if (editing || !(event.ctrlKey || event.metaKey)) return;

          if (event.code === "KeyK") {
            event.preventDefault();
            window.uiManager?.openSearch?.();
          }

          if (event.code === "KeyN") {
            event.preventDefault();
            window.uiManager?.openPlayerDrawer?.();
          }
        };

        $(window).on("keydown.runtimeKey", this.status.keyboard);
      },

      document: () => {
        if (this.status.document) return;

        this.status.document = (event) => {
          const target = event.target || null;
          if (!target) return;

          const dropdowns = Array.from(
            document.querySelectorAll('[data-popup="dropdown"]')
          );
          const outside = dropdowns.find(
            (dropdown) => dropdown !== target && !dropdown.contains(target)
          );

          if (outside) window.popups?.closeType("dropdown");
        };

        $(document).on("click.runtimeDoc", this.status.document);
      },

      favorites: () => {
        if (this.status.unsubscribe) return;

        this.status.unsubscribe = Bus.sub(Events.FAVORITES_CHANGED, (event) => {
          const detail = event?.detail || event;
          const payload = detail?.detail || detail;
          if (!payload?.type || payload.id == null) return;

          this.favorites.syncIcon(payload.type, payload.id, payload.active);
        });
      },
    };

    lifecycle = {
      boot: () => {
        if (this.status.booted) return this;

        this.status.booted = true;
        this.bindings.keyboard();
        this.bindings.document();
        this.bindings.favorites();

        return this;
      },

      reinit: () => {
        if (this.status.document) {
          $(document).off("click.runtimeDoc", this.status.document);
          this.status.document = null;
        }

        this.bindings.document();

        return this;
      },

      destroy: () => {
        if (this.status.keyboard) {
          $(window).off("keydown.runtimeKey", this.status.keyboard);
          this.status.keyboard = null;
        }

        if (this.status.document) {
          $(document).off("click.runtimeDoc", this.status.document);
          this.status.document = null;
        }

        if (this.status.unsubscribe) {
          this.status.unsubscribe();
          this.status.unsubscribe = null;
        }

        Clickables.resetAll();
        this.status.booted = false;

        return this;
      },
    };

    boot() { return this.lifecycle.boot(); }
    reinit() { return this.lifecycle.reinit(); }
    destroy() { return this.lifecycle.destroy(); }
  }

  window.MyBeats = {
    createRuntime: (options) => new Runtime(options),
  };
})(window, jQuery);
