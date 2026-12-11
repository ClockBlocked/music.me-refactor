class PlayerState {
  currentSong = null;
  queue = [];
  queueIndex = -1;
  isPlaying = false;
  currentTime = 0;
  duration = 0;
  volume = Config.VOLUME.default;
  isMuted = false;
  playbackRate = 1;
  repeatMode = "off";
  isShuffled = false;
  recentlyPlayed = [];
  isDrawerOpen = false;
  isQueueOpen = false;
  isLyricsOpen = false;
  isVideoOpen = false;
  videoInfo = null;
  sleepTimerEndsAt = null;
  sleepTimerId = null;
  sleepTimerTrackEnd = false;
  audioError = null;
  pendingDeepLinkSong = null;

  favoriteSongs = [];
  favoriteArtists = [];
  favoriteAlbums = [];
  favoritePlaylists = [];

  playlists = [];
  enrichedLibrary = [];

  favoritesTab = "songs";
  selectedPlaylistName = null;
  selectedPlaylistId = null;
  isCreatingPlaylist = false;
  editingPlaylistId = null;

  artistId = null;
  selectedAlbumId = null;
  artistPageName = null;
  selectedAlbumName = null;

  currentPage = "home";
  isSearchOpen = false;
  searchQuery = "";
  is404 = false;

  persistHandler = null;
  playCounts = new Map();
  recentCache = [];
  originalQueue = null;
  lastVolume = 1;

  library = {
    song: (id) => {
      if (!window.MusicStore) return null;
      return window.MusicStore.songCache.get(String(id)) || null;
    },

    artist: (id) => {
      if (!window.MusicStore) return null;
      const key = String(id);
      return (
        window.MusicStore.artists[key] ||
        window.MusicStore.indexById?.get(key) ||
        null
      );
    },

    album: (id) => {
      if (!window.MusicStore) return null;
      return window.MusicStore.albumCache.get(String(id)) || null;
    },

    songs: () => {
      if (!window.MusicStore) return [];
      return Array.from(window.MusicStore.songCache.values());
    },
  };

  counts = {
    get: (songId) => this.playCounts.get(String(songId)) || 0,

    mostPlayed: (limit = 10) => {
      const entries = [...this.playCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit);
      return entries.map(([id]) => this.library.song(id)).filter(Boolean);
    },
  };

  getSongById(id) {
    return this.library.song(id);
  }

  getArtistById(id) {
    return this.library.artist(id);
  }

  getAlbumById(id) {
    return this.library.album(id);
  }

  getAllSongs() {
    return this.library.songs();
  }

  getPlayCount(songId) {
    return this.counts.get(songId);
  }

  getMostPlayed(limit) {
    return this.counts.mostPlayed(limit);
  }

  buildPlaylistQueue(playlistId) {
    const playlist = this.playlists.find(
      (item) => String(item.id) === String(playlistId),
    );
    if (!playlist) return [];

    return playlist.songs.map((id) => this.library.song(id)).filter(Boolean);
  }

  formatTime(seconds) {
    return Utils.fmtTime(seconds);
  }

  persist() {
    if (this.persistHandler) this.persistHandler.save();
  }

  showToast(message, type = "info", duration) {
    window.popups?.toast({ message, type, duration });
  }

  modalOpen(content) {
    window.popups?.modal({ content, closable: true, autoClose: false });
  }

  modalClose() {
    window.popups?.closeType("modal");
  }
}

class AudioEngine {
  events = {
    map: {},

    on: (event, callback) => {
      if (!this.events.map[event]) this.events.map[event] = [];
      this.events.map[event].push(callback);
    },

    off: (event, callback) => {
      if (!this.events.map[event]) return;
      this.events.map[event] = this.events.map[event].filter(
        (fn) => fn !== callback,
      );
    },

    emit: (event, data) => {
      (this.events.map[event] || []).forEach((callback) => callback(data));
    },
  };

  media = {
    manager: null,

    update: (song) => {
      this.media.manager?.updateMetadata(song);
    },
  };

  source = {
    candidates: [],
    index: 0,
    autoplayPending: false,

    resolve: (song) => {
      const sources = Array.isArray(song?.sources) ? song.sources : [];
      return sources.map((entry) => entry && entry.src).filter(Boolean);
    },
  };

  queue = {
    set: (song, queue) => {
      if (queue && queue.length) {
        this.state.queue = queue;
        this.state.queueIndex = queue.findIndex(
          (item) => String(item.id) === String(song.id),
        );

        if (this.state.queueIndex === -1) this.state.queueIndex = 0;
        return;
      }

      this.state.queue = [song];
      this.state.queueIndex = 0;
    },
  };

  activity = {
    recently: (song) => {
      const id = song.id;
      const existing = this.state.recentlyPlayed.find(
        (item) => String(item.id) === String(id),
      );

      if (existing) {
        this.state.recentlyPlayed.splice(
          this.state.recentlyPlayed.indexOf(existing),
          1,
        );
      }

      this.state.recentlyPlayed.unshift(song);

      if (this.state.recentlyPlayed.length > Config.QUEUE.recentMax) {
        this.state.recentlyPlayed.length = Config.QUEUE.recentMax;
      }

      window.dispatchEvent(
        new CustomEvent(Events.RECENTLY_PLAYED, { detail: { song } }),
      );
    },

    count: (songId) => {
      const id = String(songId);
      this.state.playCounts.set(id, (this.state.playCounts.get(id) || 0) + 1);
      window.dispatchEvent(new CustomEvent(Events.PLAY_COUNTS_CHANGED));
    },
  };

  constructor(state) {
    this.state = state;
    this.audio =
      document.getElementById(ElementIds.AUDIO) ||
      document.querySelector("audio") ||
      new Audio();

    this.audio.preload = "metadata";
    this.audio.volume = state.volume;
    this.audio.playbackRate = state.playbackRate;

    if (!this.state.playCounts) this.state.playCounts = new Map();
    if (!this.state.originalQueue) this.state.originalQueue = null;

    this.init();
  }

  init() {
    this.audio.addEventListener("loadstart", () => {
      this.state.duration = 0;
      this.state.currentTime = 0;
    });

    this.audio.addEventListener("play", () => {
      this.state.isPlaying = true;
      this.source.autoplayPending = false;
      this.emit("play");
    });

    this.audio.addEventListener("pause", () => {
      this.state.isPlaying = false;
      this.emit("pause");
    });

    this.audio.addEventListener("ended", () => {
      this.emit("ended");
      this.handleEnded();
    });

    this.audio.addEventListener("timeupdate", () => {
      this.state.currentTime = this.audio.currentTime;
      this.emit("timeupdate");
    });

    this.audio.addEventListener("loadedmetadata", () => {
      this.state.duration = this.audio.duration;
      this.emit("loadedmetadata");
    });

    this.audio.addEventListener("error", () => {
      if (this.source.index < this.source.candidates.length - 1) {
        this.source.index++;
        this.audio.src = this.source.candidates[this.source.index];
        this.audio.load();
        if (this.source.autoplayPending) this.audio.play().catch(() => {});
        return;
      }

      this.source.autoplayPending = false;
      this.state.audioError = this.state.currentSong
        ? this.state.currentSong.id
        : null;
      this.emit("error");
    });

    this.audio.addEventListener("ratechange", () => {
      this.state.playbackRate = this.audio.playbackRate;
      this.emit("ratechange");
    });
  }

  on(event, callback) {
    return this.events.on(event, callback);
  }

  off(event, callback) {
    return this.events.off(event, callback);
  }

  emit(event, data) {
    return this.events.emit(event, data);
  }

  setMediaSessionManager(manager) {
    this.media.manager = manager;
  }

