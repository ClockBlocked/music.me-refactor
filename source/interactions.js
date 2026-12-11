const svgIcon = (attributes, content) => `<svg ${attributes}>${content}</svg>`;

class PopupsManager {
  static escape = {
    text: (text = "") => Utils.esc(text),

    attr: (text = "") =>
      String(text)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;"),
  };

  static icons = {
    close: Icons.general.close,
    heart: Icons.general.heart,
    playlistAdd: Icons.general.playlistAdd,
    link: Icons.general.link,
    checkBadge: Icons.general.checkBadge,
    user: Icons.general.user,
    album: Icons.general.album,
    play: Icons.player.play,
    eye: Icons.general.eye,
    success: Icons.general.checkBadge,

    undo: (size = 16) =>
      svgIcon(
        `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
        `<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>`
      ),

    info: (size = 16) =>
      svgIcon(
        `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
        `<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>`
      ),

    warning: (size = 16) =>
      svgIcon(
        `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
        `<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>`
      ),

    error: (size = 16) =>
      svgIcon(
        `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
        `<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>`
      ),
  };

  constructor({ ui = null, container = document.body } = {}) {
    this.ui = ui;
    this.container =
      typeof container === "string" ? document.querySelector(container) : container;
    if (!this.container) this.container = document.body;

    this.toastContainer = null;

    document.addEventListener("keydown", this.keyHandler, true);
    window.addEventListener("resize", this.resizeHandler);

    this.toasts.ensure();
    this.tooltips.enable();
  }

  active = new Set();
  stack = [];
  destroyed = false;
  notificationHistory = [];
  tooltipSelector = "[data-tooltip]";

  keyHandler = (event) => this.onKeyDown(event);
  resizeHandler = () => this.repositionPopups();
  tooltipEnterHandler = (event) => this.onTooltipEnter(event);

  registry = {
    register: (popup) => {
      if (this.destroyed) return;
      this.active.add(popup);
      this.stack.push(popup);
    },

    unregister: (popup) => {
      if (this.destroyed) return;
      this.active.delete(popup);

      const index = this.stack.indexOf(popup);
      if (index >= 0) this.stack.splice(index, 1);
    },

    closeType: (type) => {
      [...this.stack].reverse().forEach((popup) => {
        if (popup.type === type && popup.isOpen) popup.hide();
      });
    },

    closeAll: () => {
      [...this.stack].reverse().forEach((popup) => {
        if (popup.isOpen) popup.hide();
      });
    },

    reposition: () => {
      this.active.forEach((popup) => {
        if (popup.isOpen && typeof popup.reposition === "function") popup.reposition();
      });
    },

    escape: (event) => {
      if (event.key !== "Escape") return;

      for (let index = this.stack.length - 1; index >= 0; index--) {
        const popup = this.stack[index];

        if (popup.isOpen && popup.type !== "toast" && popup.closable !== false) {
          event.preventDefault();
          event.stopPropagation();
          popup.hide();
          break;
        }
      }
    },
  };

  tooltips = {
    enable: (selector = "[data-tooltip]") => {
      this.tooltipSelector = selector;
      document.addEventListener("mouseenter", this.tooltipEnterHandler, true);
    },

    enter: (event) => {
      const target = event.target.closest && event.target.closest(this.tooltipSelector);
      if (!target || target.popupsTooltip) return;

      const text = target.dataset.tooltip;
      if (!text || !text.trim()) return;

      const tip = new PopupsTooltip(this, { target, text });
      target.popupsTooltip = tip;

      tip.enterTimer = setTimeout(() => {
        tip.enterTimer = null;
        tip.show();
      }, 250);

      const leave = () => {
        clearTimeout(tip.enterTimer);
        tip.enterTimer = null;
        tip.hide();
        target.removeEventListener("mouseleave", leave);
        target.removeEventListener("mousedown", leave);
        target.popupsTooltip = null;
      };

      target.addEventListener("mouseleave", leave, { once: true });
      target.addEventListener("mousedown", leave, { once: true });
    },
  };

  toasts = {
    ensure: () => {
      if (this.toastContainer) return this.toastContainer;

      let el = DOM.id(ElementIds.TOAST_CONTAINER);

      if (!el) {
        el = document.createElement("div");
        el.id = "popups-toast-container";
        el.className = "popups-toast-container";
        document.body.appendChild(el);
      }

      this.toastContainer = el;
      el.addEventListener("mouseenter", () => el.classList.add("popups-stack-expanded"));
      el.addEventListener("mouseleave", () => el.classList.remove("popups-stack-expanded"));

      return el;
    },

    restack: () => {
      if (!this.toastContainer) return;

      this.toastContainer
        .querySelectorAll(".popups-toast")
        .forEach((toast, index) => toast.setAttribute("data-stack-idx", index));
    },

    push: (options) => {
      this.notificationHistory.unshift({
        id: Date.now() + Math.random(),
        type: options.type || "info",
        title: options.title || "",
        message: options.message || "",
        timestamp: new Date().toISOString(),
      });

      if (this.notificationHistory.length > 50) this.notificationHistory.length = 50;

      const popup = new PopupsToast(this, options);
      popup.show();

      return popup;
    },
  };

  notices = {
    list: (notifications) => {
      if (!notifications.length) {
        return `<div class="notifications-empty">No notifications yet</div>`;
      }

      return notifications
        .map(
          (notification) => `
        <div class="notification-item notification-${notification.type}">
          <span class="notification-icon">${PopupsManager.icons[notification.type] ? PopupsManager.icons[notification.type](16) : PopupsManager.icons.info(16)}</span>
          <div class="notification-content">
            ${notification.title ? `<div class="notification-title">${PopupsManager.escape.text(notification.title)}</div>` : ""}
            <div class="notification-message">${PopupsManager.escape.text(notification.message)}</div>
          </div>
          <div class="notification-time">${new Date(notification.timestamp).toLocaleTimeString()}</div>
        </div>
      `
        )
        .join("");
    },

    wrapper: (notifications, showMore) => `
      <div class="notifications-popover-wrapper">
        <div class="notifications-header"><h3>Notifications</h3></div>
        <div class="notifications-list">${PopupsManager.notices.list(notifications)}</div>
        ${showMore ? `<div class="notifications-load-more"><button class="load-more-btn" data-action="load-more">Load earlier</button><div class="load-more-spinner" style="display:none;"><span class="spinner"></span>Loading…</div></div>` : ""}
      </div>
    `,

    panel: (anchorEl) => {
      if (!anchorEl || !this.notificationHistory.length) return;

      const pageSize = 8;
      let currentOffset = 0;

      const initialSlice = this.notificationHistory.slice(0, pageSize);
      const hasMore = this.notificationHistory.length > pageSize;

      const popover = this.views.popover({
        content: PopupsManager.notices.wrapper(initialSlice, hasMore),
        persistentActions: ["load-more"],
        onAction: (action) => {
          if (action !== "load-more") return;

          const loadMoreBtn = popover.el.querySelector(".load-more-btn");
          const spinner = popover.el.querySelector(".load-more-spinner");
          if (!loadMoreBtn || !spinner) return;

          loadMoreBtn.style.display = "none";
          spinner.style.display = "flex";

          setTimeout(() => {
            currentOffset += pageSize;

            const allCurrent = this.notificationHistory.slice(0, currentOffset + pageSize);
            const stillHasMore = this.notificationHistory.length > currentOffset + pageSize;

            const listEl = popover.el.querySelector(".notifications-list");
            if (listEl) listEl.innerHTML = PopupsManager.notices.list(allCurrent);

            const loadMoreSection = popover.el.querySelector(".notifications-load-more");
            if (!loadMoreSection) return;

            if (stillHasMore) {
              loadMoreSection.innerHTML = `<button class="load-more-btn" data-action="load-more">Load earlier</button><div class="load-more-spinner" style="display:none;"><span class="spinner"></span>Loading…</div>`;
            } else {
              loadMoreSection.remove();
            }
          }, 1500);
        },
      });

      const rect = anchorEl.getBoundingClientRect();
      const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const offsetLeft = 7 * rootFontSize;
      const popoverWidth = popover.el.offsetWidth;

      let left = rect.left + rect.width / 2 - offsetLeft;

      if (left + popoverWidth > window.innerWidth - 12) {
        left = window.innerWidth - 12 - popoverWidth;
      }
      if (left < 12) left = 12;

      popover.el.style.left = `${left}px`;
      popover.el.style.top = `${rect.bottom + 8}px`;
    },
  };

