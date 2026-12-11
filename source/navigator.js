class Spinner {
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

  static styles = {
    inject: () => {
      if (Spinner._stylesInjected || DOM.id(ElementIds.SPINNER_STYLES)) {
        Spinner._stylesInjected = true;
        return;
      }

      const style = document.createElement("style");
      style.id = "mb-spinner-styles";
      style.textContent = `
        .mb-spinner-static {
          position: relative !important;
        }

        .mb-spinner-overlay {
          position: absolute;
          inset: 0;
          display: block;
          border-radius: inherit;
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
          z-index: var(--mb-spinner-z, 20);
          transition: opacity .3s ease, visibility 0s linear .3s;
        }

        .mb-spinner-overlay[data-visible="true"] {
          opacity: 1;
          visibility: visible;
          pointer-events: auto;
          cursor: progress;
          transition: opacity .3s ease, visibility 0s;
        }

        .mb-spinner-overlay[data-mb-spinner="fullscreen"] {
          position: fixed;
          z-index: 9999;
        }

        .mb-spinner-scrim {
          position: absolute;
          inset: 0;
          border-radius: inherit;
          background: rgba(10, 11, 15, var(--mb-spinner-dim, .55));
          -webkit-backdrop-filter: blur(var(--mb-spinner-blur, 14px)) saturate(120%);
          backdrop-filter: blur(var(--mb-spinner-blur, 14px)) saturate(120%);
        }

        @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
          .mb-spinner-scrim {
            background: rgba(10, 11, 15, calc(var(--mb-spinner-dim, .55) + .35));
          }
        }

        .mb-spinner-box {
          position: sticky;
          top: 50vh;
          transform: translateY(-50%);
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 12px;
          width: fit-content;
          margin: 0 auto;
          padding: 4px;
          pointer-events: none;
        }

        .mb-spinner-ring {
          width: var(--mb-spinner-size, 38px);
          height: var(--mb-spinner-size, 38px);
          border-radius: 50%;
          border: 3px solid rgba(255, 255, 255, .16);
          border-top-color: var(--mb-spinner-accent, var(--accent, #1db954));
          animation: mb-spinner-rotate .85s linear infinite;
        }

        .mb-spinner-label {
          font-size: .85rem;
          letter-spacing: .02em;
          opacity: .85;
          color: inherit;
          text-align: center;
          white-space: nowrap;
        }

        @keyframes mb-spinner-rotate {
          to {
            transform: rotate(1turn);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .mb-spinner-overlay {
            transition: none;
          }

          .mb-spinner-ring {
            animation-duration: 1.8s;
          }
        }
      `;

      document.head.appendChild(style);
      Spinner._stylesInjected = true;
    },
  };

  static group = {
    show: (containers, options = {}) => {
      const list = (Array.isArray(containers) ? containers : [containers])
        .filter(Boolean)
        .map((container) => typeof container === "string"
          ? document.querySelector(container)
          : container)
        .filter(Boolean);

      const spinners = list.map((container) =>
        new Spinner({ ...options, container }).show()
      );

      return {
        spinners,

        get visible() {
          return spinners.some((spinner) => spinner.visible);
        },

        hide(options) {
          spinners.forEach((spinner) => spinner.hide(options));
          return this;
        },

        remove() {
          spinners.forEach((spinner) => spinner.remove());
          return this;
        },

        label(text) {
          spinners.forEach((spinner) => spinner.dom.label(text));
          return this;
        },

        setLabel(text) {
          return this.label(text);
        },
      };
    },

    hide: (options) => {
      [...Spinner.registry].forEach((spinner) => spinner.hide(options));
    },

    remove: () => {
      [...Spinner.registry].forEach((spinner) => spinner.remove());
      Spinner.registry.clear();
    },

    prune: () => {
      [...Spinner.registry].forEach((spinner) => {
        if (spinner.el && !spinner.el.isConnected) spinner.remove();
      });
    },
  };

  constructor(options = {}) {
    Object.keys(Spinner.defaults).forEach((key) => {
      this[key] = Object.hasOwn(options, key) ? options[key] : Spinner.defaults[key];
    });
  }

  el = null;
  host = null;
  visible = false;

  status = {
    shown: 0,
    fullscreen: false,
    positioned: false,
  };

  timers = {
    show: null,
    hide: null,
    auto: null,

    clear: (...keys) => {
      keys.forEach((key) => {
        clearTimeout(this.timers[key]);
        this.timers[key] = null;
      });
    },

    schedule: (key, callback, delay) => {
      this.timers.clear(key);
      this.timers[key] = setTimeout(() => {
        this.timers[key] = null;
        callback();
      }, delay);
    },
  };

  dom = {
    host: () => {
      if (this.type === "fullscreen") return document.body;

      if (this.type === "page") {
        const parent = DOM.id(ElementIds.MAIN_CONTENT)?.parentElement;

        if (parent && parent !== document.body && parent !== document.documentElement) {
          return parent;
        }

        this.status.fullscreen = true;
        return document.body;
      }

      const host = typeof this.container === "string"
        ? document.querySelector(this.container)
        : this.container;

      return host || document.body;
    },

    create: (tag, name) => {
      const el = document.createElement(tag);
      el.className = `mb-spinner-${name}`;
      return el;
    },

    overlay: () => {
      const overlay = this.dom.create("div", "overlay");
      overlay.dataset.mbSpinner = this.status.fullscreen ? "fullscreen" : this.type;
      overlay.dataset.visible = "false";
      overlay.setAttribute("role", "status");
      overlay.setAttribute("aria-live", "polite");
      overlay.setAttribute("aria-busy", "false");
      overlay.style.setProperty("--mb-spinner-blur", `${this.blur}px`);
      overlay.style.setProperty("--mb-spinner-dim", String(this.dim));
      overlay.style.setProperty("--mb-spinner-size", `${this.size}px`);
      overlay.style.zIndex = String(this.zIndex);

      if (this.accent) {
        overlay.style.setProperty("--mb-spinner-accent", this.accent);
      }

      const scrim = this.dom.create("div", "scrim");
      const box = this.dom.create("div", "box");
      const ring = this.dom.create("div", "ring");

      ring.setAttribute("aria-hidden", "true");
      box.appendChild(ring);

      if (this.label) {
        const label = this.dom.create("span", "label");
        label.textContent = this.label;
        box.appendChild(label);
      }

      overlay.append(scrim, box);
      return overlay;
    },

    mount: () => {
      if (this.el?.isConnected) return this.el;

      const host = this.dom.host();
      if (!host) return null;

      Spinner.styles.inject();

      if (window.getComputedStyle(host).position === "static") {
        host.classList.add("mb-spinner-static");
        this.status.positioned = true;
      }

      this.el = this.dom.overlay();
      this.host = host;
      host.appendChild(this.el);

      return this.el;
    },

    visibility: (el, visible) => {
      if (!el) return;
      el.dataset.visible = String(visible);
      el.setAttribute("aria-busy", String(visible));
    },

    label: (text) => {
      this.label = text || "";
      if (!this.el) return this;

      const box = this.el.querySelector(".mb-spinner-box");
      let label = this.el.querySelector(".mb-spinner-label");

      if (!this.label) {
        label?.remove();
        return this;
      }

      if (!label) {
        label = this.dom.create("span", "label");
        box?.appendChild(label);
      }

      label.textContent = this.label;
      return this;
    },
  };

  lifecycle = {
    reveal: () => {
      const el = this.dom.mount();
      if (!el) return;

      this.visible = true;
      this.status.shown = performance.now();

      requestAnimationFrame(() => {
        if (this.visible && this.el === el) this.dom.visibility(el, true);
      });

      if (this.autoHideAfter > 0) {
        this.timers.schedule("auto", () => this.hide(), this.autoHideAfter);
      }
    },

    conceal: () => {
      this.visible = false;
      this.dom.visibility(this.el, false);
    },

    show: () => {
      Spinner.registry.add(this);
      this.timers.clear("hide");

      if (this.visible || this.timers.show !== null) return this;

      if (this.delay > 0) {
        this.timers.schedule("show", this.lifecycle.reveal, this.delay);
      } else {
        this.lifecycle.reveal();
      }

      return this;
    },

    hide: (options = {}) => {
      this.timers.clear("show", "hide", "auto");
      if (!this.visible) return this;

      const elapsed = performance.now() - this.status.shown;
      const wait = options.immediate === true
        ? 0
        : Math.max(0, this.minDuration - elapsed);

      if (wait > 0) {
        this.timers.schedule("hide", this.lifecycle.conceal, wait);
      } else {
        this.lifecycle.conceal();
      }

      return this;
    },

    remove: () => {
      this.timers.clear("show", "hide", "auto");
      this.visible = false;

      const el = this.el;
      this.el = null;

      if (el) {
        this.dom.visibility(el, false);
        setTimeout(() => el.remove(), 320);
      }

      if (this.status.positioned && this.host) {
        this.host.classList.remove("mb-spinner-static");
      }

      this.status.positioned = false;
      this.host = null;
      Spinner.registry.delete(this);

      return this;
    },
  };

  show() { return this.lifecycle.show(); }
  hide(options) { return this.lifecycle.hide(options); }
  remove() { return this.lifecycle.remove(); }
  destroy() { return this.remove(); }
  resolveHost() { return this.dom.host(); }
  mount() { return this.dom.mount(); }
  setLabel(text) { return this.dom.label(text); }

  static injectStyles() { return Spinner.styles.inject(); }
  static showIn(containers, options) { return Spinner.group.show(containers, options); }
  static hideAll(options) { return Spinner.group.hide(options); }
  static removeAll() { return Spinner.group.remove(); }
  static pruneDetached() { return Spinner.group.prune(); }

  get _showTimer() { return this.timers.show; }
  set _showTimer(value) { this.timers.show = value; }
  get _hideTimer() { return this.timers.hide; }
  set _hideTimer(value) { this.timers.hide = value; }
  get _autoTimer() { return this.timers.auto; }
  set _autoTimer(value) { this.timers.auto = value; }
  get _shownAt() { return this.status.shown; }
  set _shownAt(value) { this.status.shown = value; }
  get _forcedFullscreen() { return this.status.fullscreen; }
  set _forcedFullscreen(value) { this.status.fullscreen = value; }
  get _addedStaticClass() { return this.status.positioned; }
  set _addedStaticClass(value) { this.status.positioned = value; }
}

