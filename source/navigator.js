/**
 * navigator.js — Loading indicators and client-side routing
 * ---------------------------------------------------------------------------
 * Contents:
 *   Spinner       Reusable loading overlay for areas, pages and fullscreen
 *   AppNavigator  History-based router: builds URLs, renders pages, and keeps
 *                 the document title, nav state and breadcrumbs in sync
 *
 * All shared literals (routes, event names, element ids) come from map.js.
 */

// ////////////////////////////////////////////////////////////////////////
// Spinner
// ////////////////////////////////////////////////////////////////////////

/**
 * A dependency-free loading overlay.
 *
 * Types:
 *   area        Absolute overlay inside a container element
 *   page        Overlay covering the main content's parent
 *   fullscreen  Fixed overlay covering the viewport
 */
class Spinner {
  /** Default visual and timing options. */
  static defaults = {
    type: "area",
    container: null,
    label: "",
    blur: 14,
    dim: 0.55,
    size: 38,
    accent: "",
    delay: 0,
    minDuration: 0,
    autoHideAfter: 0,
    zIndex: 9999999,
  };

  static registry = new Set();
  static _stylesInjected = false;

  /** Inject the spinner stylesheet once per document. */
  static injectStyles() {
    if (Spinner._stylesInjected || DOM.id(ElementIds.SPINNER_STYLES)) {
      Spinner._stylesInjected = true;
      return;
    }
    const style = document.createElement("style");
    style.id = "mb-spinner-styles";
    style.textContent = `
.mb-spinner-static { position: relative !important; }
.mb-spinner-overlay {
  position: absolute; inset: 0; display: block; border-radius: inherit;
  opacity: 0; visibility: hidden; pointer-events: none;
  z-index: var(--mb-spinner-z, 20);
  transition: opacity .3s ease, visibility 0s linear .3s;
}
.mb-spinner-overlay[data-visible="true"] {
  opacity: 1; visibility: visible; pointer-events: auto;
  cursor: progress; transition: opacity .3s ease, visibility 0s;
}
.mb-spinner-overlay[data-mb-spinner="fullscreen"] { position: fixed; z-index: 9999; }
.mb-spinner-scrim {
  position: absolute; inset: 0; border-radius: inherit;
  background: rgba(10,11,15, var(--mb-spinner-dim, .55));
  -webkit-backdrop-filter: blur(var(--mb-spinner-blur, 14px)) saturate(120%);
  backdrop-filter: blur(var(--mb-spinner-blur, 14px)) saturate(120%);
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .mb-spinner-scrim { background: rgba(10,11,15, calc(var(--mb-spinner-dim, .55) + .35)); }
}
.mb-spinner-box {
  position: sticky; top: 50vh; transform: translateY(-50%);
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  width: fit-content; margin: 0 auto; padding: 4px; pointer-events: none;
}
.mb-spinner-ring {
  width: var(--mb-spinner-size, 38px); height: var(--mb-spinner-size, 38px);
  border-radius: 50%; border: 3px solid rgba(255,255,255,.16);
  border-top-color: var(--mb-spinner-accent, var(--accent, #1db954));
  animation: mb-spinner-rotate .85s linear infinite;
}
.mb-spinner-label {
  font-size: .85rem; letter-spacing: .02em; opacity: .85;
  color: inherit; text-align: center; white-space: nowrap;
}
@keyframes mb-spinner-rotate { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) {
  .mb-spinner-overlay { transition: none; }
  .mb-spinner-ring { animation-duration: 1.8s; }
}
    `;
    document.head.appendChild(style);
    Spinner._stylesInjected = true;
  }

