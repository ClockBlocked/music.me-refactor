jQuery(function ($) {
  "use strict";

  const resolve = {
    base: () => {
      if (window.MUSIC_ME_BASE) {
        return String(window.MUSIC_ME_BASE).replace(/\/+$/, "");
      }

      const { hostname, origin, pathname } = window.location;
      const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "";

      if (local) {
        return `${origin}${pathname.includes("/music.me") ? "/music.me" : ""}`;
      }

      try {
        const base = new URL(document.baseURI, origin);
        const dir = base.pathname.replace(/\/[^/]*$/, "");
        return `${base.origin}${dir}`.replace(/\/+$/, "") || base.origin;
      } catch {
        return "https://clockblocked.github.io/music.me";
      }
    },
  };

  const settings = {
    base: resolve.base(),
    seekStep: 10,
    fetchTimeout: 12000,
    fetchRetries: 1,
    artworkSize: { cover: 320, portrait: 160 },
    libraryConcurrency: 4,
  };

  const paths = {
    library: `${settings.base}/library`,
    albumShare: `#${ElementIds.ALBUM_SHARE}`,
  };

  const sources = {
    media: (value, fallback = "", baseUrl = settings.base) => {
      if (value == null || value === "") return fallback;

      if (typeof value === "string") {
        const raw = value.trim();
        if (!raw) return fallback;

        if (/^https?:\/\//i.test(raw)) return raw;
        if (raw.startsWith("/")) return `${settings.base}${raw}`;

        try {
          return new URL(raw, `${baseUrl.replace(/\/+$/, "")}/`).toString();
        } catch {
          return `${baseUrl.replace(/\/+$/, "")}/${raw.replace(/^\.?\//, "")}`;
        }
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          const normalized = sources.media(item, "", baseUrl);
          if (normalized) return normalized;
        }
        return fallback;
      }

      if (typeof value === "object") {
        for (const child of Object.values(value)) {
          const normalized = sources.media(child, "", baseUrl);
          if (normalized) return normalized;
        }
        return fallback;
      }

      return fallback;
    },

    artwork: (artwork, baseUrl = settings.base) => {
      if (!artwork) return "";
      if (typeof artwork === "string") return sources.media(artwork, "", baseUrl);

      if (typeof artwork === "object") {
        const out = {};

        for (const [size, src] of Object.entries(artwork)) {
          const normalized = sources.media(src, "", baseUrl);
          if (normalized) out[size] = normalized;
        }

        return Object.keys(out).length ? out : "";
      }

      return "";
    },

    portrait: (artist, baseUrl = settings.base) => {
      if (!artist) return {};

      const portrait = sources.artwork(artist.portrait || artist.image || {}, baseUrl);
      const imageUrl = sources.media(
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
    },

    album: (album, baseUrl = settings.base) => {
      if (!album) return {};

      const artwork = sources.artwork(album.artwork || album.cover || {}, baseUrl);
      const coverUrl = sources.media(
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
    },

    artworkUrl: (artwork, size = settings.artworkSize.cover) => {
      if (!artwork) return "";
      if (typeof artwork === "string") return sources.media(artwork, "");

      const normalized = sources.artwork(artwork);
      if (!normalized || typeof normalized !== "object") return "";

      return (
        sources.media(normalized[size], "") ||
        sources.media(normalized["320"], "") ||
        sources.media(normalized["640"], "") ||
        sources.media(normalized["160"], "") ||
        ""
      );
    },

    portraitUrl: (portrait, size = settings.artworkSize.portrait) => {
      if (!portrait) return "";
      if (typeof portrait === "string") return sources.media(portrait, "");

      const normalized = sources.artwork(portrait);
      if (!normalized || typeof normalized !== "object") return "";

      return (
        sources.media(normalized[size], "") ||
        sources.media(normalized["160"], "") ||
        sources.media(normalized["320"], "") ||
        sources.media(normalized["640"], "") ||
        ""
      );
    },
  };

  const network = {
    delay: (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms)),

    json: async (url, { retries = settings.fetchRetries } = {}) => {
      let lastError = null;

      for (let attempt = 0; attempt <= retries; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), settings.fetchTimeout);

        try {
          const response = await fetch(url, {
            cache: "default",
            signal: controller.signal,
          });

          if (!response.ok) {
            const error = new Error(`HTTP ${response.status}: ${url}`);

            if (response.status >= 500 && attempt < retries) {
              lastError = error;
              await network.delay(400 * (attempt + 1));
              continue;
            }

            throw error;
          }

          return await response.json();
        } catch (error) {
          lastError = error;
          const transient = error.name === "AbortError" || error instanceof TypeError;

          if (attempt < retries && transient) {
            await network.delay(400 * (attempt + 1));
            continue;
          }

          throw error;
        } finally {
          clearTimeout(timer);
        }
      }

      throw lastError;
    },
  };

  const library = {
    artistRequests: new Map(),
    albumRequests: new Map(),

    songs: (albumId) => {
      const record = window.MusicStore?.albumCache?.get(String(albumId));
      if (!record || record._discographyOnly || !record.songs?.length) return null;

      return record.songs
        .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
        .filter((song) => song && (song.downloadPath || song.source));
    },

    initialize: () => {
      window.MusicStore.artists = {};
      window.MusicStore.songCache = new Map();
      window.MusicStore.albumCache = new Map();
      window.MusicStore.indexById = new Map(
        (window.MusicStore.index || []).map((artist) => [String(artist.id), artist])
      );

      window.MusicStore.mediaSource = sources.media;
      window.MusicStore.artworkUrl = sources.artworkUrl;
      window.MusicStore.portraitUrl = sources.portraitUrl;

      window.MusicStore.loadArtist = async (artistId) => {
        const id = String(artistId);
        if (window.MusicStore.artists[id]) return window.MusicStore.artists[id];
        if (library.artistRequests.has(id)) return library.artistRequests.get(id);

        const promise = (async () => {
          const [artist, discography] = await Promise.all([
            network.json(`${paths.library}/artists/${id}/artist.json`),
            network.json(`${paths.library}/artists/${id}/discography.json`).catch(() => ({
              albums: [],
            })),
          ]);

          const artistDir = `${paths.library}/artists/${id}/`;
          const artistPhoto = sources.portrait(artist, artistDir);

          const merged = {
            id: artistPhoto.id ?? id,
            artist: artistPhoto.name ?? artistPhoto.artist ?? "",
            genre: artistPhoto.genre ?? "Unknown",
            portrait: artistPhoto.portrait || {},
            imageUrl: artistPhoto.imageUrl || "",
            similar: artistPhoto.similar ?? [],
            albums: (discography.albums || []).map((album) =>
              sources.album(album, `${paths.library}/artists/${id}/albums/${album.id}/`)
            ),
          };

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

        library.artistRequests.set(id, promise);

        try {
          return await promise;
        } finally {
          library.artistRequests.delete(id);
        }
      };

      window.MusicStore.loadAlbum = async (artistId, albumId) => {
        const id = String(albumId);
        const cached = window.MusicStore.albumCache.get(id);
        if (cached && !cached._discographyOnly) return cached;
        if (library.albumRequests.has(id)) return library.albumRequests.get(id);

        const promise = (async () => {
          const album = await network.json(
            `${paths.library}/artists/${artistId}/albums/${id}/album.json`
          );
          const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);

          const albumDir = `${paths.library}/artists/${artistId}/albums/${id}/`;
          const artistDir = `${paths.library}/artists/${artistId}/`;

          const normalizedAlbum = sources.album(album, albumDir);
          const artistPhoto = sources.portrait(artist || {}, artistDir);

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
            const primary = Array.isArray(song.sources) ? song.sources : [];
            const primarySource = sources.media(primary[0]?.src || song.source || "", "");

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
              downloadPath: sources.media(
                song.downloadPath || primary[0]?.src || song.source || "",
                ""
              ),
              sources: primary.map((source) => ({
                ...source,
                src: sources.media(source?.src || "", ""),
              })),
            };

            window.MusicStore.songCache.set(String(song.id), normalizedSong);
            record.songs.push(normalizedSong);
          }

          window.MusicStore.albumCache.set(id, record);
          return record;
        })();

        library.albumRequests.set(id, promise);

        try {
          return await promise;
        } finally {
          library.albumRequests.delete(id);
        }
      };

      window.MusicStore.loadAllSongs = async (onProgress) => {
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

        const lanes = Math.min(settings.libraryConcurrency, entries.length);
        await Promise.all(Array.from({ length: lanes }, worker));
      };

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
    },
  };

  const offline = {
    label: (button, state) => {
      const text = button.querySelector(".hub-btn-txt");
      const active = state === "all";

      button.classList.toggle("is-cached-locally", active);
      button.style.borderColor = active ? "rgba(var(--colorPurple), 0.8)" : "";

      if (!text) return;

      if (state === "all") {
        text.textContent = "Saved Offline ✓";
      } else if (state === "busy") {
        text.textContent = "Working…";
      } else if (typeof state === "object" && state.partial) {
        text.textContent = `Listen Offline (${state.cached}/${state.total} saved)`;
      } else {
        text.textContent = "Listen Offline";
      }
    },

    sync: () => {
      const button = document.getElementById(ElementIds.OFFLINE_TOGGLE);
      if (!button || !window.offlineCache) return;

      const songs = library.songs(button.dataset.albumId);

      if (!songs || !songs.length) {
        offline.label(button, "none");
        return;
      }

      const cached = songs.filter((song) => window.offlineCache.isCached(song)).length;

      if (cached === songs.length) {
        offline.label(button, "all");
      } else if (cached > 0) {
        offline.label(button, { partial: true, cached, total: songs.length });
      } else {
        offline.label(button, "none");
      }
    },

    watch: () => {
      if (!("serviceWorker" in navigator)) return;

      navigator.serviceWorker.addEventListener("message", (event) => {
        const type = event.data?.type;
        if (type === "CACHE_STATUS_RESULT" || type === "SONG_CACHED") offline.sync();
      });
    },

    toggle: async (button) => {
      const albumId = button.dataset.albumId;
      const cache = window.offlineCache;
      const toast = (message, kind) => window.state?.showToast?.(message, kind);

      if (!cache || !("serviceWorker" in navigator)) {
        toast("Offline caching unavailable on this device", "warning");
        return;
      }

      let songs = library.songs(albumId);

      if (!songs) {
        const record = window.MusicStore?.albumCache?.get(String(albumId));

        if (!record?.artistId) {
          toast("Album is not loaded yet", "warning");
          return;
        }

        offline.label(button, "busy");
        button.disabled = true;

        try {
          await window.MusicStore.loadAlbum(record.artistId, albumId);
          songs = library.songs(albumId) || [];
        } catch (error) {
          console.warn("[offline] album load failed:", error);
          toast("Could not load album for offline saving", "warning");
          return;
        } finally {
          button.disabled = false;
        }
      }

      if (!songs.length) {
        toast("Nothing to cache for this album", "warning");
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

      offline.sync();
    },

    bind: () => {
      $(document).on("click", async (event) => {
        const button = event.target.closest(`#${ElementIds.OFFLINE_TOGGLE}`);
        if (!button) return;

        event.preventDefault();
        offline.toggle(button);
      });
    },
  };

  const share = {
    url: (albumTitle) => {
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
    },

    copy: async (text) => {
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
    },

    bind: () => {
      $(document).on("click", async (event) => {
        const anchor = event.target.closest(paths.albumShare);
        if (!anchor) return;

        event.preventDefault();

        const albumTitle = anchor.getAttribute("data-album-title") || "Album Selection";
        const shareUrl = share.url(albumTitle);
        const meta = {
          title: albumTitle,
          text: `Listen to ${albumTitle} on MyBeats Music.`,
          url: shareUrl,
        };

        try {
          if (navigator.share) {
            await navigator.share(meta);
          } else {
            await share.copy(shareUrl);
            window.state?.showToast?.("Link copied!");
          }
        } catch (error) {
          console.warn("Media runtime share actions terminated cleanly:", error);
        }
      });
    },
  };

  const shortcuts = {
    typing: (element) => {
      if (!element) return false;

      const tag = element.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        element.isContentEditable === true
      );
    },

    seek: (player, delta) => {
      const audio = player.audio;
      if (!audio || !Number.isFinite(audio.currentTime)) return;

      player.seekTo(audio.currentTime + delta);
    },

    handle: (key, player) => {
      switch (key) {
        case " ":
        case "k":
          player.togglePlay();
          return true;

        case "arrowright":
        case "l":
          shortcuts.seek(player, settings.seekStep);
          return true;

        case "arrowleft":
        case "j":
          shortcuts.seek(player, -settings.seekStep);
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
    },

    bind: () => {
      const player = window.audioPlayer;
      if (!player) return;

      document.addEventListener("keydown", (event) => {
        if (event.defaultPrevented || event.repeat) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (shortcuts.typing(event.target)) return;
        if (window.state?.isSearchOpen) return;

        const key = event.key.toLowerCase();
        if (shortcuts.handle(key, player)) event.preventDefault();
      });
    },
  };

  const pages = {
    build: () => ({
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

      artworkUrl: sources.artworkUrl,
      portraitUrl: sources.portraitUrl,

      pickSource(sourcesList) {
        return sources.media(sourcesList?.[0]?.src || "", "");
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
    }),
  };

  const api = {
    createPlaylist: () => window.favoritesPlaylists.createNewPlaylist(),

    expose: () => {
      window.closeModal = () => window.popups?.closeType("modal");
    },
  };

  const boot = {
    globals: () => {
      Prefs.init();

      window.colorExtractor = new ColorExtractor();
      window.state = new PlayerState();
      window.audioPlayer = new AudioEngine(window.state);

      window.favoritesPlaylists = new FavoritesPlaylistsManager(window.state);
      window.popups = new PopupsManager({ ui: null });
      window.heartManager = new HeartButtonManager(window.favoritesPlaylists, window.state);
      window.contextMenu = new ContextMenu();
      window.offlineCache = new OfflineCache(window.state);
    },

    runtime: () => {
      window.persistence = new PersistenceManager(window.state, window.audioPlayer);
      window.mediaSessionManager = new MediaSessionManager(window.state, window.audioPlayer);
      window.audioPlayer.setMediaSessionManager(window.mediaSessionManager);

      window.MyBeats.createRuntime({
        state: window.state,
        audioPlayer: window.audioPlayer,
        favoritesStore: window.favoritesPlaylists,
      }).boot();
    },

    ui: () => {
      window.uiManager = new UIManager(
        window.state,
        window.audioPlayer,
        window.favoritesPlaylists
      );

      window.popups.ui = window.uiManager;
      window.heartManager.store.state = window.state;
    },

    error: (error) => {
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
    },

    deepLink: async () => {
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
      } catch {}
    },

    initialize: async () => {
      if (!window.MusicStore || !window.MusicStore.index) {
        throw new Error("window.MusicStore.index is missing.");
      }

      library.initialize();
      boot.ui();
      window.pagesActions = pages.build();

      await boot.deepLink();
    },

    load: async () => {
      try {
        await boot.initialize();
      } catch (error) {
        console.error("[initLibrary] failed:", error);
        boot.error(error);
      }
    },

    start: () => {
      boot.globals();
      offline.watch();
      boot.runtime();
      api.expose();

      boot.load();

      shortcuts.bind();
      share.bind();
      offline.bind();
    },
  };

  boot.start();
});
