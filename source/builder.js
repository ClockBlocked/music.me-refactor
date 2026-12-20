/**
 * builder.js — UI composition and delegated event wiring
 * ---------------------------------------------------------------------------
 * Owns the rendered shell behaviour and page-agnostic interactions:
 *
 *   UIManager      Page lifecycle, transitions, settings, markup builders
 *   ContentEvents  Global delegated actions, row selection/playback, hydration
 *   OfflineCache   Service-worker cache status, badges and album toggles
 *   Search         Search overlay, scoring, grouped results and keyboard nav
 *   ContextMenu    Right-click / long-press menu with a per-open scope
 *   PlaylistForm   Shared create/edit form binding (inputs, tags, drag order)
 *
 * Lifetimes:
 *   UIManager / ContentEvents / Search / OfflineCache  application scope
 *   ContextMenu                                         per-open popup scope
 *   Pages                                               child scope of UIManager
 */

// ////////////////////////////////////////////////////////////////////////
// UIManager
// ////////////////////////////////////////////////////////////////////////
class UIManager {
  constructor(state, audioPlayer, favorites) {
    this.state = state;
    this.audioPlayer = audioPlayer;
    this.favorites = favorites;

    this.scope = AppEvents.scope("ui");
    this.pageScope = null;
    this.main = DOM.id(ElementIds.MAIN_CONTENT);
    this.renderToken = 0;
    this.transitionTimer = null;
    this.enterTimer = null;
    this.scrollFrame = null;
    this.pendingHistoryAction = "push";
    this.renderedPage = null;
    this.isBreadcrumbHidden = false;
    this.skipProgress = false;

    this.navigator = new AppNavigator(this);
    this.popups = window.popups || new PopupsManager({ ui: this });
    this.popups.ui = this;
    window.popups = this.popups;

    this.contentEvents = new ContentEvents(this);
    this.playerManager = new PlayerManager(this);
    this.search = new Search(this);

    this.homePage = new Home(this);
    this.libraryPage = new Library(this);
    this.favoritesPage = new Favorites(this);
    this.playlistsPage = new Playlists(this);
    this.editPlaylistPage = new EditPlaylist(this);
    this.createPlaylistPage = new CreatePlaylist(this);
    this.artistPage = new Artists(this);
    this.errorPage = new Error404(this);

    NProgress?.configure({ showSpinner: true, speed: 300, trickleSpeed: 600 });
    this.init();
  }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------
  init() {
    this.scope.listen(window, "popstate", () => this.navigator.onPopState());

    const toggle = DOM.id(ElementIds.BREADCRUMB_TOGGLE);
    if (toggle) this.scope.listen(toggle, "click", () => this.navigator.toggleBreadcrumb());

    const open = DOM.id(ElementIds.OPEN_SEARCH);
    if (open) this.scope.listen(open, "click", () => this.openSearch("chrome"));

    const close = DOM.id(ElementIds.CLOSE_SEARCH);
    if (close) this.scope.listen(close, "click", () => this.closeSearch("chrome"));

    const overlay = DOM.id(ElementIds.SEARCH_OVERLAY);
    if (overlay) {
      this.scope.listen(overlay, "click", (event) => {
        if (event.target === overlay) this.closeSearch("overlay");
      });
    }

    this.playerManager.renderMiniPlayer();
    this.navigator.syncFromUrl();
  }

  /** Navigate to a route with parameters (`artistId`, `albumId`, `id`, `tab`, `view`, ...). */
  navigate(page, params = {}) {
    if (!this.skipProgress) NProgress.start();
    this.skipProgress = false;
    return this.navigator.go(page, params || {});
  }

  handlePopState() {
    this.navigator.onPopState();
  }

  editPlaylist(playlistId) {
    const playlist = this.state.playlists.find((p) => String(p.id) === String(playlistId));
    if (!playlist) return false;
    this.state.editingPlaylistId = playlist.id;
    this.state.selectedPlaylistName = playlist.name;
    this.state.selectedPlaylistId = playlist.id;
    return this.navigator.go("editPlaylist", { id: playlist.id });
  }

  createPlaylist() {
    this.createPlaylistPage.reset();
    this.state.selectedPlaylistName = null;
    this.state.editingPlaylistId = null;
    return this.navigator.go("createPlaylist");
  }

  /** Topmost dismissible surface; returns true when something closed. */
  handleEscape() {
    if (window.contextMenu?.isOpen) {
      window.contextMenu.hide();
      return true;
    }
    if (this.popups?.dismissTop()) return true;
    if (this.state.isSearchOpen) {
      this.closeSearch("escape");
      return true;
    }
    if (this.state.isDrawerOpen) {
      this.closePlayerDrawer();
      return true;
    }
    const selected = this.main?.querySelector("[data-song-row].is-selected");
    if (selected) {
      selected.classList.remove("is-selected");
      return true;
    }
    return false;
  }

  // -----------------------------------------------------------------------
  // Page rendering
  // -----------------------------------------------------------------------
  /** Render the current route into #main-content. Newer calls cancel older ones. */
  render() {
    const main = this.main || DOM.id(ElementIds.MAIN_CONTENT);
    if (!main) return;
    this.main = main;
    const token = ++this.renderToken;
    this.scrollToTop();

    const reduceMotion = this.prefersReducedMotion();
    if (this.transitionTimer != null) {
      this.scope.clear(this.transitionTimer);
      this.transitionTimer = null;
    }
    if (this.enterTimer != null) {
      this.scope.clear(this.enterTimer);
      this.enterTimer = null;
    }

    main.classList.remove("page-enter", "page-enter-active");
    main.classList.add("page-leave");

    this.transitionTimer = this.scope.timeout(() => {
      this.transitionTimer = null;
      if (token !== this.renderToken) return;
      const previousPage = this.renderedPage;
      try {
        this.mountPage();
        main.classList.remove("page-leave");
        main.classList.add("page-enter");
        this.scope.frame(() => {
          if (token === this.renderToken) main.classList.add("page-enter-active");
        });
        this.enterTimer = this.scope.timeout(() => {
          this.enterTimer = null;
          if (token !== this.renderToken) return;
          main.classList.remove("page-enter", "page-enter-active");
        }, reduceMotion ? 0 : 520);

        Spinner.pruneDetached();
        if (NProgress.status !== null) NProgress.done();
        this.autoPlayDeepLink();

        const page = this.state.currentPage;
        const action = this.pendingHistoryAction;
        this.pendingHistoryAction = "push";
        this.renderedPage = page;
        AppEvents.emit(Events.PAGE_CHANGE, {
          page,
          previousPage,
          historyAction: action,
          path: window.location.pathname + window.location.search,
          artistId: this.state.artistId,
          albumId: this.state.selectedAlbumId,
          id: this.state.editingPlaylistId || this.state.selectedPlaylistId || null,
          tab: page === "favorites" ? this.state.favoritesTab : null,
        });
      } catch (error) {
        console.error("[UIManager] Page render error:", error);
        main.classList.remove("page-leave", "page-enter", "page-enter-active");
        if (NProgress.status !== null) NProgress.done();
      }
    }, reduceMotion ? 0 : 190);
  }

  /** Re-render the active page in place without a page transition or pagechange. */
  refreshPage() {
    this.renderToken += 1;
    if (this.transitionTimer != null) {
      this.scope.clear(this.transitionTimer);
      this.transitionTimer = null;
    }
    const main = this.main || DOM.id(ElementIds.MAIN_CONTENT);
    if (!main) return;
    main.classList.remove("page-leave", "page-enter", "page-enter-active");
    try {
      this.mountPage();
      Spinner.pruneDetached();
      this.renderedPage = this.state.currentPage;
    } catch (error) {
      console.error("[UIManager] Page refresh error:", error);
    }
  }

  /** Build and mount the active page inside a fresh page scope. */
  mountPage() {
    const page = this.state.currentPage;
    const pages = {
      home: this.homePage,
      library: this.libraryPage,
      favorites: this.favoritesPage,
      playlists: this.playlistsPage,
      editPlaylist: this.editPlaylistPage,
      createPlaylist: this.createPlaylistPage,
      artist: this.artistPage,
      404: this.errorPage,
    };
    const controller = pages[page] || this.errorPage;
    this.destroyPageScope();
    this.pageScope = this.scope.child(`page:${page}`);
    this.currentController = controller;
    this.main.innerHTML = controller.render();
    this.contentEvents.refresh(this.main);
    controller.mount?.(this.main, this.pageScope);
  }

  destroyPageScope() {
    if (this.pageScope) {
      this.pageScope.dispose();
      this.pageScope = null;
    }
    this.currentController = null;
  }

  prefersReducedMotion() {
    if (this.state.reduceMotion) return true;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  }

  // -----------------------------------------------------------------------
  // Deep links, scrolling and shortcuts
  // -----------------------------------------------------------------------
  /** Play `?song=...` once the album is available, then strip the parameter. */
  async autoPlayDeepLink() {
    const songId = this.state.pendingDeepLinkSong;
    if (!songId) return;
    this.state.pendingDeepLinkSong = null;

    const url = new URL(window.location.href);
    url.searchParams.delete("song");
    url.searchParams.delete("track");
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash);