class AppNavigator {
  static settings = {
    album: {
      blur: 16,
      dim: 0.55,
      minDuration: 500,
      delay: 80,
      size: 34,
    },
    duration: 900,
    views: ["overview", "songs", "albums", "artists", "playlists", "genres"],
    discovery: ["artists", "albums", "songs", "genres"],
    playlists: ["createPlaylist", "editPlaylist", "playlist"],
    selectors: {
      cover: ".hero-cover",
      songs: '[data-list="songs"]',
      about: '[data-page="artist"] [data-area="about"]',
      title: ".hero-overlay .album-title",
      count: ".hero-overlay .track-count",
      crumbs: '[data-navbar="breadcrumbs"]',
      nav: "nav .link[data-nav]",
    },
  };

  constructor(ui) {
    this.ui = ui;
    this.state = ui.state;
  }

  status = {
    group: null,
    navigating: false,
    hidden: false,
  };

  route = {
    build: (page, options = {}) => {
      const paths = {
        home: () => Routes.HOME,
        library: () => this.route.library(options),
        favorites: () => Routes.favorites(options.tab || this.state.favoritesTab || "songs"),
        playlists: () => Routes.PLAYLISTS,
        playlist: () => Routes.playlist(options.id || this.state.selectedPlaylistId),
        editPlaylist: () => Routes.editPlaylist(options.id || this.state.editingPlaylistId),
        createPlaylist: () => Routes.CREATE_PLAYLIST,
        artist: () => Routes.artist(options.artistId, options.albumId),
      };

      return Object.hasOwn(paths, page) ? paths[page]() : Routes.HOME;
    },

    library: (options = {}) => {
      const library = this.ui.libraryPage;
      const view = options.view || library?.view || "overview";
      const sort = options.sort || library?.sort || "recent";
      const filter = options.filter || library?.filter || this.route.filter();

      if (sort === "mostPlayed") {
        return ["albums", "artists"].includes(view)
          ? Routes.libraryMostPlayed(view)
          : Routes.libraryMostPlayed();
      }

      if (view === "artists" && filter.type === "all" && filter.value === null) {
        return Routes.LIBRARY_ARTISTS_ALL;
      }

      return Routes.libraryView(view);
    },

    filter: (type = "all", value = null, label = "") => ({ type, value, label }),

    resolve: (options = {}) => {
      const state = this.state;
      let artist = null;
      let resolvedArtistId = options.artistId || null;
      let album = null;
      const resolvedAlbumId = options.albumId || null;

      if (resolvedArtistId) {
        artist = state.getArtistById(resolvedArtistId);

        if (!artist) {
          artist = (window.MusicStore?.index || []).find((candidate) =>
            String(candidate.artist) === String(resolvedArtistId)
          );

          if (artist) resolvedArtistId = artist.id;
        }
      }

      if (resolvedAlbumId) {
        album = state.getAlbumById(resolvedAlbumId);

        if (album && artist && String(album.artistId) !== String(resolvedArtistId)) {
          album = null;
        }
      }

      return { artist, resolvedArtistId, album, resolvedAlbumId };
    },

    go: (page, options = {}) => {
      const state = this.state;
      const sameArtist = page === "artist"
        && state.currentPage === "artist"
        && options.artistId
        && String(state.artistId) === String(options.artistId);

      return sameArtist
        ? this.album.swap(options.artistId, options.albumId)
        : this.route.commit(page, options);
    },

    transition: (page, options = {}) => {
      if (this.status.navigating) return;
      return this.route.commit(page, options);
    },

    commit: async (page, options = {}) => {
      const { state, ui } = this;

      if (state.isDrawerOpen) ui.closePlayerDrawer?.();

      const { artist, resolvedArtistId, album, resolvedAlbumId } = this.route.resolve(options);

      if (state.currentPage === "createPlaylist" && page !== "createPlaylist") {
        state.draftPlaylist = null;
      }

      if (page === "createPlaylist" && !state.draftPlaylist) {
        ui.createPlaylistPage?.reset?.();
      }

      Object.assign(state, {
        currentPage: page,
        artistId: resolvedArtistId,
        artistPageName: artist?.artist || null,
        selectedAlbumId: resolvedAlbumId,
        selectedAlbumName: album?.album || null,
        isSearchOpen: false,
        isCreatingPlaylist: page === "createPlaylist",
      });

      if (page !== "playlists" && page !== "editPlaylist") {
        state.selectedPlaylistName = null;
      }

      if (page !== "editPlaylist") {
        state.editingPlaylistId = null;
      }

      const id = options.id || state.editingPlaylistId || null;
      const target = {
        page,
        artistId: resolvedArtistId,
        albumId: resolvedAlbumId,
        id,
      };

      const url = this.route.build(page, { ...options, ...target });
      this.history.push(url, target);
      this.sync.all();
      ui.render();
    },
  };

