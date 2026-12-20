/**
 * map.js — Application Glossary
 * ---------------------------------------------------------------------------
 * The single source of truth for values shared across the application:
 *
 *   Config        Static configuration (CDNs, limits, defaults)
 *   StorageKeys   Every localStorage key the app reads or writes
 *   Events        Custom event names used on `window`
 *   Routes        URL paths the navigator produces
 *   ElementIds    Stable DOM ids referenced from JavaScript
 *   StateClasses  CSS classes that represent UI state
 *   Icons         Inline SVG markup, grouped by purpose
 *   DOM           Small, dependency-free DOM helpers
 *
 * Load order: this file must load before every other `source` script.
 * It intentionally defines no behaviour of its own — only declarations.
 */

// ////////////////////////////////////////////////////////////////////////
// Config
// ////////////////////////////////////////////////////////////////////////
const Config = Object.freeze({
  /** Remote artwork roots. Trailing slash is required. */
  IMAGE_BASE: Object.freeze({
    artist: "https://mybeats.cloud/content/artistPortraits/",
    album: "https://mybeats.cloud/content/albumCovers/",
  }),

  /** Audio files are streamed from this Cloudflare R2 bucket. */
  AUDIO_CDN_BASE: "https://pub-54216af4fb1549ff95a6cb5f8d63fe2d.r2.dev",

  /** Inline placeholder used whenever a cover image is missing. */
  DEFAULT_COVER:
    'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"%3E%3Crect width="100" height="100" fill="%23333"/%3E%3Ccircle cx="50" cy="50" r="30" fill="%23666"/%3E%3C/svg%3E',

  /** Library collection names used by the favourites store. */
  FAVOURITES: Object.freeze({
    favSongs: "Songs",
    favArtists: "Artists",
    favAlbums: "Albums",
    favPlaylists: "FavPlaylists",
    playlists: "Playlists",
  }),

  QUEUE: Object.freeze({ recentMax: 30 }),
  VOLUME: Object.freeze({ default: 1 }),
});

// ////////////////////////////////////////////////////////////////////////
// StorageKeys
// ////////////////////////////////////////////////////////////////////////
const StorageKeys = Object.freeze({
  // Preferences and search history
  PREFS: "mybeats.prefs.v1",
  RECENT_SEARCHES: "mybeats.recentSearches",

  // Playback persistence
  LAST_SONG: "mybeats_last_song",
  QUEUE: "mybeats_queue",
  QUEUE_INDEX: "mybeats_queue_index",
  CURRENT_TIME: "mybeats_current_time",
  IS_PLAYING: "mybeats_is_playing",
  VOLUME: "mybeats_volume",
  MUTED: "mybeats_muted",
  PLAYBACK_RATE: "mybeats_playback_rate",
  REPEAT_MODE: "mybeats_repeat_mode",
  SHUFFLED: "mybeats_shuffled",
  RECENTLY_PLAYED: "mybeats_recently_played",

  // Library data owned by the favourites store and playlist store
  FAVORITES: "mybeats.favorites.v1",
  PLAYLISTS: "mybeats.playlists.v1",

  // Cross-tab transport and opt-in event diagnostics
  SYNC: "mybeats.sync",
  DEBUG_EVENTS: "mybeats.debug.events",
});

// ////////////////////////////////////////////////////////////////////////
// Events
// ////////////////////////////////////////////////////////////////////////
const Events = Object.freeze({
  // Lifecycle and intent events (see EVENT_SPECS in core/events.js)
  SONG_BEFORE_CHANGE: "songbeforechange",
  PAGE_BEFORE_CHANGE: "pagebeforechange",

  // Required application events
  SONG_CHANGE: "songchange",
  ALBUM_CHANGE: "albumchange",
  FAVORITE_CHANGE: "favoritechange",
  QUEUE_CHANGE: "queuechange",
  PLAYLIST_CHANGE: "playlistchange",
  PAGE_CHANGE: "pagechange",
  THEME_CHANGE: "themechange",
  LIBRARY_READY: "libraryready",
  DRAWER_OPEN: "draweropen",
  DRAWER_CLOSE: "drawerclose",
  SEARCH_COMPLETE: "searchcomplete",

  // Supporting application events
  PLAYBACK_STATE: "playbackstate",
  PROGRESS: "progress",
  QUEUE_END: "queueend",
  RECENTLY_PLAYED: "recentlyplayed",
  PLAY_COUNT_CHANGE: "playcountchange",
  SEARCH_OPEN: "searchopen",
  SEARCH_CLOSE: "searchclose",
  MODAL_OPEN: "modalopen",
  MODAL_CLOSE: "modalclose",
  USER_IDLE: "useridle",
  USER_ACTIVE: "useractive",
  PWA_READY: "pwaready",
});