    if (this.state.currentPage !== "artist") return;
    let song = this.state.getSongById(songId);
    if (!song && this.state.artistId && this.state.selectedAlbumId) {
      await window.MusicStore.loadAlbum(this.state.artistId, this.state.selectedAlbumId).catch(() => null);
      song = this.state.getSongById(songId);
    }
    if (!song) return;
    try {
      const queue = await Utils.albumQueue(song.artistId, song.albumId);
      const start = queue.find((item) => String(item.id) === String(songId)) || song;
      this.audioPlayer.playSong(start, queue.length ? queue : [song], true, "album");
    } catch (error) {
      console.warn("[UIManager] Deep-link playback failed:", error);
    }
  }

  scrollToTop() {
    const startY = window.scrollY;
    if (this.scrollFrame != null) {
      this.scope.cancelFrame(this.scrollFrame);
      this.scrollFrame = null;
    }
    if (startY <= 0) return;
    if (this.prefersReducedMotion()) {
      window.scrollTo(0, 0);
      return;
    }
    const start = performance.now();
    const duration = 400;
    const ease = (t) => 1 - Math.pow(1 - t, 4);
    const step = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      window.scrollTo(0, startY * (1 - ease(progress)));
      this.scrollFrame = progress < 1 ? this.scope.frame(step) : null;
    };
    this.scrollFrame = this.scope.frame(step);
  }

  /** Switch between the last-used dark and light themes. */
  toggleTheme() {
    Prefs.applyTheme(Prefs.nextToggle());
  }

  /** Settings modal with theme cards and playback preferences. */
  showSettingsModal() {
    const popups = this.popups;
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
      </button>`;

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
      </section>`;

    const modal = popups.modal({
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
    modal.scope.listen(content, "click", (event) => {
      const card = event.target instanceof Element ? event.target.closest("[data-theme-option]") : null;
      if (!card || !content.contains(card)) return;
      const next = card.dataset.themeOption;
      if (!next || !Prefs.isValidTheme(next)) return;
      Prefs.applyTheme(next);
      setActiveCard(card);
      popups.toast({ message: `Theme: ${Prefs.THEMES[next].label}` });
    });
    modal.scope.listen(content, "change", (event) => {
      const input = event.target;
      if (input instanceof HTMLInputElement && input.id === "pref-fade") {
        Prefs.set("fadeTransitions", input.checked);
        popups.toast({ message: input.checked ? "Fade transitions on" : "Fade transitions off" });
      } else if (input instanceof HTMLInputElement && input.id === "pref-radio") {
        Prefs.set("radioAutoplay", input.checked);
        popups.toast({ message: input.checked ? "Radio autoplay on" : "Radio autoplay off" });
      }
    });
    modal.scope.timeout(() => {
      content.querySelector(".popups-theme-card.active, .popups-theme-card, input, button")?.focus();
    }, 50);
  }

  /** Keyboard shortcut reference dialog. */
  showShortcutsHelp() {
    const groups = [
      ["Playback", [["Space / K", "Play or pause"], ["← / →", "Previous / next track"], ["Shift + ← / →", "Seek 10 seconds"], ["↑ / ↓", "Volume"], ["M", "Mute"], ["S", "Shuffle"], ["R", "Repeat"], ["L", "Favorite current song"], ["Q", "Queue"]]],
      ["Navigation", [["G then H", "Home"], ["G then L", "Library"], ["G then F", "Favorites"], ["G then P", "Playlists"], ["Ctrl / ⌘ + K", "Search"], ["Ctrl / ⌘ + N", "Open player"], ["?", "This help"], ["Esc", "Close top layer / deselect"]]],
      ["Rows", [["Double-click", "Play song"], ["Enter", "Play focused song"], ["Space", "Select focused row"]]],
    ];
    const content = document.createElement("div");
    content.className = "shortcuts-help";
    content.innerHTML = groups.map(([title, rows]) => `
      <section class="shortcuts-group">
        <h3 class="shortcuts-title">${title}</h3>
        ${rows.map(([keys, label]) => `<div class="shortcut-row"><span>${label}</span><span class="shortcut-keys">${keys.split(" / ").map((key) => `<kbd class="kbd">${key}</kbd>`).join("")}</span></div>`).join("")}
      </section>`).join("");
    this.popups.modal({ title: "Keyboard Shortcuts", size: "md", content, closable: true, autoClose: true });
  }

  // -----------------------------------------------------------------------
  // Delegated controls
  // -----------------------------------------------------------------------
  openSearch(source = "ui") { this.search.openSearch(source); }
  closeSearch(source = "ui") { this.search.closeSearch(source); }
  showArtistPopover(artistId, event) { return this.popups.showArtistPopover(artistId, event); }
  showSongMenu(songId, event) { return this.popups.showSongMenu(songId, event); }
  closePlayerDrawer() { this.playerManager.closeDrawer(); }
  openPlayerDrawer() { this.playerManager.openDrawer(); }
  updateMiniPlayer() { this.playerManager.renderMiniPlayer(); }
  updateFullPlayer() {
    if (document.getElementById(ElementIds.PLAYER_DRAWER)) this.playerManager.syncDrawer();
    else if (this.state.isDrawerOpen) this.playerManager.renderFullPlayer();
  }

  /** Font Awesome markup for the heart states. */
  likeStatus(type, isFavorite, isHovered, tempState) {
    if (tempState === "error" || tempState === "exclamation") return `<i class="fa-solid fa-heart-circle-exclamation error-icon"></i>`;
    if (tempState === "check" || tempState === "confirm") return `<i class="fa-solid fa-heart-circle-check confirm-icon"></i>`;
    if (isFavorite) return isHovered ? `<i class="fa-solid fa-heart-circle-minus hover-liked-icon"></i>` : `<i class="fa-solid fa-heart liked-icon"></i>`;
    return isHovered ? `<i class="fa-solid fa-heart-circle-plus hover-not-liked-icon"></i>` : `<i class="fa-solid fa-heart not-liked-icon"></i>`;
  }

  // -----------------------------------------------------------------------
  // Markup builders shared by routes
  // -----------------------------------------------------------------------
  scrollSection(title, cards) {
    return `<section data-area="scroll" class="section container"><h2 class="section-header">${title}</h2><div class="scroll-row">${cards.join("")}</div></section>`;
  }

  albumCard(artistId, artistName, albumId, albumName, coverUrl, index = 0) {
    const album = this.state.getAlbumById(albumId);
    const songCount = (album?.songs && album.songs.length) || album?.songCount || 0;
    return `
<div class="card animate-fadeInUp" style="--d: ${index * 50}ms" data-artist-id="${Utils.esc(artistId)}" data-album-id="${Utils.esc(albumId)}">
  <div class="imgBx"><img data-src="${Utils.esc(coverUrl || Config.DEFAULT_COVER)}" alt="${Utils.esc(albumName)}" class="lazy-img"></div>
  <div class="content">
    <div class="contentBx"><h3>${Utils.esc(albumName)}<br><span>${Utils.esc(artistName)} • ${songCount} song${songCount === 1 ? "" : "s"}</span></h3></div>
    <ul class="sci">
      <li style="--i:1"><a href="#" data-action="play-album" data-artist-id="${Utils.esc(artistId)}" data-album-id="${Utils.esc(albumId)}" title="Play" aria-label="Play ${Utils.esc(albumName)}">${Icons.player.play(16)}</a></li>
      <li style="--i:2"><a href="#" data-action="shuffle-album" data-artist-id="${Utils.esc(artistId)}" data-album-id="${Utils.esc(albumId)}" title="Shuffle" aria-label="Shuffle ${Utils.esc(albumName)}">${Icons.general.shuffle(16)}</a></li>
      <li style="--i:3"><a href="#" class="heart${this.favorites.isAlbum(albumId) ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="album" data-heart-id="${Utils.esc(albumId)}" title="Favorite" aria-label="Favorite album"></a></li>
      <li style="--i:4"><a href="#" data-action="add-album-to-playlist" data-artist-id="${Utils.esc(artistId)}" data-album-id="${Utils.esc(albumId)}" title="Add to playlist" aria-label="Add album to playlist">${Icons.general.playlistAdd(16)}</a></li>
    </ul>
  </div>
</div>`;
  }

  artistCard(artist, index = 0) {
    const albumCount = (artist.albums && artist.albums.length) || artist.albumCount || 0;
    const imageUrl = artist.imageUrl || Config.DEFAULT_COVER;
    return `
<div class="card animate-fadeInUp" style="--d: ${index * 60}ms" data-artist-id="${Utils.esc(artist.id)}">
  <div class="imgBx"><img data-src="${Utils.esc(imageUrl)}" alt="${Utils.esc(artist.artist)}" class="lazy-img"></div>
  <div class="content">
    <div class="contentBx"><h3>${Utils.esc(artist.artist)}<br><span>${Utils.esc(artist.genre || "Artist")} • ${albumCount} album${albumCount === 1 ? "" : "s"}</span></h3></div>
    <ul class="sci">
      <li style="--i:1"><a href="#" data-action="open-artist" data-artist-id="${Utils.esc(artist.id)}" title="View" aria-label="View ${Utils.esc(artist.artist)}">${Icons.general.eye(16)}</a></li>
      <li style="--i:2"><a href="#" data-action="play-artist" data-artist-id="${Utils.esc(artist.id)}" title="Play top" aria-label="Play ${Utils.esc(artist.artist)}">${Icons.player.play(16)}</a></li>
      <li style="--i:3"><a href="#" class="heart${this.favorites.isArtist(artist.id) ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="artist" data-heart-id="${Utils.esc(artist.id)}" title="Favorite" aria-label="Favorite artist"></a></li>
    </ul>
  </div>
</div>`;
  }

  recentCard(song, index = 0) {
    const fav = this.favorites.isSong(song.id);
    return `
      <div data-card="album" class="card animate-fadeInUp" style="--w: 140px; --d: ${index * 50}ms">
        <div class="art-wrap" data-song-row data-song-id="${Utils.esc(song.id)}" data-play-source="home" tabindex="0">
          <img data-src="${Utils.esc(song.coverUrl || Config.DEFAULT_COVER)}" alt="${Utils.esc(song.title)}" class="lazy-img">
          <button type="button" class="play-glyph" data-action="play-song" data-song-id="${Utils.esc(song.id)}" aria-label="Play ${Utils.esc(song.title)}">${Icons.player.play(16)}</button>
          <a href="#" class="heart${fav ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="song" data-heart-id="${Utils.esc(song.id)}" aria-label="Favorite ${Utils.esc(song.title)}"></a>
        </div>
        <div class="card-info"><p class="primary">${Utils.esc(song.title)}</p><p class="secondary">${Utils.esc(song.artist || "")}</p></div>
      </div>`;
  }

  songRow(song, index, showDuration = true) {
    const fav = this.favorites.isSong(song.id);
    const context = Utils.esc(JSON.stringify({ artistId: song.artistId || null, albumId: song.albumId || null }));
    return `
      <div class="song-row animate-fadeInUp" style="--d: ${index * 25}ms" data-song-row data-song-id="${Utils.esc(song.id)}" data-context='${context}' tabindex="0">
        <button type="button" class="playBtn" data-action="play-song" data-song-id="${Utils.esc(song.id)}" aria-label="Play ${Utils.esc(song.title)}">${Icons.player.play(16)}</button>
        <div class="main">
          <img data-src="${Utils.esc(song.coverUrl || Config.DEFAULT_COVER)}" class="cover lazy-img" alt="">
          <div class="info">
            <p class="title">${Utils.esc(song.title)}</p>
            <p class="sub">${this.artistNameTooltip(song.artistId, song.artist)} • <a href="#" class="album-link" data-action="open-album" data-artist-id="${Utils.esc(song.artistId)}" data-album-id="${Utils.esc(song.albumId)}">${Utils.esc(song.album || "")}</a></p>
          </div>
        </div>
        <button type="button" class="downloadBtn" data-action="download-song" data-song-id="${Utils.esc(song.id)}" data-song-title="${Utils.esc(song.title)}" data-song-thumbnail="${Utils.esc(song.coverUrl || "")}" title="Download" aria-label="Download ${Utils.esc(song.title)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
        ${showDuration ? `<span class="time">${Utils.esc(song.duration || "")}</span>` : ""}
        <button type="button" class="moreBtn" data-action="song-menu" data-song-id="${Utils.esc(song.id)}" aria-label="More options for ${Utils.esc(song.title)}">${Icons.general.moreVert(16)}</button>
        <a href="#" class="heart${fav ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="song" data-heart-id="${Utils.esc(song.id)}" aria-label="Favorite ${Utils.esc(song.title)}"></a>
      </div>`;
  }

  artistNameTooltip(artistId, displayText = null) {
    const artist = this.state.getArtistById(artistId);
    const text = displayText || artist?.artist || "Unknown";
    if (!artistId) return `<span class="text">${Utils.esc(text)}</span>`;
    return `
    <span class="tooltip-wrapper" tabindex="0">
      <span class="text">${Utils.esc(text)}
        <a href="#" class="popup" role="tooltip" data-action="open-artist" data-artist-id="${Utils.esc(artistId)}">View Artist</a>
      </span>
    </span>`;
  }
}

// ////////////////////////////////////////////////////////////////////////
// ContentEvents
// ////////////////////////////////////////////////////////////////////////
/**
 * Application-scoped delegated event layer. Owns the single click / dblclick /
 * keydown / contextmenu dispatchers, the global `data-action` registry, song
 * row selection and hydration of lazy images and hearts.
 */
class ContentEvents {
  constructor(ui) {
    this.ui = ui;
    this.popups = ui.popups;
    this.scope = ui.scope;
    this.main = DOM.id(ElementIds.MAIN_CONTENT);
    this.playGate = new Map();
    this.playSeq = 0;
    this.lazyStops = new Map();

    this.registerActions();
    this.bindDelegates();
    this.observe();
  }

  esc(text) { return Utils.esc(text); }

  // -----------------------------------------------------------------------
  // Global action registry
  // -----------------------------------------------------------------------
  registerActions() {
    Actions.register(this.scope, {
      "play-song": (event, el) => this.playFromControl(el),
      "play-album": (event, el) => this.playAlbum(el.dataset.artistId, el.dataset.albumId, false),
      "shuffle-album": (event, el) => this.playAlbum(el.dataset.artistId, el.dataset.albumId, true),
      "play-artist": (event, el) => this.playArtist(el.dataset.artistId),
      "open-artist": (event, el) => {
        if (!el.dataset.artistId) return;
        this.ui.navigate("artist", { artistId: el.dataset.artistId, albumId: el.dataset.albumId || null });
      },
      "open-album": (event, el) => {
        if (!el.dataset.artistId || !el.dataset.albumId) return;
        this.ui.navigate("artist", { artistId: el.dataset.artistId, albumId: el.dataset.albumId });
      },
      "add-album-to-queue": (event, el) => this.addAlbumToQueue(el.dataset.artistId, el.dataset.albumId),
      "add-album-to-playlist": (event, el) => this.addAlbumToPlaylist(el.dataset.artistId, el.dataset.albumId),
      "add-song-to-playlist": (event, el) => {
        const song = this.ui.state.getSongById(el.dataset.songId);
        if (song) window.favoritesPlaylists?.addToPlaylistModal(song);
      },
      "song-menu": (event, el) => {
        const songId = el.dataset.songId;
        if (songId) this.ui.showSongMenu(songId, event);
      },
      "play-playlist": (event, el) => this.playPlaylist(el.dataset.playlistId, false),
      "shuffle-playlist": (event, el) => this.playPlaylist(el.dataset.playlistId, true),
      "open-playlist": (event, el) => this.openPlaylist(el.dataset.playlistId),
      "edit-playlist": (event, el) => this.ui.editPlaylist(el.dataset.playlistId),
      "delete-playlist": (event, el) => window.favoritesPlaylists?.confirmDelete(el.dataset.playlistId),
      "share-playlist": (event, el) => this.sharePlaylist(el.dataset.playlistId),
      "share-album": (event, el) => this.shareAlbum(el),
      "offline-toggle": (event, el) => window.offlineCache?.toggleAlbum(el),
      "open-settings": () => this.ui.showSettingsModal(),
      "settings": () => this.ui.showSettingsModal(),
      "open-search": () => this.ui.openSearch("action"),
      "search-close": () => this.ui.closeSearch("action"),
      "open-drawer": () => this.ui.openPlayerDrawer(),
      "go-home": () => this.ui.navigate("home"),
      "go-back": () => window.history.back(),
      "create-playlist": () => this.ui.createPlaylist(),
      "new-playlist": () => window.favoritesPlaylists?.createNewPlaylist(),
      "open-playlists": () => this.ui.navigate("playlists"),
      "artist-popover": (event, el) => this.ui.showArtistPopover(el.dataset.artistId, event),
      "toggle-theme": () => this.ui.toggleTheme(),
    });
  }

  // -----------------------------------------------------------------------
  // Global listeners
  // -----------------------------------------------------------------------
  bindDelegates() {
    this.scope.listen(document, "click", (event) => this.onClick(event));
    this.scope.listen(document, "dblclick", (event) => this.onDoubleClick(event));
    this.scope.listen(document, "keydown", (event) => this.onKeyDown(event));
    this.scope.listen(document, "contextmenu", (event) => this.onContextMenu(event));

    if (this.main) {
      Gestures.doubleTap(this.scope, this.main, {
        selector: "[data-song-row][data-song-id]",
        ignore: Delegate.controls,
        delay: 320,
        tolerance: 28,
        onDoubleTap: (event, row) => this.playRow(row, "doubletap"),
      });

      Gestures.longPress(this.scope, this.main, {
        selector: "[data-song-row][data-song-id]",
        ignore: Delegate.controls,
        delay: 500,
        onPress: (event, row) => this.openRowMenu(row, event),
      });
    }
  }

  onClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const notifications = target.closest("[data-dash='notifications']");
    if (notifications) {
      event.preventDefault();
      this.popups.showNotificationPanel(notifications);
      return;
    }

    const control = target.closest(Delegate.controls);
    const row = Delegate.match(event, "[data-song-row][data-song-id]", this.main);
    const rowIsControl = control && row && control === row && !control.dataset.action;
    if (control && !rowIsControl) {
      const action = control.dataset.action;
      if (action) {
        if (control.matches("a[href]")) event.preventDefault();
        Actions.trigger(action, event, control);
      }
      return;
    }
    if (row) this.selectRow(row);
  }

  onDoubleClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !this.main?.contains(target)) return;
    const row = Delegate.match(event, "[data-song-row][data-song-id]", this.main);
    const control = Delegate.control(event, this.main);
    if (control && !(row && control === row && !control.dataset.action)) return;

    if (row) {
      event.preventDefault();
      this.playRow(row, "dblclick");
      return;
    }
    const cover = Delegate.match(event, "[data-album-cover][data-artist-id][data-album-id]", this.main);
    if (cover) this.playAlbum(cover.dataset.artistId, cover.dataset.albumId, false);
  }

  onKeyDown(event) {
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const control = target.closest(Delegate.controls);
    const row = target.closest("[data-song-row][data-song-id]");
    const rowIsControl = control && row && control === row && !control.dataset.action;
    if (control && !rowIsControl) {
      if (!control.dataset.action) return;
      if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(control.tagName)) return;
      if (control.getAttribute("role") === "slider" || control.getAttribute("role") === "textbox") return;
      if (control.getAttribute("aria-disabled") === "true" || control.disabled) return;
      event.preventDefault();
      Actions.trigger(control.dataset.action, event, control);
      return;
    }

    if (!row || !this.main?.contains(row)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      this.playRow(row, "keyboard");
    } else {
      event.preventDefault();
      this.selectRow(row);
    }
  }

  onContextMenu(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !this.main?.contains(target)) return;
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;

    const row = target.closest("[data-song-row][data-song-id]");
    if (row && this.main.contains(row)) {
      event.preventDefault();
      this.openRowMenu(row, event);
      return;
    }

    const album = target.closest("[data-artist-id][data-album-id]");
    if (album) {
      event.preventDefault();
      window.contextMenu?.show(event.clientX, event.clientY, {
        artistId: album.dataset.artistId,
        albumId: album.dataset.albumId,
      });
      return;
    }

    const playlist = target.closest("[data-playlist-id]");
    if (playlist) {
      event.preventDefault();
      window.contextMenu?.show(event.clientX, event.clientY, { playlistId: playlist.dataset.playlistId });
      return;
    }

    const artist = target.closest("[data-artist-id]");
    if (artist && !target.closest("a[href]")) {
      event.preventDefault();
      window.contextMenu?.show(event.clientX, event.clientY, { artistId: artist.dataset.artistId });
    }
  }

  selectRow(row) {
    if (!row || !row.isConnected) return;
    this.main?.querySelectorAll("[data-song-row].is-selected").forEach((el) => {
      if (el !== row) el.classList.remove("is-selected");
    });
    row.classList.add("is-selected");
  }

  // -----------------------------------------------------------------------
  // Playback resolution
  // -----------------------------------------------------------------------
  /** Context descriptor for a row or control, derived from its data attributes. */
  contextFor(element) {
    const row = element?.closest?.("[data-song-row][data-song-id]");
    const source = row || element;
    if (!source) return { key: "browse", source: "browse" };

    const data = source.dataset;
    if (data.context) {
      try {
        const parsed = JSON.parse(data.context);
        if (parsed?.artistId && parsed?.albumId) {
          return {
            key: `album:${parsed.artistId}:${parsed.albumId}`,
            source: "album",
            artistId: String(parsed.artistId),
            albumId: String(parsed.albumId),
          };
        }
      } catch (error) {
        console.warn("[ContentEvents] Invalid row context", error);
      }
    }
    if (data.playlistId) {
      return { key: `playlist:${data.playlistId}`, source: "playlist", playlistId: String(data.playlistId) };
    }
    if (data.artistId && data.albumId) {
      return {
        key: `album:${data.artistId}:${data.albumId}`,
        source: "album",
        artistId: String(data.artistId),
        albumId: String(data.albumId),
      };
    }
    if (data.playSource) return { key: `source:${data.playSource}`, source: data.playSource };
    return { key: `song:${data.songId || ""}`, source: "browse" };
  }

  playRow(row, origin = "dblclick") {
    if (!row || !row.isConnected) return Promise.resolve(false);
    const songId = row.dataset.songId;
    if (!songId) return Promise.resolve(false);
    return this.requestPlayback({ songId, context: this.contextFor(row), origin });
  }

  playFromControl(element) {
    const row = element.closest("[data-song-row][data-song-id]");
    const songId = element.dataset.songId || row?.dataset.songId || null;
    if (!songId) return Promise.resolve(false);
    return this.requestPlayback({
      songId,
      context: this.contextFor(row || element),
      origin: "button",
    });
  }

  requestPlayback({ songId, context, origin }) {
    const gated = origin === "dblclick" || origin === "doubletap" || origin === "keyboard";
    if (gated) {
      const now = performance.now();
      const key = `${songId}|${context.key}`;
      const last = this.playGate.get(key);
      if (last != null && now - last < 450) return Promise.resolve(false);
      this.playGate.set(key, now);
      if (this.playGate.size > 60) {
        for (const [entryKey, stamp] of this.playGate) {
          if (now - stamp > 1500) this.playGate.delete(entryKey);
        }
      }
    }
    return this.executePlayback(songId, context, origin);
  }

  async executePlayback(songId, context, origin) {
    const ui = this.ui;
    const state = ui.state;
    const audio = ui.audioPlayer;
    const token = ++this.playSeq;

    if (context.artistId && context.albumId) {
      try {
        await window.MusicStore.loadAlbum(context.artistId, context.albumId);
      } catch (error) {
        console.warn("[ContentEvents] Album load failed:", error);
      }
      if (token !== this.playSeq) return false;
      let queue = [];
      try {
        queue = await Utils.albumQueue(context.artistId, context.albumId);
      } catch (error) {
        console.warn("[ContentEvents] Album queue failed:", error);
      }
      if (token !== this.playSeq) return false;
      const album = window.MusicStore.albumCache.get(String(context.albumId));
      if (!queue.length && album?.songs?.length) {
        queue = album.songs.map((song) => state.getSongById(song.id) || song).filter((song) => song?.id);
      }
      const song = queue.find((item) => String(item.id) === String(songId))
        || state.getSongById(songId)
        || queue[0];
      if (!song) {
        state.showToast("Song unavailable", "warning");
        return false;
      }
      return audio.playSong(song, queue.length ? queue : null, true, "album");
    }

    if (context.playlistId) {
      const queue = state.buildPlaylistQueue(context.playlistId);
      if (!queue.length) {
        state.showToast("This playlist is empty", "warning");
        return false;
      }
      const song = queue.find((item) => String(item.id) === String(songId)) || queue[0];
      return audio.playSong(song, queue, true, "playlist");
    }

    const song = state.getSongById(songId);
    if (!song) {
      state.showToast("Song unavailable", "warning");
      return false;
    }
    return audio.playSong(song, null, true, context.source || origin || "browse");
  }

  async playAlbum(artistId, albumId, shuffle = false) {
    if (!artistId || !albumId) return false;
    const state = this.ui.state;
    try {
      await window.MusicStore.loadAlbum(artistId, albumId);
    } catch (error) {
      console.warn("[ContentEvents] Album load failed:", error);
      state.showToast("Could not load this album", "warning");
      return false;
    }
    let queue = [];
    try {
      queue = await Utils.albumQueue(artistId, albumId);
    } catch (error) {
      console.warn("[ContentEvents] Album queue failed:", error);
    }
    const album = window.MusicStore.albumCache.get(String(albumId));
    if (!queue.length && album?.songs?.length) {
      queue = album.songs.map((song) => state.getSongById(song.id) || song).filter((song) => song?.id);
    }
    if (!queue.length) {
      state.showToast("This album has no playable songs", "warning");
      return false;
    }
    const list = shuffle ? Utils.shuffle(queue) : queue;
    return this.ui.audioPlayer.playSong(list[0], list, true, "album");
  }

  async playArtist(artistId) {
    if (!artistId) return false;
    const state = this.ui.state;
    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (!artist) {
      state.showToast("Could not load this artist", "warning");
      return false;
    }
    const album = (artist.albums || [])[0];
    if (!album) {
      state.showToast("This artist has no albums yet", "warning");
      return false;
    }
    return this.playAlbum(artistId, album.id, false);
  }

  async addAlbumToQueue(artistId, albumId) {
    if (!artistId || !albumId) return false;
    const state = this.ui.state;
    try {
      const album = await window.MusicStore.loadAlbum(artistId, albumId);
      const songs = (album.songs || [])
        .map((song) => state.getSongById(song.id) || window.MusicStore.songCache.get(String(song.id)) || song)
        .filter((song) => song?.id);
      if (!songs.length) {
        state.showToast("This album has no playable songs", "warning");
        return false;
      }
      state.queue.push(...songs);
      AppEvents.emit(Events.QUEUE_CHANGE, {
        action: "add",
        source: "album",
        added: songs.length,
        queue: state.queue,
        index: state.queueIndex,
      });
      state.showToast(`Added ${songs.length} song${songs.length === 1 ? "" : "s"} to queue`);
      return true;
    } catch (error) {
      console.warn("[ContentEvents] Could not add album to queue:", error);
      state.showToast("Could not add this album to the queue", "warning");
      return false;
    }
  }

  async addAlbumToPlaylist(artistId, albumId) {
    if (!artistId || !albumId) return false;
    const state = this.ui.state;
    try {
      const album = await window.MusicStore.loadAlbum(artistId, albumId);
      const first = (album.songs || [])[0];
      const song = first ? state.getSongById(first.id) || first : null;
      if (!song) {
        state.showToast("This album has no songs to add", "warning");
        return false;
      }
      window.favoritesPlaylists?.addToPlaylistModal(song);
      return true;
    } catch (error) {
      console.warn("[ContentEvents] Could not load album:", error);
      state.showToast("Could not load this album", "warning");
      return false;
    }
  }

  playPlaylist(playlistId, shuffle = false) {
    if (!playlistId) return false;
    const state = this.ui.state;
    const queue = state.buildPlaylistQueue(playlistId);
    if (!queue.length) {
      state.showToast("This playlist is empty", "warning");
      return false;
    }
    const list = shuffle ? Utils.shuffle(queue) : queue;
    return this.ui.audioPlayer.playSong(list[0], list, true, "playlist");
  }

  openPlaylist(playlistId) {
    if (!playlistId) return;
    const playlist = window.favoritesPlaylists?.getPlaylist(playlistId);
    if (!playlist) return;
    this.ui.state.selectedPlaylistId = playlist.id;
    this.ui.state.selectedPlaylistName = playlist.name;
    this.ui.navigate("playlists");
  }

  // -----------------------------------------------------------------------
  // Sharing
  // -----------------------------------------------------------------------
  async shareAlbum(element) {
    const artistId = element.dataset.artistId;
    const albumId = element.dataset.albumId;
    const album = this.ui.state.getAlbumById(albumId);
    const title = element.dataset.albumTitle || album?.title || album?.album || "Album";
    const url = artistId && albumId
      ? `${window.location.origin}${Routes.artist(artistId, albumId)}`
      : window.location.href;
    return this.share({ title, text: `Listen to ${title} on MyBeats Music.`, url }, "Link copied!");
  }

  async sharePlaylist(playlistId) {
    const playlist = window.favoritesPlaylists?.getPlaylist(playlistId);
    if (!playlist) return false;
    const url = `${window.location.origin}/playlist/${encodeURIComponent(playlist.id)}/`;
    return this.share({ title: playlist.name, text: `Listen to ${playlist.name} on MyBeats Music.`, url }, "Playlist link copied!");
  }

  async share(meta, copiedMessage) {
    try {
      if (navigator.share) {
        await navigator.share(meta);
        return true;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(meta.url);
      } else {
        const area = document.createElement("textarea");
        area.value = meta.url;
        area.style.cssText = "position:fixed;opacity:0;pointer-events:none;";
        document.body.appendChild(area);
        area.select();
        try {
          if (!document.execCommand("copy")) throw new Error("Copy command failed");
        } finally {
          area.remove();
        }
      }
      this.ui.state.showToast(copiedMessage);
      return true;
    } catch (error) {
      if (error?.name === "AbortError") return false;
      console.warn("[ContentEvents] Share failed:", error);
      this.ui.state.showToast("Could not share this link", "warning");
      return false;
    }
  }

  // -----------------------------------------------------------------------
  // Context menus
  // -----------------------------------------------------------------------
  openRowMenu(row, point) {
    if (!row) return;
    const context = this.contextFor(row);
    window.contextMenu?.show(point.clientX, point.clientY, {
      songId: row.dataset.songId,
      artistId: context.artistId || row.dataset.artistId || null,
      albumId: context.albumId || row.dataset.albumId || null,
      playlistId: row.dataset.playlistId || null,
    });
  }

  // -----------------------------------------------------------------------
  // Hydration: lazy images and hearts for static + dynamic content
  // -----------------------------------------------------------------------
  observe() {
    if (!this.main) return;
    this.scope.mutate(this.main, { childList: true, subtree: true }, (records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element) this.hydrate(node);
        }
        for (const node of record.removedNodes) {
          if (node instanceof Element) this.pruneLazy(node);
        }
      }
    });
  }

  refresh(root = null) {
    const target = root instanceof Element ? root : this.main;
    if (!target) return;
    this.hydrate(target);
  }

  hydrate(node) {
    if (!(node instanceof Element)) return;
    if (node.matches("img[data-src]")) this.observeImage(node);
    node.querySelectorAll?.("img[data-src]").forEach((img) => this.observeImage(img));
    window.heartManager?.refresh(node);
  }

  pruneLazy(root) {
    if (!(root instanceof Element)) return;
    if (root.matches("img[data-src]")) this.stopLazy(root);
    root.querySelectorAll?.("img[data-src]").forEach((img) => this.stopLazy(img));
    for (const [img, stop] of this.lazyStops) {
      if (!img.isConnected) {
        stop();
        this.lazyStops.delete(img);
      }
    }
  }

  stopLazy(img) {
    const stop = this.lazyStops.get(img);
    if (stop) {
      stop();
      this.lazyStops.delete(img);
    }
  }

  observeImage(img) {
    if (img.dataset.lazyState) return;
    img.dataset.lazyState = "pending";
    const load = () => {
      if (img.dataset.lazyState === "loaded" || !img.isConnected) return;
      img.dataset.lazyState = "loaded";
      const src = img.dataset.src;
      if (!src) return;
      img.removeAttribute("data-src");
      this.scope.listen(img, "error", () => {
        img.classList.add("img-error");
        img.src = Config.DEFAULT_COVER;
      }, { once: true });
      img.src = src;
    };
    if (!("IntersectionObserver" in window)) {
      this.lazyStops.delete(img);
      load();
      return;
    }
    const stop = ObserverHub.intersect.observe(this.scope, img, (entry) => {
      if (!entry.isIntersecting) return;
      stop();
      this.lazyStops.delete(img);
      load();
    }, { rootMargin: "240px 0px", threshold: 0.01 });
    this.lazyStops.set(img, stop);
  }
}