  menus = {
    song: (songId, event) => {
      const state = this.ui && this.ui.state;
      const song = state && typeof state.getSongById === "function" && state.getSongById(songId);
      if (!song) return null;

      const getIsFav = () =>
        Boolean(
          this.ui &&
            this.ui.favorites &&
            typeof this.ui.favorites.isSong === "function" &&
            this.ui.favorites.isSong(songId)
        );

      const isFav = getIsFav();

      const isCached =
        window.offlineCache &&
        typeof window.offlineCache.isCached === "function" &&
        window.offlineCache.isCached(song);

      const dataAttr = (data) => {
        if (!data) return "";

        return Object.entries(data)
          .map(([key, value]) => `data-${key}="${PopupsManager.escape.attr(value)}"`)
          .join(" ");
      };

      const dropdown = this.views.dropdown({
        triggerEvent: event,
        header: {
          title: song.title,
          subtitle: song.artist || "",
        },

        persistentActions: ["add-fav"],

        groups: [
          [
            {
              action: "add-fav",
              label: isFav ? "Remove from Favorites" : "Add to Favorites",
              iconHTML: PopupsManager.icons.heart(16, isFav),
              style: isFav ? "color:rgb(var(--colorPink))" : "",
            },
            {
              action: "add-playlist",
              label: "Add to Playlist",
              iconHTML: PopupsManager.icons.playlistAdd(16),
            },
          ],
          [
            {
              action: "copy-link",
              label: "Copy link",
              iconHTML: PopupsManager.icons.link(16),
            },
            {
              action: "offline-toggle",
              label: isCached ? "Remove offline copy" : "Cache for offline",
              iconHTML: PopupsManager.icons.checkBadge(16),
            },
          ],
          [
            {
              action: "view-artist",
              label: "View Artist",
              iconHTML: PopupsManager.icons.user(16),
              data: { artistId: song.artistId },
            },
            {
              action: "view-album",
              label: "View Album",
              iconHTML: PopupsManager.icons.album(16),
              data: {
                artistId: song.artistId,
                albumId: song.albumId,
              },
            },
          ],
        ],

        itemExtraData: dataAttr,

        onAction: (action) => {
          if (action === "add-fav" && this.ui && this.ui.favorites) {
            this.ui.favorites.toggleSong(song);
          } else if (action === "add-playlist") {
            if (
              window.favoritesPlaylists &&
              typeof window.favoritesPlaylists.addToPlaylistModal === "function"
            ) {
              window.favoritesPlaylists.addToPlaylistModal(song);
            }
          } else if (action === "view-artist") {
            if (this.ui && typeof this.ui.navigate === "function") {
              this.ui.navigate("artist", song.artistId);
            }
          } else if (action === "view-album") {
            if (this.ui && typeof this.ui.navigate === "function") {
              this.ui.navigate("artist", song.artistId, song.albumId);
            }
          } else if (action === "copy-link") {
            const url = `${window.location.origin}/artist/${song.artistId}/album/${song.albumId}?song=${song.id}`;

            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard
                .writeText(url)
                .then(() => this.toast({ message: "Link copied to clipboard" }));
            }
          } else if (action === "offline-toggle") {
            if (!window.offlineCache) return;

            if (window.offlineCache.isCached && window.offlineCache.isCached(song)) {
              if (window.offlineCache.removeSong) window.offlineCache.removeSong(song);
            } else if (window.offlineCache.cacheSong) {
              window.offlineCache.cacheSong(song);
            }
          }
        },
      });

      const updateFavoriteOption = () => {
        if (!dropdown.el || !dropdown.isOpen) return;

        const favoriteButton = dropdown.el.querySelector('[data-action="add-fav"]');
        if (!favoriteButton) return;

        const isFavorite = getIsFav();
        const label = favoriteButton.querySelector(".label");
        const icon = favoriteButton.querySelector(".icon");

        if (label) {
          label.textContent = isFavorite ? "Remove from Favorites" : "Add to Favorites";
        }

        if (icon) {
          icon.innerHTML = PopupsManager.icons.heart(16, isFavorite);
        }

        favoriteButton.style.color = isFavorite ? "rgb(var(--colorPink))" : "";
        favoriteButton.setAttribute("aria-pressed", String(isFavorite));
      };

      const onFavoritesChanged = (event) => {
        const detail = event.detail || {};

        if (String(detail.type) === "song" && String(detail.id) === String(songId)) {
          updateFavoriteOption();
        }
      };

      window.addEventListener(Events.FAVORITES_CHANGED, onFavoritesChanged);

      dropdown.beforeDestroy = () => {
        window.removeEventListener(Events.FAVORITES_CHANGED, onFavoritesChanged);
      };

      updateFavoriteOption();

      return dropdown;
    },

    artist: async (artistId, event) => {
      const state = this.ui && this.ui.state;
      if (!state) return null;

      const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
      if (!artist) return null;

      const albumCount = (artist.albums || []).length;
      const listeners = artist.monthlyListeners || "24.5K";
      const topPlays = artist.topSong && artist.topSong.plays ? artist.topSong.plays : "12.3K";

      const content = `
      <div class="popover-gradient-border"></div>
      <div class="popover-content">
        <div class="popover-header">
          <div class="popover-avatar-wrapper">
            <img src="${PopupsManager.escape.attr(artist.imageUrl || "")}" class="popover-avatar" alt="${PopupsManager.escape.attr(artist.artist)}">
            <div class="popover-avatar-glow"></div>
          </div>
          <div class="popover-title-section">
            <h3 class="popover-artist-name">${PopupsManager.escape.text(artist.artist)}</h3>
            <span class="popover-genre-badge">${PopupsManager.escape.text(artist.genre || "Artist")}</span>
          </div>
        </div>
        <div class="popover-stats">
          <div class="popover-stat"><span class="popover-stat-value">${albumCount}</span><span class="popover-stat-label">Albums</span></div>
          <div class="popover-stat-divider"></div>
          <div class="popover-stat"><span class="popover-stat-value">${listeners}</span><span class="popover-stat-label">Listeners</span></div>
          <div class="popover-stat-divider"></div>
          <div class="popover-stat"><span class="popover-stat-value">${topPlays}</span><span class="popover-stat-label">Plays</span></div>
        </div>
        <div class="popups-popover-actions">
          <button class="popups-action-btn popups-action-primary" data-action="go-artist">${PopupsManager.icons.eye(18)}<span>View Profile</span></button>
          <button class="popups-action-btn popups-action-secondary" data-action="play-top">${PopupsManager.icons.play(18)}<span>Play Top Hit</span></button>
        </div>
        <div class="popover-footer">
          <div class="popover-waveform"><span></span><span></span><span></span><span></span><span></span></div>
          <span class="popover-tip">Click outside to close</span>
        </div>
      </div>
    `;

      return this.views.popover({
        triggerEvent: event,
        variant: "artist",
        size: "artist",
        content,
        onAction: async (action) => {
          if (navigator.vibrate && typeof navigator.vibrate === "function") navigator.vibrate(20);

          if (action === "go-artist") {
            if (this.ui && typeof this.ui.navigate === "function") {
              this.ui.navigate("artist", artistId);
            }
          } else if (action === "play-top") {
            const firstAlbum = (artist.albums || [])[0];
            if (!firstAlbum) return;

            const queue = await Utils.albumQueue(artist.id, firstAlbum.id);
            if (queue.length && this.ui && this.ui.audioPlayer) {
              this.ui.audioPlayer.playSong(queue[0], queue, true, "album");
            }
          }
        },
      });
    },
  };

  views = {
    modal: (options) => {
      const popup = new PopupsModal(this, options);
      popup.show();
      return popup;
    },

    dialog: (options) => {
      const {
        title = "",
        message = "",
        confirmLabel = "Confirm",
        cancelLabel = "Cancel",
        dangerous = false,
        onConfirm,
        onCancel,
        size = "sm",
      } = options;

      const popup = new PopupsModal(this, {
        title,
        size,
        closable: false,
        content: `<p class="popups-dialog-message">${PopupsManager.escape.text(message)}</p>`,
        actions: [
          { label: cancelLabel, action: "cancel", type: "secondary" },
          { label: confirmLabel, action: "confirm", type: dangerous ? "danger" : "primary" },
        ],
        onAction: (action) => {
          if (action === "confirm") onConfirm && onConfirm();
          else onCancel && onCancel();
        },
        onClose: () => {
          onCancel && onCancel();
        },
      });

      popup.show();
      return popup;
    },

    dropdown: (options) => {
      const popup = new PopupsDropdown(this, options);
      popup.show();
      return popup;
    },

    popover: (options) => {
      const popup = new PopupsPopover(this, options);
      popup.show();
      return popup;
    },

    tooltip: (target, text) => {
      const options = target instanceof HTMLElement ? { target, text } : target;
      const popup = new PopupsTooltip(this, options);
      popup.show();
      return popup;
    },
  };

  register(popup) { return this.registry.register(popup); }
  unregister(popup) { return this.registry.unregister(popup); }
  closeType(type) { return this.registry.closeType(type); }
  closeAll() { return this.registry.closeAll(); }
  repositionPopups() { return this.registry.reposition(); }
  onKeyDown(event) { return this.registry.escape(event); }
  enableTooltips(selector) { return this.tooltips.enable(selector); }
  onTooltipEnter(event) { return this.tooltips.enter(event); }
  ensureToastContainer() { return this.toasts.ensure(); }
  updateToastStack() { return this.toasts.restack(); }
  toast(options) { return this.toasts.push(options); }
  showNotificationPanel(anchorEl) { return this.notices.panel(anchorEl); }
  showSongMenu(songId, event) { return this.menus.song(songId, event); }
  showArtistPopover(artistId, event) { return this.menus.artist(artistId, event); }
  modal(options) { return this.views.modal(options); }
  dialog(options) { return this.views.dialog(options); }
  dropdown(options) { return this.views.dropdown(options); }
  popover(options) { return this.views.popover(options); }
  tooltip(target, text) { return this.views.tooltip(target, text); }

  destroy() {
    this.closeAll();
    this.destroyed = true;
    document.removeEventListener("keydown", this.keyHandler, true);
    window.removeEventListener("resize", this.resizeHandler);
    document.removeEventListener("mouseenter", this.tooltipEnterHandler, true);
  }
}

