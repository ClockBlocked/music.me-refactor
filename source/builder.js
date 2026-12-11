class UIManager {
  static timing = {
    leave: 190,
    enter: 520,
    timeout: 2000,
  };

  constructor(state, audioPlayer, favorites) {
    this.state = state;
    this.audioPlayer = audioPlayer;
    this.favorites = favorites;

    this.fragmentLoadDelay = 1500;
    this.popoverDelay = 400;

    this.state.favoritesTab = "songs";
    this.state.selectedPlaylistName = null;
    this.state.isCreatingPlaylist = false;

    this.main = null;

    this.navigator = new AppNavigator(this);
    this.player = new PlayerManager(this);
    this.search = new Search(this);
    this.contentEvents = new ContentEvents(this);
    this.homePage = new Home(this);
    this.libraryPage = new Library(this);
    this.favoritesPage = new Favorites(this);
    this.playlistsPage = new Playlists(this);
    this.editPlaylistPage = new EditPlaylist(this);
    this.createPlaylistPage = new CreatePlaylist(this);
    this.artistPage = new Artists(this);
    this.errorPage = new Error404(this);

    this.init();

    NProgress?.configure({
      showSpinner: true,
      speed: 300,
      trickleSpeed: 600,
    });
  }

  status = {
    transitioning: false,
    started: 0,
    skipProgress: false,
    favoritesLoading: false,
  };

  init() {
    this.render = this.render.bind(this);
    this.navigate = this.navigate.bind(this);
    this.handlePopState = this.handlePopState.bind(this);

    AppListeners.bindAll(this);
    this.navigator.history.sync();
    window.addEventListener("popstate", this.handlePopState);
  }

  nav = {
    go: (page, artistId = null, albumId = null) => {
      if (!this.status.skipProgress) NProgress.start();
      this.status.skipProgress = false;
      return this.navigator.go(page, { artistId, albumId });
    },

    edit: (playlistId) => {
      const playlist = this.state.playlists.find((item) =>
        String(item.id) === String(playlistId)
      );

      this.state.editingPlaylistId = playlistId;
      this.state.selectedPlaylistName = playlist?.name || null;
      return this.navigator.pages.edit(playlistId);
    },

    create: () => {
      this.createPlaylistPage.reset();
      this.state.selectedPlaylistName = null;
      return this.navigator.pages.create();
    },

    pop: () => this.navigator.history.pop(),
  };

  view = {
    render: () => {
      this.main = DOM.id(ElementIds.MAIN_CONTENT);
      this.view.scrollTop();

      if (this.status.transitioning) {
        if (this.status.started && Date.now() - this.status.started > UIManager.timing.timeout) {
          console.warn("[UIManager] Transition timeout — forcing reset");
          this.status.transitioning = false;
        } else {
          return;
        }
      }

      this.status.transitioning = true;
      this.status.started = Date.now();

      window.dispatchEvent(new CustomEvent(Events.PAGE_CHANGED, {
        detail: { page: this.state.currentPage },
      }));

      this.view.routes();
      this.player.renderMiniPlayer();
    },

    routes: () => {
      const routes = {
        home: () => this.homePage.render(),
        library: () => this.libraryPage.render(),
        favorites: () => this.favoritesPage.render(),
        playlists: () => this.playlistsPage.render(),
        editPlaylist: () => this.editPlaylistPage.render(),
        createPlaylist: () => this.createPlaylistPage.render(),
        artist: () => this.artistPage.render(),
        404: () => this.errorPage.render(),
      };

      const main = this.main;
      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      const leave = reduceMotion ? 0 : UIManager.timing.leave;

      main.classList.remove("page-enter", "page-enter-active");
      main.classList.add("page-leave");

      setTimeout(() => {
        try {
          main.innerHTML =
            (routes[this.state.currentPage] ?? (() => "<div>Not found</div>"))();

          main.classList.remove("page-leave");
          main.classList.add("page-enter");

          requestAnimationFrame(() => {
            requestAnimationFrame(() => main.classList.add("page-enter-active"));
          });

          setTimeout(() => {
            main.classList.remove("page-enter", "page-enter-active");
            this.status.transitioning = false;
          }, reduceMotion ? 0 : UIManager.timing.enter);

          this.contentEvents.attachContentEvents();
          Spinner.group.prune();
          if (NProgress.status !== null) NProgress.done();
          this.deepLink.play();
        } catch (error) {
          console.error("[UIManager] Page render error:", error);
          main.classList.remove("page-leave", "page-enter", "page-enter-active");
          this.status.transitioning = false;
          if (NProgress.status !== null) NProgress.done();
        }
      }, leave);
    },

    scrollTop: (duration = 500) => {
      const start = window.scrollY;
      const startTime = performance.now();
      const ease = (value) => 1 - Math.pow(1 - value, 4);

      const step = (now) => {
        const progress = Math.min((now - startTime) / duration, 1);
        window.scrollTo(0, start * (1 - ease(progress)));
        if (progress < 1) requestAnimationFrame(step);
      };

      requestAnimationFrame(step);
    },
  };

  cards = {
    album: (artistId, artistName, albumId, albumName, coverUrl, index = 0) => {
      const album = this.state.getAlbumById(albumId);
      const isFavorite = albumId && this.favorites.isAlbum(albumId);
      const songCount = (album?.songs && album.songs.length) || album?.songCount || 0;

      return `
<div class="card animate-fadeInUp" style="--d: ${index * 50}ms" data-artist-id="${artistId}" data-album-id="${albumId}">
  <div class="imgBx"><img src="${coverUrl}" alt="${Utils.esc(albumName)}" loading="lazy"></div>
  <div class="content">
    <div class="contentBx"><h3>${albumName}<br><span>${artistName} • ${songCount} song${songCount === 1 ? "" : "s"}</span></h3></div>
    <ul class="sci">
      <li style="--i:1"><a href="#" data-hover-action="play-album" data-artist-id="${artistId}" data-album-id="${albumId}" title="Play"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path opacity=".4" fill="currentColor" d="M48 256a208 208 0 1 0 416 0 208 208 0 1 0 -416 0zm128-88c0-8.7 4.7-16.7 12.3-20.9s16.8-4.1 24.3 .5l144 88c7.1 4.4 11.5 12.1 11.5 20.5s-4.4 16.1-11.5 20.5l-144 88c-7.4 4.5-16.7 4.7-24.3 .5S176 352.7 176 344l0-176z"/><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464a256 256 0 1 0 0-512 256 256 0 1 0 0 512zM212.5 147.5c-7.4-4.5-16.7-4.7-24.3-.5S176 159.3 176 168l0 176c0 8.7 4.7 16.7 12.3 20.9s16.8 4.1 24.3-.5l144-88c7.1-4.4 11.5-12.1 11.5-20.5s-4.4-16.1-11.5-20.5l-144-88zM298 256l-74 45.2 0-90.4 74 45.2z"/></svg></a></li>
      <li style="--i:2"><a href="#" data-hover-action="shuffle-album" data-artist-id="${artistId}" data-album-id="${albumId}" title="Shuffle"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M425 31l80 80c9.4 9.4 9.4 24.6 0 33.9l-80 80c-9.4 9.4-24.6 9.4-33.9 0s-9.4-24.6 0-33.9l39-39-74.1 0c-15.1 0-29.3 7.1-38.4 19.2l-33.6 44.8-30-40 25.2-33.6C297.3 118.2 325.8 104 356 104l74.1 0-39-39c-9.4-9.4-9.4-24.6 0-33.9s24.6-9.4 33.9 0zM194 336l-25.2 33.6C150.7 393.8 122.2 408 92 408l-68 0c-13.3 0-24-10.7-24-24s10.7-24 24-24l68 0c15.1 0 29.3-7.1 38.4-19.2L164 296 194 336zm197-49c9.4-9.4 24.6-9.4 33.9 0l80 80c9.4 9.4 9.4 24.6 0 33.9l-80 80c-9.4 9.4-24.6 9.4-33.9 0s-9.4-24.6 0-33.9l39-39-74.1 0c-30.2 0-58.7-14.2-76.8-38.4L130.4 171.2C121.3 159.1 107.1 152 92 152l-68 0c-13.3 0-24-10.7-24-24s10.7-24 24-24l68 0c30.2 0 58.7 14.2 76.8 38.4L317.6 340.8c9.1 12.1 23.3 19.2 38.4 19.2l74.1 0-39-39c-9.4-9.4-9.4-24.6 0-33.9z"/></svg></a></li>
      <li style="--i:3"><a href="#" class="${isFavorite ? StateClasses.FAVORITED : ""}" data-hover-action="favorite-album" data-album-id="${albumId}" title="Favorite"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path opacity=".4" fill="currentColor" d="M48 256a208 208 0 1 0 416 0 208 208 0 1 0 -416 0zm96-21.3c0-32.4 26.3-58.7 58.7-58.7 18.5 0 35.9 8.7 46.9 23.5l6.4 8.5 6.4-8.5c11.1-14.8 28.5-23.5 46.9-23.5 32.4 0 58.7 26.3 58.7 58.7l0 5.3c0 49.1-65.8 98.1-96.5 118.3-9.5 6.2-21.5 6.2-30.9 0-30.7-20.2-96.5-69.3-96.5-118.3l0-5.3z"/><path fill="currentColor" d="M256 48a208 208 0 1 1 0 416 208 208 0 1 1 0-416zm0 464a256 256 0 1 0 0-512 256 256 0 1 0 0 512zm-6.4-312.5c-11.1-14.8-28.5-23.5-46.9-23.5-32.4 0-58.7 26.3-58.7 58.7l0 5.3c0 49.1 65.8 98.1 96.5 118.3 9.5 6.2 21.5 6.2 30.9 0 30.7-20.2 96.5-69.3 96.5-118.3l0-5.3c0-32.4-26.3-58.7-58.7-58.7-18.5 0-35.9 8.7-46.9 23.5l-6.4 8.5-6.4-8.5z"/></svg></a></li>
      <li style="--i:4"><a href="#" data-hover-action="album-playlist" data-artist-id="${artistId}" data-album-id="${albumId}" title="Add to playlist"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 512"><path opacity=".4" fill="currentColor" d="M64 240l261.8 0c-14.7 9.8-28 21.5-39.4 34.9-9.7-1.9-19.9-2.9-30.4-2.9-63.1 0-114.3 35.8-114.3 80 0 41 44.1 74.8 100.8 79.5 1.8 11.2 4.7 22.1 8.4 32.5L96 464 64 240z"/><path fill="currentColor" d="M152 0c-13.3 0-24 10.7-24 24s10.7 24 24 24l208 0c13.3 0 24-10.7 24-24S373.3 0 360 0L152 0zM104 96c-13.3 0-24 10.7-24 24s10.7 24 24 24l304 0c13.3 0 24-10.7 24-24s-10.7-24-24-24L104 96zM484.3 208.6C475.1 198 461.9 192 448 192L64 192c-13.9 0-27.1 6-36.3 16.6S14.5 233 16.5 246.8l32 224C51.9 494.4 72.1 512 96 512l180 0c-10.5-14.6-19-30.7-25.1-48L96 464 64 240 325.8 240c30.4-20.2 66.9-32 106.2-32 20.3 0 39.8 3.1 58.1 8.9-1.6-3-3.6-5.8-5.8-8.4zM256 272c-63.1 0-114.3 35.8-114.3 80 0 41 44.1 74.8 100.8 79.5-1.7-10.2-2.6-20.7-2.6-31.5 0-9.5 .7-18.8 2-27.8-10.7-3.6-18-11.3-18-20.2 0-11.7 12.9-21.4 29.3-22.3 7.9-20.2 19.2-38.7 33.1-54.8-9.7-1.9-19.9-2.9-30.4-2.9zM432 544a144 144 0 1 0 0-288 144 144 0 1 0 0 288zm16-208l0 48 48 0c8.8 0 16 7.2 16 16s-7.2 16-16 16l-48 0 0 48c0 8.8-7.2 16-16 16s-16-7.2-16-16l0-48-48 0c-8.8 0-16-7.2-16-16s7.2-16 16-16l48 0 0-48c0-8.8 7.2-16 16-16s16 7.2 16 16l48 0 0-48c0-8.8 7.2-16 16-16s16 7.2 16 16z"/></svg></a></li>
    </ul>
  </div>
</div>
    `;
    },

    artist: (artist, index = 0) => {
      const isFavorite = this.favorites.isArtist(artist.id);
      const albumCount = (artist.albums && artist.albums.length) || artist.albumCount || 0;
      const imageUrl = artist.imageUrl || window.MusicStore?.portraitUrl(artist.portrait) || "";

      return `
<div class="card animate-fadeInUp" style="--d: ${index * 60}ms" data-artist-id="${artist.id}">
  <div class="imgBx"><img src="${imageUrl}" alt="${Utils.esc(artist.artist)}" loading="lazy"></div>
  <div class="content">
    <div class="contentBx"><h3>${artist.artist}<br><span>${artist.genre || "Artist"} • ${albumCount} album${albumCount === 1 ? "" : "s"}</span></h3></div>
    <ul class="sci">
      <li style="--i:1"><a href="#" data-hover-action="view-artist" data-artist-id="${artist.id}" title="View">${Icons.general.eye(16)}</a></li>
      <li style="--i:2"><a href="#" data-hover-action="play-artist" data-artist-id="${artist.id}" title="Play top">${Icons.player.play(16)}</a></li>
      <li style="--i:3"><a href="#" class="${isFavorite ? StateClasses.FAVORITED : ""}" data-hover-action="favorite-artist" data-artist-id="${artist.id}" title="Favorite">${Icons.general.heart(16, isFavorite)}</a></li>
    </ul>
  </div>
</div>
    `;
    },

    songRow: (song, index, showDuration = true) => {
      const artistId = song.artistId;
      const albumId = song.albumId;

      return `
      <div class="song-row animate-fadeInUp" style="--d: ${index * 25}ms">
        <button class="main" data-song-id="${song.id}">
          <img src="${song.coverUrl}" class="cover">
          <div class="info">
            <p class="title">${song.title}</p>
            <p class="sub">${this.cards.artistNameTooltip(artistId)} • <span class="album-link" data-artist-id="${artistId}" data-album-id="${albumId}" onclick="event.stopPropagation(); window.uiManager.navigate('artist', '${artistId}', '${albumId}')">${song.album}</span></p>
          </div>
        </button>
        <button class="downloadBtn" data-action="download-song" data-song-id="${song.id}" data-song-title="${song.title}" data-song-thumbnail="${song.coverUrl}" title="Download">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
        </button>
        ${showDuration ? `<span class="time">${song.duration}</span>` : ""}
        <button class="heart ${this.favorites.isSong(song.id) ? StateClasses.FAVORITED : ""}" data-fav-song="${song.id}">${this.cards.likeStatus("song", this.favorites.isSong(song.id), false, null)}</button>
      </div>
    `;
    },

    artistNameTooltip: (artistId, displayText = null) => {
      const artist = this.state.getArtistById(artistId);
      if (!artist) return displayText || "Unknown";

      const text = displayText || artist.artist;

      return `
    <div class="tooltip-wrapper" tabindex="0" role="button">
      <span class="text">${text}
        <span class="popup" role="tooltip" onclick="event.stopPropagation(); window.uiManager.navigate('artist', '${artistId}')">View Artist</span>
      </span>
    </div>
    `;
    },

    likeStatus: (type, isFavorite, isHovered, tempState) => {
      if (tempState === "error" || tempState === "exclamation") {
        return `<i class="fa-solid fa-heart-circle-exclamation error-icon"></i>`;
      }

      if (tempState === "check" || tempState === "confirm") {
        return `<i class="fa-solid fa-heart-circle-check confirm-icon"></i>`;
      }

      if (isFavorite) {
        return isHovered
          ? `<i class="fa-solid fa-heart-circle-minus hover-liked-icon"></i>`
          : `<i class="fa-solid fa-heart liked-icon"></i>`;
      }

      return isHovered
        ? `<i class="fa-solid fa-heart-circle-plus hover-not-liked-icon"></i>`
        : `<i class="fa-solid fa-heart not-liked-icon"></i>`;
    },
  };

  dialogs = {
    settings: () => {
      const popups = window.popups;
      if (!popups) return;

      const currentTheme = Prefs.theme();
      const darkThemes = Prefs.listThemes().filter((theme) => theme.dark);
      const lightThemes = Prefs.listThemes().filter((theme) => !theme.dark);

      const themeCard = ({ key, label, preview }) => `
      <button type="button" class="popups-theme-card ${key === currentTheme ? StateClasses.ACTIVE : ""}"
              data-theme-option="${key}" role="radio" aria-checked="${key === currentTheme}" aria-label="${label} theme">
        <span class="popups-theme-preview" style="--preview-bg:${preview.bg};--preview-card:${preview.card};--preview-text:${preview.text};--preview-accent:${preview.accent};">
          <span class="popups-theme-preview-bar"></span>
          <span class="popups-theme-preview-body"><span class="popups-theme-preview-chip"></span><span class="popups-theme-preview-line"></span></span>
          <span class="popups-theme-check"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
        </span>
        <span class="popups-theme-name">${label}</span>
      </button>
    `;

      const content = document.createElement("div");
      content.className = "popups-settings";
      content.innerHTML = `
      <section class="popups-settings-section">
        <p class="popups-settings-label">Color scheme — Dark</p>
        <div class="popups-theme-grid" role="radiogroup" aria-label="Dark color schemes">${darkThemes.map(themeCard).join("")}</div>
      </section>
      <section class="popups-settings-section">
        <p class="popups-settings-label">Color scheme — Light</p>
        <div class="popups-theme-grid" role="radiogroup" aria-label="Light color schemes">${lightThemes.map(themeCard).join("")}</div>
      </section>
      <section class="popups-settings-section">
        <p class="popups-settings-label">Playback</p>
        <label class="popups-toggle"><input type="checkbox" id="pref-fade" ${Prefs.get("fadeTransitions") ? "checked" : ""}><span>Fade transitions between tracks</span></label>
        <label class="popups-toggle"><input type="checkbox" id="pref-radio" ${Prefs.get("radioAutoplay") ? "checked" : ""}><span>Radio autoplay when queue ends</span></label>
      </section>
    `;

      popups.modal({
        title: "Settings",
        size: "md",
        content,
        closable: true,
        autoClose: false,
        onClose: () => {
          document.documentElement.classList.remove("modal-open");
          document.body.classList.remove("modal-open");
        },
      });

      document.documentElement.classList.add("modal-open");
      document.body.classList.add("modal-open");

      const setActiveCard = (activeEl) => {
        content.querySelectorAll(".popups-theme-card").forEach((el) => {
          const on = el === activeEl;
          el.classList.toggle(StateClasses.ACTIVE, on);
          el.setAttribute("aria-checked", String(on));
        });
      };

      content.querySelectorAll(".popups-theme-card").forEach((button) => {
        button.addEventListener("click", () => {
          const next = button.dataset.themeOption;
          if (!next || !Prefs.isValidTheme(next)) return;

          Prefs.applyTheme(next);
          setActiveCard(button);
          popups.toast({ message: `Theme: ${Prefs.THEMES[next].label}` });
        });
      });

      content.querySelector("#pref-fade")?.addEventListener("change", (event) => {
        Prefs.set("fadeTransitions", event.target.checked);
        popups.toast({
          message: event.target.checked ? "Fade transitions on" : "Fade transitions off",
        });
      });

      content.querySelector("#pref-radio")?.addEventListener("change", (event) => {
        Prefs.set("radioAutoplay", event.target.checked);
        popups.toast({
          message: event.target.checked ? "Radio autoplay on" : "Radio autoplay off",
        });
      });

      setTimeout(() => {
        content
          .querySelector(".popups-theme-card.active, .popups-theme-card, input, button")
          ?.focus();
      }, 50);
    },

    shortcuts: () => {
      const shortcuts = [
        ["Space", "Play / Pause"],
        ["←", "Previous track"],
        ["→", "Next track"],
        ["↑", "Volume up"],
        ["↓", "Volume down"],
        ["M", "Mute"],
        ["L", "Favorite current song"],
        ["S", "Shuffle"],
        ["R", "Cycle repeat mode"],
        ["Q", "Up Next queue"],
        ["Ctrl/⌘ + K", "Search"],
        ["?", "This help"],
        ["Esc", "Close dialogs"],
      ];

      this.state.modalOpen(`
      <div data-modal="shortcuts" class="shortcuts-help">
        <div class="head">
          <h2 class="title">Keyboard Shortcuts</h2>
          <button onclick="window.closeModal()" class="close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
        </div>
        <div data-list="shortcuts" class="grid">
          ${shortcuts.map(([key, description]) => `
            <div class="row"><span class="desc">${description}</span><kbd class="kbd">${key}</kbd></div>
          `).join("")}
        </div>
      </div>
    `);
    },
  };

  deepLink = {
    play: async () => {
      const songId = this.state.pendingDeepLinkSong;
      if (!songId) return;

      this.state.pendingDeepLinkSong = null;

      const url = new URL(window.location.href);
      url.searchParams.delete("song");
      history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash);

      if (this.state.currentPage !== "artist") return;

      let song = this.state.getSongById(songId);
      if (!song && this.state.artistId) {
        const albumId = this.state.selectedAlbumId;
        if (albumId) {
          await window.MusicStore.loadAlbum(this.state.artistId, albumId).catch(() => null);
        }
        song = this.state.getSongById(songId);
      }
      if (!song) return;

      const queue = await Utils.albumQueue(song.artistId, song.albumId);
      const startSong = queue.find((entry) => Utils.id(entry.id) === Utils.id(songId)) || song;
      this.audioPlayer.playSong(startSong, queue.length ? queue : null, true, "album");
    },
  };

  favoritesTab = {
    refresh: (tab) => {
      if (this.status.favoritesLoading) return;

      const container = DOM.id(ElementIds.FAVORITES_CONTENT);
      if (!container) return;

      this.status.favoritesLoading = true;
      const spinner = new Spinner({ container, delay: 120, minDuration: 300 });
      spinner.show();

      this.state.favoritesTab = tab;
      history.pushState(null, "", `/favorites/${tab}`);
      this.navigator.sync.crumbs();

      document.querySelectorAll(".tab-btn").forEach((button) => {
        button.classList.toggle(StateClasses.ACTIVE, button.dataset.tab === tab);
      });

      setTimeout(async () => {
        container.innerHTML = await this.favoritesPage.tabContent(tab);
        this.contentEvents.attachContentEvents();
        spinner.hide();
        setTimeout(() => spinner.remove(), 400);
        this.status.favoritesLoading = false;
      }, 200);
    },

    toggle: async (songId) => {
      await window.heartManager?.toggle("song", songId);
    },
  };

  drawer = {
    open: () => this.player.openDrawer(),
    close: () => this.player.closeDrawer(),
    mini: () => this.player.renderMiniPlayer(),

    full: () => {
      const drawer = DOM.id(ElementIds.PLAYER_DRAWER);
      if (drawer) this.player.softUpdateDrawer(drawer);
      else if (this.state.isDrawerOpen) this.player.renderFullPlayer();
    },
  };

  render() { return this.view.render(); }
  navigate(page, artistId = null, albumId = null) { return this.nav.go(page, artistId, albumId); }
  handlePopState() { return this.nav.pop(); }
  editPlaylist(playlistId) { return this.nav.edit(playlistId); }
  createPlaylist() { return this.nav.create(); }

  albumCard(artistId, artistName, albumId, albumName, coverUrl, index) {
    return this.cards.album(artistId, artistName, albumId, albumName, coverUrl, index);
  }

  artistCard(artist, index) { return this.cards.artist(artist, index); }
  songRow(song, index, showDuration) { return this.cards.songRow(song, index, showDuration); }

  artistNameTooltip(artistId, displayText) {
    return this.cards.artistNameTooltip(artistId, displayText);
  }

  likeStatus(type, isFavorite, isHovered, tempState) {
    return this.cards.likeStatus(type, isFavorite, isHovered, tempState);
  }

  showSettingsModal() { return this.dialogs.settings(); }
  showShortcutsHelp() { return this.dialogs.shortcuts(); }
  refreshFavoritesContent(tab) { return this.favoritesTab.refresh(tab); }
  toggleFavAndReRender(songId) { return this.favoritesTab.toggle(songId); }
  openPlayerDrawer() { return this.drawer.open(); }
  closePlayerDrawer() { return this.drawer.close(); }
  updateMiniPlayer() { return this.drawer.mini(); }
  updateFullPlayer() { return this.drawer.full(); }
  openSearch() { return this.search.openSearch(); }
  closeSearch() { return this.search.closeSearch(); }

  showArtistPopover(artistId, event) {
    return this.contentEvents.showArtistPopover(artistId, event);
  }
}