// ////////////////////////////////////////////////////////////////////////
// OfflineCache
// ////////////////////////////////////////////////////////////////////////
/** Service-worker cache status, row badges and album offline toggles. */
class OfflineCache {
  constructor(state) {
    this.state = state;
    this.scope = AppEvents.scope("offline-cache");
    this.cachedUrls = new Set();
    this.busyAlbums = new Set();
    this.badgeTask = this.scope.batcher(() => {
      this.badgeRows();
      this.syncToggles();
    });
    this.init();
  }

  normalizeUrl(song) {
    const path = song?.downloadPath || song?.source;
    if (!path) return "";
    try { return new URL(path, window.location.origin).href; }
    catch { return path; }
  }

  isCached(song) {
    const absolute = this.normalizeUrl(song);
    if (!absolute) return false;
    return this.cachedUrls.has(absolute) || this.cachedUrls.has(song?.downloadPath) || this.cachedUrls.has(song?.source);
  }

  init() {
    if (!("serviceWorker" in navigator)) return;
    this.scope.listen(navigator.serviceWorker, "message", (event) => {
      const data = event.data;
      if (!data || !data.type) return;
      if (data.type === "CACHE_STATUS_RESULT") {
        this.cachedUrls = new Set(data.songs?.urls || []);
        this.badgeTask();
      } else if (data.type === "SONG_CACHED" && data.url) {
        this.cachedUrls.add(data.url);
        this.badgeTask();
        this.state.showToast("Song available offline");
      } else if (data.type === "SONG_REMOVED" && data.url) {
        this.cachedUrls.delete(data.url);
        this.badgeTask();
      }
    });
    this.scope.on(Events.PWA_READY, () => this.queryStatus());
    this.scope.add(() => this.cachedUrls.clear());
    this.queryStatus();
  }

