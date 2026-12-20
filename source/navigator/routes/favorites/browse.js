/**
 * navigator/routes/favorites/browse.js — Favorites route
 * ---------------------------------------------------------------------------
 * Renders the favorites page and its four tabs (songs, albums, artists,
 * playlists). Content is derived synchronously from the authoritative state
 * and the library caches; favorites that are not cached yet are hydrated on
 * demand inside the page scope.
 *
 *   Favorites
 *     render()             Page shell with tab bar and initial content
 *     mount(root, scope)   Page actions, live updates, async hydration
 *     tabContent(tab)      Load + render one tab
 *     render*Cards(...)    Card markup per item type
 */
class Favorites {
  constructor(ui) {
    this.ui = ui;
    this.tabs = [
      { key: "songs", label: "Songs" },
      { key: "albums", label: "Albums" },
      { key: "artists", label: "Artist" },
      { key: "playlists", label: "Playlists" },
    ];
    this.requestSeq = 0;
    this.allSongsPromise = null;
    this.albumLookups = new Map();
  }

  // //////////////////////////////////////////////////////////////////////
  // Tab helpers
  // //////////////////////////////////////////////////////////////////////
  isTab(tab) {
    return this.tabs.some((entry) => entry.key === tab);
  }

  normalizeTab(tab) {
    return this.isTab(tab) ? tab : "songs";
  }

  needsLoad(tab) {
    const state = this.ui.state;
    const store = window.MusicStore;
    if (tab === "songs") {
      return (state.favoriteSongs || []).some((id) => !state.getSongById(id));
    }
    if (tab === "artists") {
      return (state.favoriteArtists || []).some((id) => !store?.artists?.[String(id)]);
    }
    if (tab === "albums") {
      return (state.favoriteAlbums || []).some((id) => {
        const album = store?.albumCache?.get(String(id));
        return !album || album._discographyOnly === true;
      });
    }
    return false;
  }

  // //////////////////////////////////////////////////////////////////////
  // Loading
  // //////////////////////////////////////////////////////////////////////
  loadAllSongs() {
    if (this.allSongsPromise) return this.allSongsPromise;
    const store = window.MusicStore;
    if (!store?.loadAllSongs) return Promise.resolve();
    this.allSongsPromise = Promise.resolve()
      .then(() => store.loadAllSongs())
      .catch((error) => {
        this.allSongsPromise = null;
        console.warn("[favorites] could not load the library for favorite songs:", error);
      });
    return this.allSongsPromise;
  }

  findAlbumArtist(albumId) {
    const store = window.MusicStore;
    const cached = store?.albumCache?.get(String(albumId));
    if (cached?.artistId) return Promise.resolve(cached.artistId);
    if (this.albumLookups.has(albumId)) return this.albumLookups.get(albumId);

    const lookup = (async () => {
      const entries = store?.index || [];
      if (!entries.length || typeof store?.loadArtist !== "function") return null;
      const lanes = Math.min(4, entries.length);
      const found = () => store.albumCache?.get(String(albumId))?.artistId || null;
      const worker = async (offset) => {
        for (let index = offset; index < entries.length; index += lanes) {
          if (found()) return;
          await store.loadArtist(entries[index].id).catch(() => null);
          if (found()) return;
        }
      };
      await Promise.all(Array.from({ length: lanes }, (_, offset) => worker(offset)));
      return found();
    })().finally(() => {
      this.albumLookups.delete(albumId);
    });

    this.albumLookups.set(albumId, lookup);
    return lookup;
  }

  async loadAlbumRecord(albumId) {
    const store = window.MusicStore;
    if (!store) return null;
    const sid = String(albumId);
    let cached = store.albumCache?.get(sid);
    if (cached && !cached._discographyOnly) return cached;
    if (!cached) {
      const artistId = await this.findAlbumArtist(sid);
      if (!artistId) return null;
      cached = store.albumCache?.get(sid);
    }
    if (cached && cached._discographyOnly) {
      return store.loadAlbum(cached.artistId, sid).catch(() => null);
    }
    return cached || null;
  }

  async loadTab(tab) {
    const store = window.MusicStore;
    if (!store) return;
    const state = this.ui.state;

    if (tab === "songs") {
      await this.loadAllSongs();
      return;
    }
    if (tab === "artists") {
      const ids = state.favoriteArtists || [];
      await Promise.all(ids.map((id) => store.loadArtist(id).catch(() => null)));
      return;
    }
    if (tab === "albums") {
      const ids = state.favoriteAlbums || [];
      await Promise.all(ids.map((id) => this.loadAlbumRecord(id)));
    }
  }

