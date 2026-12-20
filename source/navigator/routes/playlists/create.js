/**
 * navigator/routes/playlists/create.js — Create playlist route
 * ---------------------------------------------------------------------------
 * Editor for a draft playlist. Nothing is persisted until Create is pressed;
 * the draft lives on `ui.state.draftPlaylist` and the shared PlaylistForm
 * binding owns fields, tags, ordering, removal and the dirty-navigation guard.
 */
class CreatePlaylist {
  constructor(ui) {
    this.ui = ui;
  }

  reset() {
    const count = (this.ui.state.playlists?.length || 0) + 1;
    this.ui.state.draftPlaylist = {
      name: `My Playlist #${count}`,
      description: "",
      tags: [],
      songs: [],
    };
    return this.ui.state.draftPlaylist;
  }

  rowsMarkup(playlist) {
    const state = this.ui.state;
    const rows = (playlist.songs || []).map((songId, index) => {
      const song = state.getSongById(songId);
      if (!song) {
        return `
          <div class="edit-playlist-song-row edit-playlist-song-missing" data-index="${index}">
            <div class="edit-playlist-drag"></div>
            <p class="edit-playlist-song-title">Unknown song</p>
            <button type="button" class="edit-playlist-song-remove" data-action="remove-song" data-index="${index}">Remove</button>
          </div>`;
      }
      return `
        <div class="edit-playlist-song-row" draggable="true" data-index="${index}" data-song-id="${Utils.esc(song.id)}">
          <div class="edit-playlist-drag" title="Drag to reorder"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="5" r="1.8"/><circle cx="15" cy="5" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="19" r="1.8"/><circle cx="15" cy="19" r="1.8"/></svg></div>
          <img src="${Utils.esc(song.coverUrl || Config.DEFAULT_COVER)}" class="edit-playlist-song-thumb" alt="" loading="lazy">
          <div class="edit-playlist-song-info"><p class="edit-playlist-song-title">${Utils.esc(song.title)}</p><p class="edit-playlist-song-artist">${Utils.esc(song.artist || "")} • ${Utils.esc(song.album || "")}</p></div>
          <span class="edit-playlist-song-time">${Utils.esc(song.duration || "")}</span>
          <button type="button" class="edit-playlist-song-remove" data-action="remove-song" data-index="${index}" title="Remove" aria-label="Remove ${Utils.esc(song.title)}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg></button>
        </div>`;
    }).join("");
    const empty = (playlist.songs || []).length
      ? ""
      : `<div class="edit-playlist-empty"><div class="edit-playlist-empty-icon"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/></svg></div><h3 class="edit-playlist-empty-title">No songs yet</h3><p class="edit-playlist-empty-desc">Add songs to start building your playlist.</p></div>`;
    return rows + empty;
  }

  render() {
    const state = this.ui.state;
    const draft = state.draftPlaylist || this.reset();
    const songs = (draft.songs || []).map((id) => state.getSongById(id)).filter(Boolean);
    const total = songs.reduce((sum, song) => {
      const parts = String(song.duration || "").split(":");
      if (parts.length === 2) return sum + parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
      return sum;
    }, 0);
    const canCreate = draft.name.trim().length > 0;
    const tags = (draft.tags || []).map((tag) => `
      <span class="edit-playlist-tag" data-tag="${Utils.esc(tag)}">${Utils.esc(tag)}<button type="button" class="edit-playlist-tag-remove" data-tag="${Utils.esc(tag)}" aria-label="Remove tag ${Utils.esc(tag)}">×</button></span>`).join("");

    return `
      <div data-page="create-playlist" class="page animate-fadeInUp">
        <div class="edit-playlist-header">
          <button type="button" class="edit-playlist-back" data-action="playlist-back" aria-label="Back"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
          <h1 class="edit-playlist-title">New Playlist</h1>
          <button type="button" class="edit-playlist-done" data-action="playlist-create" ${canCreate ? "" : "disabled"}>Create</button>
        </div>
        <div class="edit-playlist-hero">
          <div class="edit-playlist-cover">${this.coverPreview(draft)}</div>
          <div class="edit-playlist-meta-fields">
            <div class="edit-playlist-field">
              <label for="create-pl-name">Name</label>
              <input type="text" id="create-pl-name" class="edit-playlist-input" value="${Utils.esc(draft.name)}" placeholder="Playlist name" maxlength="80">
            </div>
            <div class="edit-playlist-field">
              <label for="create-pl-desc">Description</label>
              <textarea id="create-pl-desc" class="edit-playlist-textarea" rows="2" maxlength="240" placeholder="Add an optional description">${Utils.esc(draft.description || "")}</textarea>
            </div>
            <div class="edit-playlist-field">
              <label>Tags</label>
              <div class="edit-playlist-tags" id="create-pl-tags">
                ${tags}<input type="text" class="edit-playlist-tag-input" placeholder="Add tag + Enter" maxlength="20">
              </div>
            </div>
            <p class="edit-playlist-stats">${draft.songs.length} songs • ${Utils.fmtTime(total)}</p>
          </div>
        </div>
        <div class="edit-playlist-toolbar">
          <button type="button" class="edit-playlist-tool" data-action="playlist-add-songs">${Icons.general.plus(18)} Add Songs</button>
          ${songs.length ? `<button type="button" class="edit-playlist-tool" data-action="playlist-shuffle">${Icons.player.shuffle(18)} Shuffle Play</button>` : ""}
        </div>
        <div class="edit-playlist-songs" id="create-playlist-songs">${this.rowsMarkup(draft)}</div>
      </div>`;
  }

  coverPreview(draft) {
    const state = this.ui.state;
    const songs = (draft.songs || []).map((id) => state.getSongById(id)).filter(Boolean).slice(0, 4);
    if (!songs.length) return `<div class="edit-cover-empty">${Icons.general.playlist(48)}</div>`;
    if (songs.length === 1) return `<img src="${Utils.esc(songs[0].coverUrl || Config.DEFAULT_COVER)}" class="edit-cover-img" alt="">`;
    return `<div class="edit-cover-mosaic">${songs.map((song) => `<img src="${Utils.esc(song.coverUrl || Config.DEFAULT_COVER)}" class="edit-cover-quarter" alt="">`).join("")}</div>`;
  }

  mount(root, scope) {
    const playlist = this.ui.state.draftPlaylist || this.reset();
    PlaylistForm.bind({
      ui: this.ui,
      root,
      scope,
      playlist,
      mode: "create",
      renderRows: (draft) => this.rowsMarkup(draft),
    });
  }
}
