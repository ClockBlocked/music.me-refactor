/**
 * boot.js — Application bootstrap
 * ---------------------------------------------------------------------------
 * Runs after index.html has fetched the library index and wires the app
 * together. The phases below execute in dependency order from `start()`:
 *
 *   1. Global instances      State, audio engine, popups, caches
 *   2. Offline helpers       Service-worker messages and album toggles
 *   3. Sharing helpers       Share links and the clipboard fallback
 *   4. Keyboard shortcuts    Player transport keys
 *   5. Runtime               Persistence, Media Session, controllers
 *   6. Window API            Functions referenced by generated markup
 *   7. Library               MusicStore loader, UI manager, page actions
 *   8. Startup              Ordered entry point
 *
 * Window-level functions are intentional: markup rendered by the route
 * modules calls them from inline handlers.
 */

jQuery(function ($) {
  "use strict";

  // ////////////////////////////////////////////////////////////////////////
  // Constants
  // ////////////////////////////////////////////////////////////////////////
  const SEEK_STEP_SECONDS = 10;
  const PLAYLIST_NAME_MAX = 120;
  const FETCH_TIMEOUT_MS = 12000;
  const FETCH_RETRIES = 1;
  const ARTWORK_SIZE = { cover: 320, portrait: 160 };

  const BASE = resolveBase();
  const LIBRARY_URL = `${BASE}/library`;
  const ALBUM_SHARE_SELECTOR = `#${ElementIds.ALBUM_SHARE}`;

  // ////////////////////////////////////////////////////////////////////////
  // Global instances
  // ////////////////////////////////////////////////////////////////////////
  /**
   * Create the singletons every other layer reads from `window`.
   * Preferences are applied first so the UI boots with the saved theme.
   */
  function initializeGlobals() {
    Prefs.init();

    window.colorExtractor = new ColorExtractor();
    window.state = new PlayerState();
    window.audioPlayer = new AudioEngine(window.state);

    window.favoritesPlaylists = new FavoritesPlaylistsManager(window.state);
    window.popups = new PopupsManager({ ui: null });
    window.heartManager = new HeartButtonManager(window.favoritesPlaylists, window.state);
    window.contextMenu = new ContextMenu();
    window.offlineCache = new OfflineCache(window.state);
  }

  // ////////////////////////////////////////////////////////////////////////
  // Offline helpers
  // ////////////////////////////////////////////////////////////////////////
  /**
   * Placeholders consumed by the save-to-library drawer. They keep the
   * drawer callable while the feature is being implemented.
   */
  function initializeOfflinePlaceholders() {
    window.saveToLibraryDrawer = window.saveToLibraryDrawer || {
      refreshSavedBadges: () => {},
      badgeRows: () => {},
    };
    window.saveDrawer = window.saveToLibraryDrawer;
  }

  /** Songs of an album that can actually be cached offline, or `null`. */
  function getAlbumSongsSync(albumId) {
    const record = window.MusicStore?.albumCache?.get(String(albumId));
    if (!record || record._discographyOnly || !record.songs?.length) return null;

    return record.songs
      .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
      .filter((song) => song && (song.downloadPath || song.source));
  }

  /** Reflect the offline state of one album on its toggle button. */
  function setOfflineToggleUI(button, state) {
    const label = button.querySelector(".hub-btn-txt");
    const active = state === "all";

    button.classList.toggle("is-cached-locally", active);
    button.style.borderColor = active ? "rgba(var(--colorPurple), 0.8)" : "";
    if (!label) return;

    if (state === "all") {
      label.textContent = "Saved Offline ✓";
    } else if (state === "busy") {
      label.textContent = "Working…";
    } else if (typeof state === "object" && state.partial) {
      label.textContent = `Listen Offline (${state.cached}/${state.total} saved)`;
    } else {
      label.textContent = "Listen Offline";
    }
  }

  /** Re-read the cache and update the current album's offline toggle. */
  function syncOfflineToggle() {
    const button = document.getElementById(ElementIds.OFFLINE_TOGGLE);
    if (!button || !window.offlineCache) return;

    const songs = getAlbumSongsSync(button.dataset.albumId);
    if (!songs || !songs.length) {
      setOfflineToggleUI(button, "none");
      return;
    }

    const cached = songs.filter((song) => window.offlineCache.isCached(song)).length;
    if (cached === songs.length) {
      setOfflineToggleUI(button, "all");
    } else if (cached > 0) {
      setOfflineToggleUI(button, { partial: true, cached, total: songs.length });
    } else {
      setOfflineToggleUI(button, "none");
    }
  }

  /** Refresh the toggle whenever the service worker reports cache changes. */
  function bindServiceWorkerMessages() {
    if (!("serviceWorker" in navigator)) return;

    navigator.serviceWorker.addEventListener("message", (event) => {
      const type = event.data?.type;
      if (type === "CACHE_STATUS_RESULT" || type === "SONG_CACHED") syncOfflineToggle();
    });
  }

  /**
   * Cache or evict every song of an album, loading the album first when the
   * library index only has its discography entry.
   */
  async function handleOfflineToggle(button) {
    const albumId = button.dataset.albumId;
    const cache = window.offlineCache;
    const toast = (message, kind) => window.state?.showToast?.(message, kind);

    if (!cache || !("serviceWorker" in navigator)) {
      toast?.("Offline caching unavailable on this device", "warning");
      return;
    }

    let songs = getAlbumSongsSync(albumId);

    if (!songs) {
      const record = window.MusicStore?.albumCache?.get(String(albumId));
      if (!record?.artistId) {
        toast?.("Album is not loaded yet", "warning");
        return;
      }

      setOfflineToggleUI(button, "busy");
      button.disabled = true;

      try {
        await window.MusicStore.loadAlbum(record.artistId, albumId);
        songs = getAlbumSongsSync(albumId) || [];
      } catch (error) {
        console.warn("[offline] album load failed:", error);
        toast?.("Could not load album for offline saving", "warning");
        return;
      } finally {
        button.disabled = false;
      }
    }

    if (!songs.length) {
      toast?.("Nothing to cache for this album", "warning");
      return;
    }

    const allCached = songs.every((song) => cache.isCached(song));
    if (allCached) {
      for (const song of songs) cache.removeSong(song);
    } else {
      for (const song of songs) {
        if (!cache.isCached(song)) cache.cacheSong(song);
      }
    }

    syncOfflineToggle();
  }

  // ////////////////////////////////////////////////////////////////////////
  // Sharing helpers
  // ////////////////////////////////////////////////////////////////////////
  /** Build a deep link that reopens `albumTitle` in the player. */
  function buildAlbumShareUrl(albumTitle) {
    try {
      const match = Array.from(window.MusicStore?.albumCache?.values() || []).find(
        (album) =>
          String(album.title || album.album || "").toLowerCase() ===
          String(albumTitle).toLowerCase()
      );

      if (match?.artistId && match?.id) {
        const url = new URL(window.location.origin + window.location.pathname);
        url.searchParams.set("artist", match.artistId);
        url.searchParams.set("album", match.id);
        url.searchParams.set("play", "1");
        return url.toString();
      }
    } catch {}

    return window.location.href;
  }

  /** Copy text, falling back to a temporary textarea on older browsers. */
  async function copyToClipboard(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const area = document.createElement("textarea");
    area.value = text;
    area.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
    document.body.appendChild(area);
    area.select();

    try {
      document.execCommand("copy");
    } finally {
      area.remove();
    }
  }

  /** Handle the generated album-share anchor. */
  function bindShareActions() {
    $(document).on("click", async (event) => {
      const shareAnchor = event.target.closest(ALBUM_SHARE_SELECTOR);
      if (!shareAnchor) return;

      event.preventDefault();

      const albumTitle = shareAnchor.getAttribute("data-album-title") || "Album Selection";
      const shareUrl = buildAlbumShareUrl(albumTitle);
      const shareMeta = {
        title: albumTitle,
        text: `Listen to ${albumTitle} on MyBeats Music.`,
        url: shareUrl,
      };

      try {
        if (navigator.share) {
          await navigator.share(shareMeta);
        } else {
          await copyToClipboard(shareUrl);
          const toast = window.uiManager?.state?.showToast || window.state?.showToast;
          toast?.("Link copied!");
        }
      } catch (error) {
        console.warn("Media runtime share actions terminated cleanly:", error);
      }
    });

    $(document).on("click", async (event) => {
      const offlineButton = event.target.closest(`#${ElementIds.OFFLINE_TOGGLE}`);
      if (!offlineButton) return;

      event.preventDefault();
      handleOfflineToggle(offlineButton);
    });
  }

  // ////////////////////////////////////////////////////////////////////////
  // Keyboard shortcuts
  // ////////////////////////////////////////////////////////////////////////
  function isTypingTarget(element) {
    if (!element) return false;

    const tag = element.tagName;
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      element.isContentEditable === true
    );
  }

  function seekBy(player, delta) {
    const audio = player.audio;
    if (!audio || !Number.isFinite(audio.currentTime)) return;
    player.seekTo(audio.currentTime + delta);
  }

  /** Execute one transport shortcut. Returns true when the key was handled. */
  function handleShortcut(key, player) {
    switch (key) {
      case " ":
      case "k":
        player.togglePlay();
        return true;
      case "arrowright":
      case "l":
        seekBy(player, SEEK_STEP_SECONDS);
        return true;
      case "arrowleft":
      case "j":
        seekBy(player, -SEEK_STEP_SECONDS);
        return true;
      case "n":
      case ".":
        player.skipForward?.();
        return true;
      case "p":
      case ",":
        player.skipBack?.();
        return true;
      case "m":
        player.toggleMute?.();
        return true;
      case "s":
        player.toggleShuffle?.();
        return true;
      case "?":
        window.state?.showToast?.(
          "Shortcuts — Space/K: play-pause · ←/→ or J/L: seek 10s · N/P: next/previous · M: mute · S: shuffle"
        );
        return true;
      default:
        return false;
    }
  }

  /** Bind player transport keys, ignoring typing targets and modified keys. */
  function bindKeyboardShortcuts() {
    const player = window.audioPlayer;
    if (!player) return;

    document.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (window.state?.isSearchOpen) return;

      const key = event.key.toLowerCase();
      if (handleShortcut(key, player)) event.preventDefault();
    });
  }

  // ////////////////////////////////////////////////////////////////////////
  // Runtime
  // ////////////////////////////////////////////////////////////////////////
  /** Start persistence, Media Session integration and the runtime bus. */
  function initializeRuntime() {
    window.persistence = new PersistenceManager(window.state, window.audioPlayer);
    window.mediaSessionManager = new MediaSessionManager(window.state, window.audioPlayer);
    window.audioPlayer.setMediaSessionManager(window.mediaSessionManager);

    window.MyBeats.createRuntime({
      state: window.state,
      audioPlayer: window.audioPlayer,
      favoritesStore: window.favoritesPlaylists,
    }).boot();
  }

  // ////////////////////////////////////////////////////////////////////////
  // Window API
  // ////////////////////////////////////////////////////////////////////////
  /** Expose the actions that generated markup calls from inline handlers. */
  function exposeWindowApi() {
    window.closeModal = () => window.popups?.closeType("modal");

    window.createNewPlaylist = function () {
      if (
        window.favoritesPlaylists &&
        typeof window.favoritesPlaylists.createNewPlaylist === "function"
      ) {
        return window.favoritesPlaylists.createNewPlaylist();
      }

      if (window.uiManager && typeof window.uiManager.createPlaylist === "function") {
        return window.uiManager.createPlaylist();
      }

      if (window.popups && typeof window.popups.modal === "function") {
        return window.popups.modal({
          title: "Create Playlist",
          content: `
            <div class="popups-form">
              <div class="popups-field">
                <label for="new-pl-name">Playlist name</label>
                <input id="new-pl-name" class="popups-input" maxlength="${PLAYLIST_NAME_MAX}" placeholder="e.g. Late Night Drive">
              </div>
            </div>
          `,
          confirmLabel: "Create",
          cancelLabel: "Cancel",
          onConfirm: () => {
            const input = DOM.id(ElementIds.NEW_PLAYLIST_NAME);
            const name = (input?.value || "").trim().slice(0, PLAYLIST_NAME_MAX);

            if (!name) {
              window.state?.showToast?.("Please enter a playlist name", "warning");
              return;
            }

            window.favoritesPlaylists?.createPlaylist({ name });
          },
        });
      }

      console.warn("[boot] Playlist creation flow is unavailable.");
      return null;
    };

    window.createPlaylist = window.createNewPlaylist;
    window.renamePlaylist = (id) => window.favoritesPlaylists?.renamePlaylist?.(id);
    window.deletePlaylist = (id) => window.favoritesPlaylists?.deletePlaylist?.(id);
    window.addSongToPlaylist = (playlistId, songId) =>
      window.favoritesPlaylists?.addSongToPlaylist?.(playlistId, songId);
    window.toggleFavAndReRender = (id) => window.uiManager?.toggleFavAndReRender?.(id);

    window.openMoreMenu = (event, type, id) => {
      if (type === "album") {
        window.contextMenu.show(event.clientX, event.clientY, { albumId: id });
      } else if (type === "artist") {
        window.contextMenu.show(event.clientX, event.clientY, { artistId: id });
      } else if (type === "playlist") {
        window.contextMenu.show(event.clientX, event.clientY, { playlistId: id });
      }
    };
  }

  // ////////////////////////////////////////////////////////////////////////
  // Library sources
  // ////////////////////////////////////////////////////////////////////////
  /**
   * Resolve the origin that serves `/library`. An explicit override wins,
   * then localhost, then the document's own directory.
   */
  function resolveBase() {
    if (window.MUSIC_ME_BASE) {
      return String(window.MUSIC_ME_BASE).replace(/\/+$/, "");
    }

    const { hostname, origin, pathname } = window.location;
    const isLocal = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "";
    if (isLocal) {
      return `${origin}${pathname.includes("/music.me") ? "/music.me" : ""}`;
    }

    try {
      const base = new URL(document.baseURI, origin);
      const dir = base.pathname.replace(/\/[^/]*$/, "");
      return `${base.origin}${dir}`.replace(/\/+$/, "") || base.origin;
    } catch {
      return "https://clockblocked.github.io/music.me";
    }
  }

  /** Fetch and parse JSON with a timeout and a single transient retry. */
  async function fetchJson(url, { retries = FETCH_RETRIES } = {}) {
    let lastError = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      try {
        const response = await fetch(url, { cache: "default", signal: controller.signal });

        if (!response.ok) {
          const error = new Error(`HTTP ${response.status}: ${url}`);
          if (response.status >= 500 && attempt < retries) {
            lastError = error;
            await delay(400 * (attempt + 1));
            continue;
          }
          throw error;
        }

        return await response.json();
      } catch (error) {
        lastError = error;
        const transient = error.name === "AbortError" || error instanceof TypeError;
        if (attempt < retries && transient) {
          await delay(400 * (attempt + 1));
          continue;
        }
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Normalise a media reference to an absolute URL. Accepts strings,
   * arrays and objects (first usable value wins).
   */
  function mediaSource(value, fallback = "", baseUrl = BASE) {
    if (value == null || value === "") return fallback;

    if (typeof value === "string") {
      const raw = value.trim();
      if (!raw) return fallback;

      if (/^https?:\/\//i.test(raw)) return raw;
      if (raw.startsWith("/")) return `${BASE}${raw}`;

      try {
        return new URL(raw, `${baseUrl.replace(/\/+$/, "")}/`).toString();
      } catch {
        return `${baseUrl.replace(/\/+$/, "")}/${raw.replace(/^\.?\//, "")}`;
      }
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        const normalized = mediaSource(item, "", baseUrl);
        if (normalized) return normalized;
      }
      return fallback;
    }

    if (typeof value === "object") {
      for (const child of Object.values(value)) {
        const normalized = mediaSource(child, "", baseUrl);
        if (normalized) return normalized;
      }
      return fallback;
    }

    return fallback;
  }

  /** Normalise an artwork object (`{ size: src }`) or a single source. */
  function artworkSource(artwork, baseUrl = BASE) {
    if (!artwork) return "";
    if (typeof artwork === "string") return mediaSource(artwork, "", baseUrl);

    if (typeof artwork === "object") {
      const out = {};
      for (const [size, src] of Object.entries(artwork)) {
        const normalized = mediaSource(src, "", baseUrl);
        if (normalized) out[size] = normalized;
      }
      return Object.keys(out).length ? out : "";
    }

    return "";
  }

  /** Normalise an artist record, resolving its portrait sources. */
  function portraitSource(artist, baseUrl = BASE) {
    if (!artist) return {};

    const portrait = artworkSource(artist.portrait || artist.image || {}, baseUrl);
    const imageUrl =
      mediaSource(
        artist.imageUrl ||
          artist.portrait?.["160"] ||
          artist.portrait?.[160] ||
          artist.portrait?.["320"] ||
          artist.portrait?.[320] ||
          portrait ||
          "",
        "",
        baseUrl
      ) || "";

    return {
      ...artist,
      portrait,
      imageUrl,
      artist: artist.name ?? artist.artist ?? "",
      genre: artist.genre ?? "Unknown",
    };
  }

  /** Normalise an album record, resolving its cover sources. */
  function albumSource(album, baseUrl = BASE) {
    if (!album) return {};

    const artwork = artworkSource(album.artwork || album.cover || {}, baseUrl);
    const coverUrl =
      mediaSource(
        album.coverUrl ||
          album.artwork?.["320"] ||
          album.artwork?.[320] ||
          album.artwork?.["640"] ||
          album.artwork?.[640] ||
          artwork ||
          "",
        "",
        baseUrl
      ) || "";

    return {
      ...album,
      artwork,
      coverUrl,
      title: album.title ?? album.album ?? "",
    };
  }

  /** Pick the best cover URL for a requested size. */
  const artworkUrl = (artwork, size = ARTWORK_SIZE.cover) => {
    if (!artwork) return "";
    if (typeof artwork === "string") return mediaSource(artwork, "");

    const normalized = artworkSource(artwork);
    if (normalized && typeof normalized === "object") {
      return (
        mediaSource(normalized[size], "") ||
        mediaSource(normalized["320"], "") ||
        mediaSource(normalized["640"], "") ||
        mediaSource(normalized["160"], "") ||
        ""
      );
    }

    return "";
  };

  /** Pick the best portrait URL for a requested size. */
  const portraitUrl = (portrait, size = ARTWORK_SIZE.portrait) => {
    if (!portrait) return "";
    if (typeof portrait === "string") return mediaSource(portrait, "");

    const normalized = artworkSource(portrait);
    if (normalized && typeof normalized === "object") {
      return (
        mediaSource(normalized[size], "") ||
        mediaSource(normalized["160"], "") ||
        mediaSource(normalized["320"], "") ||
        mediaSource(normalized["640"], "") ||
        ""
      );
    }

    return "";
  };

  // ////////////////////////////////////////////////////////////////////////
  // Library
  // ////////////////////////////////////////////////////////////////////////
  /** Render a failure card with a retry button. */
  function renderBootError(error) {
    const card = document.createElement("div");
    card.style.cssText =
      "color:#ff6b6b;font-family:monospace;padding:2rem;white-space:pre-wrap;line-height:1.6;";

    const message = document.createElement("div");
    message.textContent = `Initialization failed:\n${error?.message || error}`;

    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.style.cssText =
      "margin-top:1rem;padding:0.6rem 1.4rem;border:1px solid #ff6b6b;border-radius:8px;" +
      "background:transparent;color:#ff6b6b;font-family:inherit;cursor:pointer;";
    retry.addEventListener("click", () => window.location.reload());

    card.append(message, retry);
    document.body.appendChild(card);
  }

  /** In-flight requests, de-duplicated per artist/album id. */
  const artistRequests = new Map();
  const albumRequests = new Map();

  /** How many artists are fetched in parallel by `loadAllSongs`. */
  const LIBRARY_LOAD_CONCURRENCY = 4;

  /**
   * Prepare `window.MusicStore` and install its lazy artist/album loaders.
   * Nothing is fetched here: loaders run when a page asks for a record.
   */
  function initializeMusicStore() {
    window.MusicStore.artists = {};
    window.MusicStore.songCache = new Map();
    window.MusicStore.albumCache = new Map();
    window.MusicStore.indexById = new Map(
      (window.MusicStore.index || []).map((artist) => [String(artist.id), artist])
    );

    window.MusicStore.mediaSource = mediaSource;
    window.MusicStore.artworkUrl = artworkUrl;
    window.MusicStore.portraitUrl = portraitUrl;

    window.MusicStore.loadArtist = async function (artistId) {
      const id = String(artistId);
      if (window.MusicStore.artists[id]) return window.MusicStore.artists[id];
      if (artistRequests.has(id)) return artistRequests.get(id);

      const promise = (async () => {
        const [artist, discography] = await Promise.all([
          fetchJson(`${LIBRARY_URL}/artists/${id}/artist.json`),
          fetchJson(`${LIBRARY_URL}/artists/${id}/discography.json`).catch(() => ({
            albums: [],
          })),
        ]);

        const artistDir = `${LIBRARY_URL}/artists/${id}/`;
        const artistPhoto = portraitSource(artist, artistDir);

        const merged = {
          id: artistPhoto.id ?? id,
          artist: artistPhoto.name ?? artistPhoto.artist ?? "",
          genre: artistPhoto.genre ?? "Unknown",
          portrait: artistPhoto.portrait || {},
          imageUrl: artistPhoto.imageUrl || "",
          similar: artistPhoto.similar ?? [],
          albums: (discography.albums || []).map((album) =>
            albumSource(album, `${LIBRARY_URL}/artists/${id}/albums/${album.id}/`)
          ),
        };

        // Seed the album cache with discography stubs; `loadAlbum` fills them in.
        for (const album of merged.albums) {
          const albumId = String(album.id);
          if (window.MusicStore.albumCache.has(albumId)) continue;

          window.MusicStore.albumCache.set(albumId, {
            id: album.id,
            album: album.title ?? album.album ?? "",
            title: album.title ?? album.album ?? "",
            year: album.year,
            artwork: album.artwork || "",
            coverUrl: album.coverUrl || "",
            artistId: merged.id,
            artistName: merged.artist,
            songCount: album.songCount,
            songs: [],
            _discographyOnly: true,
          });
        }

        window.MusicStore.artists[id] = merged;
        return merged;
      })();

      artistRequests.set(id, promise);
      try {
        return await promise;
      } finally {
        artistRequests.delete(id);
      }
    };

    window.MusicStore.loadAlbum = async function (artistId, albumId) {
      const id = String(albumId);
      const cached = window.MusicStore.albumCache.get(id);
      if (cached && !cached._discographyOnly) return cached;
      if (albumRequests.has(id)) return albumRequests.get(id);

      const promise = (async () => {
        const album = await fetchJson(
          `${LIBRARY_URL}/artists/${artistId}/albums/${id}/album.json`
        );
        const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);

        const albumDir = `${LIBRARY_URL}/artists/${artistId}/albums/${id}/`;
        const artistDir = `${LIBRARY_URL}/artists/${artistId}/`;

        const normalizedAlbum = albumSource(album, albumDir);
        const artistPhoto = portraitSource(artist || {}, artistDir);

        const record = {
          id: normalizedAlbum.id ?? id,
          album: normalizedAlbum.title ?? normalizedAlbum.album ?? "",
          title: normalizedAlbum.title ?? normalizedAlbum.album ?? "",
          artistId: normalizedAlbum.artistId ?? artistId,
          artistName: artistPhoto.artist || normalizedAlbum.artistName || "",
          year: normalizedAlbum.year,
          artwork: normalizedAlbum.artwork || "",
          coverUrl: normalizedAlbum.coverUrl || "",
          sold: normalizedAlbum.sold,
          songs: [],
          _discographyOnly: false,
        };

        for (const song of normalizedAlbum.songs || album.songs || []) {
          const sources = Array.isArray(song.sources) ? song.sources : [];
          const primarySource = mediaSource(sources[0]?.src || song.source || "", "");

          const normalizedSong = {
            ...song,
            artistId: record.artistId,
            albumId: record.id,
            artist: record.artistName,
            album: record.title,
            artwork: record.artwork,
            coverUrl: record.coverUrl,
            portrait: artistPhoto.portrait || {},
            artistImageUrl: artistPhoto.imageUrl || "",
            genre: artistPhoto.genre || "Unknown",
            source: primarySource,
            downloadPath: mediaSource(
              song.downloadPath || sources[0]?.src || song.source || "",
              ""
            ),
            sources: sources.map((source) => ({
              ...source,
              src: mediaSource(source?.src || "", ""),
            })),
          };

          window.MusicStore.songCache.set(String(song.id), normalizedSong);
          record.songs.push(normalizedSong);
        }

        window.MusicStore.albumCache.set(id, record);
        return record;
      })();

      albumRequests.set(id, promise);
      try {
        return await promise;
      } finally {
        albumRequests.delete(id);
      }
    };

    /**
     * Load every artist and album into the caches.
     * Bounded concurrency keeps the network and the main thread responsive.
     */
    window.MusicStore.loadAllSongs = async function (onProgress) {
      const entries = window.MusicStore.index || [];
      if (!entries.length) return;

      let cursor = 0;
      let completed = 0;

      const worker = async () => {
        while (cursor < entries.length) {
          const entry = entries[cursor++];

          try {
            const artist = await window.MusicStore.loadArtist(entry.id);
            await Promise.allSettled(
              (artist.albums || []).map((album) =>
                window.MusicStore.loadAlbum(entry.id, album.id).catch(() => null)
              )
            );
          } catch (error) {
            console.warn(`[loadAllSongs] artist ${entry.id}:`, error);
          }

          completed++;
          if (onProgress) onProgress(completed, entries.length);
        }
      };

      const lanes = Math.min(LIBRARY_LOAD_CONCURRENCY, entries.length);
      await Promise.all(Array.from({ length: lanes }, worker));
    };

    // State accessors used by every route.
    window.state.getSongById = (id) =>
      window.MusicStore.songCache.get(String(id)) || null;
    window.state.getAlbumById = (id) =>
      window.MusicStore.albumCache.get(String(id)) || null;
    window.state.getArtistById = (id) => {
      const stringId = String(id);
      return (
        window.MusicStore.artists[stringId] ||
        window.MusicStore.indexById.get(stringId) ||
        null
      );
    };

    window.metadata = window.MusicStore.index;
    window.state.enrichedLibrary = window.MusicStore.index;
  }

  /** Create the UI manager once the library index is available. */
  function initializeUiManager() {
    window.uiManager = new UIManager(
      window.state,
      window.audioPlayer,
      window.favoritesPlaylists
    );
    window.popups.ui = window.uiManager;
    window.heartManager.store.state = window.state;
  }

  /** Actions used by rendered markup and the route modules. */
  function createPagesActions() {
    return {
      buildSongs() {
        return Array.from(window.MusicStore.songCache.values());
      },

      buildAlbums() {
        return Array.from(window.MusicStore.albumCache.values()).filter(
          (album) => !album._discographyOnly
        );
      },

      getSongById(id) {
        return window.MusicStore.songCache.get(String(id)) || null;
      },

      getAlbumById(id) {
        return window.MusicStore.albumCache.get(String(id)) || null;
      },

      getArtistById(id) {
        const stringId = String(id);
        return (
          window.MusicStore.artists[stringId] ||
          window.MusicStore.indexById.get(stringId) ||
          null
        );
      },

      artworkUrl,
      portraitUrl,

      pickSource(sources) {
        return mediaSource(sources?.[0]?.src || "", "");
      },

      playQueue(queue, index = 0, label = "", source = null) {
        if (!queue.length || !window.uiManager?.audioPlayer) return;

        const safeIndex = Math.max(0, Math.min(index, queue.length - 1));
        window.uiManager.audioPlayer.playSong(queue[safeIndex], queue, true, source);
        if (label) window.uiManager.state.showToast?.(label);
      },

      playSong(songId, source = null) {
        const song = this.getSongById(songId);
        if (song) window.uiManager?.audioPlayer?.playSong(song, null, true, source);
      },

      openStatsDashboard() {
        if (window.uiManager && window.state) {
          window.state.modalOpen(window.uiManager.homePage.statsDashboard());
        }
      },

      goHome() {
        if (!window.state) return;
        window.state.is404 = false;
        window.uiManager?.navigate("home");
      },

      async playAlbum(artistId, albumId) {
        const album = await window.MusicStore.loadAlbum(artistId, albumId);
        const queue = (album.songs || [])
          .map((song) => window.MusicStore.songCache.get(String(song.id)))
          .filter(Boolean);

        if (queue.length) {
          window.uiManager.audioPlayer.playSong(queue[0], queue, true, "album");
        }
      },

      async shuffleAlbum(artistId, albumId) {
        const album = await window.MusicStore.loadAlbum(artistId, albumId);
        const queue = (album.songs || [])
          .map((song) => window.MusicStore.songCache.get(String(song.id)))
          .filter(Boolean);

        if (!queue.length) return;
        const shuffled = Utils.shuffle(queue);
        window.uiManager.audioPlayer.playSong(shuffled[0], shuffled, true, "album");
      },
    };
  }

  /**
   * Open artist/album/track links from query parameters, then strip them so
   * refreshes do not repeat the action.
   */
  async function handleDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const artistId = params.get("artist");
    const albumId = params.get("album");
    const songId = params.get("song") || params.get("track");
    const autoplay = params.get("play") === "1";

    if (!artistId && !albumId && !songId) return;

    const stripParams = () => {
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch {}
    };

    try {
      if (artistId && albumId) {
        const album = await window.MusicStore.loadAlbum(artistId, albumId);
        const queue = (album.songs || [])
          .map((song) => window.MusicStore.songCache.get(String(song.id)))
          .filter(Boolean);

        if (songId) {
          const index = queue.findIndex((song) => String(song.id) === String(songId));
          if (index !== -1) {
            if (autoplay) {
              window.pagesActions.playQueue(queue, index, "", "deep-link");
            } else {
              window.state.showToast?.(`${queue[index].title} ready — press play`);
            }
          }
        } else if (autoplay && queue.length) {
          window.pagesActions.playQueue(queue, 0, `Playing ${album.title}`, "deep-link");
        } else {
          window.state.showToast?.(`${album.title} loaded`);
        }

        stripParams();
      } else if (artistId) {
        await window.MusicStore.loadArtist(artistId);
        stripParams();
      }
    } catch {
      // Deep links are best-effort; an invalid link must not block startup.
    }
  }

  /** Validate the index, then build the store, UI manager and page actions. */
  async function initLibrary() {
    if (!window.MusicStore || !window.MusicStore.index) {
      throw new Error("window.MusicStore.index is missing.");
    }

    initializeMusicStore();
    initializeUiManager();
    window.pagesActions = createPagesActions();

    await handleDeepLink();
  }

  /** Start loading the library and surface failures in the page. */
  async function loadLibrary() {
    try {
      await initLibrary();
    } catch (error) {
      console.error("[initLibrary] failed:", error);
      renderBootError(error);
    }
  }

  // ////////////////////////////////////////////////////////////////////////
  // Startup
  // ////////////////////////////////////////////////////////////////////////
  /**
   * Entry point. Order matters: globals before runtime, runtime before the
   * library loader, and listeners last so the app is fully wired first.
   */
  function start() {
    initializeGlobals();
    initializeOfflinePlaceholders();
    bindServiceWorkerMessages();
    initializeRuntime();
    exposeWindowApi();

    loadLibrary();

    bindKeyboardShortcuts();
    bindShareActions();
  }

  start();
});
