/**
 * navigator/routes/library/default.js — Library route
 * ---------------------------------------------------------------------------
 * Browse page controller for the library: overview, songs, albums, artists,
 * playlists and genres, with in-library search, filters, sorting and display
 * modes. All listeners, observers and timers live in the page scope created
 * by UIManager and are disposed automatically when the page is replaced.
 */

class Library {
  constructor(ui) {
    this.ui = ui;
    this.view = "overview";
    this.filter = { type: "all", value: null, label: "" };
    this.sort = "recent";
    this.mode = "grid";
    this.query = "";

    this._loadedAll = false;
    this._loadingPromise = null;
    this._warnedLoadFailure = false;

    this.root = null;
    this.scope = null;
    this.mountToken = 0;
    this.menu = null;
    this.menuScope = null;
    this.menuAnchor = null;
  }

  // //////////////////////////////////////////////////////////////////////
  // Data builders
  // //////////////////////////////////////////////////////////////////////
  allSongs(state) {
    if (!window.MusicStore) return [];
    if (state && typeof state.getAllSongs === "function") return state.getAllSongs();
    return Array.from(window.MusicStore.songCache.values());
  }

  allAlbums(state) {
    if (!window.MusicStore) return [];
    const albums = [];
    for (const album of window.MusicStore.albumCache.values()) {
      if (album._discographyOnly) continue;
      const songs = album.songs || [];
      const totalSeconds = songs.reduce((sum, song) => {
        const parts = String(song.duration || "0:0").split(":");
        return sum + (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
      }, 0);
      const plays = songs.reduce(
        (sum, song) => sum + (state?.getPlayCount ? state.getPlayCount(song.id) : 0),
        0
      );

      albums.push({
        artistId: album.artistId,
        artistName: album.artistName,
        albumId: album.id,
        albumName: album.album,
        coverUrl: album.coverUrl,
        genre: state?.getArtistById?.(album.artistId)?.genre || "",
        year: album.year || "",
        songs,
        songCount: songs.length,
        totalSeconds,
        plays,
      });
    }
    return albums;
  }

  allArtists(state) {
    if (!window.MusicStore) return [];
    const index = window.MusicStore.index || [];
    return index.map((entry) => {
      const full = window.MusicStore.artists[String(entry.id)];
      const albumCount = (full?.albums && full.albums.length) || entry.albumCount || 0;
      let songCount = 0;
      let plays = 0;
      if (full?.albums) {
        for (const summary of full.albums) {
          songCount += summary.songCount || 0;
          const album = window.MusicStore.albumCache.get(String(summary.id));
          if (!album || album._discographyOnly) continue;
          for (const song of album.songs || []) {
            plays += state?.getPlayCount ? state.getPlayCount(song.id) : 0;
          }
        }
      }
      return {
        id: entry.id,
        name: entry.artist,
        imageUrl:
          full?.imageUrl ||
          (typeof window.MusicStore.portraitUrl === "function"
            ? window.MusicStore.portraitUrl(full?.portrait)
            : "") ||
          "",
        genre: entry.genre || "",
        albumCount,
        songCount,
        plays,
      };
    });
  }

  allGenres(state) {
    const map = new Map();
    for (const song of this.allSongs(state)) {
      if (!song.genre) continue;
      map.set(song.genre, (map.get(song.genre) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  }

  // //////////////////////////////////////////////////////////////////////
  // Helpers
  // //////////////////////////////////////////////////////////////////////
  minutes(totalSeconds) {
    if (!totalSeconds) return "";
    const minutes = Math.round(totalSeconds / 60);
    return minutes >= 60
      ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min`
      : `${minutes} min`;
  }

  esc(text) {
    return Utils.esc(text == null ? "" : String(text));
  }

  /** Apply the active filter, search query and sort to `items`. */
  pipeline(items) {
    let out = [...items];
    const filter = this.filter;

    if (filter.type !== "all" && filter.value != null) {
      out = out.filter((item) => {
        if (filter.type === "artist") {
          return String(item.artistId ?? item.id) === String(filter.value);
        }
        if (filter.type === "genre") {
          return String(item.genre || "").toLowerCase() === String(filter.value).toLowerCase();
        }
        if (filter.type === "year") return String(item.year || "") === String(filter.value);
        if (filter.type === "decade") {
          return item.year && Math.floor(Number(item.year) / 10) * 10 === Number(filter.value);
        }
        return true;
      });
    }

    const query = this.query.trim().toLowerCase();
    if (query) {
      out = out.filter((item) =>
        [item.title, item.albumName, item.name, item.album, item.artist, item.artistName, item.genre]
          .filter(Boolean)
          .some((text) => String(text).toLowerCase().includes(query))
      );
    }

    const by = {
      title: (a, b) =>
        String(a.title ?? a.albumName ?? a.name ?? "").localeCompare(
          String(b.title ?? b.albumName ?? b.name ?? "")
        ),
      artist: (a, b) =>
        String(a.artist ?? a.artistName ?? a.name ?? "").localeCompare(
          String(b.artist ?? b.artistName ?? b.name ?? "")
        ),
      yearDesc: (a, b) => (Number(b.year) || 0) - (Number(a.year) || 0),
      yearAsc: (a, b) => (Number(a.year) || 0) - (Number(b.year) || 0),
      mostPlayed: (a, b) => (b.plays || 0) - (a.plays || 0),
    }[this.sort];

    if (by) out.sort(by);
    return out;
  }

  // //////////////////////////////////////////////////////////////////////
  // Card factories
  // //////////////////////////////////////////////////////////////////////
  albumActions(album) {
    const artistId = this.esc(album.artistId);
    const albumId = this.esc(album.albumId);
    return { artistId, albumId };
  }

  albumCard(album) {
    const { artistId, albumId } = this.albumActions(album);
    const meta = [
      `${album.songCount} song${album.songCount === 1 ? "" : "s"}`,
      this.minutes(album.totalSeconds),
      album.plays ? `${album.plays} play${album.plays === 1 ? "" : "s"}` : "",
    ]
      .filter(Boolean)
      .join(" • ");

    return `
      <article class="albumCard" data-artist-id="${artistId}" data-album-id="${albumId}" aria-label="${this.esc(album.albumName)}">
        <div class="albumArtwork">
          <img data-src="${this.esc(album.coverUrl || "")}" alt="${this.esc(album.albumName)}" class="lazy-img" decoding="async">
          <button class="albumPlay" type="button" aria-label="Play ${this.esc(album.albumName)}" data-action="play-album" data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.player.play(16)}</button>
          <div class="albumHover">
            <div class="albumHoverTop">${album.year ? `<span class="albumBadge">${this.esc(album.year)}</span>` : ""}${album.genre ? `<span class="albumBadge albumBadgeGenre">${this.esc(album.genre)}</span>` : ""}</div>
            <div class="albumHoverBody"><h3 class="albumHoverTitle">${this.esc(album.albumName)}</h3><p class="albumHoverArtist">${this.esc(album.artistName)}</p><p class="albumHoverMeta">${meta}</p></div>
            <div class="albumHoverActions">
              <button type="button" class="albumHoverPlay" data-action="play-album" data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.player.play(13)} Play</button>
              <button type="button" class="albumHoverBtn heart" data-heart-type="album" data-heart-id="${albumId}" aria-label="Favorite album"></button>
              <button type="button" class="albumHoverBtn" aria-label="Add to queue" data-action="add-album-to-queue" data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.general.plus(16)}</button>
              <button type="button" class="albumHoverBtn" aria-label="More options" data-action="library-album-menu" data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.general.moreVert(16)}</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  albumRow(album) {
    const { artistId, albumId } = this.albumActions(album);
    return `
      <div class="rowItem" role="button" tabindex="0" data-artist-id="${artistId}" data-album-id="${albumId}">
        <div class="rowArtwork"><img data-src="${this.esc(album.coverUrl || "")}" alt="" class="lazy-img" decoding="async"></div>
        <span class="rowPrimary">${this.esc(album.albumName)}</span>
        <span class="rowSecondary">${this.esc(album.artistName)}</span>
        <span class="rowMeta">${album.year ? this.esc(album.year) + " • " : ""}${album.songCount} songs</span>
        <div class="rowActions">
          <button type="button" class="tableAction" aria-label="Play ${this.esc(album.albumName)}" data-action="play-album" data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.player.play(14)}</button>
          <button type="button" class="tableAction" aria-label="More options" data-action="library-album-menu" data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.general.moreVert(16)}</button>
        </div>
      </div>
    `;
  }

  artistCard(artist) {
    return `
      <article class="artistCard" data-artist-id="${this.esc(artist.id)}">
        <div class="artistPortrait"><img data-src="${this.esc(artist.imageUrl || "")}" alt="${this.esc(artist.name)}" class="lazy-img" decoding="async"></div>
        <div class="artistInfo">
          <span class="artistName">${this.esc(artist.name)}</span>
          <p class="artistDetails">${artist.albumCount} album${artist.albumCount === 1 ? "" : "s"} • ${artist.songCount} song${artist.songCount === 1 ? "" : "s"}</p>
          <div class="artistActions"><button type="button" class="artistButton primary" data-action="open-artist" data-artist-id="${this.esc(artist.id)}">View Artist</button><button type="button" class="artistButton" data-action="play-artist" data-artist-id="${this.esc(artist.id)}">Play</button></div>
        </div>
      </article>
    `;
  }

  artistRow(artist) {
    return `
      <div class="rowItem" role="button" tabindex="0" data-artist-id="${this.esc(artist.id)}">
        <div class="rowArtwork round"><img data-src="${this.esc(artist.imageUrl || "")}" alt="" class="lazy-img" decoding="async"></div>
        <span class="rowPrimary">${this.esc(artist.name)}</span>
        <span class="rowSecondary">${this.esc(artist.genre || "Artist")}</span>
        <span class="rowMeta">${artist.albumCount} albums • ${artist.songCount} songs</span>
        <div class="rowActions">
          <button type="button" class="tableAction" aria-label="Play artist" data-action="play-artist" data-artist-id="${this.esc(artist.id)}">${Icons.player.play(14)}</button>
          <button type="button" class="tableAction" aria-label="View artist" data-action="open-artist" data-artist-id="${this.esc(artist.id)}">${Icons.general.arrowRight(14)}</button>
        </div>
      </div>
    `;
  }

  playlistCard(playlist, state) {
    const covers = playlist.songs
      .map((id) => state.getSongById(id))
      .filter(Boolean)
      .map((song) => song.coverUrl)
      .filter(Boolean);
    while (covers.length < 4 && covers.length) {
      covers.push(covers[covers.length % Math.max(covers.length, 1)] || "");
    }

    return `
      <article class="playlistCard" role="button" tabindex="0" data-playlist-id="${this.esc(playlist.id)}">
        <button type="button" class="heart playlistCardHeart" data-heart-type="playlist" data-heart-id="${this.esc(playlist.id)}" aria-label="Favorite playlist"></button>
        <div class="playlistMosaic">${
          covers
            .slice(0, 4)
            .map((cover) => `<img data-src="${this.esc(cover)}" alt="" class="lazy-img" decoding="async">`)
            .join("") || `<div class="playlistMosaicEmpty">${Icons.general.playlist(28)}</div>`
        }</div>
        <div class="playlistInformation">
          <span class="playlistType">Playlist</span>
          <h3 class="playlistName">${this.esc(playlist.name)}</h3>
          ${playlist.description ? `<p class="playlistDescription">${this.esc(playlist.description)}</p>` : ""}
          <span class="playlistCount">${playlist.songs.length} song${playlist.songs.length === 1 ? "" : "s"}</span>
        </div>
      </article>
    `;
  }

  genreCard(genre) {
    return `<article class="genreCard" role="button" tabindex="0" data-genre="${this.esc(genre.name)}"><h3 class="genreName">${this.esc(genre.name)}</h3><p class="genreCount">${genre.count} song${genre.count === 1 ? "" : "s"}</p></article>`;
  }

  songRow(song, index) {
    const context = this.esc(JSON.stringify({ artistId: song.artistId, albumId: song.albumId }));
    return `
      <tr data-song-row data-song-id="${this.esc(song.id)}" tabindex="0" data-artist-id="${this.esc(song.artistId)}" data-album-id="${this.esc(song.albumId)}" data-context='${context}'>
        <td class="tableNum">${index + 1}</td>
        <td>
          <div class="tableSong">
            <div class="tableArtwork"><img data-src="${this.esc(song.coverUrl || "")}" alt="" class="lazy-img" decoding="async"></div>
            <div class="tableSongInformation"><span class="tableSongTitle">${this.esc(song.title)}</span><span class="tableSongArtist">${this.esc(song.artist)}</span></div>
          </div>
        </td>
        <td>${this.esc(song.album)}</td>
        <td>${this.esc(song.year || "-")}</td>
        <td>${this.esc(song.duration || "")}</td>
        <td>
          <div class="rowActions">
            <button type="button" class="tableAction" aria-label="Play ${this.esc(song.title)}" data-action="play-song" data-song-id="${this.esc(song.id)}">${Icons.player.play(14)}</button>
            <button type="button" class="tableAction heart" aria-label="Favorite ${this.esc(song.title)}" data-heart-type="song" data-heart-id="${this.esc(song.id)}"></button>
            <button type="button" class="tableAction" aria-label="More options" data-action="song-menu" data-song-id="${this.esc(song.id)}">${Icons.general.moreVert(16)}</button>
          </div>
        </td>
      </tr>
    `;
  }

  // //////////////////////////////////////////////////////////////////////
  // Content / metadata
  // //////////////////////////////////////////////////////////////////////
  emptyState(title, description) {
    return `<div class="emptyState"><div class="emptyIcon">${Icons.general.search(34)}</div><h3 class="emptyTitle">${this.esc(title)}</h3><p class="emptyDescription">${this.esc(description)}</p></div>`;
  }

  sectionHead(title, sub) {
    return `<div class="resultsHeader"><div><h2 class="resultsTitle">${this.esc(title)}</h2><p class="resultsSubtitle">${this.esc(sub)}</p></div></div>`;
  }

  contentFor(view) {
    const state = this.ui.state;

    if (view === "songs") {
      const songs = this.pipeline(this.allSongs(state));
      if (!songs.length) return this.emptyState("No songs match", "Try clearing your search or filters.");
      return `<div class="songTableWrapper"><table class="songTable"><thead><tr><th>#</th><th>Title</th><th>Album</th><th>Year</th><th>Time</th><th></th></tr></thead><tbody>${songs.map((song, index) => this.songRow(song, index)).join("")}</tbody></table></div>`;
    }

    if (view === "albums") {
      const albums = this.pipeline(this.allAlbums(state));
      if (!albums.length) return this.emptyState("No albums match", "Try clearing your search or filters.");
      return this.mode === "grid"
        ? `<div class="albumGrid">${albums.map((album) => this.albumCard(album)).join("")}</div>`
        : `<div class="rowsList">${albums.map((album) => this.albumRow(album)).join("")}</div>`;
    }

    if (view === "artists") {
      const artists = this.pipeline(this.allArtists(state));
      if (!artists.length) return this.emptyState("No artists match", "Try clearing your search or filters.");
      return this.mode === "grid"
        ? `<div class="artistGrid">${artists.map((artist) => this.artistCard(artist)).join("")}</div>`
        : `<div class="rowsList">${artists.map((artist) => this.artistRow(artist)).join("")}</div>`;
    }

    if (view === "playlists") {
      const query = this.query.trim().toLowerCase();
      const playlists = (state.playlists || []).filter(
        (playlist) => !query || playlist.name.toLowerCase().includes(query)
      );
      if (!playlists.length) return this.emptyState("No playlists yet", "Create a playlist and it will show up here.");
      return `<div class="playlistGrid">${playlists.map((playlist) => this.playlistCard(playlist, state)).join("")}</div>`;
    }

    if (view === "genres") {
      const genres = this.pipeline(this.allGenres(state));
      if (!genres.length) return this.emptyState("No genres found", "Your library genres will appear here.");
      return `<div class="genreGrid">${genres.map((genre) => this.genreCard(genre)).join("")}</div>`;
    }

    const albums = this.allAlbums(state);
    const recentAlbums = this.pipeline([...albums].reverse()).slice(0, 10);
    const artists = this.pipeline(this.allArtists(state))
      .sort((a, b) => b.songCount - a.songCount)
      .slice(0, 5);
    const playlists = (state.playlists || []).slice(0, 3);
    const genres = this.allGenres(state).slice(0, 8);

    return `
      ${recentAlbums.length ? `<section>${this.sectionHead("Recently Added", "New additions to your collection.")}<div class="albumGrid">${recentAlbums.map((album) => this.albumCard(album)).join("")}</div></section>` : ""}
      ${artists.length ? `<section style="margin-top: 3rem">${this.sectionHead("Popular Artists", "Artists with the most music in your collection.")}<div class="artistGrid">${artists.map((artist) => this.artistCard(artist)).join("")}</div></section>` : ""}
      ${playlists.length ? `<section style="margin-top: 3rem">${this.sectionHead("Explore Playlists", "Curated collections ready to explore.")}<div class="playlistGrid">${playlists.map((playlist) => this.playlistCard(playlist, state)).join("")}</div></section>` : ""}
      ${genres.length ? `<section style="margin-top: 3rem">${this.sectionHead("Browse by Genre", "Find something based on the mood.")}<div class="genreGrid">${genres.map((genre) => this.genreCard(genre)).join("")}</div></section>` : ""}
    `;
  }

  countFor(view) {
    const state = this.ui.state;
    const fmt = (n) => `${n.toLocaleString()} item${n === 1 ? "" : "s"}`;

    switch (view) {
      case "songs":
        return fmt(this.pipeline(this.allSongs(state)).length);
      case "albums":
        return fmt(this.pipeline(this.allAlbums(state)).length);
      case "artists":
        return fmt(this.pipeline(this.allArtists(state)).length);
      case "playlists":
        return fmt((state.playlists || []).length);
      case "genres":
        return fmt(this.pipeline(this.allGenres(state)).length);
      default: {
        const total =
          this.allAlbums(state).length +
          this.allArtists(state).length +
          (state.playlists || []).length +
          this.allGenres(state).length;
        return fmt(total);
      }
    }
  }

  viewMeta(view) {
    return (
      {
        overview: ["Explore Your Collection", "A curated overview of your music."],
        songs: ["All Songs", "Every track in your library."],
        albums: ["All Albums", "Hover an album for the full story."],
        artists: ["All Artists", "The people behind your music."],
        playlists: ["All Playlists", "Your curated collections."],
        genres: ["All Genres", "Browse by mood and style."],
      }[view] || ["", ""]
    );
  }

  sortLabel() {
    return (
      {
        recent: "Recently Added",
        title: "Title A-Z",
        artist: "Artist A-Z",
        yearDesc: "Newest First",
        yearAsc: "Oldest First",
        mostPlayed: "Most Played",
      }[this.sort] || "Recently Added"
    );
  }

  // //////////////////////////////////////////////////////////////////////
  // Render
  // //////////////////////////////////////////////////////////////////////
  render() {
    const tabs = [
      ["overview", "Overview"],
      ["songs", "Songs"],
      ["albums", "Albums"],
      ["artists", "Artists"],
      ["playlists", "Playlists"],
      ["genres", "Genres"],
    ];

    const filter = this.filter;
    const filterBtn = (type, label) => {
      const active = filter.type === type;
      return `<button type="button" class="filterButton${active ? " has-filter is-active" : ""}" data-action="library-filter" data-filter="${type}">${active ? this.esc(filter.label) : label}<span class="filterArrow">${Icons.general.chevronDown()}</span></button>`;
    };

    const [title, sub] = this.viewMeta(this.view);
    const loaded = this._loadedAll;

    return `
      <div data-page="library" class="bp browsePage">
        <div class="browseContainer">
          <header class="browseHeader">
            <div><span class="browseKicker">Explore</span><h1 class="browseTitle">Browse Music</h1><p class="browseDescription">Explore songs, albums, artists, playlists, genres, and everything else in your music collection.</p></div>
            <div class="searchWrapper"><span class="searchIcon" aria-hidden="true">${Icons.general.search(16)}</span><input type="search" class="librarySearch" id="librarySearch" placeholder="Search songs, artists, albums, playlists..." autocomplete="off" value="${this.esc(this.query)}"></div>
            <nav class="browseNavigation" aria-label="Browse categories">${tabs
              .map(
                ([key, label]) =>
                  `<button class="browseTab${this.view === key ? " is-active" : ""}" type="button" data-action="library-view" data-view="${key}"${this.view === key ? ' aria-current="page"' : ""}>${label}</button>`
              )
              .join("")}</nav>
            <div class="filterToolbar">
              <div class="filterGroup">
                <button type="button" class="filterButton${filter.type === "all" ? " is-active" : ""}" data-action="library-filter" data-filter="all">All</button>
                ${filterBtn("artist", "Artist")}${filterBtn("genre", "Genre")}${filterBtn("year", "Year")}${filterBtn("decade", "Decade")}
              </div>
              <div class="displayControls">
                <button type="button" class="sortButton" data-action="library-sort">${this.sortLabel()}<span>${Icons.general.chevronDown()}</span></button>
                <div class="viewToggle" aria-label="Display mode">
                  <button type="button" class="viewButton${this.mode === "grid" ? " is-active" : ""}" aria-label="Grid view" data-action="library-mode" data-view-mode="grid">${Icons.general.grid(15)}</button>
                  <button type="button" class="viewButton${this.mode === "list" ? " is-active" : ""}" aria-label="List view" data-action="library-mode" data-view-mode="list">${Icons.general.list(15)}</button>
                </div>
              </div>
            </div>
          </header>
          <div class="resultsHeader" id="browseResultsHeader"><div><h2 class="resultsTitle">${title}</h2><p class="resultsSubtitle">${sub}</p></div><span class="resultsCount" id="browseResultsCount">${this.countFor(this.view)}</span></div>
          <section class="dynamicContent" id="browseContent" aria-live="polite">
            <div class="loadingLayer${loaded ? " is-hidden" : ""}" id="loadingLayer" aria-hidden="${loaded ? "true" : "false"}"><div class="loadingContent"><div class="loadingSpinner" aria-hidden="true"></div><div><div class="loadingTitle">Loading library...</div><p class="loadingDescription">Fetching tracks from the server.</p></div></div></div>
            <div class="contentSection" data-content-view="${this.view}">${this.contentFor(this.view)}</div>
          </section>
        </div>
      </div>
    `;
  }

  // //////////////////////////////////////////////////////////////////////
  // Lifecycle
  // //////////////////////////////////////////////////////////////////////
  mount(root, scope) {
    this.scope = scope;
    this.root = root.querySelector('[data-page="library"].bp') || root.querySelector('[data-page="library"]') || root;
    const token = ++this.mountToken;

    this.registerActions(scope);
    this.bindShell(scope);
    this.ensureLoaded(scope, token);
  }

  /** Drop registerActions declarations for the page's scoped lifetime. */
  registerActions(scope) {
    Actions.register(scope, {
      "library-view": (event, element) => {
        const view = element.dataset.view;
        if (!view || view === this.view) return;
        this.view = view;
        this.applyNav();
      },
      "library-filter": (event, element) => {
        const type = element.dataset.filter;
        if (!type) return;
        if (type === "all") {
          if (this.filter.type === "all") return;
          this.filter = { type: "all", value: null, label: "" };
          this.applyNav();
          return;
        }
        this.openFilterMenu(element, type);
      },
      "library-sort": (event, element) => this.openSortMenu(element),
      "library-mode": (event, element) => {
        const mode = element.dataset.viewMode;
        if (!mode || mode === this.mode) return;
        this.mode = mode;
        this.refreshContent();
      },
      "library-album-menu": (event, element) => {
        window.contextMenu?.show(event.clientX, event.clientY, {
          artistId: element.dataset.artistId,
          albumId: element.dataset.albumId,
        });
      },
    });
  }

  /** Page-local search input and card activation (click + keyboard). */
  bindShell(scope) {
    const root = this.root;

    const searchInput = root.querySelector("#librarySearch");
    if (searchInput) {
      const applyQuery = scope.debounce(() => {
        if (!scope.active) return;
        this.query = searchInput.value;
        this.refreshContent();
      }, 160);
      scope.listen(searchInput, "input", () => {
        this.query = searchInput.value;
        applyQuery();
      });
    }

    const isFlatCard = (target) =>
      target.closest(".rowItem[data-artist-id], .genreCard[data-genre], .playlistCard[data-playlist-id]");

    scope.listen(root, "click", (event) => {
      const card = isFlatCard(event.target);
      if (!card || !root.contains(card)) return;
      const control = Delegate.control(event, card);
      if (control && control !== card) return;
      this.activateCard(card);
    });

    scope.listen(root, "keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const card = isFlatCard(target);
      if (!card || card !== target) return;
      event.preventDefault();
      this.activateCard(card);
    });

    scope.on(Events.PLAYLIST_CHANGE, () => {
      if (scope.active) this.refreshContent();
    });
  }

