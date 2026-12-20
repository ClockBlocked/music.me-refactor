/**
 * boot.js — Application bootstrap
 * ---------------------------------------------------------------------------
 * Runs after index.html has fetched the library index and wires the app
 * together in dependency order:
 *
 *   1. Globals         State, audio engine, favourites, popups, managers
 *   2. Runtime         Persistence, Media Session, keyboard, cross-tab sync
 *   3. MusicStore      Lazy artist/album loaders and caches
 *   4. Library         Deep links, UIManager, downloads, libraryready
 *
 * Vanilla DOM only: no inline-handler window API and no polling. Event
 * listeners are owned by scopes created in the modules that use them.
 */
(function bootApplication() {
  "use strict";

  const FETCH_TIMEOUT_MS = 12000;
  const FETCH_RETRIES = 1;
  const ARTWORK_SIZE = { cover: 320, portrait: 160 };
  const LIBRARY_LOAD_CONCURRENCY = 4;

  const BASE = resolveBase();
  const LIBRARY_URL = `${BASE}/library`;

  // ////////////////////////////////////////////////////////////////////////
  // Library base helpers
  // ////////////////////////////////////////////////////////////////////////
  /** Resolve the origin that serves `/library`. */
  function resolveBase() {
    if (window.MUSIC_ME_BASE) return String(window.MUSIC_ME_BASE).replace(/\/+$/, "");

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

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Fetch and parse JSON with a timeout and a single transient retry. */
  async function fetchJson(url, { retries = FETCH_RETRIES } = {}) {
    let lastError = null;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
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

  /** Normalise a media reference to an absolute URL. */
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

  function portraitSource(artist, baseUrl = BASE) {
    if (!artist) return {};
    const portrait = artworkSource(artist.portrait || artist.image || {}, baseUrl);
    const imageUrl = mediaSource(
      artist.imageUrl ||
        artist.portrait?.["160"] || artist.portrait?.[160] ||
        artist.portrait?.["320"] || artist.portrait?.[320] ||
        portrait || "",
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

  function albumSource(album, baseUrl = BASE) {
    if (!album) return {};
    const artwork = artworkSource(album.artwork || album.cover || {}, baseUrl);
    const coverUrl = mediaSource(
      album.coverUrl ||
        album.artwork?.["320"] || album.artwork?.[320] ||
        album.artwork?.["640"] || album.artwork?.[640] ||
        artwork || "",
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

  const artworkUrl = (artwork, size = ARTWORK_SIZE.cover) => {
    if (!artwork) return "";
    if (typeof artwork === "string") return mediaSource(artwork, "");
    const normalized = artworkSource(artwork);
    if (normalized && typeof normalized === "object") {
      return mediaSource(normalized[size], "") ||
        mediaSource(normalized["320"], "") ||
        mediaSource(normalized["640"], "") ||
        mediaSource(normalized["160"], "") || "";
    }
    return "";
  };

  const portraitUrl = (portrait, size = ARTWORK_SIZE.portrait) => {
    if (!portrait) return "";
    if (typeof portrait === "string") return mediaSource(portrait, "");
    const normalized = artworkSource(portrait);
    if (normalized && typeof normalized === "object") {
      return mediaSource(normalized[size], "") ||
        mediaSource(normalized["160"], "") ||
        mediaSource(normalized["320"], "") ||
        mediaSource(normalized["640"], "") || "";
    }
    return "";
  };

  // ////////////////////////////////////////////////////////////////////////
  // Global instances
  // ////////////////////////////////////////////////////////////////////////
  function initializeGlobals() {
    Prefs.init();
    window.colorExtractor = new ColorExtractor();
    window.state = new PlayerState();
    window.audioPlayer = new AudioEngine(window.state);
    window.favoritesPlaylists = new FavoritesPlaylistsManager(window.state);
    window.popups = new PopupsManager({ ui: null });
    window.heartManager = new HeartManager(window.favoritesPlaylists, window.state);
    window.contextMenu = new ContextMenu();
    window.offlineCache = new OfflineCache(window.state);
  }

  /** Start persistence, Media Session integration and the runtime services. */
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
  // Music store
  // ////////////////////////////////////////////////////////////////////////
  const artistRequests = new Map();
  const albumRequests = new Map();

  function initializeMusicStore() {
    const store = window.MusicStore;
    store.artists = {};
    store.songCache = new Map();
    store.albumCache = new Map();
    store.indexById = new Map((store.index || []).map((artist) => [String(artist.id), artist]));
    store.mediaSource = mediaSource;
    store.artworkUrl = artworkUrl;
    store.portraitUrl = portraitUrl;

    store.loadArtist = async function loadArtist(artistId) {
      const id = String(artistId);
      if (store.artists[id]) return store.artists[id];
      if (artistRequests.has(id)) return artistRequests.get(id);

      const promise = (async () => {
        const [artist, discography] = await Promise.all([
          fetchJson(`${LIBRARY_URL}/artists/${id}/artist.json`),
          fetchJson(`${LIBRARY_URL}/artists/${id}/discography.json`).catch(() => ({ albums: [] })),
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
        for (const album of merged.albums) {
          const albumId = String(album.id);
          if (store.albumCache.has(albumId)) continue;
          store.albumCache.set(albumId, {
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
        store.artists[id] = merged;
        return merged;
      })();

      artistRequests.set(id, promise);
      try {
        return await promise;
      } finally {
        artistRequests.delete(id);
      }
    };

    store.loadAlbum = async function loadAlbum(artistId, albumId) {
      const id = String(albumId);
      const cached = store.albumCache.get(id);
      if (cached && !cached._discographyOnly) return cached;
      if (albumRequests.has(id)) return albumRequests.get(id);

      const promise = (async () => {
        const album = await fetchJson(`${LIBRARY_URL}/artists/${artistId}/albums/${id}/album.json`);
        const artist = await store.loadArtist(artistId).catch(() => null);
        const albumDir = `${LIBRARY_URL}/artists/${artistId}/albums/${id}/`;
        const artistDir = `${LIBRARY_URL}/artists/${artistId}/`;
        const normalized = albumSource(album, albumDir);
        const artistPhoto = portraitSource(artist || {}, artistDir);
        const record = {
          id: normalized.id ?? id,
          album: normalized.title ?? normalized.album ?? "",
          title: normalized.title ?? normalized.album ?? "",
          artistId: normalized.artistId ?? artistId,
          artistName: artistPhoto.artist || normalized.artistName || "",
          year: normalized.year,
          artwork: normalized.artwork || "",
          coverUrl: normalized.coverUrl || "",
          sold: normalized.sold,
          songs: [],
          _discographyOnly: false,
        };
        for (const song of normalized.songs || album.songs || []) {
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
            downloadPath: mediaSource(song.downloadPath || sources[0]?.src || song.source || "", ""),
            sources: sources.map((source) => ({ ...source, src: mediaSource(source?.src || "", "") })),
          };
          store.songCache.set(String(song.id), normalizedSong);
          record.songs.push(normalizedSong);
        }
        store.albumCache.set(id, record);
        return record;
      })();

      albumRequests.set(id, promise);
      try {
        return await promise;
      } finally {
        albumRequests.delete(id);
      }
    };

    store.loadAllSongs = async function loadAllSongs(onProgress) {
      const entries = store.index || [];
      if (!entries.length) return;
      let cursor = 0;
      let completed = 0;
      const worker = async () => {
        while (cursor < entries.length) {
          const entry = entries[cursor++];
          try {
            const artist = await store.loadArtist(entry.id);
            await Promise.allSettled(
              (artist.albums || []).map((album) => store.loadAlbum(entry.id, album.id).catch(() => null))
            );
          } catch (error) {
            console.warn(`[loadAllSongs] artist ${entry.id}:`, error);
          }
          completed += 1;
          if (onProgress) onProgress(completed, entries.length);
        }
      };
      const lanes = Math.min(LIBRARY_LOAD_CONCURRENCY, entries.length);
      await Promise.all(Array.from({ length: lanes }, worker));
    };

    window.state.enrichedLibrary = store.index;
  }

  // ////////////////////////////////////////////////////////////////////////
  // Boot error screen
  // ////////////////////////////////////////////////////////////////////////
  function renderBootError(error) {
    document.querySelector("[data-boot-error]")?.remove();
    const card = document.createElement("div");
    card.setAttribute("data-boot-error", "");
    card.style.cssText = "color:#ff6b6b;font-family:monospace;padding:2rem;white-space:pre-wrap;line-height:1.6;";
    const message = document.createElement("div");
    message.textContent = `Initialization failed:\n${error?.message || error}`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Retry";
    retry.style.cssText = "margin-top:1rem;padding:0.6rem 1.4rem;border:1px solid #ff6b6b;border-radius:8px;background:transparent;color:#ff6b6b;font-family:inherit;cursor:pointer;";
    AppEvents.scope("boot-error").listen(retry, "click", () => window.location.reload(), { once: true });
    card.append(message, retry);
    document.body.appendChild(card);
  }

  // ////////////////////////////////////////////////////////////////////////
  // Deep links
  // ////////////////////////////////////////////////////////////////////////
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
      } catch (error) {
        console.warn("[boot] Could not strip deep-link parameters:", error);
      }
    };

    try {
      if (artistId && albumId) {
        const album = await window.MusicStore.loadAlbum(artistId, albumId);
        const queue = (album.songs || [])
          .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
          .filter((song) => song?.id);
        if (songId) {
          const index = queue.findIndex((song) => String(song.id) === String(songId));
          if (index !== -1) {
            if (autoplay) window.uiManager.audioPlayer.playSong(queue[index], queue, true, "deep-link");
            else window.state.showToast(`${queue[index].title} ready — press play`);
          }
        } else if (autoplay && queue.length) {
          window.uiManager.audioPlayer.playSong(queue[0], queue, true, "deep-link");
          window.state.showToast(`Playing ${album.title || album.album}`);
        } else {
          window.state.showToast(`${album.title || album.album} loaded`);
        }
        stripParams();
      } else if (artistId) {
        await window.MusicStore.loadArtist(artistId);
        stripParams();
      }
    } catch (error) {
      console.warn("[boot] Deep link failed:", error);
    }
  }

  // ////////////////////////////////////////////////////////////////////////
  // Startup
  // ////////////////////////////////////////////////////////////////////////
  function installDownloads() {
    try {
      window.MyBeats?.Downloads?.install?.(window.uiManager);
    } catch (error) {
      console.error("[boot] Downloads install failed:", error);
    }
  }

  function initializeUiManager() {
    window.uiManager = new UIManager(window.state, window.audioPlayer, window.favoritesPlaylists);
    window.popups.ui = window.uiManager;
    installDownloads();
    AppEvents.emit(Events.LIBRARY_READY, {
      artists: (window.MusicStore.index || []).length,
      songs: window.MusicStore.songCache.size,
    });
  }

  async function initLibrary() {
    if (!window.MusicStore || !window.MusicStore.index) {
      throw new Error("window.MusicStore.index is missing.");
    }
    initializeMusicStore();
    initializeUiManager();
    await handleDeepLink();
  }

  async function loadLibrary() {
    try {
      await initLibrary();
    } catch (error) {
      console.error("[boot] Library initialization failed:", error);
      renderBootError(error);
    }
  }

  function start() {
    initializeGlobals();
    initializeRuntime();
    loadLibrary();
  }

  start();
})();