  playSong(song, queue = null, autoplay = true, source = null) {
    if (!song) return;

    this.queue.set(song, queue);

    this.state.currentSong = song;
    this.state.audioError = null;
    this.state.duration = 0;

    this.source.candidates = this.source.resolve(song);

    if (!this.source.candidates.length) {
      console.error("Cannot play song: no sources available.");
      this.state.audioError = song.id || null;
      this.emit("error");
      return;
    }

    this.source.index = 0;
    this.source.autoplayPending = !!autoplay;

    this.audio.src = this.source.candidates[0];
    this.audio.load();

    if (autoplay) {
      this.audio.play().catch((err) => console.warn("Playback failed:", err));
    }

    this.activity.recently(song);
    this.activity.count(song.id);

    const enriched = this.state.getSongById(song.id) || song;
    this.media.update(enriched);
    this.emit("songchange", { song, source });

    if (this.state.isDrawerOpen) window.uiManager?.updateFullPlayer();
  }

  togglePlay() {
    if (!this.state.currentSong) return;

    if (this.state.isVideoOpen) {
      window.uiManager?.videoController?.toggleVideoPlayback?.();
      return;
    }

    if (this.audio.paused) this.audio.play().catch(() => {});
    else this.audio.pause();
  }

  skipForward() {
    if (!this.state.queue.length) return;

    let nextIndex = this.state.queueIndex + 1;

    if (nextIndex >= this.state.queue.length) {
      if (this.state.repeatMode === "all") nextIndex = 0;
      else return;
    }

    this.state.queueIndex = nextIndex;
    this.playSong(this.state.queue[nextIndex], this.state.queue);
  }

  skipBack() {
    if (!this.state.queue.length) return;

    let prevIndex = this.state.queueIndex - 1;

    if (prevIndex < 0) {
      if (this.state.repeatMode === "all") {
        prevIndex = this.state.queue.length - 1;
      } else {
        prevIndex = 0;
      }
    }

    this.state.queueIndex = prevIndex;
    this.playSong(this.state.queue[prevIndex], this.state.queue);
  }

  setVolume(vol) {
    this.state.volume = Utils.clamp(vol, 0, 1);
    this.audio.volume = this.state.volume;
    this.state.isMuted = this.state.volume === 0;
    this.emit("volumechange");
  }

  toggleMute() {
    if (!this.state.isMuted) {
      this.state.lastVolume =
        this.state.volume > 0 ? this.state.volume : this.state.lastVolume || 1;
      this.state.isMuted = true;
      this.audio.volume = 0;
    } else {
      this.state.isMuted = false;
      this.audio.volume = this.state.lastVolume || this.state.volume || 1;
      this.state.volume = this.audio.volume;
    }

    this.emit("volumechange");
  }

  toggleShuffle() {
    this.state.isShuffled = !this.state.isShuffled;

    if (this.state.isShuffled) {
      if (!this.state.originalQueue) {
        this.state.originalQueue = [...this.state.queue];
      }

      const current = this.state.queue[this.state.queueIndex];
      const rest = this.state.queue.filter(
        (_, i) => i !== this.state.queueIndex,
      );
      const shuffledRest = Utils.shuffle(rest);

      this.state.queue = [current, ...shuffledRest];
      this.state.queueIndex = 0;
    } else {
      if (this.state.originalQueue) {
        const currentSong = this.state.currentSong;
        this.state.queue = [...this.state.originalQueue];
        this.state.queueIndex = this.state.queue.findIndex(
          (s) => s.id === currentSong?.id,
        );
        this.state.originalQueue = null;
      }
    }

    this.emit("shufflechange");
    window.uiManager?.updateFullPlayer?.();
    window.appShell?.syncRailPlayer?.();
  }

  cycleRepeat() {
    const modes = ["off", "all", "one"];
    const idx = modes.indexOf(this.state.repeatMode);
    this.state.repeatMode = modes[(idx + 1) % modes.length];
    this.emit("repeatchange");
    this.audio.loop = this.state.repeatMode === "one";
  }

  handleEnded() {
    if (this.state.repeatMode === "one") {
      this.audio.currentTime = 0;
      this.audio.play().catch(() => {});
      return;
    }

    if (this.state.queueIndex < this.state.queue.length - 1) {
      this.skipForward();
    } else if (this.state.repeatMode === "all") {
      this.state.queueIndex = 0;
      this.playSong(this.state.queue[0], this.state.queue);
    } else {
      this.state.isPlaying = false;
      this.emit("queueend");
    }
  }

  async restorePlaybackState(song, queue, time, wasPlaying) {
    if (!song) return;

    let hydrated = window.MusicStore?.songCache?.get(String(song.id)) || null;

    if (!hydrated && song.artistId && song.albumId) {
      await window.MusicStore.loadAlbum(song.artistId, song.albumId).catch(
        () => null,
      );
      hydrated = window.MusicStore?.songCache?.get(String(song.id)) || null;
    }

    const record = hydrated || song;

    this.source.candidates = this.source.resolve(record);
    this.source.index = 0;

    this.state.currentSong = record;
    this.state.queue = queue || [record];
    this.state.queueIndex = (this.state.queue || []).findIndex(
      (item) => String(item.id) === String(record.id),
    );

    if (this.state.queueIndex < 0) this.state.queueIndex = 0;

    this.source.autoplayPending = !!wasPlaying;

    if (!this.source.candidates.length) {
      this.state.audioError = record.id || null;
      return;
    }

    this.audio.src = this.source.candidates[0];
    this.audio.load();

    if (time) {
      const applySeek = () => {
        try {
          this.audio.currentTime = time;
        } catch (e) {}
        this.audio.removeEventListener("loadedmetadata", applySeek);
      };
      this.audio.addEventListener("loadedmetadata", applySeek);
    }

    if (wasPlaying) this.audio.play().catch(() => {});

    const enriched = this.state.getSongById(record.id) || record;
    this.media.update(enriched);
  }

  get currentTime() {
    return this.audio.currentTime;
  }

  set currentTime(val) {
    this.audio.currentTime = val;
  }

  get duration() {
    return this.audio.duration;
  }

  set duration(val) {
    this.state.duration = val;
  }
}

class MediaSessionManager {
  static settings = {
    logPrefix: "[MediaSession]",
    artworkSizes: ["160", "320", "640"],
    seekOffset: 10,
    throttle: 1000,
  };

  support = {
    check: () =>
      typeof navigator !== "undefined" &&
      "mediaSession" in navigator &&
      typeof window !== "undefined" &&
      typeof window.MediaMetadata === "function",

    valid: (duration, position, rate) =>
      Number.isFinite(duration) &&
      duration > 0 &&
      Number.isFinite(position) &&
      position >= 0 &&
      Number.isFinite(rate) &&
      rate > 0,
  };

  playback = {
    update: () => {
      if (!this.supported) return;
      navigator.mediaSession.playbackState = this.audio.paused
        ? "paused"
        : "playing";
    },
  };