class AppListeners {
  static bindings = {
    global: (ui) => [
      {
        el: DOM.id(ElementIds.MODAL_OVERLAY),
        type: "click",
        handler: () => ui.state.modalClose(),
      },
      {
        el: document,
        type: "contextmenu",
        handler: (event) => {
          event.preventDefault();

          const target = event.target.closest(
            "[data-artist-id], [data-album-id], [data-song-id], [data-playlist-id]"
          );
          if (!target) return;

          const { artistId, albumId, songId, playlistId } = target.dataset;

          if (window.contextMenu?.show) {
            window.contextMenu.show(event.clientX, event.clientY, {
              artistId,
              albumId,
              songId,
              playlistId,
            });
          }
        },
      },
      {
        el: window,
        type: "keydown",
        handler: (event) => {
          const tag = event.target.tagName;
          if (
            tag === "INPUT" ||
            tag === "TEXTAREA" ||
            event.target.isContentEditable
          ) {
            return;
          }

          if (event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            ui.showShortcutsHelp();
            return;
          }

          if (event.ctrlKey || event.metaKey || event.altKey) return;

          switch (event.code) {
            case "Space":
              event.preventDefault();
              ui.audioPlayer.togglePlay();
              break;
            case "ArrowLeft":
              event.preventDefault();
              ui.audioPlayer.skipBack();
              break;
            case "ArrowRight":
              event.preventDefault();
              ui.audioPlayer.skipForward();
              break;
            case "ArrowUp":
              event.preventDefault();
              ui.audioPlayer.setVolume(ui.state.volume + 0.05);
              break;
            case "ArrowDown":
              event.preventDefault();
              ui.audioPlayer.setVolume(ui.state.volume - 0.05);
              break;
            case "KeyM":
              ui.audioPlayer.toggleMute();
              break;
            case "KeyL":
              if (ui.state.currentSong) ui.toggleFavAndReRender(ui.state.currentSong.id);
              break;
            case "KeyS":
              ui.audioPlayer.toggleShuffle();
              break;
            case "KeyR":
              ui.audioPlayer.cycleRepeat();
              break;
            case "KeyQ":
              if (!ui.state.isDrawerOpen) {
                ui.openPlayerDrawer();
                ui.player.openQueue();
              } else {
                ui.player.toggleQueue();
              }
              break;
            case "Escape":
              if (ui.state.isDrawerOpen) ui.closePlayerDrawer();
              if (document.querySelector(`.modal.${StateClasses.ACTIVE}`)) ui.state.modalClose();
              break;
          }
        },
      },
    ],

    navigation: (ui) =>
      Array.from(document.querySelectorAll("nav .link[data-nav]")).map((button) => ({
        el: button,
        type: "click",
        handler: () => ui.navigate(button.dataset.nav),
      })),

    startup: (ui) => [
      {
        el: window,
        type: "popstate",
        handler: () => ui.navigator.history.pop(),
      },
      {
        el: DOM.id(ElementIds.BREADCRUMB_TOGGLE),
        type: "click",
        handler: () => ui.navigator.sync.toggle(),
      },
      {
        el: DOM.id(ElementIds.OPEN_SEARCH),
        type: "click",
        handler: () => ui.openSearch(),
      },
      {
        el: DOM.id(ElementIds.CLOSE_SEARCH),
        type: "click",
        handler: () => ui.closeSearch(),
      },
      {
        el: DOM.id(ElementIds.SEARCH_OVERLAY),
        type: "click",
        handler: () => ui.closeSearch(),
      },
      ...Array.from(document.querySelectorAll('[data-action="settings"]')).map((el) => ({
        el,
        type: "click",
        handler: () => ui.showSettingsModal(),
      })),
      ...Array.from(document.querySelectorAll('[data-dash="notifications"]')).map((el) => ({
        el,
        type: "click",
        handler: (event) => window.popups.showNotificationPanel(event.currentTarget),
      })),
      {
        setup: (bind) => {
          const input = DOM.id(ElementIds.SEARCH_INPUT);
          if (!input) return;

          let timer;
          const handler = (event) => {
            clearTimeout(timer);
            ui.state.searchQuery = event.target.value;
            timer = setTimeout(() => ui.search.updateDropdown(), 200);
          };

          input.addEventListener("input", handler);
          bind.push({ el: input, type: "input", handler });
        },
      },
      {
        setup: (bind) => {
          const handler = (event) => {
            if (event.key === "Escape" && ui.state.isSearchOpen) ui.closeSearch();
            if ((event.metaKey || event.ctrlKey) && event.key === "k") {
              event.preventDefault();
              ui.openSearch();
            }
          };

          document.addEventListener("keydown", handler);
          bind.push({ el: document, type: "keydown", handler });
        },
      },
      {
        immediate: () => {
          Prefs.applyTheme(Prefs.theme(), { persist: false });
        },
      },
    ],
  };

