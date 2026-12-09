/**
 * shell.js — Application shell
 * ---------------------------------------------------------------------------
 * Owns the persistent frame around the routed content:
 *
 *   1. AppShell          Responsive frame controller (singleton)
 *   2. Boot              Waits for the UIManager, then wires listeners
 *   3. Delegated actions data-shell-action / data-shell-nav handlers
 *   4. Navigation state  Sidebar and mobile active-link sync
 *   5. Theme             Toggle icon state
 *   6. Top artists rail  Daily artist rotation + follow buttons
 *   7. Rail player       Mini player card, artwork and progress
 *   8. Shuffle play      Random album playback from the library
 *
 * Depends on: map.js (Config, Events, ElementIds, StateClasses, DOM), Utils,
 * Prefs, and the shared `window.uiManager` instance created by boot.js.
 */

/** Rail transport buttons that are disabled while nothing is playing. */
const RAIL_CONTROL_IDS = [
  ElementIds.RAIL_TOGGLE,
  ElementIds.RAIL_NEXT,
  ElementIds.RAIL_PREV,
  ElementIds.RAIL_SHUFFLE,
];

// ////////////////////////////////////////////////////////////////////////
// AppShell
// ////////////////////////////////////////////////////////////////////////
class AppShell {
  constructor() {
    this.ui = null;
    this.bound = false;
    this.topArtists = [];
    this._railSongId = null;
  }

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------

  /** Poll briefly for the UIManager (created after the library loads). */
  start(attempts = 0) {
    if (window.uiManager) {
      this.ui = window.uiManager;
      this.init();
      return;
    }

    if (attempts < 120) {
      setTimeout(() => this.start(attempts + 1), 50);
    }
  }

  /** Wire shell listeners and render the initial rail state. */
  init() {
    this.bindActions();
    this.syncActiveNav(this.ui.state.currentPage || "home");
    this.renderTopArtists();
    this.syncRailPlayer();

    window.addEventListener(Events.PAGE_CHANGED, (event) => {
      this.syncActiveNav(event.detail?.page || this.ui.state.currentPage);
    });
    window.addEventListener(Events.FAVORITES_CHANGED, () => this.syncFollowStates());
    window.addEventListener(Events.LIBRARY_CHANGED, () => this.renderTopArtists());
    window.addEventListener(Events.THEME_CHANGED, () => this.syncThemeIcon());

    this.syncThemeIcon();
  }

  // ---------------------------------------------------------------------
  // Delegated actions
  // ---------------------------------------------------------------------

  /** Attach the single delegated click and keyboard listeners. */
  bindActions() {
    if (this.bound) return;
    this.bound = true;

    document.addEventListener("click", (event) => {
      const shellButton = event.target.closest("[data-shell-action]");
      if (shellButton) {
        event.preventDefault();
        this.handleAction(shellButton.dataset.shellAction, event);
        return;
      }

      const headerNav = event.target.closest("[data-shell-nav]");
      if (headerNav) {
        event.preventDefault();
        this.ui.navigate(headerNav.dataset.shellNav);
        return;
      }

      const follow = event.target.closest(".railFollow[data-artist-id]");
      if (follow) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleFollow(follow.dataset.artistId);
        return;
      }

      const artistRow = event.target.closest(".railArtist[data-artist-open]");
      if (artistRow) {
        if (event.target.closest(".railFollow")) return;
        event.preventDefault();
        this.ui.navigate("artist", artistRow.dataset.artistOpen);
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;

      const logo = event.target.closest?.('.logo[data-shell-action="go-home"]');
      if (logo) {
        event.preventDefault();
        this.ui.navigate("home");
      }
    });

    this.on(ElementIds.RAIL_TOGGLE, () => this.ui.audioPlayer.togglePlay());
    this.on(ElementIds.RAIL_NEXT, () => this.ui.audioPlayer.skipForward());
    this.on(ElementIds.RAIL_PREV, () => this.ui.audioPlayer.skipBack());
    this.on(ElementIds.RAIL_SHUFFLE, () => this.ui.audioPlayer.toggleShuffle());
    this.on(ElementIds.RAIL_FAVOURITE, () => {
      const song = this.ui.state.currentSong;
      if (song) {
        this.ui.toggleFavAndReRender?.(song.id) ?? this.ui.favorites.toggleSong(song);
      }
      this.syncRailPlayer(true);
    });
  }

  /** Bind a click handler to an element by id, if it exists. */
  on(id, fn) {
    const element = DOM.id(id);
    if (!element) return;

    element.addEventListener("click", (event) => {
      event.preventDefault();
      fn(event);
    });
  }