class PopupsBase {
  constructor(manager, options = {}) {
    this.manager = manager;
    this.options = options;
    this.type = "base";
    this.closable = true;
    this.el = null;
    this.isOpen = false;
    this.destroyed = false;
  }

  items = {
    find: (action) => {
      const groups = Array.isArray(this.options.groups) ? this.options.groups : [];

      for (const group of groups) {
        if (!Array.isArray(group)) continue;

        for (const item of group) {
          if (String(item.action) === String(action)) return item;
        }
      }

      return null;
    },
  };

  render() {
    return document.createElement("div");
  }

  findItem(action) { return this.items.find(action); }

  show() {
    if (this.destroyed) return;

    this.el = this.render();
    if (!this.el) return;

    this.manager.container.appendChild(this.el);
    this.attachEvents();

    this.isOpen = true;
    this.manager.register(this);

    requestAnimationFrame(() => this.el.classList.add("popups-open"));
  }

  hide() {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;

    if (this.options.onClose && typeof this.options.onClose === "function") {
      try {
        this.options.onClose(this);
      } catch (error) {
        console.error(error);
      }
    }

    if (this.el) this.el.classList.remove("popups-open");
    setTimeout(() => this.destroy(), 220);
  }

  destroy() {
    if (this.destroyed) return;

    this.beforeDestroy && this.beforeDestroy();
    this.detachEvents && this.detachEvents();

    if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);

    this.destroyed = true;
    this.manager.unregister(this);
    this.el = null;
  }

  attachEvents() {}
  detachEvents() {}
}

class PopupsModal extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "modal";
    this.closable = options.closable !== false;
  }

  events = {
    click: (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;

      event.stopPropagation();

      const action = button.dataset.action;
      const item = this.findItem(action);

      if (this.options.onAction && typeof this.options.onAction === "function") {
        this.options.onAction(action, item);
      } else if (item && typeof item.onClick === "function") {
        item.onClick(action, item);
      }

      const persistentActions = Array.isArray(this.options.persistentActions)
        ? this.options.persistentActions
        : [];

      if (!persistentActions.includes(action)) {
        this.hide();
      }
    },

    backdrop: (event) => {
      if (event.target !== this.el) return;

      event.preventDefault();
      this.bounce();
    },

    outside: (event) => {
      if (!this.el.contains(event.target)) this.hide();
    },
  };

  render() {
    const overlay = document.createElement("div");
    overlay.className = "popups-overlay";
    overlay.setAttribute("role", "presentation");

    const size = this.options.size || "md";
    const closable = this.closable;
    const actions = Array.isArray(this.options.actions) ? this.options.actions : [];

    const actionButtons = actions
      .map((action, index) => {
        const actionName = action.action !== undefined ? action.action : String(index);

        return `<button class="popups-btn popups-btn-${action.type || "secondary"}" data-action="${PopupsManager.escape.attr(actionName)}" type="button">${PopupsManager.escape.text(action.label || "")}</button>`;
      })
      .join("");

    overlay.innerHTML = `
      <div class="popups-modal popups-size-${size} popups-surface" role="dialog" aria-modal="true">
        ${
          this.options.title
            ? `<div class="popups-modal-header"><h3 class="popups-modal-title">${PopupsManager.escape.text(this.options.title)}</h3>${closable ? `<button class="popups-close-btn" data-action="close" aria-label="Close">${PopupsManager.icons.close(18)}</button>` : ""}</div>`
            : closable
              ? `<button class="popups-close-btn popups-close-float" data-action="close" aria-label="Close">${PopupsManager.icons.close(18)}</button>`
              : ""
        }
        <div class="popups-modal-body"></div>
        ${actionButtons ? `<div class="popups-modal-footer">${actionButtons}</div>` : ""}
      </div>
    `;

    const body = overlay.querySelector(".popups-modal-body");
    const content = this.options.content;

    if (content instanceof HTMLElement) body.appendChild(content);
    else if (content != null) body.innerHTML = String(content);

    return overlay;
  }

  attachEvents() {
    this.el.addEventListener("mousedown", this.events.backdrop);
    this.el.addEventListener("click", this.events.click);

    setTimeout(() => {
      document.addEventListener("click", this.events.outside, { once: true });
    }, 0);
  }

  detachEvents() {
    if (this.el) {
      this.el.removeEventListener("mousedown", this.events.backdrop);
      this.el.removeEventListener("click", this.events.click);
    }

    document.removeEventListener("click", this.events.outside);
  }

  bounce() {
    const inner = this.el && this.el.querySelector(".popups-modal, .popups-dialog");
    if (!inner) return;

    inner.classList.remove("popups-bounce");
    void inner.offsetWidth;
    inner.classList.add("popups-bounce");
    setTimeout(() => inner.classList.remove("popups-bounce"), 300);
  }
}

