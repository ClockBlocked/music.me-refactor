/**
 * shell.js — Application shell
 * ---------------------------------------------------------------------------
 * Owns the persistent frame around the routed content:
 *
 *   1. AppShell          Responsive frame controller (singleton, app scope)
 *   2. Delegated actions data-shell-action / data-shell-nav / data-nav
 *   3. Navigation state  Sidebar and mobile active-link sync
 *   4. Theme             Toggle icon state
 *   5. Top artists rail  Daily artist rotation + follow buttons
 *   6. Rail player       Mini player card, artwork and progress
 *   7. Shuffle play      Random album playback from the library
 *
 * Every listener, subscription and animation frame belongs to `shell` scope.
 * Boot attaches the shell through the sticky `libraryready` application event.
 */

const RAIL_CONTROL_IDS = [
  ElementIds.RAIL_TOGGLE,
  ElementIds.RAIL_NEXT,
  ElementIds.RAIL_PREV,
  ElementIds.RAIL_SHUFFLE,
];

class AppShell {
  constructor() {
    this.ui = null;
    this.scope = AppEvents.scope("shell");
    this.attached = false;
    this.topArtists = [];
    this.railSongId = null;
    this.start();
  }

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------
  start() {
    const attach = () => {
      if (this.attached || !window.uiManager) return;
      this.ui = window.uiManager;
      this.init();
    };
    if (window.uiManager) attach();
    else this.scope.on(Events.LIBRARY_READY, attach, { replay: true });
  }

  init() {
    if (this.attached) return;
    this.attached = true;
    this.bindActions();
    this.bindTransport();
    this.bindArtistRail();

    this.scope.on(Events.PAGE_CHANGE, (event) => {
      this.syncActiveNav(event.detail?.page || this.ui.state.currentPage);
    });
    this.scope.on(Events.FAVORITE_CHANGE, () => {
      this.syncFollowStates();
      this.syncRailFavourite();
    });
    this.scope.on(Events.THEME_CHANGE, () => this.syncThemeIcon());
    this.scope.on(Events.LIBRARY_READY, () => this.renderTopArtists());
    this.scope.on(Events.SONG_CHANGE, () => this.syncRailPlayer());
    this.scope.on(Events.PLAYBACK_STATE, (event) => {
      const reason = event.detail?.reason;
      if (["play", "pause", "ended", "buffering", "buffered", "error", "shuffle", "repeat", "volume"].includes(reason)) {
        this.syncRailPlayer();
      }
    });
    this.scope.on(Events.PROGRESS, (event) => {
      const detail = event.detail || {};
      const percent = Number.isFinite(detail.percent) ? `${detail.percent}%` : undefined;
      this.syncRailProgress(percent, detail.currentTime, detail.duration);
    });
    this.scope.on(Events.QUEUE_CHANGE, () => this.syncRailPlayer());

    this.syncActiveNav(this.ui.state.currentPage || "home");
    this.renderTopArtists();
    this.syncRailPlayer();
    this.syncThemeIcon();
  }

