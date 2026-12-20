/**
 * navigator/routes/playlists/browse.js — Playlists route
 * ---------------------------------------------------------------------------
 * Renders the playlists index grid and the track list of a single playlist.
 * Tabs/actions are delegated through data-action; page state is scoped.
 */
class Playlists {
  constructor(ui) {
    this.ui = ui;
  }

  selected() {
    const state = this.ui.state;
    if (state.selectedPlaylistId) {
      const byId = state.playlists.find((item) => String(item.id) === String(state.selectedPlaylistId));
      if (byId) return byId;
    }
    if (state.selectedPlaylistName) {
      return state.playlists.find((item) => item.name === state.selectedPlaylistName) || null;
    }
    return null;
  }

  render() {
    const playlist = this.selected();
    const title = playlist ? playlist.name : "Playlists";
    const action = playlist
      ? `<button type="button" class="action-btn" style="width: auto; padding: 0 1rem; border-radius: 999px; font-weight: 600;" data-action="playlist-close">&larr; Back</button>`
      : `<button type="button" class="action-btn primary" style="width: auto; padding: 0 1rem; border-radius: 999px; font-weight: 600;" data-action="new-playlist">+ New</button>`;
    return `
      <div data-page="playlists" class="page animate-fadeInUp">
        <header class="pageHeader">
          <h1 class="pageTitle">${Utils.esc(title)}</h1>
          ${action}
        </header>
        ${playlist ? this.playlistViewer(playlist) : this.playlistsGrid()}
      </div>`;
  }

  playlistsGrid() {
    const state = this.ui.state;
    if (!state.playlists.length) {
      return `<div style="text-align: center; padding: 4rem 0; color: rgba(var(--textSecondary)/1);">No playlists yet.</div>`;
    }
    return `
      <div class="playlist-grid animate-fadeInUp">
        ${state.playlists.map((playlist) => {
          const covers = (playlist.songs || [])
            .map((id) => state.getSongById(id))
            .filter(Boolean)
            .slice(0, 4)
            .map((song) => song.coverUrl || Config.DEFAULT_COVER);
          const favorite = window.favoritesPlaylists?.isPlaylist(playlist.id);
          return `
            <div class="playlist-card" data-action="open-playlist" data-playlist-id="${Utils.esc(playlist.id)}" role="button" tabindex="0">
              <div class="mosaic-wrap">
                ${covers.length
                  ? covers.map((cover) => `<img data-src="${Utils.esc(cover)}" alt="" class="lazy-img">`).join("")
                  : `<div class="mosaic-empty">${Icons.general.playlist(32)}</div>`}
                <button type="button" class="playlist-play-btn" data-action="play-playlist" data-playlist-id="${Utils.esc(playlist.id)}" aria-label="Play ${Utils.esc(playlist.name)}">${Icons.player.play(20)}</button>
              </div>
              <div class="playlist-card-body">
                <h3>${Utils.esc(playlist.name)}</h3>
                <p>${Utils.esc(playlist.description || "")}</p>
                <div class="playlist-card-actions" style="display:flex;gap:.5rem;align-items:center;margin-top:.5rem;">
                  <button type="button" class="heart${favorite ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="playlist" data-heart-id="${Utils.esc(playlist.id)}" aria-label="Favorite ${Utils.esc(playlist.name)}"></button>
                  <button type="button" class="action-btn" data-action="playlist-menu" data-playlist-id="${Utils.esc(playlist.id)}" aria-label="More options for ${Utils.esc(playlist.name)}">${Icons.general.moreHoriz(18)}</button>
                </div>
              </div>
            </div>`;
        }).join("")}
      </div>`;
  }