class PopupsDropdown extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "dropdown";
  }

  events = {
    click: (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;

      event.stopPropagation();

      const action = button.dataset.action;
      const item = this.findItem(action);

      if (this.options.onAction && typeof this.options.onAction === "function") {
        this.options.onAction(action, item);
      } else if (item && typeof item.onClick === "function") {
        item.onClick(action, item);
      }

      this.hide();
    },

    outside: (event) => {
      if (!this.el.contains(event.target)) this.hide();
    },
  };

  geometry = {
    at: (x, y) => {
      const pad = 12;

      this.el.style.setProperty("--popups-x", `${x}px`);
      this.el.style.setProperty("--popups-y", `${y}px`);
      this.el.style.left = `${x}px`;
      this.el.style.top = `${y}px`;

      requestAnimationFrame(() => {
        const rect = this.el.getBoundingClientRect();

        let left = x;
        let top = y;

        if (rect.right > window.innerWidth - pad) left = window.innerWidth - rect.width - pad;
        if (left < pad) left = pad;
        if (rect.bottom > window.innerHeight - pad) top = window.innerHeight - rect.height - pad;
        if (top < pad) top = pad;

        this.el.style.left = `${left}px`;
        this.el.style.top = `${top}px`;
      });
    },

    rect: (rect) => this.geometry.at(rect.left, rect.bottom + 6),
  };

  render() {
    const el = document.createElement("div");
    el.className = "song menu";
    el.setAttribute("role", "menu");
    el.setAttribute("data-popup", "dropdown");

    const header = this.options.header;
    const groups = Array.isArray(this.options.groups) ? this.options.groups : [];
    const extras = this.options.itemExtraData || (() => "");

    const html = [];

    if (header) {
      html.push(
        `<div class="header"><span class="title">${PopupsManager.escape.text(header.title || "")}</span><span class="subtitle">${PopupsManager.escape.text(header.subtitle || "")}</span></div><div class="divider"></div>`
      );
    }

    let groupIndex = 0;

    groups.forEach((group) => {
      if (!Array.isArray(group) || group.length === 0) return;
      if (groupIndex > 0) html.push('<div class="divider"></div>');
      groupIndex += 1;

      html.push('<div class="group">');

      group.forEach((item) => {
        const extra = typeof extras === "function" ? extras(item.data) : extras;

        html.push(`
          <button class="option" data-action="${PopupsManager.escape.attr(item.action)}" ${item.style ? `style="${PopupsManager.escape.attr(item.style)}"` : ""} ${extra} type="button">
            ${item.iconHTML ? `<span class="icon">${item.iconHTML}</span>` : ""}
            <span class="label">${PopupsManager.escape.text(item.label || item.action)}</span>
          </button>
        `);
      });

      html.push("</div>");
    });

    el.innerHTML = html.join("");
    return el;
  }

  show() {
    super.show();

    const event = this.options.triggerEvent;
    if (event && typeof event.clientX === "number") this.geometry.at(event.clientX, event.clientY);
    else if (this.options.rect) this.geometry.rect(this.options.rect);
  }

  positionAt(x, y) { this.geometry.at(x, y); }
  positionAtRect(rect) { this.geometry.rect(rect); }

  attachEvents() {
    this.el.addEventListener("click", this.events.click);

    setTimeout(() => {
      document.addEventListener("click", this.events.outside, { once: true });
    }, 0);
  }

  detachEvents() {
    if (this.el) this.el.removeEventListener("click", this.events.click);
    document.removeEventListener("click", this.events.outside);
  }
}

class PopupsPopover extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "popover";
  }

  events = {
    click: (event) => {
      event.stopPropagation();

      const button = event.target.closest("[data-action]");
      if (!button) return;

      const action = button.dataset.action;

      if (this.options.onAction && typeof this.options.onAction === "function") {
        this.options.onAction(action, button.dataset, this);
      }

      if (!this.options.persistentActions || !this.options.persistentActions.includes(action)) {
        this.hide();
      }
    },

    outside: (event) => {
      if (!this.el.contains(event.target)) this.hide();
    },
  };

  geometry = {
    at: (x, y) => {
      const pad = 20;

      this.el.style.left = `${x}px`;
      this.el.style.top = `${y}px`;

      requestAnimationFrame(() => {
        const rect = this.el.getBoundingClientRect();

        let left = x;
        let top = y;

        if (rect.right > window.innerWidth - pad) left = window.innerWidth - rect.width - pad;
        if (left < pad) left = pad;
        if (rect.bottom > window.innerHeight - pad) top = window.innerHeight - rect.height - pad;
        if (top < pad) top = pad;

        this.el.style.left = `${left}px`;
        this.el.style.top = `${top}px`;
      });
    },
  };

  render() {
    const el = document.createElement("div");
    const size = this.options.size || "md";

    el.className = `popups-popover popups-popover-${size} popups-surface animate-popoverReveal`;
    el.setAttribute("data-popover", this.options.variant || "generic");
    el.innerHTML = `<div class="popups-popover-inner">${this.options.content || ""}</div>`;

    return el;
  }

  show() {
    super.show();

    const event = this.options.triggerEvent;
    if (event && typeof event.clientX === "number") this.geometry.at(event.clientX, event.clientY);
    else if (this.options.x != null && this.options.y != null) {
      this.geometry.at(this.options.x, this.options.y);
    }
  }

  positionAt(x, y) { this.geometry.at(x, y); }

  attachEvents() {
    this.el.addEventListener("click", this.events.click);

    setTimeout(() => {
      window.addEventListener("click", this.events.outside, { once: true });
    }, 10);
  }

  detachEvents() {
    if (this.el) this.el.removeEventListener("click", this.events.click);
    window.removeEventListener("click", this.events.outside);
  }

  hide() {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;

    if (this.options.onClose && typeof this.options.onClose === "function") {
      try {
        this.options.onClose(this);
      } catch (error) {
        console.error(error);
      }
    }

    if (this.el) this.el.style.animation = "popoverFadeOut 0.2s ease forwards";
    setTimeout(() => this.destroy(), 200);
  }
}

class PopupsTooltip extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "tooltip";
    this.target = options.target;
    this.text = options.text || "";
  }

  render() {
    const el = document.createElement("div");
    el.className = "popups-tooltip";
    el.textContent = this.text;
    return el;
  }

  show() {
    if (this.destroyed || !this.target || !this.target.isConnected) return;

    document.body.appendChild(this.el);
    this.position();

    this.isOpen = true;
    this.manager.register(this);
    requestAnimationFrame(() => this.el.classList.add("popups-open"));
  }

  position() {
    if (!this.target || !this.el) return;

    const rect = this.target.getBoundingClientRect();
    const tipRect = this.el.getBoundingClientRect();
    const pad = 8;

    let top = rect.top - tipRect.height - 6;
    let left = rect.left + rect.width / 2 - tipRect.width / 2;

    if (top < pad) top = rect.bottom + 6;
    if (left < pad) left = pad;

    if (left + tipRect.width > window.innerWidth - pad) {
      left = window.innerWidth - tipRect.width - pad;
    }

    this.el.style.top = `${top}px`;
    this.el.style.left = `${left}px`;
  }

  hide() {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;

    if (this.el) this.el.classList.remove("popups-open");
    setTimeout(() => this.destroy(), 160);
  }
}