  static bindAll(ui) {
    const bindList = [];

    const attach = (entries) => {
      entries.forEach((entry) => {
        if (entry.setup) {
          entry.setup(bindList);
          return;
        }

        if (entry.immediate) {
          entry.immediate();
          return;
        }

        if (entry.el && entry.type && entry.handler) {
          entry.el.addEventListener(entry.type, entry.handler);
          bindList.push(entry);
        }
      });
    };

    const { global, navigation, startup } = AppListeners.bindings;
    attach(global(ui));
    attach(navigation(ui));
    attach(startup(ui));

    return bindList;
  }
}

class ContentEvents {
  constructor(ui) {
    this.ui = ui;
    this.popups = window.popups || new PopupsManager({ ui });
    this.popups.ui = ui;
  }

  editors = {
    attach: (pageKey) => {
      const state = this.ui.state;
      const isCreate = pageKey === "createPlaylist";

      const playlist = isCreate
        ? state.draftPlaylist
        : state.playlists.find((item) => String(item.id) === String(state.editingPlaylistId));
      if (!playlist) return;

      const id = isCreate ? null : state.editingPlaylistId;
      const root = document.querySelector(
        `[data-page="${isCreate ? "create-playlist" : "edit-playlist"}"]`
      );
      if (!root) return;

      const commitField = (field, value) => {
        if (isCreate) {
          playlist[field] = value;
          return;
        }

        if (field === "name") window.favoritesPlaylists.renamePlaylist(id, value);
        else if (field === "description") window.favoritesPlaylists.updateDesc(id, value);
        else playlist[field] = value;
      };

      const commitTags = (tags) => {
        if (isCreate) {
          playlist.tags = tags;
          return;
        }

        window.favoritesPlaylists.updateTags(id, tags);
      };

      const commitOrder = (songs) => {
        if (isCreate) {
          playlist.songs = songs;
          this.ui.render();
          return;
        }

        window.favoritesPlaylists.reorderSongs(id, songs);
        this.ui.render();
      };

      const removeAt = (index) => {
        const songId = playlist.songs[index];
        const song = state.getSongById(songId);

        if (isCreate) {
          const next = [...playlist.songs];
          next.splice(index, 1);
          playlist.songs = next;
          this.ui.render();
          return;
        }

        if (song) {
          window.favoritesPlaylists.removeSongFromPlaylist(id, songId);
          return;
        }

        const next = [...playlist.songs];
        next.splice(index, 1);
        window.favoritesPlaylists.reorderSongs(id, next);
        this.ui.render();
      };

      const nameInput = root.querySelector("#edit-pl-name, #create-pl-name");
      const descInput = root.querySelector("#edit-pl-desc, #create-pl-desc");
      const tagWrap = root.querySelector("#edit-pl-tags, #create-pl-tags");
      const list = root.querySelector("#edit-playlist-songs, #create-playlist-songs");

      if (nameInput) {
        nameInput.addEventListener("input", () => {
          playlist.name = nameInput.value;

          if (isCreate) {
            const doneButton = root.querySelector(".edit-playlist-done");
            if (doneButton) doneButton.disabled = !nameInput.value.trim();
          }
        });

        nameInput.addEventListener("change", () => commitField("name", nameInput.value));
      }

      if (descInput) {
        descInput.addEventListener("input", () => {
          playlist.description = descInput.value;
        });

        descInput.addEventListener("change", () =>
          commitField("description", descInput.value)
        );
      }

      if (tagWrap) {
        const input = tagWrap.querySelector(".edit-playlist-tag-input");

        input?.addEventListener("keydown", (event) => {
          if (event.key !== "Enter") return;

          event.preventDefault();
          const raw = input.value.trim();
          if (!raw) return;

          const values = raw.split(/[,;]/).map((value) => value.trim()).filter(Boolean);
          const tags = [...(playlist.tags || [])];

          values.forEach((value) => {
            if (!tags.includes(value) && tags.length < 8) tags.push(value);
          });

          input.value = "";
          commitTags(tags);
          this.ui.render();
        });

        tagWrap.addEventListener("click", (event) => {
          const button = event.target.closest(".edit-playlist-tag-remove");
          if (!button) return;

          const tag = button.dataset.tag;
          const tags = (playlist.tags || []).filter((value) => value !== tag);
          commitTags(tags);
          this.ui.render();
        });
      }

      root.querySelectorAll("[data-action]").forEach((button) => {
        if (button.dataset.action === "remove-song") return;

        button.addEventListener("click", (event) => {
          event.stopPropagation();
          const action = button.dataset.action;

          switch (action) {
            case "back":
              state.draftPlaylist = null;
              this.ui.navigate("playlists");
              break;

            case "done":
              this.ui.navigate("playlists");
              break;

            case "create": {
              const draft = state.draftPlaylist;
              if (!draft || !draft.name.trim()) return;

              const newId = crypto?.randomUUID?.() ?? `pl_${Date.now()}`;
              state.playlists.unshift({
                id: newId,
                name: draft.name.trim(),
                description: (draft.description || "").trim(),
                tags: [...(draft.tags || [])],
                songs: [...draft.songs],
                coverUrl: draft.coverUrl || null,
              });

              state.persist?.();
              state.draftPlaylist = null;
              state.selectedPlaylistName = null;
              state.showToast?.("Playlist created");
              this.ui.navigate("playlists");
              break;
            }

            case "delete-playlist":
              window.favoritesPlaylists.confirmDelete(id);
              break;

            case "shuffle-play": {
              const queue = isCreate
                ? (playlist.songs || []).map((songId) => state.getSongById(songId)).filter(Boolean)
                : state.buildPlaylistQueue(id);

              if (!queue.length) break;

              const shuffled = Utils.shuffle(queue);
              this.ui.audioPlayer.playSong(shuffled[0], shuffled, true, "playlist");
              break;
            }

            case "add-songs":
              this.ui.navigate("library");
              break;

            case "change-cover":
              break;
          }
        });
      });

      if (list) {
        let dragIndex = null;

        list.querySelectorAll(".edit-playlist-song-row").forEach((row) => {
          row.addEventListener("dragstart", (event) => {
            dragIndex = parseInt(row.dataset.index, 10);
            row.classList.add("dragging");
            event.dataTransfer.effectAllowed = "move";
            try {
              event.dataTransfer.setData("text/plain", String(dragIndex));
            } catch {}
          });

          row.addEventListener("dragend", () => {
            row.classList.remove("dragging");
            list
              .querySelectorAll(".edit-playlist-song-row")
              .forEach((entry) => entry.classList.remove("drop-target"));
            dragIndex = null;
          });

          row.addEventListener("dragover", (event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            list
              .querySelectorAll(".edit-playlist-song-row")
              .forEach((entry) => entry.classList.remove("drop-target"));
            row.classList.add("drop-target");
          });

          row.addEventListener("drop", (event) => {
            event.preventDefault();

            const targetIndex = parseInt(row.dataset.index, 10);
            if (dragIndex === null || Number.isNaN(targetIndex) || dragIndex === targetIndex) {
              return;
            }

            const order = [...playlist.songs];
            const [moved] = order.splice(dragIndex, 1);
            order.splice(targetIndex, 0, moved);
            commitOrder(order);
          });
        });

        list.addEventListener("click", (event) => {
          const button = event.target.closest('[data-action="remove-song"]');
          if (!button) return;

          event.stopPropagation();
          removeAt(parseInt(button.dataset.index, 10));
        });
      }
    },
  };