  playlistViewer(playlist) {
    const state = this.ui.state;
    const songs = (playlist.songs || []).map((id) => state.getSongById(id)).filter(Boolean);
    const favorite = window.favoritesPlaylists?.isPlaylist(playlist.id);
    const cover = songs[0]?.coverUrl || Config.DEFAULT_COVER;
    return `
      <div class="animate-fadeInUp">
        <div class="viewer-header">
          <p style="color: rgba(var(--textSecondary)/1); font-size: 0.9rem;">Experience this playlist curated by you.<br>${songs.length} Song${songs.length === 1 ? "" : "s"}</p>
          <div class="action-bar">
            <button type="button" class="action-btn" data-action="download-playlist" data-playlist-id="${Utils.esc(playlist.id)}" title="Download" aria-label="Download playlist"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
            <button type="button" class="action-btn" data-action="edit-playlist" data-playlist-id="${Utils.esc(playlist.id)}" title="Edit" aria-label="Edit playlist"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>
            <button type="button" class="action-btn primary" data-action="play-playlist" data-playlist-id="${Utils.esc(playlist.id)}" style="width: 50px; height: 50px;" title="Play" aria-label="Play ${Utils.esc(playlist.name)}">${Icons.player.play(24)}</button>
            <button type="button" class="action-btn" data-action="shuffle-playlist" data-playlist-id="${Utils.esc(playlist.id)}" title="Shuffle" aria-label="Shuffle ${Utils.esc(playlist.name)}">${Icons.player.shuffle(18)}</button>
            <button type="button" class="action-btn share-playlist-btn" data-action="share-playlist" data-playlist-id="${Utils.esc(playlist.id)}" title="Share" aria-label="Share playlist"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg></button>
            <button type="button" class="action-btn" data-action="delete-playlist" data-playlist-id="${Utils.esc(playlist.id)}" title="Delete" aria-label="Delete playlist"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
            <button type="button" class="action-btn heart${favorite ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="playlist" data-heart-id="${Utils.esc(playlist.id)}" title="Favorite" aria-label="Favorite ${Utils.esc(playlist.name)}"></button>
          </div>
        </div>
        ${songs.length
          ? `<div style="display: flex; flex-direction: column; gap: 0.5rem;">
              ${songs.map((song, index) => `
                <div class="list-row" data-song-row data-song-id="${Utils.esc(song.id)}" data-playlist-id="${Utils.esc(playlist.id)}" data-play-source="playlist" tabindex="0" style="cursor: pointer;">
                  <span style="color: rgba(var(--textOthers)/1); font-size: 0.85rem; font-weight: 600; text-align: center;">${index + 1}</span>
                  <img src="${Utils.esc(song.coverUrl || cover)}" class="row-thumb" alt="" loading="lazy">
                  <div style="min-width: 0;"><span class="row-title">${Utils.esc(song.title)}</span><span class="row-sub">${Utils.esc(song.artist || "")} • ${Utils.esc(song.album || "")}</span></div>
                  <button type="button" class="action-btn" data-action="play-song" data-song-id="${Utils.esc(song.id)}" aria-label="Play ${Utils.esc(song.title)}">${Icons.player.play(16)}</button>
                  <button type="button" class="ui-more-btn" data-action="song-menu" data-song-id="${Utils.esc(song.id)}" aria-label="More options for ${Utils.esc(song.title)}">${Icons.general.moreHoriz(20)}</button>
                  <button type="button" class="heart${window.favoritesPlaylists?.isSong(song.id) ? ` ${StateClasses.FAVORITED}` : ""}" data-heart-type="song" data-heart-id="${Utils.esc(song.id)}" aria-label="Favorite ${Utils.esc(song.title)}"></button>
                </div>`).join("")}
            </div>`
          : `<div style="text-align:center;padding:3rem 0;color:rgba(var(--textSecondary)/1);">This playlist is empty. Use Edit to add songs.</div>`}
      </div>`;
  }

  mount(root, scope) {
    Actions.register(scope, {
      "playlist-close": () => {
        this.ui.state.selectedPlaylistId = null;
        this.ui.state.selectedPlaylistName = null;
        this.ui.refreshPage();
      },
      "playlist-menu": (event, element) => {
        window.contextMenu?.show(event.clientX, event.clientY, { playlistId: element.dataset.playlistId });
      },
    });

    scope.on(Events.PLAYLIST_CHANGE, () => {
      if (!scope.active) return;
      const state = this.ui.state;
      if (state.currentPage !== "playlists") return;
      if ((state.selectedPlaylistId || state.selectedPlaylistName) && !this.selected()) {
        state.selectedPlaylistId = null;
        state.selectedPlaylistName = null;
      }
      this.ui.refreshPage();
    });
  }
}
