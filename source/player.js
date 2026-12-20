/**
 * player.js — Playback engine and player UI
 * ---------------------------------------------------------------------------
 * Contents:
 *   PlayerState          Shared playback and UI state
 *   AudioEngine          Persistent <audio> wrapper: sources, transport, history
 *   MediaSessionManager  OS-level media controls and metadata
 *   PlayerManager        Mini player, drawer, queue, sleep timer and visualizer
 *
 * Lifetimes:
 *   AudioEngine / MediaSessionManager  persistent player scope
 *   PlayerManager                      persistent scope for mini player + actions
 *   Drawer                             child scope of PlayerManager, disposed on close
 */

// ////////////////////////////////////////////////////////////////////////
// PlayerState
// ////////////////////////////////////////////////////////////////////////
class PlayerState {
  constructor() {
    this.currentSong = null;
    this.queue = [];
    this.queueIndex = -1;
    this.isPlaying = false;
    this.currentTime = 0;
    this.duration = 0;
    this.volume = Config.VOLUME.default;
    this.isMuted = false;
    this.playbackRate = 1;
    this.repeatMode = "off";
    this.isShuffled = false;
    this.recentlyPlayed = [];
    this.isDrawerOpen = false;
    this.isQueueOpen = false;
    this.isLyricsOpen = false;
    this.isVideoOpen = false;
    this.videoInfo = null;
    this.sleepTimerEndsAt = null;
    this.sleepTimerId = null;
    this.sleepTimerTrackEnd = false;
    this.audioError = null;
    this.pendingDeepLinkSong = null;

    this.favoriteSongs = [];
    this.favoriteArtists = [];
    this.favoriteAlbums = [];
    this.favoritePlaylists = [];

    this.playlists = [];
    this.enrichedLibrary = [];

    this.favoritesTab = "songs";
    this.selectedPlaylistName = null;
    this.selectedPlaylistId = null;
    this.isCreatingPlaylist = false;
    this.editingPlaylistId = null;

    this.artistId = null;
    this.selectedAlbumId = null;
    this.artistPageName = null;
    this.selectedAlbumName = null;

    this.currentPage = "home";
    this.isSearchOpen = false;
    this.searchQuery = "";
    this.is404 = false;
    this.reduceMotion = false;
    this.isCompact = false;

    this.persistHandler = null;
    this.playCounts = new Map();
    this.recentCache = [];
    this.originalQueue = null;
    this.lastVolume = 1;
  }

  // //////////////////////////////////////////////////////////////////////
  // Library lookups
  // //////////////////////////////////////////////////////////////////////
  getSongById(id) {
    if (!window.MusicStore) return null;
    return window.MusicStore.songCache.get(String(id)) || null;
  }

  getArtistById(id) {
    if (!window.MusicStore) return null;
    const sid = String(id);
    return window.MusicStore.artists[sid] || window.MusicStore.indexById?.get(sid) || null;
  }

  getAlbumById(id) {
    if (!window.MusicStore) return null;
    return window.MusicStore.albumCache.get(String(id)) || null;
  }

  getAllSongs() {
    if (!window.MusicStore) return [];
    return Array.from(window.MusicStore.songCache.values());
  }

  buildPlaylistQueue(playlistId) {
    const playlist = this.playlists.find((p) => String(p.id) === String(playlistId));
    if (!playlist) return [];
    return playlist.songs.map((id) => this.getSongById(id)).filter(Boolean);
  }

  // //////////////////////////////////////////////////////////////////////
  // Playlists and play counts
  // //////////////////////////////////////////////////////////////////////
  getPlayCount(songId) {
    return this.playCounts.get(String(songId)) || 0;
  }

  getMostPlayed(limit = 10) {
    const entries = [...this.playCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
    return entries.map(([id]) => this.getSongById(id)).filter(Boolean);
  }

  // //////////////////////////////////////////////////////////////////////
  // Formatting and UI helpers
  // //////////////////////////////////////////////////////////////////////
  formatTime(seconds) {
    return Utils.fmtTime(seconds);
  }

  persist() {
    if (typeof this.persistHandler === "function") this.persistHandler();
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

// ////////////////////////////////////////////////////////////////////////
// AudioEngine
// ////////////////////////////////////////////////////////////////////////
/**
 * Wraps the shared <audio> element. Media events do not bubble, so they are
 * registered directly on the persistent element inside the player scope.
 * Transport state is broadcast through AppEvents.
 */
class AudioEngine {
  constructor(state) {
    this.state = state;
    this.audio =
      document.getElementById(ElementIds.AUDIO) || document.querySelector("audio") || new Audio();
    this.audio.preload = "metadata";
    this.audio.volume = state.volume;
    this.audio.playbackRate = state.playbackRate;

    this.mediaSessionManager = null;
    this.scope = AppEvents.scope("player");
    this.sourceCandidates = [];
    this.sourceIndex = 0;
    this.autoplayPending = false;
    this.requestId = 0;
    this.restoreToken = 0;
    this.emitProgress = this.scope.batcher(() => this.publishProgress());

    if (!this.state.playCounts) this.state.playCounts = new Map();
    if (!this.state.originalQueue) this.state.originalQueue = null;

    this.init();
  }

  // //////////////////////////////////////////////////////////////////////
  // Lifecycle and audio events (non-bubbling media events bound directly)
  // //////////////////////////////////////////////////////////////////////
  init() {
    const scope = this.scope;
    const audio = this.audio;

    scope.listen(audio, "loadstart", () => {
      this.state.duration = 0;
      this.state.currentTime = 0;
    });

    scope.listen(audio, "play", () => {
      this.state.isPlaying = true;
      this.autoplayPending = false;
      AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: true,
        volume: this.state.volume,
        isMuted: this.state.isMuted,
        reason: "play",
        songId: this.state.currentSong?.id ?? null,
      });
    });

    scope.listen(audio, "pause", () => {
      this.state.isPlaying = false;
      AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: false,
        volume: this.state.volume,
        isMuted: this.state.isMuted,
        reason: "pause",
        songId: this.state.currentSong?.id ?? null,
      });
    });

    scope.listen(audio, "ended", () => {
      this.handleEnded();
    });

    scope.listen(audio, "timeupdate", () => {
      this.state.currentTime = audio.currentTime;
      this.emitProgress();
    });

    scope.listen(audio, "loadedmetadata", () => {
      this.syncDuration();
      this.emitProgress();
    });

    scope.listen(audio, "durationchange", () => {
      this.syncDuration();
      this.emitProgress();
    });

    scope.listen(audio, "seeked", () => {
      this.state.currentTime = audio.currentTime;
      this.emitProgress();
    });