  position = {
    update: () => {
      if (!this.supported) return;
      if (!("setPositionState" in navigator.mediaSession)) return;

      const { duration } = this.audio;
      const position = this.audio.currentTime;
      const rate = this.audio.playbackRate;

      if (!this.support.valid(duration, position, rate)) return;

      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: rate,
          position: Math.min(position, duration),
        });
      } catch (error) {
        console.warn(
          `${MediaSessionManager.settings.logPrefix} setPositionState failed:`,
          error,
        );
      }
    },

    seek: (position) => {
      const { duration } = this.audio;
      if (!Number.isFinite(duration)) return;

      this.audio.currentTime = Math.min(duration, Math.max(0, position));
    },
  };

  metadata = {
    compile: (artwork) => {
      if (!artwork || typeof artwork !== "object") return [];

      return MediaSessionManager.settings.artworkSizes
        .map((size) => {
          const src = artwork[size];
          if (!src) return null;
          return { src, sizes: `${size}x${size}` };
        })
        .filter(Boolean);
    },

    build: (song) => ({
      title: song.title || song.name || "Unknown Title",
      artist: song.artist || song.artistName || "Unknown Artist",
      album: song.album || song.albumName || "",
      artwork: this.metadata.compile(song.artwork),
    }),

    resolve: (song) => {
      if (song.title && song.artist && song.artwork) return song;

      const enriched = this.state?.getSongById?.(song.id);
      return enriched ? { ...song, ...enriched } : song;
    },

    reapply: () => {
      if (!this.supported || !this.pendingMetadata) return;
      if (navigator.mediaSession.metadata) return;

      try {
        navigator.mediaSession.metadata = new MediaMetadata(
          this.pendingMetadata,
        );
      } catch (error) {
        console.warn(
          `${MediaSessionManager.settings.logPrefix} Re-apply failed:`,
          error,
        );
      }
    },

    update: (songData) => {
      if (!this.supported) return;

      if (!songData) {
        this.metadata.clear();
        return;
      }

      const song = this.metadata.resolve(songData);
      const data = this.metadata.build(song);
      this.pendingMetadata = data;

      try {
        navigator.mediaSession.metadata = new MediaMetadata(data);
      } catch (error) {
        console.warn(
          `${MediaSessionManager.settings.logPrefix} Metadata with artwork failed:`,
          error,
        );

        try {
          const fallback = {
            title: data.title,
            artist: data.artist,
            album: data.album,
          };

          navigator.mediaSession.metadata = new MediaMetadata(fallback);
          this.pendingMetadata = { ...fallback, artwork: [] };
        } catch (fallbackError) {
          console.error(
            `${MediaSessionManager.settings.logPrefix} Metadata failed entirely:`,
            fallbackError,
          );
          return;
        }
      }

      this.playback.update();
      this.position.update();
    },

    clear: () => {
      if (!this.supported) return;

      this.pendingMetadata = null;
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";

      if (!("setPositionState" in navigator.mediaSession)) return;

      try {
        navigator.mediaSession.setPositionState();
      } catch (error) {
        console.warn(
          `${MediaSessionManager.settings.logPrefix} clearMetadata setPositionState failed:`,
          error,
        );
      }
    },
  };

  actions = {
    setup: () => {
      const session = navigator.mediaSession;
      if (!session) return;

      const register = (action, handler) => {
        try {
          session.setActionHandler(action, handler);
        } catch {
          console.warn(
            `${MediaSessionManager.settings.logPrefix} Action not supported:`,
            action,
          );
        }
      };

      const seekBy = (delta) => {
        this.position.seek(this.audio.currentTime + delta);
      };

      register("play", () => this.audioPlayer.togglePlay?.());
      register("pause", () => this.audioPlayer.togglePlay?.());
      register("previoustrack", () => this.audioPlayer.skipBack?.());
      register("nexttrack", () => this.audioPlayer.skipForward?.());

      register("seekbackward", (details) => {
        const offset =
          details?.seekOffset ?? MediaSessionManager.settings.seekOffset;
        seekBy(-offset);
      });

      register("seekforward", (details) => {
        const offset =
          details?.seekOffset ?? MediaSessionManager.settings.seekOffset;
        seekBy(offset);
      });

      register("seekto", (details) => {
        if (details?.seekTime == null) return;
        this.position.seek(details.seekTime);
      });

      register("stop", () => {
        this.audio.pause();
        this.audio.currentTime = 0;
        this.state.isPlaying = false;
        this.metadata.clear();
      });
    },
  };

  binding = {
    attach: () => {
      this.audioListeners.forEach(([eventName, handler]) => {
        this.audio.addEventListener(eventName, handler);
      });
    },

    detach: () => {
      this.audioListeners.forEach(([eventName, handler]) => {
        this.audio.removeEventListener(eventName, handler);
      });
    },
  };

  constructor(state, audioPlayer) {
    this.state = state;
    this.audioPlayer = audioPlayer;
    this.audio = audioPlayer.audio;

    this.supported = this.support.check();
    this.pendingMetadata = null;
    this.lastPositionPush = 0;

    this.handlers = {
      play: () => {
        this.playback.update();
        this.position.update();
        this.metadata.reapply();
      },

      pause: () => {
        this.playback.update();
        this.position.update();
      },

      ended: () => this.playback.update(),

      timeupdate: () => {
        const now = performance.now();
        if (now - this.lastPositionPush < MediaSessionManager.settings.throttle)
          return;

        this.lastPositionPush = now;
        this.position.update();
      },

      loadedmetadata: () => {
        this.position.update();
        this.metadata.reapply();
      },

      durationchange: () => this.position.update(),
      seeked: () => this.position.update(),
      ratechange: () => this.position.update(),

      visibility: () => {
        if (document.visibilityState === "visible") this.position.update();
      },
    };

    this.audioListeners = [
      ["play", this.handlers.play],
      ["pause", this.handlers.pause],
      ["ended", this.handlers.ended],
      ["timeupdate", this.handlers.timeupdate],
      ["loadedmetadata", this.handlers.loadedmetadata],
      ["durationchange", this.handlers.durationchange],
      ["seeked", this.handlers.seeked],
      ["ratechange", this.handlers.ratechange],
    ];

    if (!this.supported) {
      console.warn(
        `${MediaSessionManager.settings.logPrefix} API not supported in this browser`,
      );
      return;
    }

    this.actions.setup();
    this.binding.attach();
    document.addEventListener("visibilitychange", this.handlers.visibility);
  }

  updateMetadata(songData) {
    return this.metadata.update(songData);
  }

  destroy() {
    if (!this.supported) return;

    this.binding.detach();
    document.removeEventListener("visibilitychange", this.handlers.visibility);
    this.metadata.clear();
  }
}

class PlayerManager {
  constructor(ui) {
    this.ui = ui;
  }

  status = {
    coverBufferVisible: false,
    sleepBadgeTimer: null,
    dragQueueIdx: null,
    rafId: null,
    eventsBound: false,
    videoKeyBound: false,
    videoKeyHandler: null,
  };

  audioEvents = {
    bind: () => {
      if (this.status.eventsBound) return;

      const player = this.ui.audioPlayer;
      if (!player) return;

      this.status.eventsBound = true;

      player.on("play", () => {
        this.controls.playing(true);
        this.progress.start();
      });

      player.on("pause", () => {
        this.controls.playing(false);
        this.progress.stop();
      });

      player.on("timeupdate", () => this.progress.update());
      player.on("loadedmetadata", () => this.progress.update());
      player.on("durationchange", () => this.progress.update());

      player.on("songchange", () => {
        this.ui.videoController?.onSongChange?.();
        this.mini.render();
        if (this.ui.state.isDrawerOpen) this.render.full();
        this.progress.update();
      });

      player.on("error", () => {
        this.errors.apply();
        this.cover.hide();
      });

      player.on("volumechange", () => this.progress.update());

      this.controls.playing(!!this.ui.state.isPlaying);
      this.progress.update();
      if (this.ui.state.isPlaying) this.progress.start();
    },
  };

  progress = {
    update: () => {
      const state = this.ui.state;
      const pct = state.duration
        ? (state.currentTime / state.duration) * 100
        : 0;
      const width = `${pct}%`;
      const current = state.formatTime(state.currentTime);
      const total = state.formatTime(state.duration);

      const mini = DOM.id(ElementIds.MINI_PROGRESS);
      if (mini) mini.style.width = width;

      const fill = document.getElementById(ElementIds.PROGRESS_FILL);
      if (fill) fill.style.width = width;

      const currentLabel = DOM.id(ElementIds.DRAWER_CURRENT_TIME);
      if (currentLabel) currentLabel.textContent = current;

      const totalLabel = document.getElementById(ElementIds.TOTAL_TIME);
      if (totalLabel) totalLabel.textContent = total;

      window.appShell?.syncRailProgress?.(width, current, total);
    },

    start: () => {
      if (this.status.rafId) return;

      const tick = () => {
        this.progress.update();
        this.status.rafId = requestAnimationFrame(tick);
      };

      this.status.rafId = requestAnimationFrame(tick);
    },

    stop: () => {
      if (this.status.rafId) {
        cancelAnimationFrame(this.status.rafId);
        this.status.rafId = null;
      }

      this.progress.update();
    },
  };

  controls = {
    playing: (isPlaying) => {
      const label = `<span class="miniToggleLabel">${isPlaying ? "Pause" : "Play"}</span>`;
      const play = Icons.player.play(22);
      const pause = Icons.player.pause(22);

      const mini = DOM.id(ElementIds.PLAY_PAUSE_MINI);
      if (mini) mini.innerHTML = (isPlaying ? pause : play) + label;

      window.appShell?.syncRailPlayer?.();

      const drawer = DOM.id(ElementIds.PLAY_PAUSE_DRAWER);
      if (drawer) {
        drawer.classList.toggle("playing", isPlaying);
        drawer.innerHTML = isPlaying
          ? Icons.player.pause(32)
          : Icons.player.play(32);
      }
    },
  };

