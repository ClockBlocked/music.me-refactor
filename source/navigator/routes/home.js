/**
 * navigator/routes/home.js — Home route
 * ---------------------------------------------------------------------------
 * Builds the home dashboard and keeps it live while the page is mounted.
 *
 *   Data        Derived views over MusicStore and PlayerState
 *   Loaders     Featured release, discovery picks and recent artwork caches
 *   Cards       In-place patches for every dashboard card
 *   Render      `render()` composes the dashboard markup
 *   Mount       `mount(root, scope)` wires page actions and scoped listeners
 *   Live        Playback, favourites, playlists and library events
 *   Focus       Dashboard card focus and genre marquee focus
 */

class Home {
  /** Visual order used when inserting a card that is not in the DOM yet. */
  static CARD_ORDER = [
    "releases",
    "recents",
    "library",
    "most-played",
    "favorites",
    "discover",
    "collections",
    "genres",
  ];

  constructor(ui) {
    this.ui = ui;
    this.recentLimit = 15;
    this.mostPlayedLimit = 3;
    this.discoverArtistLimit = 5;
    this.discoverSongsPerArtist = 3;
    this.genreLimit = 14;

    this.discoverIndex = 0;
    this.discoverCache = null;
    this.featuredRelease = null;
    this.focusedGenre = null;

    this.root = null;
    this.scope = null;
    this.generation = 0;
    this.loadSeq = 0;
  }

  // //////////////////////////////////////////////////////////////////////
  // Data sources
  // //////////////////////////////////////////////////////////////////////

  /** Group library artists by genre, most populated first. */
  buildGenres() {
    const index = window.MusicStore?.index || [];
    const map = new Map();
    index.forEach((entry) => {
      const name = (entry.genre || "").trim();
      if (!name) return;
      if (!map.has(name)) map.set(name, { name, count: 0, coverUrl: "" });
      map.get(name).count += 1;
    });
    return [...map.values()].sort((a, b) => b.count - a.count);
  }

  /** Counters shown on the library card. */
  getCounts(state) {
    const index = window.MusicStore?.index || [];
    return {
      songs: window.MusicStore?.songCache?.size || 0,
      albums: Array.from(window.MusicStore?.albumCache?.values() || []).filter(
        (album) => !album._discographyOnly
      ).length,
      artists: index.length,
      playlists: (state.playlists || []).length,
    };
  }

  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Listening history resolved to full song records. */
  getRecent(state) {
    return (state.recentlyPlayed || [])
      .slice(0, this.recentLimit)
      .map((song) => state.getSongById(song.id) || song)
      .filter((song) => song && song.id != null);
  }

  /** Top songs paired with their play counts. */
  getMostPlayed(state) {
    const songs =
      typeof state.getMostPlayed === "function" ? state.getMostPlayed(this.mostPlayedLimit) : [];
    return songs.map((song) => ({
      song,
      plays: typeof state.getPlayCount === "function" ? state.getPlayCount(song.id) : 0,
    }));
  }

  /** Counts and artwork used by the favourites card. */
  getFavSummary(state) {
    const songCount = (state.favoriteSongs || []).length;
    const albumCount = (state.favoriteAlbums || []).length;
    const artistCount = (state.favoriteArtists || []).length;

    let coverUrl = "";
    const latestSongId = [...(state.favoriteSongs || [])].pop();
    const latestSong = latestSongId != null ? state.getSongById(latestSongId) : null;

    if (latestSong?.coverUrl) {
      coverUrl = latestSong.coverUrl;
    } else {
      const latestAlbumId = [...(state.favoriteAlbums || [])].pop();
      const latestAlbum = latestAlbumId != null ? state.getAlbumById(latestAlbumId) : null;
      if (latestAlbum?.coverUrl) coverUrl = latestAlbum.coverUrl;
    }

    return { songCount, albumCount, artistCount, coverUrl };
  }

  // //////////////////////////////////////////////////////////////////////
  // Page lifecycle
  // //////////////////////////////////////////////////////////////////////

  /** Compose the dashboard markup from the current authoritative state. */
  render() {
    const state = this.ui.state;
    this.focusedGenre = null;

    const cards = [
      this.renderNewRelease(this.featuredRelease),
      this.renderRecentlyPlayed(this.getRecent(state)),
      this.renderLibraryCard(this.getCounts(state)),
      this.renderMostPlayed(this.getMostPlayed(state)),
      this.renderFavoritesCard(),
      this.renderDiscover(),
      this.renderCollections(state),
      this.renderGenres(),
    ].filter(Boolean);

    return `
      <div data-page="home" class="hp pageSection">
        <div class="container">
          ${this.renderHeader()}
          <section class="bentoGrid" aria-label="Music dashboard">${cards.join("")}</section>
        </div>
      </div>
    `;
  }

  /** Wire page-scoped actions, listeners and live updates, then load data. */
  mount(root, scope) {
    this.root = root;
    this.scope = scope;
    this.generation += 1;
    this.focusedGenre = null;
    this.discoverIndex = 0;

    this.registerActions(scope);
    this.bindEvents(root, scope);
    this.load();
  }

  /** The mounted dashboard element, if it is still connected. */
  getRoot() {
    return this.root?.isConnected ? this.root : null;
  }

  isActive() {
    return Boolean(
      this.scope?.active
      && this.root?.isConnected
      && this.ui.state.currentPage === "home"
      && this.getRoot()
    );
  }