  pages = {
    home: () => this.route.go("home"),
    library: (options = {}) => this.route.go("library", options),
    favorites: (tab) => this.route.go("favorites", { tab }),
    playlists: () => this.route.go("playlists"),
    playlist: (id) => this.route.go("playlist", { id }),
    edit: (id) => this.route.go("editPlaylist", { id }),
    create: () => this.route.go("createPlaylist"),
    artist: (artistId, albumId) => this.route.go("artist", { artistId, albumId }),
  };

  album = {
    select: (key) => document.querySelector(AppNavigator.settings.selectors[key]),

    swap: async (artistId, albumId) => {
      const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
      if (!artist) return;

      const album = await window.MusicStore.loadAlbum(artistId, albumId).catch(() => null);
      if (!album) return;

      this.history.push(this.route.build("artist", { artistId, albumId }), {
        page: "artist",
        artistId,
        albumId,
      });

      this.state.selectedAlbumId = albumId;
      this.state.selectedAlbumName = album.album;
      this.sync.title();
      this.sync.crumbs();

      const group = Spinner.group.show([
        this.album.select("cover"),
        this.album.select("songs"),
        this.album.select("about"),
      ].filter(Boolean), {
        ...AppNavigator.settings.album,
        label: "Loading albumâ€¦",
      });

      this.status.group = group;

      setTimeout(() => {
        this.album.render(artist, album);
        group.hide();
        setTimeout(() => group.remove(), 400);
        if (this.status.group === group) this.status.group = null;
      }, 60);
    },

    render: (artist, album) => {
      this.album.cover(album);
      this.album.songs(artist, album);
      this.album.about(artist, album);
      this.album.details(album);
      this.ui.contentEvents?.attachContentEvents?.();

      window.dispatchEvent(new CustomEvent(Events.ALBUM_SWAPPED, {
        detail: { artistId: artist.id, albumId: album.id },
      }));
    },

    cover: (album) => {
      const img = this.album.select("cover")?.querySelector("img");
      if (!img || !album.coverUrl) return;

      const preload = new Image();
      preload.onload = () => { img.src = album.coverUrl; };
      preload.src = album.coverUrl;
    },

    songs: (artist, album) => {
      const el = this.album.select("songs");
      const page = this.ui.artistPage;
      if (!el || !page?.createSongRow) return;

      const rows = album.songs.map((song, index) =>
        page.createSongRow(song, index, artist, album)
      ).join("");

      Utils.flowSwap(el, `
        <div class="header">
          <div class="left">
            <span class="badge">${album.sold || "Double Platinum"}</span>
            <span class="year">${album.year || "2024"}</span>
          </div>
          <span class="hint">Double-click</span>
        </div>
        <div class="body">
          ${rows}
        </div>
      `);
    },

    about: (artist, album) => {
      const el = this.album.select("about");
      const page = this.ui.artistPage;
      if (!el || !page?.aboutSection) return;

      Utils.flowSwap(el, page.aboutSection(artist, album));

      setTimeout(() => {
        el.querySelectorAll(".tab").forEach((button) => {
          button.classList.toggle(
            StateClasses.ACTIVE,
            IdUtils.norm(button.dataset.albumId) === IdUtils.norm(album.id)
          );
        });
      }, 180);
    },

    details: (album) => {
      const title = this.album.select("title");
      const count = this.album.select("count");
      const total = album.songs.length;

      if (title) title.textContent = album.album;
      if (count) count.textContent = `${total} track${total === 1 ? "" : "s"}`;
    },
  };