    scope.listen(audio, "waiting", () => {
      if (this.state.currentSong) AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: this.state.isPlaying,
        reason: "buffering",
        songId: this.state.currentSong.id,
      });
    });

    scope.listen(audio, "playing", () => {
      AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: true,
        reason: "buffered",
        songId: this.state.currentSong?.id ?? null,
      });
    });

    scope.listen(audio, "error", () => {
      if (this.sourceIndex < this.sourceCandidates.length - 1) {
        this.sourceIndex += 1;
        audio.src = this.sourceCandidates[this.sourceIndex];
        audio.load();
        if (this.autoplayPending) {
          audio.play().catch((error) => console.warn("Playback failed:", error));
        }
        return;
      }

      this.autoplayPending = false;
      this.state.audioError = this.state.currentSong ? this.state.currentSong.id : null;
      AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: false,
        reason: "error",
        songId: this.state.audioError,
        code: audio.error?.code ?? null,
      });
    });

    scope.listen(audio, "ratechange", () => {
      this.state.playbackRate = audio.playbackRate;
      AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: this.state.isPlaying,
        reason: "rate",
        songId: this.state.currentSong?.id ?? null,
      });
    });
  }

  syncDuration() {
    const duration = this.audio.duration;
    this.state.duration = Number.isFinite(duration) ? duration : 0;
  }

  publishProgress() {
    if (!this.scope.active) return;
    const { currentTime, duration } = this.state;
    const buffered = this.audio.buffered;
    const ahead = buffered && buffered.length ? buffered.end(buffered.length - 1) : 0;
    AppEvents.emit(Events.PROGRESS, {
      currentTime,
      duration,
      percent: duration ? (currentTime / duration) * 100 : 0,
      buffered: ahead,
    });
  }

  setMediaSessionManager(manager) {
    this.mediaSessionManager = manager;
  }

  // //////////////////////////////////////////////////////////////////////
  // Playback
  // //////////////////////////////////////////////////////////////////////
  /** Every playable URL attached to a song record. */
  resolveSources(song) {
    const sources = Array.isArray(song?.sources) ? song.sources : [];
    return sources.map((entry) => entry && entry.src).filter(Boolean);
  }

  /**
   * Point the queue at `song`, replacing it when no queue is supplied.
   * Returns true when the queue content or current index changed.
   */
  applyQueue(song, queue) {
    const previousIds = this.state.queue.map((item) => String(item?.id));
    const previousIndex = this.state.queueIndex;

    if (queue && queue.length) {
      this.state.queue = queue.slice();
      const index = queue.findIndex((item) => String(item.id) === String(song.id));
      this.state.queueIndex = index === -1 ? 0 : index;
    } else {
      this.state.queue = [song];
      this.state.queueIndex = 0;
    }

    const nextIds = this.state.queue.map((item) => String(item?.id));
    const changed = previousIndex !== this.state.queueIndex
      || previousIds.length !== nextIds.length
      || previousIds.some((id, index) => id !== nextIds[index]);
    return changed;
  }

  /**
   * Load `song` and start (or prepare) playback.
   * Emits `songbeforechange` (cancelable) and, when accepted, exactly one
   * `songchange` plus a `queuechange` when the queue changed.
   */
  playSong(song, queue = null, autoplay = true, source = null) {
    if (!song) return false;

    const previousSong = this.state.currentSong;
    const accepted = AppEvents.emit(Events.SONG_BEFORE_CHANGE, {
      song,
      previousSong,
      queue,
      source,
    });
    if (!accepted) return false;

    const queueChanged = this.applyQueue(song, queue);
    const index = this.state.queueIndex;

    this.state.currentSong = song;
    this.state.audioError = null;
    this.state.duration = 0;
    this.state.currentTime = 0;

    this.sourceCandidates = this.resolveSources(song);
    const requestId = ++this.requestId;

    if (queueChanged) {
      AppEvents.emit(Events.QUEUE_CHANGE, {
        queue: this.state.queue,
        index,
        action: "set",
        source,
      });
    }

    if (!this.sourceCandidates.length) {
      this.autoplayPending = false;
      this.state.audioError = song.id ?? null;
      this.trackRecently(song);
      this.trackPlayCount(song.id);
      this.updateMediaSession(song);
      AppEvents.emit(Events.SONG_CHANGE, {
        song,
        previousSong,
        queue: this.state.queue,
        index,
        source,
        requestId,
        reason: "play",
      });
      AppEvents.emit(Events.PLAYBACK_STATE, {
        isPlaying: false,
        reason: "error",
        songId: song.id ?? null,
        code: null,
      });
      return true;
    }

    this.sourceIndex = 0;
    this.autoplayPending = !!autoplay;

    this.audio.src = this.sourceCandidates[0];
    this.audio.load();
    if (autoplay) {
      this.audio.play().catch((error) => {
        this.autoplayPending = false;
        if (error?.name === "AbortError") return;
        console.warn("Playback failed:", error);
      });
    }

    this.trackRecently(song);
    this.trackPlayCount(song.id);
    this.updateMediaSession(song);

    AppEvents.emit(Events.SONG_CHANGE, {
      song,
      previousSong,
      queue: this.state.queue,
      index,
      source,
      requestId,
      reason: "play",
    });
    return true;
  }

  updateMediaSession(song) {
    const enriched = this.state.getSongById(song.id) || song;
    this.mediaSessionManager?.updateMetadata(enriched);
  }

  togglePlay() {
    if (!this.state.currentSong) return;
    if (this.state.isVideoOpen) {
      window.uiManager?.videoController?.togglePlayback?.();
      return;
    }
    if (this.audio.paused) {
      this.audio.play().catch((error) => {
        if (error?.name !== "AbortError") console.warn("Playback failed:", error);
      });
    } else {
      this.audio.pause();
    }
  }

  skipForward() {
    if (!this.state.queue.length) return;
    let nextIndex = this.state.queueIndex + 1;
    if (nextIndex >= this.state.queue.length) {
      if (this.state.repeatMode === "all") nextIndex = 0;
      else return;
    }
    this.playSong(this.state.queue[nextIndex], this.state.queue, true, "queue");
  }

  skipBack() {
    if (!this.state.queue.length) return;
    let prevIndex = this.state.queueIndex - 1;
    if (prevIndex < 0) prevIndex = this.state.repeatMode === "all" ? this.state.queue.length - 1 : 0;
    this.playSong(this.state.queue[prevIndex], this.state.queue, true, "queue");
  }

  // //////////////////////////////////////////////////////////////////////
  // Transport controls
  // //////////////////////////////////////////////////////////////////////
  emitTransport(reason) {
    AppEvents.emit(Events.PLAYBACK_STATE, {
      isPlaying: this.state.isPlaying,
      volume: this.state.volume,
      isMuted: this.state.isMuted,
      reason,
      songId: this.state.currentSong?.id ?? null,
    });
  }

  setVolume(vol) {
    this.state.volume = Utils.clamp(Number(vol), 0, 1);
    this.audio.volume = this.state.volume;
    if (this.state.volume > 0) {
      this.state.isMuted = false;
      this.state.lastVolume = this.state.volume;
    } else {
      this.state.isMuted = true;
    }
    this.emitTransport("volume");
  }

  toggleMute() {
    if (!this.state.isMuted) {
      this.state.lastVolume = this.state.volume > 0 ? this.state.volume : this.state.lastVolume || 1;
      this.state.isMuted = true;
      this.audio.volume = 0;
    } else {
      this.state.isMuted = false;
      this.audio.volume = this.state.lastVolume || this.state.volume || 1;
      this.state.volume = this.audio.volume;
    }
    this.emitTransport("volume");
  }

  /** Toggle shuffle, preserving the pre-shuffle order for restoration. */
  toggleShuffle() {
    this.state.isShuffled = !this.state.isShuffled;

    if (this.state.isShuffled) {
      if (!this.state.originalQueue) this.state.originalQueue = [...this.state.queue];
      const current = this.state.queue[this.state.queueIndex];
      const rest = this.state.queue.filter((_, index) => index !== this.state.queueIndex);
      this.state.queue = current ? [current, ...Utils.shuffle(rest)] : Utils.shuffle(rest);
      this.state.queueIndex = current ? 0 : -1;
    } else if (this.state.originalQueue) {
      const currentSong = this.state.currentSong;
      this.state.queue = [...this.state.originalQueue];
      this.state.queueIndex = this.state.queue.findIndex((song) => song.id === currentSong?.id);
      if (this.state.queueIndex === -1) this.state.queueIndex = 0;
      this.state.originalQueue = null;
    }

    AppEvents.emit(Events.QUEUE_CHANGE, {
      queue: this.state.queue,
      index: this.state.queueIndex,
      action: "shuffle",
      source: "player",
    });
    this.emitTransport("mode");
  }

  /** Cycle repeat mode: off → all → one → off. */
  cycleRepeat() {
    const modes = ["off", "all", "one"];
    const index = modes.indexOf(this.state.repeatMode);
    this.state.repeatMode = modes[(index + 1) % modes.length];
    this.audio.loop = this.state.repeatMode === "one";
    this.emitTransport("mode");
  }

  handleEnded() {
    if (this.state.sleepTimerTrackEnd) {
      this.state.sleepTimerTrackEnd = false;
      this.audio.pause();
      this.emitTransport("sleep");
      return;
    }

    if (this.state.repeatMode === "one") {
      this.audio.currentTime = 0;
      this.audio.play().catch(() => {});
      return;
    }

    if (this.state.queueIndex < this.state.queue.length - 1) {
      this.skipForward();
      return;
    }
    if (this.state.repeatMode === "all" && this.state.queue.length) {
      this.playSong(this.state.queue[0], this.state.queue, true, "queue");
      return;
    }

    this.state.isPlaying = false;
    AppEvents.emit(Events.QUEUE_END, {
      song: this.state.currentSong,
      repeat: this.state.repeatMode,
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // History and session restore
  // //////////////////////////////////////////////////////////////////////
  trackRecently(song) {
    const id = song.id;
    const existingIndex = this.state.recentlyPlayed.findIndex((entry) => String(entry.id) === String(id));
    if (existingIndex !== -1) this.state.recentlyPlayed.splice(existingIndex, 1);
    this.state.recentlyPlayed.unshift(song);
    if (this.state.recentlyPlayed.length > Config.QUEUE.recentMax) {
      this.state.recentlyPlayed.length = Config.QUEUE.recentMax;
    }
    AppEvents.emit(Events.RECENTLY_PLAYED, {
      song,
      history: this.state.recentlyPlayed.slice(),
    });
  }

  trackPlayCount(songId) {
    const sid = String(songId);
    const count = (this.state.playCounts.get(sid) || 0) + 1;
    this.state.playCounts.set(sid, count);
    AppEvents.emit(Events.PLAY_COUNT_CHANGE, { songId: sid, count });
  }

  /** Rehydrate a song/queue/position from a persisted session. */
  async restorePlaybackState(song, queue, time, wasPlaying) {
    if (!song) return;
    const token = ++this.restoreToken;

    let hydrated = window.MusicStore?.songCache?.get(String(song.id)) || null;
    if (!hydrated && song.artistId && song.albumId) {
      await window.MusicStore.loadAlbum(song.artistId, song.albumId).catch(() => null);
      if (token !== this.restoreToken) return;
      hydrated = window.MusicStore?.songCache?.get(String(song.id)) || null;
    }

    const record = hydrated || song;
    const previousSong = this.state.currentSong;
    this.sourceCandidates = this.resolveSources(record);
    this.sourceIndex = 0;

    this.state.currentSong = record;
    this.state.queue = Array.isArray(queue) && queue.length ? queue : [record];
    this.state.queueIndex = this.state.queue.findIndex((entry) => String(entry.id) === String(record.id));
    if (this.state.queueIndex < 0) this.state.queueIndex = 0;
    this.state.duration = 0;
    this.state.currentTime = 0;
    this.autoplayPending = !!wasPlaying;

    if (!this.sourceCandidates.length) {
      this.state.audioError = record.id || null;
    } else {
      this.audio.src = this.sourceCandidates[0];
      this.audio.load();
      if (time > 0) {
        const applySeek = () => {
          try {
            this.audio.currentTime = time;
          } catch {
            /* seek not possible yet */
          }
        };
        this.scope.listen(this.audio, "loadedmetadata", applySeek, { once: true });
      }
      if (wasPlaying) {
        this.audio.play().catch((error) => {
          if (error?.name !== "AbortError") console.warn("Restore playback failed:", error);
        });
      }
    }

    this.updateMediaSession(record);
    AppEvents.emit(Events.QUEUE_CHANGE, {
      queue: this.state.queue,
      index: this.state.queueIndex,
      action: "restore",
      source: "restore",
    });
    AppEvents.emit(Events.SONG_CHANGE, {
      song: record,
      previousSong,
      queue: this.state.queue,
      index: this.state.queueIndex,
      source: "restore",
      requestId: ++this.requestId,
      reason: "restore",
    });
  }

  seekTo(seconds) {
    const audio = this.audio;
    const limit = Number.isFinite(audio.duration) ? audio.duration : Infinity;
    const target = Math.min(limit, Math.max(0, Number(seconds) || 0));
    try {
      audio.currentTime = target;
    } catch {
      return;
    }
    this.state.currentTime = target;
    this.emitProgress();
  }

  seekBy(delta) {
    this.seekTo((this.audio.currentTime || 0) + (Number(delta) || 0));
  }

  // //////////////////////////////////////////////////////////////////////
  // Element accessors
  // //////////////////////////////////////////////////////////////////////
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

// ////////////////////////////////////////////////////////////////////////
// MediaSessionManager
// ////////////////////////////////////////////////////////////////////////
const MEDIA_SESSION_LOG_PREFIX = "[MediaSession]";
const MEDIA_SESSION_ARTWORK_SIZES = ["160", "320", "640"];
const MEDIA_SESSION_DEFAULT_SEEK_OFFSET = 10;
const MEDIA_SESSION_POSITION_THROTTLE_MS = 1000;

/** Mirrors playback into the OS media session (metadata + transport actions). */
class MediaSessionManager {
  constructor(state, audioPlayer) {
    this.state = state;
    this.audioPlayer = audioPlayer;
    this.audio = audioPlayer.audio;
    this.scope = AppEvents.scope("media-session");
    this.supported = this.isSupported();
    this.pendingMetadata = null;
    this.lastPositionPush = 0;

    if (!this.supported) return;

    this.setupActions();
    this.attachAudio();
    this.scope.listen(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") this.updatePositionState();
    });
  }

  onAction(name, handler) {
    const ms = navigator.mediaSession;
    if (!ms) return;
    try {
      ms.setActionHandler(name, handler);
    } catch {
      console.warn(`${MEDIA_SESSION_LOG_PREFIX} Action not supported:`, name);
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Playback and position sync
  // //////////////////////////////////////////////////////////////////////
  updatePlaybackState() {
    if (!this.supported) return;
    navigator.mediaSession.playbackState = this.audio.paused ? "paused" : "playing";
  }

  updatePositionState() {
    if (!this.supported) return;
    if (!("setPositionState" in navigator.mediaSession)) return;

    const duration = this.audio.duration;
    const position = this.audio.currentTime;
    const rate = this.audio.playbackRate;
    if (!this.isValidPosition(duration, position, rate)) return;

    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: rate,
        position: Math.min(position, duration),
      });
    } catch (error) {
      console.warn(`${MEDIA_SESSION_LOG_PREFIX} setPositionState failed:`, error);
    }
  }

  seekTo(position) {
    const duration = this.audio.duration;
    if (!Number.isFinite(duration)) return;
    this.audio.currentTime = Math.min(duration, Math.max(0, position));
  }

  // //////////////////////////////////////////////////////////////////////
  // Metadata
  // //////////////////////////////////////////////////////////////////////
  imageCompiler(artwork, coverUrl) {
    if (artwork && typeof artwork === "object") {
      const compiled = MEDIA_SESSION_ARTWORK_SIZES.map((size) => {
        const src = artwork[size];
        return src ? { src, sizes: `${size}x${size}` } : null;
      }).filter(Boolean);
      if (compiled.length) return compiled;
    }
    return coverUrl ? [{ src: coverUrl, sizes: "512x512" }] : [];
  }

  buildMetadata(song) {
    return {
      title: song.title || song.name || "Unknown Title",
      artist: song.artist || song.artistName || "Unknown Artist",
      album: song.album || song.albumName || "",
      artwork: this.imageCompiler(song.artwork, song.coverUrl),
    };
  }

  reapplyMetadata() {
    if (!this.supported || !this.pendingMetadata) return;
    if (navigator.mediaSession.metadata) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata(this.pendingMetadata);
    } catch (error) {
      console.warn(`${MEDIA_SESSION_LOG_PREFIX} Re-apply failed:`, error);
    }
  }

  /** Publish metadata for the current song, with an artwork-free fallback. */
  updateMetadata(songData) {
    if (!this.supported) return;
    if (!songData) {
      this.clearMetadata();
      return;
    }
    const song = this.resolveSong(songData);
    const metadata = this.buildMetadata(song);
    this.pendingMetadata = metadata;

    try {
      navigator.mediaSession.metadata = new MediaMetadata(metadata);
    } catch (error) {
      console.warn(`${MEDIA_SESSION_LOG_PREFIX} Metadata with artwork failed:`, error);
      try {
        const fallback = { title: metadata.title, artist: metadata.artist, album: metadata.album };
        navigator.mediaSession.metadata = new MediaMetadata(fallback);
        this.pendingMetadata = { ...fallback, artwork: [] };
      } catch (fallbackError) {
        console.error(`${MEDIA_SESSION_LOG_PREFIX} Metadata failed entirely:`, fallbackError);
        return;
      }
    }

    this.updatePlaybackState();
    this.updatePositionState();
  }

  clearMetadata() {
    if (!this.supported) return;
    this.pendingMetadata = null;
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = "none";
    if (!("setPositionState" in navigator.mediaSession)) return;
    try {
      navigator.mediaSession.setPositionState();
    } catch (error) {
      console.warn(`${MEDIA_SESSION_LOG_PREFIX} clearMetadata setPositionState failed:`, error);
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Capability checks
  // //////////////////////////////////////////////////////////////////////
  isSupported() {
    return (
      typeof navigator !== "undefined"
      && "mediaSession" in navigator
      && typeof window.MediaMetadata === "function"
    );
  }

  isValidPosition(duration, position, rate) {
    return (
      Number.isFinite(duration)
      && duration > 0
      && Number.isFinite(position)
      && position >= 0
      && Number.isFinite(rate)
      && rate > 0
    );
  }

  resolveSong(song) {
    if (song.title && song.artist && (song.artwork || song.coverUrl)) return song;
    const enriched = this.state?.getSongById?.(song.id);
    return enriched ? { ...song, ...enriched } : song;
  }

  // //////////////////////////////////////////////////////////////////////
  // Action handlers and media listeners
  // //////////////////////////////////////////////////////////////////////
  setupActions() {
    this.onAction("play", () => this.audioPlayer.togglePlay?.());
    this.onAction("pause", () => this.audioPlayer.togglePlay?.());
    this.onAction("previoustrack", () => this.audioPlayer.skipBack?.());
    this.onAction("nexttrack", () => this.audioPlayer.skipForward?.());
    this.onAction("seekbackward", (details) => {
      const offset = details?.seekOffset ?? MEDIA_SESSION_DEFAULT_SEEK_OFFSET;
      this.seekTo(this.audio.currentTime - offset);
    });
    this.onAction("seekforward", (details) => {
      const offset = details?.seekOffset ?? MEDIA_SESSION_DEFAULT_SEEK_OFFSET;
      this.seekTo(this.audio.currentTime + offset);
    });
    this.onAction("seekto", (details) => {
      if (details?.seekTime == null) return;
      this.seekTo(details.seekTime);
    });
    this.onAction("stop", () => {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.state.isPlaying = false;
      this.clearMetadata();
    });
  }

  attachAudio() {
    const scope = this.scope;
    const onPlay = () => {
      this.updatePlaybackState();
      this.updatePositionState();
      this.reapplyMetadata();
    };
    const onPause = () => {
      this.updatePlaybackState();
      this.updatePositionState();
    };
    const onEnded = () => this.updatePlaybackState();
    const onTimeUpdate = () => {
      const now = performance.now();
      if (now - this.lastPositionPush < MEDIA_SESSION_POSITION_THROTTLE_MS) return;
      this.lastPositionPush = now;
      this.updatePositionState();
    };
    const onLoaded = () => {
      this.updatePositionState();
      this.reapplyMetadata();
    };
    const onPosition = () => this.updatePositionState();

    scope.listen(this.audio, "play", onPlay);
    scope.listen(this.audio, "pause", onPause);
    scope.listen(this.audio, "ended", onEnded);
    scope.listen(this.audio, "timeupdate", onTimeUpdate);
    scope.listen(this.audio, "loadedmetadata", onLoaded);
    scope.listen(this.audio, "durationchange", onPosition);
    scope.listen(this.audio, "seeked", onPosition);
    scope.listen(this.audio, "ratechange", onPosition);
  }

  destroy() {
    if (this.supported) this.clearMetadata();
    this.scope.dispose();
  }
}

// ////////////////////////////////////////////////////////////////////////
// PlayerManager
// ////////////////////////////////////////////////////////////////////////
const MINI_SKIP_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="20" height="20"><path opacity=".4" fill="currentColor" d="M0 72L0 440c0 14.7 8.1 28.2 21 35.2s28.7 6.3 41-1.8l258-169.6 0-95.7-258-169.6c-12.3-8.1-28-8.8-41-1.8S0 57.3 0 72z"/><path fill="currentColor" d="M352 32l0 0c17.7 0 32 14.3 32 32l0 384c0 17.7-14.3 32-32 32l0 0c-17.7 0-32-14.3-32-32l0-384c0-17.7 14.3-32 32-32z"/></svg>';

/**
 * Owns the mini player, the full-screen drawer, the queue panel, sleep timer,
 * sharing and the visualizer. Control clicks are handled through the central
 * `data-action` registry; the drawer has its own Scope that is disposed when
 * it closes or is rebuilt.
 */
class PlayerManager {
  constructor(ui) {
    this.ui = ui;
    this.state = ui.state;
    this.scope = AppEvents.scope("player-ui");
    this.drawerScope = null;
    this.drawerRemoval = null;
    this.coverBufferVisible = false;
    this.dragQueueIdx = null;
    this.sleepBadgeTimer = null;
    this.removalTimer = null;
    this.visualizerFrame = null;
    this.analyser = null;
    this.dataArray = null;
    this.audioContext = null;
    this.visualizerAccent = { r: 255, g: 107, b: 107 };
    this.colorToken = 0;
    this.reduceMotion = false;
    this.compact = false;

    this.registerActions();
    this.bindEvents();
  }

  // //////////////////////////////////////////////////////////////////////
  // Event wiring
  // //////////////////////////////////////////////////////////////////////
  registerActions() {
    Actions.register(this.scope, {
      "player-open": () => this.ui.openPlayerDrawer(),
      "player-close": () => this.ui.closePlayerDrawer(),
      "player-toggle": () => this.ui.audioPlayer.togglePlay(),
      "player-next": () => this.ui.audioPlayer.skipForward(),
      "player-prev": () => this.ui.audioPlayer.skipBack(),
      "player-shuffle": () => this.ui.audioPlayer.toggleShuffle(),
      "player-seek": (event, element) => this.seekFromPointer(event, element),
      "player-queue-toggle": () => this.toggleQueue(),
      "player-queue-close": () => this.closeQueue(),
      "player-queue-clear": () => this.clearQueue(),
      "player-queue-save": () => this.saveQueueAsPlaylist(),
      "player-speed": () => this.cycleSpeed(),
      "player-sleep": () => this.openSleepMenu(),
      "player-share": () => this.toggleShare(),
      "player-lyrics": () => this.toggleLyrics(),
      "player-video": () => this.ui.videoController?.togglePlayback?.(),
      "queue-play": (event, element) => this.playQueueIndex(Number(element.dataset.queueIndex)),
      "queue-remove": (event, element) => this.removeQueueItem(Number(element.dataset.queueIndex)),
      "queue-save-confirm": () => this.confirmQueuePlaylist(),
      "sleep-set": (event, element) => this.setSleepTimer(Number(element.dataset.sleepMin)),
      "sleep-track": () => this.setSleepTrackEnd(),
      "sleep-off": () => {
        this.clearSleepTimer();
        this.state.modalClose();
      },
      "video-back": () => this.ui.videoController?.close?.(),
      "modal-close": () => this.state.modalClose(),
    });
  }

  bindEvents() {
    const scope = this.scope;

    scope.on(Events.PLAYBACK_STATE, (event) => this.onPlaybackState(event.detail || {}));
    scope.on(Events.PROGRESS, (event) => this.updateProgress(event.detail));
    scope.on(Events.SONG_CHANGE, (event) => this.onSongChange(event.detail || {}));
    scope.on(Events.QUEUE_CHANGE, () => this.onQueueChange());

    Gestures.mediaQuery(scope, "(prefers-reduced-motion: reduce)", (matches) => {
      this.reduceMotion = matches;
      this.state.reduceMotion = matches;
    });
    Gestures.mediaQuery(scope, "(max-width: 768px)", (matches) => {
      this.compact = matches;
      this.state.isCompact = matches;
    });

    const overlay = document.getElementById(ElementIds.PLAYER_DRAWER_OVERLAY);
    if (overlay) {
      scope.listen(overlay, "click", (event) => {
        if (event.target === overlay) this.ui.closePlayerDrawer();
      });
    }

    this.setPlayingUI(!!this.state.isPlaying);
    this.updateProgress();
  }

  onPlaybackState(detail) {
    const reason = detail.reason;
    if (reason === "play" || reason === "pause" || reason === "ended") {
      this.setPlayingUI(!!this.state.isPlaying);
    }
    if (reason === "error") {
      this.applyPlaybackErrorState();
      this.hideCoverBuffer();
    } else if (reason === "buffering") {
      this.showCoverBuffer();
    } else if (reason === "buffered" || reason === "play") {
      this.hideCoverBuffer();
    }
    if (reason === "sleep") {
      this.clearSleepTimer({ silent: true });
      this.state.showToast("Sleep timer ended");
    }
    if (reason === "volume") {
      this.applyPlaybackErrorState();
    }
    this.updateProgress();
  }

  onSongChange(detail) {
    this.ui.videoController?.onSongChange?.();
    this.renderMiniPlayer();
    if (this.state.isDrawerOpen) {
      if (document.getElementById(ElementIds.PLAYER_DRAWER)) this.syncDrawer();
      else this.renderFullPlayer();
    }
    this.updateProgress();
    this.applyPlaybackErrorState();
    this.extractColors(detail.song);
  }

  onQueueChange() {
    if (this.state.isDrawerOpen && document.getElementById(ElementIds.QUEUE_LIST)) {
      this.renderQueueList();
    }
  }

  extractColors(song) {
    const coverUrl = song?.coverUrl;
    if (!coverUrl || !window.colorExtractor) return;
    const token = ++this.colorToken;
    window.colorExtractor
      .extract(coverUrl)
      .then((colors) => {
        if (token !== this.colorToken || !this.scope.active) return;
        window.colorExtractor?.applyPlayer(colors);
        this.updateVisualizerAccent(colors);
      })
      .catch((error) => console.warn("[Player] Colour extraction failed:", error));
  }

  updateVisualizerAccent(colors) {
    if (!colors?.accent) return;
    const [r, g, b] = String(colors.accent).split(" ").map(Number);
    if ([r, g, b].every(Number.isFinite)) this.visualizerAccent = { r, g, b };
  }

  // //////////////////////////////////////////////////////////////////////
  // Mini player and progress
  // //////////////////////////////////////////////////////////////////////
  setPlayingUI(isPlaying) {
    const label = `<span class="miniToggleLabel">${isPlaying ? "Pause" : "Play"}</span>`;
    const playSVG = Icons.player.play(22);
    const pauseSVG = Icons.player.pause(22);

    const miniBtn = document.getElementById(ElementIds.PLAY_PAUSE_MINI);
    if (miniBtn) miniBtn.innerHTML = (isPlaying ? pauseSVG : playSVG) + label;

    window.appShell?.syncRailPlayer?.();

    const drawerBtn = document.getElementById(ElementIds.PLAY_PAUSE_DRAWER);
    if (drawerBtn) {
      drawerBtn.classList.toggle("playing", isPlaying);
      drawerBtn.innerHTML = isPlaying ? Icons.player.pause(32) : Icons.player.play(32);
    }
  }

  updateProgress(detail = null) {
    const state = this.state;
    const currentTime = detail?.currentTime ?? state.currentTime;
    const duration = detail?.duration ?? state.duration;
    const pct = detail?.percent ?? (duration ? (currentTime / duration) * 100 : 0);
    const pctStr = `${Number.isFinite(pct) ? pct : 0}%`;
    const cur = state.formatTime(currentTime);
    const total = state.formatTime(duration);

    const miniProgress = DOM.id(ElementIds.MINI_PROGRESS);
    if (miniProgress) miniProgress.style.width = pctStr;

    const progressFill = document.getElementById(ElementIds.PROGRESS_FILL);
    if (progressFill) progressFill.style.width = pctStr;

    const curEl = DOM.id(ElementIds.DRAWER_CURRENT_TIME);
    if (curEl) curEl.textContent = cur;

    const totalEl = document.getElementById(ElementIds.TOTAL_TIME);
    if (totalEl) totalEl.textContent = total;

    const progressContainer = DOM.id(ElementIds.PROGRESS_CONTAINER);
    if (progressContainer) {
      progressContainer.setAttribute("aria-valuenow", String(Math.round(currentTime || 0)));
      progressContainer.setAttribute("aria-valuemax", String(Math.round(duration || 0)));
      progressContainer.setAttribute("aria-valuetext", `${cur} / ${total}`);
    }

    window.appShell?.syncRailProgress?.(pctStr, cur, total);
  }

  seekFromPointer(event, element) {
    const container = element instanceof Element ? element : DOM.id(ElementIds.PROGRESS_CONTAINER);
    if (!container || event.type !== "click") return;
    const rect = container.getBoundingClientRect();
    if (!rect.width) return;
    const duration = this.state.duration;
    if (!duration) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    this.ui.audioPlayer.seekTo(ratio * duration);
  }

  showCoverBuffer() {
    this.coverBufferVisible = true;
    const cover = document.querySelector("#player-bar-container .mini-cover");
    if (!cover || cover.querySelector(".mini-cover-buffer")) return;

    const overlay = document.createElement("div");
    overlay.className = "mini-cover-buffer";
    const circle = document.createElement("div");
    circle.className = "spnr-circle";
    overlay.appendChild(circle);
    cover.appendChild(overlay);
  }

  hideCoverBuffer() {
    this.coverBufferVisible = false;
    document
      .querySelectorAll("#player-bar-container .mini-cover-buffer")
      .forEach((element) => element.remove());
  }

  applyPlaybackErrorState() {
    const state = this.state;
    const hasError = !!(state.audioError && state.currentSong && state.audioError === state.currentSong.id);

    if (hasError) this.hideCoverBuffer();

    const miniInner = document.querySelector("#player-bar-container .mini-player-inner");
    if (miniInner) miniInner.classList.toggle("audio-missing", hasError);

    [
      "toggle-play-mini",
      "skip-forward-mini",
      "play-pause-drawer",
      "prev-btn",
      "next-btn",
      "shuffle-btn",
      "like-btn",
    ].forEach((id) => {
      const button = document.getElementById(id);
      if (!button) return;
      if (hasError) button.setAttribute("disabled", "");
      else if (state.currentSong) button.removeAttribute("disabled");
      else button.setAttribute("disabled", "");
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Drawer lifecycle
  // //////////////////////////////////////////////////////////////////////
  openDrawer() {
    const wasOpen = this.state.isDrawerOpen;
    this.state.isDrawerOpen = true;
    if (this.removalTimer != null) {
      this.scope.clear(this.removalTimer);
      this.removalTimer = null;
    }
    const overlay = document.getElementById(ElementIds.PLAYER_DRAWER_OVERLAY);
    overlay?.classList.add("open");
    this.renderFullPlayer();
    if (!wasOpen) AppEvents.emit(Events.DRAWER_OPEN, { song: this.state.currentSong });
    window.appShell?.syncRailPlayer?.();
  }

  closeDrawer() {
    if (this.state.isVideoOpen) this.ui.videoController?.close({ resumeAudio: false });
    const wasOpen = this.state.isDrawerOpen;
    this.state.isDrawerOpen = false;
    this.state.isQueueOpen = false;
    this.state.isLyricsOpen = false;

    document.getElementById(ElementIds.PLAYER_DRAWER_OVERLAY)?.classList.remove("open");

    this.disposeDrawerScope();
    const drawer = document.getElementById(ElementIds.PLAYER_DRAWER);
    if (drawer) {
      drawer.classList.remove("open");
      if (this.removalTimer != null) this.scope.clear(this.removalTimer);
      this.removalTimer = this.scope.timeout(() => {
        this.removalTimer = null;
        drawer.remove();
      }, 500);
    }
    if (wasOpen) AppEvents.emit(Events.DRAWER_CLOSE, { song: this.state.currentSong });
    window.appShell?.syncRailPlayer?.();
  }

  disposeDrawerScope() {
    if (this.visualizerFrame != null) {
      cancelAnimationFrame(this.visualizerFrame);
      this.visualizerFrame = null;
    }
    if (this.drawerScope) {
      this.drawerScope.dispose();
      this.drawerScope = null;
    }
  }

  /** Render the mini player markup; controls are handled by delegated actions. */
  renderMiniPlayer() {
    const container = DOM.id(ElementIds.PLAYER_BAR);
    if (!container) return;
    const state = this.state;
    const currentSong = state.currentSong;
    const progress = currentSong && state.duration ? (state.currentTime / state.duration) * 100 : 0;
    const pauseSVG = Icons.player.pause(22);
    const playSVG = Icons.player.play(22);
    const defaultCover = Config.DEFAULT_COVER;
    const artwork = currentSong ? currentSong.coverUrl || defaultCover : defaultCover;
    const title = currentSong ? Utils.esc(currentSong.title) : "MyBeats";
    const artistDisplay = currentSong ? this.ui.artistNameTooltip(currentSong.artistId) : "Music";
    const isFav = currentSong ? this.ui.favorites.isSong(currentSong.id) : false;
    const heart = currentSong
      ? `<button id="fav-mini" type="button" class="heart ${isFav ? "favorited is-favorite" : ""}" data-heart-type="song" data-heart-id="${Utils.esc(currentSong.id)}" aria-label="Favorite song" aria-pressed="${isFav}">${this.ui.likeStatus("song", isFav, false, null)}</button>`
      : '<button id="fav-mini" type="button" class="heart" disabled aria-label="Favorite song"><i class="fa-solid fa-heart not-liked-icon"></i></button>';

    container.innerHTML = `
      <div data-player="mini" class="mini-player">
        <div class="mini-player-inner" id="open-drawer" data-action="player-open" role="button" tabindex="0" aria-label="Open full player">
          <div class="track"><div class="mini-progress" id="mini-progress" style="width: ${progress}%;"></div></div>
          <div class="bar">
            <div class="mini-cover cover"><img src="${Utils.esc(artwork)}" class="mini-cover-img" data-fallback-hide alt=""></div>
            <div class="info">
              <p class="title">${title}</p>
              <p class="sub">${artistDisplay}</p>
            </div>
            <div class="actions">
              ${heart}
              <button id="toggle-play-mini" type="button" class="toggle" data-action="player-toggle" aria-label="${state.isPlaying && currentSong ? "Pause" : "Play"}" ${!currentSong ? "disabled" : ""}>${currentSong ? (state.isPlaying ? pauseSVG : playSVG) : playSVG}<span class="miniToggleLabel">${state.isPlaying && currentSong ? "Pause" : "Play"}</span></button>
              <button id="skip-forward-mini" type="button" data-action="player-next" aria-label="Next track" ${!currentSong ? "disabled" : ""}>${MINI_SKIP_SVG}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.applyPlaybackErrorState();
    if (this.coverBufferVisible) this.showCoverBuffer();
    window.appShell?.syncRailPlayer?.();
  }

  // //////////////////////////////////////////////////////////////////////
  // Full player drawer
  // //////////////////////////////////////////////////////////////////////
  /** Build (or rebuild) the drawer DOM for the current song. */
  renderFullPlayer() {
    const state = this.state;
    const song = state.currentSong;

    if (this.removalTimer != null) {
      this.scope.clear(this.removalTimer);
      this.removalTimer = null;
    }
    this.disposeDrawerScope();
    document.getElementById(ElementIds.PLAYER_DRAWER)?.remove();

    const defaultCover = Config.DEFAULT_COVER;
    const title = song ? Utils.esc(song.title) : "MyBeats";
    const artistDisplay = song ? this.ui.artistNameTooltip(song.artistId) : "Music";
    const artwork = song ? song.coverUrl || defaultCover : defaultCover;
    const progress = song && state.duration ? (state.currentTime / state.duration) * 100 : 0;
    const isPlaying = song ? state.isPlaying : false;
    const isFav = song ? this.ui.favorites.isSong(song.id) : false;
    const disabledAttr = !song ? 'disabled style="opacity:0.5"' : "";
    const pauseSVG = Icons.player.pause(32);
    const playSVG = Icons.player.play(32);

    const heart = song
      ? `<button type="button" class="control-btn ${isFav ? "favorited" : ""}" id="like-btn" data-heart-type="song" data-heart-id="${Utils.esc(song.id)}" aria-label="Favorite song" aria-pressed="${isFav}" ${disabledAttr}>${this.ui.likeStatus("song", isFav, false, null)}</button>`
      : `<button type="button" class="control-btn" id="like-btn" disabled aria-label="Favorite song">${'<i class="fa-solid fa-heart not-liked-icon"></i>'}</button>`;

    document.body.insertAdjacentHTML(
      "beforeend",
      `
      <div data-player="full" class="player-drawer open" id="full-player-drawer">
        <div class="dot-pattern"></div>
        <div class="drawerUpper">
          <div class="drawer-header">
            <button type="button" class="header-btn" id="close-drawer" data-action="player-close" aria-label="Close player">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="18 15 12 9 6 15"/></svg>
            </button>
            <button type="button" class="header-btn" id="queue-toggle" data-action="player-queue-toggle" aria-label="Toggle queue">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
            </button>
          </div>
          <div class="album-art-wrapper" id="album-wrapper" data-action="player-toggle" role="button" tabindex="0" aria-label="Play or pause">
            <img src="${Utils.esc(artwork)}" alt="${title}" class="album-art" data-fallback-hide>
          </div>
          <div class="meta">
            <h1 class="title">${title}</h1>
            <p class="sub">${artistDisplay}</p>
          </div>
          <canvas id="visualizer" aria-hidden="true"></canvas>
        </div>
        <div class="control-panel">
          <div class="extra-controls">
            <button type="button" class="control-btn" id="share-btn" data-action="player-share" aria-label="Share" ${disabledAttr}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            </button>
            <button type="button" class="control-btn" id="video-btn" data-action="player-video" aria-label="Watch Video" title="Watch Video" ${disabledAttr}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="3"/><polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none"/><path d="M16 10l5-3v10l-5-3"/></svg>
            </button>
            <button type="button" class="speed-btn" id="speed-btn" data-action="player-speed" aria-label="Playback speed" ${disabledAttr}>${state.playbackRate}x</button>
            <button type="button" class="control-btn" id="sleep-btn" data-action="player-sleep" aria-label="Sleep Timer" ${disabledAttr}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </button>
          </div>
          <div class="progress-container" id="progress-container" data-action="player-seek" role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0" aria-valuenow="${Math.round(state.currentTime || 0)}" aria-valuemax="${Math.round(state.duration || 0)}" aria-valuetext="${state.formatTime(state.currentTime)} / ${state.formatTime(state.duration)}">
            <div class="progress-bar-bg"><div class="progress-bar-fill" id="progress-fill" style="width: ${progress}%; background: var(--playerAccent);"></div></div>
            <div class="time-display">
              <span id="drawer-current-time">${song ? state.formatTime(state.currentTime) : "0:00"}</span>
              <span id="total-time">${song ? state.formatTime(state.duration) : "0:00"}</span>
            </div>
          </div>
          <div class="controls">
            <button type="button" class="control-btn ${state.isShuffled ? "active" : ""}" id="shuffle-btn" data-action="player-shuffle" aria-label="Shuffle" ${disabledAttr}>${Icons.player.shuffle(22)}</button>
            <button type="button" class="control-btn" id="prev-btn" data-action="player-prev" aria-label="Previous track" ${disabledAttr}>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="28" height="28"><path opacity=".4" fill="currentColor" d="M64 208.1l0 95.7 258 169.6c12.3 8.1 28 8.8 41 1.8s21-20.5 21-35.2l0-368c0-14.7-8.1-28.2-21-35.2s-28.7-6.3-41 1.8L64 208.1z"/><path fill="currentColor" d="M32 32l0 0C14.3 32 0 46.3 0 64L0 448c0 17.7 14.3 32 32 32l0 0c17.7 0 32-14.3 32-32L64 64c0-17.7-14.3-32-32-32z"/></svg>
            </button>
            <button type="button" class="play-btn ${isPlaying ? "playing" : ""}" id="play-pause-drawer" data-action="player-toggle" aria-label="${isPlaying ? "Pause" : "Play"}" ${disabledAttr}>${isPlaying ? pauseSVG : playSVG}</button>
            <button type="button" class="control-btn" id="next-btn" data-action="player-next" aria-label="Next track" ${disabledAttr}>
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" width="28" height="28"><path opacity=".4" fill="currentColor" d="M0 72L0 440c0 14.7 8.1 28.2 21 35.2s28.7 6.3 41-1.8l258-169.6 0-95.7-258-169.6c-12.3-8.1-28-8.8-41-1.8S0 57.3 0 72z"/><path fill="currentColor" d="M352 32l0 0c17.7 0 32 14.3 32 32l0 384c0 17.7-14.3 32-32 32l0 0c-17.7 0-32-14.3-32-32l0-384c0-17.7 14.3-32 32-32z"/></svg>
            </button>
            ${heart}
          </div>
        </div>
        <div class="queue-modal ${state.isQueueOpen ? "open" : ""}" id="queue-modal" role="dialog" aria-label="Playback queue">
          <div class="drag-handle"></div>
          <div class="queue-header">
            <h3 class="title">Up Next</h3>
            <div class="queue-header-actions">
              <button type="button" class="queue-action-btn" id="queue-save-playlist" data-action="player-queue-save" title="Save remaining queue as a playlist">Save as Playlist</button>
              <button type="button" class="queue-action-btn" id="queue-clear" data-action="player-queue-clear" title="Clear upcoming songs">Clear</button>
              <button type="button" class="control-btn" id="close-queue" data-action="player-queue-close" aria-label="Close queue">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
          </div>
          <div class="queue-list scroll-contain" id="queue-list"></div>
        </div>
        <div class="lyrics-overlay ${state.isLyricsOpen ? "visible" : ""}" id="lyrics-overlay" data-action="player-lyrics" role="button" tabindex="0">
          <div class="lyrics-text"><p>Lyrics will appear here</p><p class="hint">Tap anywhere to close</p></div>
        </div>
      </div>
    `
    );

    this.drawerScope = AppEvents.scope("player-drawer");
    const drawer = document.getElementById(ElementIds.PLAYER_DRAWER);
    this.bindDrawer(drawer);
    this.renderQueueList();
    this.applyPlaybackErrorState();
    this.updateSleepBadge();

    if (song) this.setupVisualizer();
    this.updateProgress();
  }

  bindDrawer(drawer) {
    if (!drawer) return;
    const scope = this.drawerScope;

    // Swipe horizontally to skip tracks, up to open the queue, down to close.
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    scope.listen(drawer, "touchstart", (event) => {
      const touch = event.changedTouches[0];
      if (!touch) return;
      touchStartX = touch.screenX;
      touchStartY = touch.screenY;
      touchStartTime = performance.now();
    }, { passive: true });
    scope.listen(drawer, "touchend", (event) => {
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.screenX - touchStartX;
      const dy = touch.screenY - touchStartY;
      const dt = Math.max(1, performance.now() - touchStartTime);
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(".queue-list, .progress-container, .queue-modal")) return;

      if (absDx > absDy && absDx > 50) {
        const velocity = absDx / dt;
        if (velocity > 0.4 || absDx > 120) {
          if (dx > 0) this.ui.audioPlayer.skipBack();
          else this.ui.audioPlayer.skipForward();
        }
        return;
      }
      if (dy < -80 && absDy > absDx) {
        this.openQueue();
        return;
      }
      if (dy > 80 && absDy > absDx && touchStartY < drawer.getBoundingClientRect().top + 120) {
        this.ui.closePlayerDrawer();
      }
    }, { passive: true });

    scope.listen(drawer, "keydown", (event) => {
      const slider = event.target instanceof Element
        ? event.target.closest("[data-action='player-seek']")
        : null;
      if (!slider) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        const direction = event.key === "ArrowLeft" ? -1 : 1;
        this.ui.audioPlayer.seekBy(direction * 5);
      } else if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        this.ui.audioPlayer.seekTo(0);
      } else if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        this.ui.audioPlayer.seekTo(this.state.duration);
      }
    });

    const wrapper = drawer.querySelector("#album-wrapper");
    if (wrapper) {
      Gestures.longPress(scope, wrapper, {
        selector: "#album-wrapper",
        delay: 550,
        ignore: "[data-heart-type], [data-action]:not(#album-wrapper)",
        onPress: () => {
          if (this.state.isVideoOpen) return;
          try {
            navigator.vibrate?.(15);
          } catch {
            /* vibration unavailable */
          }
          this.ui.videoController?.togglePlayback?.();
        },
      });
    }

    const host = drawer.querySelector(".yt-player-host");
    if (host) {
      let sx = 0;
      let sy = 0;
      let st = 0;
      scope.listen(host, "touchstart", (event) => {
        const touch = event.changedTouches[0];
        if (!touch) return;
        sx = touch.screenX;
        sy = touch.screenY;
        st = performance.now();
      }, { passive: true });
      scope.listen(host, "touchend", (event) => {
        const touch = event.changedTouches[0];
        if (!touch) return;
        const dx = touch.screenX - sx;
        const dy = touch.screenY - sy;
        const dt = Math.max(1, performance.now() - st);
        if (dy > 90 && Math.abs(dy) > Math.abs(dx) && dy / dt > 0.35) {
          this.ui.videoController?.close?.();
        }
      }, { passive: true });
    }

    const list = drawer.querySelector("#queue-list");
    if (list) this.bindQueueList(list, scope);
    this.renderVideoInfo(drawer);
    this.ui.videoController?.updateDrawerUI?.();
  }

  /** Soft-update the open drawer after a song or state change. */
  syncDrawer() {
    const drawer = document.getElementById(ElementIds.PLAYER_DRAWER);
    const state = this.state;
    const song = state.currentSong;
    if (!drawer || !song) return;

    const titleEl = drawer.querySelector(".meta .title");
    if (titleEl) titleEl.textContent = song.title;

    const subEl = drawer.querySelector(".meta .sub");
    if (subEl) subEl.innerHTML = this.ui.artistNameTooltip(song.artistId);

    const art = drawer.querySelector(".album-art");
    const artwork = song.coverUrl || Config.DEFAULT_COVER;
    if (art && art.getAttribute("src") !== artwork) art.setAttribute("src", artwork);

    const fill = drawer.querySelector("#progress-fill");
    if (fill) fill.style.width = `${state.duration ? (state.currentTime / state.duration) * 100 : 0}%`;

    const playBtn = drawer.querySelector("#play-pause-drawer");
    if (playBtn) {
      playBtn.classList.toggle("playing", state.isPlaying);
      playBtn.innerHTML = state.isPlaying ? Icons.player.pause(32) : Icons.player.play(32);
    }
    const shuffleBtn = drawer.querySelector("#shuffle-btn");
    if (shuffleBtn) shuffleBtn.classList.toggle("active", state.isShuffled);

    const speedBtn = drawer.querySelector("#speed-btn");
    if (speedBtn) {
      speedBtn.textContent = `${state.playbackRate}x`;
      speedBtn.classList.toggle("active", state.playbackRate !== 1);
    }

    const heart = drawer.querySelector("#like-btn");
    if (heart) {
      heart.dataset.heartId = song.id;
      window.heartManager?.sync("song", song.id);
    }

    if (!state.isVideoOpen) {
      drawer.querySelector("#album-wrapper")?.classList.remove("video-mode");
    }
    this.renderVideoInfo(drawer);
    this.applyPlaybackErrorState();
    this.renderQueueList();
    this.updateSleepBadge();
    this.updateProgress();
  }

  renderVideoInfo(drawer) {
    const info = this.state.videoInfo;
    let bar = drawer.querySelector(".video-info-bar");
    if (!info || !this.state.isVideoOpen) {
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
    const videoUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(info.videoId)}`;
    bar.innerHTML = `
      <div class="video-info-text">
        <span class="video-info-label">Now Playing Video</span>
        <span class="video-info-title">${Utils.esc(info.title || "")}</span>
        <span class="video-info-channel">${Utils.esc(info.channel || "")}</span>
      </div>
      <div class="video-info-actions">
        <button type="button" class="video-info-btn" data-video-back data-action="video-back" title="Back to audio">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          <span>Audio</span>
        </button>
        <a class="video-info-btn" href="${videoUrl}" target="_blank" rel="noopener noreferrer" title="Open on YouTube">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
          <span>YouTube</span>
        </a>
      </div>
    `;
  }

  // //////////////////////////////////////////////////////////////////////
  // Queue
  // //////////////////////////////////////////////////////////////////////
  bindQueueList(list, scope) {
    // Row selection on single click, playback on double-click / double-tap.
    scope.listen(list, "click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const row = target.closest("[data-song-row]");
      if (!row || Delegate.fromControl(event, row)) return;
      list.querySelectorAll("[data-song-row].is-selected").forEach((element) => {
        if (element !== row) element.classList.remove("is-selected");
      });
      row.classList.add("is-selected");
    });
    scope.listen(list, "dblclick", (event) => {
      const row = Delegate.match(event, "[data-song-row][data-song-id]", list);
      if (!row || Delegate.fromControl(event, row)) return;
      const index = Number(row.dataset.queueIndex);
      if (Number.isInteger(index)) this.playQueueIndex(index);
    });
    Gestures.doubleTap(scope, list, {
      selector: "[data-song-row][data-song-id]",
      ignore: Delegate.controls,
      onDoubleTap: (event, row) => {
        const index = Number(row.dataset.queueIndex);
        if (Number.isInteger(index)) this.playQueueIndex(index);
      },
    });
    scope.listen(list, "keydown", (event) => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest("[data-song-row][data-song-id]");
      if (!row || !list.contains(row)) return;
      if (target !== row) return;
      event.preventDefault();
      const index = Number(row.dataset.queueIndex);
      if (!Number.isInteger(index)) return;
      if (event.key === "Enter") this.playQueueIndex(index);
      else {
        list.querySelectorAll("[data-song-row].is-selected").forEach((element) => {
          if (element !== row) element.classList.remove("is-selected");
        });
        row.classList.add("is-selected");
      }
    });

    scope.listen(list, "dragstart", (event) => {
      const row = event.target instanceof Element ? event.target.closest(".queue-item") : null;
      if (!row) return;
      const index = Number(row.dataset.queueIndex);
      this.dragQueueIdx = Number.isInteger(index) ? index : null;
      row.classList.add("dragging");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        try {
          event.dataTransfer.setData("text/plain", String(index));
        } catch {
          /* dataTransfer unavailable */
        }
      }
    });
    scope.listen(list, "dragend", (event) => {
      event.target instanceof Element && event.target.closest(".queue-item")?.classList.remove("dragging");
      this.dragQueueIdx = null;
    });
    scope.listen(list, "dragover", (event) => {
      const row = event.target instanceof Element ? event.target.closest(".queue-item") : null;
      if (!row) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    });
    scope.listen(list, "drop", (event) => {
      const row = event.target instanceof Element ? event.target.closest(".queue-item") : null;
      if (!row) return;
      event.preventDefault();
      let from = this.dragQueueIdx;
      if (from == null) {
        const parsed = parseInt(event.dataTransfer?.getData("text/plain"), 10);
        from = Number.isInteger(parsed) ? parsed : null;
      }
      const to = Number(row.dataset.queueIndex);
      if (from != null && Number.isInteger(to) && from !== to) this.moveQueueItem(from, to);
    });
  }

  renderQueueList() {
    const list = document.getElementById(ElementIds.QUEUE_LIST);
    if (!list) return;
    const state = this.state;
    list.innerHTML = "";

    if (!state.queue.length) {
      list.innerHTML = '<div class="empty">Queue is empty</div>';
      return;
    }

    const fragment = document.createDocumentFragment();
    state.queue.forEach((song, index) => {
      const item = document.createElement("div");
      item.className = `queue-item ${index === state.queueIndex ? "active" : ""}`;
      item.draggable = true;
      item.dataset.queueIndex = String(index);
      item.dataset.songRow = "";
      item.dataset.songId = String(song.id);
      item.setAttribute("role", "button");
      item.tabIndex = 0;

      const active = index === state.queueIndex;
      const indicator = active
        ? '<div class="now-playing-indicator"><div class="bar-anim"></div><div class="bar-anim"></div><div class="bar-anim"></div></div>'
        : `<span class="num">${index + 1}</span>`;
      const cover = song.coverUrl || Config.DEFAULT_COVER;

      item.innerHTML = `
        <span class="queue-drag-handle" title="Drag to reorder">${Icons.general.dragHandle(14)}</span>
        <img src="${Utils.esc(cover)}" class="queue-item-thumb" alt="" loading="lazy">
        <div class="queue-item-info"><div class="queue-item-title">${Utils.esc(song.title)}</div><div class="queue-item-artist">${Utils.esc(song.artist)}</div></div>
        <button type="button" class="queue-item-play" data-action="queue-play" data-queue-index="${index}" title="Play now" aria-label="Play ${Utils.esc(song.title)}">${Icons.player.play(14)}</button>
        ${indicator}
        <button type="button" class="queue-item-remove" data-action="queue-remove" data-queue-index="${index}" title="Remove from queue" aria-label="Remove ${Utils.esc(song.title)} from queue">${Icons.general.close(12)}</button>
      `;
      fragment.appendChild(item);
    });
    list.appendChild(fragment);
  }

  playQueueIndex(index) {
    const state = this.state;
    if (!Number.isInteger(index) || index < 0 || index >= state.queue.length) return;
    const song = state.queue[index];
    this.ui.audioPlayer.playSong(song, state.queue, true, "queue");
    this.closeQueue();
  }

  moveQueueItem(from, to) {
    const state = this.state;
    if (from < 0 || from >= state.queue.length || to < 0 || to >= state.queue.length) return;
    const [moved] = state.queue.splice(from, 1);
    state.queue.splice(to, 0, moved);

    if (state.queueIndex === from) state.queueIndex = to;
    else if (from < state.queueIndex && to >= state.queueIndex) state.queueIndex--;
    else if (from > state.queueIndex && to <= state.queueIndex) state.queueIndex++;

    AppEvents.emit(Events.QUEUE_CHANGE, {
      queue: state.queue,
      index: state.queueIndex,
      action: "move",
      source: "player",
    });
  }

  removeQueueItem(index) {
    const state = this.state;
    if (!Number.isInteger(index) || index < 0 || index >= state.queue.length) return;
    const wasCurrent = index === state.queueIndex;
    state.queue.splice(index, 1);

    if (wasCurrent) {
      state.queueIndex = Math.min(index, state.queue.length - 1);
      this.audioStopIfEmpty();
    } else if (index < state.queueIndex) {
      state.queueIndex--;
    }

    AppEvents.emit(Events.QUEUE_CHANGE, {
      queue: state.queue,
      index: state.queueIndex,
      action: "remove",
      source: "player",
    });
    state.showToast("Removed from queue");
  }

  audioStopIfEmpty() {
    const state = this.state;
    if (state.queue.length || !state.currentSong) return;
    state.queue = [state.currentSong];
    state.queueIndex = 0;
  }

  clearQueue() {
    const state = this.state;
    const current = state.queue[state.queueIndex] || state.currentSong;
    state.queue = current ? [current] : [];
    state.queueIndex = current ? 0 : -1;
    AppEvents.emit(Events.QUEUE_CHANGE, {
      queue: state.queue,
      index: state.queueIndex,
      action: "clear",
      source: "player",
    });
    state.showToast("Queue cleared");
  }

  /** Save every upcoming queue item as a new playlist. */
  saveQueueAsPlaylist() {
    const state = this.state;
    const remaining = state.queue.slice(Math.max(0, state.queueIndex + 1));
    if (!remaining.length) {
      state.showToast("No upcoming songs to save");
      return;
    }

    state.modalOpen(`
      <div data-modal="save-queue" class="saveQueue">
        <div class="head"><h2 class="title">Save Queue as Playlist</h2>
          <button type="button" data-action="modal-close" class="close" aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
        </div>
        <p class="note">${remaining.length} upcoming song${remaining.length === 1 ? "" : "s"} will be saved.</p>
        <input type="text" id="save-queue-playlist-name" placeholder="Playlist name" class="input" maxlength="80">
        <button type="button" id="save-queue-playlist-confirm" data-action="queue-save-confirm" class="cta">Save Playlist</button>
      </div>
    `);
    const input = document.getElementById(ElementIds.SAVE_QUEUE_NAME);
    input?.focus();
  }

  confirmQueuePlaylist() {
    const state = this.state;
    const name = document.getElementById(ElementIds.SAVE_QUEUE_NAME)?.value.trim();
    if (!name) {
      state.showToast("Please enter a playlist name", "warning");
      return;
    }
    const remaining = state.queue.slice(Math.max(0, state.queueIndex + 1));
    if (!remaining.length) {
      state.modalClose();
      state.showToast("No upcoming songs to save");
      return;
    }
    const created = window.favoritesPlaylists?.createPlaylist({
      name,
      description: "Up Next Queue songlist saved as a playlist to listen later.",
      tags: [],
      songs: remaining.map((song) => Utils.id(song.id)),
    });
    state.modalClose();
    if (created) state.showToast(`Playlist <b>${Utils.esc(name)}</b> created`);
  }

  toggleQueue() {
    if (!this.state.isDrawerOpen) {
      this.ui.openPlayerDrawer();
      this.openQueue();
      return;
    }
    this.state.isQueueOpen = !this.state.isQueueOpen;
    document.getElementById(ElementIds.QUEUE_MODAL)?.classList.toggle("open", this.state.isQueueOpen);
    if (this.state.isQueueOpen) this.renderQueueList();
  }

  openQueue() {
    if (!this.state.isDrawerOpen) this.ui.openPlayerDrawer();
    if (this.state.isQueueOpen) return;
    this.state.isQueueOpen = true;
    document.getElementById(ElementIds.QUEUE_MODAL)?.classList.add("open");
    this.renderQueueList();
  }

  closeQueue() {
    this.state.isQueueOpen = false;
    document.getElementById(ElementIds.QUEUE_MODAL)?.classList.remove("open");
  }

  toggleLyrics() {
    this.state.isLyricsOpen = !this.state.isLyricsOpen;
    document.getElementById(ElementIds.LYRICS_OVERLAY)?.classList.toggle("visible", this.state.isLyricsOpen);
  }

  toggleShare() {
    const song = this.state.currentSong;
    if (!song) return;
    const url = `${window.location.origin}/artist/${song.artistId}/album/${song.albumId}?song=${song.id}`;
    if (navigator.share) {
      navigator.share({ title: song.title, text: `Listen to ${song.title} by ${song.artist}`, url })
        .catch((error) => {
          if (error?.name !== "AbortError") this.ui.state.showToast("Could not share this song", "error");
        });
    } else if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url)
        .then(() => this.ui.state.showToast("Link copied to clipboard"))
        .catch(() => this.ui.state.showToast("Could not copy the link", "error"));
    } else {
      this.ui.state.showToast("Sharing is not supported in this browser", "warning");
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Playback speed, sleep timer and sharing
  // //////////////////////////////////////////////////////////////////////
  cycleSpeed() {
    const speeds = [0.5, 1, 1.5, 2];
    const index = (speeds.indexOf(this.state.playbackRate) + 1) % speeds.length;
    this.state.playbackRate = speeds[index];
    this.ui.audioPlayer.audio.playbackRate = this.state.playbackRate;

    const button = document.getElementById(ElementIds.SPEED_BUTTON);
    if (button) {
      button.textContent = `${this.state.playbackRate}x`;
      button.classList.toggle("active", this.state.playbackRate !== 1);
    }
  }

  openSleepMenu() {
    const state = this.state;
    const minutes = [5, 15, 30, 45, 60];
    const activeMin = state.sleepTimerEndsAt
      ? Math.round((state.sleepTimerEndsAt - Date.now()) / 60000)
      : null;

    state.modalOpen(`
      <div data-modal="sleep" class="sleep-menu">
        <div class="head"><h2 class="title">Sleep Timer</h2>
          <button type="button" data-action="modal-close" class="close" aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
        </div>
        <div data-list="options" class="sleep-options">
          ${minutes.map((m) => `<button type="button" class="sleep-option ${activeMin === m ? "active" : ""}" data-action="sleep-set" data-sleep-min="${m}"><span class="sleep-option-label">${m} minutes</span></button>`).join("")}
          <button type="button" class="sleep-option ${state.sleepTimerTrackEnd ? "active" : ""}" data-action="sleep-track" data-sleep-track="1"><span class="sleep-option-label">End of current track</span></button>
          <button type="button" class="sleep-option sleep-option-off" data-action="sleep-off" data-sleep-off="1"><span class="sleep-option-label">Off</span></button>
        </div>
      </div>
    `);
  }

  setSleepTimer(minutes) {
    const state = this.state;
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.clearSleepTimer({ silent: true });

    const ms = minutes * 60 * 1000;
    state.sleepTimerEndsAt = Date.now() + ms;
    state.sleepTimerId = this.scope.timeout(() => this.fireSleepTimer(), ms);

    document.getElementById(ElementIds.SLEEP_BUTTON)?.classList.add("active");
    this.startSleepBadge();
    state.modalClose();
    state.showToast(`Sleep timer: ${minutes} min`);
  }

  setSleepTrackEnd() {
    const state = this.state;
    this.clearSleepTimer({ silent: true });
    state.sleepTimerTrackEnd = true;
    document.getElementById(ElementIds.SLEEP_BUTTON)?.classList.add("active");
    this.updateSleepBadge();
    state.modalClose();
    state.showToast("Sleep timer: stops after the current track");
  }

  clearSleepTimer({ silent = false } = {}) {
    const state = this.state;
    if (state.sleepTimerId != null) {
      this.scope.clear(state.sleepTimerId);
      state.sleepTimerId = null;
    }
    state.sleepTimerEndsAt = null;
    state.sleepTimerTrackEnd = false;

    if (this.sleepBadgeTimer != null) {
      this.scope.clear(this.sleepBadgeTimer);
      this.sleepBadgeTimer = null;
    }
    document.getElementById(ElementIds.SLEEP_BUTTON)?.classList.remove("active");
    this.updateSleepBadge();
    if (!silent) state.showToast("Sleep timer off");
  }

  fireSleepTimer() {
    const state = this.state;
    state.sleepTimerId = null;
    state.sleepTimerEndsAt = null;
    if (state.isPlaying) this.ui.audioPlayer.togglePlay();
    this.clearSleepTimer({ silent: true });
    state.showToast("Sleep timer ended");
  }

  startSleepBadge() {
    if (this.sleepBadgeTimer != null) this.scope.clear(this.sleepBadgeTimer);
    this.updateSleepBadge();
    this.sleepBadgeTimer = this.scope.interval(() => this.updateSleepBadge(), 1000);
  }

  updateSleepBadge() {
    const button = document.getElementById(ElementIds.SLEEP_BUTTON);
    if (!button) return;
    const state = this.state;
    let badge = button.querySelector(".sleep-badge");
    const remaining = state.sleepTimerEndsAt ? Math.max(0, state.sleepTimerEndsAt - Date.now()) : null;
    if (remaining == null && !state.sleepTimerTrackEnd) {
      badge?.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "sleep-badge";
      button.appendChild(badge);
    }
    badge.textContent = state.sleepTimerTrackEnd ? "track" : Utils.fmtTime(Math.ceil(remaining / 1000));
  }

  // //////////////////////////////////////////////////////////////////////
  // Visualizer (drawer-scoped; shares one audio analyser)
  // //////////////////////////////////////////////////////////////////////
  ensureAnalyser() {
    if (this.analyser) return this.analyser;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      this.audioContext = this.audioContext || new Ctor();
      const source = this.audioContext.createMediaElementSource(this.ui.audioPlayer.audio);
      const analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      analyser.connect(this.audioContext.destination);
      this.analyser = analyser;
      this.dataArray = new Uint8Array(analyser.frequencyBinCount);
    } catch (error) {
      this.analyser = null;
      this.dataArray = null;
    }
    return this.analyser;
  }

  setupVisualizer() {
    const canvas = document.getElementById(ElementIds.VISUALIZER);
    const scope = this.drawerScope;
    if (!canvas || !scope) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let width = 0;
    let height = 0;

    const resize = () => {
      width = canvas.offsetWidth;
      height = canvas.offsetHeight;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    scope.resize(canvas, resize);

    const analyser = this.ensureAnalyser();
    const dataArray = this.dataArray;
    if (this.audioContext?.state === "suspended") this.audioContext.resume().catch(() => {});
    const barCount = 30;
    const barTargets = new Float32Array(barCount);
    const barCurrent = new Float32Array(barCount);

    let lastFrame = 0;
    const draw = (time) => {
      if (!scope.active) {
        this.visualizerFrame = null;
        return;
      }
      this.visualizerFrame = requestAnimationFrame(draw);
      if (time - lastFrame < 32) return;
      lastFrame = time;

      const idle = document.documentElement.dataset.userIdle === "true";
      if (idle) return;

      // Resolve the current accent colour from CSS so theme changes apply live.
      const accentRaw = getComputedStyle(document.documentElement).getPropertyValue("--playerAccent");
      let rgb = this.visualizerAccent;
      const parts = accentRaw.trim().split(/[\s,]+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        rgb = { r: parts[0], g: parts[1], b: parts[2] };
      }

      ctx.clearRect(0, 0, width, height);
      if (!this.state.isPlaying) return;

      if (analyser && dataArray) {
        analyser.getByteFrequencyData(dataArray);
        const step = dataArray.length / barCount;
        for (let i = 0; i < barCount; i++) {
          let sum = 0;
          const start = Math.floor(i * step);
          const end = Math.max(start + 1, Math.floor((i + 1) * step));
          for (let j = start; j < end; j++) sum += dataArray[j];
          barTargets[i] = sum / Math.max(1, end - start) / 255;
        }
      } else if (this.reduceMotion) {
        for (let i = 0; i < barCount; i++) barTargets[i] = 0.25 + (i % 3) * 0.05;
      } else {
        const t = time / 1000;
        for (let i = 0; i < barCount; i++) {
          barTargets[i] =
            Math.sin(t * 2 + i * 0.4) * 0.3
            + Math.sin(t * 3.5 + i * 0.7) * 0.2
            + Math.sin(t * 1.2 + i * 0.2) * 0.15
            + 0.35;
        }
      }

      const lerp = this.reduceMotion ? 1 : 0.12;
      for (let i = 0; i < barCount; i++) {
        barCurrent[i] += (barTargets[i] - barCurrent[i]) * lerp;
      }

      const halfBars = Math.floor(barCount / 2);
      const barWidth = width / barCount;
      const centerX = width / 2;
      for (let i = 0; i < halfBars; i++) {
        const h = Math.max(0, barCurrent[i]) * height * 0.85;
        if (h < 1) continue;
        const xLeft = centerX - (i + 1) * barWidth;
        const xRight = centerX + i * barWidth;
        const y = height - h;
        const gradient = ctx.createLinearGradient(0, y, 0, height);
        gradient.addColorStop(0, `rgba(${rgb.r},${rgb.g},${rgb.b}, 0)`);
        gradient.addColorStop(0.5, `rgba(${rgb.r},${rgb.g},${rgb.b}, 0.25)`);
        gradient.addColorStop(1, `rgba(${rgb.r},${rgb.g},${rgb.b}, 0.55)`);
        ctx.fillStyle = gradient;
        const w = Math.max(1, barWidth - 2);
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(xLeft, y, w, h, [3, 3, 0, 0]);
          ctx.roundRect(xRight, y, w, h, [3, 3, 0, 0]);
        } else {
          ctx.rect(xLeft, y, w, h);
          ctx.rect(xRight, y, w, h);
        }
        ctx.fill();
      }
    };

    this.visualizerFrame = requestAnimationFrame(draw);
  }
}