  content = {
    attach: () => {
      window.heartManager?.prune();
      window.heartManager?.bindAll(document);

      const mainContent = DOM.id(ElementIds.MAIN_CONTENT);
      if (mainContent && !mainContent.artistClicksBound) {
        mainContent.artistClicksBound = true;

        mainContent.addEventListener("click", (event) => {
          const element = event.target.closest("[data-artist-id]");
          if (!element) return;

          const artistId = element.dataset.artistId;
          const albumId = element.dataset.albumId || null;
          event.stopPropagation();
          this.ui.navigate("artist", artistId, albumId);
        });

        mainContent.addEventListener("dblclick", (event) => {
          const element = event.target.closest(".album-cover-wrap[data-artist-id][data-album-id]");
          if (!element) return;

          const { artistId, albumId } = element.dataset;
          if (!artistId || !albumId) return;

          Utils.albumQueue(artistId, albumId).then((queue) => {
            if (queue.length) this.ui.audioPlayer.playSong(queue[0], queue, true, "album");
          });
        });
      }

      document.querySelectorAll('[data-action="add-album-to-playlist"]').forEach((element) => {
        element.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();

          const album = this.ui.state.getAlbumById(element.dataset.albumId);
          if (album && album._discographyOnly) {
            await window.MusicStore.loadAlbum(album.artistId, album.id).catch(() => null);
          }

          const fresh = this.ui.state.getAlbumById(element.dataset.albumId);
          if (!fresh?.songs?.length) return;

          window.favoritesPlaylists?.addToPlaylistModal?.(fresh.songs[0]);
        });
      });

      document.querySelectorAll('[data-action="add-album-to-queue"]').forEach((element) => {
        element.addEventListener("click", async (event) => {
          event.preventDefault();
          event.stopPropagation();

          const albumId = element.dataset.albumId;
          const stub = this.ui.state.getAlbumById(albumId);
          if (!stub) return;

          const album = await window.MusicStore.loadAlbum(stub.artistId, albumId).catch(() => null);
          if (!album?.songs?.length) return;

          const queue = await Utils.albumQueue(album.artistId, albumId);
          const currentQueue = this.ui.state.queue || [];
          this.ui.state.queue = [...currentQueue, ...queue];

          if (this.ui.state.currentSong) {
            this.ui.state.queueIndex = this.ui.state.queue.findIndex(
              (song) => song.id == this.ui.state.currentSong.id
            );
          }

          this.ui.state.showToast(
            `Added ${queue.length} song${queue.length === 1 ? "" : "s"} to queue`
          );
        });
      });