class PopupsToast extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "toast";
    this.duration = Number(options.duration) || 5000;
    this.remaining = this.duration;
    this.paused = false;
    this.dragStartX = 0;
    this.dragging = false;
  }

  events = {
    close: () => this.hide(),

    undo: (event) => {
      event.stopPropagation();
      if (this.options.onUndo) this.options.onUndo(this);
      this.hide();
    },

    enter: () => {
      this.paused = true;
    },

    leave: () => {
      this.paused = false;
      this.lastTick = performance.now();
    },

    pointerDown: (event) => {
      if (event.target.closest(".popups-toast-close, .popups-toast-undo")) return;

      this.dragging = true;
      this.dragStartX = event.clientX;
      this.el.classList.add("popups-toast-dragging");
      this.el.style.transition = "none";

      if (event.target.setPointerCapture) event.target.setPointerCapture(event.pointerId);
    },

    pointerMove: (event) => {
      if (!this.dragging) return;

      const distance = event.clientX - this.dragStartX;
      const scale = this.stack.scale();

      this.el.style.transform = `translate3d(${distance}px, 0, 0) scale(${scale})`;
    },

    pointerUp: (event) => {
      if (!this.dragging) return;
      this.dragging = false;

      const distance = event.clientX - this.dragStartX;

      this.el.classList.remove("popups-toast-dragging");
      this.el.style.transition = "";
      this.el.style.transform = "";

      if (distance > 100) {
        this.el.classList.add("popups-toast-out-right");
        setTimeout(() => this.destroy(), 350);
      } else if (distance < -100) {
        this.el.classList.add("popups-toast-out-left");
        setTimeout(() => this.destroy(), 350);
      }
    },
  };

  stack = {
    scale: () => {
      const index = Number(this.el.getAttribute("data-stack-idx")) || 0;

      if (index === 0) return 1;
      if (index === 1) return 0.96;
      if (index === 2) return 0.92;

      return 0.88;
    },
  };

  progress = {
    tick: () => {
      if (this.destroyed || !this.isOpen) return;

      const now = performance.now();

      if (!this.paused) {
        this.remaining -= now - this.lastTick;

        const percentage = Math.max(0, (this.remaining / this.duration) * 100);
        if (this.fill) this.fill.style.width = `${percentage}%`;

        if (this.remaining <= 0) {
          this.hide();
          return;
        }
      }

      this.lastTick = now;
      this.raf = requestAnimationFrame(() => this.progress.tick());
    },
  };

  render() {
    const type = ["info", "success", "warning", "error"].includes(this.options.type)
      ? this.options.type
      : "info";
    const iconMap = { info: "info", success: "success", warning: "warning", error: "error" };

    const el = document.createElement("div");
    el.className = `popups-toast popups-toast-${type}`;
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");

    const hasUndo = this.options.onUndo && typeof this.options.onUndo === "function";

    el.innerHTML = `
      <div class="popups-toast-progress"><div class="popups-toast-progress-fill"></div></div>
      <button class="popups-toast-close" aria-label="Close">${PopupsManager.icons.close(14)}</button>
      <div class="popups-toast-icon">${PopupsManager.icons[iconMap[type]](18)}</div>
      <div class="popups-toast-body">
        ${this.options.title ? `<div class="popups-toast-title">${PopupsManager.escape.text(this.options.title)}</div>` : ""}
        ${this.options.message ? `<div class="popups-toast-message">${PopupsManager.escape.text(this.options.message)}</div>` : ""}
      </div>
      ${hasUndo ? `<button class="popups-toast-undo" aria-label="Undo">${PopupsManager.icons.undo(14)}<span>Undo</span></button>` : ""}
    `;

    this.fill = el.querySelector(".popups-toast-progress-fill");
    return el;
  }

  show() {
    if (this.destroyed) return;

    this.el = this.render();

    const container = this.manager.ensureToastContainer();
    container.insertBefore(this.el, container.firstChild);

    this.manager.updateToastStack();
    this.attachEvents();

    this.isOpen = true;
    this.manager.register(this);
    requestAnimationFrame(() => this.el.classList.add("popups-open"));

    this.lastTick = performance.now();
    this.progress.tick();
  }

  hide(direction = null) {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;

    cancelAnimationFrame(this.raf);

    if (direction === "left") this.el.classList.add("popups-toast-out-left");
    else if (direction === "right") this.el.classList.add("popups-toast-out-right");
    else this.el.classList.add("popups-toast-fade-out");

    if (this.options.onClose && typeof this.options.onClose === "function") {
      setTimeout(() => {
        try {
          this.options.onClose(this);
        } catch (error) {
          console.error(error);
        }
      }, 250);
    }

    setTimeout(() => {
      this.destroy();
      this.manager.updateToastStack();
    }, 350);
  }

  attachEvents() {
    const closeBtn = this.el.querySelector(".popups-toast-close");
    const undoBtn = this.el.querySelector(".popups-toast-undo");

    closeBtn && closeBtn.addEventListener("click", this.events.close);

    if (undoBtn) undoBtn.addEventListener("click", this.events.undo);

    this.el.addEventListener("mouseenter", this.events.enter);
    this.el.addEventListener("mouseleave", this.events.leave);
    this.el.addEventListener("pointerdown", this.events.pointerDown);
    this.el.addEventListener("pointermove", this.events.pointerMove);
    this.el.addEventListener("pointerup", this.events.pointerUp);
    this.el.addEventListener("pointercancel", this.events.pointerUp);
  }

  detachEvents() {
    if (!this.el) return;

    const closeBtn = this.el.querySelector(".popups-toast-close");
    const undoBtn = this.el.querySelector(".popups-toast-undo");

    closeBtn && closeBtn.removeEventListener("click", this.events.close);
    undoBtn && undoBtn.removeEventListener("click", this.events.undo);

    this.el.removeEventListener("mouseenter", this.events.enter);
    this.el.removeEventListener("mouseleave", this.events.leave);
    this.el.removeEventListener("pointerdown", this.events.pointerDown);
    this.el.removeEventListener("pointermove", this.events.pointerMove);
    this.el.removeEventListener("pointerup", this.events.pointerUp);
    this.el.removeEventListener("pointercancel", this.events.pointerUp);
  }

  getStackScale() { return this.stack.scale(); }
  tick() { return this.progress.tick(); }
}

class HeartStore {
  constructor(favoritesPlaylists, state) {
    this.fav = favoritesPlaylists;
    this.state = state;
    this.localOverrides = new Map();
  }

  overrides = {
    make: (type, id) => `${type}:${id}`,

    get: (type, id) => this.localOverrides.get(this.overrides.make(type, id)),

    set: (type, id, value) => {
      this.localOverrides.set(this.overrides.make(type, id), value);
    },

    clear: (type, id) => {
      this.localOverrides.delete(this.overrides.make(type, id));
    },
  };

  read(type, id) {
    const fav = this.fav;

    switch (type) {
      case "song":     return fav.isSong(id);
      case "artist":   return fav.isArtist(id);
      case "album":    return fav.isAlbum(id);
      case "playlist": return typeof fav.isPlaylist === "function" ? fav.isPlaylist(id) : false;
      default:         return false;
    }
  }

  makeKey(type, id) { return this.overrides.make(type, id); }

  is(type, id) {
    const override = this.overrides.get(type, id);
    if (override !== undefined) return override;

    return this.read(type, id);
  }

  setOverride(type, id, value) { this.overrides.set(type, id, value); }

  clearOverride(type, id) { this.overrides.clear(type, id); }

  async set(type, id, value) {
    if (this.is(type, id) === value) return;
    this.clearOverride(type, id);

    const fav = this.fav;

    switch (type) {
      case "song": {
        const song = this.state.getSongById(id);
        if (song) await Promise.resolve(fav.toggleSong(song));
        break;
      }
      case "artist":
        await Promise.resolve(fav.toggleArtist(id));
        break;
      case "album":
        await Promise.resolve(fav.toggleAlbum(id));
        break;
      case "playlist":
        if (typeof fav.togglePlaylist === "function") await Promise.resolve(fav.togglePlaylist(id));
        break;
    }
  }
}

class HeartButton {
  constructor(el, type, id, manager) {
    this.el = el;
    this.type = type;
    this.id = String(id);
    this.manager = manager;
    this.isHovering = false;
    this.phase = null;
    this.timer = null;

    el.addEventListener("mouseenter", this.events.enter);
    el.addEventListener("mouseleave", this.events.leave);
    el.addEventListener("click", this.events.click);
    el.classList.add("heart-bound");

    this.render();
  }

  events = {
    enter: () => {
      this.isHovering = true;
      this.render();
    },

    leave: () => {
      this.isHovering = false;
      this.render();
    },

    click: (event) => this.actions.click(event),
  };