  // ---------------------------------------------------------------------
  // Delegated actions
  // ---------------------------------------------------------------------
  bindActions() {
    this.scope.listen(document, "click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const shellButton = target.closest("[data-shell-action]");
      if (shellButton) {
        event.preventDefault();
        this.handleAction(shellButton.dataset.shellAction, event);
        return;
      }

      const headerNav = target.closest("[data-shell-nav]");
      if (headerNav) {
        event.preventDefault();
        this.navigate(headerNav.dataset.shellNav);
        return;
      }

      const navLink = target.closest("nav [data-nav]");
      if (navLink) {
        event.preventDefault();
        this.navigate(navLink.dataset.nav);
        return;
      }

      const follow = target.closest(".railFollow[data-artist-id]");
      if (follow) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleFollow(follow.dataset.artistId);
        return;
      }

      const artistRow = target.closest(".railArtist[data-artist-open]");
      if (artistRow) {
        event.preventDefault();
        this.ui.navigate("artist", { artistId: artistRow.dataset.artistOpen });
      }
    });

    this.scope.listen(document, "keydown", (event) => {
      if (event.key !== " " || event.repeat) return;
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest("[data-shell-action], [data-shell-nav]");
      if (!control || /^(BUTTON|INPUT|TEXTAREA|SELECT)$/.test(control.tagName)) return;
      event.preventDefault();
      if (control.dataset.shellNav) this.navigate(control.dataset.shellNav);
      else this.handleAction(control.dataset.shellAction, event);
    });
  }

  navigate(page) {
    if (!page) return;
    if (page === "playlists") {
      this.ui.state.selectedPlaylistId = null;
      this.ui.state.selectedPlaylistName = null;
    }
    this.ui.navigate(page);
  }

  handleAction(action, event) {
    const ui = this.ui;
    switch (action) {
      case "go-home":
        ui.navigate("home");
        break;
      case "new-playlist":
        ui.createPlaylist();
        break;
      case "toggle-theme":
        Prefs.applyTheme(Prefs.nextToggle());
        break;
      case "open-settings":
        ui.showSettingsModal();
        break;
      case "open-search":
        ui.openSearch("shell");
        break;
      case "open-drawer":
        if (ui.state.currentSong) ui.openPlayerDrawer();
        break;
      case "shuffle-play":
        event?.preventDefault();
        this.shufflePlay();
        break;
      default:
        break;
    }
  }

  bindTransport() {
    const bind = (id, handler) => {
      const element = DOM.id(id);
      if (!element) return;
      this.scope.listen(element, "click", (event) => {
        event.preventDefault();
        handler(event);
      });
    };
    bind(ElementIds.RAIL_TOGGLE, () => this.ui.audioPlayer.togglePlay());
    bind(ElementIds.RAIL_NEXT, () => this.ui.audioPlayer.skipForward());
    bind(ElementIds.RAIL_PREV, () => this.ui.audioPlayer.skipBack());
    bind(ElementIds.RAIL_SHUFFLE, () => this.ui.audioPlayer.toggleShuffle());
    bind(ElementIds.RAIL_FAVOURITE, () => {
      const song = this.ui.state.currentSong;
      if (song) window.favoritesPlaylists?.toggleSong(song);
    });
  }

  // ---------------------------------------------------------------------
  // Navigation and theme
  // ---------------------------------------------------------------------
  syncActiveNav(page) {
    const routeToNav = {
      home: "home",
      artist: "home",
      library: "library",
      favorites: "favorites",
      playlists: "playlists",
      createPlaylist: "playlists",
      editPlaylist: "playlists",
    };
    const active = routeToNav[page] || "home";
    DOM.all("nav [data-nav]").forEach((button) => {
      button.classList.toggle(StateClasses.ACTIVE, button.dataset.nav === active);
    });
  }

  syncThemeIcon() {
    const theme = document.documentElement.getAttribute("data-theme");
    const dark = theme !== "light" && theme !== "bloom";
    DOM.all('[data-shell-action="toggle-theme"]').forEach((button) => {
      button.classList.toggle("is-light", !dark);
      button.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    });
  }

  // ---------------------------------------------------------------------
  // Top artists rail
  // ---------------------------------------------------------------------
  bindArtistRail() {
    const host = DOM.id(ElementIds.RAIL_TOP_ARTISTS);
    if (!host) return;
    this.scope.listen(host, "error", (event) => {
      const img = event.target;
      if (img instanceof HTMLImageElement) img.style.visibility = "hidden";
    }, { capture: true });
  }

  pickTopArtists() {
    const index = window.MusicStore?.index || [];
    if (!index.length) return [];
    const day = Math.floor(Date.now() / 86400000);
    const offset = day % index.length;
    const rotated = [...index.slice(offset), ...index.slice(0, offset)];
    return rotated.slice(0, 4);
  }

  renderTopArtists() {
    const host = DOM.id(ElementIds.RAIL_TOP_ARTISTS);
    if (!host) return;
    this.topArtists = this.pickTopArtists();
    if (!this.topArtists.length) {
      host.innerHTML = `<p class="railArtistsEmpty">Artists will appear here once your library loads.</p>`;
      return;
    }
    host.innerHTML = this.topArtists.map((entry) => this.artistRow(entry)).join("");
  }

  artistRow(entry) {
    const id = String(entry.id ?? "");
    const name = Utils.esc(entry.artist || entry.name || "Unknown");
    const genre = Utils.esc(entry.genre || "Artist");
    const img = window.MusicStore?.portraitUrl?.(entry.portrait) || entry.imageUrl || Config.DEFAULT_COVER;
    const following = this.ui?.favorites?.isArtist?.(id);
    return `
      <div class="railArtist" data-artist-open="${Utils.esc(id)}" role="button" tabindex="0" aria-label="Open ${name}">
        <img class="railArtistArt" src="${Utils.esc(img)}" alt="${name}" loading="lazy" decoding="async">
        <span class="railArtistMeta">
          <span class="railArtistName">${name}</span>
          <span class="railArtistGenre">${genre}</span>
        </span>
        <button type="button" class="railFollow${following ? " is-following" : ""}" data-artist-id="${Utils.esc(id)}">
          ${following ? "Following" : "Follow"}
        </button>
      </div>`;
  }

  syncFollowStates() {
    DOM.all(".railFollow[data-artist-id]").forEach((button) => {
      const following = !!this.ui?.favorites?.isArtist?.(button.dataset.artistId);
      button.classList.toggle("is-following", following);
      button.textContent = following ? "Following" : "Follow";
    });
  }

  toggleFollow(artistId) {
    if (!artistId) return;
    window.favoritesPlaylists?.toggleArtist(artistId);
  }

  // ---------------------------------------------------------------------
  // Rail player
  // ---------------------------------------------------------------------
  syncRailFavourite() {
    const favButton = DOM.id(ElementIds.RAIL_FAVOURITE);
    const song = this.ui?.state?.currentSong;
    if (!favButton) return;
    const isFavorite = song ? !!this.ui.favorites?.isSong?.(song.id) : false;
    favButton.classList.toggle(StateClasses.IS_FAVORITE, isFavorite);
    favButton.toggleAttribute("disabled", !song);
  }

  syncRailPlayer() {
    const state = this.ui?.state;
    if (!state) return;
    const song = state.currentSong;
    const art = DOM.id(ElementIds.RAIL_PLAYER_ART);
    const title = DOM.id(ElementIds.RAIL_PLAYER_TITLE);
    const artist = DOM.id(ElementIds.RAIL_PLAYER_ARTIST);
    const toggleIcon = DOM.id(ElementIds.RAIL_TOGGLE_ICON);
    const shuffleButton = DOM.id(ElementIds.RAIL_SHUFFLE);
    const card = DOM.id(ElementIds.RAIL_PLAYER_CARD);
    if (!card) return;

    const songChanged = song && String(song.id) !== String(this.railSongId);
    this.railSongId = song ? song.id : null;
    this.syncRailArtwork(art, song, songChanged);

    if (title) title.textContent = song ? song.title : "Nothing playing";
    if (artist) {
      artist.textContent = song
        ? state.getArtistById?.(song.artistId)?.artist || song.artist || "Unknown artist"
        : "Pick something you love";
    }
    if (toggleIcon) {
      toggleIcon.innerHTML = state.isPlaying
        ? '<path d="M6 4h4v16H6zM14 4h4v16H6z"/>'
        : '<path d="M8 5v14l11-7z"/>';
    }
    this.syncRailFavourite();
    if (shuffleButton) shuffleButton.classList.toggle("is-on", !!state.isShuffled);

    RAIL_CONTROL_IDS.forEach((id) => {
      const element = DOM.id(id);
      if (element) element.toggleAttribute("disabled", !song);
    });
    this.syncRailProgress();
  }

  syncRailArtwork(art, song, songChanged) {
    if (!art) return;
    const src = song ? song.coverUrl || Config.DEFAULT_COVER : Config.DEFAULT_COVER;
    if (art.getAttribute("src") === src) return;
    if (songChanged && song) art.classList.remove("rail-art-in");
    art.src = src;
    if (songChanged && song) {
      this.scope.frame(() => art.classList.add("rail-art-in"));
    }
  }

  syncRailProgress(percentage, current, total) {
    const state = this.ui?.state;
    if (!state) return;
    const width = percentage ?? `${state.duration ? (state.currentTime / state.duration) * 100 : 0}%`;
    const fill = DOM.id(ElementIds.RAIL_PLAYER_PROGRESS);
    if (fill) fill.style.width = width;
    const currentLabel = DOM.id(ElementIds.RAIL_TIME_CURRENT);
    if (currentLabel) currentLabel.textContent = state.formatTime(current ?? state.currentTime);
    const durationLabel = DOM.id(ElementIds.RAIL_TIME_DURATION);
    if (durationLabel) durationLabel.textContent = state.formatTime(total ?? state.duration);
  }

  // ---------------------------------------------------------------------
  // Shuffle play
  // ---------------------------------------------------------------------
  async shufflePlay() {
    const index = window.MusicStore?.index || [];
    if (!index.length) return;
    const buttons = DOM.all('[data-shell-action="shuffle-play"]');
    buttons.forEach((button) => button.classList.add(StateClasses.IS_BUSY));
    try {
      const pick = index[Math.floor(Math.random() * index.length)];
      const artist = await window.MusicStore.loadArtist(pick.id).catch(() => null);
      const albumStub = artist?.albums?.length
        ? artist.albums[Math.floor(Math.random() * artist.albums.length)]
        : null;
      if (!albumStub) {
        this.ui?.state?.showToast("No albums available for shuffle play", "warning");
        return;
      }
      const album = await window.MusicStore.loadAlbum(artist.id, albumStub.id).catch(() => null);
      const songs = (album?.songs || [])
        .map((song) => window.MusicStore.songCache.get(String(song.id)) || song)
        .filter(Boolean);
      if (!songs.length) {
        this.ui?.state?.showToast("This album has no playable songs", "warning");
        return;
      }
      const shuffled = Utils.shuffle(songs);
      this.ui.audioPlayer.playSong(shuffled[0], shuffled, true, "shuffle-play");
    } finally {
      buttons.forEach((button) => button.classList.remove(StateClasses.IS_BUSY));
    }
  }
}

window.appShell = new AppShell();