      document.querySelectorAll("[data-song-id]").forEach((element) => {
        element.addEventListener("dblclick", async (event) => {
          if (event.target.closest(".downloadBtn")) return;

          const songId = element.dataset.songId;
          let song = this.ui.state.getSongById(songId);

          if (!song && element.dataset.context) {
            const context = JSON.parse(element.dataset.context);
            await window.MusicStore.loadAlbum(context.artistId, context.albumId).catch(() => null);
            song = this.ui.state.getSongById(songId);
          }
          if (!song) return;

          if (element.dataset.context) {
            const context = JSON.parse(element.dataset.context);
            const queue = await Utils.albumQueue(context.artistId, context.albumId);

            if (queue.length) {
              const start =
                queue.find((entry) => IdUtils.norm(entry.id) === IdUtils.norm(songId)) ||
                queue[0];
              this.ui.audioPlayer.playSong(start, queue, true, "album");
              return;
            }
          }

          if (element.dataset.playlistId) {
            const queue = this.ui.state.buildPlaylistQueue(element.dataset.playlistId);

            if (queue.length) {
              const startSong =
                queue.find((entry) => IdUtils.norm(entry.id) === IdUtils.norm(songId)) ||
                queue[0];
              this.ui.audioPlayer.playSong(startSong, queue, true, "playlist");
              return;
            }
          }

          this.ui.audioPlayer.playSong(song, null, true, element.dataset.playSource || null);
        });
      });

      document.querySelectorAll("[data-play-album]").forEach((element) => {
        element.addEventListener("click", async (event) => {
          event.stopPropagation();
          if (event.detail > 1) return;

          const data = JSON.parse(element.dataset.playAlbum);
          const queue = await Utils.albumQueue(data.artistId, data.albumId);
          if (queue.length) this.ui.audioPlayer.playSong(queue[0], queue, true, "album");
        });
      });

      document.querySelectorAll("[data-playlist-play]").forEach((element) => {
        if (element._plPlayBound) return;
        element._plPlayBound = true;

        element.addEventListener("click", (event) => {
          event.stopPropagation();

          const queue = this.ui.state.buildPlaylistQueue(element.dataset.playlistPlay);
          if (queue.length) {
            this.ui.audioPlayer.playSong(queue[0], queue, true, "playlist");
            this.ui.state.showToast("Playing playlist");
            return;
          }

          this.ui.state.showToast("Playlist is empty");
        });
      });

      document.querySelectorAll("[data-playlist-view]").forEach((element) => {
        if (element._plViewBound) return;
        element._plViewBound = true;

        element.addEventListener("click", () => {
          const playlist = this.ui.state.playlists.find(
            (item) => item.name === element.dataset.playlistView
          );
          if (!playlist) return;

          this.ui.navigator.pages.playlist(playlist.id);
        });
      });

      document.querySelectorAll("[data-playlist-shuffle]").forEach((element) => {
        if (element._plShuffleBound) return;
        element._plShuffleBound = true;

        element.addEventListener("click", (event) => {
          event.stopPropagation();

          const queue = this.ui.state.buildPlaylistQueue(element.dataset.playlistShuffle);
          if (queue.length) {
            const shuffled = Utils.shuffle(queue);
            this.ui.audioPlayer.playSong(shuffled[0], shuffled, true, "playlist");
            this.ui.state.showToast("Shuffling playlist");
            return;
          }

          this.ui.state.showToast("Playlist is empty");
        });
      });

      document.querySelectorAll("[data-more-song]").forEach((element) => {
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          this.showSongMenu(element.dataset.moreSong, event);
        });
      });

      document.querySelectorAll(".add-to-playlist-btn").forEach((button) => {
        button.addEventListener("click", (event) => {
          event.stopPropagation();

          const song = this.ui.state.getSongById(button.dataset.songId);
          if (song) this.ui.favorites.addToPlaylistModal(song);
        });
      });

      document.querySelectorAll(".artist-name-pill").forEach((element) => {
        element.addEventListener("click", (event) => {
          event.stopPropagation();

          const artistId = element.dataset.artistId;
          if (artistId) this.showArtistPopover(artistId, event);
        });
      });

      document.querySelectorAll('[data-album-id][data-dynamic="true"]').forEach((element) => {
        element.addEventListener("click", () => {
          const artistId = IdUtils.norm(element.dataset.artistId);
          const albumId = IdUtils.norm(element.dataset.albumId);
          if (artistId && albumId) this.ui.navigate("artist", artistId, albumId);
        });
      });

      if (this.ui.state.currentPage === "playlists") {
        const createButton = DOM.id(ElementIds.CREATE_PLAYLIST_BUTTON);

        if (createButton && !createButton._hasListener) {
          createButton._hasListener = true;
          createButton.addEventListener("click", () => this.ui.createPlaylist());
        }

        document.querySelectorAll(".playlist-name-input, .playlist-description-input").forEach((element) => {
          element.addEventListener("input", (event) => {
            const playlist = this.ui.state.playlists.find(
              (item) => item.id === event.target.dataset.playlistId
            );

            if (!playlist) return;

            playlist[event.target.dataset.field] = event.target.value;
            this.ui.state.persist();
          });
        });

        document.querySelectorAll(".tag-input").forEach((input) => {
          input.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || !event.target.value.trim()) return;

            event.preventDefault();
            const playlist = this.ui.state.playlists.find(
              (item) => item.id === event.target.dataset.playlistId
            );
            if (!playlist) return;

            const newTag = event.target.value.trim();
            if (!playlist.tags) playlist.tags = [];
            if (playlist.tags.includes(newTag)) return;

            playlist.tags.push(newTag);
            this.ui.state.persist();

            const chip = document.createElement("span");
            chip.className = "tag-chip animate-fadeIn";
            chip.style.background = "rgba(var(--bg-interactive))";

            const safeTag = newTag
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")
              .replace(/"/g, "&quot;");

            chip.innerHTML = `${safeTag} <button class="remove-tag-btn" data-tag="${safeTag}">×</button>`;
            event.target.closest(".tags-container").insertBefore(chip, event.target);

            chip.querySelector(".remove-tag-btn").addEventListener("click", (clickEvent) => {
              clickEvent.stopPropagation();
              playlist.tags = playlist.tags.filter(
                (tag) => tag !== clickEvent.target.dataset.tag
              );
              this.ui.state.persist();
              chip.remove();
            });

            event.target.value = "";
          });
        });

        document.querySelectorAll(".remove-tag-btn").forEach((button) => {
          button.addEventListener("click", (event) => {
            event.stopPropagation();

            const playlistId = event.target.closest(".tags-container").dataset.playlistId;
            const playlist = this.ui.state.playlists.find(
              (item) => item.id === playlistId
            );
            if (!playlist?.tags) return;

            playlist.tags = playlist.tags.filter((tag) => tag !== event.target.dataset.tag);
            this.ui.state.persist();
            event.target.closest(".tag-chip").remove();
          });
        });

        document.querySelectorAll(".remove-from-playlist-btn").forEach((button) => {
          button.addEventListener("click", (event) => {
            event.stopPropagation();

            const playlist = this.ui.state.playlists.find(
              (item) => item.id === button.dataset.playlistId
            );
            if (!playlist) return;

            playlist.songs = playlist.songs.filter(
              (songId) => String(songId) !== String(button.dataset.songId)
            );
            this.ui.state.persist();
            button.closest(".song-row").remove();
          });
        });

        document.querySelectorAll(".share-playlist-btn").forEach((button) => {
          button.addEventListener("click", (event) => {
            event.stopPropagation();

            const playlist = this.ui.state.playlists.find(
              (item) => item.id === button.dataset.playlistId
            );
            if (!playlist) return;

            const shareText = `Playlist: ${playlist.name}\n${playlist.songs.length} songs\n${playlist.description || ""}`;

            if (navigator.share) {
              navigator.share({ title: playlist.name, text: shareText });
              return;
            }

            navigator.clipboard
              ?.writeText(shareText)
              .then(() => this.ui.state.showToast("Playlist copied to clipboard"));
          });
        });
      }

      if (this.ui.state.currentPage === "editPlaylist") {
        this.editors.attach("editPlaylist");
      } else if (this.ui.state.currentPage === "createPlaylist") {
        this.editors.attach("createPlaylist");
      }

      document.querySelectorAll("[data-hover-action]").forEach((button) => {
        button.addEventListener("click", async (event) => {
          event.stopPropagation();

          const action = button.dataset.hoverAction;
          const { artistId, albumId, playlistId } = button.dataset;
          const state = this.ui.state;

          switch (action) {
            case "play-album": {
              const queue = await Utils.albumQueue(artistId, albumId);
              if (queue.length) this.ui.audioPlayer.playSong(queue[0], queue, true, "album");
              break;
            }
            case "shuffle-album": {
              const queue = await Utils.albumQueue(artistId, albumId);
              if (!queue.length) break;

              const shuffled = Utils.shuffle(queue);
              this.ui.audioPlayer.playSong(shuffled[0], shuffled, true, "album");
              break;
            }
            case "favorite-album": {
              await window.heartManager?.toggle("album", albumId);
              break;
            }
            case "album-playlist": {
              const stub = state.getAlbumById(albumId);
              if (!stub) break;

              const album = await window.MusicStore.loadAlbum(stub.artistId, albumId).catch(
                () => null
              );
              if (album?.songs?.length) {
                window.favoritesPlaylists?.addToPlaylistModal?.(album.songs[0]);
              }
              break;
            }
            case "view-artist":
              this.ui.navigate("artist", artistId);
              break;
            case "play-artist": {
              const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
              if (!artist?.albums?.length) break;

              const queue = await Utils.albumQueue(artistId, artist.albums[0].id);
              if (queue.length) this.ui.audioPlayer.playSong(queue[0], queue, true, "album");
              break;
            }
            case "favorite-artist": {
              await window.heartManager?.toggle("artist", artistId);
              break;
            }
            case "play-playlist": {
              const queue = state.buildPlaylistQueue(playlistId);
              if (queue.length) this.ui.audioPlayer.playSong(queue[0], queue, true, "playlist");
              break;
            }
            case "shuffle-playlist": {
              const queue = state.buildPlaylistQueue(playlistId);
              if (!queue.length) break;

              const shuffled = Utils.shuffle(queue);
              this.ui.audioPlayer.playSong(shuffled[0], shuffled, true, "playlist");
              break;
            }
            case "edit-playlist":
              this.ui.editPlaylist(playlistId);
              break;
            case "share-playlist": {
              const playlist = state.playlists.find(
                (item) => String(item.id) === String(playlistId)
              );
              if (!playlist) return;

              const shareText = `Playlist: ${playlist.name}\n${playlist.songs.length} songs\n${playlist.description || ""}`;

              if (navigator.share) {
                navigator.share({ title: playlist.name, text: shareText });
                break;
              }

              if (navigator.clipboard?.writeText) {
                navigator.clipboard
                  .writeText(shareText)
                  .then(() => state.showToast("Playlist copied to clipboard"));
              }
              break;
            }
          }
        });
      });

      this.attachHeartEvents();

      document.querySelectorAll(".tab-btn").forEach((button) => {
        if (button._tabBound) return;
        button._tabBound = true;

        button.addEventListener("click", () => {
          this.ui.refreshFavoritesContent(button.dataset.tab);
        });
      });

      window.offlineCache?.badgeRows?.();
    },
  };

  showArtistPopover(artistId, event) {
    return this.popups.showArtistPopover(artistId, event);
  }

  showSongMenu(songId, event) { return this.popups.showSongMenu(songId, event); }

  attachContentEvents() { return this.content.attach(); }

  attachPlaylistEditorEvents(pageKey) { return this.editors.attach(pageKey); }

  attachHeartEvents() { window.heartManager?.bindAll(document); }

  setupHeartButton(button, type, id) {
    window.heartManager?.bindAll(button?.parentElement || document);
  }
}