  actions = {
    click: async (event) => {
      event.stopPropagation();
      event.preventDefault();

      if (this.phase === "confirm" || this.phase === "error") return;

      const wasLiked = this.liked;

      try {
        if (wasLiked) {
          await this.manager.store.set(this.type, this.id, false);
          this.phase = null;
          this.render();
        } else {
          this.phase = "confirm";
          this.render();

          await this.manager.store.set(this.type, this.id, true);

          clearTimeout(this.timer);
          this.timer = setTimeout(() => {
            this.phase = null;
            this.render();
          }, 3000);
        }
      } catch (error) {
        this.manager.store.setOverride(this.type, this.id, wasLiked);
        this.phase = "error";
        this.render();

        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.phase = null;
          this.render();
        }, 4000);
      }
    },
  };

  get liked() {
    return this.manager.store.is(this.type, this.id);
  }

  getIcon() {
    if (this.phase === "error") return PopupsManager.icons.heart(20, true);
    if (this.phase === "confirm") return PopupsManager.icons.heart(20, true);

    if (this.liked) {
      return this.isHovering
        ? PopupsManager.icons.heart(20, true)
        : PopupsManager.icons.heart(18, true);
    }

    return this.isHovering
      ? PopupsManager.icons.heart(20, false)
      : PopupsManager.icons.heart(18, false);
  }

  render() {
    if (!this.el.isConnected) {
      this.destroy();
      return;
    }

    this.el.innerHTML = this.getIcon();

    const liked = this.liked;

    this.el.classList.toggle(StateClasses.FAVORITED, liked);
    this.el.classList.toggle(StateClasses.IS_FAVORITE, liked);
    this.el.classList.toggle("heart-busy", this.phase !== null);
    this.el.setAttribute("aria-pressed", String(liked));
    this.el.setAttribute("title", liked ? "Remove from favorites" : "Add to favorites");
  }

  sync() {
    if (this.phase === "confirm" || this.phase === "error") return;

    this.render();
  }

  destroy() {
    clearTimeout(this.timer);
    this.timer = null;

    this.el.removeEventListener("mouseenter", this.events.enter);
    this.el.removeEventListener("mouseleave", this.events.leave);
    this.el.removeEventListener("click", this.events.click);
    this.el.classList.remove("heart-bound");

    this.manager.instances.delete(this.el);
  }
}

class HeartButtonManager {
  static selectors = [
    "[data-heart-type][data-heart-id]",
    "[data-fav-song]",
    "[data-artist-heart]",
    "[data-heart-playlist]",
    '[data-action="toggle-favorite-album"][data-album-id]',
  ].join(",");

  static describe(el) {
    const data = el.dataset || {};

    if (data.heartType && data.heartId) return { type: data.heartType, id: data.heartId };
    if (data.favSong) return { type: "song", id: data.favSong };
    if (data.artistHeart) return { type: "artist", id: data.artistHeart };
    if (data.heartPlaylist) return { type: "playlist", id: data.heartPlaylist };
    if (data.action === "toggle-favorite-album" && data.albumId) {
      return { type: "album", id: data.albumId };
    }

    return null;
  }

  constructor(favoritesPlaylists, state) {
    this.store = new HeartStore(favoritesPlaylists, state);
    this.instances = new Map();

    window.addEventListener(Events.FAVORITES_CHANGED, (event) => {
      const { type, id } = event.detail || {};

      if (type && id != null) this.bindings.syncEntity(type, String(id));
      else this.bindings.syncAll();
    });

    this.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === 1) this.bindings.all(node);
        }
      }
    });

    const startObserving = () =>
      this.observer.observe(document.body, { childList: true, subtree: true });

    if (document.body) startObserving();
    else document.addEventListener("DOMContentLoaded", startObserving, { once: true });
  }

  bindings = {
    all: (root = document) => {
      if (root instanceof HTMLElement && root.matches?.(HeartButtonManager.selectors)) {
        this.bindings.one(root);
      }

      const elements = root.querySelectorAll
        ? root.querySelectorAll(HeartButtonManager.selectors)
        : [];

      elements.forEach((el) => this.bindings.one(el));
    },

    one: (el) => {
      const info = HeartButtonManager.describe(el);
      if (!info || info.id == null || info.id === "") return;

      const existing = this.instances.get(el);

      if (existing) {
        if (existing.type === info.type && existing.id === String(info.id)) {
          existing.sync();
          return;
        }

        existing.destroy();
      }

      this.instances.set(el, new HeartButton(el, info.type, info.id, this));
    },

    syncEntity: (type, id) => {
      for (const button of this.instances.values()) {
        if (button.type === type && button.id === id) button.sync();
      }
    },

    syncAll: () => {
      for (const button of this.instances.values()) button.sync();
    },
  };

  bindAll(root) { return this.bindings.all(root); }
  bindOne(el) { return this.bindings.one(el); }
  syncEntity(type, id) { return this.bindings.syncEntity(type, id); }
  syncAll() { return this.bindings.syncAll(); }

  async toggle(type, id) {
    const sid = String(id);
    const next = !this.store.is(type, sid);

    await this.store.set(type, sid, next);
  }

  notify(type, id) {
    window.dispatchEvent(
      new CustomEvent(Events.FAVORITES_CHANGED, { detail: { type, id: String(id) } })
    );
  }

  prune() {
    for (const button of [...this.instances.values()]) {
      if (!button.el.isConnected) button.destroy();
    }
  }

  destroy() {
    this.observer.disconnect();

    for (const button of [...this.instances.values()]) button.destroy();
    this.instances.clear();
  }

  async set(type, id, value) {
    await this.store.set(type, id, value);
    this.notify(type, id);
  }
}

class FavoritesPlaylistsManager {
  constructor(state) {
    this.state = state;
  }

  get popups() {
    return window.popups || null;
  }

  get ui() {
    return window.uiManager || null;
  }

  toast(options) {
    const popups = this.popups;
    if (!popups) return;

    popups.toast({
      type: options.type || "info",
      message: options.message,
      duration: 6000,
      onUndo: options.onUndo,
    });
  }

  owners = {
    songs: () => this.state.favoriteSongs,
    artists: () => this.state.favoriteArtists,
    albums: () => this.state.favoriteAlbums,
    playlists: () => {
      this.state.favoritePlaylists = this.state.favoritePlaylists || [];
      return this.state.favoritePlaylists;
    },
  };

  songs = {
    is: (id) => this.state.favoriteSongs.some((songId) => String(songId) === String(id)),

    toggle: (song) => {
      const id = String(song.id);
      const index = this.state.favoriteSongs.findIndex((songId) => String(songId) === id);

      if (index >= 0) {
        this.state.favoriteSongs.splice(index, 1);

        this.toast({
          message: `Removed "${song.title}" from favorites`,
          onUndo: () => {
            if (this.songs.is(id)) return;

            this.state.favoriteSongs.push(id);
            this.state.persist();
            this.ui?.render();
            if (this.state.isDrawerOpen) this.ui?.updateFullPlayer();
          },
        });
      } else {
        this.state.favoriteSongs.push(id);

        this.toast({
          message: `Added "${song.title}" to favorites`,
          onUndo: () => {
            const target = this.state.favoriteSongs.findIndex((songId) => String(songId) === id);
            if (target < 0) return;

            this.state.favoriteSongs.splice(target, 1);
            this.state.persist();
            this.ui?.render();
            if (this.state.isDrawerOpen) this.ui?.updateFullPlayer();
          },
        });
      }

      this.state.persist();
      if (this.state.isDrawerOpen) this.ui?.updateFullPlayer();

      window.dispatchEvent(
        new CustomEvent(Events.FAVORITES_CHANGED, { detail: { type: "song", id } })
      );
    },
  };

  artists = {
    is: (id) => this.state.favoriteArtists.some((artistId) => String(artistId) === String(id)),

    toggle: (id) => {
      const sid = String(id);
      const index = this.state.favoriteArtists.findIndex((artistId) => String(artistId) === sid);
      const artist = this.state.getArtistById(id);
      const name = artist?.artist || "Artist";

      if (index >= 0) {
        this.state.favoriteArtists.splice(index, 1);

        this.toast({
          message: `Removed ${name} from favorite artists`,
          onUndo: () => {
            if (this.artists.is(id)) return;

            this.state.favoriteArtists.push(sid);
            this.state.persist();
            this.ui?.render();
          },
        });
      } else {
        this.state.favoriteArtists.push(sid);

        this.toast({
          message: `Added ${name} to favorite artists`,
          onUndo: () => {
            const target = this.state.favoriteArtists.findIndex(
              (artistId) => String(artistId) === sid
            );
            if (target < 0) return;

            this.state.favoriteArtists.splice(target, 1);
            this.state.persist();
            this.ui?.render();
          },
        });
      }

      this.state.persist();

      window.dispatchEvent(
        new CustomEvent(Events.FAVORITES_CHANGED, { detail: { type: "artist", id: sid } })
      );

      this.ui?.render();
    },
  };