  queryStatus() {
    const send = () => {
      if (navigator.serviceWorker?.controller) {
        navigator.serviceWorker.controller.postMessage({ type: "GET_CACHE_STATUS" });
      }
    };
    if (navigator.serviceWorker?.controller) send();
    else if (navigator.serviceWorker?.ready) navigator.serviceWorker.ready.then(send).catch(() => {});
  }

  cacheSong(song) {
    if (!song?.downloadPath) {
      this.state.showToast("This song has no offline file", "warning");
      return;
    }
    if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) {
      this.state.showToast("Offline caching unavailable", "warning");
      return;
    }
    if (this.isCached(song)) {
      this.state.showToast("Already available offline");
      return;
    }
    navigator.serviceWorker.controller.postMessage({ type: "CACHE_SONG", url: this.normalizeUrl(song) });
    this.state.showToast("Caching song for offline…");
  }

  removeSong(song) {
    if (!song?.downloadPath) return;
    const absolute = this.normalizeUrl(song);
    this.cachedUrls.delete(absolute);
    this.cachedUrls.delete(song.downloadPath);
    this.cachedUrls.delete(song.source);
    this.deleteFromCacheDb(absolute);
    this.deleteFromCacheDb(song.downloadPath);
    this.deleteFromCacheDb(song.source);
    if (navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "REMOVE_CACHED_SONG", url: absolute });
    }
    this.badgeTask();
    this.state.showToast("Offline copy removed");
  }

  deleteFromCacheDb(url) {
    if (!url) return;
    try {
      const request = indexedDB.open("mybeats-cache", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("songs")) db.createObjectStore("songs");
      };
      request.onsuccess = () => {
        const db = request.result;
        try {
          if (!db.objectStoreNames.contains("songs")) { db.close(); return; }
          const tx = db.transaction("songs", "readwrite");
          tx.objectStore("songs").delete(url);
          tx.oncomplete = () => db.close();
          tx.onerror = () => db.close();
        } catch { db.close(); }
      };
      request.onerror = () => {};
    } catch (error) {
      console.warn("[offline] IndexedDB cleanup failed:", error);
    }
  }

  albumSongs(albumId) {
    const record = window.MusicStore?.albumCache?.get(String(albumId));
    if (!record || record._discographyOnly || !record.songs?.length) return null;
    return record.songs
      .map((song) => this.state.getSongById(song.id) || song)
      .filter((song) => song && (song.downloadPath || song.source));
  }

  setToggle(button, state) {
    if (!button) return;
    const label = button.querySelector(".hub-btn-txt");
    const active = state === "all";
    button.classList.toggle("is-cached-locally", active);
    button.style.borderColor = active ? "rgba(var(--colorPurple), 0.8)" : "";
    if (!label) return;
    if (state === "all") label.textContent = "Saved Offline ✓";
    else if (state === "busy") label.textContent = "Working…";
    else if (typeof state === "object" && state.partial) label.textContent = `Listen Offline (${state.cached}/${state.total} saved)`;
    else label.textContent = "Listen Offline";
  }

  syncToggle(button) {
    if (!button) return;
    if (this.busyAlbums.has(String(button.dataset.albumId))) {
      this.setToggle(button, "busy");
      return;
    }
    const songs = this.albumSongs(button.dataset.albumId);
    if (!songs || !songs.length) {
      this.setToggle(button, "none");
      return;
    }
    const cached = songs.filter((song) => this.isCached(song)).length;
    if (cached === songs.length) this.setToggle(button, "all");
    else if (cached > 0) this.setToggle(button, { partial: true, cached, total: songs.length });
    else this.setToggle(button, "none");
  }

  syncToggles() {
    document.querySelectorAll(`#${ElementIds.OFFLINE_TOGGLE}`).forEach((button) => this.syncToggle(button));
  }

  /** Cache every song of an album, or remove every cached song. */
  async toggleAlbum(button) {
    if (!button) return;
    const albumId = button.dataset.albumId;
    if (!albumId || this.busyAlbums.has(String(albumId))) return;
    if (!("serviceWorker" in navigator)) {
      this.state.showToast("Offline caching unavailable on this device", "warning");
      return;
    }
    let songs = this.albumSongs(albumId);
    if (!songs) {
      const record = window.MusicStore?.albumCache?.get(String(albumId));
      if (!record?.artistId) {
        this.state.showToast("Album is not loaded yet", "warning");
        return;
      }
      this.busyAlbums.add(String(albumId));
      this.setToggle(button, "busy");
      button.disabled = true;
      try {
        await window.MusicStore.loadAlbum(record.artistId, albumId);
        songs = this.albumSongs(albumId) || [];
      } catch (error) {
        console.warn("[offline] album load failed:", error);
        this.state.showToast("Could not load album for offline saving", "warning");
        return;
      } finally {
        this.busyAlbums.delete(String(albumId));
        button.disabled = false;
      }
    }
    if (!songs.length) {
      this.state.showToast("Nothing to cache for this album", "warning");
      return;
    }
    const allCached = songs.every((song) => this.isCached(song));
    if (allCached) songs.forEach((song) => this.removeSong(song));
    else songs.forEach((song) => { if (!this.isCached(song)) this.cacheSong(song); });
    this.syncToggle(button);
  }

  badgeRows() {
    document.querySelectorAll("#main-content [data-song-id]").forEach((row) => {
      const song = this.state.getSongById(row.dataset.songId);
      if (!song) return;
      const has = this.isCached(song);
      const existing = row.querySelector(".offline-badge");
      if (has && !existing) {
        const badge = document.createElement("span");
        badge.className = "offline-badge";
        badge.title = "Available offline";
        badge.innerHTML = Icons.general.checkBadge(12);
        const host = row.querySelector(".time") || row;
        host.appendChild(badge);
      } else if (!has && existing) {
        existing.remove();
      }
    });
  }
}