class OfflineCache {
  constructor(state) {
    this.state = state;
    this.cachedUrls = new Set();
    this.listening = false;
    this.init();
  }

  cache = {
    normalize: (song) => {
      if (!song?.downloadPath) return "";

      try {
        return new URL(song.downloadPath, window.location.origin).href;
      } catch (error) {
        return song.downloadPath;
      }
    },

    has: (song) => {
      const absolute = this.cache.normalize(song);
      return this.cachedUrls.has(absolute) || this.cachedUrls.has(song?.downloadPath);
    },

    send: (message) => {
      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage(message);
      }
    },

    query: () => {
      if (navigator.serviceWorker?.controller) {
        this.cache.send({ type: "GET_CACHE_STATUS" });
        return;
      }

      navigator.serviceWorker?.ready
        ?.then(() => this.cache.send({ type: "GET_CACHE_STATUS" }))
        .catch(() => {});
    },
  };

  init() {
    if (!("serviceWorker" in navigator)) return;

    if (!this.listening) {
      this.listening = true;

      navigator.serviceWorker.addEventListener("message", (event) => {
        const data = event.data;
        if (!data || !data.type) return;

        if (data.type === "CACHE_STATUS_RESULT") {
          this.cachedUrls = new Set(data.songs?.urls || []);
          this.badgeRows();
        }

        if (data.type === "SONG_CACHED" && data.url) {
          this.cachedUrls.add(data.url);
          this.badgeRows();
          this.state.showToast("Song available offline");
        }
      });
    }

    this.cache.query();
    window.addEventListener("sw:controller-change", () => this.cache.query());
    window.addEventListener("sw:ready", () => this.cache.query());
  }

  isCached(song) { return this.cache.has(song); }

  cacheSong(song) {
    if (!song?.downloadPath) return;

    if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) {
      this.state.showToast("Offline caching unavailable");
      return;
    }

    if (this.cache.has(song)) {
      this.state.showToast("Already available offline");
      return;
    }

    this.cache.send({ type: "CACHE_SONG", url: this.cache.normalize(song) });
    this.state.showToast("Caching song for offline…");
  }

  removeSong(song) {
    if (!song?.downloadPath) return;

    const absolute = this.cache.normalize(song);
    this.cachedUrls.delete(absolute);
    this.cachedUrls.delete(song.downloadPath);
    this.forget(absolute);
    this.forget(song.downloadPath);
    this.badgeRows();
    this.state.showToast("Offline copy removed");
  }

  forget(url) {
    try {
      const request = indexedDB.open("mybeats-cache", 1);

      request.onsuccess = () => {
        try {
          const db = request.result;

          if (!db.objectStoreNames.contains("songs")) {
            db.close();
            return;
          }

          const transaction = db.transaction("songs", "readwrite");
          transaction.objectStore("songs").delete(url);
          transaction.oncomplete = () => db.close();
          transaction.onerror = () => db.close();
        } catch (error) {}
      };
    } catch (error) {}
  }

  badgeRows() {
    document.querySelectorAll("[data-song-id]").forEach((row) => {
      const song = this.state.getSongById(row.dataset.songId);
      if (!song) return;

      const cached = this.cache.has(song);
      const existing = row.querySelector(".offline-badge");

      if (cached && !existing) {
        const badge = document.createElement("span");
        badge.className = "offline-badge";
        badge.title = "Available offline";
        badge.innerHTML = Icons.general.checkBadge(12);

        const host = row.querySelector(".time") || row;
        host.appendChild(badge);
        return;
      }

      if (!cached && existing) existing.remove();
    });
  }
}

class Search {
  constructor(ui) {
    this.ui = ui;
  }

  status = {
    activeIndex: -1,
    keyboardBound: false,
    queue: null,
    songs: null,
  };

  results = {
    element: () => {
      let element = DOM.id(ElementIds.SEARCH_RESULTS);
      if (element) return element;

      element = document.createElement("div");
      element.id = ElementIds.SEARCH_RESULTS;

      const host =
        document.querySelector(`#${ElementIds.SEARCH_BAR} .panel`) ||
        DOM.id(ElementIds.SEARCH_BAR);

      host?.appendChild(element);
      return element;
    },

    reset: () => {
      const element = DOM.id(ElementIds.SEARCH_RESULTS);

      if (element) {
        element.className = "results hidden";
        element.innerHTML = "";
      }

      this.status.activeIndex = -1;
      this.status.queue = null;
    },
  };

  text = {
    escape: (value) => Utils.esc(value == null ? "" : String(value)),

    highlight: (value, query) => {
      const escaped = this.text.escape(value);
      const needle = this.text.escape(query.trim());
      if (!needle) return escaped;

      const pattern = new RegExp(
        "(" + needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")",
        "ig"
      );

      return escaped.replace(pattern, '<mark class="sr-hl">$1</mark>');
    },
  };

