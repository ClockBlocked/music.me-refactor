/**
 * navigator/routes/artist.js — Artist page
 * ---------------------------------------------------------------------------
 * Renders the artist header, album tabs, hero, track list and similar-artist
 * marquee. Data is loaded inside the page scope so pending requests are
 * discarded when the route changes.
 *
 *   Rendering      Shell, header, tabs, hero, metadata, songs, marquee
 *   Lifecycle      render() returns the shell, mount() loads and paints
 *   Interactions   Delegated actions (open-album, open-artist, hearts)
 *   Sticky tabs    Scoped scroll listener pins the album bar under the crumbs
 */

// /////////////////////////////////////////////////
// Artist page
// /////////////////////////////////////////////////

/** Artist page controller (one instance owned by UIManager). */
class Artists {
  constructor(ui) {
    this.ui = ui;
    this.loadToken = 0;
  }

  // -----------------------------------------------------------------------
  // Rendering
  // -----------------------------------------------------------------------

  /** Initial shell; mount() fills it once the artist and album are loaded. */
  render() {
    return `
      <div class="artist-page" data-page="artist">
        <div class="artist-shell">
          <div class="artist-loading" style="padding: 4rem 1rem; text-align: center; opacity: 0.7;">Loading artist…</div>
        </div>
      </div>
    `;
  }

  /** Complete artist page markup for a loaded artist and album. */
  renderFull(artist, activeAlbum) {
    const similarIds = artist.similar || [];
    const rows = [similarIds.slice(0, 4), similarIds.slice(4, 8), similarIds.slice(8, 12)];

    return `
      ${this.renderHeader(artist)}
      <div class="albumTabsSentinel" aria-hidden="true"></div>
      ${this.renderAlbumTabs(artist, activeAlbum)}
      <div class="artist-heroBody">
        <div class="hero-stage">
          <div class="hero-left">${this.renderHeroCover(artist, activeAlbum)}${this.renderMetaSummary(artist, activeAlbum)}</div>
          <div class="hero-right">${this.renderSongsList(artist, activeAlbum)}</div>
        </div>
      </div>
      ${similarIds.length ? this.similarMarquee(rows) : ""}
    `;
  }

  /** Artist name plus favourite control (heart handling is delegated). */
  renderHeader(artist) {
    const isFav = this.ui.favorites.isArtist(artist.id);

    return `
      <header class="artist-header">
        <div class="artist-header-left"><span class="artist-header-kicker">Artist</span><h1 class="artist-name">${Utils.esc(artist.artist)}</h1></div>
        <button type="button" class="artist-heart ${isFav ? StateClasses.FAVORITED : ""}" data-heart-type="artist" data-heart-id="${Utils.esc(artist.id)}" aria-label="Favorite artist" aria-pressed="${isFav}">${this.ui.likeStatus("artist", isFav, false, null)}</button>
      </header>
    `;
  }

  /** Scrollable album switcher; the active album is marked. */
  renderAlbumTabs(artist, activeAlbum) {
    return `
      <nav class="albumTabsBar" data-area="albums" aria-label="Albums">
        <div class="albumTabs-scroll">
          ${(artist.albums || [])
            .map((album) => {
              const active = String(album.id) === String(activeAlbum.id);
              return `<button type="button" class="albumTab ${active ? "active" : ""}" data-action="open-album" data-artist-id="${Utils.esc(artist.id)}" data-album-id="${Utils.esc(album.id)}" aria-pressed="${active}">${Utils.esc(album.title || album.album)}</button>`;
            })
            .join("")}
        </div>
      </nav>
    `;
  }

  /** Album artwork, title and shuffle action. */
  renderHeroCover(artist, activeAlbum) {
    const coverUrl = Utils.esc(activeAlbum.coverUrl || Config.DEFAULT_COVER);
    return `
      <div class="hero-cover">
        <img src="${coverUrl}" alt="${Utils.esc(activeAlbum.album)}" loading="eager">
        <div class="hero-scrim"></div>
        <div class="hero-overlay">
          <div class="album-meta"><h2 class="album-title">${Utils.esc(activeAlbum.album)}</h2><span class="track-count">${activeAlbum.songs.length} track${activeAlbum.songs.length === 1 ? "" : "s"}</span></div>
          <button type="button" class="play-all" data-action="shuffle-album" data-artist-id="${Utils.esc(artist.id)}" data-album-id="${Utils.esc(activeAlbum.id)}" aria-label="Shuffle album">
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.1"/><polygon points="10,7 17,12 10,17" fill="currentColor"/></svg>
            <span class="shuffle-text">Shuffle</span>
          </button>
        </div>
      </div>
    `;
  }