  cover = {
    show: () => {
      this.status.coverBufferVisible = true;

      const cover = document.querySelector("#player-bar-container .mini-cover");
      if (!cover) return;
      if (cover.querySelector(".mini-cover-buffer")) return;

      const overlay = document.createElement("div");
      overlay.className = "mini-cover-buffer";

      const circle = document.createElement("div");
      circle.className = "spnr-circle";

      overlay.appendChild(circle);
      cover.appendChild(overlay);
    },

    hide: () => {
      this.status.coverBufferVisible = false;
      document
        .querySelectorAll("#player-bar-container .mini-cover-buffer")
        .forEach((element) => element.remove());
    },
  };

  errors = {
    apply: () => {
      const state = this.ui.state;
      const hasError = !!(
        state.audioError &&
        state.currentSong &&
        state.audioError === state.currentSong.id
      );

      if (hasError) this.cover.hide();

      const inner = document.querySelector(
        "#player-bar-container .mini-player-inner",
      );
      if (inner) inner.classList.toggle("audio-missing", hasError);

      [
        ElementIds.PLAY_PAUSE_MINI,
        ElementIds.SKIP_FORWARD_MINI,
        ElementIds.PLAY_PAUSE_DRAWER,
        ElementIds.PREVIOUS_BUTTON,
        ElementIds.NEXT_BUTTON,
        ElementIds.SHUFFLE_BUTTON,
        ElementIds.LIKE_BUTTON,
      ].forEach((id) => {
        const button = document.getElementById(id);
        if (!button) return;

        if (hasError) button.setAttribute("disabled", "");
        else if (state.currentSong) button.removeAttribute("disabled");
      });
    },
  };

  drawer = {
    open: () => {
      this.ui.state.isDrawerOpen = true;
      DOM.id(ElementIds.PLAYER_DRAWER_OVERLAY).classList.add("open");
      this.render.full();
    },

    close: () => {
      if (this.ui.state.isVideoOpen) {
        this.ui.videoController?.close({ resumeAudio: false });
      }

      this.ui.state.isDrawerOpen = false;
      this.ui.state.isQueueOpen = false;
      this.ui.state.isLyricsOpen = false;

      DOM.id(ElementIds.PLAYER_DRAWER_OVERLAY).classList.remove("open");

      const drawer = DOM.id(ElementIds.PLAYER_DRAWER);
      if (drawer) {
        drawer.classList.remove("open");
        setTimeout(() => drawer.remove(), 500);
      }
    },
  };