  hits = {
    collect: (query) => {
      const state = this.ui.state;
      const lower = query.toLowerCase();

      const score = (value) => {
        const text = (value || "").toLowerCase();
        if (!text || !lower) return 0;
        if (text === lower) return 3;
        if (text.startsWith(lower)) return 2;
        return text.includes(lower) ? 1 : 0;
      };

      const songHits = Array.from(window.MusicStore.songCache.values())
        .map((song) => ({
          kind: "song",
          ref: song,
          score: Math.max(
            score(song.title),
            score(song.artist) * 0.65,
            score(song.album) * 0.65
          ),
        }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);

      const artists = (window.MusicStore.index || []).map((entry) => {
        const full = window.MusicStore.artists[String(entry.id)];

        return full || {
          id: entry.id,
          artist: entry.artist,
          genre: entry.genre,
          imageUrl: "",
          albums: [],
        };
      });

      const artistHits = artists
        .map((artist) => ({
          kind: "artist",
          ref: artist,
          score: score(artist.artist) * 1.25,
        }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);

      const albumHits = [];

      for (const album of window.MusicStore.albumCache.values()) {
        const albumScore = score(album.album) * 1.15;
        if (albumScore <= 0) continue;

        albumHits.push({
          kind: "album",
          ref: {
            artistId: album.artistId,
            albumId: album.id,
            artistName: album.artistName,
            albumName: album.album,
            coverUrl: album.coverUrl,
            year: album.year || "",
            songCount: album.songCount || album.songs?.length || 0,
          },
          score: albumScore,
        });
      }

      albumHits.sort((a, b) => b.score - a.score);

      const playlistHits = (state.playlists || [])
        .map((playlist) => ({
          kind: "playlist",
          ref: playlist,
          score: score(playlist.name) * 1.1,
        }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);

      const top =
        [artistHits[0], songHits[0], albumHits[0], playlistHits[0]]
          .filter(Boolean)
          .sort((a, b) => b.score - a.score)[0] || null;

      const without = (list) => list.filter((hit) => !top || hit.ref !== top.ref);

      return {
        top,
        songs: (top?.kind === "song" ? without(songHits) : songHits).slice(0, 5),
        artists: (top?.kind === "artist" ? without(artistHits) : artistHits).slice(0, 6),
        albums: (top?.kind === "album" ? without(albumHits) : albumHits).slice(0, 6),
        playlists: (top?.kind === "playlist" ? without(playlistHits) : playlistHits).slice(0, 3),
      };
    },
  };

  markup = {
    hero: (top, query) => {
      const labels = { song: "Song", artist: "Artist", album: "Album", playlist: "Playlist" };

      let art = "";
      let title = "";
      let sub = "";
      let attrs = "";
      let playButton = "";

      if (top.kind === "song") {
        const song = top.ref;
        attrs = `data-sr-song="${this.text.escape(song.id)}"`;
        art = `<img src="${this.text.escape(song.coverUrl || "")}" alt="" loading="lazy">`;
        title = this.text.highlight(song.title, query);
        sub = `${labels.song} · ${this.text.highlight(song.artist || "", query)}${
          song.album ? ` · ${this.text.highlight(song.album, query)}` : ""
        }`;
        playButton = `<button type="button" class="srHeroPlay" data-sr-play data-sr-song="${this.text.escape(
          song.id
        )}" aria-label="Play ${this.text.escape(song.title)}">${Icons.player.play(16)}</button>`;
      } else if (top.kind === "artist") {
        const artist = top.ref;
        const albums = artist.albums ? artist.albums.length : 0;
        const songs = artist.albums
          ? artist.albums.reduce((count, album) => count + (album.songCount || 0), 0)
          : 0;

        attrs = `data-sr-artist="${this.text.escape(artist.id)}"`;
        art = `<img src="${this.text.escape(artist.imageUrl || "")}" alt="" loading="lazy">`;
        title = this.text.highlight(artist.artist, query);
        sub = `${labels.artist}${
          artist.genre ? ` · ${this.text.highlight(artist.genre, query)}` : ""
        } · ${albums} album${albums === 1 ? "" : "s"} · ${songs} song${songs === 1 ? "" : "s"}`;
        playButton = `<button type="button" class="srHeroPlay" data-sr-play data-sr-artist="${this.text.escape(
          artist.id
        )}" aria-label="Play ${this.text.escape(artist.artist)}">${Icons.player.play(16)}</button>`;
      } else if (top.kind === "album") {
        const album = top.ref;
        attrs = `data-sr-album="${this.text.escape(album.albumId)}" data-artist-id="${this.text.escape(
          album.artistId
        )}"`;
        art = `<img src="${this.text.escape(album.coverUrl || "")}" alt="" loading="lazy">`;
        title = this.text.highlight(album.albumName, query);
        sub = `${labels.album}${
          album.year ? ` · ${this.text.escape(album.year)}` : ""
        } · ${this.text.highlight(album.artistName, query)} · ${album.songCount} song${
          album.songCount === 1 ? "" : "s"
        }`;
        playButton = `<button type="button" class="srHeroPlay" data-sr-play data-sr-album="${this.text.escape(
          album.albumId
        )}" data-artist-id="${this.text.escape(album.artistId)}" aria-label="Play ${this.text.escape(
          album.albumName
        )}">${Icons.player.play(16)}</button>`;
      } else {
        const playlist = top.ref;
        attrs = `data-sr-playlist="${this.text.escape(playlist.id)}"`;
        art = `<span class="srHeroArtFallback">${Icons.general.playlist(30)}</span>`;
        title = this.text.highlight(playlist.name, query);
        sub = `${labels.playlist} · ${playlist.songs.length} song${
          playlist.songs.length === 1 ? "" : "s"
        }`;
      }

      return `
      <div class="srHero" data-sr-item ${attrs} role="button" tabindex="-1">
        <span class="srHeroArt${top.kind === "artist" ? " round" : ""}">
          ${art}${playButton}
        </span>
        <span class="srHeroBody">
          <span class="srHeroBadge">${Icons.general.sparkles(12)} Top result</span>
          <span class="srHeroTitle">${title}</span>
          <span class="srHeroSub">${sub}</span>
        </span>
      </div>
    `;
    },

    songRow: (song, index, query) => {
      const isFavorite = this.ui.favorites.isSong(song.id);

      return `
      <div class="srRow" data-sr-item data-sr-song="${this.text.escape(song.id)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srRowNum">${index + 1}</span>
        <span class="srRowArt"><img src="${this.text.escape(song.coverUrl || "")}" alt="" loading="lazy"><span class="srRowPlay">${Icons.player.play(11)}</span></span>
        <span class="srRowText"><span class="srRowTitle">${this.text.highlight(song.title, query)}</span><span class="srRowSub">${this.text.highlight(song.artist || "", query)}${song.album ? ` · ${this.text.highlight(song.album, query)}` : ""}</span></span>
        <button type="button" class="srIconBtn heart${isFavorite ? " favorited is-favorite" : ""}" data-fav-song="${this.text.escape(song.id)}" aria-label="Favorite ${this.text.escape(song.title)}">${this.ui.likeStatus("song", isFavorite, false, null)}</button>
        <button type="button" class="srIconBtn" data-more-song="${this.text.escape(song.id)}" aria-label="More options">${Icons.general.moreVert(15)}</button>
        <span class="srRowTime">${this.text.escape(song.duration || "")}</span>
      </div>
    `;
    },

    albumCard: (album, index, query) => `
      <div class="srCard" data-sr-item data-sr-album="${this.text.escape(album.albumId)}" data-artist-id="${this.text.escape(album.artistId)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srCardArt"><img src="${this.text.escape(album.coverUrl || "")}" alt="" loading="lazy"><button type="button" class="srCardPlay" data-sr-play data-sr-album="${this.text.escape(album.albumId)}" data-artist-id="${this.text.escape(album.artistId)}" aria-label="Play ${this.text.escape(album.albumName)}">${Icons.player.play(13)}</button></span>
        <span class="srCardTitle">${this.text.highlight(album.albumName, query)}</span>
        <span class="srCardSub">${album.year ? `${this.text.escape(album.year)} · ` : ""}${this.text.highlight(album.artistName, query)}</span>
      </div>
    `,

    artistCard: (artist, index, query) => {
      const albums = artist.albums ? artist.albums.length : 0;

      return `
      <div class="srCard srCardArtist" data-sr-item data-sr-artist="${this.text.escape(artist.id)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srCardArt round"><img src="${this.text.escape(artist.imageUrl || "")}" alt="" loading="lazy"></span>
        <span class="srCardTitle">${this.text.highlight(artist.artist, query)}</span>
        <span class="srCardSub">Artist · ${albums} album${albums === 1 ? "" : "s"}</span>
      </div>
    `;
    },

    playlistRow: (playlist, index, query) => `
      <div class="srRow" data-sr-item data-sr-playlist="${this.text.escape(playlist.id)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srRowArt srRowArtPl">${Icons.general.playlist(20)}</span>
        <span class="srRowText"><span class="srRowTitle">${this.text.highlight(playlist.name, query)}</span><span class="srRowSub">Playlist · ${playlist.songs.length} song${playlist.songs.length === 1 ? "" : "s"}</span></span>
        <span class="srRowGo">${Icons.general.arrowRight(15)}</span>
      </div>
    `,

    dropdown: () => {
      const query = (this.ui.state.searchQuery || "").trim();
      if (!query) return "";

      const { top, songs, artists, albums, playlists } = this.hits.collect(query);
      this.status.queue = songs.map((hit) => hit.ref);

      if (!top && !songs.length && !artists.length && !albums.length && !playlists.length) {
        return `
        <div class="srEmpty">
          <span class="srEmptyIcon">${Icons.general.search(26)}</span>
          <p class="srEmptyTitle">No results for &ldquo;${this.text.escape(query)}&rdquo;</p>
          <p class="srEmptySub">Check the spelling, or try a different song, artist, album or playlist.</p>
        </div>
      `;
      }

      const section = (label, inner) =>
        `<section class="srSection"><h4 class="srLabel">${label}</h4>${inner}</section>`;

      let html = "";

      if (top) html += this.markup.hero(top, query);

      if (songs.length) {
        html += section(
          "Songs",
          `<div class="srRows">${songs
            .map((hit, index) => this.markup.songRow(hit.ref, index, query))
            .join("")}</div>`
        );
      }

      if (albums.length) {
        html += section(
          "Albums",
          `<div class="srCards">${albums
            .map((hit, index) => this.markup.albumCard(hit.ref, index, query))
            .join("")}</div>`
        );
      }

      if (artists.length) {
        html += section(
          "Artists",
          `<div class="srCards">${artists
            .map((hit, index) => this.markup.artistCard(hit.ref, index, query))
            .join("")}</div>`
        );
      }

      if (playlists.length) {
        html += section(
          "Playlists",
          `<div class="srRows">${playlists
            .map((hit, index) => this.markup.playlistRow(hit.ref, index, query))
            .join("")}</div>`
        );
      }

      return (html += `
      <div class="srFoot">
        <span><kbd>&#8593;</kbd><kbd>&#8595;</kbd> navigate</span>
        <span><kbd>&#8629;</kbd> open</span>
        <span><kbd>esc</kbd> close</span>
      </div>
    `);
    },
  };

  actions = {
    activate: async (element, forcePlay = false) => {
      if (!element) return;

      const data = element.dataset;
      const ui = this.ui;

      if (data.srSong) {
        const song = ui.state.getSongById(data.srSong);

        if (song) {
          ui.audioPlayer.playSong(
            song,
            this.status.queue && this.status.queue.length ? this.status.queue : null,
            true,
            "search"
          );
        }

        this.closeSearch();
        return;
      }

      if (data.srAlbum) {
        if (forcePlay) {
          const queue = await Utils.albumQueue(data.artistId, data.srAlbum);
          if (queue.length) ui.audioPlayer.playSong(queue[0], queue, true, "album");
        } else {
          ui.navigate("artist", data.artistId, data.srAlbum);
        }

        this.closeSearch();
        return;
      }

      if (data.srArtist) {
        if (forcePlay && ui.libraryPage?.playArtist) ui.libraryPage.playArtist(data.srArtist);
        else ui.navigate("artist", data.srArtist);

        this.closeSearch();
        return;
      }

      if (data.srPlaylist) {
        const playlist = (ui.state.playlists || []).find(
          (item) => String(item.id) === String(data.srPlaylist)
        );

        if (playlist) ui.navigator.pages.playlist(playlist.id);
        this.closeSearch();
      }
    },
  };

  keys = {
    bind: () => {
      if (this.status.keyboardBound) return;

      const input = DOM.id(ElementIds.SEARCH_INPUT);
      if (!input) return;

      this.status.keyboardBound = true;

      input.addEventListener("keydown", (event) => {
        if (!this.ui.state.isSearchOpen) return;

        const items = [
          ...document.querySelectorAll("#search-results-container [data-sr-item]"),
        ];

        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          if (!items.length) return;

          event.preventDefault();
          this.status.activeIndex =
            event.key === "ArrowDown"
              ? (this.status.activeIndex + 1) % items.length
              : (this.status.activeIndex - 1 + items.length) % items.length;

          items.forEach((item, index) =>
            item.classList.toggle("sr-active", index === this.status.activeIndex)
          );

          items[this.status.activeIndex].scrollIntoView?.({ block: "nearest" });
          return;
        }

        if (event.key === "Enter") {
          if (!items.length) return;

          event.preventDefault();
          this.actions.activate(items[this.status.activeIndex] || items[0], false);
        }
      });
    },
  };

  openSearch() {
    this.ui.state.isSearchOpen = true;
    this.ui.state.searchQuery = "";
    document.querySelector(".breadcrumb-wrapper")?.classList.add("search-active");

    const searchBar = DOM.id(ElementIds.SEARCH_BAR);

    if (searchBar) {
      searchBar.classList.remove("hidden");
      searchBar.style.opacity = "0";

      requestAnimationFrame(() => {
        searchBar.style.opacity = "1";
      });

      if (window.innerWidth > 768) {
        setTimeout(() => DOM.id(ElementIds.SEARCH_INPUT)?.focus(), 150);
      }
    }

    this.results.reset();
    this.keys.bind();
  }

  closeSearch() {
    this.ui.state.isSearchOpen = false;
    this.ui.state.searchQuery = "";
    document.querySelector(".breadcrumb-wrapper")?.classList.remove("search-active");

    const searchBar = DOM.id(ElementIds.SEARCH_BAR);

    if (searchBar) {
      searchBar.style.opacity = "0";

      setTimeout(() => {
        searchBar.classList.add("hidden");
        searchBar.style.opacity = "";
      }, 300);
    }

    const input = DOM.id(ElementIds.SEARCH_INPUT);
    if (input) input.value = "";

    this.results.reset();
  }

  async updateDropdown() {
    if (!this.ui.state.isSearchOpen) return;

    const query = (this.ui.state.searchQuery || "").trim();
    const element = this.results.element();
    if (!element) return;

    if (!query) {
      this.results.reset();
      return;
    }

    element.className = "srResults";
    element.innerHTML = `<div class="srEmpty"><span class="srEmptyIcon">${Icons.general.search(
      26
    )}</span><p class="srEmptyTitle">Searching…</p></div>`;

    if (!this.status.songs) {
      this.status.songs = window.MusicStore.loadAllSongs().catch(() => null);
    }
    await this.status.songs;

    if (!this.ui.state.isSearchOpen) return;

    const currentQuery = (this.ui.state.searchQuery || "").trim();

    if (!currentQuery) {
      this.results.reset();
      return;
    }

    element.innerHTML = this.markup.dropdown();
    this.status.activeIndex = -1;
    this.attachResultEvents(element);
  }

  attachResultEvents(container) {
    if (!container) return;

    if (!container.hasDelegatedResults) {
      container.hasDelegatedResults = true;

      container.addEventListener("click", (event) => {
        const more = event.target.closest("[data-more-song]");

        if (more) {
          event.stopPropagation();
          this.ui.contentEvents.showSongMenu(more.dataset.moreSong, event);
          return;
        }

        const play = event.target.closest("[data-sr-play]");

        if (play) {
          event.stopPropagation();
          this.actions.activate(play, true);
          return;
        }

        const item = event.target.closest("[data-sr-item]");

        if (item) {
          if (event.target.closest("[data-fav-song]")) return;
          this.actions.activate(item, false);
        }
      });
    }

    container.querySelectorAll("[data-fav-song]").forEach((button) =>
      this.ui.contentEvents.setupHeartButton(button, "song", button.dataset.favSong)
    );
  }
}

class ContextMenu {
  constructor() {
    this.el = null;
    this.init();
  }

  init() {
    document.addEventListener("click", () => this.hide());

    document.addEventListener(
      "scroll",
      (event) => {
        if (this.el && this.el.contains(event.target)) return;
        this.hide();
      },
      true
    );

    window.addEventListener("resize", () => this.hide());

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.hide();
    });
  }