// ////////////////////////////////////////////////////////////////////////
// Routes
// ////////////////////////////////////////////////////////////////////////
const Routes = Object.freeze({
  HOME: "/home/",
  LIBRARY: "/library/",
  LIBRARY_ARTISTS_ALL: "/library/artists/all/",
  PLAYLISTS: "/playlists/",
  CREATE_PLAYLIST: "/playlists/new/",

  libraryMostPlayed: (kind) =>
    kind ? `/library/top/${kind}/` : "/library/mostplayed/",

  libraryView: (view) => (view && view !== "overview" ? `/library/${view}/` : "/library/"),

  favorites: (tab = "songs") => `/favorites/${tab}/`,

  playlist: (id) => (id ? `/playlist/${id}/` : "/playlists/"),

  editPlaylist: (id) => (id ? `/playlist/${id}/edit/` : "/playlists/"),

  artist: (artistId, albumId) => {
    if (!artistId) return "/home/";
    return albumId
      ? `/artist/${artistId}/album/${albumId}/`
      : `/artist/${artistId}/`;
  },
});

// ////////////////////////////////////////////////////////////////////////
// ElementIds
// ////////////////////////////////////////////////////////////////////////
const ElementIds = Object.freeze({
  AUDIO: "global-audio",
  MAIN_CONTENT: "main-content",
  MODAL: "modal",
  TOAST: "toast",
  NPROGRESS: "nprogress",
  VISUALIZER: "visualizer",

  PLAYER_DRAWER: "full-player-drawer",
  PLAYER_DRAWER_OVERLAY: "player-drawer-overlay",
  PLAY_PAUSE_DRAWER: "play-pause-drawer",
  PLAY_PAUSE_MINI: "toggle-play-mini",
  PROGRESS_FILL: "progress-fill",
  TOTAL_TIME: "total-time",
  SLEEP_BUTTON: "sleep-btn",
  SPEED_BUTTON: "speed-btn",
  LYRICS_OVERLAY: "lyrics-overlay",
  VIDEO_BUTTON: "video-btn",
  SHARE_BUTTON: "share-btn",
  QUEUE_MODAL: "queue-modal",
  QUEUE_LIST: "queue-list",
  QUEUE_TOGGLE: "queue-toggle",
  QUEUE_CLEAR: "queue-clear",
  QUEUE_SAVE_PLAYLIST: "queue-save-playlist",
  SAVE_QUEUE_NAME: "save-queue-playlist-name",
  SAVE_QUEUE_CONFIRM: "save-queue-playlist-confirm",

  SEARCH_INPUT: "search-input",
  SEARCH_BAR: "search-bar",
  SEARCH_OVERLAY: "search-overlay",
  SEARCH_RESULTS: "search-results-container",

  RAIL_TOP_ARTISTS: "rail-top-artists",
  RAIL_PLAYER_CARD: "rail-player-card",
  RAIL_PLAYER_ART: "rail-player-art",
  RAIL_PLAYER_TITLE: "rail-player-title",
  RAIL_PLAYER_ARTIST: "rail-player-artist",
  RAIL_PLAYER_PROGRESS: "rail-player-progress",
  RAIL_TIME_CURRENT: "rail-time-cur",
  RAIL_TIME_DURATION: "rail-time-dur",
  RAIL_SHUFFLE: "rail-shuffle",
  RAIL_FAVOURITE: "rail-fav",

  CREATE_PLAYLIST_MODAL: "create-playlist-modal",
  CREATE_PLAYLIST_BUTTON: "create-playlist-btn",
  NEW_PLAYLIST_NAME: "new-pl-name",
  ALBUM_WRAPPER: "album-wrapper",
  OFFLINE_TOGGLE: "bento-offline-toggle",
  ALBUM_SHARE: "bento-album-share",

  FAVORITES_CONTENT: "favorites-content",
  MODAL_OVERLAY: "modal-overlay",
  BREADCRUMB_TOGGLE: "breadcrumb-toggle",
  BREADCRUMB_ITEMS: "breadcrumb-items",
  OPEN_SEARCH: "open-search",
  CLOSE_SEARCH: "close-search",
  TOAST_CONTAINER: "popups-toast-container",
  APP_SHELL: "app-shell",
  SPINNER_STYLES: "mb-spinner-styles",

  MINI_PROGRESS: "mini-progress",
  DRAWER_CURRENT_TIME: "drawer-current-time",
  PLAYER_BAR: "player-bar-container",
  OPEN_DRAWER: "open-drawer",
  CLOSE_DRAWER: "close-drawer",
  CLOSE_QUEUE: "close-queue",
  MINI_FAVOURITE: "fav-mini",
  SKIP_FORWARD_MINI: "skip-forward-mini",
  PREVIOUS_BUTTON: "prev-btn",
  NEXT_BUTTON: "next-btn",
  SHUFFLE_BUTTON: "shuffle-btn",
  PROGRESS_CONTAINER: "progress-container",
  LIKE_BUTTON: "like-btn",

  HOME_COLLECTIONS: "homeCollectionsWrap",
  RECENT_SONGS: "recentSongs",
  MOST_PLAYED_SONGS: "mostPlayedSongs",
  HOME_FAVORITES: "homeFavoritesCard",

  RAIL_TOGGLE: "rail-toggle",
  RAIL_NEXT: "rail-next",
  RAIL_PREV: "rail-prev",
  RAIL_TOGGLE_ICON: "rail-toggle-icon",
});