  /** Dispatch one `data-shell-action` value. */
  handleAction(action, event) {
    const ui = this.ui;

    switch (action) {
      case "go-home":
        ui.navigate("home");
        break;
      case "new-playlist":
        ui.createPlaylist?.() ?? window.createNewPlaylist?.();
        break;
      case "toggle-theme":
        Prefs.applyTheme(Prefs.nextToggle());
        this.syncThemeIcon();
        break;
      case "open-settings":
        ui.showSettingsModal?.();
        break;
      case "open-search":
        ui.openSearch?.();
        break;
      case "open-drawer":
        if (ui.state.currentSong) ui.openPlayerDrawer?.();
        break;
      case "shuffle-play":
        this.shufflePlay();
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------
  // Navigation state
  // ---------------------------------------------------------------------

  /** Highlight the nav link that matches the current page. */
  syncActiveNav(page) {
    const routeToNav = {
      home: "home",
      artist: "home",
      library: "library",
      favorites: "favorites",
      playlists: "playlists",
      playlist: "playlists",
      createPlaylist: "playlists",
      editPlaylist: "playlists",
    };

    const active = routeToNav[page] || "home";
    DOM.all("nav [data-nav]").forEach((button) => {
      button.classList.toggle(StateClasses.ACTIVE, button.dataset.nav === active);
    });
  }

  // ---------------------------------------------------------------------
  // Theme
  // ---------------------------------------------------------------------

  /** Reflect the current theme on every shell theme toggle. */
  syncThemeIcon() {
    const theme = document.documentElement.getAttribute("data-theme");
    const dark = theme !== "light" && theme !== "bloom";

    DOM.all('[data-shell-action="toggle-theme"]').forEach((button) => {
      button.classList.toggle("is-light", !dark);
      button.setAttribute(
        "aria-label",
        dark ? "Switch to light theme" : "Switch to dark theme"
      );
    });
  }

  // ---------------------------------------------------------------------
  // Top artists rail
  // ---------------------------------------------------------------------

  /** Pick four artists, rotating the starting point once per day. */
  pickTopArtists() {
    const index = window.MusicStore?.index || [];
    if (!index.length) return [];

    const day = Math.floor(Date.now() / 86400000);
    const offset = day % index.length;
    const rotated = [...index.slice(offset), ...index.slice(0, offset)];

    return rotated.slice(0, 4);
  }

  /** Render the top-artists rail. */
  renderTopArtists() {
    const host = DOM.id(ElementIds.RAIL_TOP_ARTISTS);
    if (!host) return;

    this.topArtists = this.pickTopArtists();

    if (!this.topArtists.length) {
      host.innerHTML = `<p class="railArtistsEmpty">Artists will appear here once your library loads.</p>`;
      return;
    }

    host.innerHTML = this.topArtists.map((entry) => this._artistRow(entry)).join("");
  }

  _artistRow(entry) {
    const id = String(entry.id ?? "");
    const name = Utils.esc(entry.artist || entry.name || "Unknown");
    const genre = Utils.esc(entry.genre || "Artist");
    const img = window.MusicStore?.portraitUrl?.(entry.portrait) || entry.imageUrl || "";
    const following = this.ui.favorites?.isArtist?.(id);

    return `
      <div class="railArtist" data-artist-open="${Utils.esc(id)}" role="button" tabindex="0" aria-label="Open ${name}">
        <img class="railArtistArt" src="${Utils.esc(img)}" alt="${name}" loading="lazy" onerror="this.style.visibility='hidden'">
        <span class="railArtistMeta">
          <span class="railArtistName">${name}</span>
          <span class="railArtistGenre">${genre}</span>
        </span>
        <button type="button" class="railFollow${following ? " is-following" : ""}" data-artist-id="${Utils.esc(id)}">
          ${following ? "Following" : "Follow"}
        </button>
      </div>
    `;
  }

  /** Refresh Follow/Following labels after a favourites change. */
  syncFollowStates() {
    DOM.all(".railFollow[data-artist-id]").forEach((button) => {
      const following = !!this.ui.favorites?.isArtist?.(button.dataset.artistId);
      button.classList.toggle("is-following", following);
      button.textContent = following ? "Following" : "Follow";
    });
  }

  toggleFollow(artistId) {
    if (!artistId || !this.ui.favorites?.toggleArtist) return;

    Promise.resolve(this.ui.favorites.toggleArtist(artistId)).then(() => {
      this.syncFollowStates();
    });
  }

  // ---------------------------------------------------------------------
  // Rail player
  // ---------------------------------------------------------------------

  /** Reflect the current song and playback state in the rail player card. */
  syncRailPlayer(force = false) {
    const state = this.ui?.state;
    if (!state) return;

    const song = state.currentSong;
    const art = DOM.id(ElementIds.RAIL_PLAYER_ART);
    const title = DOM.id(ElementIds.RAIL_PLAYER_TITLE);
    const artist = DOM.id(ElementIds.RAIL_PLAYER_ARTIST);
    const toggleIcon = DOM.id(ElementIds.RAIL_TOGGLE_ICON);
    const favButton = DOM.id(ElementIds.RAIL_FAVOURITE);
    const shuffleButton = DOM.id(ElementIds.RAIL_SHUFFLE);
    const card = DOM.id(ElementIds.RAIL_PLAYER_CARD);
    if (!card) return;

    const songChanged = song && String(song.id) !== String(this._railSongId);
    this._railSongId = song ? song.id : null;

    this._syncRailArtwork(art, song, songChanged);

    if (title) title.textContent = song ? song.title : "Nothing playing";
    if (artist) {
      artist.textContent = song
        ? state.getArtistById?.(song.artistId)?.artist || song.artist || "Unknown artist"
        : "Pick something you love";
    }

    if (toggleIcon) {
      toggleIcon.innerHTML = state.isPlaying
        ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>'
        : '<path d="M8 5v14l11-7z"/>';
    }

    if (favButton) {
      const isFavorite = song ? !!this.ui.favorites?.isSong?.(song.id) : false;
      favButton.classList.toggle(StateClasses.IS_FAVORITE, isFavorite);
      favButton.toggleAttribute("disabled", !song);
    }

    if (shuffleButton) {
      shuffleButton.classList.toggle("is-on", !!state.isShuffled);
    }

    RAIL_CONTROL_IDS.forEach((id) => {
      const element = DOM.id(id);
      if (element) element.toggleAttribute("disabled", !song);
    });

    this.syncRailProgress();
  }

  _syncRailArtwork(art, song, songChanged) {
    if (!art) return;

    const src = song ? song.coverUrl || Config.DEFAULT_COVER : Config.DEFAULT_COVER;
    if (art.getAttribute("src") === src) return;

    if (songChanged && song) art.classList.remove("rail-art-in");
    art.src = src;

    if (songChanged && song) {
      requestAnimationFrame(() => art.classList.add("rail-art-in"));
    }
  }

  /** Update the rail progress bar and time labels. */
  syncRailProgress(percentage, current, total) {
    const state = this.ui?.state;
    if (!state) return;

    const width =
      percentage ?? `${state.duration ? (state.currentTime / state.duration) * 100 : 0}%`;

    const fill = DOM.id(ElementIds.RAIL_PLAYER_PROGRESS);
    if (fill) fill.style.width = width;

    const currentLabel = DOM.id(ElementIds.RAIL_TIME_CURRENT);
    if (currentLabel) {
      currentLabel.textContent = current ?? state.formatTime(state.currentTime);
    }

    const durationLabel = DOM.id(ElementIds.RAIL_TIME_DURATION);
    if (durationLabel) {
      durationLabel.textContent = total ?? state.formatTime(state.duration);
    }
  }

  // ---------------------------------------------------------------------
  // Shuffle play
  // ---------------------------------------------------------------------

  /** Load a random album and start playing it shuffled. */
  async shufflePlay() {
    const index = window.MusicStore?.index || [];
    if (!index.length) return;

    const button = document.querySelector('[data-shell-action="shuffle-play"]');
    button?.classList.add(StateClasses.IS_BUSY);

    try {
      const pick = index[Math.floor(Math.random() * index.length)];
      const artist = await window.MusicStore.loadArtist(pick.id).catch(() => null);
      const albumStub = artist?.albums?.length
        ? artist.albums[Math.floor(Math.random() * artist.albums.length)]
        : null;
      if (!albumStub) return;

      const album = await window.MusicStore.loadAlbum(artist.id, albumStub.id).catch(() => null);
      const songs = (album?.songs || [])
        .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
        .filter(Boolean);
      if (!songs.length) return;

      const shuffled = Utils.shuffle(songs);
      this.ui.audioPlayer.playSong(shuffled[0], shuffled, true, "shuffle-play");
    } finally {
      button?.classList.remove(StateClasses.IS_BUSY);
    }
  }
}

// ////////////////////////////////////////////////////////////////////////
// Singleton
// ////////////////////////////////////////////////////////////////////////
window.appShell = new AppShell();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => window.appShell.start());
} else {
  window.appShell.start();
}