  menu = {
    items: (data) => {
      let items = "";

      if (data.songId) {
        const song = window.uiManager?.state?.getSongById(data.songId);

        if (song) {
          const isFavorite = window.uiManager.favorites.isSong(data.songId);

          items += `
        <span class="dropdownHeader">Song Options</span>
        <div class="mb-ctx-divider"></div>
          <button class="mb-ctx-item" data-ctx="play-song" data-id="${data.songId}"><i class='faudsb fa-circle-play'></i> Play</button>
          <button class="mb-ctx-item" data-ctx="fav-song" data-id="${data.songId}"><i class="fa-solid fa-heart ${isFavorite ? "liked-icon" : "not-liked-icon"}"></i> ${isFavorite ? "Remove from Favorites" : "Add to Favorites"}</button>
          <button class="mb-ctx-item" data-ctx="add-playlist" data-id="${data.songId}"><i class='faudsb fa-album-collection-circle-plus'></i> Add to Playlist</button>
        `;
        }
      }

      if (data.albumId && data.artistId) {
        items += `
        <span class="dropdownHeader">Album Options</span>
        <div class="mb-ctx-divider"></div>
        <button class="mb-ctx-item" data-ctx="play-album" data-artist="${data.artistId}" data-album="${data.albumId}"><i class='faudsb fa-circle-play'></i> Play Album</button>
        <button class="mb-ctx-item" data-ctx="shuffle-album" data-artist="${data.artistId}" data-album="${data.albumId}"><i class='faudsb fa-shuffle'></i> Shuffle Album</button>
        <button class="mb-ctx-item" data-ctx="view-album" data-artist="${data.artistId}" data-album="${data.albumId}"><i class='faudsb fa-album-circle-user'></i> View Album</button>
      `;
      }

      if (data.artistId && !data.albumId) {
        items += `
        <span class="dropdownHeader">Artist Options</span>
        <div class="mb-ctx-divider"></div>
        <button class="mb-ctx-item" data-ctx="view-artist" data-artist="${data.artistId}"><i class='faudsb fa-square-user'></i> View Artist</button>
        <button class="mb-ctx-item" data-ctx="play-artist" data-artist="${data.artistId}"><i class='faudsb fa-circle-play'></i> Play Artist</button>
        <button class="mb-ctx-item" data-ctx="fav-artist" data-artist="${data.artistId}"><i class="fa-solid fa-heart not-liked-icon"></i> Favorite Artist</button>
      `;
      }

      if (data.playlistId) {
        items += `
        <span class="dropdownHeader">Playlist Options</span>
        <div class="mb-ctx-divider"></div>
        <button class="mb-ctx-item" data-ctx="play-playlist" data-playlist="${data.playlistId}"><i class='faudsb fa-circle-play'></i> Play Playlist</button>
        <button class="mb-ctx-item" data-ctx="shuffle-playlist" data-playlist="${data.playlistId}"><i class='faudsb fa-shuffle'></i> Shuffle Playlist</button>
        <button class="mb-ctx-item" data-ctx="edit-playlist" data-playlist="${data.playlistId}"><i class='faudsb fa-file-pen'></i> Edit Playlist</button>
      `;
      }

      return items;
    },

    position: (menu, x, y) => {
      const margin = 8;
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;

      let posX = x;
      let posY = y;

      if (posX + width > window.innerWidth - margin) posX = window.innerWidth - width - margin;
      if (posY + height > window.innerHeight - margin) posY = window.innerHeight - height - margin;
      if (posX < margin) posX = margin;
      if (posY < margin) posY = margin;

      menu.style.left = posX + "px";
      menu.style.top = posY + "px";
    },
  };

  show(x, y, data) {
    this.hide();

    const menu = document.createElement("div");
    menu.id = "mybeats-context-menu";
    menu.className = "mb-context-menu";

    const items = this.menu.items(data);
    if (!items) return;

    menu.innerHTML = items;
    document.body.appendChild(menu);
    this.el = menu;

    this.menu.position(menu, x, y);

    requestAnimationFrame(() => {
      if (this.el === menu) menu.classList.add("mb-context-menu-visible");
    });

    menu.querySelectorAll(".mb-ctx-item").forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.stopPropagation();

        const action = button.dataset.ctx;
        const id = button.dataset.id;
        const artistId = button.dataset.artist;
        const albumId = button.dataset.album;
        const playlistId = button.dataset.playlist;
        const state = window.uiManager?.state;

        switch (action) {
          case "play-song": {
            const song = state?.getSongById(id);
            if (song) window.uiManager.audioPlayer.playSong(song, null, true, "context");
            break;
          }
          case "fav-song": {
            const song = state?.getSongById(id);
            if (song) window.uiManager.favorites.toggleSong(song);
            break;
          }
          case "add-playlist": {
            const song = state?.getSongById(id);
            if (song) window.favoritesPlaylists?.addToPlaylistModal?.(song);
            break;
          }
          case "play-album": {
            const queue = await Utils.albumQueue(artistId, albumId);
            if (queue.length) window.uiManager.audioPlayer.playSong(queue[0], queue, true, "album");
            break;
          }
          case "shuffle-album": {
            const queue = await Utils.albumQueue(artistId, albumId);

            if (queue.length) {
              const shuffled = Utils.shuffle(queue);
              window.uiManager.audioPlayer.playSong(shuffled[0], shuffled, true, "album");
            }
            break;
          }
          case "view-album":
            window.uiManager.navigate("artist", artistId, albumId);
            break;
          case "view-artist":
            window.uiManager.navigate("artist", artistId);
            break;
          case "play-artist": {
            const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);

            if (artist?.albums?.length) {
              const queue = await Utils.albumQueue(artistId, artist.albums[0].id);
              if (queue.length) {
                window.uiManager.audioPlayer.playSong(queue[0], queue, true, "album");
              }
            }
            break;
          }
          case "fav-artist":
            window.favoritesPlaylists?.toggleArtist?.(artistId);
            break;
          case "play-playlist": {
            const queue = state?.buildPlaylistQueue(playlistId);
            if (queue?.length) {
              window.uiManager.audioPlayer.playSong(queue[0], queue, true, "playlist");
            }
            break;
          }
          case "shuffle-playlist": {
            const queue = state?.buildPlaylistQueue(playlistId);

            if (queue?.length) {
              const shuffled = Utils.shuffle(queue);
              window.uiManager.audioPlayer.playSong(shuffled[0], shuffled, true, "playlist");
            }
            break;
          }
          case "edit-playlist":
            window.uiManager.editPlaylist(playlistId);
            break;
        }

        this.hide();
      });
    });
  }

  hide() {
    if (!this.el) return;

    const element = this.el;
    this.el = null;

    element.classList.remove("mb-context-menu-visible");

    const done = () => element.remove();
    element.addEventListener("transitionend", done, { once: true });
    setTimeout(done, 250);
  }
}