  mini = {
    render: () => {
      this.audioEvents.bind();

      const container = DOM.id(ElementIds.PLAYER_BAR);
      const state = this.ui.state;
      const currentSong = state.currentSong;
      const progress =
        currentSong && state.duration
          ? (state.currentTime / state.duration) * 100
          : 0;

      const pause = Icons.player.pause(22);
      const play = Icons.player.play(22);
      const skip = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="20" height="20"><path opacity=".4" fill="currentColor" d="M0 72L0 440c0 14.7 8.1 28.2 21 35.2s28.7 6.3 41-1.8l258-169.6 0-95.7-258-169.6c-12.3-8.1-28-8.8-41-1.8S0 57.3 0 72z"/><path fill="currentColor" d="M352 32l0 0c17.7 0 32 14.3 32 32l0 384c0 17.7-14.3 32-32 32l0 0c-17.7 0-32-14.3-32-32l0-384c0-17.7 14.3-32 32-32z"/></svg>`;

      const defaultCover = Config.DEFAULT_COVER;
      const artwork = currentSong
        ? currentSong.coverUrl || defaultCover
        : defaultCover;
      const title = currentSong ? currentSong.title : "MyBeats";
      const artistDisplay = currentSong
        ? this.ui.artistNameTooltip(currentSong.artistId)
        : "Music";
      const isFav = currentSong
        ? this.ui.favorites.isSong(currentSong.id)
        : false;

      container.innerHTML = `
        <div data-player="mini" class="mini-player">
          <div class="mini-player-inner" id="open-drawer">
            <div class="track"><div class="mini-progress" id="mini-progress" style="width: ${progress}%;"></div></div>
            <div class="bar">
              <div class="mini-cover cover"><img src="${artwork}" class="mini-cover-img" onerror="this.style.display='none'"></div>
              <div class="info">
                <p class="title">${title}</p>
                <p class="sub">${artistDisplay}</p>
              </div>
              <div class="actions">
                <button id="fav-mini" class="${isFav ? "favorited" : ""}" ${!currentSong ? "disabled" : ""}>${currentSong ? this.ui.likeStatus("song", isFav, false, null) : '<i class="fa-solid fa-heart not-liked-icon"></i>'}</button>
                <button id="toggle-play-mini" class="toggle" ${!currentSong ? "disabled" : ""}>${currentSong ? (state.isPlaying ? pause : play) : play}<span class="miniToggleLabel">${state.isPlaying && currentSong ? "Pause" : "Play"}</span></button>
                <button id="skip-forward-mini" ${!currentSong ? "disabled" : ""}>${skip}</button>
              </div>
            </div>
          </div>
        </div>
      `;

      const openDrawer = DOM.id(ElementIds.OPEN_DRAWER);
      if (openDrawer) openDrawer.onclick = () => this.ui.openPlayerDrawer();

      if (currentSong) {
        const favourite = DOM.id(ElementIds.MINI_FAVOURITE);
        if (favourite) {
          favourite.dataset.favSong = currentSong.id;
          window.heartManager?.bindAll(container);
        }

        const toggle = DOM.id(ElementIds.PLAY_PAUSE_MINI);
        if (toggle) {
          toggle.onclick = (event) => {
            event.stopPropagation();
            this.ui.audioPlayer.togglePlay();
          };
        }

        const forward = DOM.id(ElementIds.SKIP_FORWARD_MINI);
        if (forward) {
          forward.onclick = (event) => {
            event.stopPropagation();
            this.ui.audioPlayer.skipForward();
          };
        }
      }

      this.errors.apply();
      if (this.status.coverBufferVisible) this.cover.show();

      window.appShell?.syncRailPlayer?.();
    },
  };

  render = {
    full: () => {
      const oldDrawer = DOM.id(ElementIds.PLAYER_DRAWER);
      const state = this.ui.state;
      const song = state.currentSong;

      if (oldDrawer && song) {
        const oldImage = oldDrawer.querySelector(".album-art");

        if (oldImage) {
          const currentSrc = oldImage.getAttribute("src");

          if (currentSrc === song.coverUrl) {
            this.render.soft(oldDrawer);
            return;
          }
        }
      }

      DOM.id(ElementIds.PLAYER_DRAWER)?.remove();

      const defaultCover = Config.DEFAULT_COVER;
      const title = song ? song.title : "MyBeats";
      const artistDisplay = song
        ? this.ui.artistNameTooltip(song.artistId)
        : "Music";
      const artwork = song ? song.coverUrl || defaultCover : defaultCover;
      const progress =
        song && state.duration ? (state.currentTime / state.duration) * 100 : 0;
      const isPlaying = song ? state.isPlaying : false;
      const isFav = song ? this.ui.favorites.isSong(song.id) : false;
      const disabled = !song ? 'disabled style="opacity:0.5"' : "";
      const pause = Icons.player.pause(32);
      const play = Icons.player.play(32);

      document.body.insertAdjacentHTML(
        "beforeend",
        `
      <div data-player="full" class="player-drawer open" id="full-player-drawer">
        <div class="dot-pattern"></div>
        <div class="drawerUpper">
          <div class="drawer-header">
            <button class="header-btn" id="close-drawer">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="18 15 12 9 6 15"/></svg>
            </button>
            <button class="header-btn" id="queue-toggle">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
            </button>
          </div>
          <div class="album-art-wrapper" id="album-wrapper"><img src="${artwork}" alt="${title}" class="album-art"></div>
          <div class="meta">
            <h1 class="title">${title}</h1>
            <p class="sub">${artistDisplay}</p>
          </div>
          <canvas id="visualizer"></canvas>
        </div>
        <div class="control-panel">
          <div class="extra-controls">
            <button class="control-btn" id="share-btn" aria-label="Share" ${disabled}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            </button>
            <button class="control-btn" id="video-btn" aria-label="Watch Video" title="Watch Video" ${disabled}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="3"/><polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none"/><path d="M16 10l5-3v10l-5-3"/></svg>
            </button>
            <button class="speed-btn" id="speed-btn" ${disabled}>${state.playbackRate}x</button>
            <button class="control-btn" id="sleep-btn" aria-label="Sleep Timer" ${disabled}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </button>
          </div>
          <div class="progress-container" id="progress-container">
            <div class="progress-bar-bg"><div class="progress-bar-fill" id="progress-fill" style="width: ${progress}%; background: var(--playerAccent);"></div></div>
            <div class="time-display">
              <span id="drawer-current-time">${song ? state.formatTime(state.currentTime) : "0:00"}</span>
              <span id="total-time">${song ? state.formatTime(state.duration) : "0:00"}</span>
            </div>
          </div>
          <div class="controls">
            <button class="control-btn ${state.isShuffled ? "active" : ""}" id="shuffle-btn" ${disabled}>${Icons.player.shuffle(22)}</button>
            <button class="control-btn" id="prev-btn" ${disabled}>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="28" height="28"><path opacity=".4" fill="currentColor" d="M64 208.1l0 95.7 258 169.6c12.3 8.1 28 8.8 41 1.8s21-20.5 21-35.2l0-368c0-14.7-8.1-28.2-21-35.2s-28.7-6.3-41 1.8L64 208.1z"/><path fill="currentColor" d="M32 32l0 0C14.3 32 0 46.3 0 64L0 448c0 17.7 14.3 32 32 32l0 0c17.7 0 32-14.3 32-32L64 64c0-17.7-14.3-32-32-32z"/></svg>
            </button>
            <button class="play-btn ${isPlaying ? "playing" : ""}" id="play-pause-drawer" ${disabled}>${isPlaying ? pause : play}</button>
            <button class="control-btn" id="next-btn" ${disabled}>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="28" height="28"><path opacity=".4" fill="currentColor" d="M0 72L0 440c0 14.7 8.1 28.2 21 35.2s28.7 6.3 41-1.8l258-169.6 0-95.7-258-169.6c-12.3-8.1-28-8.8-41-1.8S0 57.3 0 72z"/><path fill="currentColor" d="M352 32l0 0c17.7 0 32 14.3 32 32l0 384c0 17.7-14.3 32-32 32l0 0c-17.7 0-32-14.3-32-32l0-384c0-17.7 14.3-32 32-32z"/></svg>
            </button>
            <button class="control-btn ${isFav ? "favorited" : ""}" id="like-btn" data-song-id="${song?.id || ""}" ${disabled}>${song ? this.ui.likeStatus("song", isFav, false, null) : '<i class="fa-solid fa-heart not-liked-icon"></i>'}</button>
          </div>
        </div>
        <div class="queue-modal ${state.isQueueOpen ? "open" : ""}" id="queue-modal">
          <div class="drag-handle"></div>
          <div class="queue-header">
            <h3 class="title">Up Next</h3>
            <div class="queue-header-actions">
              <button class="queue-action-btn" id="queue-save-playlist" title="Save remaining queue as a playlist">Save as Playlist</button>
              <button class="queue-action-btn" id="queue-clear" title="Clear upcoming songs">Clear</button>
              <button class="control-btn" id="close-queue">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
          </div>
          <div class="queue-list scroll-contain" id="queue-list"></div>
        </div>
        <div class="lyrics-overlay ${state.isLyricsOpen ? "visible" : ""}" id="lyrics-overlay">
          <div class="lyrics-text"><p>Lyrics will appear here</p><p class="hint">Tap anywhere to close</p></div>
        </div>
      </div>
    `,
      );

      this.events.attach();
      this.queue.render();

      if (song) {
        this.visualizer.setup();
      } else {
        const canvas = DOM.id(ElementIds.VISUALIZER);
        if (canvas) {
          canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
        }
      }
    },

    soft: (drawer) => {
      const song = this.ui.state.currentSong;
      if (!song) return;

      const state = this.ui.state;
      const progress = state.duration
        ? (state.currentTime / state.duration) * 100
        : 0;

      const title = drawer.querySelector(".meta .title");
      if (title) title.textContent = song.title;

      const subtitle = drawer.querySelector(".meta .sub");
      if (subtitle) {
        subtitle.innerHTML = this.ui.artistNameTooltip(song.artistId);
      }

      const fill = drawer.querySelector("#progress-fill");
      if (fill) fill.style.width = `${progress}%`;

      const current = drawer.querySelector("#drawer-current-time");
      const total = drawer.querySelector("#total-time");
      if (current) current.textContent = state.formatTime(state.currentTime);
      if (total) total.textContent = state.formatTime(state.duration);

      const playButton = drawer.querySelector("#play-pause-drawer");
      if (playButton) {
        playButton.classList.toggle("playing", state.isPlaying);
        playButton.innerHTML = state.isPlaying
          ? Icons.player.pause(32)
          : Icons.player.play(32);
      }

      const shuffle = drawer.querySelector("#shuffle-btn");
      if (shuffle) shuffle.classList.toggle("active", state.isShuffled);

      const like = drawer.querySelector("#like-btn");
      if (like) {
        like.dataset.favSong = song.id;
        window.heartManager?.bindAll(drawer);
      }

      this.errors.apply();

      if (this.ui.state.isVideoOpen) {
        const element = DOM.id(ElementIds.PLAYER_DRAWER);

        if (element) {
          element.querySelector("#album-wrapper")?.classList.add("video-mode");
          this.video.info(element);
          this.ui.videoController?.remount?.(element);
        }
      }
    },
  };

  events = {
    attach: () => {
      const song = this.ui.state.currentSong;

      DOM.id(ElementIds.CLOSE_DRAWER)?.addEventListener("click", () =>
        this.ui.closePlayerDrawer(),
      );
      DOM.id(ElementIds.PLAYER_DRAWER_OVERLAY)?.addEventListener("click", () =>
        this.ui.closePlayerDrawer(),
      );
      DOM.id(ElementIds.QUEUE_TOGGLE)?.addEventListener("click", () =>
        this.queue.toggle(),
      );
      DOM.id(ElementIds.CLOSE_QUEUE)?.addEventListener("click", () =>
        this.queue.close(),
      );
      DOM.id(ElementIds.QUEUE_CLEAR)?.addEventListener("click", () =>
        this.queue.clear(),
      );
      DOM.id(ElementIds.QUEUE_SAVE_PLAYLIST)?.addEventListener("click", () =>
        this.queue.save(),
      );

      if (song) {
        DOM.id(ElementIds.PLAY_PAUSE_DRAWER)?.addEventListener("click", () =>
          this.ui.audioPlayer.togglePlay(),
        );
        DOM.id(ElementIds.PREVIOUS_BUTTON)?.addEventListener("click", () =>
          this.ui.audioPlayer.skipBack(),
        );
        DOM.id(ElementIds.NEXT_BUTTON)?.addEventListener("click", () =>
          this.ui.audioPlayer.skipForward(),
        );
        DOM.id(ElementIds.SHUFFLE_BUTTON)?.addEventListener("click", () =>
          this.ui.audioPlayer.toggleShuffle(),
        );
        DOM.id(ElementIds.SHARE_BUTTON)?.addEventListener("click", () =>
          this.share.song(),
        );
        DOM.id(ElementIds.SPEED_BUTTON)?.addEventListener("click", () =>
          this.speed.cycle(),
        );
        DOM.id(ElementIds.SLEEP_BUTTON)?.addEventListener("click", () =>
          this.sleep.menu(),
        );
        DOM.id(ElementIds.ALBUM_WRAPPER)?.addEventListener("click", () =>
          this.ui.audioPlayer.togglePlay(),
        );
        DOM.id(ElementIds.LYRICS_OVERLAY)?.addEventListener("click", () =>
          this.lyrics.toggle(),
        );

        DOM.id(ElementIds.PROGRESS_CONTAINER)?.addEventListener(
          "click",
          (event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            this.ui.audioPlayer.audio.currentTime =
              ((event.clientX - rect.left) / rect.width) *
              this.ui.state.duration;
          },
        );

        const like = DOM.id(ElementIds.LIKE_BUTTON);
        if (like) {
          like.dataset.favSong = song.id;
          window.heartManager?.bindAll(
            DOM.id(ElementIds.PLAYER_DRAWER) || document,
          );
        }

        this.gestures.bind(DOM.id(ElementIds.PLAYER_DRAWER));
        this.video.controls();
      }

      this.ui.contentEvents.attachHeartEvents();
      this.errors.apply();
      this.sleep.badge();
    },
  };

  gestures = {
    bind: (drawer) => {
      if (!drawer) return;

      let startX = 0;
      let startY = 0;
      let startTime = 0;

      drawer.addEventListener(
        "touchstart",
        (event) => {
          const touch = event.changedTouches[0];
          startX = touch.screenX;
          startY = touch.screenY;
          startTime = performance.now();
        },
        { passive: true },
      );

      drawer.addEventListener(
        "touchend",
        (event) => {
          const touch = event.changedTouches[0];
          const dx = touch.screenX - startX;
          const dy = touch.screenY - startY;
          const elapsed = performance.now() - startTime;
          const absX = Math.abs(dx);
          const absY = Math.abs(dy);

          if (absX > absY && absX > 50) {
            const velocity = absX / elapsed;

            if (velocity > 0.4 || absX > 120) {
              if (dx > 0) this.ui.audioPlayer.skipBack();
              else this.ui.audioPlayer.skipForward();
            }

            return;
          }

          if (dy < -80 && absY > absX) {
            this.queue.open();
            return;
          }

          if (
            dy > 80 &&
            absY > absX &&
            startY < drawer.getBoundingClientRect().top + 120
          ) {
            this.ui.closePlayerDrawer();
          }
        },
        { passive: true },
      );
    },
  };

  video = {
    controls: () => {
      const drawer = DOM.id(ElementIds.PLAYER_DRAWER);
      if (!drawer) return;

      const button = drawer.querySelector("#video-btn");
      if (button && !button.videoBound) {
        button.videoBound = true;
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          event.preventDefault();
          this.ui.videoController?.toggle();
        });
      }

      const wrapper = drawer.querySelector("#album-wrapper");
      if (wrapper && !wrapper.videoLongPressBound) {
        wrapper.videoLongPressBound = true;

        let pressTimer = null;
        let fired = false;

        const start = (event) => {
          if (this.ui.state.isVideoOpen) return;
          if (event.button != null && event.button !== 0) return;

          fired = false;
          pressTimer = setTimeout(() => {
            fired = true;

            if (navigator.vibrate) {
              try {
                navigator.vibrate(15);
              } catch {}
            }

            this.ui.videoController?.toggle();
          }, 550);
        };

        const cancel = () => {
          if (!pressTimer) return;
          clearTimeout(pressTimer);
          pressTimer = null;
        };

        wrapper.addEventListener("pointerdown", start, { passive: true });
        wrapper.addEventListener("pointerup", cancel);
        wrapper.addEventListener("pointercancel", cancel);
        wrapper.addEventListener("pointerleave", cancel);

        wrapper.addEventListener(
          "click",
          (event) => {
            if (!fired) return;

            event.stopImmediatePropagation();
            event.preventDefault();
            fired = false;
          },
          true,
        );
      }

      if (!this.status.videoKeyBound) {
        this.status.videoKeyBound = true;

        this.status.videoKeyHandler = (event) => {
          const tag = (
            (event.target && event.target.tagName) ||
            ""
          ).toUpperCase();
          if (tag === "INPUT" || tag === "TEXTAREA") return;
          if (event.target && event.target.isContentEditable) return;
          if (event.ctrlKey || event.metaKey || event.altKey) return;

          if (event.code === "KeyV" && this.ui.state.isDrawerOpen) {
            event.preventDefault();
            event.stopPropagation();
            this.ui.videoController?.toggle();
            return;
          }

          if (event.code === "Space" && this.ui.state.isVideoOpen) {
            event.preventDefault();
            event.stopPropagation();
            this.ui.videoController?.toggleVideoPlayback();
          }
        };

        window.addEventListener("keydown", this.status.videoKeyHandler, true);
      }

      const host = drawer.querySelector(".yt-player-host");
      if (host && !host.videoSwipeBound) {
        host.videoSwipeBound = true;

        let startX = 0;
        let startY = 0;
        let startTime = 0;

        host.addEventListener(
          "touchstart",
          (event) => {
            const touch = event.changedTouches[0];
            startX = touch.screenX;
            startY = touch.screenY;
            startTime = performance.now();
          },
          { passive: true },
        );

        host.addEventListener(
          "touchend",
          (event) => {
            const touch = event.changedTouches[0];
            const dx = touch.screenX - startX;
            const dy = touch.screenY - startY;
            const elapsed = performance.now() - startTime;

            if (
              dy > 90 &&
              Math.abs(dy) > Math.abs(dx) &&
              dy / Math.max(elapsed, 1) > 0.35
            ) {
              event.stopPropagation();
              event.preventDefault();
              this.ui.videoController?.close();
            }
          },
          { passive: true },
        );
      }

      this.video.info(drawer);
      this.ui.videoController?.updateDrawerUI?.();
    },

    info: (drawer) => {
      const info = this.ui.state.videoInfo;

      let bar = drawer.querySelector(".video-info-bar");
      if (!info || !this.ui.state.isVideoOpen) {
        if (bar) bar.remove();
        return;
      }

      if (!bar) {
        bar = document.createElement("div");
        bar.className = "video-info-bar";

        const wrapper = drawer.querySelector("#album-wrapper");
        if (!wrapper || !wrapper.parentNode) return;

        wrapper.parentNode.insertBefore(bar, wrapper.nextSibling);
      }

      const url = `https://www.youtube.com/watch?v=${encodeURIComponent(info.videoId)}`;

      bar.innerHTML = `
        <div class="video-info-text">
          <span class="video-info-label">Now Playing Video</span>
          <span class="video-info-title">${Utils.esc(info.title || "")}</span>
          <span class="video-info-channel">${Utils.esc(info.channel || "")}</span>
        </div>
        <div class="video-info-actions">
          <button type="button" class="video-info-btn" data-video-back title="Back to audio">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 18 9 12 15 6"/>
            </svg>
            <span>Audio</span>
          </button>
          <a class="video-info-btn" href="${url}" target="_blank"
             rel="noopener noreferrer" title="Open on YouTube">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
              <polyline points="15 3 21 3 21 9"/>
              <line x1="10" y1="14" x2="21" y2="3"/>
            </svg>
            <span>YouTube</span>
          </a>
        </div>
      `;

      bar
        .querySelector("[data-video-back]")
        ?.addEventListener("click", (event) => {
          event.stopPropagation();
          this.ui.videoController?.close();
        });
    },
  };