  /** @param {object} [options] Overrides for Spinner.defaults. */
  constructor(options = {}) {
    const o = { ...Spinner.defaults, ...options };
    this.type = o.type;
    this.container = o.container;
    this.label = o.label;
    this.blur = o.blur;
    this.dim = o.dim;
    this.size = o.size;
    this.accent = o.accent;
    this.delay = o.delay;
    this.minDuration = o.minDuration;
    this.autoHideAfter = o.autoHideAfter;
    this.zIndex = o.zIndex;

    this.el = null;
    this.host = null;
    this.visible = false;
    this._showTimer = null;
    this._hideTimer = null;
    this._autoTimer = null;
    this._shownAt = 0;
    this._forcedFullscreen = false;
    this._addedStaticClass = false;
  }
  /** Choose the element the overlay should be appended to. */
  resolveHost() {
    if (this.type === "fullscreen") return document.body;
    if (this.type === "page") {
      const main = DOM.id(ElementIds.MAIN_CONTENT);
      const parent = main?.parentElement;
      if (parent && parent !== document.body && parent !== document.documentElement) return parent;
      this._forcedFullscreen = true;
      return document.body;
    }
    let host = this.container;
    if (typeof host === "string") host = document.querySelector(host);
    return host || document.body;
  }

  /** Create the overlay lazily and append it to its host. */
  mount() {
    if (this.el && this.el.isConnected) return this.el;
    const host = this.resolveHost();
    if (!host) return null;
    Spinner.injectStyles();

    const computed = window.getComputedStyle(host);
    if (computed.position === "static") {
      host.classList.add("mb-spinner-static");
      this._addedStaticClass = true;
    }

    const overlay = document.createElement("div");
    overlay.className = "mb-spinner-overlay";
    overlay.dataset.mbSpinner = this._forcedFullscreen ? "fullscreen" : this.type;
    overlay.dataset.visible = "false";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    overlay.setAttribute("aria-busy", "false");
    overlay.style.setProperty("--mb-spinner-blur", `${this.blur}px`);
    overlay.style.setProperty("--mb-spinner-dim", String(this.dim));
    overlay.style.setProperty("--mb-spinner-size", `${this.size}px`);
    if (this.accent) overlay.style.setProperty("--mb-spinner-accent", this.accent);
    overlay.style.zIndex = String(this.zIndex);

    const scrim = document.createElement("div");
    scrim.className = "mb-spinner-scrim";

    const box = document.createElement("div");
    box.className = "mb-spinner-box";

    const ring = document.createElement("div");
    ring.className = "mb-spinner-ring";
    ring.setAttribute("aria-hidden", "true");
    box.appendChild(ring);

    if (this.label) {
      const label = document.createElement("span");
      label.className = "mb-spinner-label";
      label.textContent = this.label;
      box.appendChild(label);
    }

    overlay.append(scrim, box);
    host.appendChild(overlay);
    this.el = overlay;
    this.host = host;
    return overlay;
  }
  /** Reveal the overlay, honouring `delay` and `autoHideAfter`. */
  show() {
    Spinner.registry.add(this);
    if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
    if (this.visible || this._showTimer) return this;

    const reveal = () => {
      this._showTimer = null;
      const el = this.mount();
      if (!el) return;
      this.visible = true;
      this._shownAt = performance.now();
      requestAnimationFrame(() => {
        el.dataset.visible = "true";
        el.setAttribute("aria-busy", "true");
      });
      if (this.autoHideAfter > 0) {
        clearTimeout(this._autoTimer);
        this._autoTimer = setTimeout(() => this.hide(), this.autoHideAfter);
      }
    };

    if (this.delay > 0) this._showTimer = setTimeout(reveal, this.delay);
    else reveal();
    return this;
  }
  /** Conceal the overlay, honouring `minDuration`. */
  hide(options = {}) {
    const immediate = options.immediate === true;
    if (this._showTimer) { clearTimeout(this._showTimer); this._showTimer = null; }
    if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
    if (this._autoTimer) { clearTimeout(this._autoTimer); this._autoTimer = null; }
    if (!this.visible) return this;

    const elapsed = performance.now() - this._shownAt;
    const wait = immediate ? 0 : Math.max(0, this.minDuration - elapsed);

    const conceal = () => {
      this._hideTimer = null;
      this.visible = false;
      if (!this.el) return;
      this.el.dataset.visible = "false";
      this.el.setAttribute("aria-busy", "false");
    };

    if (wait > 0) this._hideTimer = setTimeout(conceal, wait);
    else conceal();
    return this;
  }