  history = {
    normalize: (path) => path?.replace(/\/+$/, "") || "/",

    push: (url, entry = {}) => {
      const current = this.history.normalize(window.location.pathname);
      const target = this.history.normalize(url);

      if (current === target && !window.location.search) return;
      window.history.pushState(entry, "", url);
    },

    reset: () => {
      Object.assign(this.state, {
        pendingDeepLinkSong: null,
        editingPlaylistId: null,
        selectedPlaylistName: null,
        selectedPlaylistId: null,
        isCreatingPlaylist: false,
        artistId: null,
        artistPageName: null,
        selectedAlbumId: null,
        selectedAlbumName: null,
      });
    },

    sync: async () => {
      const parts = window.location.pathname.split("/").filter(Boolean);
      const song = new URLSearchParams(window.location.search).get("song");
      const state = this.state;
      const [page, ...rest] = parts;

      this.history.reset();

      const handlers = {
        home: () => { state.currentPage = "home"; },
        library: () => {
          state.currentPage = "library";
          this.parse.library(rest);
        },
        discover: () => {
          state.currentPage = "library";
          this.parse.discover(rest);
        },
        favorites: () => {
          state.currentPage = "favorites";
          state.favoritesTab = rest[0] || "songs";
        },
        playlist: () => this.parse.playlist(parts, song),
        playlists: () => this.parse.playlists(rest),
        artist: () => this.parse.artist(parts, song),
      };

      if (!page) {
        handlers.home();
      } else if (Object.hasOwn(handlers, page)) {
        const result = handlers[page]();
        if (page === "artist") await result;
      } else {
        state.currentPage = "404";
      }

      this.sync.nav();
      this.sync.crumbs();
      this.sync.title();
      this.ui.render();
    },

    pop: () => {
      this.history.sync();
    },

    set: (page, artistId, albumId) => {
      this.history.push(this.route.build(page, { artistId, albumId }));
    },
  };

