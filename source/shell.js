class AppShell {
  static settings = {
    railControls: [
      ElementIds.RAIL_TOGGLE,
      ElementIds.RAIL_NEXT,
      ElementIds.RAIL_PREV,
      ElementIds.RAIL_SHUFFLE,
    ],
    attempts: 120,
    retry: 50,
    artists: 4,
    day: 86400000,
  };

  ui = null;

  status = {
    bound: false,
    railSongId: null,
    topArtists: [],
  };

  lifecycle = {
    start: (attempts = 0) => {
      if (window.uiManager) {
        this.ui = window.uiManager;
        this.lifecycle.init();
        return;
      }

      if (attempts < AppShell.settings.attempts) {
        setTimeout(() => this.lifecycle.start(attempts + 1), AppShell.settings.retry);
      }
    },

    init: () => {
      this.actions.bind();
      this.navigation.sync(this.ui.state.currentPage || "home");
      this.artists.render();
      this.rail.player();

      window.addEventListener(Events.PAGE_CHANGED, (event) => {
        this.navigation.sync(event.detail?.page || this.ui.state.currentPage);
      });

      window.addEventListener(Events.FAVORITES_CHANGED, () => this.artists.syncFollow());
      window.addEventListener(Events.LIBRARY_CHANGED, () => this.artists.render());
      window.addEventListener(Events.THEME_CHANGED, () => this.theme.sync());

      this.theme.sync();
    },
  };

  actions = {
    bind: () => {
      if (this.status.bound) return;

      this.status.bound = true;

      document.addEventListener("click", (event) => {
        const shellButton = event.target.closest("[data-shell-action]");

        if (shellButton) {
          event.preventDefault();
          this.actions.run(shellButton.dataset.shellAction);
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
          this.artists.toggleFollow(follow.dataset.artistId);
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
        if (!logo) return;

        event.preventDefault();
        this.ui.navigate("home");
      });

      this.actions.on(ElementIds.RAIL_TOGGLE, () => this.ui.audioPlayer.togglePlay());
      this.actions.on(ElementIds.RAIL_NEXT, () => this.ui.audioPlayer.skipForward());
      this.actions.on(ElementIds.RAIL_PREV, () => this.ui.audioPlayer.skipBack());
      this.actions.on(ElementIds.RAIL_SHUFFLE, () => this.ui.audioPlayer.toggleShuffle());
      this.actions.on(ElementIds.RAIL_FAVOURITE, () => {
        const song = this.ui.state.currentSong;

        if (song) this.ui.toggleFavAndReRender(song.id);

        this.rail.player();
      });
    },

    on: (id, handler) => {
      const element = DOM.id(id);
      if (!element) return;

      element.addEventListener("click", (event) => {
        event.preventDefault();
        handler(event);
      });
    },

    run: (action) => {
      const ui = this.ui;
      const actions = {
        "go-home": () => ui.navigate("home"),
        "new-playlist": () => ui.createPlaylist(),
        "toggle-theme": () => {
          Prefs.applyTheme(Prefs.nextToggle());
          this.theme.sync();
        },
        "open-settings": () => ui.showSettingsModal?.(),
        "open-search": () => ui.openSearch?.(),
        "open-drawer": () => {
          if (ui.state.currentSong) ui.openPlayerDrawer?.();
        },
        "shuffle-play": () => this.shuffle(),
      };

      if (Object.hasOwn(actions, action)) actions[action]();
    },
  };

  navigation = {
    sync: (page) => {
      const routes = {
        home: "home",
        artist: "home",
        library: "library",
        favorites: "favorites",
        playlists: "playlists",
        playlist: "playlists",
        createPlaylist: "playlists",
        editPlaylist: "playlists",
      };
      const active = routes[page] || "home";

      DOM.all("nav [data-nav]").forEach((button) => {
        button.classList.toggle(StateClasses.ACTIVE, button.dataset.nav === active);
      });
    },
  };

  theme = {
    sync: () => {
      const theme = document.documentElement.getAttribute("data-theme");
      const dark = theme !== "light" && theme !== "bloom";

      DOM.all('[data-shell-action="toggle-theme"]').forEach((button) => {
        button.classList.toggle("is-light", !dark);
        button.setAttribute(
          "aria-label",
          dark ? "Switch to light theme" : "Switch to dark theme"
        );
      });
    },
  };

  artists = {
    pick: () => {
      const index = window.MusicStore?.index || [];
      if (!index.length) return [];

      const day = Math.floor(Date.now() / AppShell.settings.day);
      const offset = day % index.length;
      const rotated = [...index.slice(offset), ...index.slice(0, offset)];

      return rotated.slice(0, AppShell.settings.artists);
    },

    render: () => {
      const host = DOM.id(ElementIds.RAIL_TOP_ARTISTS);
      if (!host) return;

      this.status.topArtists = this.artists.pick();

      if (!this.status.topArtists.length) {
        host.innerHTML = `<p class="railArtistsEmpty">Artists will appear here once your library loads.</p>`;
        return;
      }

      host.innerHTML = this.status.topArtists
        .map((entry) => this.artists.row(entry))
        .join("");
    },

    row: (entry) => {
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
    },

    syncFollow: () => {
      DOM.all(".railFollow[data-artist-id]").forEach((button) => {
        const following = !!this.ui.favorites?.isArtist?.(button.dataset.artistId);

        button.classList.toggle("is-following", following);
        button.textContent = following ? "Following" : "Follow";
      });
    },

    toggleFollow: (artistId) => {
      if (!artistId || !this.ui.favorites?.toggleArtist) return;

      Promise.resolve(this.ui.favorites.toggleArtist(artistId)).then(() => {
        this.artists.syncFollow();
      });
    },
  };

  rail = {
    player: () => {
      const state = this.ui?.state;
      if (!state) return;

      const song = state.currentSong;
      const card = DOM.id(ElementIds.RAIL_PLAYER_CARD);
      if (!card) return;

      const art = DOM.id(ElementIds.RAIL_PLAYER_ART);
      const title = DOM.id(ElementIds.RAIL_PLAYER_TITLE);
      const artist = DOM.id(ElementIds.RAIL_PLAYER_ARTIST);
      const toggleIcon = DOM.id(ElementIds.RAIL_TOGGLE_ICON);
      const favButton = DOM.id(ElementIds.RAIL_FAVOURITE);
      const shuffleButton = DOM.id(ElementIds.RAIL_SHUFFLE);
      const songChanged = song && String(song.id) !== String(this.status.railSongId);

      this.status.railSongId = song ? song.id : null;

      this.rail.artwork(art, song, songChanged);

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

      AppShell.settings.railControls.forEach((id) => {
        const element = DOM.id(id);
        if (element) element.toggleAttribute("disabled", !song);
      });

      this.rail.progress();
    },

    artwork: (art, song, songChanged) => {
      if (!art) return;

      const src = song ? song.coverUrl || Config.DEFAULT_COVER : Config.DEFAULT_COVER;
      if (art.getAttribute("src") === src) return;

      if (songChanged && song) art.classList.remove("rail-art-in");

      art.src = src;

      if (songChanged && song) {
        requestAnimationFrame(() => art.classList.add("rail-art-in"));
      }
    },

    progress: (percentage, current, total) => {
      const state = this.ui?.state;
      if (!state) return;

      const width = percentage
        ?? `${state.duration ? (state.currentTime / state.duration) * 100 : 0}%`;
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
    },
  };

  shuffle = async () => {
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
  };

  start(attempts) { return this.lifecycle.start(attempts); }
  init() { return this.lifecycle.init(); }
  bindActions() { return this.actions.bind(); }
  on(id, handler) { return this.actions.on(id, handler); }
  handleAction(action) { return this.actions.run(action); }
  syncActiveNav(page) { return this.navigation.sync(page); }
  syncThemeIcon() { return this.theme.sync(); }
  renderTopArtists() { return this.artists.render(); }
  pickTopArtists() { return this.artists.pick(); }
  syncFollowStates() { return this.artists.syncFollow(); }
  toggleFollow(artistId) { return this.artists.toggleFollow(artistId); }
  syncRailPlayer() { return this.rail.player(); }
  syncRailProgress(percentage, current, total) { return this.rail.progress(percentage, current, total); }
  shufflePlay() { return this.shuffle(); }
}

window.appShell = new AppShell();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => window.appShell.start());
} else {
  window.appShell.start();
}