  /** Load missing records for a tab and return its markup. */
  async tabContent(tab) {
    const key = this.normalizeTab(tab);
    if (this.needsLoad(key)) await this.loadTab(key);
    return this.contentFor(key);
  }

  // //////////////////////////////////////////////////////////////////////
  // Markup helpers
  // //////////////////////////////////////////////////////////////////////
  loadingMarkup() {
    return '<div class="favorites-loading" style="padding: 4rem 0; text-align: center; opacity: 0.7;">Loading favorites…</div>';
  }

  /** Shared empty-state block for every tab. */
  emptyState(emoji, title, description) {
    return `
      <div class="emptyState animate-fadeInUp" style="text-align: center; padding: 4rem 0;">
        <div style="font-size: 3rem; margin-bottom: 1rem;">${emoji}</div>
        <h3 style="font-size: 1.25rem; font-weight: 700; margin-bottom: 0.5rem; color: rgb(var(--textPrimary));">${title}</h3>
        <p style="color: rgba(var(--textSecondary)/1);">${description}</p>
      </div>
    `;
  }

  coverSource(url) {
    return Utils.esc(url || Config.DEFAULT_COVER);
  }

  /** Favorite songs, grouped by genre. */
  renderSongCards(songs) {
    if (!songs.length) return "";

    const groups = {};
    songs.forEach((song) => {
      const genre = song.genre || "Unknown Genre";
      if (!groups[genre]) groups[genre] = [];
      groups[genre].push(song);
    });

    return `
      <div class="song-list animate-fadeInUp">
        ${Object.entries(groups)
          .map(
            ([genre, genreSongs]) => `
          <section class="song-genre-group">
            <h2 class="song-genre-title">${Utils.esc(genre)}</h2>
            <div class="song-rows">
              ${genreSongs
                .map((song, i) => {
                  const songId = Utils.esc(song.id);
                  const title = Utils.esc(song.title || "");
                  const artist = Utils.esc(song.artist || "");
                  const liked = this.ui.favorites.isSong(song.id);
                  return `
                <div class="song-row" data-song-row data-song-id="${songId}" data-play-source="favorites" tabindex="0" style="--d: ${i * 30}ms">
                  <button type="button" class="song-row-art" data-action="play-song" data-song-id="${songId}" aria-label="Play ${title}" style="padding:0;border:0;background:transparent;">
                    <img data-src="${this.coverSource(song.coverUrl)}" loading="lazy" alt="" class="lazy-img">
                    <span class="song-row-play">${Icons.player.play(16)}</span>
                  </button>
                  <div class="song-row-info">
                    <span class="song-row-title">${title}</span>
                    <span class="song-row-artist">${artist}</span>
                  </div>
                  <button type="button" class="heart${liked ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="song" data-heart-id="${songId}" aria-label="Favorite ${title}" aria-pressed="${liked}"></button>
                </div>
              `;
                })
                .join("")}
            </div>
          </section>
        `
          )
          .join("")}
      </div>
    `;
  }

  /** Album cards with open, play, shuffle and favorite actions. */
  renderAlbumCards(albums) {
    return `
      <div class="ui-grid album-grid animate-fadeInUp">
        ${albums
          .map((album, i) => {
            const albumId = Utils.esc(album.id);
            const artistId = Utils.esc(album.artistId || "");
            const title = Utils.esc(album.album || album.title || "");
            const artistName = Utils.esc(album.artistName || "");
            const liked = this.ui.favorites.isAlbum(album.id);
            return `
          <div class="ui-card album-card" style="--d: ${i * 40}ms" data-album-id="${albumId}" data-artist-id="${artistId}">
            <div class="imgBx" data-action="open-album" data-artist-id="${artistId}" data-album-id="${albumId}" role="button" tabindex="0" aria-label="Open ${title}" style="cursor:pointer;">
              <img data-src="${this.coverSource(album.coverUrl)}" loading="lazy" alt="${title}" class="lazy-img">
            </div>
            <div class="content">
              <div class="contentBx"><h3>${title}<br><span>${artistName}</span></h3></div>
              <ul class="sci">
                <li style="--i:1"><button type="button" class="icon-btn" data-action="play-album" data-artist-id="${artistId}" data-album-id="${albumId}" title="Play" aria-label="Play ${title}">${Icons.player.play(18)}</button></li>
                <li style="--i:2"><button type="button" class="icon-btn" data-action="shuffle-album" data-artist-id="${artistId}" data-album-id="${albumId}" title="Shuffle Play" aria-label="Shuffle ${title}">${Icons.player.shuffle(18)}</button></li>
                <li style="--i:3"><button type="button" class="icon-btn heart${liked ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="album" data-heart-id="${albumId}" title="Favorite" aria-label="Favorite ${title}" aria-pressed="${liked}"></button></li>
              </ul>
            </div>
          </div>
        `;
          })
          .join("")}
      </div>
    `;
  }