  parse = {
    playlist: (parts, song) => {
      const state = this.state;
      const [, id, action] = parts;

      if (!id) {
        state.currentPage = "404";
        return;
      }

      const playlist = state.playlists.find((item) =>
        IdUtils.norm(item.id) === IdUtils.norm(id)
      );

      if (action === "edit") {
        state.currentPage = playlist ? "editPlaylist" : "404";

        if (playlist) {
          state.editingPlaylistId = id;
          state.selectedPlaylistName = playlist.name;
          state.selectedPlaylistId = id;
        }
      } else {
        state.currentPage = "playlists";
        state.selectedPlaylistName = playlist?.name || null;
        state.selectedPlaylistId = playlist ? id : null;
      }

      if (song) state.pendingDeepLinkSong = song;
    },

    playlists: (parts) => {
      const creating = parts[0] === "new";
      this.state.currentPage = creating ? "createPlaylist" : "playlists";
      this.state.isCreatingPlaylist = creating;
      if (creating) this.ui.createPlaylistPage?.reset?.();
    },

    artist: async (parts, song) => {
      const state = this.state;
      const [, artistId, section, albumId] = parts;

      if (!artistId) {
        state.currentPage = "404";
        return;
      }

      const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);

      if (!artist) {
        state.currentPage = "404";
        return;
      }

      state.currentPage = "artist";
      state.artistId = artistId;
      state.artistPageName = artist.artist;

      if (section === "album" && albumId) {
        const album = artist.albums.find((item) =>
          IdUtils.norm(item.id) === IdUtils.norm(albumId)
        );

        state.selectedAlbumId = album ? albumId : null;
        state.selectedAlbumName = album?.title || album?.album || null;
      }

      if (song) state.pendingDeepLinkSong = song;
    },