  queue = {
    render: () => {
      const list = DOM.id(ElementIds.QUEUE_LIST);
      if (!list) return;

      const state = this.ui.state;
      list.innerHTML = "";

      if (!state.queue.length) {
        list.innerHTML = '<div class="empty">Queue is empty</div>';
        return;
      }

      state.queue.forEach((song, index) => {
        const item = document.createElement("div");
        item.className = `queue-item ${index === state.queueIndex ? "active" : ""}`;
        item.draggable = true;
        item.dataset.queueIdx = index;

        item.onclick = (event) => {
          if (event.target.closest(".queue-item-remove")) return;
          if (event.target.closest(".queue-drag-handle")) return;

          this.ui.audioPlayer.playSong(song, state.queue, true, "queue");
          this.queue.close();
        };

        const indicator =
          index === state.queueIndex
            ? `<div class="now-playing-indicator"><div class="bar-anim"></div><div class="bar-anim"></div><div class="bar-anim"></div></div>`
            : `<span class="num">${index + 1}</span>`;

        const cover = song.coverUrl || Config.DEFAULT_COVER;

        item.innerHTML = `
          <span class="queue-drag-handle" title="Drag to reorder">${Icons.general.dragHandle(14)}</span>
          <img src="${cover}" class="queue-item-thumb">
          <div class="queue-item-info"><div class="queue-item-title">${song.title}</div><div class="queue-item-artist">${song.artist}</div></div>
          ${indicator}
          <button class="queue-item-remove" title="Remove from queue">${Icons.general.close(12)}</button>
        `;

        item
          .querySelector(".queue-item-remove")
          .addEventListener("click", (event) => {
            event.stopPropagation();
            this.queue.remove(index);
          });

        item.addEventListener("dragstart", (event) => {
          this.status.dragQueueIdx = index;
          item.classList.add("dragging");
          event.dataTransfer.effectAllowed = "move";

          try {
            event.dataTransfer.setData("text/plain", String(index));
          } catch (error) {}
        });

        item.addEventListener("dragend", () => {
          item.classList.remove("dragging");
          this.status.dragQueueIdx = null;
        });

        item.addEventListener("dragover", (event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        });

        item.addEventListener("drop", (event) => {
          event.preventDefault();

          let from = this.status.dragQueueIdx;

          if (from == null) {
            const parsed = parseInt(
              event.dataTransfer.getData("text/plain"),
              10,
            );
            from = Number.isInteger(parsed) ? parsed : null;
          }

          if (from != null && from !== index) this.queue.move(from, index);
        });

        list.appendChild(item);
      });
    },

    move: (from, to) => {
      const state = this.ui.state;
      const outside =
        from < 0 ||
        from >= state.queue.length ||
        to < 0 ||
        to >= state.queue.length;

      if (outside) return;

      const [moved] = state.queue.splice(from, 1);
      state.queue.splice(to, 0, moved);

      if (state.queueIndex === from) state.queueIndex = to;
      else if (from < state.queueIndex && to >= state.queueIndex)
        state.queueIndex--;
      else if (from > state.queueIndex && to <= state.queueIndex)
        state.queueIndex++;

      this.queue.render();
    },

    remove: (index) => {
      const state = this.ui.state;
      if (index < 0 || index >= state.queue.length) return;

      const wasCurrent = index === state.queueIndex;
      state.queue.splice(index, 1);

      if (wasCurrent) state.queueIndex = index - 1;
      else if (index < state.queueIndex) state.queueIndex--;

      this.queue.render();
      state.showToast("Removed from queue");
    },

    clear: () => {
      const state = this.ui.state;
      const current = state.queue[state.queueIndex] || state.currentSong;

      state.queue = current ? [current] : [];
      state.queueIndex = current ? 0 : -1;

      this.queue.render();
      state.showToast("Queue cleared");
    },

    save: () => {
      const state = this.ui.state;
      const remaining = state.queue.slice(Math.max(0, state.queueIndex + 1));

      if (!remaining.length) {
        state.showToast("No upcoming songs to save");
        return;
      }

      state.modalOpen(`
        <div data-modal="save-queue" class="saveQueue">
          <div class="head"><h2 class="title">Save Queue as Playlist</h2>
            <button onclick="window.closeModal()" class="close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
          </div>
          <p class="note">${remaining.length} upcoming song${remaining.length === 1 ? "" : "s"} will be saved.</p>
          <input type="text" id="save-queue-playlist-name" placeholder="Playlist name" class="input">
          <button id="save-queue-playlist-confirm" class="cta">Save Playlist</button>
        </div>
      `);

      DOM.id(ElementIds.SAVE_QUEUE_CONFIRM)?.addEventListener("click", () => {
        const name = DOM.id(ElementIds.SAVE_QUEUE_NAME)?.value.trim();
        if (!name) return;

        state.playlists.push({
          id: Utils.newId("pl"),
          name,
          description:
            "Up Next Queue songlist saved as a playlist to listen later.",
          tags: [],
          songs: remaining.map((song) => Utils.id(song.id)),
        });

        state.persist();
        state.modalClose();
        state.showToast(`Playlist <b>${name}</b> created`);
      });
    },

    toggle: () => {
      this.ui.state.isQueueOpen = !this.ui.state.isQueueOpen;
      DOM.id(ElementIds.QUEUE_MODAL)?.classList.toggle(
        "open",
        this.ui.state.isQueueOpen,
      );

      if (this.ui.state.isQueueOpen) this.queue.render();
    },

    open: () => {
      if (this.ui.state.isQueueOpen) return;

      this.ui.state.isQueueOpen = true;
      DOM.id(ElementIds.QUEUE_MODAL)?.classList.add("open");
      this.queue.render();
    },

    close: () => {
      this.ui.state.isQueueOpen = false;
      DOM.id(ElementIds.QUEUE_MODAL)?.classList.remove("open");
    },
  };