  /** Remove the overlay from the document and forget it. */
  remove() {
    if (this._showTimer) { clearTimeout(this._showTimer); this._showTimer = null; }
    if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = null; }
    if (this._autoTimer) { clearTimeout(this._autoTimer); this._autoTimer = null; }
    this.visible = false;
    const el = this.el;
    this.el = null;
    if (el) {
      el.dataset.visible = "false";
      el.setAttribute("aria-busy", "false");
      setTimeout(() => el.remove(), 320);
    }
    if (this._addedStaticClass && this.host) this.host.classList.remove("mb-spinner-static");
    this._addedStaticClass = false;
    this.host = null;
    Spinner.registry.delete(this);
    return this;
  }
  destroy() { return this.remove(); }

  /** Change the overlay's label, creating or removing it as needed. */
  setLabel(text) {
    this.label = text || "";
    if (!this.el) return this;
    const box = this.el.querySelector(".mb-spinner-box");
    let label = this.el.querySelector(".mb-spinner-label");
    if (!this.label) { label?.remove(); return this; }
    if (!label) {
      label = document.createElement("span");
      label.className = "mb-spinner-label";
      box?.appendChild(label);
    }
    label.textContent = this.label;
    return this;
  }

  /** Show one spinner per container and return a group handle. */
  static showIn(containers, options = {}) {
    const list = (Array.isArray(containers) ? containers : [containers])
      .filter(Boolean)
      .map((c) => (typeof c === "string" ? document.querySelector(c) : c))
      .filter(Boolean);
    const spinners = list.map((c) => new Spinner({ ...options, container: c }).show());
    return {
      spinners,
      get visible() { return spinners.some((s) => s.visible); },
      hide(opts) { spinners.forEach((s) => s.hide(opts)); return this; },
      remove() { spinners.forEach((s) => s.remove()); return this; },
      setLabel(text) { spinners.forEach((s) => s.setLabel(text)); return this; },
    };
  }

  /** Hide every spinner currently in the registry. */
  static hideAll(options) { [...Spinner.registry].forEach((s) => s.hide(options)); }
  /** Remove every spinner currently in the registry. */
  static removeAll() { [...Spinner.registry].forEach((s) => s.remove()); Spinner.registry.clear(); }
  /** Drop registry entries whose overlay is no longer in the document. */
  static pruneDetached() {
    [...Spinner.registry].forEach((s) => { if (s.el && !s.el.isConnected) s.remove(); });
  }
}

// ////////////////////////////////////////////////////////////////////////
// AppNavigator
// ////////////////////////////////////////////////////////////////////////

/**
 * Client-side router for the application shell.
 *
 * Owns URL construction, pushState/history sync, page state, document title,
 * nav highlighting and breadcrumbs. Rendering itself is delegated to the UI
 * manager (`ui.render()`).
 */
class AppNavigator {
  /** Spinner options used while an album is swapped in place. */
  static ALBUM_SPINNER = {
    blur: 16,
    dim: 0.55,
    minDuration: 500,
    delay: 80,
    size: 34,
  };

  static ALBUM_SWAP_MS = 900;

  constructor(ui) {
    this.ui = ui;
    this.state = ui.state;

    this._activeGroup = null;
    this._navigating = false;
    this._breadcrumbHidden = false;
  }

  // -----------------------------------------------------------------------
  // Path building
  // -----------------------------------------------------------------------

  /** Build the URL for a page without mutating history. */
  pathFor(page, opts = {}) {
    switch (page) {
      case "home":
        return Routes.HOME;

      case "library":
        return this._libraryPath(opts);

      case "favorites": {
        const tab = opts.tab || this.state.favoritesTab || "songs";
        return Routes.favorites(tab);
      }

      case "playlists":
        return Routes.PLAYLISTS;

      case "playlist": {
        const id = opts.id || this.state.selectedPlaylistId;
        return Routes.playlist(id);
      }

      case "editPlaylist": {
        const id = opts.id || this.state.editingPlaylistId;
        return Routes.editPlaylist(id);
      }

      case "createPlaylist":
        return Routes.CREATE_PLAYLIST;

      case "artist":
        return Routes.artist(opts.artistId, opts.albumId);

      default:
        return Routes.HOME;
    }
  }

