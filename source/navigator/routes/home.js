class Home {
  static settings = {
    cards: [
      "releases",
      "recents",
      "library",
      "most-played",
      "favorites",
      "discover",
      "collections",
      "genres",
    ],

    limit: {
      recent: 15,
      mostPlayed: 3,
      discoverArtists: 5,
      discoverSongs: 3,
      genres: 14,
    },

    selector: {
      page: '[data-page="home"].hp',
      grid: ".bentoGrid",
      card: ".musicCard[data-card]",
      track: ".discoverTrack",
      marquee: "[data-genre-marquee]",
      collections: "#homeCollectionsWrap",
      favorites: "#homeFavoritesCard",
      recent: "#recentSongs",
      mostPlayed: "#mostPlayedSongs",
    },

    nav: {
      "view-recents": "library",
      "view-releases": "library",
      "view-most-played": "library",
      "open-library": "library",
      "view-favorites": "favorites",
      "open-playlists": "playlists",
    },
  };

  static status = { live: false };

  constructor(ui) {
    this.ui = ui;
    this.bind.live();
  }

  session = { bootstrap: null };

  discover = { cache: null, index: 0, featured: null };

  focus = { genre: null };

  data = {
    genres: () => {
      const index = window.MusicStore?.index || [];
      const byName = new Map();

      index.forEach((entry) => {
        const name = (entry.genre || "").trim();
        if (!name) return;
        if (!byName.has(name)) byName.set(name, { name, count: 0, coverUrl: "" });
        byName.get(name).count += 1;
      });

      return [...byName.values()].sort((a, b) => b.count - a.count);
    },

    featured: () => this.discover.featured,

    counts: () => {
      const index = window.MusicStore?.index || [];
      const albums = Array.from(window.MusicStore?.albumCache?.values() || []).filter(
        (album) => !album._discographyOnly
      );

      return {
        songs: window.MusicStore?.songCache?.size || 0,
        albums: albums.length,
        artists: index.length,
        playlists: (this.ui.state.playlists || []).length,
      };
    },

    recent: () =>
      (this.ui.state.recentlyPlayed || [])
        .slice(0, Home.settings.limit.recent)
        .map((song) => this.ui.state.getSongById(song.id) || song)
        .filter(Boolean),

    mostPlayed: () => {
      const state = this.ui.state;
      const songs =
        typeof state.getMostPlayed === "function"
          ? state.getMostPlayed(Home.settings.limit.mostPlayed)
          : [];

      return songs.map((song) => ({
        song,
        plays: state.getPlayCount ? state.getPlayCount(song.id) : 0,
      }));
    },

    favorites: () => {
      const state = this.ui.state;
      const songCount = (state.favoriteSongs || []).length;
      const albumCount = (state.favoriteAlbums || []).length;
      const artistCount = (state.favoriteArtists || []).length;

      const latestSongId = [...(state.favoriteSongs || [])].pop();
      const latestSong = latestSongId != null ? state.getSongById(latestSongId) : null;
      let coverUrl = latestSong?.coverUrl || "";

      if (!coverUrl) {
        const latestAlbumId = [...(state.favoriteAlbums || [])].pop();
        const latestAlbum = latestAlbumId != null ? state.getAlbumById(latestAlbumId) : null;
        if (latestAlbum?.coverUrl) coverUrl = latestAlbum.coverUrl;
      }

      return { songCount, albumCount, artistCount, coverUrl };
    },

    playlist: (id) => {
      const state = this.ui.state;
      const playlist = (state.playlists || []).find(
        (candidate) => String(candidate.id) === String(id)
      );

      return playlist
        ? (playlist.songs || []).map((songId) => state.getSongById(songId)).filter(Boolean)
        : [];
    },

    shuffle: (items) => {
      const copy = [...items];

      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }

      return copy;
    },
  };

  text = {
    esc: (value) => Utils.esc(value),

    css: (value) => String(value).replace(/"/g, '\\"'),
  };

  icons = {
    chevronLeft: (size = 16) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,

    chevronRight: (size = 16) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 4.5 13 10l-5.5 5.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,

    shuffle: (size = 16) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 5h2.2c1.1 0 2.1.55 2.7 1.47L10.1 10l2.2 3.53c.6.92 1.6 1.47 2.7 1.47H17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 15h2.2c1.1 0 2.1-.55 2.7-1.47l.9-1.43" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.1 5H17M15.1 15H17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M14.4 3.4 16.6 5l-2.2 1.6M14.4 13.4 16.6 15l-2.2 1.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,

    discover: () =>
      `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7.5" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><path d="M12.9 7.1 11.4 11.4 7.1 12.9 8.6 8.6z" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" stroke-linejoin="round"/></svg>`,

    collections: () =>
      `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="6.5" width="11" height="11" rx="2.6" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><path d="M6 4.4h8.4A3.1 3.1 0 0 1 17.5 7.5V15" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" stroke-linecap="round"/></svg>`,

    genres: () =>
      `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="2.5" width="6.4" height="6.4" rx="2" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><rect x="11.1" y="2.5" width="6.4" height="6.4" rx="2" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><rect x="2.5" y="11.1" width="6.4" height="6.4" rx="2" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/><rect x="11.1" y="11.1" width="6.4" height="6.4" rx="2" stroke="rgba(190,140,255,0.82)" stroke-width="1.2"/></svg>`,

    note: (type) => {
      const color = "rgba(190,140,255,0.85)";

      if (type === 1) {
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" color="${color}" fill="none" stroke="${color}" stroke-width="1.5"><circle cx="17.9922" cy="15.75" r="3"></circle><circle cx="5.99219" cy="17.75" r="3"></circle><path d="M8.99219 17.75V9.66559M8.99219 9.66559V8.77944C8.99219 7.26371 8.99219 6.50585 9.41578 5.9576C9.83937 5.40936 10.5669 5.22555 12.022 4.85793L16.022 3.84738C18.3099 3.26938 19.4538 2.98038 20.223 3.58727C20.859 4.08907 20.9691 4.99061 20.9882 6.63495M8.99219 9.66559L20.9882 6.63495M20.9922 15.7289V7.76889C20.9922 7.35623 20.9922 6.9793 20.9882 6.63495M20.9882 6.63495L20.9922 6.63394" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
      }

      if (type === 2) {
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" color="${color}" fill="none" stroke="${color}" stroke-width="1.5"><path d="M7 9.5C7 10.8807 5.88071 12 4.5 12C3.11929 12 2 10.8807 2 9.5C2 8.11929 3.11929 7 4.5 7C5.88071 7 7 8.11929 7 9.5ZM7 9.5V2C7.33333 2.5 7.6 4.6 10 5" stroke-linecap="round" stroke-linejoin="round"></path><circle cx="10.5" cy="19.5" r="2.5"></circle><circle cx="20" cy="18" r="2"></circle><path d="M13 19.5L13 11C13 10.09 13 9.63502 13.2466 9.35248C13.4932 9.06993 13.9938 9.00163 14.9949 8.86504C18.0085 8.45385 20.2013 7.19797 21.3696 6.42937C21.6498 6.24509 21.7898 6.15295 21.8949 6.20961C22 6.26627 22 6.43179 22 6.76283V17.9259" stroke-linecap="round" stroke-linejoin="round"></path><path d="M13 13C17.8 13 21 10.6667 22 10" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
      }

      if (type === 3) {
        return `<svg width="24" height="19" viewBox="0 0 24 19" fill="none"><line x1="6" y1="3" x2="6" y2="14.5" stroke="${color}" stroke-width="1.3" stroke-linecap="round"/><line x1="18" y1="1" x2="18" y2="13.5" stroke="${color}" stroke-width="1.3" stroke-linecap="round"/><line x1="6" y1="3" x2="18" y2="1" stroke="${color}" stroke-width="1.5" stroke-linecap="round"/><line x1="6" y1="6.5" x2="18" y2="4.5" stroke="rgba(190,140,255,0.62)" stroke-width="1.2" stroke-linecap="round"/><ellipse cx="3.4" cy="15" rx="3" ry="2" transform="rotate(-15 3.4 15)" fill="rgba(190,140,255,0.8)"/><ellipse cx="15.4" cy="14" rx="3" ry="2" transform="rotate(-15 15.4 14)" fill="rgba(190,140,255,0.8)"/></svg>`;
      }

      if (type === 4) {
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" color="${color}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.49219" cy="17" r="4"></circle><path d="M13.4922 17V3C13.4922 5.76142 15.7308 8 18.4922 8"></path></svg>`;
      }

      return "";
    },
  };

  markup = {
    sectionTitle: ({ icon, title, notes = [], action = "" }) => `
      <div class="section-title-wrap">
        <span class="section-title-icon" aria-hidden="true">${icon}</span>
        <h2 class="section-title">${title}</h2>
        ${notes.length ? `<div class="section-title-notes" aria-hidden="true">${notes.join("")}</div>` : ""}
        ${action}
      </div>
    `,

    action: (action, label) =>
      `<button type="button" class="cardAction" aria-label="${label}" data-action="${action}">${Icons.general.arrowRight(16)}</button>`,

    empty: (text) => `<div class="hp-empty">${this.text.esc(text)}</div>`,

    header: () => `
      <header class="pageHeader heroIntro" style="--i:0">
        <div class="pageHeaderContent">
          <span class="pageKicker heroKicker"><span class="heroKickerDot" aria-hidden="true"></span>Your Music</span>
          <h1 class="pageTitle heroTitle">Music, right where you left it.</h1>
          <p class="pageDescription heroSub">Pick up where you left off, find something new, or settle back into your collection.</p>
          <div class="heroCtas">
            <button type="button" class="heroCta" data-nav="library">
              <span>View your library</span>
              ${Icons.general.arrowRight(16)}
            </button>
          </div>
        </div>
      </header>
    `,

    genreTile: (genre) => {
      const name = this.text.esc(genre.name);
      const count = genre.count;

      return `
      <button type="button" class="genreTile" data-genre="${name}" aria-label="Genre ${name}">
        <span class="genreTileArt" aria-hidden="true">${genre.coverUrl ? `<img src="${this.text.esc(genre.coverUrl)}" alt="" loading="lazy">` : ""}</span>
        <span class="genreTileBody"><span class="genreTileName">${name}</span><span class="genreTileCount">${count} artist${count === 1 ? "" : "s"}</span></span>
      </button>
    `;
    },

    discoverSong: (song, index) => {
      const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
      const title = this.text.esc(song.title || "Unknown Title");
      const album = this.text.esc(song.album || "");

      return `
      <button type="button" class="discoverSong${isPlaying ? " is-playing" : ""}" data-song-id="${this.text.esc(song.id)}" data-artist-id="${this.text.esc(song.artistId ?? "")}" data-album-id="${this.text.esc(song.albumId ?? "")}" aria-label="Play ${title}">
        <span class="discoverSongIndex" aria-hidden="true">${index + 1}</span>
        <span class="discoverSongArt" aria-hidden="true"><img src="${this.text.esc(song.coverUrl || "")}" alt="" loading="lazy"></span>
        <span class="discoverSongInfo"><span class="discoverSongTitle">${title}</span><span class="discoverSongAlbum">${album}</span></span>
        <span class="discoverSongPlay" aria-hidden="true">${Icons.player.play(14)}</span>
      </button>
    `;
    },

    discoverArtist: (artist) => {
      const name = this.text.esc(artist.artistName);
      const rows = artist.songs.map((song, index) => this.markup.discoverSong(song, index)).join("");

      return `
      <div class="discoverArtist" data-artist-id="${this.text.esc(artist.artistId)}">
        <div class="discoverArtistHead">
          <div class="discoverArtistArt"><img src="${this.text.esc(artist.imageUrl || "")}" alt="${name}" loading="lazy"></div>
          <div class="discoverArtistMeta"><span class="discoverArtistName">${name}</span><span class="discoverArtistGenre">${this.text.esc(artist.genre || "Artist")}</span></div>
          <button type="button" class="discoverArtistOpen" data-artist-open="${this.text.esc(artist.artistId)}" aria-label="Open ${name}">${this.icons.chevronRight(15)}</button>
        </div>
        <div class="discoverSongList">${rows}</div>
      </div>
    `;
    },

    discoverNav: (index, total) => `
      <div class="discoverNav">
        <button type="button" class="cardAction" data-discover-refresh aria-label="Shuffle discoveries">${this.icons.shuffle(15)}</button>
        <span class="discoverCounter" data-discover-counter>${index + 1} / ${total}</span>
        <button type="button" class="cardAction" data-discover-prev aria-label="Previous artist" ${index <= 0 ? "disabled" : ""}>${this.icons.chevronLeft(16)}</button>
        <button type="button" class="cardAction" data-discover-next aria-label="Next artist" ${index >= total - 1 ? "disabled" : ""}>${this.icons.chevronRight(16)}</button>
      </div>
    `,

    collection: (playlist) => {
      const state = this.ui.state;
      const songs = (playlist.songs || [])
        .map((id) => (typeof state.getSongById === "function" ? state.getSongById(id) : null))
        .filter(Boolean);
      const covers = [...new Set(songs.map((song) => song.coverUrl).filter(Boolean))];

      let art = `<div class="collectionEmpty">${Icons.general.playlistAdd(30)}</div>`;

      if (covers.length >= 4) {
        const mosaic = covers
          .slice(0, 4)
          .map((cover) => `<img src="${this.text.esc(cover)}" alt="" loading="lazy">`)
          .join("");
        art = `<div class="collectionMosaic">${mosaic}</div>`;
      } else if (covers.length >= 1) {
        art = `<img src="${this.text.esc(covers[0])}" alt="" loading="lazy">`;
      }

      const name = this.text.esc(playlist.name);
      const count = songs.length;
      const id = this.text.esc(playlist.id);

      return `
      <div class="collection-card" data-playlist-id="${id}" data-playlist-name="${name}" role="button" tabindex="0" aria-label="Open collection ${name}">
        <div class="imgBx">${art}</div>
        <div class="content">
          <div class="contentBx"><h3>${name}<br><span>${count} song${count === 1 ? "" : "s"}</span></h3></div>
          <ul class="sci">
            <li style="--i:1"><button type="button" class="icon-btn" data-playlist-play="${id}" aria-label="Play collection">${Icons.player.play(18)}</button></li>
            <li style="--i:2"><button type="button" class="icon-btn" data-playlist-shuffle="${id}" aria-label="Shuffle collection">${this.icons.shuffle(18)}</button></li>
            <li style="--i:3"><button type="button" class="icon-btn" data-playlist-more="${id}" aria-label="More options">${Icons.general.moreVert(18)}</button></li>
          </ul>
        </div>
      </div>
    `;
    },

    collections: () => {
      const playlists = (this.ui.state.playlists || []).filter((playlist) => playlist && playlist.name);

      if (!playlists.length) {
        return this.markup.empty("No collections yet - create a playlist and it will show up here.");
      }

      const cards = playlists.map((playlist) => this.markup.collection(playlist)).join("");
      return `<div class="collectionGrid">${cards}</div>`;
    },

    songRow: (song) => {
      const isFavorite = this.ui.favorites.isSong(song.id);
      const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
      const title = this.text.esc(song.title || "Unknown Title");
      const id = this.text.esc(song.id);
      const filled = isFavorite ? " is-favorite favorited" : "";

      return `
      <article class="song${isPlaying ? " is-playing" : ""}" data-song-id="${id}" data-artist-id="${this.text.esc(song.artistId ?? "")}" data-album-id="${this.text.esc(song.albumId ?? "")}">
        <div class="songArtwork">
          <img src="${this.text.esc(song.coverUrl || "")}" alt="${title}" loading="lazy">
          <button type="button" class="songArtworkOverlay" aria-label="Play ${title}" data-action="play"><span class="playIcon" aria-hidden="true">${Icons.player.play(13)}</span></button>
        </div>
        <div class="songInformation">
          <span class="songArtist">${this.text.esc(song.artist || "Unknown Artist")}</span>
          <span class="songTitle">${title}</span>
          <div class="songMeta"><span class="songAlbum">${this.text.esc(song.album || "")}</span><span aria-hidden="true">&bull;</span><span class="songDuration">${this.text.esc(song.duration || "")}</span></div>
        </div>
        <div class="songActions">
          <button type="button" class="songAction favorite${filled}" aria-label="Favorite song" data-fav-song="${id}">${this.ui.likeStatus("song", isFavorite, false, null)}</button>
          <button type="button" class="songAction" aria-label="More options" data-more-song="${id}">${Icons.general.moreVert(18)}</button>
        </div>
      </article>
    `;
    },

    rankRow: (entry, index) => {
      const song = entry.song;
      const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
      const title = this.text.esc(song.title || "Unknown Title");
      const plays = entry.plays;

      return `
      <article class="rankItem${isPlaying ? " is-playing" : ""}" data-song-id="${this.text.esc(song.id)}" data-artist-id="${this.text.esc(song.artistId ?? "")}" data-album-id="${this.text.esc(song.albumId ?? "")}">
        <span class="rankNumber">${String(index + 1).padStart(2, "0")}</span>
        <div class="rankArtwork"><img src="${this.text.esc(song.coverUrl || "")}" alt="${title}" loading="lazy"></div>
        <div class="rankInformation"><span class="rankTitle">${title}</span><span class="rankSubtitle">${this.text.esc(song.artist || "Unknown Artist")}</span></div>
        <span class="rankCount">${plays} play${plays === 1 ? "" : "s"}</span>
      </article>
    `;
    },

    recentsEmpty: () => {
      const featured = this.discover.featured
        ? `<button type="button" class="heroGhostBtn recentsEmptyCta" data-action="play-featured">Play featured album</button>`
        : "";

      return `
      <div class="recentsEmpty">
        <span class="recentsEmptyIcon" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 1.9"/></svg>
        </span>
        <p class="recentsEmptyTitle">Your next favorite starts here.</p>
        <p class="recentsEmptySub">Play an album or track and it will appear in your listening history.</p>
        ${featured}
      </div>
    `;
    },

    release: (release) => {
      if (!release) return "";

      const playData = this.text.esc(
        JSON.stringify({ artistId: release.artistId, albumId: release.albumId })
      );
      const isFavorite = this.ui.favorites?.isAlbum?.(release.albumId) ?? false;
      const artistId = this.text.esc(release.artistId);
      const albumId = this.text.esc(release.albumId);
      const albumName = this.text.esc(release.albumName);

      return `
      <article class="musicCard releasesCard heroCard" data-card="releases" data-artist-id="${artistId}" data-album-id="${albumId}">
        <div class="heroMedia">
          <img class="heroBg" src="${this.text.esc(release.coverUrl)}" alt="${albumName}" loading="lazy">
          <span class="heroShade" aria-hidden="true"></span>

          <span class="heroPill">Featured Album</span>
          <button type="button" class="heroHeart${isFavorite ? " is-favorite" : ""}" aria-label="Favorite album" data-action="toggle-favorite-album" data-album-id="${albumId}">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>
          </button>

          <div class="heroOverlay">
            <span class="heroKicker2">A Familiar Favorite</span>
            <h3 class="heroTitle2">${albumName}</h3>
            <p class="heroSub2">${this.text.esc(release.artistName)}<span class="heroDotSep" aria-hidden="true">·</span>Album</p>
            <div class="heroActions">
              <button type="button" class="heroPlayBtn" aria-label="Play album" data-play-album='${playData}'>
                ${Icons.player.play(15)}
                <span>Play album</span>
              </button>
              <button type="button" class="heroGhostBtn" aria-label="Add album to queue" data-action="add-album-to-queue" data-album-id="${albumId}">
                ${Icons.general.plus(15)}
                <span>Add to queue</span>
              </button>
              <button type="button" class="heroMoreBtn" aria-label="More album options" data-release-more data-artist-id="${artistId}" data-album-id="${albumId}">${Icons.general.moreVert(18)}</button>
            </div>
          </div>
        </div>
      </article>
    `;
    },

    mostPlayed: (entries) => {
      const heartIcon = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M10 16.5 C10 16.5 3 11.5 3 7 C3 4.8 4.8 3 7 3 C8.5 3 9.7 3.9 10 5 C10.3 3.9 11.5 3 13 3 C15.2 3 17 4.8 17 7 C17 11.5 10 16.5 10 16.5Z" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" fill="rgba(190,140,255,0.1)"/></svg>`;
      const rows = entries.length
        ? entries.map((entry, index) => this.markup.rankRow(entry, index)).join("")
        : this.markup.empty("Your most played songs will show up here once you start listening.");

      return `
      <article class="musicCard mostPlayed" data-card="most-played">
        ${this.markup.sectionTitle({
          icon: heartIcon,
          title: "Most Played",
          notes: [this.icons.note(1)],
          action: this.markup.action("view-most-played", "View most played"),
        })}
        <div class="cardContent"><div class="rankList" id="mostPlayedSongs">${rows}</div></div>
      </article>
    `;
    },

    libraryCard: () => {
      const rows = [
        {
          key: "albums",
          name: "Albums",
          desc: "Your saved records",
          icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="0.6" fill="currentColor"/></svg>`,
        },
        {
          key: "playlists",
          name: "Playlists",
          desc: "Soundtracks for every mood",
          icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/></svg>`,
        },
        {
          key: "artists",
          name: "Favorite artists",
          desc: "The voices you keep close",
          icon: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
        },
      ];

      const buttons = rows
        .map(
          (row) => `
            <button type="button" class="mpRow" data-library="${row.key}" aria-label="Open ${row.name}">
              <span class="mpIcon" aria-hidden="true">${row.icon}</span>
              <span class="mpMeta">
                <span class="mpName">${row.name}</span>
                <span class="mpDesc">${row.desc}</span>
              </span>
              <span class="mpChevron" aria-hidden="true">${this.icons.chevronRight(18)}</span>
            </button>`
        )
        .join("");

      return `
      <section class="musicCard madePersonal" data-card="library" aria-label="Your collection">
        <div class="mpHeader">
          <span class="mpKicker">Made Personal</span>
          <h2 class="mpTitle">Your collection, in good company.</h2>
          <p class="mpSub">The albums, playlists, and artists you return to—easy to find, ready when you are.</p>
        </div>
        <div class="mpRows">
          ${buttons}
        </div>
      </section>
    `;
    },

    favoritesBody: () => {
      const favorites = this.data.favorites();
      const total = favorites.songCount + favorites.albumCount + favorites.artistCount;
      const artwork = favorites.coverUrl
        ? `<img class="favoriteArtwork" src="${this.text.esc(favorites.coverUrl)}" alt="Favorite album artwork">`
        : "";

      const summary = total
        ? `${favorites.songCount} song${favorites.songCount === 1 ? "" : "s"} &bull; ${favorites.albumCount} album${favorites.albumCount === 1 ? "" : "s"} &bull; ${favorites.artistCount} artist${favorites.artistCount === 1 ? "" : "s"}`
        : "Your most-loved songs and albums.";

      return `
      <div class="favoriteHero">
        ${artwork}
        <div class="favoriteInfo">
          <h3 class="favoriteTitle">Your Favorite Music</h3>
          <p class="favoriteSubtitle">${summary}</p>
        </div>
      </div>
    `;
    },

    favoritesCard: () => {
      const heartIcon = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M10 16.5 C10 16.5 3 11.5 3 7 C3 4.8 4.8 3 7 3 C8.5 3 9.7 3.9 10 5 C10.3 3.9 11.5 3 13 3 C15.2 3 17 4.8 17 7 C17 11.5 10 16.5 10 16.5Z" stroke="rgba(190,140,255,0.82)" stroke-width="1.2" fill="rgba(190,140,255,0.1)"/></svg>`;

      return `
      <article class="musicCard favoritesCard" data-card="favorites">
        ${this.markup.sectionTitle({
          icon: heartIcon,
          title: "Favorites",
          notes: [this.icons.note(4), this.icons.note(3)],
          action: this.markup.action("view-favorites", "View favorites"),
        })}
        <div class="favoriteContent" id="homeFavoritesCard">${this.markup.favoritesBody()}</div>
      </article>
    `;
    },
  };

  view = {
    page: () => {
      this.focus.genre = null;
      this.patch.clearFocus();

      if (!Array.isArray(this.discover.cache)) this.discover.cache = null;

      const cards = [
        this.markup.release(this.data.featured()),
        this.view.recent(),
        this.markup.libraryCard(),
        this.markup.mostPlayed(this.data.mostPlayed()),
        this.markup.favoritesCard(),
        this.view.discover(),
        this.view.collections(),
        this.view.genres(),
      ].filter(Boolean);

      const html = `
      <div data-page="home" class="hp pageSection">
        <div class="container">
          ${this.markup.header()}
          <section class="bentoGrid" aria-label="Music dashboard">${cards.join("")}</section>
        </div>
      </div>
    `;

      this.bindWhenReady();
      return html;
    },

    recent: () => {
      const recent = this.data.recent();
      const rows = recent.length
        ? recent.map((song) => this.markup.songRow(song)).join("")
        : this.markup.recentsEmpty();

      return `
      <article class="musicCard recentlyPlayed" data-card="recents">
        <div class="rpHeader">
          <div class="rpHeaderText">
            <span class="rpKicker">Your Listening</span>
            <h2 class="rpTitle">Recently played</h2>
          </div>
          <button type="button" class="rpHistoryChip" data-action="view-recents" aria-label="View listening history">History</button>
        </div>
        <div class="cardContent"><div class="songList" id="recentSongs" aria-label="Recently played songs">${rows}</div></div>
        <div class="rpFoot">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
          <span>Listening history stays in your library</span>
        </div>
      </article>
    `;
    },

    discover: () => {
      const artists = this.discover.cache || [];
      if (!artists.length) return "";

      const total = artists.length;
      const index = Math.max(0, Math.min(total - 1, Number.isFinite(this.discover.index) ? this.discover.index : 0));
      this.discover.index = index;

      const cards = artists.map((artist) => this.markup.discoverArtist(artist)).join("");

      return `
      <article class="musicCard discoverCard" data-card="discover">
        ${this.markup.sectionTitle({
          icon: this.icons.discover(),
          title: "Discover",
          notes: [this.icons.note(2)],
          action: this.markup.discoverNav(index, total),
        })}
        <div class="discoverViewport"><div class="discoverTrack" style="transform: translateX(-${index * 100}%)">${cards}</div></div>
      </article>
    `;
    },

    collections: () => `
      <article class="musicCard collectionsCard" data-card="collections">
        ${this.markup.sectionTitle({
          icon: this.icons.collections(),
          title: "Collections",
          notes: [this.icons.note(4), this.icons.note(3)],
          action: this.markup.action("open-playlists", "Open all collections"),
        })}
        <div class="cardContent" id="homeCollectionsWrap">${this.markup.collections()}</div>
      </article>
    `,

    genres: () => {
      const genres = this.data.genres().slice(0, Home.settings.limit.genres);
      if (!genres.length) return "";

      const tiles = genres.map((genre) => this.markup.genreTile(genre)).join("");

      return `
      <section class="homeGenres" aria-label="Browse by genre">
        ${this.markup.sectionTitle({
          icon: this.icons.genres(),
          title: "Genres",
          notes: [this.icons.note(2), this.icons.note(4)],
          action: this.markup.action("open-library", "Open library"),
        })}
        <div class="genreMarquee" data-genre-marquee><div class="genreMarqueeTrack">${tiles}${tiles}</div></div>
      </section>
    `;
    },
  };

  loaders = {
    all: async () => {
      if (this.session.bootstrap) return this.session.bootstrap;

      this.session.bootstrap = (async () => {
        try {
          await Promise.all([
            this.loaders.release(),
            this.loaders.discover(),
            this.loaders.recent(),
            this.loaders.mostPlayed(),
            this.loaders.favorites(),
          ]);
        } catch (error) {
          console.error("[Home.bootstrap] error:", error);
        } finally {
          this.session.bootstrap = null;
        }

        this.patch.refresh();
      })();

      return this.session.bootstrap;
    },

    release: async () => {
      if (this.discover.featured) return;

      const index = window.MusicStore?.index || [];
      if (!index.length) return;

      const pick = this.data.shuffle(index)[0];
      const artist = await window.MusicStore.loadArtist(pick.id).catch(() => null);
      if (!artist?.albums?.length) return;

      const albumStub = this.data.shuffle(artist.albums)[0];
      const album = await window.MusicStore.loadAlbum(artist.id, albumStub.id).catch(() => null);
      if (!album) return;

      this.discover.featured = {
        artistId: artist.id,
        artistName: artist.artist,
        albumId: album.id,
        albumName: album.album,
        coverUrl: album.coverUrl,
      };
    },

    discover: async () => {
      if (Array.isArray(this.discover.cache) && this.discover.cache.length) return;

      const index = window.MusicStore?.index || [];
      if (!index.length) return;

      const picked = this.data
        .shuffle(index)
        .slice(0, Home.settings.limit.discoverArtists);

      const artists = await Promise.all(
        picked.map((artist) => window.MusicStore.loadArtist(artist.id).catch(() => null))
      );

      const loaded = await Promise.all(
        artists.map(async (artist) => {
          if (!artist?.albums?.length) return null;

          const albumStub = this.data.shuffle(artist.albums)[0];
          const album = await window.MusicStore.loadAlbum(artist.id, albumStub.id).catch(() => null);
          if (!album?.songs?.length) return null;

          return {
            artistId: artist.id,
            artistName: artist.artist,
            genre: artist.genre,
            imageUrl: artist.imageUrl,
            songs: this.data.shuffle(album.songs).slice(0, Home.settings.limit.discoverSongs),
          };
        })
      );

      this.discover.cache = loaded.filter(Boolean);
      this.discover.index = 0;
    },

    recent: async () => {
      const recent = (this.ui.state.recentlyPlayed || []).slice(0, Home.settings.limit.recent);
      if (!recent.length) return;

      const pending = new Map();

      recent.forEach((reference) => {
        if (window.MusicStore.songCache.has(String(reference.id))) return;
        if (reference.artistId && reference.albumId) {
          pending.set(`${reference.artistId}/${reference.albumId}`, {
            artistId: reference.artistId,
            albumId: reference.albumId,
          });
        }
      });

      await Promise.all(
        Array.from(pending.values()).map(({ artistId, albumId }) =>
          window.MusicStore.loadAlbum(artistId, albumId).catch(() => null)
        )
      );
    },

    mostPlayed: async () => {
      const entries = this.data.mostPlayed();
      if (!entries.length) return;

      const pending = new Map();

      entries.forEach(({ song }) => {
        if (!song) return;
        if (window.MusicStore.songCache.has(String(song.id))) return;
        if (song.artistId && song.albumId) {
          pending.set(`${song.artistId}/${song.albumId}`, {
            artistId: song.artistId,
            albumId: song.albumId,
          });
        }
      });

      await Promise.all(
        Array.from(pending.values()).map(({ artistId, albumId }) =>
          window.MusicStore.loadAlbum(artistId, albumId).catch(() => null)
        )
      );
    },

    favorites: async () => {
      const state = this.ui.state;
      const pending = new Map();

      const scan = (items) => {
        (items || []).forEach((item) => {
          if (typeof item !== "object" || !item) return;
          if (!item.artistId || !item.albumId) return;
          if (window.MusicStore.songCache.has(String(item.id))) return;
          pending.set(`${item.artistId}/${item.albumId}`, {
            artistId: item.artistId,
            albumId: item.albumId,
          });
        });
      };

      scan(state.favoriteSongs);
      scan(state.favoriteAlbums);
      if (!pending.size) return;

      await Promise.all(
        Array.from(pending.values()).map(({ artistId, albumId }) =>
          window.MusicStore.loadAlbum(artistId, albumId).catch(() => null)
        )
      );
    },
  };

  patch = {
    refresh: () => {
      this.patch.card("releases", this.markup.release(this.discover.featured));
      this.patch.card("discover", this.view.discover());
      this.patch.card("recents", this.view.recent());
      this.patch.card("most-played", this.markup.mostPlayed(this.data.mostPlayed()));
      this.patch.card("favorites", this.markup.favoritesCard());
    },

    card: (cardKey, html) => {
      if (!this.isActive()) return;

      const root = this.getRoot();
      if (!root) return;

      const grid = root.querySelector(Home.settings.selector.grid);
      if (!grid) return;

      const existing = grid.querySelector(`[data-card="${cardKey}"]`);
      if (!html) {
        existing?.remove();
        return;
      }

      const template = document.createElement("template");
      template.innerHTML = html.trim();
      const fresh = template.content.firstElementChild;
      if (!fresh) return;

      fresh.classList.add("card-patched");
      fresh.addEventListener("animationend", () => fresh.classList.remove("card-patched"), {
        once: true,
      });

      if (existing) {
        existing.replaceWith(fresh);
      } else {
        const order = Home.settings.cards;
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

      this.patch.nowPlaying();
      window.heartManager?.bindAll(fresh);
    },

    discoverCard: () => {
      if (!this.isActive()) return;

      const root = this.getRoot();
      if (!root) return;

      const card = root.querySelector('[data-card="discover"]');
      const html = this.view.discover();

      if (!card) {
        if (!html) return;

        const grid = root.querySelector(Home.settings.selector.grid);
        if (!grid) return;

        const template = document.createElement("template");
        template.innerHTML = html.trim();
        const fresh = template.content.firstElementChild;
        if (fresh) grid.appendChild(fresh);

        this.patch.nowPlaying();
        return;
      }

      if (!html) {
        card.remove();
        return;
      }

      const template = document.createElement("template");
      template.innerHTML = html.trim();
      const fresh = template.content.firstElementChild;
      if (!fresh) return;

      card.replaceWith(fresh);
      this.patch.nowPlaying();
    },

    discover: () => {
      if (!this.isActive()) return;

      const root = this.getRoot();
      if (!root) return;

      const track = root.querySelector(Home.settings.selector.track);
      if (!track) return;

      const total = track.children.length;
      if (!total) return;

      const index = Math.max(0, Math.min(total - 1, this.discover.index || 0));
      this.discover.index = index;
      track.style.transform = `translateX(-${index * 100}%)`;

      const prev = root.querySelector("[data-discover-prev]");
      const next = root.querySelector("[data-discover-next]");
      if (prev) prev.disabled = index <= 0;
      if (next) next.disabled = index >= total - 1;

      const counter = root.querySelector("[data-discover-counter]");
      if (counter) counter.textContent = `${index + 1} / ${total}`;
    },

    collections: () => {
      if (!this.isActive()) return;

      const root = this.getRoot();
      if (!root) return;

      const wrap = root.querySelector(Home.settings.selector.collections);
      if (!wrap) return;

      wrap.innerHTML = this.markup.collections();
      wrap.classList.remove("hp-swap");
      void wrap.offsetWidth;
      wrap.classList.add("hp-swap");
    },

    favorites: () => {
      if (!this.isActive()) return;

      const root = this.getRoot();
      const card = root.querySelector(Home.settings.selector.favorites);
      if (!card) return;

      card.innerHTML = this.markup.favoritesBody();
      card.classList.remove("hp-swap");
      void card.offsetWidth;
      card.classList.add("hp-swap");
    },

    mostPlayed: () => {
      if (!this.isActive()) return;

      const list = this.getRoot().querySelector(Home.settings.selector.mostPlayed);
      if (!list) return;

      const entries = this.data.mostPlayed();
      list.innerHTML = entries.length
        ? entries.map((entry, index) => this.markup.rankRow(entry, index)).join("")
        : this.markup.empty("Your most played songs will show up here once you start listening.");

      list.classList.remove("hp-swap");
      void list.offsetWidth;
      list.classList.add("hp-swap");
      this.patch.nowPlaying();
    },

    nowPlaying: () => {
      if (!this.isActive()) return;

      const root = this.getRoot();
      const id = this.ui.state.currentSong?.id;

      root
        .querySelectorAll(".song.is-playing, .rankItem.is-playing, .discoverSong.is-playing")
        .forEach((element) => element.classList.remove("is-playing"));

      if (id == null) return;

      const selector = `[data-song-id="${this.text.css(id)}"]`;

      root
        .querySelectorAll(`.song${selector}, .rankItem${selector}, .discoverSong${selector}`)
        .forEach((element) => element.classList.add("is-playing"));
    },

    genreFocus: () => {
      const root = this.getRoot();
      if (!root) return;

      const marquee = root.querySelector(Home.settings.selector.marquee);
      if (!marquee) return;

      const focused = this.focus.genre;
      marquee.classList.toggle("has-focus", !!focused);

      marquee.querySelectorAll(".genreTile").forEach((tile) => {
        const isFocus = !!focused && tile.dataset.genre === focused;
        tile.classList.toggle("is-focused", isFocus);
        tile.setAttribute("aria-pressed", isFocus ? "true" : "false");
      });
    },

    clearGenreFocus: () => {
      if (!this.focus.genre) return;

      this.focus.genre = null;
      this.patch.genreFocus();
    },

    focusCard: (event) => {
      const root = this.getRoot();
      if (!root) return;

      const grid = root.querySelector(Home.settings.selector.grid);
      if (!grid) return;

      const card = event.target.closest(Home.settings.selector.card);
      if (!card || !grid.contains(card)) {
        this.patch.clearFocus();
        return;
      }

      if (card.classList.contains("is-card-focused")) {
        this.patch.clearFocus();
        return;
      }

      grid
        .querySelectorAll(".musicCard.is-card-focused")
        .forEach((element) => element.classList.remove("is-card-focused"));

      card.classList.add("is-card-focused");
      grid.classList.add("has-card-focus");
    },

    clearFocus: () => {
      const root = this.getRoot();
      if (!root) return;

      const grid = root.querySelector(Home.settings.selector.grid);
      if (!grid) return;

      grid.classList.remove("has-card-focus");
      grid
        .querySelectorAll(".musicCard.is-card-focused")
        .forEach((element) => element.classList.remove("is-card-focused"));
    },
  };

  bind = {
    all: (root) => {
      this.bind.focus(root);

      if (!root || root.homeDelegated) return;
      root.homeDelegated = true;

      root.addEventListener("click", (event) => this.bind.click(event));
      root.addEventListener("keydown", (event) => this.bind.keydown(event));

      this.bootstrap();
    },

    focus: (root) => {
      if (!root || root.homeCardFocusBound) return;
      root.homeCardFocusBound = true;

      root.addEventListener("click", (event) => this.patch.focusCard(event), true);

      root.addEventListener("focusin", (event) => {
        const grid = root.querySelector(Home.settings.selector.grid);
        if (!grid) return;

        const card = event.target.closest(Home.settings.selector.card);
        if (!card || !grid.contains(card)) return;

        grid
          .querySelectorAll(".musicCard.is-card-focused")
          .forEach((element) => element.classList.remove("is-card-focused"));

        card.classList.add("is-card-focused");
        grid.classList.add("has-card-focus");
      });

      document.addEventListener(
        "click",
        (event) => {
          if (!root.isConnected) return;
          if (!root.contains(event.target)) this.patch.clearFocus();
        },
        true
      );
    },

    click: (event) => {
      const ui = this.ui;
      const state = ui.state;

      if (this.focus.genre && !event.target.closest(".genreTile[data-genre]")) {
        this.patch.clearGenreFocus();
      }

      const overlay = event.target.closest(".songArtworkOverlay");
      if (overlay) {
        const row = overlay.closest("[data-song-id]");
        const song = row && state.getSongById(row.dataset.songId);

        if (song) {
          event.stopPropagation();
          ui.audioPlayer.playSong(song, null, true, "home");
        }

        return;
      }

      const moreButton = event.target.closest("[data-more-song]");
      if (moreButton) {
        event.stopPropagation();
        ui.contentEvents.showSongMenu(moreButton.dataset.moreSong, event);
        return;
      }

      const albumMore = event.target.closest("[data-album-more]");
      if (albumMore) {
        event.stopPropagation();
        window.contextMenu.show(event.clientX, event.clientY, {
          artistId: albumMore.dataset.artistId,
          albumId: albumMore.dataset.albumId,
        });
        return;
      }

      const artistPlay = event.target.closest("[data-artist-play]");
      if (artistPlay) {
        event.stopPropagation();
        this.ui.libraryPage?.playArtist(artistPlay.dataset.artistPlay);
        return;
      }

      const artistOpen = event.target.closest("[data-artist-open]");
      if (artistOpen) {
        event.stopPropagation();
        this.ui.navigate("artist", artistOpen.dataset.artistOpen);
        return;
      }

      const discoverRefresh = event.target.closest("[data-discover-refresh]");
      if (discoverRefresh) {
        event.stopPropagation();
        this.discover.cache = null;
        this.discover.index = 0;
        this.patch.discoverCard();
        return;
      }

      const discoverPrev = event.target.closest("[data-discover-prev]");
      if (discoverPrev) {
        event.stopPropagation();
        if (!discoverPrev.disabled) this.actions.moveDiscover(-1);
        return;
      }

      const discoverNext = event.target.closest("[data-discover-next]");
      if (discoverNext) {
        event.stopPropagation();
        if (!discoverNext.disabled) this.actions.moveDiscover(1);
        return;
      }

      const discoverSong = event.target.closest(".discoverSong[data-song-id]");
      if (discoverSong) {
        event.stopPropagation();

        const song = state.getSongById(discoverSong.dataset.songId);
        if (song) ui.audioPlayer.playSong(song, null, true, "home");
        return;
      }

      const genreTile = event.target.closest(".genreTile[data-genre]");
      if (genreTile) {
        event.stopPropagation();

        const name = genreTile.dataset.genre;

        if (this.focus.genre !== name) {
          this.focus.genre = name;
          this.patch.genreFocus();
          return;
        }

        this.focus.genre = null;
        this.patch.genreFocus();
        this.actions.openGenre(name);
        return;
      }

      const releaseMore = event.target.closest("[data-release-more]");
      if (releaseMore) {
        event.stopPropagation();
        window.contextMenu.show(event.clientX, event.clientY, {
          artistId: releaseMore.dataset.artistId,
          albumId: releaseMore.dataset.albumId,
        });
        return;
      }

      const playlistPlay = event.target.closest("[data-playlist-play]");
      if (playlistPlay) {
        event.stopPropagation();

        const songs = this.data.playlist(playlistPlay.dataset.playlistPlay);
        if (songs.length) ui.audioPlayer.playSong(songs[0], songs, true, "home");
        return;
      }

      const playlistShuffle = event.target.closest("[data-playlist-shuffle]");
      if (playlistShuffle) {
        event.stopPropagation();

        const songs = this.data.shuffle(
          this.data.playlist(playlistShuffle.dataset.playlistShuffle)
        );

        if (songs.length) ui.audioPlayer.playSong(songs[0], songs, true, "home");
        return;
      }

      const playlistMore = event.target.closest("[data-playlist-more]");
      if (playlistMore) {
        event.stopPropagation();
        window.contextMenu.show(event.clientX, event.clientY, {
          playlistId: playlistMore.dataset.playlistMore,
        });
        return;
      }

      const playFeatured = event.target.closest('[data-action="play-featured"]');
      if (playFeatured) {
        event.stopPropagation();
        this.actions.playFeatured();
        return;
      }

      const playAlbum = event.target.closest("[data-play-album]");
      if (playAlbum) {
        event.stopPropagation();

        try {
          const data = JSON.parse(playAlbum.dataset.playAlbum);

          Utils.albumQueue(data.artistId, data.albumId).then((queue) => {
            if (queue.length) ui.audioPlayer.playSong(queue[0], queue, true, "album");
          });
        } catch {
          return;
        }

        return;
      }

      const navButton = event.target.closest(
        "[data-nav], .cardAction[data-action], .rpHistoryChip[data-action]"
      );

      if (navButton) {
        event.stopPropagation();

        const destination = navButton.dataset.nav || Home.settings.nav[navButton.dataset.action];
        if (destination) ui.navigate(destination);
        return;
      }

      const libraryItem = event.target.closest(".libraryItem[data-library], .mpRow[data-library]");
      if (libraryItem) {
        event.stopPropagation();
        ui.navigate(libraryItem.dataset.library === "playlists" ? "playlists" : "library");
        return;
      }

      if (event.target.closest(".favoriteContent")) {
        event.stopPropagation();
        ui.navigate("favorites");
        return;
      }

      const collectionCard = event.target.closest(".collection-card[data-playlist-name]");
      if (collectionCard) {
        if (event.target.closest("button")) return;

        event.stopPropagation();
        collectionCard.classList.add("active");
        this.actions.openCollection(collectionCard);
        return;
      }

      const row = event.target.closest(".song[data-song-id], .rankItem[data-song-id]");
      if (row) {
        if (event.target.closest("button")) return;

        event.stopPropagation();

        const song = state.getSongById(row.dataset.songId);
        if (song) ui.audioPlayer.playSong(song, null, true, "home");
      }
    },

    keydown: (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;

      const card = event.target.closest(".collection-card[data-playlist-name]");
      if (!card) return;
      if (event.target.closest("button")) return;

      event.preventDefault();
      event.stopPropagation();
      this.actions.openCollection(card);
    },

    hydrate: (row) => {
      const heart = row.querySelector("[data-fav-song]");
      if (heart) this.ui.contentEvents.setupHeartButton(heart, "song", heart.dataset.favSong);

      const more = row.querySelector("[data-more-song]");
      if (more && !more.homeMoreBound) {
        more.homeMoreBound = true;
        more.addEventListener("click", (event) => {
          event.stopPropagation();
          this.ui.contentEvents.showSongMenu(row.dataset.songId, event);
        });
      }
    },

    live: () => {
      if (Home.status.live) return;
      Home.status.live = true;

      window.addEventListener(Events.RECENTLY_PLAYED, (event) =>
        this.bind.recent(event.detail?.song)
      );

      window.addEventListener(Events.PLAYBACK_CHANGED, () => this.patch.nowPlaying());
      window.addEventListener(Events.FAVORITES_CHANGED, () => this.patch.favorites());
      window.addEventListener(Events.PLAY_COUNTS_CHANGED, () => this.patch.mostPlayed());

      window.addEventListener(Events.LIBRARY_CHANGED, () => {
        this.discover.cache = null;
        this.discover.index = 0;
        if (this.isActive()) this.patch.discoverCard();
      });

      window.addEventListener(Events.PLAYLISTS_CHANGED, () => {
        if (this.isActive()) this.patch.collections();
      });
    },

    recent: (song) => {
      if (!song || !this.isActive()) return;

      const resolved = this.ui.state.getSongById(song.id) || song;
      const list = this.getRoot().querySelector(Home.settings.selector.recent);
      if (!list) return;

      list.querySelector(".hp-empty")?.remove();
      list.querySelector(".recentsEmpty")?.remove();

      const selector = `.song[data-song-id="${this.text.css(resolved.id)}"]`;
      const existing = list.querySelector(selector);
      const siblings = [...list.querySelectorAll(".song")];
      const tops = new Map(siblings.map((row) => [row, row.getBoundingClientRect().top]));

      const animateSiblings = () => {
        siblings.forEach((row) => {
          const delta = (tops.get(row) ?? 0) - row.getBoundingClientRect().top;
          if (!delta) return;

          row.style.transition = "none";
          row.style.transform = `translateY(${delta}px)`;

          requestAnimationFrame(() => {
            row.style.transition = "transform 350ms cubic-bezier(0.22, 1, 0.36, 1)";
            row.style.transform = "";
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
        setTimeout(() => existing.classList.remove("song-bump"), 900);
      } else {
        const template = document.createElement("template");
        template.innerHTML = this.markup.songRow(resolved).trim();

        const row = template.content.firstElementChild;
        row.classList.add("song-enter");
        list.prepend(row);
        animateSiblings();
        this.bind.hydrate(row);
        row.addEventListener("animationend", () => row.classList.remove("song-enter"), {
          once: true,
        });
      }

      this.patch.nowPlaying();

      const overflow = [...list.querySelectorAll(".song")];
      overflow.slice(Home.settings.limit.recent).forEach((row) => {
        row.classList.add("song-exit");
        row.addEventListener("animationend", () => row.remove(), { once: true });
        setTimeout(() => row.remove(), 400);
      });
    },
  };

  actions = {
    playFeatured: async () => {
      const release = this.discover.featured;
      if (!release) return;

      const album = await window.MusicStore
        .loadAlbum(release.artistId, release.albumId)
        .catch(() => null);

      const songs = (album?.songs || [])
        .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
        .filter(Boolean);

      if (songs.length) this.ui.audioPlayer.playSong(songs[0], songs, true, "home");
    },

    moveDiscover: (delta) => {
      const total = (this.discover.cache || []).length;
      if (!total) return;

      const current = Math.max(0, Math.min(total - 1, this.discover.index || 0));
      const next = Math.max(0, Math.min(total - 1, current + delta));
      if (next === current) return;

      this.discover.index = next;
      this.patch.discover();
    },

    openGenre: (name) => {
      if (!name) return;

      this.ui.navigate("library");
    },

    openCollection: (card) => {
      const name = card.dataset.playlistName;

      this.ui.navigate("playlists");

      setTimeout(() => {
        this.ui.playlistsPage.viewPlaylist(name);
      }, 60);
    },
  };

  render() { return this.view.page(); }
  bindEvents(root) { return this.bind.all(root); }
  bootstrap() { return this.loaders.all(); }

  bindWhenReady(attempts = 0) {
    const root = this.getRoot();
    if (root) this.bindEvents(root);
    else if (attempts < 60) setTimeout(() => this.bindWhenReady(attempts + 1), 50);
  }

  getRoot() { return document.querySelector(Home.settings.selector.page); }

  isActive() {
    return this.ui.state.currentPage === "home" && !!this.getRoot();
  }
}