// ////////////////////////////////////////////////////////////////////////
// Search
// ////////////////////////////////////////////////////////////////////////
/** Top-bar search overlay: scoring, grouped results and keyboard navigation. */
class Search {
  constructor(ui) {
    this.ui = ui;
    this.scope = AppEvents.scope("search");
    this.activeIndex = -1;
    this.lastQueue = null;
    this.requestSeq = 0;
    this.pendingSeq = 0;
    this.pendingQuery = "";
    this.allSongsPromise = null;
    this.resultsEl = null;

    const input = DOM.id(ElementIds.SEARCH_INPUT);
    this.input = input;
    if (input) {
      this.runQuery = this.scope.debounce(() => this.updateDropdown(), 160);
      this.scope.listen(input, "input", () => {
        if (!this.ui.state.isSearchOpen) return;
        this.ui.state.searchQuery = input.value;
        this.runQuery();
      });
      this.scope.listen(input, "keydown", (event) => this.onInputKey(event));
    }
    this.ensureResults();
  }

  // -----------------------------------------------------------------------
  // Overlay lifecycle
  // -----------------------------------------------------------------------
  openSearch(source = "ui") {
    const state = this.ui.state;
    if (state.isSearchOpen) {
      DOM.id(ElementIds.SEARCH_INPUT)?.focus();
      return;
    }
    state.isSearchOpen = true;
    state.searchQuery = "";
    this.requestSeq += 1;
    this.pendingSeq = 0;
    this.pendingQuery = "";
    this.runQuery?.cancel();
    document.querySelector(".breadcrumb-wrapper")?.classList.add("search-active");

    const bar = DOM.id(ElementIds.SEARCH_BAR);
    if (bar) {
      bar.classList.remove("hidden");
      bar.style.opacity = "0";
      this.scope.frame(() => { bar.style.opacity = "1"; });
    }
    if (this.input) this.input.value = "";
    this.resetResults();
    this.scope.timeout(() => {
      if (!state.isSearchOpen) return;
      if (window.innerWidth > 768) this.input?.focus();
    }, 150);
    AppEvents.emit(Events.SEARCH_OPEN, { source, query: "" });
  }

  closeSearch(source = "ui") {
    const state = this.ui.state;
    if (!state.isSearchOpen) return;
    state.isSearchOpen = false;
    state.searchQuery = "";
    this.runQuery?.cancel();
    this.requestSeq += 1;
    this.pendingSeq = 0;
    this.pendingQuery = "";
    document.querySelector(".breadcrumb-wrapper")?.classList.remove("search-active");

    const bar = DOM.id(ElementIds.SEARCH_BAR);
    if (bar) {
      bar.style.opacity = "0";
      this.scope.timeout(() => {
        if (this.ui.state.isSearchOpen) return;
        bar.classList.add("hidden");
        bar.style.opacity = "";
      }, 300);
    }
    if (this.input) {
      this.input.value = "";
      this.input.blur();
    }
    this.resetResults();
    AppEvents.emit(Events.SEARCH_CLOSE, { source });
  }

  ensureResults() {
    let el = DOM.id(ElementIds.SEARCH_RESULTS);
    if (!el) {
      el = document.createElement("div");
      el.id = ElementIds.SEARCH_RESULTS;
      const host = document.querySelector(`#${ElementIds.SEARCH_BAR} .panel`) || DOM.id(ElementIds.SEARCH_BAR);
      host?.appendChild(el);
    }
    if (!el) return null;
    if (this.resultsEl !== el) {
      this.resultsEl = el;
      this.scope.listen(el, "click", (event) => this.onResultClick(event));
      this.scope.listen(el, "dblclick", (event) => this.onResultDoubleClick(event));
    }
    return el;
  }

  resetResults() {
    const el = this.resultsEl || DOM.id(ElementIds.SEARCH_RESULTS);
    if (el) {
      el.className = "results hidden";
      el.innerHTML = "";
    }
    this.activeIndex = -1;
    this.lastQueue = null;
  }

  // -----------------------------------------------------------------------
  // Querying
  // -----------------------------------------------------------------------
  async updateDropdown() {
    const state = this.ui.state;
    if (!state.isSearchOpen) return;
    const el = this.ensureResults();
    if (!el) return;
    const query = (state.searchQuery || "").trim();

    if (this.pendingSeq && this.pendingSeq === this.requestSeq && this.pendingQuery !== query) {
      AppEvents.emit(Events.SEARCH_COMPLETE, {
        query: this.pendingQuery,
        requestId: this.pendingSeq,
        cancelled: true,
        results: null,
        total: 0,
      });
    }
    const seq = ++this.requestSeq;
    this.pendingSeq = seq;
    this.pendingQuery = query;

    if (!query) {
      this.pendingSeq = 0;
      this.pendingQuery = "";
      this.resetResults();
      return;
    }

    el.className = "srResults";
    el.innerHTML = `<div class="srEmpty"><span class="srEmptyIcon">${Icons.general.search(26)}</span><p class="srEmptyTitle">Searching…</p></div>`;

    if (!this.allSongsPromise) {
      this.allSongsPromise = Promise.resolve(window.MusicStore.loadAllSongs()).catch((error) => {
        this.allSongsPromise = null;
        console.warn("[search] could not load the library:", error);
      });
    }
    const started = performance.now();
    await this.allSongsPromise;

    if (seq !== this.requestSeq || this.pendingSeq !== seq || !state.isSearchOpen) return;
    const currentQuery = (state.searchQuery || "").trim();
    if (!currentQuery) {
      this.pendingSeq = 0;
      this.pendingQuery = "";
      this.resetResults();
      return;
    }

    const hits = this.collectHits(currentQuery);
    this.lastQueue = this.buildQueue(hits);
    el.innerHTML = this.renderDropdown(currentQuery, hits);
    el.className = "srResults";
    this.activeIndex = -1;
    this.pendingSeq = 0;
    this.pendingQuery = "";
    window.heartManager?.refresh(el);
    this.ui.contentEvents?.refresh(el);

    const total = hits.songs.length + hits.albums.length + hits.artists.length + hits.playlists.length + (hits.top ? 1 : 0);
    AppEvents.emit(Events.SEARCH_COMPLETE, {
      query: currentQuery,
      requestId: seq,
      cancelled: false,
      results: {
        top: hits.top?.kind || null,
        songs: hits.songs.length,
        albums: hits.albums.length,
        artists: hits.artists.length,
        playlists: hits.playlists.length,
      },
      total,
      duration: Math.round(performance.now() - started),
    });
  }

