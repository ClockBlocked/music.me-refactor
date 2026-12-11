class Artists {
  static settings = {
    similar: {
      rows: 3,
      perRow: 4,
      directions: [
        { direction: "left", duration: 40 },
        { direction: "right", duration: 45 },
        { direction: "left", duration: 35 },
      ],
    },
    retry: { attempts: 60, delay: 50 },
    pin: { fallback: 56, offset: 2 },
    popover: { blur: 8, dim: 0.4, size: 18, minDuration: 250, delay: 60 },
  };

  constructor(ui) {
    this.ui = ui;
  }

  status = {
    tabsScrollHandler: null,
    tabsRaf: null,
    pinned: false,
  };

  views = {
    root: () => document.querySelector('[data-page="artist"]'),
    shell: () => this.views.root()?.querySelector(".artist-shell"),
    tabs: () => this.views.root()?.querySelector(".albumTabsBar"),
    sentinel: () => this.views.root()?.querySelector(".albumTabsSentinel"),
  };

  markup = {
    page: () => `
      <div class="artist-page" data-page="artist">
        <div class="artist-shell">
          <div class="artist-loading" style="padding: 4rem 1rem; text-align: center; opacity: 0.7;">Loading artist…</div>
        </div>
      </div>
    `,

    full: (artist, album) => {
      const similar = artist.similar || [];
      const { perRow, rows } = Artists.settings.similar;
      const groups = Array.from({ length: rows }, (_, index) =>
        similar.slice(index * perRow, (index + 1) * perRow)
      );

      return `
      ${this.markup.header(artist)}
      <div class="albumTabsSentinel" aria-hidden="true"></div>
      ${this.markup.tabs(artist, album)}
      <div class="artist-heroBody">
        <div class="hero-stage">
          <div class="hero-left">${this.markup.cover(artist, album)}${this.markup.meta(artist, album)}</div>
          <div class="hero-right">${this.markup.songs(artist, album)}</div>
        </div>
      </div>
      ${similar.length ? this.markup.similar(groups) : ""}
    `;
    },

    header: (artist) => {
      const favorited = this.ui.favorites.isArtist(artist.id);

      return `
      <header class="artist-header">
        <div class="artist-header-left"><span class="artist-header-kicker">Artist</span><h1 class="artist-name">${Utils.esc(artist.artist)}</h1></div>
        <button type="button" class="artist-heart ${favorited ? StateClasses.FAVORITED : ""}" data-artist-heart="${Utils.esc(artist.id)}" aria-label="Favorite artist">${this.ui.likeStatus("artist", favorited, false, null)}</button>
      </header>
    `;
    },

    tabs: (artist, album) => `
      <nav class="albumTabsBar" data-area="albums" aria-label="Albums">
        <div class="albumTabs-scroll">
          ${(artist.albums || [])
            .map(
              (entry) => `
                <button type="button" class="albumTab ${entry.id === album.id ? "active" : ""}" data-artist-id="${Utils.esc(artist.id)}" data-album-id="${Utils.esc(entry.id)}" aria-pressed="${entry.id === album.id}">${Utils.esc(entry.title || entry.album)}</button>
              `
            )
            .join("")}
        </div>
      </nav>
    `,

    cover: (artist, album) => `
      <div class="hero-cover">
        <img src="${Utils.esc(album.coverUrl)}" alt="${Utils.esc(album.album)}" loading="eager">
        <div class="hero-scrim"></div>
        <div class="hero-overlay">
          <div class="album-meta"><h2 class="album-title">${Utils.esc(album.album)}</h2><span class="track-count">${album.songs.length} track${album.songs.length === 1 ? "" : "s"}</span></div>
          <button type="button" class="play-all" data-play-album='${JSON.stringify({ artistId: artist.id, albumId: album.id })}' aria-label="Shuffle album">
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.1"/><polygon points="10,7 17,12 10,17" fill="currentColor"/></svg>
            <span class="shuffle-text">Shuffle</span>
          </button>
        </div>
      </div>
    `,

    meta: (artist, album) => {
      const favorited = this.ui.favorites.isAlbum(album.id);

      return `
      <div data-area="meta-summary" class="hero-meta">
        <div data-list="editorial-brief" class="bento-meta-node">
          <div class="brief-wrapper"><span class="brief-mono">${Utils.esc(album.year || "2024")}</span><span class="brief-heading">${Utils.esc(album.sold || "Double Platinum")}</span></div>
          <a href="#" class="brief-anchor" id="${ElementIds.ALBUM_SHARE}" data-album-title="${Utils.esc(album.album)}">Share this album</a>
        </div>
        <div data-list="utility-hub" class="bento-meta-node">
          <button type="button" class="hub-pill-btn" id="${ElementIds.OFFLINE_TOGGLE}" data-album-id="${Utils.esc(album.id)}"><span class="hub-btn-txt">Listen Offline</span></button>
          <div class="hub-group">
            <h5 class="hub-group-title">Add to library</h5>
            <div class="hub-links">
              <a href="#" class="hub-link-item" data-action="add-album-to-playlist" data-album-id="${Utils.esc(album.id)}">Playlist</a>
              <a href="#" class="hub-link-item" data-action="add-album-to-queue" data-album-id="${Utils.esc(album.id)}">Queue</a>
              <a href="#" class="hub-link-item" data-action="toggle-favorite-album" data-album-id="${Utils.esc(album.id)}">${favorited ? "Remove Favorite" : "Favorites"}</a>
            </div>
          </div>
        </div>
      </div>
    `;
    },

    songs: (artist, album) => `
      <div data-list="songs" data-type="album" class="hero-songs">
        <div id="songsList" class="body">
          ${album.songs.map((song, index) => this.markup.row(song, index, artist, album)).join("")}
        </div>
      </div>
    `,

    row: (song, index, artist, album) => {
      const favorited = this.ui.favorites.isSong(song.id);
      const playing = String(this.ui.state.currentSong?.id) === String(song.id);

      return `
      <div class="songItem ${playing ? "playing" : ""}" data-song-id="${Utils.esc(song.id)}" data-context='${JSON.stringify({ artistId: artist.id, albumId: album.id })}'>
        <div class="left">
          <div class="trackNum">${index + 1}</div>
          <div class="play"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.1"/><polygon points="10,7 17,12 10,17" fill="currentColor"/></svg></div>
        </div>
        <div class="center"><div class="title"><span>${Utils.esc(song.title)}</span></div></div>
        <div class="right">
          <div class="time">${Utils.esc(song.duration || "")}</div>
          <button type="button" class="heart ${favorited ? StateClasses.FAVORITED : ""}" data-fav-song="${Utils.esc(song.id)}" aria-label="Favorite song">${this.ui.likeStatus("song", favorited, false, null)}</button>
          <button type="button" class="downloadBtn" data-action="download-song" data-song-id="${Utils.esc(song.id)}" data-song-title="${Utils.esc(song.title)}" data-song-thumbnail="${Utils.esc(album.coverUrl)}" aria-label="Download song"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
          <button type="button" class="moreMenu" data-more-song="${Utils.esc(song.id)}" aria-label="More options">${Icons.general.moreVert(18)}</button>
        </div>
      </div>
    `;
    },

    pill: (entry) => {
      const value = typeof entry === "string" ? entry : String(entry);
      const label = Utils.esc(value);

      return `
        <span class="artist-name-pill animate-fadeIn"
              data-artist-id="${Utils.esc(value)}"
              data-artist-name="${label}">
              ${label}
        </span>`;
    },

    marquee: (entries, direction, duration) => `
      <div class="marquee-container">
        <div class="marquee-track marquee-${direction}" style="animation-duration: ${duration}s;">
          ${[...entries, ...entries].map((entry) => this.markup.pill(entry)).join("")}
        </div>
      </div>
    `,

    similar: (groups) => `
      <div data-area="similar" class="similar-artists-section">
        <h5 class="similar-artists-title">Listen to similar Artists</h5>
        ${groups
          .map((entries, index) => {
            if (!entries.length) return "";

            const { direction, duration } = Artists.settings.similar.directions[index];
            return this.markup.marquee(entries, direction, duration);
          })
          .join("")}
      </div>
    `,
  };

  library = {
    load: async (attempts = 0) => {
      const root = this.views.root();
      if (!root) {
        if (attempts < Artists.settings.retry.attempts) {
          setTimeout(() => this.bindWhenReady(attempts + 1), Artists.settings.retry.delay);
        }
        return;
      }

      const shell = this.views.shell();
      if (!shell) return;

      const state = this.ui.state;
      const artistId = state.artistId;

      if (!artistId) {
        shell.innerHTML = `<div class="artist-missing">Artist not found</div>`;
        return;
      }

      const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
      if (!artist) {
        shell.innerHTML = `<div class="artist-missing">Artist not found</div>`;
        return;
      }

      const albumId = state.selectedAlbumId || artist.albums?.[0]?.id || null;
      if (!albumId) {
        shell.innerHTML = `<div class="artist-missing">Album not found</div>`;
        return;
      }

      const album = await window.MusicStore.loadAlbum(artistId, albumId).catch(() => null);
      if (!album) {
        shell.innerHTML = `<div class="artist-missing">Album not found</div>`;
        return;
      }

      state.selectedAlbumId = albumId;
      state.selectedAlbumName = album.album;

      shell.innerHTML = this.markup.full(artist, album);
      this.events.attach();
      this.ui.navigator.sync.title();
      this.ui.contentEvents?.attachContentEvents?.();
    },
  };

  events = {
    attach: () => {
      this.pin.watch();
      this.events.tabs();
      this.events.similar();
    },

    similar: () => {
      const root = this.views.root();
      if (!root || root.similarBound) return;

      root.similarBound = true;
      root.addEventListener("click", (event) => {
        const pill = event.target.closest(".artist-name-pill[data-artist-id]");
        if (!pill) return;

        const artistId = pill.dataset.artistId;
        if (!artistId) return;

        const spinner = new Spinner({ ...Artists.settings.popover, container: pill });
        spinner.show();

        setTimeout(() => {
          window.uiManager?.contentEvents?.showArtistPopover(artistId, event);
          spinner.hide();
          setTimeout(() => spinner.remove(), 300);
        }, window.uiManager?.popoverDelay || 400);
      });
    },

    tabs: () => {
      const bar = this.views.tabs();
      if (!bar || bar.bound) return;

      bar.bound = true;
      bar.addEventListener("click", (event) => {
        const tab = event.target.closest(".albumTab");
        if (!tab) return;

        const { artistId, albumId } = tab.dataset;
        if (!artistId || !albumId) return;

        bar.querySelectorAll(".albumTab.active").forEach((entry) => {
          entry.classList.remove(StateClasses.ACTIVE);
          entry.setAttribute("aria-pressed", "false");
        });

        tab.classList.add(StateClasses.ACTIVE);
        tab.setAttribute("aria-pressed", "true");

        try {
          window.uiManager?.navigator?.album.swap(artistId, albumId);
        } catch (error) {
          console.warn("[Artists] Album switch failed:", error);
          return;
        }

        setTimeout(() => {
          this.pin.watch();
          this.pin.scroll();
        }, 40);
      });
    },
  };

  pin = {
    top: () => {
      const shell = DOM.id(ElementIds.APP_SHELL);
      const raw = shell
        ? getComputedStyle(shell).getPropertyValue("--crumbStickTop")
        : "";
      const value = parseFloat(raw);

      return Number.isFinite(value) ? value : Artists.settings.pin.fallback;
    },

    scroll: () => {
      const sentinel = this.views.sentinel();
      if (!sentinel) return;

      const { offset } = Artists.settings.pin;
      const bottom = sentinel.getBoundingClientRect().bottom + window.scrollY;

      window.scrollTo({
        top: Math.max(0, bottom - this.pin.top() + offset),
        behavior: "smooth",
      });
    },

    watch: () => {
      if (this.status.tabsScrollHandler) {
        window.removeEventListener("scroll", this.status.tabsScrollHandler, true);
        this.status.tabsScrollHandler = null;
      }

      if (this.status.tabsRaf) {
        cancelAnimationFrame(this.status.tabsRaf);
        this.status.tabsRaf = null;
      }

      const bar = this.views.tabs();
      const sentinel = this.views.sentinel();
      if (!bar || !sentinel) return;

      const pinTop = this.pin.top();

      const compute = () => {
        this.status.tabsRaf = null;
        if (!bar.isConnected || !sentinel.isConnected) return;

        const pinned = sentinel.getBoundingClientRect().bottom <= pinTop + 0.5;
        if (pinned === this.status.pinned) return;

        this.status.pinned = pinned;
        bar.classList.toggle("is-pinned", pinned);
      };

      this.status.tabsScrollHandler = () => {
        if (this.status.tabsRaf) return;
        this.status.tabsRaf = requestAnimationFrame(compute);
      };

      this.status.pinned = false;
      bar.classList.remove("is-pinned");
      compute();

      window.addEventListener("scroll", this.status.tabsScrollHandler, {
        passive: true,
        capture: true,
      });
    },
  };

  render() {
    this.bindWhenReady();
    return this.markup.page();
  }

  bindWhenReady(attempts = 0) {
    return this.library.load(attempts);
  }

  createSongRow(song, index, artist, album) {
    return this.markup.row(song, index, artist, album);
  }
}