  registerActions(scope) {
    Actions.register(scope, {
      "home-library": () => this.ui.navigate("library"),
      "home-favorites": () => this.ui.navigate("favorites"),
      "home-playlists": () => this.ui.navigate("playlists"),
      "home-library-row": (event, el) =>
        this.ui.navigate(el.dataset.library === "playlists" ? "playlists" : "library"),
      "home-genre": (event, el) => this.onGenre(el),
      "home-play-featured": () => this.playFeatured(),
      "home-discover-refresh": () => this.refreshDiscover(),
      "home-discover-prev": () => this.moveDiscover(-1),
      "home-discover-next": () => this.moveDiscover(1),
      "home-album-menu": (event, el) =>
        window.contextMenu?.show(event.clientX, event.clientY, {
          artistId: el.dataset.artistId,
          albumId: el.dataset.albumId,
        }),
      "home-playlist-menu": (event, el) =>
        window.contextMenu?.show(event.clientX, event.clientY, {
          playlistId: el.dataset.playlistId,
        }),
      "open-stats": () => this.statsDashboard(),
    });
  }

  bindEvents(root, scope) {
    scope.listen(
      root,
      "click",
      (event) => this.handleCardFocus(event),
      true
    );

    scope.listen(root, "focusin", (event) => {
      const grid = root.querySelector(".bentoGrid");
      const card = event.target instanceof Element
        ? event.target.closest(".musicCard[data-card]")
        : null;
      if (!card || !grid?.contains(card)) return;
      grid.querySelectorAll(".musicCard.is-card-focused").forEach((item) => {
        item.classList.remove("is-card-focused");
      });
      card.classList.add("is-card-focused");
      grid.classList.add("has-card-focus");
    });

    Gestures.outside(
      scope,
      root,
      () => {
        this.clearCardFocus();
        this.clearGenreFocus();
      },
      { event: "pointerdown" }
    );

    scope.on(Events.PLAYBACK_STATE, () => this.syncNowPlaying());
    scope.on(Events.SONG_CHANGE, () => this.syncNowPlaying());
    scope.on(Events.RECENTLY_PLAYED, (event) => this.onRecentlyPlayed(event.detail?.song));
    scope.on(Events.PLAY_COUNT_CHANGE, () => this.syncMostPlayed());
    scope.on(Events.FAVORITE_CHANGE, () => this.syncFavorites());
    scope.on(Events.PLAYLIST_CHANGE, () => {
      this.syncCollections();
      this.syncFavorites();
    });
    scope.on(Events.LIBRARY_READY, () => {
      this.discoverCache = null;
      this.discoverIndex = 0;
      this.load();
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Data loading
  // //////////////////////////////////////////////////////////////////////

  /** Load the cards that depend on library records, then patch the DOM. */
  async load() {
    const scope = this.scope;
    if (!scope?.active) return;

    const generation = this.generation;
    const seq = ++this.loadSeq;
    const valid = () => scope.active && this.generation === generation && this.loadSeq === seq;

    await Promise.all([
      this.loadFeatured(valid),
      this.loadDiscover(valid),
      this.loadRecentCache(valid),
    ]);

    if (!valid()) return;
    this.refreshLoadedCards();
  }

  async loadFeatured(valid) {
    if (this.featuredRelease) return;
    const index = window.MusicStore?.index || [];
    if (!index.length) return;

    const pick = this.shuffle(index)[0];
    const artist = await window.MusicStore.loadArtist(pick.id).catch(() => null);
    if (!valid() || !artist?.albums?.length) return;

    const albumStub = this.shuffle(artist.albums)[0];
    const album = await window.MusicStore.loadAlbum(artist.id, albumStub.id).catch(() => null);
    if (!valid() || !album) return;

    this.featuredRelease = {
      artistId: artist.id,
      artistName: artist.artist,
      albumId: album.id,
      albumName: album.album,
      coverUrl: album.coverUrl,
    };
  }

  async loadDiscover(valid) {
    if (Array.isArray(this.discoverCache) && this.discoverCache.length) return;
    const index = window.MusicStore?.index || [];
    if (!index.length) return;

    const picked = this.shuffle(index).slice(0, this.discoverArtistLimit);
    const artists = await Promise.all(
      picked.map((entry) => window.MusicStore.loadArtist(entry.id).catch(() => null))
    );
    if (!valid()) return;

    const loaded = await Promise.all(
      artists.map(async (artist) => {
        if (!artist?.albums?.length) return null;
        const albumStub = this.shuffle(artist.albums)[0];
        const album = await window.MusicStore.loadAlbum(artist.id, albumStub.id).catch(() => null);
        if (!album?.songs?.length) return null;
        return {
          artistId: artist.id,
          artistName: artist.artist,
          genre: artist.genre,
          imageUrl: artist.imageUrl,
          songs: this.shuffle(album.songs).slice(0, this.discoverSongsPerArtist),
        };
      })
    );
    if (!valid()) return;

    this.discoverCache = loaded.filter(Boolean);
    this.discoverIndex = 0;
  }

  /** Load any listening-history albums that are not cached yet. */
  async loadRecentCache(valid) {
    const recent = (this.ui.state.recentlyPlayed || []).slice(0, this.recentLimit);
    if (!recent.length) return;

    const toLoad = new Map();
    for (const ref of recent) {
      if (window.MusicStore.songCache.has(String(ref.id))) continue;
      if (ref.artistId && ref.albumId) {
        toLoad.set(`${ref.artistId}/${ref.albumId}`, { artistId: ref.artistId, albumId: ref.albumId });
      }
    }
    if (!toLoad.size) return;

    await Promise.all(
      Array.from(toLoad.values()).map(({ artistId, albumId }) =>
        window.MusicStore.loadAlbum(artistId, albumId).catch(() => null)
      )
    );
    if (!valid()) return;
  }

  refreshLoadedCards() {
    this.patchCard("releases", this.renderNewRelease(this.featuredRelease));
    this.patchCard("discover", this.renderDiscover());
    this.patchCard("recents", this.renderRecentlyPlayed(this.getRecent(this.ui.state)));
    this.patchCard("most-played", this.renderMostPlayed(this.getMostPlayed(this.ui.state)));
    this.patchCard("favorites", this.renderFavoritesCard());
  }

  // //////////////////////////////////////////////////////////////////////
  // Card patching
  // //////////////////////////////////////////////////////////////////////

  /** Replace (or insert) one dashboard card, preserving visual card order. */
  patchCard(cardKey, html) {
    if (!this.isActive()) return;
    const root = this.getRoot();
    const grid = root?.querySelector(".bentoGrid");
    if (!grid) return;

    const existing = grid.querySelector(`[data-card="${cardKey}"]`);
    if (!html) {
      existing?.remove();
      return;
    }

    const tpl = document.createElement("template");
    tpl.innerHTML = html.trim();
    const fresh = tpl.content.firstElementChild;
    if (!fresh) return;

    fresh.classList.add("card-patched");
    this.scope?.listen(fresh, "animationend", () => fresh.classList.remove("card-patched"), {
      once: true,
    });

    if (existing) {
      existing.replaceWith(fresh);
    } else {
      const order = Home.CARD_ORDER;
      const index = order.indexOf(cardKey);
      let inserted = false;
      for (const child of grid.children) {
        if (order.indexOf(child.dataset.card) > index) {
          grid.insertBefore(fresh, child);
          inserted = true;
          break;
        }
      }
      if (!inserted) grid.appendChild(fresh);
    }

    window.heartManager?.refresh(fresh);
    this.syncNowPlaying();
  }

  // //////////////////////////////////////////////////////////////////////
  // Shared helpers
  // //////////////////////////////////////////////////////////////////////

  esc(text) {
    return Utils.esc(text == null ? "" : String(text));
  }

  iconChevronLeft(size = 16) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  iconChevronRight(size = 16) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  iconShuffle(size = 16) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 5h2.2c1.1 0 2.1.55 2.7 1.47L10.1 10l2.2 3.53c.6.92 1.6 1.47 2.7 1.47H17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 15h2.2c1.1 0 2.1-.55 2.7-1.47l.9-1.43" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.1 5H17M15.1 15H17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M14.4 3.4 16.6 5l-2.2 1.6M14.4 13.4 16.6 15l-2.2 1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  sectionIconDiscover() {
    return `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7.5" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><path d="M12.9 7.1 11.4 11.4 7.1 12.9 8.6 8.6z" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
  }

  sectionIconCollections() {
    return `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.5" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><rect x="11" y="3" width="6" height="6" rx="1.5" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><rect x="3" y="11" width="6" height="6" rx="1.5" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><rect x="11" y="11" width="6" height="6" rx="1.5" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/></svg>`;
  }

  sectionIconGenres() {
    return `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 6h12M4 10h9M4 14h6" stroke="rgba(190,140,255,0.82)" stroke-width="1.4" stroke-linecap="round"/></svg>`;
  }

  musicNoteSvg(type) {
    const colors = {
      1: "rgba(190,140,255,0.5)",
      2: "rgba(130,170,255,0.48)",
      3: "rgba(255,140,190,0.46)",
      4: "rgba(120,220,200,0.46)",
    };
    const color = colors[type];
    if (color) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" color="${color}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.49219" cy="17" r="4"></circle><path d="M13.4922 17V3C13.4922 5.76142 15.7308 8 18.4922 8"></path></svg>`;
    }
    return "";
  }

  sectionTitle({ icon, title, notes = [], action = "" }) {
    return `
      <div class="section-title-wrap">
        <span class="section-title-icon" aria-hidden="true">${icon}</span>
        <h2 class="section-title">${title}</h2>
        ${notes.length ? `<div class="section-title-notes" aria-hidden="true">${notes.join("")}</div>` : ""}
        ${action}
      </div>
    `;
  }

  actionButton(action, label) {
    return `<button type="button" class="cardAction" aria-label="${this.esc(label)}" data-action="${action}">${Icons.general.arrowRight(16)}</button>`;
  }

  emptyNote(text) {
    return `<div class="hp-empty">${this.esc(text)}</div>`;
  }

  // //////////////////////////////////////////////////////////////////////
  // Hero
  // //////////////////////////////////////////////////////////////////////

  renderHeader() {
    return `
      <header class="pageHeader heroIntro" style="--i:0">
        <div class="pageHeaderContent">
          <span class="pageKicker heroKicker"><span class="heroKickerDot" aria-hidden="true"></span>Your Music</span>
          <h1 class="pageTitle heroTitle">Music, right where you left it.</h1>
          <p class="pageDescription heroSub">Pick up where you left off, find something new, or settle back into your collection.</p>
          <div class="heroCtas">
            <button type="button" class="heroCta" data-action="home-library">
              <span>View your library</span>
              ${Icons.general.arrowRight(16)}
            </button>
          </div>
        </div>
      </header>
    `;
  }

  /** Play the featured album from its first track. */
  async playFeatured() {
    const release = this.featuredRelease;
    if (!release) return;
    const album = await window.MusicStore.loadAlbum(release.artistId, release.albumId).catch(() => null);
    const songs = (album?.songs || [])
      .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
      .filter(Boolean);
    if (!songs.length) {
      window.popups?.toast({ type: "warning", message: "Could not load the featured album" });
      return;
    }
    this.ui.audioPlayer.playSong(songs[0], songs, true, "home");
  }

  // //////////////////////////////////////////////////////////////////////
  // Discover
  // //////////////////////////////////////////////////////////////////////

  discoverSongRow(song, index) {
    const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
    const title = this.esc(song.title || "Unknown Title");
    const album = this.esc(song.album || "");
    const id = this.esc(song.id);

    return `
      <div class="discoverSong${isPlaying ? " is-playing" : ""}" data-song-row data-song-id="${id}" data-play-source="home" tabindex="0" aria-label="Song ${title}">
        <span class="discoverSongIndex" aria-hidden="true">${index + 1}</span>
        <span class="discoverSongArt" aria-hidden="true"><img data-src="${this.esc(song.coverUrl || "")}" alt="" class="lazy-img"></span>
        <span class="discoverSongInfo"><span class="discoverSongTitle">${title}</span><span class="discoverSongAlbum">${album}</span></span>
        <span class="discoverSongPlay" data-action="play-song" data-song-id="${id}" role="button" tabindex="0" aria-label="Play ${title}">${Icons.player.play(14)}</span>
      </div>
    `;
  }

  discoverArtistCard(artist) {
    const name = this.esc(artist.artistName);
    const artistId = this.esc(artist.artistId);
    return `
      <div class="discoverArtist" data-artist-id="${artistId}">
        <div class="discoverArtistHead">
          <div class="discoverArtistArt"><img data-src="${this.esc(artist.imageUrl || "")}" alt="${name}" class="lazy-img"></div>
          <div class="discoverArtistMeta"><span class="discoverArtistName">${name}</span><span class="discoverArtistGenre">${this.esc(artist.genre || "Artist")}</span></div>
          <button type="button" class="discoverArtistOpen" data-action="open-artist" data-artist-id="${artistId}" aria-label="Open ${name}">${this.iconChevronRight(15)}</button>
        </div>
        <div class="discoverSongList">${artist.songs.map((song, i) => this.discoverSongRow(song, i)).join("")}</div>
      </div>
    `;
  }

  discoverNav(index, total) {
    return `
      <div class="discoverNav">
        <button type="button" class="cardAction" data-action="home-discover-refresh" aria-label="Shuffle discoveries">${this.iconShuffle(15)}</button>
        <span class="discoverCounter" data-discover-counter>${index + 1} / ${total}</span>
        <button type="button" class="cardAction" data-action="home-discover-prev" aria-label="Previous artist" ${index <= 0 ? "disabled" : ""}>${this.iconChevronLeft(16)}</button>
        <button type="button" class="cardAction" data-action="home-discover-next" aria-label="Next artist" ${index >= total - 1 ? "disabled" : ""}>${this.iconChevronRight(16)}</button>
      </div>
    `;
  }

  /** Discover carousel for the currently cached artist picks. */
  renderDiscover() {
    const artists = Array.isArray(this.discoverCache) ? this.discoverCache : [];
    if (!artists.length) return "";

    let index = Number.isFinite(this.discoverIndex) ? this.discoverIndex : 0;
    index = Math.max(0, Math.min(artists.length - 1, index));
    this.discoverIndex = index;

    return `
      <article class="musicCard discoverCard" data-card="discover">
        ${this.sectionTitle({
          icon: this.sectionIconDiscover(),
          title: "Discover",
          notes: [this.musicNoteSvg(2)],
          action: this.discoverNav(index, artists.length),
        })}
        <div class="discoverViewport"><div class="discoverTrack" style="transform: translateX(-${index * 100}%)">${artists.map((artist) => this.discoverArtistCard(artist)).join("")}</div></div>
      </article>
    `;
  }

  /** Move the discovery carousel by one artist. */
  moveDiscover(delta) {
    const artists = this.discoverCache || [];
    if (!artists.length) return;

    const current = Math.max(0, Math.min(artists.length - 1, this.discoverIndex || 0));
    const next = Math.max(0, Math.min(artists.length - 1, current + delta));
    if (next === current) return;

    this.discoverIndex = next;
    this.syncDiscover();
  }

  /** Apply the current discovery index to the DOM. */
  syncDiscover() {
    if (!this.isActive()) return;
    const root = this.getRoot();
    const track = root?.querySelector(".discoverTrack");
    if (!track) return;

    const total = track.children.length;
    if (!total) return;

    const index = Math.max(0, Math.min(total - 1, this.discoverIndex || 0));
    this.discoverIndex = index;
    track.style.transform = `translateX(-${index * 100}%)`;

    const prev = root.querySelector("[data-action='home-discover-prev']");
    const next = root.querySelector("[data-action='home-discover-next']");
    if (prev) prev.disabled = index <= 0;
    if (next) next.disabled = index >= total - 1;

    const counter = root.querySelector("[data-discover-counter]");
    if (counter) counter.textContent = `${index + 1} / ${total}`;
  }

  /** Load a fresh set of discovery picks and replace the card. */
  async refreshDiscover() {
    const scope = this.scope;
    if (!scope?.active) return;

    const generation = this.generation;
    const seq = ++this.loadSeq;
    const valid = () => scope.active && this.generation === generation && this.loadSeq === seq;

    this.discoverCache = null;
    this.discoverIndex = 0;
    await this.loadDiscover(valid);
    if (!valid()) return;

    this.patchCard("discover", this.renderDiscover());
  }

  // //////////////////////////////////////////////////////////////////////
  // Genres
  // //////////////////////////////////////////////////////////////////////

  genreTile(genre) {
    const name = this.esc(genre.name);
    const count = genre.count;
    return `
      <button type="button" class="genreTile" data-action="home-genre" data-genre="${name}" aria-label="Genre ${name}" aria-pressed="false">
        <span class="genreTileArt" aria-hidden="true">${genre.coverUrl ? `<img data-src="${this.esc(genre.coverUrl)}" alt="" class="lazy-img">` : ""}</span>
        <span class="genreTileBody"><span class="genreTileName">${name}</span><span class="genreTileCount">${count} artist${count === 1 ? "" : "s"}</span></span>
      </button>
    `;
  }

  /** Genre marquee card. */
  renderGenres() {
    const genres = this.buildGenres().slice(0, this.genreLimit);
    if (!genres.length) return "";

    const tiles = genres.map((genre) => this.genreTile(genre)).join("");

    return `
      <section class="homeGenres" aria-label="Browse by genre">
        ${this.sectionTitle({
          icon: this.sectionIconGenres(),
          title: "Genres",
          notes: [this.musicNoteSvg(2), this.musicNoteSvg(4)],
          action: this.actionButton("home-library", "Open library"),
        })}
        <div class="genreMarquee" data-genre-marquee><div class="genreMarqueeTrack">${tiles}${tiles}</div></div>
      </section>
    `;
  }

  /** Apply the current genre focus to the marquee. */
  syncGenreFocus() {
    if (!this.isActive()) return;
    const marquee = this.getRoot()?.querySelector("[data-genre-marquee]");
    if (!marquee) return;

    const focused = this.focusedGenre;
    marquee.classList.toggle("has-focus", !!focused);
    marquee.querySelectorAll(".genreTile").forEach((tile) => {
      const isFocus = !!focused && tile.dataset.genre === focused;
      tile.classList.toggle("is-focused", isFocus);
      tile.setAttribute("aria-pressed", isFocus ? "true" : "false");
    });
  }

  clearGenreFocus() {
    if (!this.focusedGenre) return;
    this.focusedGenre = null;
    this.syncGenreFocus();
  }

  /** First activation highlights the tile, second opens the genre library. */
  onGenre(tile) {
    const name = tile?.dataset.genre;
    if (!name) return;
    if (this.focusedGenre !== name) {
      this.focusedGenre = name;
      this.syncGenreFocus();
      return;
    }
    this.focusedGenre = null;
    this.syncGenreFocus();
    this.openGenre(name);
  }

  openGenre(name) {
    if (!name) return;
    this.ui.navigate("library", {
      view: "genres",
      filter: { type: "genre", value: name, label: name },
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Collections
  // //////////////////////////////////////////////////////////////////////

  collectionCard(playlist, index, state) {
    const songs = (playlist.songs || [])
      .map((id) => state.getSongById(id))
      .filter(Boolean);

    const covers = songs.map((song) => song.coverUrl).filter(Boolean);
    const uniqueCovers = [...new Set(covers)];

    let art = "";
    if (uniqueCovers.length >= 4) {
      art = `<div class="collectionMosaic">${uniqueCovers
        .slice(0, 4)
        .map((cover) => `<img data-src="${this.esc(cover)}" alt="" class="lazy-img">`)
        .join("")}</div>`;
    } else if (uniqueCovers.length >= 1) {
      art = `<img data-src="${this.esc(uniqueCovers[0])}" alt="" class="lazy-img">`;
    } else {
      art = `<div class="collectionEmpty">${Icons.general.playlistAdd(30)}</div>`;
    }

    const name = this.esc(playlist.name);
    const id = this.esc(playlist.id);
    const count = songs.length;

    return `
      <div class="collection-card" data-action="open-playlist" data-playlist-id="${id}" data-playlist-name="${name}" role="button" tabindex="0" aria-label="Open collection ${name}" style="--i:${index}">
        <div class="imgBx">${art}</div>
        <div class="content">
          <div class="contentBx"><h3>${name}<br><span>${count} song${count === 1 ? "" : "s"}</span></h3></div>
          <ul class="sci">
            <li style="--i:1"><button type="button" class="icon-btn" data-action="play-playlist" data-playlist-id="${id}" aria-label="Play collection">${Icons.player.play(18)}</button></li>
            <li style="--i:2"><button type="button" class="icon-btn" data-action="shuffle-playlist" data-playlist-id="${id}" aria-label="Shuffle collection">${this.iconShuffle(18)}</button></li>
            <li style="--i:3"><button type="button" class="icon-btn" data-action="home-playlist-menu" data-playlist-id="${id}" aria-label="More options">${Icons.general.moreVert(18)}</button></li>
          </ul>
        </div>
      </div>
    `;
  }

  collectionsInner(state) {
    const playlists = (state.playlists || []).filter((playlist) => playlist && playlist.name);
    if (!playlists.length) {
      return this.emptyNote("No collections yet - create a playlist and it will show up here.");
    }
    return `<div class="collectionGrid">${playlists
      .map((playlist, index) => this.collectionCard(playlist, index, state))
      .join("")}</div>`;
  }

  /** Playlist collections card. */
  renderCollections(state) {
    return `
      <article class="musicCard collectionsCard" data-card="collections">
        ${this.sectionTitle({
          icon: this.sectionIconCollections(),
          title: "Collections",
          notes: [this.musicNoteSvg(4), this.musicNoteSvg(3)],
          action: this.actionButton("home-playlists", "Open all collections"),
        })}
        <div class="cardContent" id="homeCollectionsWrap">${this.collectionsInner(state)}</div>
      </article>
    `;
  }

  /** Re-render the collections list in place. */
  syncCollections() {
    if (!this.isActive()) return;
    const wrap = this.getRoot()?.querySelector("#homeCollectionsWrap");
    if (!wrap) return;

    wrap.innerHTML = this.collectionsInner(this.ui.state);
    wrap.classList.remove("hp-swap");
    void wrap.offsetWidth;
    wrap.classList.add("hp-swap");
  }

  // //////////////////////////////////////////////////////////////////////
  // Rows and cards
  // //////////////////////////////////////////////////////////////////////

  songRow(song) {
    const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
    const title = this.esc(song.title || "Unknown Title");
    const id = this.esc(song.id);

    return `
      <article class="song${isPlaying ? " is-playing" : ""}" data-song-row data-song-id="${id}" data-play-source="home" tabindex="0" aria-label="${title}">
        <div class="songArtwork">
          <img data-src="${this.esc(song.coverUrl || "")}" alt="${title}" class="lazy-img">
          <button type="button" class="songArtworkOverlay" aria-label="Play ${title}" data-action="play-song" data-song-id="${id}"><span class="playIcon" aria-hidden="true">${Icons.player.play(13)}</span></button>
        </div>
        <div class="songInformation">
          <span class="songArtist">${this.esc(song.artist || "Unknown Artist")}</span>
          <span class="songTitle">${title}</span>
          <div class="songMeta"><span class="songAlbum">${this.esc(song.album || "")}</span><span aria-hidden="true">&bull;</span><span class="songDuration">${this.esc(song.duration || "")}</span></div>
        </div>
        <div class="songActions">
          <button type="button" class="songAction favorite heart" data-heart-type="song" data-heart-id="${id}" aria-label="Favorite song"></button>
          <button type="button" class="songAction" aria-label="More options" data-action="song-menu" data-song-id="${id}">${Icons.general.moreVert(18)}</button>
        </div>
      </article>
    `;
  }

  rankRow(entry, index) {
    const song = entry.song;
    const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
    const title = this.esc(song.title || "Unknown Title");
    const plays = entry.plays;

    return `
      <article class="rankItem${isPlaying ? " is-playing" : ""}" data-song-row data-song-id="${this.esc(song.id)}" data-play-source="home" tabindex="0" aria-label="${title}">
        <span class="rankNumber">${String(index + 1).padStart(2, "0")}</span>
        <div class="rankArtwork"><img data-src="${this.esc(song.coverUrl || "")}" alt="${title}" class="lazy-img"></div>
        <div class="rankInformation"><span class="rankTitle">${title}</span><span class="rankSubtitle">${this.esc(song.artist || "Unknown Artist")}</span></div>
        <span class="rankCount">${plays} play${plays === 1 ? "" : "s"}</span>
      </article>
    `;
  }

  // //////////////////////////////////////////////////////////////////////
  // Section renderers
  // //////////////////////////////////////////////////////////////////////

  /** Recently played card, including its empty state. */
  renderRecentlyPlayed(recent) {
    return `
      <article class="musicCard recentlyPlayed" data-card="recents">
        <div class="rpHeader">
          <div class="rpHeaderText">
            <span class="rpKicker">Your Listening</span>
            <h2 class="rpTitle">Recently played</h2>
          </div>
          <button type="button" class="rpHistoryChip" data-action="home-library" aria-label="View listening history">History</button>
        </div>
        <div class="cardContent"><div class="songList" id="recentSongs" aria-label="Recently played songs">${recent.length ? recent.map((song) => this.songRow(song)).join("") : this.recentsEmptyState()}</div></div>
        <div class="rpFoot">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
          <span>Listening history stays in your library</span>
        </div>
      </article>
    `;
  }

  recentsEmptyState() {
    return `
      <div class="recentsEmpty">
        <span class="recentsEmptyIcon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 1.9"/></svg>
        </span>
        <p class="recentsEmptyTitle">Your next favorite starts here.</p>
        <p class="recentsEmptySub">Play an album or track and it will appear in your listening history.</p>
        ${this.featuredRelease ? `<button type="button" class="heroGhostBtn recentsEmptyCta" data-action="home-play-featured">Play featured album</button>` : ""}
      </div>
    `;
  }

  /** Featured release hero card. */
  renderNewRelease(release) {
    if (!release) return "";

    const artistId = this.esc(release.artistId);
    const albumId = this.esc(release.albumId);
    const albumName = this.esc(release.albumName);
    const artistName = this.esc(release.artistName);

    return `
      <article class="musicCard releasesCard heroCard" data-card="releases" data-artist-id="${artistId}" data-album-id="${albumId}">
        <div class="heroMedia">
          <img class="heroBg lazy-img" data-src="${this.esc(release.coverUrl)}" alt="${albumName}">
          <span class="heroShade" aria-hidden="true"></span>

          <span class="heroPill">Featured Album</span>
          <button type="button" class="heroHeart heart" aria-label="Favorite album" data-heart-type="album" data-heart-id="${albumId}"></button>

          <div class="heroOverlay">
            <span class="heroKicker2">A Familiar Favorite</span>
            <h3 class="heroTitle2">${albumName}</h3>
            <p class="heroSub2">${artistName}<span class="heroDotSep" aria-hidden="true">·</span>Album</p>
            <div class="heroActions">
              <button type="button" class="heroPlayBtn" aria-label="Play album" data-action="play-album" data-artist-id="${artistId}" data-album-id="${albumId}">
                ${Icons.player.play(15)}
                <span>Play album</span>
              </button>
              <button type="button" class="heroGhostBtn" aria-label="Add album to queue" data-action="add-album-to-queue" data-artist-id="${artistId}" data-album-id="${albumId}">
                ${Icons.general.plus(15)}
                <span>Add to queue</span>
              </button>
              <button type="button" class="heroMoreBtn" aria-label="More album options" data-action="home-album-menu" data-release-more data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.general.moreVert(18)}</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  /** Most played ranking card. */
  renderMostPlayed(mostPlayed) {
    return `
      <article class="musicCard mostPlayed" data-card="most-played">
        ${this.sectionTitle({
          icon: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M10 16.5 C10 16.5 3 11.5 3 7 C3 4.8 4.8 3 7 3 C8.5 3 9.7 3.9 10 5 C10.3 3.9 11.5 3 13 3 C15.2 3 17 4.8 17 7 C17 11.5 10 16.5 10 16.5Z" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" fill="rgba(190,140,255,0.1)"/></svg>`,
          title: "Most Played",
          notes: [this.musicNoteSvg(1)],
          action: this.actionButton("home-library", "View most played"),
        })}
        <div class="cardContent"><div class="rankList" id="mostPlayedSongs">${mostPlayed.length ? mostPlayed.map((entry, index) => this.rankRow(entry, index)).join("") : this.emptyNote("Your most played songs will show up here once you start listening.")}</div></div>
      </article>
    `;
  }

  /** Shortcut card into the saved collections. */
  renderLibraryCard(counts) {
    const rows = [
      {
        key: "albums",
        name: "Albums",
        desc: "Your saved records",
        action: "home-library",
        icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="0.6" fill="currentColor"/></svg>`,
      },
      {
        key: "playlists",
        name: "Playlists",
        desc: "Soundtracks for every mood",
        action: "home-playlists",
        icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/></svg>`,
      },
      {
        key: "artists",
        name: "Favorite artists",
        desc: "The voices you keep close",
        action: "home-library",
        icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
      },
    ];

    return `
      <section class="musicCard madePersonal" data-card="library" aria-label="Your collection: ${counts.songs} songs, ${counts.albums} album${counts.albums === 1 ? "" : "s"}, ${counts.playlists} playlist${counts.playlists === 1 ? "" : "s"}">
        <div class="mpHeader">
          <span class="mpKicker">Made Personal</span>
          <h2 class="mpTitle">Your collection, in good company.</h2>
          <p class="mpSub">The albums, playlists, and artists you return to—easy to find, ready when you are.</p>
        </div>
        <div class="mpRows">
          ${rows
            .map(
              (row) => `
            <button type="button" class="mpRow" data-action="${row.action}" data-library="${row.key}" aria-label="Open ${row.name}">
              <span class="mpIcon" aria-hidden="true">${row.icon}</span>
              <span class="mpMeta">
                <span class="mpName">${row.name}</span>
                <span class="mpDesc">${row.desc}</span>
              </span>
              <span class="mpChevron" aria-hidden="true">${this.iconChevronRight(18)}</span>
            </button>`
            )
            .join("")}
        </div>
      </section>
    `;
  }

  /** Favourites card body. */
  favoritesCardInner() {
    const favorites = this.getFavSummary(this.ui.state);
    const total = favorites.songCount + favorites.albumCount + favorites.artistCount;

    return `
      <div class="favoriteHero">
        ${favorites.coverUrl ? `<img class="favoriteArtwork lazy-img" data-src="${this.esc(favorites.coverUrl)}" alt="Favorite album artwork">` : ""}
        <div class="favoriteInfo">
          <h3 class="favoriteTitle">Your Favorite Music</h3>
          <p class="favoriteSubtitle">${
            total
              ? `${favorites.songCount} song${favorites.songCount === 1 ? "" : "s"} &bull; ${favorites.albumCount} album${favorites.albumCount === 1 ? "" : "s"} &bull; ${favorites.artistCount} artist${favorites.artistCount === 1 ? "" : "s"}`
              : "Your most-loved songs and albums."
          }</p>
        </div>
      </div>
    `;
  }

  /** Favourites summary card. */
  renderFavoritesCard() {
    return `
      <article class="musicCard favoritesCard" data-card="favorites">
        ${this.sectionTitle({
          icon: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M10 16.5 C10 16.5 3 11.5 3 7 C3 4.8 4.8 3 7 3 C8.5 3 9.7 3.9 10 5 C10.3 3.9 11.5 3 13 3 C15.2 3 17 4.8 17 7 C17 11.5 10 16.5 10 16.5Z" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" fill="rgba(190,140,255,0.1)"/></svg>`,
          title: "Favorites",
          notes: [this.musicNoteSvg(4), this.musicNoteSvg(3)],
          action: this.actionButton("home-favorites", "View favorites"),
        })}
        <div class="favoriteContent" id="homeFavoritesCard" data-action="home-favorites" role="button" tabindex="0" aria-label="Open favorites">${this.favoritesCardInner()}</div>
      </article>
    `;
  }

  // //////////////////////////////////////////////////////////////////////
  // Stats dashboard
  // //////////////////////////////////////////////////////////////////////

  /** Working statistics modal computed from the authoritative state. */
  statsDashboard() {
    if (!window.popups) return null;
    const state = this.ui.state;
    const store = window.MusicStore || {};
    const songs = state.getAllSongs();
    const albums = Array.from(store.albumCache?.values() || []).filter(
      (album) => !album._discographyOnly
    ).length;
    const artists = (store.index || []).length;
    const playlists = (state.playlists || []).length;
    const playCounts = state.playCounts instanceof Map
      ? Array.from(state.playCounts.values())
      : [];
    const totalPlays = playCounts.reduce((sum, count) => sum + count, 0);
    const favorites =
      (state.favoriteSongs?.length || 0)
      + (state.favoriteAlbums?.length || 0)
      + (state.favoriteArtists?.length || 0)
      + (state.favoritePlaylists?.length || 0);
    const topSongs = state.getMostPlayed(5);

    const statRow = (label, value) => `
      <div class="popups-playlist-row">
        <div class="popups-playlist-info">
          <p class="popups-playlist-name">${label}</p>
          <p class="popups-playlist-meta">${value}</p>
        </div>
      </div>
    `;

    const topRows = topSongs.length
      ? topSongs
          .map(
            (song) => `
        <div class="popups-playlist-row">
          <div class="popups-playlist-cover"><img src="${this.esc(song.coverUrl || Config.DEFAULT_COVER)}" width="40" height="40" class="popups-cover-img" alt=""></div>
          <div class="popups-playlist-info">
            <p class="popups-playlist-name">${this.esc(song.title)}</p>
            <p class="popups-playlist-meta">${this.esc(song.artist || "")} • ${state.getPlayCount(song.id)} plays</p>
          </div>
        </div>`
          )
          .join("")
      : '<p class="popups-empty">No plays recorded yet.</p>';

    const content = document.createElement("div");
    content.className = "popups-stats";
    content.innerHTML = `
      <section class="popups-settings-section">
        <p class="popups-settings-label">Library</p>
        <div class="popups-playlist-list">
          ${statRow("Songs", songs.length)}
          ${statRow("Albums", albums)}
          ${statRow("Artists", artists)}
          ${statRow("Playlists", playlists)}
        </div>
      </section>
      <section class="popups-settings-section">
        <p class="popups-settings-label">Listening</p>
        <div class="popups-playlist-list">
          ${statRow("Total plays", totalPlays)}
          ${statRow("Favorites", favorites)}
        </div>
      </section>
      <section class="popups-settings-section">
        <p class="popups-settings-label">Most played</p>
        <div class="popups-playlist-list">${topRows}</div>
      </section>
    `;

    return window.popups.modal({
      title: "Your Stats",
      size: "md",
      content,
      closable: true,
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Live updates
  // //////////////////////////////////////////////////////////////////////

  /** Prepend a newly played song, animate the shift and trim overflow. */
  onRecentlyPlayed(song) {
    if (!song || !this.isActive()) return;
    const scope = this.scope;
    const state = this.ui.state;
    const resolved = state.getSongById(song.id) || song;
    if (!resolved || resolved.id == null) return;

    const list = this.getRoot().querySelector("#recentSongs");
    if (!list) return;

    list.querySelector(".hp-empty")?.remove();
    list.querySelector(".recentsEmpty")?.remove();

    const id = String(resolved.id);
    const kids = [...list.querySelectorAll(".song")];
    const existing = kids.find((row) => String(row.dataset.songId) === id);
    const tops = new Map(kids.map((kid) => [kid, kid.getBoundingClientRect().top]));

    const animateSiblings = () => {
      kids.forEach((kid) => {
        const delta = (tops.get(kid) ?? 0) - kid.getBoundingClientRect().top;
        if (!delta) return;
        kid.style.transition = "none";
        kid.style.transform = `translateY(${delta}px)`;
        scope.frame(() => {
          kid.style.transition = "transform 350ms cubic-bezier(0.22, 1, 0.36, 1)";
          kid.style.transform = "";
        });
      });
    };

    if (existing) {
      if (list.firstElementChild !== existing) {
        list.prepend(existing);
        animateSiblings();
      }
      existing.classList.remove("song-bump");
      void existing.offsetWidth;
      existing.classList.add("song-bump");
      scope.timeout(() => existing.classList.remove("song-bump"), 900);
    } else {
      const tpl = document.createElement("template");
      tpl.innerHTML = this.songRow(resolved).trim();
      const row = tpl.content.firstElementChild;
      if (!row) return;
      row.classList.add("song-enter");
      list.prepend(row);
      animateSiblings();
      window.heartManager?.refresh(row);
      scope.listen(row, "animationend", () => row.classList.remove("song-enter"), { once: true });
      scope.timeout(() => row.classList.remove("song-enter"), 900);
    }

    this.syncNowPlaying();

    const overflow = [...list.querySelectorAll(".song")].slice(this.recentLimit);
    overflow.forEach((row) => {
      row.classList.add("song-exit");
      scope.listen(row, "animationend", () => row.remove(), { once: true });
      scope.timeout(() => row.remove(), 400);
    });
  }

  /** Mark the current song across every dashboard list. */
  syncNowPlaying() {
    if (!this.isActive()) return;
    const root = this.getRoot();
    const id = this.ui.state.currentSong?.id;
    root.querySelectorAll(".song.is-playing, .rankItem.is-playing, .discoverSong.is-playing").forEach((el) => {
      el.classList.remove("is-playing");
    });
    if (id == null) return;
    const sid = String(id);
    root.querySelectorAll(".song, .rankItem, .discoverSong").forEach((el) => {
      el.classList.toggle("is-playing", String(el.dataset.songId) === sid);
    });
  }

  /** Re-render the favourites card in place. */
  syncFavorites() {
    if (!this.isActive()) return;
    const card = this.getRoot().querySelector("#homeFavoritesCard");
    if (!card) return;
    card.innerHTML = this.favoritesCardInner();
    card.classList.remove("hp-swap");
    void card.offsetWidth;
    card.classList.add("hp-swap");
  }

  /** Re-render the most played ranking in place. */
  syncMostPlayed() {
    if (!this.isActive()) return;
    const list = this.getRoot().querySelector("#mostPlayedSongs");
    if (!list) return;

    const entries = this.getMostPlayed(this.ui.state);
    list.innerHTML = entries.length
      ? entries.map((entry, index) => this.rankRow(entry, index)).join("")
      : this.emptyNote("Your most played songs will show up here once you start listening.");

    list.classList.remove("hp-swap");
    void list.offsetWidth;
    list.classList.add("hp-swap");
    this.syncNowPlaying();
  }

  // //////////////////////////////////////////////////////////////////////
  // Card focus
  // //////////////////////////////////////////////////////////////////////

  /** Toggle focus when a dashboard card is clicked. */
  handleCardFocus(event) {
    const root = this.getRoot();
    const grid = root?.querySelector(".bentoGrid");
    if (!grid) return;

    const card = event.target instanceof Element
      ? event.target.closest(".musicCard[data-card]")
      : null;
    if (!card || !grid.contains(card)) {
      this.clearCardFocus();
      return;
    }

    if (card.classList.contains("is-card-focused")) {
      this.clearCardFocus();
      return;
    }

    grid.querySelectorAll(".musicCard.is-card-focused").forEach((item) => {
      item.classList.remove("is-card-focused");
    });
    card.classList.add("is-card-focused");
    grid.classList.add("has-card-focus");
  }

  /** Remove card focus from the dashboard. */
  clearCardFocus() {
    const grid = this.getRoot()?.querySelector(".bentoGrid");
    if (!grid) return;
    grid.classList.remove("has-card-focus");
    grid.querySelectorAll(".musicCard.is-card-focused").forEach((item) => {
      item.classList.remove("is-card-focused");
    });
  }
}