  buildQueue(hits) {
    const songs = [];
    if (hits.top?.kind === "song") songs.push(hits.top.ref);
    for (const hit of hits.songs) songs.push(hit.ref);
    const seen = new Set();
    return songs.filter((song) => {
      const id = String(song.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  collectHits(query) {
    const state = this.ui.state;
    const lower = query.toLowerCase();
    const score = (text) => {
      const value = (text || "").toLowerCase();
      if (!value || !lower) return 0;
      if (value === lower) return 3;
      if (value.startsWith(lower)) return 2;
      return value.includes(lower) ? 1 : 0;
    };

    const songHits = Array.from(window.MusicStore.songCache.values())
      .map((song) => ({
        kind: "song",
        ref: song,
        sc: Math.max(score(song.title), score(song.artist) * 0.65, score(song.album) * 0.65),
      }))
      .filter((hit) => hit.sc > 0)
      .sort((a, b) => b.sc - a.sc);

    const artistRecords = (window.MusicStore.index || []).map((entry) => {
      const full = window.MusicStore.artists[String(entry.id)];
      return full || { id: entry.id, artist: entry.artist, genre: entry.genre, imageUrl: "", albums: [] };
    });
    const artistHits = artistRecords
      .map((artist) => ({ kind: "artist", ref: artist, sc: score(artist.artist) * 1.25 }))
      .filter((hit) => hit.sc > 0)
      .sort((a, b) => b.sc - a.sc);

    const albumHits = [];
    for (const album of window.MusicStore.albumCache.values()) {
      const sc = score(album.album || album.title) * 1.15;
      if (sc > 0) {
        albumHits.push({
          kind: "album",
          ref: {
            artistId: album.artistId,
            albumId: album.id,
            artistName: album.artistName,
            albumName: album.album || album.title,
            coverUrl: album.coverUrl,
            year: album.year || "",
            songCount: album.songCount || album.songs?.length || 0,
          },
          sc,
        });
      }
    }
    albumHits.sort((a, b) => b.sc - a.sc);

    const playlistHits = (state.playlists || [])
      .map((playlist) => ({ kind: "playlist", ref: playlist, sc: score(playlist.name) * 1.1 }))
      .filter((hit) => hit.sc > 0)
      .sort((a, b) => b.sc - a.sc);

    const top = [artistHits[0], songHits[0], albumHits[0], playlistHits[0]]
      .filter(Boolean)
      .sort((a, b) => b.sc - a.sc)[0] || null;
    const without = (list) => list.filter((hit) => !top || hit.ref !== top.ref);

    return {
      top,
      songs: (top?.kind === "song" ? without(songHits) : songHits).slice(0, 5),
      artists: (top?.kind === "artist" ? without(artistHits) : artistHits).slice(0, 6),
      albums: (top?.kind === "album" ? without(albumHits) : albumHits).slice(0, 6),
      playlists: (top?.kind === "playlist" ? without(playlistHits) : playlistHits).slice(0, 3),
    };
  }

  escapeText(text) { return Utils.esc(text == null ? "" : String(text)); }

  highlightText(text, query) {
    const escaped = this.escapeText(text);
    const needle = this.escapeText(query.trim());
    if (!needle) return escaped;
    const rx = new RegExp("(" + needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig");
    return escaped.replace(rx, '<mark class="sr-hl">$1</mark>');
  }

  // -----------------------------------------------------------------------
  // Rendering
  // -----------------------------------------------------------------------
  renderHero(top, query) {
    let art = "";
    let title = "";
    let sub = "";
    let attrs = "";
    let playBtn = "";

    if (top.kind === "song") {
      const song = top.ref;
      attrs = `data-sr-song="${this.escapeText(song.id)}"`;
      art = `<img src="${this.escapeText(song.coverUrl || Config.DEFAULT_COVER)}" alt="" loading="lazy">`;
      title = this.highlightText(song.title, query);
      sub = `Song · ${this.highlightText(song.artist || "", query)}${song.album ? ` · ${this.highlightText(song.album, query)}` : ""}`;
      playBtn = `<button type="button" class="srHeroPlay" data-sr-play data-sr-song="${this.escapeText(song.id)}" aria-label="Play ${this.escapeText(song.title)}">${Icons.player.play(16)}</button>`;
    } else if (top.kind === "artist") {
      const artist = top.ref;
      const albumCount = artist.albums ? artist.albums.length : 0;
      attrs = `data-sr-artist="${this.escapeText(artist.id)}"`;
      art = `<img src="${this.escapeText(artist.imageUrl || Config.DEFAULT_COVER)}" alt="" loading="lazy">`;
      title = this.highlightText(artist.artist, query);
      sub = `Artist${artist.genre ? ` · ${this.highlightText(artist.genre, query)}` : ""} · ${albumCount} album${albumCount === 1 ? "" : "s"}`;
      playBtn = `<button type="button" class="srHeroPlay" data-sr-play data-sr-artist="${this.escapeText(artist.id)}" aria-label="Play ${this.escapeText(artist.artist)}">${Icons.player.play(16)}</button>`;
    } else if (top.kind === "album") {
      const album = top.ref;
      attrs = `data-sr-album="${this.escapeText(album.albumId)}" data-artist-id="${this.escapeText(album.artistId)}"`;
      art = `<img src="${this.escapeText(album.coverUrl || Config.DEFAULT_COVER)}" alt="" loading="lazy">`;
      title = this.highlightText(album.albumName, query);
      sub = `Album${album.year ? ` · ${this.escapeText(album.year)}` : ""} · ${this.highlightText(album.artistName || "", query)} · ${album.songCount} song${album.songCount === 1 ? "" : "s"}`;
      playBtn = `<button type="button" class="srHeroPlay" data-sr-play data-sr-album="${this.escapeText(album.albumId)}" data-artist-id="${this.escapeText(album.artistId)}" aria-label="Play ${this.escapeText(album.albumName)}">${Icons.player.play(16)}</button>`;
    } else {
      const playlist = top.ref;
      attrs = `data-sr-playlist="${this.escapeText(playlist.id)}"`;
      art = `<span class="srHeroArtFallback">${Icons.general.playlist(30)}</span>`;
      title = this.highlightText(playlist.name, query);
      sub = `Playlist · ${playlist.songs.length} song${playlist.songs.length === 1 ? "" : "s"}`;
      playBtn = `<button type="button" class="srHeroPlay" data-sr-play data-sr-playlist="${this.escapeText(playlist.id)}" aria-label="Open ${this.escapeText(playlist.name)}">${Icons.player.play(16)}</button>`;
    }

    return `
      <div class="srHero" data-sr-item ${attrs} role="button" tabindex="-1">
        <span class="srHeroArt${top.kind === "artist" ? " round" : ""}">
          ${art}${playBtn}
        </span>
        <span class="srHeroBody">
          <span class="srHeroBadge">${Icons.general.sparkles(12)} Top result</span>
          <span class="srHeroTitle">${title}</span>
          <span class="srHeroSub">${sub}</span>
        </span>
      </div>`;
  }

  songRow(song, index, query) {
    const fav = this.ui.favorites.isSong(song.id);
    return `
      <div class="srRow" data-sr-item data-sr-song="${this.escapeText(song.id)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srRowNum">${index + 1}</span>
        <span class="srRowArt"><img src="${this.escapeText(song.coverUrl || Config.DEFAULT_COVER)}" alt="" loading="lazy"><span class="srRowPlay">${Icons.player.play(11)}</span></span>
        <span class="srRowText"><span class="srRowTitle">${this.highlightText(song.title, query)}</span><span class="srRowSub">${this.highlightText(song.artist || "", query)}${song.album ? ` · ${this.highlightText(song.album, query)}` : ""}</span></span>
        <button type="button" class="srIconBtn srRowPlayBtn" data-sr-play data-sr-song="${this.escapeText(song.id)}" aria-label="Play ${this.escapeText(song.title)}">${Icons.player.play(13)}</button>
        <button type="button" class="srIconBtn heart${fav ? ` ${StateClasses.FAVORITED} ${StateClasses.IS_FAVORITE}` : ""}" data-heart-type="song" data-heart-id="${this.escapeText(song.id)}" aria-label="Favorite ${this.escapeText(song.title)}"></button>
        <button type="button" class="srIconBtn" data-action="song-menu" data-song-id="${this.escapeText(song.id)}" aria-label="More options for ${this.escapeText(song.title)}">${Icons.general.moreVert(15)}</button>
        <span class="srRowTime">${this.escapeText(song.duration || "")}</span>
      </div>`;
  }

  albumCard(album, index, query) {
    return `
      <div class="srCard" data-sr-item data-sr-album="${this.escapeText(album.albumId)}" data-artist-id="${this.escapeText(album.artistId)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srCardArt"><img src="${this.escapeText(album.coverUrl || Config.DEFAULT_COVER)}" alt="" loading="lazy"><button type="button" class="srCardPlay" data-sr-play data-sr-album="${this.escapeText(album.albumId)}" data-artist-id="${this.escapeText(album.artistId)}" aria-label="Play ${this.escapeText(album.albumName)}">${Icons.player.play(13)}</button></span>
        <span class="srCardTitle">${this.highlightText(album.albumName, query)}</span>
        <span class="srCardSub">${album.year ? `${this.escapeText(album.year)} · ` : ""}${this.highlightText(album.artistName || "", query)}</span>
      </div>`;
  }

  artistCard(artist, index, query) {
    const albumCount = artist.albums ? artist.albums.length : 0;
    return `
      <div class="srCard srCardArtist" data-sr-item data-sr-artist="${this.escapeText(artist.id)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srCardArt round"><img src="${this.escapeText(artist.imageUrl || Config.DEFAULT_COVER)}" alt="" loading="lazy"></span>
        <span class="srCardTitle">${this.highlightText(artist.artist, query)}</span>
        <span class="srCardSub">Artist · ${albumCount} album${albumCount === 1 ? "" : "s"}</span>
      </div>`;
  }

  playlistRow(playlist, index, query) {
    return `
      <div class="srRow" data-sr-item data-sr-playlist="${this.escapeText(playlist.id)}" role="button" tabindex="-1" style="--sr-i:${index}">
        <span class="srRowArt srRowArtPl">${Icons.general.playlist(20)}</span>
        <span class="srRowText"><span class="srRowTitle">${this.highlightText(playlist.name, query)}</span><span class="srRowSub">Playlist · ${playlist.songs.length} song${playlist.songs.length === 1 ? "" : "s"}</span></span>
        <span class="srRowGo">${Icons.general.arrowRight(15)}</span>
      </div>`;
  }

  renderDropdown(query, hits) {
    if (!hits) hits = this.collectHits(query);
    const { top, songs, albums, artists, playlists } = hits;

    if (!top && !songs.length && !artists.length && !albums.length && !playlists.length) {
      return `
        <div class="srEmpty">
          <span class="srEmptyIcon">${Icons.general.search(26)}</span>
          <p class="srEmptyTitle">No results for &ldquo;${this.escapeText(query)}&rdquo;</p>
          <p class="srEmptySub">Check the spelling, or try a different song, artist, album or playlist.</p>
        </div>`;
    }

    const section = (label, inner) => `<section class="srSection"><h4 class="srLabel">${label}</h4>${inner}</section>`;
    let html = "";
    if (top) html += this.renderHero(top, query);
    if (songs.length) html += section("Songs", `<div class="srRows">${songs.map((hit, i) => this.songRow(hit.ref, i, query)).join("")}</div>`);
    if (albums.length) html += section("Albums", `<div class="srCards">${albums.map((hit, i) => this.albumCard(hit.ref, i, query)).join("")}</div>`);
    if (artists.length) html += section("Artists", `<div class="srCards">${artists.map((hit, i) => this.artistCard(hit.ref, i, query)).join("")}</div>`);
    if (playlists.length) html += section("Playlists", `<div class="srRows">${playlists.map((hit, i) => this.playlistRow(hit.ref, i, query)).join("")}</div>`);
    html += `
      <div class="srFoot">
        <span><kbd>&#8593;</kbd><kbd>&#8595;</kbd> navigate</span>
        <span><kbd>&#8629;</kbd> open</span>
        <span><kbd>esc</kbd> close</span>
      </div>`;
    return html;
  }

  // -----------------------------------------------------------------------
  // Interaction
  // -----------------------------------------------------------------------
  onResultClick(event) {
    const el = this.resultsEl;
    const target = event.target instanceof Element ? event.target : null;
    if (!el || !target) return;

    const play = target.closest("[data-sr-play]");
    if (play && el.contains(play)) {
      event.preventDefault();
      event.stopPropagation();
      this.activateItem(play, true);
      return;
    }
    const item = target.closest("[data-sr-item]");
    if (!item || !el.contains(item)) return;
    const control = target.closest(Delegate.controls);
    if (control && control !== item && item.contains(control)) return;

    if (item.dataset.srSong) {
      this.selectItem(el, item);
      return;
    }
    event.preventDefault();
    this.activateItem(item, false);
  }

  onResultDoubleClick(event) {
    const el = this.resultsEl;
    const target = event.target instanceof Element ? event.target : null;
    if (!el || !target) return;
    const item = target.closest("[data-sr-item][data-sr-song]");
    if (!item || !el.contains(item)) return;
    const control = target.closest(Delegate.controls);
    if (control && control !== item && item.contains(control)) return;
    event.preventDefault();
    this.activateItem(item, true);
  }

  selectItem(container, item) {
    const items = [...container.querySelectorAll("[data-sr-item]")];
    this.activeIndex = items.indexOf(item);
    items.forEach((entry, index) => entry.classList.toggle("sr-active", index === this.activeIndex));
  }

  onInputKey(event) {
    if (!this.ui.state.isSearchOpen) return;
    const el = this.resultsEl;
    if (!el) return;
    const items = [...el.querySelectorAll("[data-sr-item]")];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!items.length) return;
      event.preventDefault();
      this.activeIndex = event.key === "ArrowDown"
        ? (this.activeIndex + 1) % items.length
        : (this.activeIndex - 1 + items.length) % items.length;
      items.forEach((entry, index) => entry.classList.toggle("sr-active", index === this.activeIndex));
      items[this.activeIndex]?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter") {
      if (!items.length) return;
      event.preventDefault();
      this.activateItem(items[this.activeIndex] || items[0], false);
    }
  }

  async activateItem(el, forcePlay = false) {
    if (!el) return;
    const data = el.dataset;
    const ui = this.ui;

    if (data.srSong) {
      const song = ui.state.getSongById(data.srSong);
      if (song) {
        ui.audioPlayer.playSong(song, this.lastQueue?.length ? this.lastQueue : null, true, "search");
      }
      this.closeSearch("selection");
      return;
    }
    if (data.srAlbum) {
      if (forcePlay) {
        const artistId = data.artistId || el.dataset.artistId;
        await ui.contentEvents.playAlbum(artistId, data.srAlbum, false);
      } else {
        ui.navigate("artist", { artistId: data.artistId || el.dataset.artistId, albumId: data.srAlbum });
      }
      this.closeSearch("selection");
      return;
    }
    if (data.srArtist) {
      if (forcePlay) {
        await ui.contentEvents.playArtist(data.srArtist);
      } else {
        ui.navigate("artist", { artistId: data.srArtist });
      }
      this.closeSearch("selection");
      return;
    }
    if (data.srPlaylist) {
      const playlist = window.favoritesPlaylists?.getPlaylist(data.srPlaylist);
      if (forcePlay) {
        ui.contentEvents.playPlaylist(data.srPlaylist, false);
      } else if (playlist) {
        ui.state.selectedPlaylistId = playlist.id;
        ui.state.selectedPlaylistName = playlist.name;
        ui.navigate("playlists");
      }
      this.closeSearch("selection");
    }
  }
}

// ////////////////////////////////////////////////////////////////////////
// ContextMenu
// ////////////////////////////////////////////////////////////////////////
/** Right-click / long-press menu with one scope per open menu. */
class ContextMenu {
  constructor() {
    this.el = null;
    this.scope = null;
    this.hideScope = null;
  }

  get isOpen() {
    return this.el !== null;
  }

  show(x, y, data) {
    this.hide();
    const items = this.build(data || {});
    if (!items) return;

    const menu = document.createElement("div");
    menu.id = "mybeats-context-menu";
    menu.className = "mb-context-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = items;
    document.body.appendChild(menu);
    this.el = menu;

    const scope = AppEvents.scope("context-menu");
    this.scope = scope;

    this.position(menu, x, y);
    scope.frame(() => {
      if (this.el === menu) menu.classList.add("mb-context-menu-visible");
    });

    scope.listen(menu, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest(".mb-ctx-item") : null;
      if (!button || !menu.contains(button)) return;
      event.preventDefault();
      event.stopPropagation();
      this.activate(button);
    });

    Gestures.outside(scope, menu, () => this.hide());
    scope.listen(document, "scroll", (event) => {
      if (event.target instanceof Node && menu.contains(event.target)) return;
      this.hide();
    }, { capture: true, passive: true });
    scope.listen(window, "resize", () => this.hide(), { passive: true });
  }

  build(data) {
    const state = window.uiManager?.state;
    let items = "";

    if (data.songId) {
      const song = state?.getSongById(data.songId);
      if (song) {
        const isFav = window.favoritesPlaylists?.isSong(data.songId);
        items += `
          <span class="dropdownHeader">Song Options</span>
          <div class="mb-ctx-divider"></div>
          <button type="button" class="mb-ctx-item" data-ctx="play-song" data-id="${Utils.esc(data.songId)}"><i class="faudsb fa-circle-play"></i> Play</button>
          <button type="button" class="mb-ctx-item" data-ctx="fav-song" data-id="${Utils.esc(data.songId)}"><i class="fa-solid fa-heart ${isFav ? "liked-icon" : "not-liked-icon"}"></i> ${isFav ? "Remove from Favorites" : "Add to Favorites"}</button>
          <button type="button" class="mb-ctx-item" data-ctx="add-playlist" data-id="${Utils.esc(data.songId)}"><i class="faudsb fa-album-collection-circle-plus"></i> Add to Playlist</button>`;
      }
    }
    if (data.albumId && data.artistId) {
      items += `
        <span class="dropdownHeader">Album Options</span>
        <div class="mb-ctx-divider"></div>
        <button type="button" class="mb-ctx-item" data-ctx="play-album" data-artist="${Utils.esc(data.artistId)}" data-album="${Utils.esc(data.albumId)}"><i class="faudsb fa-circle-play"></i> Play Album</button>
        <button type="button" class="mb-ctx-item" data-ctx="shuffle-album" data-artist="${Utils.esc(data.artistId)}" data-album="${Utils.esc(data.albumId)}"><i class="faudsb fa-shuffle"></i> Shuffle Album</button>
        <button type="button" class="mb-ctx-item" data-ctx="view-album" data-artist="${Utils.esc(data.artistId)}" data-album="${Utils.esc(data.albumId)}"><i class="faudsb fa-album-circle-user"></i> View Album</button>`;
    }
    if (data.artistId && !data.albumId) {
      items += `
        <span class="dropdownHeader">Artist Options</span>
        <div class="mb-ctx-divider"></div>
        <button type="button" class="mb-ctx-item" data-ctx="view-artist" data-artist="${Utils.esc(data.artistId)}"><i class="faudsb fa-square-user"></i> View Artist</button>
        <button type="button" class="mb-ctx-item" data-ctx="play-artist" data-artist="${Utils.esc(data.artistId)}"><i class="faudsb fa-circle-play"></i> Play Artist</button>
        <button type="button" class="mb-ctx-item" data-ctx="fav-artist" data-artist="${Utils.esc(data.artistId)}"><i class="fa-solid fa-heart not-liked-icon"></i> Favorite Artist</button>`;
    }
    if (data.playlistId) {
      items += `
        <span class="dropdownHeader">Playlist Options</span>
        <div class="mb-ctx-divider"></div>
        <button type="button" class="mb-ctx-item" data-ctx="play-playlist" data-playlist="${Utils.esc(data.playlistId)}"><i class="faudsb fa-circle-play"></i> Play Playlist</button>
        <button type="button" class="mb-ctx-item" data-ctx="shuffle-playlist" data-playlist="${Utils.esc(data.playlistId)}"><i class="faudsb fa-shuffle"></i> Shuffle Playlist</button>
        <button type="button" class="mb-ctx-item" data-ctx="edit-playlist" data-playlist="${Utils.esc(data.playlistId)}"><i class="faudsb fa-file-pen"></i> Edit Playlist</button>
        <button type="button" class="mb-ctx-item" data-ctx="share-playlist" data-playlist="${Utils.esc(data.playlistId)}"><i class="faudsb fa-share-nodes"></i> Share Playlist</button>`;
    }
    return items;
  }

  activate(button) {
    const action = button.dataset.ctx;
    const id = button.dataset.id;
    const artistId = button.dataset.artist;
    const albumId = button.dataset.album;
    const playlistId = button.dataset.playlist;
    const ui = window.uiManager;
    const state = ui?.state;
    this.hide();
    if (!ui || !state) return;

    switch (action) {
      case "play-song": {
        const song = state.getSongById(id);
        if (song) ui.audioPlayer.playSong(song, null, true, "context");
        break;
      }
      case "fav-song": {
        const song = state.getSongById(id);
        if (song) window.favoritesPlaylists?.toggleSong(song);
        break;
      }
      case "add-playlist": {
        const song = state.getSongById(id);
        if (song) window.favoritesPlaylists?.addToPlaylistModal(song);
        break;
      }
      case "play-album": ui.contentEvents?.playAlbum(artistId, albumId, false); break;
      case "shuffle-album": ui.contentEvents?.playAlbum(artistId, albumId, true); break;
      case "view-album": ui.navigate("artist", { artistId, albumId }); break;
      case "view-artist": ui.navigate("artist", { artistId }); break;
      case "play-artist": ui.contentEvents?.playArtist(artistId); break;
      case "fav-artist": window.favoritesPlaylists?.toggleArtist(artistId); break;
      case "play-playlist": ui.contentEvents?.playPlaylist(playlistId, false); break;
      case "shuffle-playlist": ui.contentEvents?.playPlaylist(playlistId, true); break;
      case "edit-playlist": ui.editPlaylist(playlistId); break;
      case "share-playlist": ui.contentEvents?.sharePlaylist(playlistId); break;
      default: break;
    }
  }

  position(menu, x, y) {
    const margin = 8;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    let posX = x;
    let posY = y;
    if (posX + width > window.innerWidth - margin) posX = window.innerWidth - width - margin;
    if (posY + height > window.innerHeight - margin) posY = window.innerHeight - height - margin;
    if (posX < margin) posX = margin;
    if (posY < margin) posY = margin;
    menu.style.left = `${posX}px`;
    menu.style.top = `${posY}px`;
  }

  hide() {
    if (this.hideScope) {
      this.hideScope.dispose();
      this.hideScope = null;
    }
    if (this.scope) {
      this.scope.dispose();
      this.scope = null;
    }
    const el = this.el;
    if (!el) return;
    this.el = null;
    el.classList.remove("mb-context-menu-visible");

    const hideScope = AppEvents.scope("context-menu-hide");
    this.hideScope = hideScope;
    const done = () => {
      el.remove();
      if (this.hideScope === hideScope) this.hideScope = null;
      hideScope.dispose();
    };
    hideScope.listen(el, "transitionend", done, { once: true });
    hideScope.timeout(done, 250);
  }
}

// ////////////////////////////////////////////////////////////////////////
// PlaylistForm
// ////////////////////////////////////////////////////////////////////////
/**
 * Shared binding for the create and edit playlist editors. Handles live
 * fields, tag chips, drag ordering, removal and the dirty-navigation guard.
 */
class PlaylistForm {
  static bind({ ui, root, scope, playlist, mode, renderRows }) {
    const isCreate = mode === "create";
    const state = ui.state;
    const store = window.favoritesPlaylists;
    const popups = window.popups;
    const id = isCreate ? null : playlist.id;
    const pageRoot = root;
    const selector = (name) => pageRoot.querySelector(name);
    const nameInput = selector(isCreate ? "#create-pl-name" : "#edit-pl-name");
    const descInput = selector(isCreate ? "#create-pl-desc" : "#edit-pl-desc");
    const tagWrap = selector(isCreate ? "#create-pl-tags" : "#edit-pl-tags");
    const list = selector(isCreate ? "#create-playlist-songs" : "#edit-playlist-songs");
    const stats = selector(".edit-playlist-stats");
    const tagInput = tagWrap?.querySelector(".edit-playlist-tag-input") || null;
    const doneButton = selector(isCreate ? '[data-action="playlist-create"]' : '[data-action="playlist-done"]');

    const snapshot = () => JSON.stringify({
      name: playlist.name,
      description: playlist.description || "",
      tags: playlist.tags || [],
      songs: playlist.songs || [],
    });
    const initial = snapshot();
    const isDirty = () => isCreate && state.draftPlaylist === playlist && snapshot() !== initial;
    let confirmOpen = false;
    let dragIndex = null;

    const tracks = () => (playlist.songs || [])
      .map((songId) => state.getSongById(songId))
      .filter(Boolean);

    const statsText = () => {
      const songs = tracks();
      const total = songs.reduce((sum, song) => {
        const parts = String(song.duration || "").split(":");
        if (parts.length === 2) return sum + parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
        return sum;
      }, 0);
      return `${(playlist.songs || []).length} song${(playlist.songs || []).length === 1 ? "" : "s"} • ${Utils.fmtTime(total)}`;
    };

    const updateDone = () => {
      if (!doneButton || !isCreate) return;
      doneButton.disabled = !(nameInput?.value.trim());
    };

    const refreshList = () => {
      if (list && renderRows) list.innerHTML = renderRows(playlist);
      if (stats) stats.textContent = statsText();
      updateDone();
    };

    const tagChips = () => (playlist.tags || []).map((tag) => `
      <span class="edit-playlist-tag" data-tag="${Utils.esc(tag)}">${Utils.esc(tag)}
        <button type="button" class="edit-playlist-tag-remove" data-tag="${Utils.esc(tag)}" aria-label="Remove tag ${Utils.esc(tag)}">×</button>
      </span>`).join("");

    const renderTags = () => {
      if (!tagWrap) return;
      tagWrap.querySelectorAll(".edit-playlist-tag").forEach((node) => node.remove());
      if (tagInput) tagInput.insertAdjacentHTML("beforebegin", tagChips());
      else tagWrap.insertAdjacentHTML("afterbegin", tagChips());
    };

    const saveTags = (next) => {
      if (isCreate) playlist.tags = next;
      else {
        store.updateTags(id, next);
        playlist.tags = next;
      }
      renderTags();
    };

    const addTags = (raw) => {
      const values = String(raw || "").split(/[,;]/).map((value) => value.trim()).filter(Boolean);
      if (!values.length) return false;
      const next = Array.isArray(playlist.tags) ? [...playlist.tags] : [];
      let changed = false;
      for (const value of values) {
        if (next.length >= 8) break;
        if (!next.includes(value)) {
          next.push(value);
          changed = true;
        }
      }
      if (changed) saveTags(next);
      return changed;
    };

    const removeTag = (tag) => saveTags((playlist.tags || []).filter((entry) => entry !== tag));

    const removeAt = (index) => {
      if (!Number.isInteger(index) || index < 0 || index >= (playlist.songs || []).length) return;
      const songId = playlist.songs[index];
      if (isCreate) {
        const next = [...playlist.songs];
        next.splice(index, 1);
        playlist.songs = next;
        refreshList();
        return;
      }
      if (state.getSongById(songId)) {
        store.removeSongFromPlaylist(id, songId);
      } else {
        const next = [...playlist.songs];
        next.splice(index, 1);
        store.reorderSongs(id, next);
      }
      refreshList();
    };

    const move = (from, to) => {
      if (from == null || to == null || from === to) return;
      const songs = playlist.songs || [];
      if (to < 0 || to >= songs.length || from < 0 || from >= songs.length) return;
      const next = [...songs];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      if (isCreate) playlist.songs = next;
      else store.reorderSongs(id, next);
      refreshList();
    };

    const clearDrag = () => {
      list?.querySelectorAll(".dragging, .drag-over").forEach((row) => {
        row.classList.remove("dragging", "drag-over");
      });
      dragIndex = null;
    };

    if (nameInput) {
      scope.listen(nameInput, "input", () => {
        playlist.name = nameInput.value;
        updateDone();
      });
      scope.listen(nameInput, "change", () => {
        if (isCreate) {
          playlist.name = nameInput.value;
          return;
        }
        const clean = nameInput.value.trim();
        if (!clean) {
          nameInput.value = playlist.name;
          return;
        }
        store.renamePlaylist(id, clean);
        playlist.name = clean;
        nameInput.value = clean;
      });
    }

    if (descInput) {
      scope.listen(descInput, "input", () => { playlist.description = descInput.value; });
      scope.listen(descInput, "change", () => {
        if (isCreate) {
          playlist.description = descInput.value;
          return;
        }
        store.updateDesc(id, descInput.value);
      });
    }

    if (tagInput) {
      scope.listen(tagInput, "keydown", (event) => {
        if (event.key !== "Enter" && event.key !== ",") return;
        event.preventDefault();
        if (addTags(tagInput.value)) tagInput.value = "";
      });
    }

    if (tagWrap) {
      scope.listen(tagWrap, "click", (event) => {
        const button = event.target instanceof Element ? event.target.closest(".edit-playlist-tag-remove") : null;
        if (!button || !tagWrap.contains(button)) return;
        removeTag(button.dataset.tag);
      });
    }

    if (list) {
      scope.listen(list, "dragstart", (event) => {
        const row = event.target instanceof Element ? event.target.closest(".edit-playlist-song-row[draggable='true']") : null;
        if (!row || !list.contains(row)) return;
        dragIndex = Number(row.dataset.index);
        row.classList.add("dragging");
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          try { event.dataTransfer.setData("text/plain", String(dragIndex)); } catch { /* ignore */ }
        }
      });
      scope.listen(list, "dragend", () => clearDrag());
      scope.listen(list, "dragover", (event) => {
        const row = event.target instanceof Element ? event.target.closest(".edit-playlist-song-row") : null;
        if (!row || !list.contains(row)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        list.querySelectorAll(".drag-over").forEach((node) => {
          if (node !== row) node.classList.remove("drag-over");
        });
        row.classList.add("drag-over");
      });
      scope.listen(list, "dragleave", (event) => {
        if (event.target instanceof Element && !list.contains(event.relatedTarget)) {
          list.querySelectorAll(".drag-over").forEach((node) => node.classList.remove("drag-over"));
        }
      });
      scope.listen(list, "drop", (event) => {
        const row = event.target instanceof Element ? event.target.closest(".edit-playlist-song-row") : null;
        if (!row || !list.contains(row)) return;
        event.preventDefault();
        const to = Number(row.dataset.index);
        const from = dragIndex;
        clearDrag();
        if (Number.isInteger(from) && Number.isInteger(to)) move(from, to);
      });
    }

    Actions.register(scope, {
      "playlist-back": () => ui.navigate("playlists"),
      "playlist-add-songs": () => ui.navigate("library"),
      "playlist-shuffle": () => {
        const songs = tracks();
        if (!songs.length) {
          state.showToast("This playlist has no songs yet", "warning");
          return;
        }
        if (isCreate) {
          const list = Utils.shuffle(songs);
          ui.audioPlayer.playSong(list[0], list, true, "playlist");
        } else {
          ui.contentEvents?.playPlaylist(id, true);
        }
      },
      "playlist-create": () => {
        if (!isCreate) return;
        const clean = (nameInput?.value || "").trim();
        if (!clean) {
          state.showToast("Please enter a playlist name", "warning");
          nameInput?.focus();
          return;
        }
        state.draftPlaylist = null;
        store.createPlaylist({
          name: clean,
          description: descInput?.value.trim() || "",
          tags: Array.isArray(playlist.tags) ? [...playlist.tags] : [],
          songs: Array.isArray(playlist.songs) ? [...playlist.songs] : [],
        });
        ui.navigator.go("playlists", { force: true });
      },
      "playlist-done": () => {
        if (isCreate) return;
        nameInput?.blur();
        descInput?.blur();
        ui.navigate("playlists");
      },
      "playlist-delete": () => {
        if (!isCreate) store.confirmDelete(id);
      },
      "remove-song": (event, element) => removeAt(Number(element.dataset.index)),
    });

    if (isCreate) {
      scope.on(Events.PAGE_BEFORE_CHANGE, (event) => {
        if (!isDirty() || event.detail?.options?.force === true) return;
        event.preventDefault();
        if (confirmOpen) return;
        confirmOpen = true;
        const target = { page: event.detail.to || "playlists", options: event.detail.options || {} };
        popups.dialog({
          title: "Discard new playlist?",
          message: "Your unsaved playlist will be lost.",
          confirmLabel: "Discard",
          cancelLabel: "Keep editing",
          dangerous: true,
          onConfirm: () => {
            confirmOpen = false;
            state.draftPlaylist = null;
            ui.navigator.go(target.page, { ...target.options, force: true });
          },
          onCancel: () => { confirmOpen = false; },
        });
      });
    }

    updateDone();
  }
}