  albums = {
    is: (id) => this.state.favoriteAlbums.some((albumId) => String(albumId) === String(id)),

    toggle: (id) => {
      const sid = String(id);
      const index = this.state.favoriteAlbums.findIndex((albumId) => String(albumId) === sid);
      const album = this.state.getAlbumById(id);
      const name = album?.album || "Album";

      if (index >= 0) {
        this.state.favoriteAlbums.splice(index, 1);

        this.toast({
          message: `Removed ${name} from favorite albums`,
          onUndo: () => {
            if (this.albums.is(id)) return;

            this.state.favoriteAlbums.push(sid);
            this.state.persist();
            this.ui?.render();
            if (this.state.isDrawerOpen) this.ui?.updateFullPlayer();
          },
        });
      } else {
        this.state.favoriteAlbums.push(sid);

        this.toast({
          message: `Added ${name} to favorite albums`,
          onUndo: () => {
            const target = this.state.favoriteAlbums.findIndex(
              (albumId) => String(albumId) === sid
            );
            if (target < 0) return;

            this.state.favoriteAlbums.splice(target, 1);
            this.state.persist();
            this.ui?.render();
            if (this.state.isDrawerOpen) this.ui?.updateFullPlayer();
          },
        });
      }

      this.state.persist();
      if (this.state.isDrawerOpen) this.ui?.updateFullPlayer();

      window.dispatchEvent(
        new CustomEvent(Events.FAVORITES_CHANGED, { detail: { type: "album", id: sid } })
      );
    },
  };

  playlists = {
    is: (id) => this.owners.playlists().some((playlistId) => String(playlistId) === String(id)),

    toggle: (id) => {
      const pid = String(id);
      const list = this.owners.playlists();
      const index = list.findIndex((value) => String(value) === pid);
      const playlist = this.playlists.get(pid);
      const name = playlist?.name || "Playlist";

      if (index >= 0) {
        list.splice(index, 1);

        this.toast({
          message: `Removed ${name} from favorites`,
          onUndo: () => {
            if (this.playlists.is(pid)) return;

            this.owners.playlists().push(pid);
            this.state.persist();
            this.ui?.render();
          },
        });
      } else {
        list.push(pid);

        this.toast({
          message: `Added ${name} to favorites`,
          onUndo: () => {
            const own = this.owners.playlists();
            const target = own.findIndex((value) => String(value) === pid);
            if (target < 0) return;

            own.splice(target, 1);
            this.state.persist();
            this.ui?.render();
          },
        });
      }

      this.state.persist();

      window.dispatchEvent(
        new CustomEvent(Events.FAVORITES_CHANGED, { detail: { type: "playlist", id: pid } })
      );
    },

    get: (id) => {
      const sid = String(id);
      return this.state.playlists.find((playlist) => String(playlist.id) === sid);
    },

    create: ({ name, description = "", tags = [] } = {}) => {
      const playlist = {
        id: Utils.newId("pl"),
        name: name || "Unnamed Playlist",
        description,
        tags: Array.isArray(tags) ? tags : [],
        songs: [],
      };

      this.state.playlists.push(playlist);
      this.state.persist();

      return playlist;
    },

    rename: (id, newName) => {
      const playlist = this.playlists.get(id);
      if (!playlist || !newName.trim()) return false;

      playlist.name = newName.trim();
      this.state.persist();

      return true;
    },

    describe: (id, description) => {
      const playlist = this.playlists.get(id);
      if (!playlist) return false;

      playlist.description = description;
      this.state.persist();

      return true;
    },

    tag: (id, tags) => {
      const playlist = this.playlists.get(id);
      if (!playlist) return false;

      playlist.tags = Array.isArray(tags) ? tags : [];
      this.state.persist();

      return true;
    },

    remove: (id) => {
      const playlist = this.playlists.get(id);
      if (!playlist) return false;

      const name = playlist.name;
      this.state.playlists = this.state.playlists.filter(
        (entry) => String(entry.id) !== String(id)
      );
      this.state.persist();

      if (this.popups) {
        this.popups.toast({ type: "success", message: `Playlist "${name}" deleted` });
      }

      return true;
    },

    reorder: (id, newOrder) => {
      const playlist = this.playlists.get(id);
      if (!playlist || !Array.isArray(newOrder)) return false;

      playlist.songs = newOrder.map((songId) => String(songId));
      this.state.persist();

      return true;
    },

    removeSong: (playlistId, songId) => {
      const playlist = this.playlists.get(playlistId);
      if (!playlist) return false;

      const sid = String(songId);
      const before = [...playlist.songs];
      const song = this.state.getSongById(sid);

      playlist.songs = playlist.songs.filter((id) => String(id) !== sid);
      this.state.persist();

      if (song) {
        this.toast({
          message: `Removed "${song.title}" from ${playlist.name}`,
          onUndo: () => {
            playlist.songs = before;
            this.state.persist();

            if (
              this.ui?.state?.currentPage === "editPlaylist" &&
              this.ui.state.editingPlaylistId === playlistId
            ) {
              this.ui.render();
            }
          },
        });
      }

      return true;
    },

    addSong: (playlistId, songId) => {
      const playlist = this.playlists.get(playlistId);
      const sid = String(songId);
      if (!playlist || playlist.songs.some((id) => String(id) === sid)) return false;

      const song = this.state.getSongById(sid);

      playlist.songs.push(sid);
      this.state.persist();

      if (song) {
        this.toast({
          message: `Added "${song.title}" to ${playlist.name}`,
          onUndo: () => {
            playlist.songs = playlist.songs.filter((id) => String(id) !== sid);
            this.state.persist();
            this.ui?.render();
          },
        });
      }

      return true;
    },
  };

  views = {
    modal: () => {
      const popups = this.popups;
      if (!popups) return;

      const content = document.createElement("div");
      content.className = "popups-playlist-list";

      content.innerHTML = this.state.playlists.length
        ? this.state.playlists
            .map(
              (playlist) => `
      <div class="popups-playlist-row" data-action="view" data-id="${Utils.esc(playlist.id)}">
        <div class="popups-playlist-cover">${this.views.cover(playlist, 40)}</div>
        <div class="popups-playlist-info">
          <p class="popups-playlist-name">${Utils.esc(playlist.name)}</p>
          <p class="popups-playlist-meta">${playlist.songs.length} songs</p>
        </div>
        <div class="popups-playlist-actions">
          <button class="popups-icon-btn" data-action="edit" data-id="${Utils.esc(playlist.id)}" title="Edit">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="popups-icon-btn popups-danger" data-action="delete" data-id="${Utils.esc(playlist.id)}" title="Delete">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>
      </div>
    `
            )
            .join("")
        : `<p class="popups-empty">No playlists yet.</p>`;

      const modal = popups.modal({
        title: "Your Playlists",
        size: "md",
        content,
        closable: true,
        actions: [{ label: "Create New Playlist", action: "create", type: "primary" }],
        onAction: (action) => {
          if (action === "create") this.views.create();
        },
      });

      content.addEventListener("click", (event) => {
        const button = event.target.closest("[data-action]");
        if (!button) return;

        event.stopPropagation();

        const id = button.dataset.id;
        const action = button.dataset.action;

        if (action === "view") {
          modal.hide();
          this.ui?.navigate("playlists");
          this.state.selectedPlaylistName = this.playlists.get(id)?.name || null;
          this.ui?.render();
        } else if (action === "edit") {
          modal.hide();
          this.views.edit(id);
        } else if (action === "delete") {
          modal.hide();
          this.views.confirm(id);
        }
      });
    },

    cover: (playlist, size = 40) => {
      const state = this.state;
      const songs = playlist.songs
        .map((songId) => state.getSongById(songId))
        .filter(Boolean)
        .slice(0, 4);

      if (!songs.length) {
        return `<div class="popups-cover-empty" style="width:${size}px;height:${size}px">${this.views.icon(Math.round(size * 0.5))}</div>`;
      }

      if (songs.length === 1) {
        return `<img src="${songs[0].coverUrl}" width="${size}" height="${size}" class="popups-cover-img">`;
      }

      return `
      <div class="popups-cover-mosaic" style="width:${size}px;height:${size}px">
        ${Array.from({ length: 4 })
          .map((_, index) =>
            songs[index]
              ? `<img src="${songs[index].coverUrl}" class="popups-cover-quarter">`
              : `<div class="popups-cover-quarter popups-cover-quarter-empty"></div>`
          )
          .join("")}
      </div>
    `;
    },

    icon: (size = 24) =>
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l10 9-10 9-10-9 10-9z"/></svg>`,

    confirm: (id) => {
      const playlist = this.playlists.get(id);
      if (!playlist) return;

      this.popups.dialog({
        title: "Delete Playlist?",
        message: `Are you sure you want to delete "${playlist.name}"? This cannot be undone.`,
        dangerous: true,
        confirmLabel: "Delete",
        cancelLabel: "Cancel",
        onConfirm: () => {
          this.playlists.remove(id);

          if (this.state.selectedPlaylistName === playlist.name) {
            this.state.selectedPlaylistName = null;
            this.state.selectedPlaylistId = null;
          }

          this.ui?.render();
        },
      });
    },

    create: () => {
      const popups = this.popups;
      if (!popups) return;

      const wrap = document.createElement("div");
      wrap.className = "popups-form";
      wrap.innerHTML = `
      <div class="popups-field">
        <label for="new-pl-name">Playlist name</label>
        <input type="text" id="new-pl-name" class="popups-input" placeholder="e.g. Late Night Drive" autocomplete="off" maxlength="80">
      </div>
      <div class="popups-field">
        <label for="new-pl-desc">Description <span>(optional)</span></label>
        <textarea id="new-pl-desc" class="popups-textarea" rows="2" placeholder="What's this playlist about?" maxlength="240"></textarea>
      </div>
      <div class="popups-field">
        <label>Tags <span>(optional, press Enter)</span></label>
        <div class="popups-tag-input-wrap"><input type="text" id="new-pl-tags" class="popups-input" placeholder="e.g. Chill, Workout, Focus" maxlength="20"></div>
        <div class="popups-tag-list" id="new-pl-tag-list"></div>
      </div>
    `;

      const tagInput = wrap.querySelector("#new-pl-tags");
      const tagList = wrap.querySelector("#new-pl-tag-list");
      const tags = [];

      const renderTags = () => {
        tagList.innerHTML = tags
          .map(
            (tag) => `
        <span class="popups-tag-chip" data-tag="${Utils.esc(tag)}">
          ${Utils.esc(tag)}
          <button type="button" class="popups-tag-remove" data-tag="${Utils.esc(tag)}">×</button>
        </span>
      `
          )
          .join("");
      };

      tagInput.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();

        const raw = tagInput.value.trim();
        if (!raw) return;

        const values = raw.split(/[,;]/).map((value) => value.trim()).filter(Boolean);

        values.forEach((value) => {
          if (!tags.includes(value) && tags.length < 8) tags.push(value);
        });

        tagInput.value = "";
        renderTags();
      });