  /** Build a library URL from the current view, sort and filter. */
  _libraryPath(opts = {}) {
    const library = this.ui.libraryPage;
    const view = opts.view || library?.view || "overview";
    const sort = opts.sort || library?.sort || "recent";
    const filter = opts.filter || library?.filter || { type: "all", value: null, label: "" };

    if (sort === "mostPlayed" && view === "albums") return Routes.libraryMostPlayed("albums");
    if (sort === "mostPlayed" && view === "artists") return Routes.libraryMostPlayed("artists");
    if (sort === "mostPlayed") return Routes.libraryMostPlayed();
    if (view === "artists" && filter.type === "all" && filter.value === null) {
      return Routes.LIBRARY_ARTISTS_ALL;
    }
    return Routes.libraryView(view);
  }

  // -----------------------------------------------------------------------
  // Convenience navigators
  // -----------------------------------------------------------------------
  goHome()                    { return this.go("home"); }
  goLibrary(opts = {})        { return this.go("library", opts); }
  goFavorites(tab)            { return this.go("favorites", { tab }); }
  goPlaylists()               { return this.go("playlists"); }
  goPlaylist(id)              { return this.go("playlist", { id }); }
  goEditPlaylist(id)          { return this.go("editPlaylist", { id }); }
  goCreatePlaylist()          { return this.go("createPlaylist"); }
  goArtist(artistId, albumId) { return this.go("artist", { artistId, albumId }); }

  /**
   * Navigate to `page`.
   * Artist → artist transitions swap albums in place instead of re-rendering.
   */
  go(page, opts = {}) {
    if (
      page === "artist" &&
      this.state.currentPage === "artist" &&
      opts.artistId &&
      String(this.state.artistId) === String(opts.artistId)
    ) {
      return this.switchAlbum(opts.artistId, opts.albumId);
    }
    return this._commit(page, opts);
  }

  // -----------------------------------------------------------------------
  // Navigation
  // -----------------------------------------------------------------------

  /** Swap the album shown on the current artist page without a full render. */
  async switchAlbum(artistId, albumId) {
    const state = this.state;
    const ui = this.ui;

    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (!artist) return;

    const album = await window.MusicStore.loadAlbum(artistId, albumId).catch(() => null);
    if (!album) return;

    this._push(this.pathFor("artist", { artistId, albumId }), {
      page: "artist", artistId, albumId,
    });
    state.selectedAlbumId = albumId;
    state.selectedAlbumName = album.album;

    this.updateTitle();
    this.updateBreadcrumbs();

    const coverEl = document.querySelector(".hero-cover");
    const songsEl = document.querySelector('[data-list="songs"]');
    const aboutEl = document.querySelector('[data-page="artist"] [data-area="about"]');

    const group = Spinner.showIn([coverEl, songsEl, aboutEl].filter(Boolean), {
      ...AppNavigator.ALBUM_SPINNER,
      label: "Loading album…",
    });
    this._activeGroup = group;

    setTimeout(() => {
      this._swapArtistSections(artist, album);
      group.hide();
      setTimeout(() => group.remove(), 400);
      if (this._activeGroup === group) this._activeGroup = null;
    }, 60);
  }