  activateCard(card) {
    if (card.classList.contains("rowItem")) {
      const { artistId, albumId } = card.dataset;
      if (albumId) this.ui.navigate("artist", { artistId, albumId });
      else this.ui.navigate("artist", { artistId });
      return;
    }
    if (card.classList.contains("playlistCard")) {
      const playlist = this.ui.state.playlists.find(
        (entry) => String(entry.id) === String(card.dataset.playlistId)
      );
      if (!playlist) return;
      this.ui.state.selectedPlaylistName = playlist.name;
      this.ui.state.selectedPlaylistId = playlist.id;
      this.ui.navigate("playlists");
      return;
    }
    if (card.classList.contains("genreCard")) {
      this.openGenre(card.dataset.genre);
    }
  }

  /** Navigate with the current library view/sort/filter so the URL matches. */
  applyNav() {
    this.closeMenu();
    this.ui.navigate("library", {
      view: this.view,
      sort: this.sort,
      filter: { ...this.filter },
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Async loading and content refresh
  // //////////////////////////////////////////////////////////////////////
  loadAll() {
    if (this._loadedAll) return Promise.resolve(true);
    if (!this._loadingPromise) {
      this._loadingPromise = (async () => {
        let ok = false;
        try {
          await window.MusicStore.loadAllSongs();
          this._loadedAll = true;
          ok = true;
        } catch (error) {
          console.warn("[Library] full library load failed:", error);
        } finally {
          this._loadingPromise = null;
        }
        return ok;
      })();
    }
    return this._loadingPromise;
  }

  async ensureLoaded(scope, token) {
    if (this._loadedAll) {
      this.hideLoader();
      return;
    }
    const ok = await this.loadAll();
    if (!scope.active || token !== this.mountToken || !this.root?.isConnected) return;
    this.hideLoader();
    if (!ok && !this._warnedLoadFailure) {
      this._warnedLoadFailure = true;
      this.ui.state.showToast?.("Could not load the full library", "warning");
    }
    this.refreshContent();
    window.heartManager?.refresh(this.root);
  }

  hideLoader() {
    const layer = this.root?.querySelector("#loadingLayer");
    if (!layer) return;
    layer.classList.add("is-hidden");
    layer.setAttribute("aria-hidden", "true");
  }

  /** Re-render the active view in place (search, mode, playlist changes). */
  refreshContent() {
    const root = this.root;
    if (!root || !root.isConnected) return;

    const section = root.querySelector(".contentSection");
    if (section) {
      section.dataset.contentView = this.view;
      section.innerHTML = this.contentFor(this.view);
      window.heartManager?.refresh(section);
    }

    const [title, sub] = this.viewMeta(this.view);
    const titleEl = root.querySelector("#browseResultsHeader .resultsTitle");
    if (titleEl) titleEl.textContent = title;
    const subEl = root.querySelector("#browseResultsHeader .resultsSubtitle");
    if (subEl) subEl.textContent = sub;
    const countEl = root.querySelector("#browseResultsCount");
    if (countEl) countEl.textContent = this.countFor(this.view);

    root.querySelectorAll(".browseTab").forEach((tab) => {
      const active = tab.dataset.view === this.view;
      tab.classList.toggle("is-active", active);
      if (active) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    });
    root.querySelectorAll(".viewButton").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.viewMode === this.mode);
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Filter and sort menus
  // //////////////////////////////////////////////////////////////////////
  closeMenu() {
    if (this.menuScope) {
      this.menuScope.dispose();
      this.menuScope = null;
    }
    if (this.menu) {
      this.menu.remove();
      this.menu = null;
    }
    this.menuAnchor = null;
  }

  openMenu(anchor, items, current, onSelect) {
    const pageScope = this.scope;
    if (!pageScope?.active || !this.root) return;
    if (this.menuAnchor === anchor && this.menu) {
      this.closeMenu();
      return;
    }
    this.closeMenu();

    const menu = document.createElement("div");
    menu.className = "filterMenu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = items
      .map(
        (item) =>
          `<button type="button" role="menuitem" class="filterMenuItem${String(item.value) === String(current) ? " is-active" : ""}" data-value="${this.esc(item.value)}"><span>${this.esc(item.label)}</span>${item.count != null ? `<span class="count">${item.count}</span>` : ""}</button>`
      )
      .join("");

    this.root.appendChild(menu);

    const rect = anchor.getBoundingClientRect();
    const rootRect = this.root.getBoundingClientRect();
    menu.style.top = `${rect.bottom - rootRect.top + this.root.scrollTop + 6}px`;
    menu.style.left = `${Math.max(8, rect.left - rootRect.left)}px`;

    const menuScope = pageScope.child("library-menu");
    this.menuScope = menuScope;
    this.menu = menu;
    this.menuAnchor = anchor;

    menuScope.listen(menu, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest(".filterMenuItem") : null;
      if (!button || !menu.contains(button)) return;
      const value = button.dataset.value;
      this.closeMenu();
      onSelect(value);
    });

    Gestures.outside(menuScope, [menu, anchor], () => this.closeMenu());
  }

  openFilterMenu(button, type) {
    const state = this.ui.state;
    let items = [];

    if (type === "artist") {
      items = this.allArtists(state)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((artist) => ({ value: artist.id, label: artist.name, count: artist.songCount }));
    } else if (type === "genre") {
      items = this.allGenres(state).map((genre) => ({
        value: genre.name,
        label: genre.name,
        count: genre.count,
      }));
    } else if (type === "year") {
      const years = Array.from(new Set(this.allAlbums(state).map((album) => album.year).filter(Boolean)))
        .sort((a, b) => Number(b) - Number(a));
      items = years.map((year) => ({ value: year, label: String(year) }));
    } else if (type === "decade") {
      const decades = Array.from(
        new Set(
          this.allAlbums(state)
            .map((album) => album.year)
            .filter(Boolean)
            .map((year) => Math.floor(Number(year) / 10) * 10)
        )
      ).sort((a, b) => b - a);
      items = decades.map((decade) => ({ value: decade, label: `${decade}s` }));
    }

    if (!items.length) {
      state.showToast?.("Nothing to filter by yet");
      return;
    }

    const current = this.filter.type === type ? this.filter.value : null;
    this.openMenu(button, items, current, (value) => {
      const chosen = items.find((item) => String(item.value) === String(value));
      if (!chosen) return;
      if (this.filter.type === type && String(this.filter.value) === String(chosen.value)) return;
      this.filter = { type, value: chosen.value, label: chosen.label };
      this.applyNav();
    });
  }

  openSortMenu(button) {
    const items = [
      { value: "recent", label: "Recently Added" },
      { value: "title", label: "Title A-Z" },
      { value: "artist", label: "Artist A-Z" },
      { value: "yearDesc", label: "Newest First" },
      { value: "yearAsc", label: "Oldest First" },
      { value: "mostPlayed", label: "Most Played" },
    ];

    this.openMenu(button, items, this.sort, (value) => {
      if (!value || value === this.sort) return;
      this.sort = value;
      this.applyNav();
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Public playback / navigation helpers
  // //////////////////////////////////////////////////////////////////////
  /** Queue every song by an artist and start playback. */
  async playArtist(artistId) {
    if (!artistId) return;
    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (!artist) {
      this.ui.state.showToast?.("Artist could not be loaded", "warning");
      return;
    }

    const queues = await Promise.all(
      (artist.albums || []).map((album) => Utils.albumQueue(artistId, album.id))
    );
    const queue = queues.flat().filter(Boolean);
    if (!queue.length) {
      this.ui.state.showToast?.("No songs available for this artist", "info");
      return;
    }
    this.ui.audioPlayer.playSong(queue[0], queue, true, "artist");
    this.ui.state.showToast?.(`Playing ${artist.artist || artist.name || "artist"}`);
  }

  /** Show every song of a genre in the songs view. */
  openGenre(genreName) {
    if (!genreName) return;
    this.view = "songs";
    this.filter = { type: "genre", value: genreName, label: genreName };
    this.applyNav();
  }
}
