class EditPlaylist {
  constructor(ui) {
    this.ui = ui;
  }

  data = {
    playlist: () => {
      const state = this.ui.state;
      const id = state.editingPlaylistId;

      return state.playlists.find((entry) => String(entry.id) === String(id)) || null;
    },

    songs: (playlist) =>
      playlist.songs.map((songId, index) => ({
        song: this.ui.state.getSongById(songId),
        index,
        songId: String(songId),
      })),

    duration: (songs) =>
      Utils.fmtTime(
        songs.reduce((sum, item) => {
          const parts = item.song?.duration?.split(":") || ["0", "0"];
          if (parts.length !== 2) return sum;

          return sum + parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
        }, 0)
      ),
  };

  markup = {
    page: (playlist, songs, duration) => `
      <div data-page="edit-playlist" class="page animate-fadeInUp">
        <div class="edit-playlist-header">
          <button class="edit-playlist-back" data-action="back" aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
          <h1 class="edit-playlist-title">Edit Playlist</h1>
          <button class="edit-playlist-done" data-action="done">Done</button>
        </div>
        <div class="edit-playlist-hero">
          <div class="edit-playlist-cover">
            ${this.markup.cover(playlist)}
            <button class="edit-playlist-cover-btn" data-action="change-cover" title="Change cover"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
          </div>
          <div class="edit-playlist-meta-fields">
            <div class="edit-playlist-field"><label for="edit-pl-name">Name</label><input type="text" id="edit-pl-name" class="edit-playlist-input" value="${Utils.esc(playlist.name)}" maxlength="80" data-playlist-id="${Utils.esc(playlist.id)}"></div>
            <div class="edit-playlist-field"><label for="edit-pl-desc">Description</label><textarea id="edit-pl-desc" class="edit-playlist-textarea" rows="2" maxlength="240" data-playlist-id="${Utils.esc(playlist.id)}">${Utils.esc(playlist.description || "")}</textarea></div>
            <div class="edit-playlist-field">
              <label>Tags</label>
              <div class="edit-playlist-tags" id="edit-pl-tags">
                ${(playlist.tags || []).map((tag) => this.markup.tag(tag)).join("")}
                <input type="text" class="edit-playlist-tag-input" placeholder="Add tag + Enter" maxlength="20">
              </div>
            </div>
            <p class="edit-playlist-stats">${playlist.songs.length} songs • ${duration}</p>
          </div>
        </div>
        <div class="edit-playlist-toolbar">
          <button class="edit-playlist-tool" data-action="shuffle-play">${Icons.player.shuffle(18)} Shuffle Play</button>
          <button class="edit-playlist-tool" data-action="add-songs">${Icons.general.plus(18)} Add Songs</button>
          <button class="edit-playlist-tool edit-playlist-tool-danger" data-action="delete-playlist"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg> Delete</button>
        </div>
        <div class="edit-playlist-songs" id="edit-playlist-songs" data-playlist-id="${Utils.esc(playlist.id)}">
          ${songs
            .map((item) =>
              item.song ? this.markup.row(item) : this.markup.missingRow(item)
            )
            .join("")}
        </div>
        ${!playlist.songs.length ? this.markup.empty() : ""}
      </div>
    `,

    tag: (tag) => `
      <span class="edit-playlist-tag" data-tag="${Utils.esc(tag)}">${Utils.esc(tag)}<button type="button" class="edit-playlist-tag-remove" data-tag="${Utils.esc(tag)}">×</button></span>
    `,

    row: (item) => `
      <div class="edit-playlist-song-row" draggable="true" data-index="${item.index}" data-song-id="${item.song.id}">
        <div class="edit-playlist-drag" title="Drag to reorder"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="5" r="1.8"/><circle cx="15" cy="5" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="19" r="1.8"/><circle cx="15" cy="19" r="1.8"/></svg></div>
        <img src="${item.song.coverUrl}" class="edit-playlist-song-thumb" alt="">
        <div class="edit-playlist-song-info"><p class="edit-playlist-song-title">${Utils.esc(item.song.title)}</p><p class="edit-playlist-song-artist">${Utils.esc(item.song.artist || "")} • ${Utils.esc(item.song.album || "")}</p></div>
        <span class="edit-playlist-song-time">${item.song.duration || ""}</span>
        <button class="edit-playlist-song-remove" data-action="remove-song" data-index="${item.index}" title="Remove"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
      </div>
    `,

    missingRow: (item) => `
      <div class="edit-playlist-song-row edit-playlist-song-missing" data-index="${item.index}">
        <div class="edit-playlist-drag"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="5" r="1.8"/><circle cx="15" cy="5" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="19" r="1.8"/><circle cx="15" cy="19" r="1.8"/></svg></div>
        <p class="edit-playlist-song-title">Unknown song</p>
        <button class="edit-playlist-song-remove" data-action="remove-song" data-index="${item.index}">Remove</button>
      </div>
    `,

    empty: () => `
      <div class="edit-playlist-empty">
        <div class="edit-playlist-empty-icon"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/></svg></div>
        <h3 class="edit-playlist-empty-title">No songs yet</h3>
        <p class="edit-playlist-empty-desc">Add songs to start building your playlist.</p>
      </div>
    `,

    cover: (playlist) => {
      const state = this.ui.state;
      const songs = playlist.songs
        .map((songId) => state.getSongById(songId))
        .filter(Boolean)
        .slice(0, 4);

      if (!songs.length) {
        return `<div class="edit-cover-empty">${Icons.general.playlist(48)}</div>`;
      }

      if (songs.length === 1) {
        return `<img src="${songs[0].coverUrl}" class="edit-cover-img" alt="">`;
      }

      return `<div class="edit-cover-mosaic">${songs
        .map((song) => `<img src="${song.coverUrl}" class="edit-cover-quarter" alt="">`)
        .join("")}</div>`;
    },
  };

  render() {
    const playlist = this.data.playlist();
    if (!playlist) {
      return `<div class="page animate-fadeInUp"><div class="missing">Playlist not found</div></div>`;
    }

    const songs = this.data.songs(playlist);

    return this.markup.page(playlist, songs, this.data.duration(songs));
  }
}