  /** Repaint the artist hero, song list and about panel for `album`. */
  _swapArtistSections(artist, album) {
    const ui = this.ui;
    const artistPage = ui.artistPage;

    const coverEl = document.querySelector(".hero-cover");
    if (coverEl && album.coverUrl) {
      const img = coverEl.querySelector("img");
      if (img) {
        const newImg = new Image();
        newImg.onload = () => {
          img.src = album.coverUrl;
        };
        newImg.src = album.coverUrl;
      }
    }

    const songsEl = document.querySelector('[data-list="songs"]');
    if (songsEl && artistPage?.createSongRow) {
      Utils.flowSwap(
        songsEl,
        `
      <div class="header">
        <div class="left">
          <span class="badge">${album.sold || "Double Platinum"}</span>
          <span class="year">${album.year || "2024"}</span>
        </div>
        <span class="hint">Double-click</span>
      </div>
      <div class="body">
        ${album.songs.map((song, i) => artistPage.createSongRow(song, i, artist, album)).join("")}
      </div>
    `
      );
    }

    const aboutEl = document.querySelector('[data-page="artist"] [data-area="about"]');
    if (aboutEl && artistPage?.aboutSection) {
      Utils.flowSwap(aboutEl, artistPage.aboutSection(artist, album));
      setTimeout(() => {
        aboutEl.querySelectorAll(".tab").forEach((btn) => {
          btn.classList.toggle(
            StateClasses.ACTIVE,
            IdUtils.norm(btn.dataset.albumId) === IdUtils.norm(album.id)
          );
        });
      }, 180);
    }

    const heroOverlay = document.querySelector(".hero-overlay .album-title");
    if (heroOverlay) {
      heroOverlay.textContent = album.album;
    }

    const trackCount = document.querySelector(".hero-overlay .track-count");
    if (trackCount) {
      trackCount.textContent = `${album.songs.length} track${album.songs.length === 1 ? "" : "s"}`;
    }

    ui.contentEvents?.attachContentEvents?.();
    window.dispatchEvent(
      new CustomEvent(Events.ALBUM_SWAPPED, {
        detail: { artistId: artist.id, albumId: album.id },
      })
    );
  }

  /** Guarded transition used by callers that may fire twice. */
  _pageTransition(page, opts = {}) {
    if (this._navigating) return;
    return this._commit(page, opts);
  }

  /**
   * Apply a route: resolve entities, update state, push history, then render.
   */
  async _commit(page, opts = {}) {
    const state = this.state;
    const ui = this.ui;

    if (state.isDrawerOpen) ui.closePlayerDrawer?.();

    const { artist, resolvedArtistId, album, resolvedAlbumId } =
      this._resolveRouteTargets(opts);

    if (state.currentPage === "createPlaylist" && page !== "createPlaylist") {
      state.draftPlaylist = null;
    }

    if (page === "createPlaylist" && !state.draftPlaylist) {
      ui.createPlaylistPage?.reset?.();
    }

    state.currentPage = page;
    state.artistId = resolvedArtistId;
    state.artistPageName = artist?.artist || null;
    state.selectedAlbumId = resolvedAlbumId;
    state.selectedAlbumName = album?.album || null;
    state.isSearchOpen = false;
    state.isCreatingPlaylist = page === "createPlaylist";

    if (page !== "playlists" && page !== "editPlaylist") {
      state.selectedPlaylistName = null;
    }
    if (page !== "editPlaylist") {
      state.editingPlaylistId = null;
    }

    const url = this.pathFor(page, {
      ...opts,
      artistId: resolvedArtistId,
      albumId: resolvedAlbumId,
      id: opts.id || state.editingPlaylistId,
    });
    this._push(url, {
      page,
      artistId: resolvedArtistId,
      albumId: resolvedAlbumId,
      id: opts.id || state.editingPlaylistId || null,
    });

    this.updateTitle();
    this.updateActiveNav();
    this.updateBreadcrumbs();

    ui.render();
  }

  /**
   * Resolve the artist and album referenced by a navigation request.
   * Falls back to the library index when the artist is not cached.
   */
  _resolveRouteTargets(opts = {}) {
    const state = this.state;

    let artist = null;
    let resolvedArtistId = opts.artistId || null;
    if (resolvedArtistId) {
      artist = state.getArtistById(resolvedArtistId);
      if (!artist) {
        artist = (window.MusicStore?.index || []).find(
          (candidate) => String(candidate.artist) === String(resolvedArtistId)
        );
        if (artist) resolvedArtistId = artist.id;
      }
    }

    let album = null;
    let resolvedAlbumId = opts.albumId || null;
    if (resolvedAlbumId) {
      album = state.getAlbumById(resolvedAlbumId);
      if (album && artist && String(album.artistId) !== String(resolvedArtistId)) {
        album = null;
      }
    }

    return { artist, resolvedArtistId, album, resolvedAlbumId };
  }