  /** Artist cards linking to the artist route. */
  renderArtistCards(artists) {
    return `
      <div class="ui-grid animate-fadeInUp">
        ${artists
          .map((artist, i) => {
            const artistId = Utils.esc(artist.id);
            const name = Utils.esc(artist.artist || artist.name || "");
            const genre = Utils.esc(artist.genre || "Artist");
            const imageUrl = artist.imageUrl || window.MusicStore?.portraitUrl?.(artist.portrait) || "";
            return `
          <div class="ui-card" data-artist-id="${artistId}" data-action="open-artist" role="button" tabindex="0" style="--d: ${i * 40}ms" aria-label="Open ${name}">
            <div class="ui-art-wrap" style="border-radius: 50%;"><img data-src="${this.coverSource(imageUrl)}" loading="lazy" alt="${name}" class="lazy-img"></div>
            <div class="ui-info" style="justify-content: center; text-align: center;">
              <div class="ui-text"><span class="ui-title">${name}</span><span class="ui-sub">${genre}</span></div>
            </div>
          </div>
        `;
          })
          .join("")}
      </div>
    `;
  }

  /** Playlist cards with a four-cover mosaic. */
  renderPlaylistCards(playlists) {
    const state = this.ui.state;

    return `
      <div class="ui-grid animate-fadeInUp">
        ${playlists
          .map((playlist, i) => {
            const playlistId = Utils.esc(playlist.id);
            const name = Utils.esc(playlist.name);
            const covers = (playlist.songs || [])
              .map((id) => state.getSongById(id))
              .filter(Boolean)
              .slice(0, 4)
              .map((song) => song.coverUrl)
              .filter(Boolean);
            const liked = this.ui.favorites.isPlaylist(playlist.id);
            return `
          <div class="ui-card" data-playlist-id="${playlistId}" data-action="open-playlist" role="button" tabindex="0" aria-label="Open ${name}" style="--d: ${i * 40}ms">
            <div class="ui-art-wrap mosaic-wrap">
              ${covers.length
                ? covers.map((cover) => `<img data-src="${Utils.esc(cover)}" alt="" loading="lazy" class="lazy-img">`).join("")
                : `<div class="mosaic-empty">${Icons.general.playlist(32)}</div>`}
              <button type="button" class="ui-play-btn" data-action="play-playlist" data-playlist-id="${playlistId}" aria-label="Play ${name}" title="Play">${Icons.player.play(18)}</button>
              <button type="button" class="ui-play-btn" data-action="shuffle-playlist" data-playlist-id="${playlistId}" aria-label="Shuffle ${name}" title="Shuffle" style="left:auto;right:0.75rem;">${Icons.player.shuffle(16)}</button>
            </div>
            <div class="ui-info">
              <div class="ui-text"><span class="ui-title">${name}</span><span class="ui-sub">${(playlist.songs || []).length} songs</span></div>
              <button type="button" class="heart${liked ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="playlist" data-heart-id="${playlistId}" aria-label="Favorite ${name}" aria-pressed="${liked}"></button>
            </div>
          </div>
        `;
          })
          .join("")}
      </div>
    `;
  }

