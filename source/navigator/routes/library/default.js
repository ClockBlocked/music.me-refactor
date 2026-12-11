class Library {
  static settings = {
    views: [
      ["overview", "Overview"],
      ["songs", "Songs"],
      ["albums", "Albums"],
      ["artists", "Artists"],
      ["playlists", "Playlists"],
      ["genres", "Genres"],
    ],
    sorts: [
      { value: "recent", label: "Recently Added" },
      { value: "title", label: "Title A-Z" },
      { value: "artist", label: "Artist A-Z" },
      { value: "yearDesc", label: "Newest First" },
      { value: "yearAsc", label: "Oldest First" },
      { value: "mostPlayed", label: "Most Played" },
    ],
    sortLabels: {
      recent: "Recently Added",
      title: "Title A-Z",
      artist: "Artist A-Z",
      yearDesc: "Newest First",
      yearAsc: "Oldest First",
      mostPlayed: "Most Played",
    },
    meta: {
      overview: ["Explore Your Collection", "A curated overview of your music."],
      songs: ["All Songs", "Every track in your library."],
      albums: ["All Albums", "Hover an album for the full story."],
      artists: ["All Artists", "The people behind your music."],
      playlists: ["All Playlists", "Your curated collections."],
      genres: ["All Genres", "Browse by mood and style."],
    },
    filter: { type: "all", value: null, label: "" },
    root: '[data-page="library"].bp',
    retry: { attempts: 60, delay: 50 },
    search: { delay: 160 },
    menu: { offset: 6, margin: 8 },
    loading: { delay: 200 },
  };

  constructor(ui) {
    this.ui = ui;
    this.view = "overview";
    this.filter = { ...Library.settings.filter };
    this.sort = "recent";
    this.mode = "grid";
    this.query = "";
  }

  status = {
    loaded: false,
    loading: null,
    menuCloser: null,
  };

  dom = {
    root: () => document.querySelector(Library.settings.root),

    loadingLayer: (root) => root?.querySelector("#loadingLayer"),

    resultsHeader: (root) => root?.querySelector("#browseResultsHeader"),

    resultsCount: (root) => root?.querySelector("#browseResultsCount"),

    content: (root) => root?.querySelector(".contentSection"),

    tabs: (root) => root?.querySelectorAll(".browseTab") || [],
  };

  data = {
    esc: (text) => Utils.esc(text == null ? "" : String(text)),

    songs: () => {
      if (!window.MusicStore) return [];
      return Array.from(window.MusicStore.songCache.values());
    },

    albums: () => {
      if (!window.MusicStore) return [];

      const state = this.ui.state;
      const albums = [];

      for (const album of window.MusicStore.albumCache.values()) {
        if (album._discographyOnly) continue;

        const totalSeconds = (album.songs || []).reduce((sum, song) => {
          const parts = String(song.duration || "0:0").split(":");
          return sum + (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
        }, 0);

        const plays = (album.songs || []).reduce(
          (sum, song) => sum + (state.getPlayCount ? state.getPlayCount(song.id) : 0),
          0
        );

        albums.push({
          artistId: album.artistId,
          artistName: album.artistName,
          albumId: album.id,
          albumName: album.album,
          coverUrl: album.coverUrl,
          genre: (state.getArtistById?.(album.artistId)?.genre) || "",
          year: album.year || "",
          songs: album.songs || [],
          songCount: (album.songs || []).length,
          totalSeconds,
          plays,
        });
      }

      return albums;
    },

    artists: () => {
      if (!window.MusicStore) return [];

      const state = this.ui.state;
      const index = window.MusicStore.index || [];

      return index.map((entry) => {
        const full = window.MusicStore.artists[String(entry.id)];
        const albumCount = (full?.albums && full.albums.length) || entry.albumCount || 0;

        let songCount = 0;
        if (full?.albums) {
          songCount = full.albums.reduce((count, album) => count + (album.songCount || 0), 0);
        }

        return {
          id: entry.id,
          name: entry.artist,
          imageUrl: full?.imageUrl || window.MusicStore.portraitUrl(full?.portrait) || "",
          genre: entry.genre || "",
          albumCount,
          songCount,
          plays: full?.albums
            ? full.albums.reduce((sum, album) => {
                const record = window.MusicStore.albumCache.get(String(album.id));
                if (!record || record._discographyOnly) return sum;

                return sum + (record.songs || []).reduce(
                  (total, song) => total + (state.getPlayCount ? state.getPlayCount(song.id) : 0),
                  0
                );
              }, 0)
            : 0,
        };
      });
    },

    genres: () => {
      const counts = new Map();

      this.data.songs().forEach((song) => {
        if (!song.genre) return;
        counts.set(song.genre, (counts.get(song.genre) || 0) + 1);
      });

      return [...counts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);
    },

    minutes: (totalSeconds) => {
      if (!totalSeconds) return "";

      const minutes = Math.round(totalSeconds / 60);
      if (minutes < 60) return `${minutes} min`;

      return `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
    },
  };

  selection = {
    filter: (items) => {
      const filter = this.filter;
      if (filter.type === "all" || filter.value == null) return items;

      return items.filter((item) => {
        if (filter.type === "artist") {
          return String(item.artistId ?? item.id) === String(filter.value);
        }

        if (filter.type === "genre") {
          return (item.genre || "").toLowerCase() === String(filter.value).toLowerCase();
        }

        if (filter.type === "year") {
          return String(item.year || "") === String(filter.value);
        }

        if (filter.type === "decade") {
          return item.year && Math.floor(Number(item.year) / 10) * 10 === Number(filter.value);
        }

        return true;
      });
    },

    search: (items) => {
      const query = this.query.trim().toLowerCase();
      if (!query) return items;

      return items.filter((item) =>
        [item.title, item.albumName, item.name, item.album, item.artist, item.artistName, item.genre]
          .filter(Boolean)
          .some((text) => String(text).toLowerCase().includes(query))
      );
    },

    sort: (items) => {
      const by = {
        title: (a, b) => String(a.title ?? a.albumName ?? a.name ?? "")
          .localeCompare(String(b.title ?? b.albumName ?? b.name ?? "")),
        artist: (a, b) => String(a.artist ?? a.artistName ?? a.name ?? "")
          .localeCompare(String(b.artist ?? b.artistName ?? b.name ?? "")),
        yearDesc: (a, b) => (Number(b.year) || 0) - (Number(a.year) || 0),
        yearAsc: (a, b) => (Number(a.year) || 0) - (Number(b.year) || 0),
        mostPlayed: (a, b) => (b.plays || 0) - (a.plays || 0),
      }[this.sort];

      return by ? [...items].sort(by) : items;
    },

    run: (items) => this.selection.sort(this.selection.search(this.selection.filter(items))),
  };

  cards = {
    album: (album) => {
      const isFav = this.ui.favorites.isAlbum(album.albumId);
      const playData = this.data.esc(JSON.stringify({
        artistId: album.artistId,
        albumId: album.albumId,
      }));

      const meta = [
        `${album.songCount} song${album.songCount === 1 ? "" : "s"}`,
        this.data.minutes(album.totalSeconds),
        album.plays ? `${album.plays} play${album.plays === 1 ? "" : "s"}` : "",
      ]
        .filter(Boolean)
        .join(" • ");

      return `
      <article class="albumCard" data-artist-id="${this.data.esc(album.artistId)}" data-album-id="${this.data.esc(album.albumId)}" tabindex="0" aria-label="${this.data.esc(album.albumName)}">
        <div class="albumArtwork">
          <img src="${this.data.esc(album.coverUrl || "")}" alt="${this.data.esc(album.albumName)}" loading="lazy">
          <button class="albumPlay" type="button" aria-label="Play ${this.data.esc(album.albumName)}" data-play-album='${playData}'>${Icons.player.play(16)}</button>
          <div class="albumHover">
            <div class="albumHoverTop">${album.year ? `<span class="albumBadge">${this.data.esc(album.year)}</span>` : ""}${album.genre ? `<span class="albumBadge albumBadgeGenre">${this.data.esc(album.genre)}</span>` : ""}</div>
            <div class="albumHoverBody"><h3 class="albumHoverTitle">${this.data.esc(album.albumName)}</h3><p class="albumHoverArtist">${this.data.esc(album.artistName)}</p><p class="albumHoverMeta">${meta}</p></div>
            <div class="albumHoverActions">
              <button type="button" class="albumHoverPlay" data-play-album='${playData}'>${Icons.player.play(13)} Play</button>
              <button type="button" class="albumHoverBtn${isFav ? " favorited" : ""}" aria-label="Favorite album" title="${isFav ? "Remove from favorites" : "Add to favorites"}" data-action="toggle-favorite-album" data-album-id="${this.data.esc(album.albumId)}"><i class="fa-solid fa-heart ${isFav ? "liked-icon" : "not-liked-icon"}"></i></button>
              <button type="button" class="albumHoverBtn" aria-label="Add to queue" title="Add to queue" data-action="add-album-to-queue" data-album-id="${this.data.esc(album.albumId)}">${Icons.general.plus(16)}</button>
              <button type="button" class="albumHoverBtn" aria-label="More options" title="More options" data-album-more data-artist-id="${this.data.esc(album.artistId)}" data-album-id="${this.data.esc(album.albumId)}">${Icons.general.moreVert(16)}</button>
            </div>
          </div>
        </div>
      </article>
    `;
    },

    albumRow: (album) => `
      <div class="rowItem" data-artist-id="${this.data.esc(album.artistId)}" data-album-id="${this.data.esc(album.albumId)}">
        <div class="rowArtwork"><img src="${this.data.esc(album.coverUrl || "")}" alt="" loading="lazy"></div>
        <span class="rowPrimary">${this.data.esc(album.albumName)}</span>
        <span class="rowSecondary">${this.data.esc(album.artistName)}</span>
        <span class="rowMeta">${album.year ? this.data.esc(album.year) + " • " : ""}${album.songCount} songs</span>
        <div class="rowActions">
          <button type="button" class="tableAction" aria-label="Play" data-play-album='${this.data.esc(JSON.stringify({ artistId: album.artistId, albumId: album.albumId }))}'>${Icons.player.play(14)}</button>
          <button type="button" class="tableAction" aria-label="More options" data-album-more data-artist-id="${this.data.esc(album.artistId)}" data-album-id="${this.data.esc(album.albumId)}">${Icons.general.moreVert(16)}</button>
        </div>
      </div>
    `,

    artist: (artist) => `
      <article class="artistCard" data-artist-id="${this.data.esc(artist.id)}">
        <div class="artistPortrait"><img src="${this.data.esc(artist.imageUrl || "")}" alt="${this.data.esc(artist.name)}" loading="lazy"></div>
        <div class="artistInfo">
          <span class="artistName">${this.data.esc(artist.name)}</span>
          <p class="artistDetails">${artist.albumCount} album${artist.albumCount === 1 ? "" : "s"} • ${artist.songCount} song${artist.songCount === 1 ? "" : "s"}</p>
          <div class="artistActions"><button type="button" class="artistButton primary" data-artist-open="${this.data.esc(artist.id)}">View Artist</button><button type="button" class="artistButton" data-artist-play="${this.data.esc(artist.id)}">Play</button></div>
        </div>
      </article>
    `,

    artistRow: (artist) => `
      <div class="rowItem" data-artist-id="${this.data.esc(artist.id)}">
        <div class="rowArtwork round"><img src="${this.data.esc(artist.imageUrl || "")}" alt="" loading="lazy"></div>
        <span class="rowPrimary">${this.data.esc(artist.name)}</span>
        <span class="rowSecondary">${this.data.esc(artist.genre || "Artist")}</span>
        <span class="rowMeta">${artist.albumCount} albums • ${artist.songCount} songs</span>
        <div class="rowActions">
          <button type="button" class="tableAction" aria-label="Play artist" data-artist-play="${this.data.esc(artist.id)}">${Icons.player.play(14)}</button>
          <button type="button" class="tableAction" aria-label="View artist" data-artist-open="${this.data.esc(artist.id)}">${Icons.general.arrowRight(14)}</button>
        </div>
      </div>
    `,

    playlist: (playlist, state) => {
      const covers = playlist.songs
        .map((id) => state.getSongById(id))
        .filter(Boolean)
        .map((song) => song.coverUrl)
        .filter(Boolean);

      while (covers.length < 4 && covers.length) {
        covers.push(covers[covers.length % Math.max(covers.length, 1)] || "");
      }

      const isFav = this.ui?.favorites?.isPlaylist?.(playlist.id) || false;
      const mosaic = covers
        .slice(0, 4)
        .map((cover) => `<img src="${this.data.esc(cover)}" alt="" loading="lazy">`)
        .join("") || `<div class="playlistMosaicEmpty">${Icons.general.playlist(28)}</div>`;

      return `
      <article class="playlistCard" data-playlist-id="${this.data.esc(playlist.id)}">
        <button type="button" class="heart playlistCardHeart${isFav ? " favorited is-favorite" : ""}" data-heart-playlist="${this.data.esc(playlist.id)}" aria-label="Favorite playlist"></button>
        <div class="playlistMosaic">${mosaic}</div>
        <div class="playlistInformation">
          <span class="playlistType">Playlist</span>
          <h3 class="playlistName">${this.data.esc(playlist.name)}</h3>
          ${playlist.description ? `<p class="playlistDescription">${this.data.esc(playlist.description)}</p>` : ""}
          <span class="playlistCount">${playlist.songs.length} song${playlist.songs.length === 1 ? "" : "s"}</span>
        </div>
      </article>
    `;
    },

    genre: (genre) => `<article class="genreCard" data-genre="${this.data.esc(genre.name)}"><h3 class="genreName">${this.data.esc(genre.name)}</h3><p class="genreCount">${genre.count} song${genre.count === 1 ? "" : "s"}</p></article>`,

    song: (song, index) => {
      const isFav = this.ui.favorites.isSong(song.id);

      return `
      <tr data-song-id="${this.data.esc(song.id)}" data-artist-id="${this.data.esc(song.artistId)}" data-album-id="${this.data.esc(song.albumId)}" data-context='${this.data.esc(JSON.stringify({ artistId: song.artistId, albumId: song.albumId }))}'>
        <td class="tableNum">${index + 1}</td>
        <td>
          <div class="tableSong">
            <div class="tableArtwork"><img src="${this.data.esc(song.coverUrl || "")}" alt="" loading="lazy"></div>
            <div class="tableSongInformation"><span class="tableSongTitle">${this.data.esc(song.title)}</span><span class="tableSongArtist">${this.data.esc(song.artist)}</span></div>
          </div>
        </td>
        <td>${this.data.esc(song.album)}</td>
        <td>${this.data.esc(song.year || "-")}</td>
        <td>${this.data.esc(song.duration || "")}</td>
        <td>
          <div class="rowActions">
            <button type="button" class="tableAction heart${isFav ? " favorited is-favorite" : ""}" aria-label="Favorite" data-fav-song="${this.data.esc(song.id)}">${this.ui.likeStatus("song", isFav, false, null)}</button>
            <button type="button" class="tableAction" aria-label="More options" data-more-song="${this.data.esc(song.id)}">${Icons.general.moreVert(16)}</button>
          </div>
        </td>
      </tr>
    `;
    },

    empty: (title, description) => `<div class="emptyState"><div class="emptyIcon">${Icons.general.search(34)}</div><h3 class="emptyTitle">${this.data.esc(title)}</h3><p class="emptyDescription">${this.data.esc(description)}</p></div>`,

    section: (title, sub) => `<div class="resultsHeader"><div><h2 class="resultsTitle">${this.data.esc(title)}</h2><p class="resultsSubtitle">${this.data.esc(sub)}</p></div></div>`,
  };

  views = {
    songs: (state) => {
      const songs = this.selection.run(this.data.songs());
      if (!songs.length) return this.cards.empty("No songs match", "Try clearing your search or filters.");

      const rows = songs.map((song, index) => this.cards.song(song, index)).join("");
      return `<div class="songTableWrapper"><table class="songTable"><thead><tr><th>#</th><th>Title</th><th>Album</th><th>Year</th><th>Time</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
    },

    albums: (state) => {
      const albums = this.selection.run(this.data.albums());
      if (!albums.length) return this.cards.empty("No albums match", "Try clearing your search or filters.");

      return this.mode === "grid"
        ? `<div class="albumGrid">${albums.map((album) => this.cards.album(album)).join("")}</div>`
        : `<div class="rowsList">${albums.map((album) => this.cards.albumRow(album)).join("")}</div>`;
    },

    artists: (state) => {
      const artists = this.selection.run(this.data.artists());
      if (!artists.length) return this.cards.empty("No artists match", "Try clearing your search or filters.");

      return this.mode === "grid"
        ? `<div class="artistGrid">${artists.map((artist) => this.cards.artist(artist)).join("")}</div>`
        : `<div class="rowsList">${artists.map((artist) => this.cards.artistRow(artist)).join("")}</div>`;
    },

    playlists: (state) => {
      const query = this.query.trim().toLowerCase();
      const playlists = (state.playlists || []).filter(
        (playlist) => !query || playlist.name.toLowerCase().includes(query)
      );

      if (!playlists.length) return this.cards.empty("No playlists yet", "Create a playlist and it will show up here.");

      return `<div class="playlistGrid">${playlists
        .map((playlist) => this.cards.playlist(playlist, state))
        .join("")}</div>`;
    },

    genres: (state) => {
      const genres = this.selection.run(this.data.genres());
      if (!genres.length) return this.cards.empty("No genres found", "Your library genres will appear here.");

      return `<div class="genreGrid">${genres
        .map((genre) => this.cards.genre(genre))
        .join("")}</div>`;
    },

    overview: (state) => {
      const albums = this.data.albums();
      const recentAlbums = this.selection.run([...albums].reverse()).slice(0, 10);
      const artists = this.selection.run(this.data.artists())
        .sort((a, b) => b.songCount - a.songCount)
        .slice(0, 5);
      const playlists = (state.playlists || []).slice(0, 3);
      const genres = this.data.genres().slice(0, 8);

      return `
      ${recentAlbums.length ? `<section>${this.cards.section("Recently Added", "New additions to your collection.")}<div class="albumGrid">${recentAlbums.map((album) => this.cards.album(album)).join("")}</div></section>` : ""}
      ${artists.length ? `<section style="margin-top: 3rem">${this.cards.section("Popular Artists", "Artists with the most music in your collection.")}<div class="artistGrid">${artists.map((artist) => this.cards.artist(artist)).join("")}</div></section>` : ""}
      ${playlists.length ? `<section style="margin-top: 3rem">${this.cards.section("Explore Playlists", "Curated collections ready to explore.")}<div class="playlistGrid">${playlists.map((playlist) => this.cards.playlist(playlist, state)).join("")}</div></section>` : ""}
      ${genres.length ? `<section style="margin-top: 3rem">${this.cards.section("Browse by Genre", "Find something based on the mood.")}<div class="genreGrid">${genres.map((genre) => this.cards.genre(genre)).join("")}</div></section>` : ""}
    `;
    },

    content: (view) => {
      const state = this.ui.state;
      if (Object.hasOwn(this.views, view) && view !== "content") {
        return this.views[view](state);
      }

      return this.views.overview(state);
    },

    count: (view) => {
      const state = this.ui.state;
      const format = (count) => `${count.toLocaleString()} item${count === 1 ? "" : "s"}`;
      const counts = {
        songs: () => this.selection.run(this.data.songs()).length,
        albums: () => this.selection.run(this.data.albums()).length,
        artists: () => this.selection.run(this.data.artists()).length,
        playlists: () => (state.playlists || []).length,
        genres: () => this.selection.run(this.data.genres()).length,
        overview: () =>
          this.data.albums().length +
          this.data.artists().length +
          (state.playlists || []).length +
          this.data.genres().length,
      };

      return format(Object.hasOwn(counts, view) ? counts[view]() : counts.overview());
    },

    meta: (view) => Library.settings.meta[view] || ["", ""],

    sortLabel: () => Library.settings.sortLabels[this.sort],
  };

  menus = {
    close: () => {
      this.dom.root()?.querySelectorAll(".filterMenu").forEach((menu) => menu.remove());
    },

    open: (anchor, items, current, onSelect) => {
      this.menus.close();

      const root = this.dom.root();
      if (!root) return;

      const menu = document.createElement("div");
      menu.className = "filterMenu";
      menu.innerHTML = items.map((item) => {
        const active = String(item.value) === String(current) ? " is-active" : "";
        const count = item.count != null ? `<span class="count">${item.count}</span>` : "";

        return `<button type="button" class="filterMenuItem${active}" data-value="${this.data.esc(item.value)}"><span>${this.data.esc(item.label)}</span>${count}</button>`;
      }).join("");

      root.appendChild(menu);

      const rect = anchor.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const { offset, margin } = Library.settings.menu;

      menu.style.top = `${rect.bottom - rootRect.top + root.scrollTop + offset}px`;
      menu.style.left = `${Math.max(margin, rect.left - rootRect.left)}px`;

      menu.addEventListener("click", (event) => {
        const item = event.target.closest(".filterMenuItem");
        if (!item) return;

        event.stopPropagation();
        onSelect(item.dataset.value);
        this.menus.close();
      });

      setTimeout(() => {
        this.status.menuCloser = (event) => {
          if (!menu.contains(event.target)) this.menus.close();
        };

        document.addEventListener("click", this.status.menuCloser, { once: true });
      }, 0);
    },

    filter: (button, type) => {
      const state = this.ui.state;
      const items = this.menus.options(type, state);

      if (!items.length) {
        state.showToast?.("Nothing to filter by yet");
        return;
      }

      const current = this.filter.type === type ? this.filter.value : null;

      this.menus.open(button, items, current, (value) => {
        const item = items.find((candidate) => String(candidate.value) === String(value));
        this.filter = { type, value, label: item ? item.label : value };
        this.ui.render();
      });
    },

    options: (type, state) => {
      if (type === "artist") {
        return this.data.artists()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((artist) => ({ value: artist.id, label: artist.name, count: artist.songCount }));
      }

      if (type === "genre") {
        return this.data.genres().map((genre) => ({
          value: genre.name,
          label: genre.name,
          count: genre.count,
        }));
      }

      if (type === "year") {
        const years = [...new Set(this.data.albums().map((album) => album.year).filter(Boolean))]
          .sort()
          .reverse();

        return years.map((year) => ({ value: year, label: year }));
      }

      if (type === "decade") {
        const decades = [...new Set(
          this.data.albums()
            .map((album) => album.year)
            .filter(Boolean)
            .map((year) => Math.floor(Number(year) / 10) * 10)
        )].sort((a, b) => b - a);

        return decades.map((decade) => ({ value: decade, label: `${decade}s` }));
      }

      return [];
    },

    sort: (button) => {
      this.menus.open(button, Library.settings.sorts, this.sort, (value) => {
        this.sort = value;
        this.ui.render();
      });
    },
  };

  actions = {
    selectTab: (tab) => {
      if (tab.dataset.view === this.view) return;
      this.view = tab.dataset.view;
      this.events.refresh(true);
    },

    selectFilter: (button) => {
      const type = button.dataset.filter;

      if (type === "all") {
        if (this.filter.type === "all") return;

        this.filter = { ...Library.settings.filter };
        this.ui.render();
        return;
      }

      this.menus.filter(button, type);
    },

    selectMode: (button) => {
      if (button.dataset.viewMode === this.mode) return;

      this.mode = button.dataset.viewMode;
      this.dom.root()?.querySelectorAll(".viewButton").forEach((candidate) => {
        candidate.classList.toggle("is-active", candidate === button);
      });
      this.events.refresh(false);
    },

    moreAlbum: (button, event) => {
      window.contextMenu?.show(event.clientX, event.clientY, {
        artistId: button.dataset.artistId,
        albumId: button.dataset.albumId,
      });
    },

    playArtist: (button) => {
      this.playArtist(button.dataset.artistPlay);
    },

    openArtist: (button) => {
      this.ui.navigate("artist", button.dataset.artistOpen);
    },

    openGenre: (card) => {
      window.pagesActions?.playGenre?.(card.dataset.genre);
    },

    openPlaylist: (card) => {
      const { state } = this.ui;
      const playlist = state.playlists.find(
        (candidate) => String(candidate.id) === String(card.dataset.playlistId)
      );
      if (!playlist) return;

      state.selectedPlaylistName = playlist.name;
      state.selectedPlaylistId = playlist.id;
      this.ui.navigate("playlists");
    },

    playSong: async (row, root) => {
      const { state } = this.ui;

      let song = state.getSongById(row.dataset.songId);
      if (!song) {
        await window.MusicStore.loadAlbum(row.dataset.artistId, row.dataset.albumId).catch(() => null);
        song = state.getSongById(row.dataset.songId);
      }

      if (!song) return;

      const queue = [...root.querySelectorAll("tr[data-song-id]")]
        .map((candidate) => state.getSongById(candidate.dataset.songId))
        .filter(Boolean);

      this.ui.audioPlayer.playSong(song, queue.length ? queue : null, true, "library");
    },

    openRow: (row) => {
      this.ui.navigate("artist", row.dataset.artistId, row.dataset.albumId || null);
    },
  };

  events = {
    click: async (event, root) => {
      const handlers = [
        [".browseTab", (tab) => this.actions.selectTab(tab)],
        [".filterButton", (button) => this.actions.selectFilter(button)],
        ['[data-action="sort"]', (button) => this.menus.sort(button)],
        [".viewButton[data-view-mode]", (button) => this.actions.selectMode(button)],
        ["[data-album-more]", (button) => this.actions.moreAlbum(button, event)],
        ["[data-artist-play]", (button) => this.actions.playArtist(button)],
        ["[data-artist-open]", (button) => this.actions.openArtist(button)],
        [".genreCard[data-genre]", (card) => this.actions.openGenre(card)],
        [".playlistCard[data-playlist-id]", (card) => this.actions.openPlaylist(card)],
        ["tr[data-song-id]", (row) => this.actions.playSong(row, root)],
        [".rowItem[data-artist-id]", (row) => this.actions.openRow(row)],
      ];

      for (const [selector, handler] of handlers) {
        const match = event.target.closest(selector);
        if (!match) continue;

        if (match.matches("tr[data-song-id], .rowItem") && event.target.closest("button")) return;

        event.stopPropagation();
        handler(match);
        return;
      }
    },

    search: (root) => {
      const input = root.querySelector("#librarySearch");
      if (!input || input.browseSearchBound) return;

      input.browseSearchBound = true;

      let timer;
      input.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.query = input.value;
          this.events.refresh(false);
        }, Library.settings.search.delay);
      });
    },

    bind: (root) => {
      if (!root || root.browseDelegated) return;

      root.browseDelegated = true;
      root.addEventListener("click", (event) => this.events.click(event, root));
      this.events.search(root);
    },

    ready: (attempts = 0) => {
      const root = this.dom.root();
      if (root) {
        this.events.bind(root);
        this.events.hydrateAll(root);
        return;
      }

      const { attempts: limit, delay } = Library.settings.retry;
      if (attempts < limit) setTimeout(() => this.events.ready(attempts + 1), delay);
    },

    hydrateAll: async (root) => {
      if (!root) return;

      if (!this.status.loading) {
        this.status.loading = (async () => {
          if (this.status.loaded) return;

          await window.MusicStore.loadAllSongs();
          this.status.loaded = true;
        })();
      }

      await this.status.loading;

      this.dom.loadingLayer(root)?.classList.add("is-hidden");
      this.events.refresh(false);
    },

    refresh: (withLoading = false) => {
      const root = this.dom.root();
      if (!root) return;

      const swap = () => {
        const content = this.dom.content(root);
        if (content) {
          content.dataset.contentView = this.view;
          content.innerHTML = this.views.content(this.view);
        }

        const [title, sub] = this.views.meta(this.view);
        const header = this.dom.resultsHeader(root);
        if (header) {
          header.querySelector(".resultsTitle").textContent = title;
          header.querySelector(".resultsSubtitle").textContent = sub;
        }

        const count = this.dom.resultsCount(root);
        if (count) count.textContent = this.views.count(this.view);

        this.dom.tabs(root).forEach((tab) => {
          tab.classList.toggle("is-active", tab.dataset.view === this.view);
        });

        this.events.hydrate(root.querySelector("#browseContent"));
      };

      if (!withLoading) {
        swap();
        return;
      }

      const layer = this.dom.loadingLayer(root);
      layer?.classList.remove("is-hidden");

      setTimeout(() => {
        swap();
        layer?.classList.add("is-hidden");
      }, Library.settings.loading.delay);
    },

    hydrate: (scope) => {
      if (!scope) return;

      window.heartManager?.bindAll(scope);

      scope.querySelectorAll("[data-more-song]").forEach((el) => {
        if (el.moreBound) return;

        el.moreBound = true;
        el.addEventListener("click", (event) => {
          event.stopPropagation();
          this.ui.contentEvents.showSongMenu(el.dataset.moreSong, event);
        });
      });

      scope.querySelectorAll("[data-play-album]").forEach((el) => {
        if (el.paBound) return;

        el.paBound = true;
        el.addEventListener("click", async (event) => {
          event.stopPropagation();

          const data = JSON.parse(el.dataset.playAlbum);
          const queue = await Utils.albumQueue(data.artistId, data.albumId);
          if (queue.length) this.ui.audioPlayer.playSong(queue[0], queue, true, "album");
        });
      });

      scope.querySelectorAll('[data-action="add-album-to-queue"]').forEach((el) => {
        if (el.aqBound) return;

        el.aqBound = true;
        el.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();

          const { state } = this.ui;
          const stub = state.getAlbumById(el.dataset.albumId);
          if (!stub) return;

          const album = await window.MusicStore.loadAlbum(stub.artistId, el.dataset.albumId).catch(() => null);
          if (!album?.songs?.length) return;

          const queue = await Utils.albumQueue(stub.artistId, el.dataset.albumId);
          state.queue = [...(state.queue || []), ...queue];

          if (state.currentSong) {
            state.queueIndex = state.queue.findIndex((song) => song.id == state.currentSong.id);
          }

          state.showToast(`Added ${queue.length} song${queue.length === 1 ? "" : "s"} to queue`);
        });
      });
    },
  };

  layout = {
    filterButton: (type, label) => {
      const filter = this.filter;
      const active = filter.type === type;
      const text = active ? this.data.esc(filter.label) : label;
      const classes = active ? " has-filter is-active" : "";

      return `<button type="button" class="filterButton${classes}" data-filter="${type}">${text}<span class="filterArrow">${Icons.general.chevronDown()}</span></button>`;
    },

    page: () => {
      const filter = this.filter;
      const [title, sub] = this.views.meta(this.view);
      const view = this.view;

      const tabs = Library.settings.views.map(([key, label]) => {
        const active = view === key ? " is-active" : "";
        return `<button class="browseTab${active}" type="button" data-view="${key}">${label}</button>`;
      }).join("");

      return `
      <div data-page="library" class="bp browsePage">
        <div class="browseContainer">
          <header class="browseHeader">
            <div><span class="browseKicker">Explore</span><h1 class="browseTitle">Browse Music</h1><p class="browseDescription">Explore songs, albums, artists, playlists, genres, and everything else in your music collection.</p></div>
            <div class="searchWrapper"><span class="searchIcon" aria-hidden="true">${Icons.general.search(16)}</span><input type="search" class="librarySearch" id="librarySearch" placeholder="Search songs, artists, albums, playlists..." autocomplete="off" value="${this.data.esc(this.query)}"></div>
            <nav class="browseNavigation" aria-label="Browse categories">${tabs}</nav>
            <div class="filterToolbar">
              <div class="filterGroup">
                <button type="button" class="filterButton${filter.type === "all" ? " is-active" : ""}" data-filter="all">All</button>
                ${this.layout.filterButton("artist", "Artist")}${this.layout.filterButton("genre", "Genre")}${this.layout.filterButton("year", "Year")}${this.layout.filterButton("decade", "Decade")}
              </div>
              <div class="displayControls">
                <button type="button" class="sortButton" data-action="sort">${this.views.sortLabel()}<span>${Icons.general.chevronDown()}</span></button>
                <div class="viewToggle" aria-label="Display mode">
                  <button type="button" class="viewButton${this.mode === "grid" ? " is-active" : ""}" aria-label="Grid view" data-view-mode="grid">${Icons.general.grid(15)}</button>
                  <button type="button" class="viewButton${this.mode === "list" ? " is-active" : ""}" aria-label="List view" data-view-mode="list">${Icons.general.list(15)}</button>
                </div>
              </div>
            </div>
          </header>
          <div class="resultsHeader" id="browseResultsHeader"><div><h2 class="resultsTitle">${title}</h2><p class="resultsSubtitle">${sub}</p></div><span class="resultsCount" id="browseResultsCount">${this.views.count(this.view)}</span></div>
          <section class="dynamicContent" id="browseContent" aria-live="polite">
            <div class="loadingLayer" id="loadingLayer" aria-hidden="false"><div class="loadingContent"><div class="loadingSpinner" aria-hidden="true"></div><div><div class="loadingTitle">Loading library...</div><p class="loadingDescription">Fetching tracks from the server.</p></div></div></div>
            <div class="contentSection" data-content-view="${this.view}"></div>
          </section>
        </div>
      </div>
    `;
    },
  };

  render() {
    const html = this.layout.page();
    this.events.ready();
    return html;
  }

  async playArtist(artistId) {
    const { state } = this.ui;
    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (!artist) return;

    const queues = await Promise.all(
      (artist.albums || []).map((album) => Utils.albumQueue(artistId, album.id))
    );
    const queue = queues.flat();
    if (!queue.length) return;

    this.ui.audioPlayer.playSong(queue[0], queue, true, "artist");
    state.showToast?.(`Playing ${artist.artist}`);
  }
}