// ////////////////////////////////////////////////////////////////////////
// StateClasses
// ////////////////////////////////////////////////////////////////////////
const StateClasses = Object.freeze({
  ACTIVE: "active",
  FAVORITED: "favorited",
  IS_FAVORITE: "is-favorite",
  IS_OPEN: "is-open",
  IS_PLAYING: "is-playing",
  IS_BUSY: "is-busy",
  HIDDEN: "hidden",
  SHOWN: "show",
});

// ////////////////////////////////////////////////////////////////////////
// Icons
// ////////////////////////////////////////////////////////////////////////
const Icons = {
  general: {
    close: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,

    heart: (size = 16, filled = false) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,

    playlistAdd: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,

    link: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,

    checkBadge: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,

    user: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M5.3 18.3C6.8 16.5 9.2 15 12 15s5.2 1.5 6.7 3.3"/></svg>`,

    album: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="12" cy="12" r="3"/></svg>`,

    search: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,

    moreVert: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>`,

    moreHoriz: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`,

    arrowRight: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`,

    plus: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,

    playlist: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,

    dragHandle: (size = 14) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>`,

    eye: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`,

    sparkles: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.9 5.8L20 12l-6.1 3.2L12 21l-1.9-5.8L4 12l6.1-3.2L12 3z"/></svg>`,

    grid: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,

    list: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>`,

    chevronDown: () =>
      `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>`,

    artist: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 0v8m0 0v4m0-4H4m8 0h8"/></svg>`,

    musicNote: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  },

  player: {
    play: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="currentColor"><path d="M6 3L16 10L6 17V3Z"/></svg>`,

    pause: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="currentColor"><rect x="5" y="3" width="4" height="14" rx="1"/><rect x="11" y="3" width="4" height="14" rx="1"/></svg>`,

    shuffle: (size = 16) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>`,
  },
};

// ////////////////////////////////////////////////////////////////////////
// DOM
// ////////////////////////////////////////////////////////////////////////
const DOM = {
  /** Get a single element by id. */
  id: (id) => document.getElementById(id),

  /** Get the first element matching `selector`. */
  get: (selector, root = document) => root.querySelector(selector),

  /** Get every element matching `selector` as a real array. */
  all: (selector, root = document) => Array.from(root.querySelectorAll(selector)),

  /** Set text content when the element exists. */
  text: (element, value) => {
    if (element) element.textContent = value;
  },

  /** Set inner HTML when the element exists. */
  html: (element, value) => {
    if (element) element.innerHTML = value;
  },

  /** Toggle a state class when the element exists. */
  toggle: (element, className, force) => {
    if (element) element.classList.toggle(className, force);
  },
};

/** Convenience namespace for browser-console inspection and debugging. */
window.MB = Object.freeze({
  Config,
  StorageKeys,
  Events,
  Routes,
  ElementIds,
  StateClasses,
  Icons,
  DOM,
});