  // -----------------------------------------------------------------------
  // History
  // -----------------------------------------------------------------------

  /** Strip trailing slashes so two paths can be compared. */
  _normalize(path) {
    if (!path) return "/";
    const stripped = path.replace(/\/+$/, "");
    return stripped === "" ? "/" : stripped;
  }

  _push(url, stateObj = {}) {
    const current = this._normalize(window.location.pathname);
    const target = this._normalize(url);
    const hasSearch = !!window.location.search;
    if (current === target && !hasSearch) return;
    history.pushState(stateObj, "", url);
  }

  /** Rebuild application state from the current URL (back/forward, deep links). */
  async syncFromUrl() {
    const parts = window.location.pathname.split("/").filter((p) => p);
    const params = new URLSearchParams(window.location.search);
    const deepLinkSong = params.get("song");

    const state = this.state;
    state.pendingDeepLinkSong = null;
    state.editingPlaylistId = null;

    state.selectedPlaylistName = null;
    state.selectedPlaylistId = null;
    state.isCreatingPlaylist = false;
    state.artistId = null;
    state.artistPageName = null;
    state.selectedAlbumId = null;
    state.selectedAlbumName = null;

    if (!parts.length || parts[0] === "home") {
      state.currentPage = "home";
    } else {
      const page = parts[0];
      switch (page) {
        case "library":
          state.currentPage = "library";
          this._parseLibrary(parts.slice(1));
          break;

        case "discover":
          state.currentPage = "library";
          this._parseDiscover(parts.slice(1));
          break;

        case "favorites":
          state.currentPage = "favorites";
          state.favoritesTab = parts[1] || "songs";
          break;

        case "playlist":
          this._parsePlaylist(parts, deepLinkSong);
          break;

        case "playlists":
          if (parts[1] === "new") {
            state.currentPage = "createPlaylist";
            state.isCreatingPlaylist = true;
            this.ui.createPlaylistPage?.reset?.();
          } else {
            state.currentPage = "playlists";
          }
          break;

        case "artist":
          await this._parseArtist(parts, deepLinkSong);
          break;

        default:
          state.currentPage = "404";
      }
    }

    this.updateActiveNav();
    this.updateBreadcrumbs();
    this.updateTitle();
    this.ui.render();
  }

  /** Parse `/playlist/:id` and `/playlist/:id/edit`. */
  _parsePlaylist(parts, deepLinkSong) {
    const state = this.state;
    if (!parts[1]) { state.currentPage = "404"; return; }

    const playlistId = parts[1];
    const norm = IdUtils.norm(playlistId);
    const playlist = state.playlists.find((p) => IdUtils.norm(p.id) === norm);

    if (parts[2] === "edit" && playlist) {
      state.currentPage = "editPlaylist";
      state.editingPlaylistId = playlistId;
      state.selectedPlaylistName = playlist.name;
      state.selectedPlaylistId = playlistId;
    } else if (parts[2] === "edit") {
      state.currentPage = "404";
    } else {
      state.currentPage = "playlists";
      state.selectedPlaylistName = playlist?.name || null;
      state.selectedPlaylistId = playlist ? playlistId : null;
    }
    if (deepLinkSong) state.pendingDeepLinkSong = deepLinkSong;
  }

  /** Load the artist (and optional album) referenced by `/artist/:id`. */
  async _parseArtist(parts, deepLinkSong) {
    const state = this.state;
    if (!parts[1]) { state.currentPage = "404"; return; }

    const artistId = parts[1];
    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (!artist) { state.currentPage = "404"; return; }

    state.currentPage = "artist";
    state.artistId = artistId;
    state.artistPageName = artist.artist;

    if (parts[2] === "album" && parts[3]) {
      const albumId = parts[3];
      const album = artist.albums.find((a) => IdUtils.norm(a.id) === IdUtils.norm(albumId));
      state.selectedAlbumId = album ? albumId : null;
      state.selectedAlbumName = album?.title || album?.album || null;
    }

    if (deepLinkSong) state.pendingDeepLinkSong = deepLinkSong;
  }