  lyrics = {
    toggle: () => {
      this.ui.state.isLyricsOpen = !this.ui.state.isLyricsOpen;
      DOM.id(ElementIds.LYRICS_OVERLAY)?.classList.toggle(
        "visible",
        this.ui.state.isLyricsOpen,
      );
    },
  };

  share = {
    song: () => {
      const song = this.ui.state.currentSong;
      if (!song) return;

      const url = `${window.location.origin}/artist/${song.artistId}/album/${song.albumId}?song=${song.id}`;

      if (navigator.share) {
        navigator
          .share({
            title: song.title,
            text: `Listen to ${song.title} by ${song.artist}`,
            url,
          })
          .catch(() => {});
        return;
      }

      navigator.clipboard
        ?.writeText(url)
        .then(() => this.ui.state.showToast("Link copied to clipboard"));
    },
  };

  speed = {
    cycle: () => {
      const speeds = [0.5, 1, 1.5, 2];
      const index =
        (speeds.indexOf(this.ui.state.playbackRate) + 1) % speeds.length;

      this.ui.state.playbackRate = speeds[index];
      this.ui.audioPlayer.audio.playbackRate = this.ui.state.playbackRate;

      const button = DOM.id(ElementIds.SPEED_BUTTON);
      if (!button) return;

      button.textContent = `${this.ui.state.playbackRate}x`;
      button.classList.toggle("active", this.ui.state.playbackRate !== 1);
    },
  };

