/**
 * core/persistence.js — Playback persistence
 * ---------------------------------------------------------------------------
 * Restores the last session (song, queue, position, volume, modes) from
 * localStorage and keeps it up to date while the app runs.
 */

class PersistenceManager {
  constructor(state, audioPlayer) {
    this.state = state;
    this.audioPlayer = audioPlayer;
    this.saveThrottle = null;
    this.lastSavedTime = 0;
    this.hasRestored = false;

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => this.restore());
    } else {
      setTimeout(() => this.restore(), 50);
    }

    this.bind();
  }

  // //////////////////////////////////////////////////////////////////////
  // Restore
  // //////////////////////////////////////////////////////////////////////
  restore() {
    if (this.hasRestored) return;
    this.hasRestored = true;

    try {
      const volume = localStorage.getItem(StorageKeys.VOLUME);
      if (volume !== null) {
        this.state.volume = parseFloat(volume);
        this.audioPlayer.setVolume(this.state.volume);
      }

      const muted = localStorage.getItem(StorageKeys.MUTED);
      if (muted !== null) {
        this.state.isMuted = muted === "true";
        this.audioPlayer.audio.volume = this.state.isMuted ? 0 : this.state.volume;
      }

      const rate = localStorage.getItem(StorageKeys.PLAYBACK_RATE);
      if (rate !== null) {
        this.state.playbackRate = parseFloat(rate);
        this.audioPlayer.audio.playbackRate = this.state.playbackRate;
      }

      const repeat = localStorage.getItem(StorageKeys.REPEAT_MODE);
      if (repeat !== null) this.state.repeatMode = repeat;

      const shuffled = localStorage.getItem(StorageKeys.SHUFFLED);
      if (shuffled !== null) this.state.isShuffled = shuffled === "true";

      this.restoreQueue();
      this.restoreRecentlyPlayed();

      if (window.uiManager) {
        if (this.state.isDrawerOpen) window.uiManager.updateFullPlayer();
        window.uiManager.updateMiniPlayer();
      }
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

    if (!queue.length || index < 0 || index >= queue.length) return;
    if (song.id != queue[index]?.id) return;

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

    try {
      this.state.recentlyPlayed = JSON.parse(recent);
    } catch {}
  }

  // //////////////////////////////////////////////////////////////////////
  // Save
  // //////////////////////////////////////////////////////////////////////
  bind() {
    const audio = this.audioPlayer.audio;

    audio.addEventListener("play", () => this.save());
    audio.addEventListener("pause", () => this.save());

    audio.addEventListener("timeupdate", () => {
      const now = Date.now();
      if (now - this.lastSavedTime > 2000) {
        this.lastSavedTime = now;
        this.saveTime();
      }
    });

    window.addEventListener("beforeunload", () => this.save(true));

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.save(true);
    });

    this.wrap("playSong", () => this.save());
    this.wrap("skipForward", () => this.save());
    this.wrap("skipBack", () => this.save());
    this.wrap("setVolume", () => this.saveVolume());
    this.wrap("toggleMute", () => this.saveVolume());
    this.wrap("cycleRepeat", () => this.saveMode());
    this.wrap("toggleShuffle", () => this.saveMode());
  }

  /** Run `afterHook` after `audioPlayer[methodName]` is called. */
  wrap(methodName, afterHook) {
    const original = this.audioPlayer[methodName];
    if (typeof original !== "function") return;

    this.audioPlayer[methodName] = function (...args) {
      const result = original.apply(this, args);
      afterHook();
      return result;
    };
  }

  save(immediate = false) {
    if (!this.state.currentSong) return;

    const doSave = () => {
      try {
        localStorage.setItem(StorageKeys.LAST_SONG, JSON.stringify(this.state.currentSong));
        localStorage.setItem(StorageKeys.QUEUE, JSON.stringify(this.state.queue));
        localStorage.setItem(StorageKeys.QUEUE_INDEX, this.state.queueIndex.toString());
        localStorage.setItem(StorageKeys.IS_PLAYING, this.state.isPlaying.toString());
        localStorage.setItem(
          StorageKeys.RECENTLY_PLAYED,
          JSON.stringify(this.state.recentlyPlayed)
        );

        this.saveTime();
        this.saveVolume();
        this.saveMode();
      } catch (error) {
        console.warn("[Persistence] Save failed:", error);
      }
    };

    if (immediate) {
      doSave();
      return;
    }

    clearTimeout(this.saveThrottle);
    this.saveThrottle = setTimeout(doSave, 200);
  }

  saveTime() {
    if (!this.audioPlayer.audio) return;
    localStorage.setItem(
      StorageKeys.CURRENT_TIME,
      this.audioPlayer.audio.currentTime.toString()
    );
  }

  saveVolume() {
    localStorage.setItem(StorageKeys.VOLUME, this.state.volume.toString());
    localStorage.setItem(StorageKeys.MUTED, this.state.isMuted.toString());
    localStorage.setItem(StorageKeys.PLAYBACK_RATE, this.state.playbackRate.toString());
  }

  saveMode() {
    localStorage.setItem(StorageKeys.REPEAT_MODE, this.state.repeatMode);
    localStorage.setItem(StorageKeys.SHUFFLED, this.state.isShuffled.toString());
  }
}