  /** Reset the library page state and apply a `/library/...` path. */
  _parseLibrary(parts) {
    const library = this.ui.libraryPage;
    if (!library) return;

    library.view = "overview";
    library.filter = { type: "all", value: null, label: "" };
    library.sort = "recent";
    library.mode = "grid";
    library.query = "";

    if (!parts.length) return;

    const a = parts[0];
    const b = parts[1];
    const views = ["overview", "songs", "albums", "artists", "playlists", "genres"];

    if (a === "top" && b && views.includes(b)) {
      library.view = b;
      library.sort = "mostPlayed";
      return;
    }
    if (a === "mostplayed") {
      library.view = "songs";
      library.sort = "mostPlayed";
      return;
    }
    if (a === "artists" && b === "all") {
      library.view = "artists";
      library.filter = { type: "all", value: null, label: "" };
      return;
    }
    if (a === "artists" && b) {
      library.view = "artists";
      library.filter = { type: "artist", value: b, label: b };
      return;
    }
    if (a === "genres" && b) {
      library.view = "genres";
      library.filter = { type: "genre", value: b, label: b };
      return;
    }
    if (a === "year" && b) {
      library.view = "albums";
      library.filter = { type: "year", value: b, label: b };
      return;
    }
    if (a === "decade" && b) {
      library.view = "albums";
      library.filter = { type: "decade", value: b, label: b + "s" };
      return;
    }
    if (views.includes(a)) {
      library.view = a;
    }
  }

  /** Apply a `/discover/...` path to the library page. */
  _parseDiscover(parts) {
    const library = this.ui.libraryPage;
    if (!library) return;

    library.view = "overview";
    library.filter = { type: "all", value: null, label: "" };
    library.sort = "recent";
    library.mode = "grid";
    library.query = "";

    if (!parts.length) return;
    const a = parts[0];
    if (a === "artists") library.view = "artists";
    else if (a === "albums") library.view = "albums";
    else if (a === "songs") library.view = "songs";
    else if (a === "genres") library.view = "genres";
  }

  /** Handler for the browser's back/forward buttons. */
  onPopState() {
    this.syncFromUrl();
  }

  // -----------------------------------------------------------------------
  // Page chrome (nav, title, breadcrumbs)
  // -----------------------------------------------------------------------

  /** Highlight the nav link that matches the current page. */
  updateActiveNav() {
    document.querySelectorAll("nav .link[data-nav]").forEach((link) => {
      const isPlaylistsArea =
        this.state.currentPage === "createPlaylist" ||
        this.state.currentPage === "editPlaylist" ||
        this.state.currentPage === "playlist";
      const target = isPlaylistsArea ? "playlists" : this.state.currentPage;
      link.classList.toggle(StateClasses.ACTIVE, link.dataset.nav === target);
    });
  }

  /** Keep document.title in sync with the current route. */
  updateTitle() {
    const state = this.state;
    const page = state.currentPage;
    const tab = state.favoritesTab || "songs";
    const artist = state.artistId ? state.getArtistById(state.artistId) : null;
    const album = state.selectedAlbumId ? state.getAlbumById(state.selectedAlbumId) : null;

    const titles = {
      home: "MyBeats — Home",
      library: "MyBeats — Library",
      favorites: `MyBeats — Favorites / ${tab.charAt(0).toUpperCase() + tab.slice(1)}`,
      playlists: state.selectedPlaylistName
        ? `MyBeats — Playlist: ${state.selectedPlaylistName}`
        : "MyBeats — Playlists",
      editPlaylist: state.selectedPlaylistName
        ? `MyBeats — Edit: ${state.selectedPlaylistName}`
        : "MyBeats — Playlists",
      createPlaylist: "MyBeats — New Playlist",
      artist: artist
        ? album
          ? `MyBeats — ${artist.artist} / ${album.album}`
          : `MyBeats — ${artist.artist}`
        : "MyBeats",
    };

    document.title = titles[page] ?? "MyBeats";
  }