      tagList.addEventListener("click", (event) => {
        const button = event.target.closest(".popups-tag-remove");
        if (!button) return;

        const tag = button.dataset.tag;
        const index = tags.indexOf(tag);

        if (index >= 0) tags.splice(index, 1);
        renderTags();
      });

      const nameInput = wrap.querySelector("#new-pl-name");

      popups.modal({
        title: "Create Playlist",
        size: "sm",
        content: wrap,
        closable: true,
        actions: [
          { label: "Cancel", action: "cancel", type: "secondary" },
          { label: "Create", action: "create", type: "primary" },
        ],
        onAction: (action) => {
          if (action !== "create") return;

          const name = nameInput.value.trim();

          if (!name) {
            popups.toast({ type: "warning", message: "Please enter a playlist name" });
            return;
          }

          const description = wrap.querySelector("#new-pl-desc").value.trim();

          this.playlists.create({ name, description, tags: [...tags] });
          popups.toast({ type: "success", message: `Playlist "${name}" created` });
          this.ui?.render();
        },
      });

      setTimeout(() => nameInput.focus(), 50);
    },

    edit: (id) => {
      if (!this.ui) return;

      this.state.editingPlaylistId = id;
      this.state.selectedPlaylistName = this.playlists.get(id)?.name || null;
      this.ui.navigate("editPlaylist");
      history.pushState(null, "", `/playlist/${id}/edit`);
    },

    add: (song) => {
      const popups = this.popups;
      if (!popups) return;

      if (!this.state.playlists.length) {
        popups.modal({
          title: "Add to Playlist",
          size: "sm",
          content: `<p class="popups-empty">You don't have any playlists yet.</p>`,
          actions: [{ label: "Create Playlist", action: "create", type: "primary" }],
          onAction: (action) => {
            if (action === "create") this.views.create();
          },
        });
        return;
      }

      const content = document.createElement("div");
      content.className = "popups-add-to-playlist";

      const songHeader = song
        ? `
      <div class="popups-song-context">
        <img src="${song.coverUrl || Config.DEFAULT_COVER}" class="popups-song-context-thumb" alt="">
        <div class="popups-song-context-info">
          <p class="popups-song-context-title">${Utils.esc(song.title)}</p>
          <p class="popups-song-context-sub">${Utils.esc(song.artist || "")}</p>
        </div>
      </div>
    `
        : "";

      const list = this.state.playlists
        .map(
          (playlist) => `
      <button class="popups-playlist-row" data-action="add" data-id="${Utils.esc(playlist.id)}">
        <div class="popups-playlist-cover">${this.views.cover(playlist, 44)}</div>
        <div class="popups-playlist-info">
          <p class="popups-playlist-name">${Utils.esc(playlist.name)}</p>
          <p class="popups-playlist-meta">${playlist.songs.length} songs</p>
        </div>
        ${playlist.songs.some((sid) => String(sid) === String(song?.id)) ? `<span class="popups-in-list-badge">In playlist</span>` : ""}
      </button>
    `
        )
        .join("");

      content.innerHTML = songHeader + `<div class="popups-playlist-list">${list}</div>`;

      const modal = popups.modal({
        title: song ? `Add to Playlist` : "Select Playlist",
        size: "sm",
        content,
        closable: true,
        actions: [{ label: "Create New", action: "create", type: "secondary" }],
        onAction: (action) => {
          if (action !== "create") return;

          modal.hide();
          this.views.create();
        },
      });

      content.addEventListener("click", (event) => {
        const button = event.target.closest('[data-action="add"]');
        if (!button) return;

        event.stopPropagation();

        const playlistId = button.dataset.id;
        const playlist = this.playlists.get(playlistId);
        if (!playlist || !song) return;

        if (playlist.songs.some((sid) => String(sid) === String(song.id))) {
          popups.toast({
            type: "warning",
            message: `"${song.title}" is already in ${playlist.name}`,
          });
          return;
        }

        this.playlists.addSong(playlistId, song.id);
        modal.hide();
      });
    },
  };

  isSong(id) { return this.songs.is(id); }
  toggleSong(song) { return this.songs.toggle(song); }
  isArtist(id) { return this.artists.is(id); }
  toggleArtist(id) { return this.artists.toggle(id); }
  isAlbum(id) { return this.albums.is(id); }
  toggleAlbum(id) { return this.albums.toggle(id); }
  isPlaylist(id) { return this.playlists.is(id); }
  togglePlaylist(id) { return this.playlists.toggle(id); }
  getPlaylist(id) { return this.playlists.get(id); }
  createPlaylist(options) { return this.playlists.create(options); }
  renamePlaylist(id, newName) { return this.playlists.rename(id, newName); }
  updateDesc(id, description) { return this.playlists.describe(id, description); }
  updateTags(id, tags) { return this.playlists.tag(id, tags); }
  deletePlaylist(id) { return this.playlists.remove(id); }
  reorderSongs(id, newOrder) { return this.playlists.reorder(id, newOrder); }
  removeSongFromPlaylist(playlistId, songId) { return this.playlists.removeSong(playlistId, songId); }
  addSongToPlaylist(playlistId, songId) { return this.playlists.addSong(playlistId, songId); }
  openModal() { return this.views.modal(); }
  coverPreview(playlist, size) { return this.views.cover(playlist, size); }
  playlistIcon(size) { return this.views.icon(size); }
  confirmDelete(id) { return this.views.confirm(id); }
  createNewPlaylist() { return this.views.create(); }
  editPlaylist(id) { return this.views.edit(id); }
  addToPlaylistModal(song) { return this.views.add(song); }
}