  /** Release metadata plus offline/share and library actions. */
  renderMetaSummary(artist, activeAlbum) {
    const isAlbumFav = this.ui.favorites.isAlbum(activeAlbum.id);
    const artistId = Utils.esc(artist.id);
    const albumId = Utils.esc(activeAlbum.id);

    return `
      <div data-area="meta-summary" class="hero-meta">
        <div data-list="editorial-brief" class="bento-meta-node">
          <div class="brief-wrapper"><span class="brief-mono">${Utils.esc(activeAlbum.year || "2024")}</span><span class="brief-heading">${Utils.esc(activeAlbum.sold || "Double Platinum")}</span></div>
          <a href="#" class="brief-anchor" id="bento-album-share" data-action="share-album" data-artist-id="${artistId}" data-album-id="${albumId}" data-album-title="${Utils.esc(activeAlbum.album)}">Share this album</a>
        </div>
        <div data-list="utility-hub" class="bento-meta-node">
          <button type="button" class="hub-pill-btn" id="${ElementIds.OFFLINE_TOGGLE}" data-action="offline-toggle" data-album-id="${albumId}" aria-label="Listen offline"><span class="hub-btn-txt">Listen Offline</span></button>
          <div class="hub-group">
            <h5 class="hub-group-title">Add to library</h5>
            <div class="hub-links">
              <a href="#" class="hub-link-item" data-action="add-album-to-playlist" data-artist-id="${artistId}" data-album-id="${albumId}">Playlist</a>
              <a href="#" class="hub-link-item" data-action="add-album-to-queue" data-artist-id="${artistId}" data-album-id="${albumId}">Queue</a>
              <button type="button" class="hub-link-item heart ${isAlbumFav ? StateClasses.FAVORITED : ""}" data-heart-type="album" data-heart-id="${albumId}" aria-label="Favorite album" aria-pressed="${isAlbumFav}">${this.ui.likeStatus("album", isAlbumFav, false, null)}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /** Track list for the active album. */
  renderSongsList(artist, activeAlbum) {
    return `<div data-list="songs" data-type="album" class="hero-songs"><div id="songsList" class="body">${activeAlbum.songs.map((song, i) => this.createSongRow(song, i, artist, activeAlbum)).join("")}</div></div>`;
  }

  /** One track row inside the album's song list. */
  createSongRow(song, index, artist, album) {
    const isFav = this.ui.favorites.isSong(song.id);
    const isPlaying = String(this.ui.state.currentSong?.id) === String(song.id);
    const songId = Utils.esc(song.id);
    const context = Utils.esc(JSON.stringify({ artistId: String(artist.id), albumId: String(album.id) }));
    const cover = Utils.esc(album.coverUrl || song.coverUrl || "");

    return `
      <div class="songItem ${isPlaying ? "playing" : ""}" data-song-row data-song-id="${songId}" data-context='${context}' tabindex="0">
        <div class="left">
          <div class="trackNum">${index + 1}</div>
          <button type="button" class="play" data-action="play-song" data-song-id="${songId}" aria-label="Play ${Utils.esc(song.title)}"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="1.5" fill="currentColor" fill-opacity="0.1"/><polygon points="10,7 17,12 10,17" fill="currentColor"/></svg></button>
        </div>
        <div class="center"><div class="title"><span>${Utils.esc(song.title)}</span></div></div>
        <div class="right">
          <div class="time">${Utils.esc(song.duration || "")}</div>
          <button type="button" class="heart ${isFav ? StateClasses.FAVORITED : ""}" data-heart-type="song" data-heart-id="${songId}" aria-label="Favorite song" aria-pressed="${isFav}">${this.ui.likeStatus("song", isFav, false, null)}</button>
          <button type="button" class="downloadBtn" data-action="download-song" data-song-id="${songId}" data-song-title="${Utils.esc(song.title)}" data-song-thumbnail="${cover}" aria-label="Download song"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
          <button type="button" class="moreMenu" data-action="song-menu" data-song-id="${songId}" aria-label="More options">${Icons.general.moreVert(18)}</button>
        </div>
      </div>
    `;
  }

  /** Artist overview shown in the about area when one is mounted. */
  aboutSection(artist, album) {
    const genres = Array.isArray(artist.genres) && artist.genres.length
      ? artist.genres.join(", ")
      : artist.genre || "Unknown";
    const bio = artist.description || artist.bio || "";
    const year = album.year ? ` in ${Utils.esc(album.year)}` : "";
    const tracks = album.songs.length;
    return `
      <h3 class="artist-about-title">About ${Utils.esc(artist.artist)}</h3>
      ${bio ? `<p class="artist-about-bio">${Utils.esc(bio)}</p>` : ""}
      <p class="artist-about-meta">${Utils.esc(artist.artist)} records for ${Utils.esc(genres)}. <strong>${Utils.esc(album.album)}</strong> was released${year} with ${tracks} track${tracks === 1 ? "" : "s"}.</p>
    `;
  }

  /** Three rows of similar artists scrolling in alternating directions. */
  similarMarquee(rows) {
    const configs = [
      ["left", 40],
      ["right", 45],
      ["left", 35],
    ];

    const renderPill = (entry) => {
      const value = typeof entry === "string" ? entry : String(entry);
      const label = Utils.esc(value);
      return `
        <span class="artist-name-pill animate-fadeIn"
              role="button"
              tabindex="0"
              data-action="artist-popover"
              data-artist-id="${Utils.esc(value)}"
              data-artist-name="${label}">
              ${label}
        </span>`;
    };

    const marquee = (artists, direction, duration) => `
      <div class="marquee-container">
        <div class="marquee-track marquee-${direction}" style="animation-duration: ${duration}s;">
          ${[...artists, ...artists].map(renderPill).join("")}
        </div>
      </div>
    `;

    return `
      <div data-area="similar" class="similar-artists-section">
        <h5 class="similar-artists-title">Listen to similar Artists</h5>
        ${rows.map((row, i) => (row.length ? marquee(row, ...configs[i]) : "")).join("")}
      </div>
    `;
  }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  /** Load the artist and selected album, then paint the page. */
  async mount(root, scope) {
    const page = root?.querySelector?.('[data-page="artist"]') || root;
    const shell = page?.querySelector?.(".artist-shell");
    if (!shell) return;

    const state = this.ui.state;
    const artistId = state.artistId;
    const token = ++this.loadToken;

    if (!artistId) {
      shell.innerHTML = this.renderMissing("Artist not found");
      return;
    }

    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (token !== this.loadToken || !scope.active || !shell.isConnected) return;
    if (!artist) {
      shell.innerHTML = this.renderMissing("Artist not found");
      return;
    }

    const albumId = state.selectedAlbumId || artist.albums?.[0]?.id || null;
    if (!albumId) {
      shell.innerHTML = this.renderMissing("Album not found");
      return;
    }

    const album = await window.MusicStore.loadAlbum(artistId, albumId).catch(() => null);
    if (token !== this.loadToken || !scope.active || !shell.isConnected) return;
    if (!album) {
      shell.innerHTML = this.renderMissing("Album not found");
      return;
    }

    state.artistPageName = artist.artist;
    state.selectedAlbumId = albumId;
    state.selectedAlbumName = album.album;
    state.is404 = false;

    shell.innerHTML = this.renderFull(artist, album);
    this.bindPage(page, scope);
    AppEvents.emit(Events.ALBUM_CHANGE, {
      artistId: String(artist.id),
      albumId: String(album.id),
      album,
    });
  }

  /** Wire page-scoped observers and album-swap reactions after paint. */
  bindPage(page, scope) {
    const recompute = this.watchAlbumTabsPin(page, scope);

    scope.on(Events.ALBUM_CHANGE, (event) => {
      const detail = event.detail || {};
      if (!scope.active || !page.isConnected) return;
      if (detail.artistId != null && String(detail.artistId) !== String(this.ui.state.artistId)) return;
      if (detail.albumId == null) return;

      for (const tab of page.querySelectorAll(".albumTab")) {
        const active = String(tab.dataset.albumId) === String(detail.albumId);
        tab.classList.toggle(StateClasses.ACTIVE, active);
        tab.setAttribute("aria-pressed", String(active));
      }

      this.scrollHeroIntoView(page);
      scope.frame(recompute);
    });
  }

  /** Friendly message when the requested artist or album does not exist. */
  renderMissing(message) {
    return `<div class="artist-missing">${Utils.esc(message)}</div>`;
  }

  // -----------------------------------------------------------------------
  // Sticky album tabs and scroll handoff
  // -----------------------------------------------------------------------

  /** Pin the album tabs once the sentinel scrolls under the breadcrumbs. */
  watchAlbumTabsPin(page, scope) {
    const bar = page.querySelector(".albumTabsBar");
    const sentinel = page.querySelector(".albumTabsSentinel");
    if (!bar || !sentinel) return () => {};

    let pending = null;
    const compute = () => {
      if (!bar.isConnected || !sentinel.isConnected) return;
      const pinned = sentinel.getBoundingClientRect().bottom <= this.pinTop() + 0.5;
      bar.classList.toggle("is-pinned", pinned);
    };

    const schedule = () => {
      if (pending != null) return;
      pending = scope.frame(() => {
        pending = null;
        compute();
      });
    };

    scope.listen(window, "scroll", schedule, { passive: true, capture: true });
    scope.listen(window, "resize", schedule, { passive: true });
    compute();
    return compute;
  }

  /** Scroll the hero just below the pinned album tabs. */
  scrollHeroIntoView(page) {
    const sentinel = page.querySelector(".albumTabsSentinel");
    if (!sentinel) return;

    const pinTop = this.pinTop();
    const rect = sentinel.getBoundingClientRect();
    const targetY = Math.max(0, rect.bottom + window.scrollY - pinTop + 2);
    const reduced = this.ui.state.reduceMotion
      || window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    window.scrollTo({ top: targetY, behavior: reduced ? "auto" : "smooth" });
  }

  /**
   * Height of the sticky breadcrumb bar, in pixels (`--crumbStickTop` on
   * #app-shell) so the album-tabs bar pins exactly where the breadcrumbs sit.
   */
  pinTop() {
    const shell = DOM.id(ElementIds.APP_SHELL);
    const raw = shell ? getComputedStyle(shell).getPropertyValue("--crumbStickTop") : "";
    const px = parseFloat(raw);
    return Number.isFinite(px) ? px : 56;
  }
}