  /** Re-render the breadcrumb trail, animating old items out first. */
  updateBreadcrumbs() {
    const container = DOM.id(ElementIds.BREADCRUMB_ITEMS);
    if (!container) return;

    const crumbs = this.getBreadcrumbs();
    const existing = container.querySelectorAll(".item, .sep");

    if (existing.length > 0) {
      existing.forEach((item) => item.classList.add("removing"));
      setTimeout(() => this._renderCrumbs(container, crumbs), 350);
    } else {
      this._renderCrumbs(container, crumbs);
    }
  }

  /** Replace the breadcrumb markup. */
  _renderCrumbs(container, crumbs) {
    if (!crumbs.length) {
      container.innerHTML = '<span class="item active">Home</span>';
      return;
    }
    container.innerHTML = crumbs
      .map((crumb, i) => {
        const isLast = i === crumbs.length - 1;
        return `
          <span class="item ${isLast ? "active" : ""}" style="--i: ${i};">
            ${crumb}
          </span>
          ${!isLast ? `<span class="sep" style="--i: ${i};">›</span>` : ""}
        `;
      })
      .join("");
  }

  /** Current breadcrumb segments for the active page. */
  getBreadcrumbs() {
    const crumbs = [];
    const state = this.state;
    const page = state.currentPage;
    const library = this.ui.libraryPage;

    if (page === "home") {
      crumbs.push("Home");
    } else if (page === "library") {
      crumbs.push("Library", ...this._libraryCrumbs(library));
    } else if (page === "favorites") {
      const tab = state.favoritesTab || "songs";
      crumbs.push("Library", "Favorites", tab.charAt(0).toUpperCase() + tab.slice(1));
    } else if (page === "playlists") {
      crumbs.push("Library", "Playlists");
      if (state.selectedPlaylistName) crumbs.push(state.selectedPlaylistName);
    } else if (page === "createPlaylist") {
      crumbs.push("Library", "Playlists", "New");
    } else if (page === "editPlaylist") {
      crumbs.push("Library", "Playlists");
      if (state.selectedPlaylistName) crumbs.push(state.selectedPlaylistName);
      crumbs.push("Edit");
    } else if (page === "artist") {
      crumbs.push("Artists");
      if (state.artistPageName) crumbs.push(state.artistPageName);
      if (state.selectedAlbumName) crumbs.push(state.selectedAlbumName);
    }

    return crumbs;
  }

  /** Breadcrumb segments for the current library view, sort and filter. */
  _libraryCrumbs(library) {
    const crumbs = [];
    if (!library) return crumbs;

    const view = library.view || "overview";
    const sort = library.sort || "recent";
    const filter = library.filter || { type: "all", value: null, label: "" };

    if (sort === "mostPlayed" && view === "albums") crumbs.push("Top", "Albums");
    else if (sort === "mostPlayed" && view === "artists") crumbs.push("Top", "Artists");
    else if (sort === "mostPlayed") crumbs.push("Most Played");
    else if (view && view !== "overview") {
      crumbs.push(view.charAt(0).toUpperCase() + view.slice(1));
      if (view === "artists" && filter.type === "all" && filter.value === null) {
        crumbs.push("All");
      } else if (filter.type !== "all" && filter.label) {
        crumbs.push(filter.label);
      }
    }

    return crumbs;
  }

  /** Show or hide the breadcrumb bar. */
  toggleBreadcrumb() {
    const nav = document.querySelector('[data-navbar="breadcrumbs"]');
    if (!nav) return;
    this._breadcrumbHidden = !this._breadcrumbHidden;
    nav.classList.toggle("hide", this._breadcrumbHidden);
  }

  // -----------------------------------------------------------------------
  // Convenience API
  // -----------------------------------------------------------------------

  /** Replace the current history entry with `page`'s URL. */
  setUrl(page, artistId, albumId) {
    this._push(this.pathFor(page, { artistId, albumId }));
  }

  normalizePath(path) { return this._normalize(path); }
  handlePopState()    { return this.onPopState(); }
  syncWithUrl()       { return this.syncFromUrl(); }

  /** Navigate with positional ids (shorthand for `go`). */
  goTo(page, artistId, albumId) {
    return this.go(page, { artistId, albumId });
  }
}