  /** Resolve the markup for a tab from current state and caches. */
  contentFor(tab) {
    const key = this.normalizeTab(tab);
    const state = this.ui.state;

    if (key === "songs") {
      const ids = state.favoriteSongs || [];
      if (!ids.length) {
        return this.emptyState("<i class='fad fa-hearts'></i>", "No favorite songs yet", "Tap the heart on any track to save it.");
      }
      const songs = ids.map((id) => state.getSongById(id)).filter(Boolean);
      if (!songs.length) {
        return this.emptyState("<i class='fad fa-hearts'></i>", "No favorite songs available", "Your saved songs could not be loaded right now.");
      }
      return this.renderSongCards(songs);
    }

    if (key === "artists") {
      const ids = state.favoriteArtists || [];
      if (!ids.length) {
        return this.emptyState("🎤", "No favorite artists yet", "Save the artists you love most.");
      }
      const artists = ids.map((id) => state.getArtistById(id)).filter(Boolean);
      if (!artists.length) {
        return this.emptyState("🎤", "No favorite artists available", "Your saved artists could not be loaded right now.");
      }
      return this.renderArtistCards(artists);
    }

    if (key === "albums") {
      const ids = state.favoriteAlbums || [];
      if (!ids.length) {
        return this.emptyState("💿", "No favorite albums yet", "Mark standout albums to keep them close.");
      }
      const albums = ids.map((id) => state.getAlbumById(id)).filter(Boolean);
      if (!albums.length) {
        return this.emptyState("💿", "No favorite albums available", "Your saved albums could not be loaded right now.");
      }
      return this.renderAlbumCards(albums);
    }

    if (key === "playlists") {
      const playlists = state.playlists || [];
      return playlists.length
        ? this.renderPlaylistCards(playlists)
        : this.emptyState("📚", "No playlists yet", "Create a playlist to curate your mood.");
    }

    return "";
  }

  // //////////////////////////////////////////////////////////////////////
  // Page lifecycle
  // //////////////////////////////////////////////////////////////////////
  /** Page shell; includes the active tab immediately when data is cached. */
  render() {
    const state = this.ui.state;
    const tab = this.normalizeTab(state.favoritesTab);
    const initial = this.needsLoad(tab) ? this.loadingMarkup() : this.contentFor(tab);

    return `
      <div data-page="favorites" class="page animate-fadeInUp">
        <header class="pageHeader">
          <h1 class="pageTitle">Favorites</h1>
          <nav class="tabs" role="tablist" aria-label="Favorites">${this.tabs
            .map(({ key, label }) => {
              const active = key === tab;
              return `<button type="button" class="tab-btn${active ? ` ${StateClasses.ACTIVE}` : ""}" data-tab="${key}" data-action="favorites-tab" role="tab" aria-selected="${active}" aria-controls="favorites-content">${label}</button>`;
            })
            .join("")}</nav>
        </header>
        <div id="favorites-content" role="tabpanel">${initial}</div>
      </div>
    `;
  }

  /** Wire page actions, live updates and async hydration for this visit. */
  mount(root, scope) {
    const state = this.ui.state;
    const page = root?.matches?.('[data-page="favorites"]')
      ? root
      : root?.querySelector?.('[data-page="favorites"]');
    if (!page) return;

    Actions.register(scope, {
      "favorites-tab": (event, element) => {
        const next = element?.dataset?.tab;
        if (!this.isTab(next)) return;
        if (next === this.normalizeTab(state.favoritesTab)) return;
        state.favoritesTab = next;
        this.ui.navigate("favorites", { tab: next });
      },
    });

    const container = page.querySelector("#favorites-content");
    if (!container) return;

    const load = async (showLoading = false) => {
      const seq = ++this.requestSeq;
      const currentTab = this.normalizeTab(state.favoritesTab);
      if (showLoading) container.innerHTML = this.loadingMarkup();
      const html = await this.tabContent(currentTab);
      if (!scope.active || seq !== this.requestSeq || !container.isConnected) return;
      if (this.normalizeTab(state.favoritesTab) !== currentTab) return;
      container.innerHTML = html;
      window.heartManager?.refresh(container);
    };

    const activeTab = this.normalizeTab(state.favoritesTab);
    if (this.needsLoad(activeTab)) load(true);
    else window.heartManager?.refresh(container);

    scope.on(Events.FAVORITE_CHANGE, (event) => {
      const type = event.detail?.type;
      if (type && type !== "all") {
        const tabType = {
          songs: "song",
          albums: "album",
          artists: "artist",
          playlists: "playlist",
        }[this.normalizeTab(state.favoritesTab)];
        if (tabType !== type) return;
      }
      load(false);
    });

    scope.on(Events.PLAYLIST_CHANGE, () => {
      if (this.normalizeTab(state.favoritesTab) !== "playlists") return;
      load(false);
    });
  }
}