    reset: () => {
      const library = this.ui.libraryPage;
      if (!library) return null;

      Object.assign(library, {
        view: "overview",
        filter: this.route.filter(),
        sort: "recent",
        mode: "grid",
        query: "",
      });

      return library;
    },

    library: (parts) => {
      const library = this.parse.reset();
      if (!library || !parts.length) return;

      const [section, value] = parts;
      const { views } = AppNavigator.settings;

      if (section === "top" && value && views.includes(value)) {
        library.view = value;
        library.sort = "mostPlayed";
        return;
      }

      if (section === "mostplayed") {
        library.view = "songs";
        library.sort = "mostPlayed";
        return;
      }

      if (section === "artists" && value === "all") {
        library.view = "artists";
        return;
      }

      const filters = {
        artists: { view: "artists", type: "artist" },
        genres: { view: "genres", type: "genre" },
        year: { view: "albums", type: "year" },
        decade: { view: "albums", type: "decade" },
      };

      if (value && Object.hasOwn(filters, section)) {
        const { view, type } = filters[section];
        library.view = view;
        library.filter = this.route.filter(type, value, type === "decade" ? `${value}s` : value);
        return;
      }

      if (views.includes(section)) library.view = section;
    },

    discover: (parts) => {
      const library = this.parse.reset();
      const [view] = parts;

      if (library && AppNavigator.settings.discovery.includes(view)) {
        library.view = view;
      }
    },
  };

  sync = {
    all: () => {
      this.sync.title();
      this.sync.nav();
      this.sync.crumbs();
    },

    capitalize: (value) => value.charAt(0).toUpperCase() + value.slice(1),

    nav: () => {
      const page = this.state.currentPage;
      const target = AppNavigator.settings.playlists.includes(page) ? "playlists" : page;

      document.querySelectorAll(AppNavigator.settings.selectors.nav).forEach((link) => {
        link.classList.toggle(StateClasses.ACTIVE, link.dataset.nav === target);
      });
    },

    title: () => {
      const state = this.state;
      const tab = this.sync.capitalize(state.favoritesTab || "songs");
      const artist = state.artistId ? state.getArtistById(state.artistId) : null;
      const album = state.selectedAlbumId ? state.getAlbumById(state.selectedAlbumId) : null;
      const name = state.selectedPlaylistName;
      const titles = {
        home: "Home",
        library: "Library",
        favorites: `Favorites / ${tab}`,
        playlists: name ? `Playlist: ${name}` : "Playlists",
        editPlaylist: name ? `Edit: ${name}` : "Playlists",
        createPlaylist: "New Playlist",
        artist: artist ? (album ? `${artist.artist} / ${album.album}` : artist.artist) : null,
      };

      const title = Object.hasOwn(titles, state.currentPage) ? titles[state.currentPage] : null;
      document.title = title == null ? "MyBeats" : `MyBeats â€” ${title}`;
    },

    crumbs: () => {
      const container = DOM.id(ElementIds.BREADCRUMB_ITEMS);
      if (!container) return;

      const crumbs = this.sync.trail();
      const existing = container.querySelectorAll(".item, .sep");

      if (existing.length) {
        existing.forEach((item) => item.classList.add("removing"));
        setTimeout(() => this.sync.render(container, crumbs), 350);
      } else {
        this.sync.render(container, crumbs);
      }
    },

    render: (container, crumbs) => {
      if (!crumbs.length) {
        container.innerHTML = '<span class="item active">Home</span>';
        return;
      }

      container.innerHTML = crumbs.map((crumb, index) => {
        const last = index === crumbs.length - 1;

        return `
          <span class="item ${last ? "active" : ""}" style="--i: ${index};">
            ${crumb}
          </span>
          ${last ? "" : `<span class="sep" style="--i: ${index};">â€º</span>`}
        `;
      }).join("");
    },

    trail: () => {
      const state = this.state;
      const name = state.selectedPlaylistName;
      const trails = {
        home: () => ["Home"],
        library: () => ["Library", ...this.sync.library(this.ui.libraryPage)],
        favorites: () => ["Library", "Favorites", this.sync.capitalize(state.favoritesTab || "songs")],
        playlists: () => ["Library", "Playlists", ...(name ? [name] : [])],
        createPlaylist: () => ["Library", "Playlists", "New"],
        editPlaylist: () => ["Library", "Playlists", ...(name ? [name] : []), "Edit"],
        artist: () => ["Artists", ...[state.artistPageName, state.selectedAlbumName].filter(Boolean)],
      };

      return Object.hasOwn(trails, state.currentPage) ? trails[state.currentPage]() : [];
    },

    library: (library) => {
      if (!library) return [];

      const view = library.view || "overview";
      const sort = library.sort || "recent";
      const filter = library.filter || this.route.filter();

      if (sort === "mostPlayed") {
        return ["albums", "artists"].includes(view)
          ? ["Top", this.sync.capitalize(view)]
          : ["Most Played"];
      }

      if (view === "overview") return [];

      const crumbs = [this.sync.capitalize(view)];

      if (view === "artists" && filter.type === "all" && filter.value === null) {
        crumbs.push("All");
      } else if (filter.type !== "all" && filter.label) {
        crumbs.push(filter.label);
      }

      return crumbs;
    },

    toggle: () => {
      const nav = document.querySelector(AppNavigator.settings.selectors.crumbs);
      if (!nav) return;

      this.status.hidden = !this.status.hidden;
      nav.classList.toggle("hide", this.status.hidden);
    },
  };

  go(page, options) { return this.route.go(page, options); }
  pathFor(page, options) { return this.route.build(page, options); }
  goHome() { return this.pages.home(); }
  goLibrary(options) { return this.pages.library(options); }
  goFavorites(tab) { return this.pages.favorites(tab); }
  goPlaylists() { return this.pages.playlists(); }
  goPlaylist(id) { return this.pages.playlist(id); }
  goEditPlaylist(id) { return this.pages.edit(id); }
  goCreatePlaylist() { return this.pages.create(); }
  goArtist(artistId, albumId) { return this.pages.artist(artistId, albumId); }
  goTo(page, artistId, albumId) { return this.route.go(page, { artistId, albumId }); }
  switchAlbum(artistId, albumId) { return this.album.swap(artistId, albumId); }
  syncFromUrl() { return this.history.sync(); }
  syncWithUrl() { return this.history.sync(); }
  onPopState() { return this.history.pop(); }
  handlePopState() { return this.history.pop(); }
  setUrl(page, artistId, albumId) { return this.history.set(page, artistId, albumId); }
  normalizePath(path) { return this.history.normalize(path); }
  updateActiveNav() { return this.sync.nav(); }
  updateTitle() { return this.sync.title(); }
  updateBreadcrumbs() { return this.sync.crumbs(); }
  getBreadcrumbs() { return this.sync.trail(); }
  toggleBreadcrumb() { return this.sync.toggle(); }

  _libraryPath(options) { return this.route.library(options); }
  _resolveRouteTargets(options) { return this.route.resolve(options); }
  _pageTransition(page, options) { return this.route.transition(page, options); }
  _commit(page, options) { return this.route.commit(page, options); }
  _swapArtistSections(artist, album) { return this.album.render(artist, album); }
  _normalize(path) { return this.history.normalize(path); }
  _push(url, entry) { return this.history.push(url, entry); }
  _parsePlaylist(parts, song) { return this.parse.playlist(parts, song); }
  _parseArtist(parts, song) { return this.parse.artist(parts, song); }
  _parseLibrary(parts) { return this.parse.library(parts); }
  _parseDiscover(parts) { return this.parse.discover(parts); }
  _renderCrumbs(container, crumbs) { return this.sync.render(container, crumbs); }
  _libraryCrumbs(library) { return this.sync.library(library); }

  get _activeGroup() { return this.status.group; }
  set _activeGroup(value) { this.status.group = value; }
  get _navigating() { return this.status.navigating; }
  set _navigating(value) { this.status.navigating = value; }
  get _breadcrumbHidden() { return this.status.hidden; }
  set _breadcrumbHidden(value) { this.status.hidden = value; }

  static get ALBUM_SPINNER() { return AppNavigator.settings.album; }
  static set ALBUM_SPINNER(value) { AppNavigator.settings.album = value; }
  static get ALBUM_SWAP_MS() { return AppNavigator.settings.duration; }
  static set ALBUM_SWAP_MS(value) { AppNavigator.settings.duration = value; }
}