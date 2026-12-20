/**
 * core/persistence.js — Session persistence
 * ---------------------------------------------------------------------------
 * Restores the last session (song, queue, position, volume, modes, favourites
 * and playlists) from localStorage and keeps it up to date by subscribing to
 * the central event bus instead of patching audio-player methods.
 *
 * All writes are debounced; structural changes flush immediately.
 */

class PersistenceManager {
  constructor(state, audioPlayer) {
    this.state = state;
    this.audioPlayer = audioPlayer;
    this.scope = AppEvents.scope("persistence");
    this.hasRestored = false;
    this.lastTimeSaved = 0;
    this.saveLibraryTask = this.scope.debounce(() => this.writeLibrary(), 150);

    this.bind();
    if (document.readyState === "loading") {
      this.scope.listen(document, "DOMContentLoaded", () => this.restore(), { once: true });
    } else {
      this.restore();
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Restore
  // //////////////////////////////////////////////////////////////////////
  restore() {
    if (this.hasRestored || !this.scope.active) return;
    this.hasRestored = true;

    try {
      const volume = localStorage.getItem(StorageKeys.VOLUME);
      if (volume !== null && Number.isFinite(parseFloat(volume))) {
        this.state.volume = Math.min(1, Math.max(0, parseFloat(volume)));
        this.audioPlayer.audio.volume = this.state.volume;
      }

      const muted = localStorage.getItem(StorageKeys.MUTED);
      if (muted !== null) {
        this.state.isMuted = muted === "true";
        this.audioPlayer.audio.muted = this.state.isMuted;
      }

      const rate = localStorage.getItem(StorageKeys.PLAYBACK_RATE);
      if (rate !== null && Number.isFinite(parseFloat(rate))) {
        this.state.playbackRate = parseFloat(rate);
        this.audioPlayer.audio.playbackRate = this.state.playbackRate;
      }

      const repeat = localStorage.getItem(StorageKeys.REPEAT_MODE);
      if (repeat && ["off", "one", "all"].includes(repeat)) this.state.repeatMode = repeat;

      const shuffled = localStorage.getItem(StorageKeys.SHUFFLED);
      if (shuffled !== null) this.state.isShuffled = shuffled === "true";

      this.restoreQueue();
      this.restoreRecentlyPlayed();
      this.restoreLibrary();
    } catch (error) {
      console.warn("[Persistence] Restore error:", error);
    }
  }

  restoreQueue() {
    const savedQueue = localStorage.getItem(StorageKeys.QUEUE);
    const savedIndex = localStorage.getItem(StorageKeys.QUEUE_INDEX);
    const lastSong = localStorage.getItem(StorageKeys.LAST_SONG);
    if (!savedQueue || savedIndex === null || !lastSong) return;

    const queue = JSON.parse(savedQueue);
    const song = JSON.parse(lastSong);
    const index = parseInt(savedIndex, 10);

    if (!Array.isArray(queue) || !queue.length || !song) return;
    if (index < 0 || index >= queue.length) return;
    if (IdUtils.norm(song.id) !== IdUtils.norm(queue[index]?.id)) return;

    this.state.queue = queue;
    this.state.queueIndex = index;
    this.state.currentSong = song;

    const savedTime = parseFloat(localStorage.getItem(StorageKeys.CURRENT_TIME) || "0");
    const wasPlaying = localStorage.getItem(StorageKeys.IS_PLAYING) === "true";
    this.audioPlayer.restorePlaybackState(song, queue, savedTime, wasPlaying);
  }

  restoreRecentlyPlayed() {
    const recent = localStorage.getItem(StorageKeys.RECENTLY_PLAYED);
    if (!recent) return;
    const parsed = JSON.parse(recent);
    if (Array.isArray(parsed)) this.state.recentlyPlayed = parsed;
  }

  restoreLibrary() {
    const favorites = localStorage.getItem(StorageKeys.FAVORITES);
    if (favorites) {
      const data = JSON.parse(favorites);
      const keys = ["favoriteSongs", "favoriteArtists", "favoriteAlbums", "favoritePlaylists"];
      for (const key of keys) {
        if (Array.isArray(data?.[key])) this.state[key] = data[key].slice();
      }
    }
    const playlists = localStorage.getItem(StorageKeys.PLAYLISTS);
    if (playlists) {
      const data = JSON.parse(playlists);
      if (Array.isArray(data?.playlists)) {
        this.state.playlists = data.playlists
          .filter((playlist) => playlist && playlist.id != null && typeof playlist.name === "string" && Array.isArray(playlist.songs))
          .map((playlist) => ({
            ...playlist,
            id: String(playlist.id),
            description: typeof playlist.description === "string" ? playlist.description : "",
            tags: Array.isArray(playlist.tags) ? playlist.tags.slice() : [],
            songs: playlist.songs.map((id) => IdUtils.norm(id)),
          }));
      }
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Bind
  // //////////////////////////////////////////////////////////////////////
  bind() {
    const scope = this.scope;
    const audio = this.audioPlayer.audio;

    scope.listen(audio, "play", () => this.save());
    scope.listen(audio, "pause", () => this.save());
    scope.listen(audio, "timeupdate", () => {
      const now = Date.now();
      if (now - this.lastTimeSaved < 2000) return;
      this.lastTimeSaved = now;
      this.saveTime();
    });

    scope.listen(window, "beforeunload", () => this.save(true));
    scope.listen(document, "visibilitychange", () => {
      if (document.visibilityState === "hidden") this.save(true);
    });

    scope.on(Events.SONG_CHANGE, () => this.save());
    scope.on(Events.QUEUE_CHANGE, () => this.save());
    scope.on(Events.RECENTLY_PLAYED, () => this.save());
    scope.on(Events.PLAYBACK_STATE, (event) => {
      const reason = event.detail?.reason;
      if (reason === "volume") this.saveVolume();
      else if (reason === "mode") this.saveMode();
      else if (reason === "play" || reason === "pause") this.save();
    });
    scope.on(Events.FAVORITE_CHANGE, () => this.saveLibraryTask());
    scope.on(Events.PLAYLIST_CHANGE, () => this.saveLibraryTask());

    // Legacy call sites call state.persist(); keep it connected to this manager.
    this.state.persistHandler = () => this.save();
  }

  // //////////////////////////////////////////////////////////////////////
  // Save
  // //////////////////////////////////////////////////////////////////////
  save(immediate = false) {
    this.saveTask = this.saveTask || this.scope.debounce(() => this.writeSession(), 200);
    if (immediate) {
      this.saveTask.cancel();
      this.writeSession();
      return;
    }
    this.saveTask();
  }

  writeSession() {
    if (!this.scope.active || !this.state.currentSong) return;
    try {
      localStorage.setItem(StorageKeys.LAST_SONG, JSON.stringify(this.state.currentSong));
      localStorage.setItem(StorageKeys.QUEUE, JSON.stringify(this.state.queue || []));
      localStorage.setItem(StorageKeys.QUEUE_INDEX, String(this.state.queueIndex));
      localStorage.setItem(StorageKeys.IS_PLAYING, String(!!this.state.isPlaying));
      localStorage.setItem(StorageKeys.RECENTLY_PLAYED, JSON.stringify(this.state.recentlyPlayed || []));
      this.saveTime();
      this.saveVolume();
      this.saveMode();
    } catch (error) {
      console.warn("[Persistence] Save failed:", error);
    }
  }

  saveTime() {
    if (!this.scope.active) return;
    const audio = this.audioPlayer.audio;
    if (!audio) return;
    try {
      localStorage.setItem(StorageKeys.CURRENT_TIME, String(audio.currentTime || 0));
    } catch {
      /* storage unavailable */
    }
  }

  saveVolume() {
    if (!this.scope.active) return;
    try {
      localStorage.setItem(StorageKeys.VOLUME, String(this.state.volume));
      localStorage.setItem(StorageKeys.MUTED, String(!!this.state.isMuted));
      localStorage.setItem(StorageKeys.PLAYBACK_RATE, String(this.state.playbackRate));
    } catch {
      /* storage unavailable */
    }
  }

  saveMode() {
    if (!this.scope.active) return;
    try {
      localStorage.setItem(StorageKeys.REPEAT_MODE, this.state.repeatMode);
      localStorage.setItem(StorageKeys.SHUFFLED, String(!!this.state.isShuffled));
    } catch {
      /* storage unavailable */
    }
  }

  writeLibrary() {
    if (!this.scope.active) return;
    try {
      localStorage.setItem(StorageKeys.FAVORITES, JSON.stringify({
        favoriteSongs: this.state.favoriteSongs || [],
        favoriteArtists: this.state.favoriteArtists || [],
        favoriteAlbums: this.state.favoriteAlbums || [],
        favoritePlaylists: this.state.favoritePlaylists || [],
      }));
      localStorage.setItem(StorageKeys.PLAYLISTS, JSON.stringify({
        playlists: this.state.playlists || [],
      }));
    } catch (error) {
      console.warn("[Persistence] Library save failed:", error);
    }
  }

  /** Flush pending writes and release every listener. */
  destroy() {
    this.save(true);
    this.scope.dispose();
  }
}