  sleep = {
    menu: () => {
      const state = this.ui.state;
      const minutes = [5, 15, 30, 45, 60];
      const active = state.sleepTimerEndsAt
        ? Math.round((state.sleepTimerEndsAt - Date.now()) / 60000)
        : null;

      state.modalOpen(`
        <div data-modal="sleep" class="sleep-menu">
          <div class="head"><h2 class="title">Sleep Timer</h2>
            <button onclick="window.closeModal()" class="close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
          </div>
          <div data-list="options" class="sleep-options">
            ${minutes
              .map(
                (value) =>
                  `<button class="sleep-option ${active === value ? "active" : ""}" data-sleep-min="${value}"><span class="sleep-option-label">${value} minutes</span></button>`,
              )
              .join("")}
            <button class="sleep-option ${state.sleepTimerTrackEnd ? "active" : ""}" data-sleep-track="1"><span class="sleep-option-label">End of current track</span></button>
            <button class="sleep-option sleep-option-off" data-sleep-off="1"><span class="sleep-option-label">Off</span></button>
          </div>
        </div>
      `);

      DOM.all("#modal [data-sleep-min]").forEach((button) => {
        button.addEventListener("click", () =>
          this.sleep.set(parseInt(button.dataset.sleepMin, 10)),
        );
      });

      DOM.get("#modal [data-sleep-track]")?.addEventListener("click", () =>
        this.sleep.trackEnd(),
      );

      DOM.get("#modal [data-sleep-off]")?.addEventListener("click", () => {
        this.sleep.clear();
        state.modalClose();
      });
    },

    set: (minutes) => {
      const state = this.ui.state;
      this.sleep.clear({ silent: true });

      state.sleepTimerEndsAt = Date.now() + minutes * 60 * 1000;
      state.sleepTimerId = setTimeout(
        () => this.sleep.fire(),
        minutes * 60 * 1000,
      );

      DOM.id(ElementIds.SLEEP_BUTTON)?.classList.add("active");
      this.sleep.startBadge();
      state.modalClose();
      state.showToast(`Sleep timer: ${minutes} min`);
    },

    trackEnd: () => {
      const state = this.ui.state;
      this.sleep.clear({ silent: true });

      state.sleepTimerTrackEnd = true;
      DOM.id(ElementIds.SLEEP_BUTTON)?.classList.add("active");
      this.sleep.badge();
      state.modalClose();
      state.showToast("Sleep timer: stops after the current track");
    },

    clear: ({ silent = false } = {}) => {
      const state = this.ui.state;

      if (state.sleepTimerId) clearTimeout(state.sleepTimerId);
      state.sleepTimerId = null;
      state.sleepTimerEndsAt = null;
      state.sleepTimerTrackEnd = false;

      if (this.status.sleepBadgeTimer) {
        clearInterval(this.status.sleepBadgeTimer);
        this.status.sleepBadgeTimer = null;
      }

      DOM.id(ElementIds.SLEEP_BUTTON)?.classList.remove("active");
      this.sleep.badge();

      if (!silent) state.showToast("Sleep timer off");
    },

    fire: () => {
      const state = this.ui.state;
      state.sleepTimerId = null;
      state.sleepTimerEndsAt = null;

      if (state.isPlaying) this.ui.audioPlayer.togglePlay();

      this.sleep.clear({ silent: true });
      state.showToast("Sleep timer ended");
    },

    startBadge: () => {
      if (this.status.sleepBadgeTimer) {
        clearInterval(this.status.sleepBadgeTimer);
      }

      this.sleep.badge();
      this.status.sleepBadgeTimer = setInterval(() => this.sleep.badge(), 1000);
    },

    badge: () => {
      const button = DOM.id(ElementIds.SLEEP_BUTTON);
      if (!button) return;

      const state = this.ui.state;
      let badge = button.querySelector(".sleep-badge");
      const remaining = state.sleepTimerEndsAt
        ? Math.max(0, state.sleepTimerEndsAt - Date.now())
        : null;

      if (remaining == null && !state.sleepTimerTrackEnd) {
        badge?.remove();
        return;
      }

      if (!badge) {
        badge = document.createElement("span");
        badge.className = "sleep-badge";
        button.appendChild(badge);
      }

      badge.textContent = state.sleepTimerTrackEnd
        ? "track"
        : Utils.fmtTime(Math.ceil(remaining / 1000));
    },
  };

  visualizer = {
    setup: () => {
      const canvas = DOM.id(ElementIds.VISUALIZER);
      if (!canvas) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      let width;
      let height;

      const resize = () => {
        width = canvas.offsetWidth;
        height = canvas.offsetHeight;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };

      resize();
      window.addEventListener("resize", resize);

      let analyser;
      let dataArray;
      let audioConnected = false;

      try {
        const audioCtx = new (
          window.AudioContext || window.webkitAudioContext
        )();
        const source = audioCtx.createMediaElementSource(
          this.ui.audioPlayer.audio,
        );

        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;

        source.connect(analyser);
        analyser.connect(audioCtx.destination);

        dataArray = new Uint8Array(analyser.frequencyBinCount);
        audioConnected = true;
      } catch {}

      const barCount = 30;
      const barTargets = new Float32Array(barCount);
      const barCurrent = new Float32Array(barCount);

      let accentRGB = { r: 255, g: 107, b: 107 };

      window.addEventListener(Events.THEME_CHANGED, (event) => {
        if (event.detail?.accent) {
          accentRGB = IdUtils.hslToRgb(event.detail.accent);
        }
      });

      let animFrame;

      const draw = () => {
        ctx.clearRect(0, 0, width, height);

        if (this.ui.state.isPlaying) {
          if (audioConnected && analyser && dataArray) {
            analyser.getByteFrequencyData(dataArray);
            const step = dataArray.length / barCount;

            for (let i = 0; i < barCount; i++) {
              let sum = 0;
              const start = Math.floor(i * step);
              const end = Math.floor((i + 1) * step);

              for (let j = start; j < end; j++) sum += dataArray[j];
              barTargets[i] = sum / Math.max(1, end - start) / 255;
            }
          } else {
            const time = performance.now() / 1000;

            for (let i = 0; i < barCount; i++) {
              barTargets[i] =
                Math.sin(time * 2 + i * 0.4) * 0.3 +
                Math.sin(time * 3.5 + i * 0.7) * 0.2 +
                Math.sin(time * 1.2 + i * 0.2) * 0.15 +
                0.35;
            }
          }

          const smoothing = 0.12;

          for (let i = 0; i < barCount; i++) {
            barCurrent[i] += (barTargets[i] - barCurrent[i]) * smoothing;
          }

          const halfBars = Math.floor(barCount / 2);
          const barWidth = width / barCount;
          const centerX = width / 2;

          for (let i = 0; i < halfBars; i++) {
            const height2 = barCurrent[i] * height * 0.85;
            if (height2 < 1) continue;

            const xLeft = centerX - (i + 1) * barWidth;
            const xRight = centerX + i * barWidth;
            const y = height - height2;

            const gradient = ctx.createLinearGradient(0, y, 0, height);
            gradient.addColorStop(
              0,
              `rgba(${accentRGB.r},${accentRGB.g},${accentRGB.b}, 0)`,
            );
            gradient.addColorStop(
              0.5,
              `rgba(${accentRGB.r},${accentRGB.g},${accentRGB.b}, 0.25)`,
            );
            gradient.addColorStop(
              1,
              `rgba(${accentRGB.r},${accentRGB.g},${accentRGB.b}, 0.55)`,
            );
            ctx.fillStyle = gradient;

            const w = barWidth - 2;
            ctx.beginPath();

            if (typeof ctx.roundRect === "function") {
              ctx.roundRect(xLeft, y, w, height2, [3, 3, 0, 0]);
              ctx.roundRect(xRight, y, w, height2, [3, 3, 0, 0]);
            } else {
              ctx.moveTo(xLeft + 3, y);
              ctx.lineTo(xLeft + w - 3, y);
              ctx.quadraticCurveTo(xLeft + w, y, xLeft + w, y + 3);
              ctx.lineTo(xLeft + w, y + height2);
              ctx.lineTo(xLeft, y + height2);
              ctx.lineTo(xLeft, y + 3);
              ctx.quadraticCurveTo(xLeft, y, xLeft + 3, y);

              ctx.moveTo(xRight + 3, y);
              ctx.lineTo(xRight + w - 3, y);
              ctx.quadraticCurveTo(xRight + w, y, xRight + w, y + 3);
              ctx.lineTo(xRight + w, y + height2);
              ctx.lineTo(xRight, y + height2);
              ctx.lineTo(xRight, y + 3);
              ctx.quadraticCurveTo(xRight, y, xRight + 3, y);
            }

            ctx.fill();
          }
        }

        animFrame = requestAnimationFrame(draw);
      };

      draw();

      const observer = new MutationObserver(() => {
        if (DOM.id(ElementIds.PLAYER_DRAWER)) return;

        cancelAnimationFrame(animFrame);
        observer.disconnect();
      });

      observer.observe(document.body, { childList: true, subtree: true });
    },
  };

  renderMiniPlayer() {
    return this.mini.render();
  }

  renderFullPlayer() {
    return this.render.full();
  }

  softUpdateDrawer(drawer) {
    return this.render.soft(drawer);
  }

  updateProgressOnly() {
    return this.progress.update();
  }

  openDrawer() {
    return this.drawer.open();
  }

  closeDrawer() {
    return this.drawer.close();
  }

  openQueue() {
    return this.queue.open();
  }

  toggleQueue() {
    return this.queue.toggle();
  }
}