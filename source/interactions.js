/**
 * interactions.js — Popups, favourites and playlists
 * ---------------------------------------------------------------------------
 * Contents
 *   1. Popup system
 *        PopupsManager   Registry, factories, resize repositioning, tooltips
 *        PopupsBase      Shared lifecycle (one Scope per popup)
 *        PopupsModal     Dialog / modal surfaces
 *        PopupsDropdown  Context menus
 *        PopupsPopover   Anchored rich content
 *        PopupsTooltip   Hover hints
 *        PopupsToast     Transient notifications with undo
 *   2. Favourites
 *        HeartManager    Delegated heart handling, confirmation/error phases
 *   3. Playlists
 *        FavoritesPlaylistsManager  Favourite and playlist CRUD + dialogs
 *
 * Custom events emitted here: favoritechange, playlistchange, modalopen,
 * modalclose. Every mutation emits its event exactly once.
 */

// ////////////////////////////////////////////////////////////////////////
// Popup system
// ////////////////////////////////////////////////////////////////////////
/**
 * Owns every popup instance: registers open popups, closes them in order,
 * repositions on resize (rAF-throttled), and exposes factories
 * (`modal`, `dropdown`, `popover`, `tooltip`, `toast`).
 */
class PopupsManager {
  constructor({ ui = null, container = document.body } = {}) {
    this.ui = ui;
    this.container = typeof container === "string" ? document.querySelector(container) : container;
    if (!this.container) this.container = document.body;

    this.scope = AppEvents.scope("popups");
    this.active = new Set();
    this.stack = [];
    this.toastContainer = null;
    this.destroyed = false;
    this.notificationHistory = [];
    this.tooltips = new WeakMap();

    this.repositionTask = this.scope.throttle(() => this.repositionPopups(), 80, { trailing: true });
    this.scope.listen(window, "resize", this.repositionTask, { passive: true });

    this.ensureToastContainer();
    this.enableTooltips();
  }

  // //////////////////////////////////////////////////////////////////////
  // Escaping helpers and popup-only icons
  // //////////////////////////////////////////////////////////////////////
  static escapeText(text = "") {
    return Utils.esc(text);
  }

  static escapeAttr(text = "") {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  static get icons() {
    const svg = (attrs, content) => `<svg ${attrs}>${content}</svg>`;
    return {
      close: Icons.general.close,
      heart: (size = 16, filled = false) => Icons.general.heart(size, filled),
      playlistAdd: Icons.general.playlistAdd,
      link: Icons.general.link,
      checkBadge: Icons.general.checkBadge,
      user: Icons.general.user,
      album: Icons.general.album,
      play: Icons.player.play,
      eye: Icons.general.eye,
      undo(size = 16) {
        return svg(
          `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
          '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>'
        );
      },
      info(size = 16) {
        return svg(
          `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
          '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'
        );
      },
      success: Icons.general.checkBadge,
      warning(size = 16) {
        return svg(
          `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
          '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'
        );
      },
      error(size = 16) {
        return svg(
          `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"`,
          '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>'
        );
      },
    };
  }

  // //////////////////////////////////////////////////////////////////////
  // Registration
  // //////////////////////////////////////////////////////////////////////
  register(popup) {
    if (this.destroyed) return;
    this.active.add(popup);
    this.stack.push(popup);
  }

  unregister(popup) {
    this.active.delete(popup);
    const index = this.stack.indexOf(popup);
    if (index >= 0) this.stack.splice(index, 1);
  }

  // //////////////////////////////////////////////////////////////////////
  // Closing and keyboard dismissal
  // //////////////////////////////////////////////////////////////////////
  closeType(type) {
    for (const popup of [...this.stack].reverse()) {
      if (popup.type === type && popup.isOpen) popup.hide();
    }
  }

  closeAll() {
    for (const popup of [...this.stack].reverse()) {
      if (popup.isOpen) popup.hide();
    }
  }

  /** Close the topmost user-dismissible popup. Returns true when one closed. */
  dismissTop() {
    for (let i = this.stack.length - 1; i >= 0; i -= 1) {
      const popup = this.stack[i];
      if (!popup.isOpen) continue;
      if (popup.type === "toast" || popup.type === "tooltip") continue;
      if (popup.closable === false) continue;
      popup.hide();
      return true;
    }
    return false;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.closeAll();
    this.scope.dispose();
    this.active.clear();
    this.stack.length = 0;
  }

  repositionPopups() {
    for (const popup of this.active) {
      if (popup.isOpen && typeof popup.reposition === "function") popup.reposition();
    }
  }

  updateToastStack() {
    if (!this.toastContainer) return;
    this.toastContainer.querySelectorAll(".popups-toast").forEach((toast, index) => {
      toast.setAttribute("data-stack-idx", String(index));
    });
  }

  ensureToastContainer() {
    if (this.toastContainer?.isConnected) return this.toastContainer;
    let el = DOM.id(ElementIds.TOAST_CONTAINER);
    if (!el) {
      el = document.createElement("div");
      el.id = ElementIds.TOAST_CONTAINER;
      el.className = "popups-toast-container";
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    this.toastContainer = el;
    this.scope.listen(el, "mouseenter", () => el.classList.add("popups-stack-expanded"));
    this.scope.listen(el, "mouseleave", () => el.classList.remove("popups-stack-expanded"));
    return el;
  }

  // //////////////////////////////////////////////////////////////////////
  // Factories
  // //////////////////////////////////////////////////////////////////////
  modal(options) {
    const popup = new PopupsModal(this, options);
    popup.show();
    return popup;
  }

  dialog(options) {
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

    let settled = false;
    const settle = (confirmed) => {
      if (settled) return;
      settled = true;
      if (confirmed) onConfirm?.();
      else onCancel?.();
    };

    const popup = new PopupsModal(this, {
      title,
      size,
      closable: false,
      content: `<p class="popups-dialog-message">${PopupsManager.escapeText(message)}</p>`,
      actions: [
        { label: cancelLabel, action: "cancel", type: "secondary" },
        { label: confirmLabel, action: "confirm", type: dangerous ? "danger" : "primary" },
      ],
      onAction: (action) => settle(action === "confirm"),
      onClose: () => settle(false),
    });

    popup.show();
    return popup;
  }

  dropdown(options) {
    this.closeType("dropdown");
    const popup = new PopupsDropdown(this, options);
    popup.show();
    return popup;
  }

  popover(options) {
    const popup = new PopupsPopover(this, options);
    popup.show();
    return popup;
  }

  tooltip(target, text) {
    const options = target instanceof HTMLElement ? { target, text } : target;
    const popup = new PopupsTooltip(this, options);
    popup.show();
    return popup;
  }

  // //////////////////////////////////////////////////////////////////////
  // Tooltips (hover intent, delegated)
  // //////////////////////////////////////////////////////////////////////
  enableTooltips(selector = "[data-tooltip]") {
    this.tooltipSelector = selector;
    Gestures.hover(this.scope, document, {
      selector,
      delay: 250,
      leaveDelay: 40,
      onEnter: (target) => this.showTooltip(target),
      onLeave: (target) => this.hideTooltip(target),
    });
    this.hideTooltipsTask = this.scope.batcher(() => this.hideTooltips());
    this.scope.listen(window, "scroll", this.hideTooltipsTask, { passive: true, capture: true });
    this.scope.listen(document, "pointerdown", this.hideTooltipsTask, { capture: true, passive: true });
  }

  showTooltip(target) {
    const text = target?.dataset?.tooltip;
    if (!text || !text.trim() || !target.isConnected) return;
    this.hideTooltips();
    const tip = new PopupsTooltip(this, { target, text });
    this.tooltips.set(target, tip);
    tip.show();
  }

  hideTooltip(target) {
    const tip = this.tooltips.get(target);
    if (!tip) return;
    this.tooltips.delete(target);
    tip.hide();
  }

  hideTooltips() {
    for (const popup of [...this.active]) {
      if (popup.type !== "tooltip" || !popup.isOpen) continue;
      if (popup.target && this.tooltips.get(popup.target) === popup) this.tooltips.delete(popup.target);
      popup.hide();
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Toast history
  // //////////////////////////////////////////////////////////////////////
  toast(options) {
    this.notificationHistory.unshift({
      id: `${Date.now()}-${Math.random()}`,
      type: options.type || "info",
      title: options.title || "",
      message: options.message || "",
      timestamp: new Date().toISOString(),
    });
    if (this.notificationHistory.length > 50) this.notificationHistory.length = 50;

    const popup = new PopupsToast(this, options);
    popup.show();
    return popup;
  }

  // //////////////////////////////////////////////////////////////////////
  // Notification panel
  // //////////////////////////////////////////////////////////////////////
  showNotificationPanel(anchorEl) {
    if (!anchorEl || !this.notificationHistory.length) return;
    const pageSize = 8;
    let currentOffset = 0;

    const buildList = (notifications) => {
      if (!notifications.length) return '<div class="notifications-empty">No notifications yet</div>';
      return notifications.map((n) => `
        <div class="notification-item notification-${PopupsManager.escapeAttr(n.type)}">
          <span class="notification-icon">${PopupsManager.icons[n.type] ? PopupsManager.icons[n.type](16) : PopupsManager.icons.info(16)}</span>
          <div class="notification-content">
            ${n.title ? `<div class="notification-title">${PopupsManager.escapeText(n.title)}</div>` : ""}
            <div class="notification-message">${PopupsManager.escapeText(n.message)}</div>
          </div>
          <div class="notification-time">${new Date(n.timestamp).toLocaleTimeString()}</div>
        </div>
      `).join("");
    };

    const renderContent = (notifications, showMore) => `
      <div class="notifications-popover-wrapper">
        <div class="notifications-header"><h3>Notifications</h3></div>
        <div class="notifications-list">${buildList(notifications)}</div>
        ${showMore ? '<div class="notifications-load-more"><button type="button" class="load-more-btn" data-action="load-more">Load earlier</button><div class="load-more-spinner" style="display:none;"><span class="spinner"></span>Loading…</div></div>' : ""}
      </div>
    `;

    const initialSlice = this.notificationHistory.slice(0, pageSize);
    const hasMore = this.notificationHistory.length > pageSize;

    const popover = this.popover({
      content: renderContent(initialSlice, hasMore),
      persistentActions: ["load-more"],
      onAction: (action) => {
        if (action !== "load-more") return;
        const loadMoreBtn = popover.el?.querySelector(".load-more-btn");
        const spinner = popover.el?.querySelector(".load-more-spinner");
        if (!loadMoreBtn || !spinner) return;
        loadMoreBtn.style.display = "none";
        spinner.style.display = "flex";

        popover.scope.timeout(() => {
          if (popover.destroyed || !popover.el) return;
          currentOffset += pageSize;
          const allCurrent = this.notificationHistory.slice(0, currentOffset + pageSize);
          const stillHasMore = this.notificationHistory.length > currentOffset + pageSize;
          const listEl = popover.el.querySelector(".notifications-list");
          if (listEl) listEl.innerHTML = buildList(allCurrent);
          const loadMoreSection = popover.el.querySelector(".notifications-load-more");
          if (!loadMoreSection) return;
          if (stillHasMore) {
            loadMoreSection.innerHTML = '<button type="button" class="load-more-btn" data-action="load-more">Load earlier</button><div class="load-more-spinner" style="display:none;"><span class="spinner"></span>Loading…</div>';
          } else {
            loadMoreSection.remove();
          }
        }, 600);
      },
    });

    const rect = anchorEl.getBoundingClientRect();
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    let left = rect.left + rect.width / 2 - 7 * rootFontSize;
    const popoverWidth = popover.el?.offsetWidth || 0;
    if (left + popoverWidth > window.innerWidth - 12) left = window.innerWidth - 12 - popoverWidth;
    if (left < 12) left = 12;
    const top = rect.bottom + 8;
    if (popover.el) {
      popover.el.style.left = `${left}px`;
      popover.el.style.top = `${top}px`;
      popover.anchor = { x: left, y: top };
    }
  }

  // //////////////////////////////////////////////////////////////////////
  // Song menu
  // //////////////////////////////////////////////////////////////////////
  /** Open the context menu for a song, positioned at the pointer event. */
  showSongMenu(songId, event) {
    const state = this.ui?.state;
    const song = state?.getSongById?.(songId);
    if (!song) return null;

    const getIsFav = () => Boolean(this.ui?.favorites?.isSong?.(songId));
    const isFav = getIsFav();
    const isCached = Boolean(window.offlineCache?.isCached?.(song));

    const dataAttr = (data) => {
      if (!data) return "";
      return Object.entries(data)
        .map(([key, value]) => `data-${key}="${PopupsManager.escapeAttr(value)}"`)
        .join(" ");
    };

    const dropdown = this.dropdown({
      triggerEvent: event,
      header: { title: song.title, subtitle: song.artist || "" },
      persistentActions: ["add-fav"],
      groups: [
        [
          { action: "add-fav", label: isFav ? "Remove from Favorites" : "Add to Favorites", iconHTML: PopupsManager.icons.heart(16, isFav), style: isFav ? "color:rgb(var(--colorPink))" : "" },
          { action: "add-playlist", label: "Add to Playlist", iconHTML: PopupsManager.icons.playlistAdd(16) },
        ],
        [
          { action: "copy-link", label: "Copy link", iconHTML: PopupsManager.icons.link(16) },
          { action: "offline-toggle", label: isCached ? "Remove offline copy" : "Cache for offline", iconHTML: PopupsManager.icons.checkBadge(16) },
        ],
        [
          { action: "view-artist", label: "View Artist", iconHTML: PopupsManager.icons.user(16), data: { artistId: song.artistId } },
          { action: "view-album", label: "View Album", iconHTML: PopupsManager.icons.album(16), data: { artistId: song.artistId, albumId: song.albumId } },
        ],
      ],
      itemExtraData: dataAttr,
      onAction: (action) => {
        if (action === "add-fav") {
          this.ui?.favorites?.toggleSong(song);
        } else if (action === "add-playlist") {
          window.favoritesPlaylists?.addToPlaylistModal?.(song);
        } else if (action === "view-artist") {
          this.ui?.navigate?.("artist", { artistId: song.artistId });
        } else if (action === "view-album") {
          this.ui?.navigate?.("artist", { artistId: song.artistId, albumId: song.albumId });
        } else if (action === "copy-link") {
          const url = `${window.location.origin}/artist/${song.artistId}/album/${song.albumId}?song=${song.id}`;
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(url)
              .then(() => this.toast({ message: "Link copied to clipboard" }))
              .catch(() => this.toast({ type: "error", message: "Could not copy the link" }));
          } else {
            this.toast({ type: "warning", message: "Clipboard is not available" });
          }
        } else if (action === "offline-toggle") {
          const cache = window.offlineCache;
          if (!cache) return;
          if (cache.isCached?.(song)) cache.removeSong?.(song);
          else cache.cacheSong?.(song);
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
      if (label) label.textContent = isFavorite ? "Remove from Favorites" : "Add to Favorites";
      if (icon) icon.innerHTML = PopupsManager.icons.heart(16, isFavorite);
      favoriteButton.style.color = isFavorite ? "rgb(var(--colorPink))" : "";
      favoriteButton.setAttribute("aria-pressed", String(isFavorite));
    };

    dropdown.scope.on(Events.FAVORITE_CHANGE, (event) => {
      const detail = event.detail || {};
      if ((detail.type === "song" && String(detail.id) === String(songId)) || detail.type === "all") {
        updateFavoriteOption();
      }
    });

    updateFavoriteOption();
    return dropdown;
  }

  // //////////////////////////////////////////////////////////////////////
  // Artist popover
  // //////////////////////////////////////////////////////////////////////
  async showArtistPopover(artistId, event) {
    const state = this.ui?.state;
    if (!state) return null;
    const artist = await window.MusicStore.loadArtist(artistId).catch(() => null);
    if (!artist) return null;

    const albumCount = (artist.albums || []).length;
    const listeners = artist.monthlyListeners || "24.5K";
    const topPlays = artist.topSong?.plays || "12.3K";

    const content = `
      <div class="popover-gradient-border"></div>
      <div class="popover-content">
        <div class="popover-header">
          <div class="popover-avatar-wrapper">
            <img src="${PopupsManager.escapeAttr(artist.imageUrl || "")}" class="popover-avatar" alt="${PopupsManager.escapeAttr(artist.artist)}">
            <div class="popover-avatar-glow"></div>
          </div>
          <div class="popover-title-section">
            <h3 class="popover-artist-name">${PopupsManager.escapeText(artist.artist)}</h3>
            <span class="popover-genre-badge">${PopupsManager.escapeText(artist.genre || "Artist")}</span>
          </div>
        </div>
        <div class="popover-stats">
          <div class="popover-stat"><span class="popover-stat-value">${albumCount}</span><span class="popover-stat-label">Albums</span></div>
          <div class="popover-stat-divider"></div>
          <div class="popover-stat"><span class="popover-stat-value">${PopupsManager.escapeText(listeners)}</span><span class="popover-stat-label">Listeners</span></div>
          <div class="popover-stat-divider"></div>
          <div class="popover-stat"><span class="popover-stat-value">${PopupsManager.escapeText(topPlays)}</span><span class="popover-stat-label">Plays</span></div>
        </div>
        <div class="popups-popover-actions">
          <button type="button" class="popups-action-btn popups-action-primary" data-action="go-artist">${PopupsManager.icons.eye(18)}<span>View Profile</span></button>
          <button type="button" class="popups-action-btn popups-action-secondary" data-action="play-top">${PopupsManager.icons.play(18)}<span>Play Top Hit</span></button>
        </div>
        <div class="popover-footer">
          <div class="popover-waveform"><span></span><span></span><span></span><span></span><span></span></div>
          <span class="popover-tip">Click outside to close</span>
        </div>
      </div>
    `;

    return this.popover({
      triggerEvent: event,
      variant: "artist",
      size: "artist",
      content,
      onAction: async (action) => {
        if (action === "go-artist") {
          this.ui?.navigate?.("artist", { artistId });
        } else if (action === "play-top") {
          const firstAlbum = (artist.albums || [])[0];
          if (!firstAlbum) return;
          const queue = await Utils.albumQueue(artist.id, firstAlbum.id);
          if (queue.length) this.ui?.audioPlayer?.playSong(queue[0], queue, true, "album");
        }
      },
    });
  }
}

/**
 * Base class for every popup type. Each popup owns a Scope that is disposed
 * when the popup is destroyed, so every listener/timer/frame cleans up.
 */
class PopupsBase {
  constructor(manager, options = {}) {
    this.manager = manager;
    this.options = options;
    this.type = "base";
    this.closable = true;
    this.el = null;
    this.isOpen = false;
    this.destroyed = false;
    this.scope = new Scope(`popup:${this.type}`);
  }

  show() {
    if (this.destroyed) return;
    this.el = this.render();
    if (!this.el) return;

    this.manager.container.appendChild(this.el);
    this.attachEvents();
    this.isOpen = true;
    this.manager.register(this);
    if (this.type === "modal") AppEvents.emit(Events.MODAL_OPEN, { type: this.type, id: this.options.id ?? null });
    this.scope.frame(() => {
      if (this.el && !this.destroyed) this.el.classList.add("popups-open");
    });
  }

  hide() {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;
    this.invokeClose();
    if (this.el) this.el.classList.remove("popups-open");
    this.scope.timeout(() => this.destroy(), 220);
  }

  invokeClose() {
    if (typeof this.options.onClose !== "function") return;
    try {
      this.options.onClose(this);
    } catch (error) {
      console.error("[popups] onClose failed", error);
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.beforeDestroy?.();
    this.destroyed = true;
    this.isOpen = false;
    this.scope.dispose();
    if (this.el?.parentNode) this.el.parentNode.removeChild(this.el);
    this.el = null;
    this.manager.unregister(this);
    if (this.type === "modal") AppEvents.emit(Events.MODAL_CLOSE, { type: this.type, id: this.options.id ?? null });
  }

  /** Find a menu item by its action name (menus only define `groups`). */
  findItem(action) {
    const groups = Array.isArray(this.options.groups) ? this.options.groups : [];
    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      for (const item of group) {
        if (String(item.action) === String(action)) return item;
      }
    }
    return null;
  }
}

/** Centered dialog surface with optional header, body and footer actions. */
class PopupsModal extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "modal";
    this.closable = options.closable !== false;
  }

  render() {
    const overlay = document.createElement("div");
    overlay.className = "popups-overlay";
    overlay.setAttribute("role", "presentation");

    const size = this.options.size || "md";
    const closable = this.closable;
    const actions = Array.isArray(this.options.actions) ? this.options.actions : [];
    const actionButtons = actions.map((action, index) => {
      const actionName = action.action !== undefined ? action.action : String(index);
      return `<button class="popups-btn popups-btn-${action.type || "secondary"}" data-action="${PopupsManager.escapeAttr(actionName)}" type="button">${PopupsManager.escapeText(action.label || "")}</button>`;
    }).join("");

    overlay.innerHTML = `
      <div class="popups-modal popups-size-${size} popups-surface" role="dialog" aria-modal="true" ${this.options.title ? `aria-label="${PopupsManager.escapeAttr(this.options.title)}"` : ""}>
        ${
          this.options.title
            ? `<div class="popups-modal-header"><h3 class="popups-modal-title">${PopupsManager.escapeText(this.options.title)}</h3>${closable ? `<button type="button" class="popups-close-btn" data-action="close" aria-label="Close">${PopupsManager.icons.close(18)}</button>` : ""}</div>`
            : closable
              ? `<button type="button" class="popups-close-btn popups-close-float" data-action="close" aria-label="Close">${PopupsManager.icons.close(18)}</button>`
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
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    this.scope.listen(this.el, "mousedown", (event) => {
      if (event.target === this.el) {
        event.preventDefault();
        this.bounce();
      }
    });

    this.scope.listen(this.el, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-action]") : null;
      if (!button || !this.el.contains(button)) return;
      const action = button.dataset.action;
      const item = this.findItem(action);

      if (typeof this.options.onAction === "function") {
        try {
          this.options.onAction(action, item);
        } catch (error) {
          console.error(`[popups] action "${action}" failed`, error);
        }
      } else if (typeof item?.onClick === "function") {
        item.onClick(action, item);
      }

      const persistent = Array.isArray(this.options.persistentActions) ? this.options.persistentActions : [];
      if (!persistent.includes(action) && action !== "close-fixed") this.hide();
    });

    this.scope.frame(() => {
      if (this.destroyed || !this.el) return;
      const active = document.activeElement;
      if (active && this.el.contains(active)) return;
      const target = this.el.querySelector("[data-autofocus], input:not([type='hidden']), textarea, select, .popups-modal-footer .popups-btn-primary, button");
      target?.focus({ preventScroll: true });
    });
  }

  bounce() {
    const inner = this.el?.querySelector(".popups-modal, .popups-dialog");
    if (!inner) return;
    inner.classList.remove("popups-bounce");
    void inner.offsetWidth;
    inner.classList.add("popups-bounce");
    this.scope.timeout(() => inner.classList.remove("popups-bounce"), 300);
  }

  destroy() {
    const restore = this.previousFocus;
    super.destroy();
    if (restore && restore.isConnected) {
      try {
        restore.focus({ preventScroll: true });
      } catch {
        /* element no longer focusable */
      }
    }
  }
}

/** Context menu positioned at a pointer or anchor rectangle. */
class PopupsDropdown extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "dropdown";
    this.anchor = null;
  }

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
      html.push(`<div class="header"><span class="title">${PopupsManager.escapeText(header.title || "")}</span><span class="subtitle">${PopupsManager.escapeText(header.subtitle || "")}</span></div><div class="divider"></div>`);
    }

    let groupIndex = 0;
    groups.forEach((group) => {
      if (!Array.isArray(group) || !group.length) return;
      if (groupIndex > 0) html.push('<div class="divider"></div>');
      groupIndex += 1;
      html.push('<div class="group">');
      group.forEach((item) => {
        const extra = typeof extras === "function" ? extras(item.data) : extras;
        html.push(`
          <button class="option" data-action="${PopupsManager.escapeAttr(item.action)}" ${item.style ? `style="${PopupsManager.escapeAttr(item.style)}"` : ""} ${extra} type="button" role="menuitem">
            ${item.iconHTML ? `<span class="icon">${item.iconHTML}</span>` : ""}
            <span class="label">${PopupsManager.escapeText(item.label || item.action)}</span>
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
    if (!this.el) return;
    const event = this.options.triggerEvent;
    if (event && typeof event.clientX === "number") this.positionAt(event.clientX, event.clientY);
    else if (this.options.rect) this.positionAt(this.options.rect.left, this.options.rect.bottom + 6);
    else if (this.options.x != null && this.options.y != null) this.positionAt(this.options.x, this.options.y);

    Gestures.outside(this.scope, this.el, () => this.hide(), {
      ignore: this.options.ignoreSelector || null,
    });
  }

  positionAt(x, y) {
    this.anchor = { x, y };
    if (!this.el) return;
    const pad = 12;
    this.el.style.left = `${x}px`;
    this.el.style.top = `${y}px`;
    const rect = this.el.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - pad) left = window.innerWidth - rect.width - pad;
    if (left < pad) left = pad;
    if (top + rect.height > window.innerHeight - pad) top = window.innerHeight - rect.height - pad;
    if (top < pad) top = pad;
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  reposition() {
    if (this.anchor) this.positionAt(this.anchor.x, this.anchor.y);
  }

  attachEvents() {
    this.scope.listen(this.el, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-action]") : null;
      if (!button || !this.el.contains(button)) return;
      const action = button.dataset.action;
      const item = this.findItem(action);
      if (typeof this.options.onAction === "function") {
        try {
          this.options.onAction(action, item);
        } catch (error) {
          console.error(`[popups] action "${action}" failed`, error);
        }
      } else if (typeof item?.onClick === "function") {
        item.onClick(action, item);
      }
      this.hide();
    });
  }
}

/** Anchored panel used for artist cards and notification history. */
class PopupsPopover extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "popover";
    this.anchor = null;
  }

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
    if (!this.el) return;
    const event = this.options.triggerEvent;
    if (event && typeof event.clientX === "number") this.positionAt(event.clientX, event.clientY);
    else if (this.options.x != null && this.options.y != null) this.positionAt(this.options.x, this.options.y);

    Gestures.outside(this.scope, this.el, () => this.hide(), {
      ignore: this.options.ignoreSelector || null,
    });
  }

  positionAt(x, y) {
    this.anchor = { x, y };
    if (!this.el) return;
    const pad = 20;
    this.el.style.left = `${x}px`;
    this.el.style.top = `${y}px`;
    const rect = this.el.getBoundingClientRect();
    let left = x;
    let top = y;
    if (left + rect.width > window.innerWidth - pad) left = window.innerWidth - rect.width - pad;
    if (left < pad) left = pad;
    if (top + rect.height > window.innerHeight - pad) top = window.innerHeight - rect.height - pad;
    if (top < pad) top = pad;
    this.el.style.left = `${left}px`;
    this.el.style.top = `${top}px`;
  }

  reposition() {
    if (this.anchor) this.positionAt(this.anchor.x, this.anchor.y);
  }

  attachEvents() {
    this.scope.listen(this.el, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-action]") : null;
      if (!button || !this.el.contains(button)) return;
      const action = button.dataset.action;
      if (typeof this.options.onAction === "function") {
        try {
          this.options.onAction(action, button.dataset, this);
        } catch (error) {
          console.error(`[popups] action "${action}" failed`, error);
        }
      }
      const persistent = Array.isArray(this.options.persistentActions) ? this.options.persistentActions : [];
      if (!persistent.includes(action)) this.hide();
    });
  }

  hide() {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;
    this.invokeClose();
    if (this.el) this.el.style.animation = "popoverFadeOut 0.2s ease forwards";
    this.scope.timeout(() => this.destroy(), 200);
  }
}

/** Small hover hint anchored to a target element. */
class PopupsTooltip extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "tooltip";
    this.target = options.target || null;
    this.text = options.text || "";
  }

  render() {
    const el = document.createElement("div");
    el.className = "popups-tooltip";
    el.setAttribute("role", "tooltip");
    el.textContent = this.text;
    return el;
  }

  show() {
    if (this.destroyed || !this.target || !this.target.isConnected) return;
    if (!this.el) this.el = this.render();
    if (!this.el) return;
    document.body.appendChild(this.el);
    this.position();
    this.isOpen = true;
    this.manager.register(this);
    this.scope.frame(() => {
      if (this.el && !this.destroyed) this.el.classList.add("popups-open");
    });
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
    if (left + tipRect.width > window.innerWidth - pad) left = window.innerWidth - tipRect.width - pad;
    this.el.style.top = `${top}px`;
    this.el.style.left = `${left}px`;
  }

  reposition() {
    this.position();
  }

  hide() {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;
    if (this.el) this.el.classList.remove("popups-open");
    this.scope.timeout(() => this.destroy(), 160);
  }
}

/** Transient notification with progress, pause-on-hover and drag-to-dismiss. */
class PopupsToast extends PopupsBase {
  constructor(manager, options) {
    super(manager, options);
    this.type = "toast";
    this.duration = Number(options.duration) || 5000;
    this.remaining = this.duration;
    this.paused = false;
    this.dragStartX = 0;
    this.dragging = false;
    this.raf = null;
    this.fill = null;
  }

  render() {
    const type = ["info", "success", "warning", "error"].includes(this.options.type)
      ? this.options.type
      : "info";
    const iconMap = { info: "info", success: "success", warning: "warning", error: "error" };
    const el = document.createElement("div");
    el.className = `popups-toast popups-toast-${type}`;
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    const hasUndo = typeof this.options.onUndo === "function";

    el.innerHTML = `
      <div class="popups-toast-progress"><div class="popups-toast-progress-fill"></div></div>
      <button type="button" class="popups-toast-close" aria-label="Close">${PopupsManager.icons.close(14)}</button>
      <div class="popups-toast-icon">${PopupsManager.icons[iconMap[type]](18)}</div>
      <div class="popups-toast-body">
        ${this.options.title ? `<div class="popups-toast-title">${PopupsManager.escapeText(this.options.title)}</div>` : ""}
        ${this.options.message ? `<div class="popups-toast-message">${PopupsManager.escapeText(this.options.message)}</div>` : ""}
      </div>
      ${hasUndo ? `<button type="button" class="popups-toast-undo" aria-label="Undo">${PopupsManager.icons.undo(14)}<span>Undo</span></button>` : ""}
    `;
    this.fill = el.querySelector(".popups-toast-progress-fill");
    return el;
  }

  show() {
    if (this.destroyed) return;
    this.el = this.render();
    if (!this.el) return;
    const container = this.manager.ensureToastContainer();
    container.insertBefore(this.el, container.firstChild);
    this.manager.updateToastStack();
    this.attachEvents();

    this.isOpen = true;
    this.manager.register(this);
    this.scope.frame(() => {
      if (this.el && !this.destroyed) this.el.classList.add("popups-open");
    });

    this.lastTick = performance.now();
    this.tick();
  }

  attachEvents() {
    const closeBtn = this.el.querySelector(".popups-toast-close");
    const undoBtn = this.el.querySelector(".popups-toast-undo");

    if (closeBtn) this.scope.listen(closeBtn, "click", () => this.hide());
    if (undoBtn) {
      this.scope.listen(undoBtn, "click", (event) => {
        event.stopPropagation();
        try {
          this.options.onUndo(this);
        } catch (error) {
          console.error("[popups] undo failed", error);
        }
        this.hide();
      });
    }

    this.scope.listen(this.el, "mouseenter", () => {
      this.paused = true;
    });
    this.scope.listen(this.el, "mouseleave", () => {
      this.paused = false;
      this.lastTick = performance.now();
    });

    this.scope.listen(this.el, "pointerdown", (event) => {
      if (event.target instanceof Element && event.target.closest(".popups-toast-close, .popups-toast-undo")) return;
      this.dragging = true;
      this.dragStartX = event.clientX;
      this.el.classList.add("popups-toast-dragging");
      this.el.style.transition = "none";
      try {
        event.target.setPointerCapture?.(event.pointerId);
      } catch {
        /* capture unavailable */
      }
    });
    this.scope.listen(this.el, "pointermove", (event) => {
      if (!this.dragging) return;
      const dx = event.clientX - this.dragStartX;
      this.el.style.transform = `translate3d(${dx}px, 0, 0) scale(${this.getStackScale()})`;
    });
    const release = (event) => {
      if (!this.dragging) return;
      this.dragging = false;
      const dx = event.clientX - this.dragStartX;
      this.el.classList.remove("popups-toast-dragging");
      this.el.style.transition = "";
      this.el.style.transform = "";
      if (dx > 100) this.hide("right");
      else if (dx < -100) this.hide("left");
    };
    this.scope.listen(this.el, "pointerup", release);
    this.scope.listen(this.el, "pointercancel", release);
  }

  hide(direction = null) {
    if (!this.isOpen || this.destroyed) return;
    this.isOpen = false;
    if (this.raf != null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
    if (direction === "left") this.el.classList.add("popups-toast-out-left");
    else if (direction === "right") this.el.classList.add("popups-toast-out-right");
    else this.el.classList.add("popups-toast-fade-out");

    if (typeof this.options.onClose === "function") {
      this.scope.timeout(() => {
        try {
          this.options.onClose(this);
        } catch (error) {
          console.error("[popups] onClose failed", error);
        }
      }, 250);
    }
    this.scope.timeout(() => {
      this.destroy();
      this.manager.updateToastStack();
    }, 350);
  }

  getStackScale() {
    const index = Number(this.el.getAttribute("data-stack-idx")) || 0;
    if (index === 0) return 1;
    if (index === 1) return 0.96;
    if (index === 2) return 0.92;
    return 0.88;
  }

  tick() {
    if (this.destroyed || !this.isOpen) return;
    const now = performance.now();
    if (!this.paused) {
      this.remaining -= now - this.lastTick;
      const pct = Math.max(0, (this.remaining / this.duration) * 100);
      if (this.fill) this.fill.style.width = `${pct}%`;
      if (this.remaining <= 0) {
        this.hide();
        return;
      }
    }
    this.lastTick = now;
    this.raf = requestAnimationFrame(() => this.tick());
  }

  destroy() {
    if (this.raf != null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
    super.destroy();
  }
}

// ////////////////////////////////////////////////////////////////////////
// Favourites — delegated heart manager
// ////////////////////////////////////////////////////////////////////////
const HEART_SELECTOR = "[data-heart-type][data-heart-id]";

/**
 * Handles every heart control through three document-level listeners
 * (click, pointerover, pointerout). New markup needs no binding pass and no
 * MutationObserver. Heart state comes from the authoritative favourites store
 * and is refreshed by `favoritechange`.
 */
class HeartManager {
  constructor(favoritesPlaylists, state) {
    this.store = favoritesPlaylists;
    this.state = state;
    this.scope = AppEvents.scope("hearts");
    this.phases = new Map();
    this.hovered = new WeakSet();

    this.scope.listen(document, "click", (event) => {
      const el = event.target instanceof Element ? event.target.closest(HEART_SELECTOR) : null;
      if (!el || el.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      this.toggle(el);
    });

    this.scope.listen(document, "pointerover", (event) => {
      if (event.pointerType === "touch") return;
      const el = event.target instanceof Element ? event.target.closest(HEART_SELECTOR) : null;
      if (!el || this.hovered.has(el)) return;
      this.hovered.add(el);
      this.render(el);
    }, { passive: true });

    this.scope.listen(document, "pointerout", (event) => {
      if (event.pointerType === "touch") return;
      const el = event.target instanceof Element ? event.target.closest(HEART_SELECTOR) : null;
      if (!el) return;
      if (event.relatedTarget instanceof Node && el.contains(event.relatedTarget)) return;
      this.hovered.delete(el);
      this.render(el);
    }, { passive: true });

    this.scope.on(Events.FAVORITE_CHANGE, (event) => {
      const detail = event.detail || {};
      if (detail.type === "all" || detail.type == null) {
        this.syncAll();
        return;
      }
      if (detail.id != null) this.sync(String(detail.type), String(detail.id));
    });
  }

  static describe(el) {
    const data = el?.dataset || {};
    if (!data.heartType || data.heartId == null || data.heartId === "") return null;
    return { type: data.heartType, id: String(data.heartId) };
  }

  key(type, id) {
    return `${type}:${id}`;
  }

  is(type, id) {
    const store = this.store;
    if (type === "song") return store.isSong(id);
    if (type === "artist") return store.isArtist(id);
    if (type === "album") return store.isAlbum(id);
    if (type === "playlist") return store.isPlaylist(id);
    return false;
  }

  phaseOf(type, id) {
    return this.phases.get(this.key(type, id)) || null;
  }

  setPhase(type, id, name, duration) {
    const key = this.key(type, id);
    const existing = this.phases.get(key);
    if (existing?.timer != null) this.scope.clear(existing.timer);
    if (!name) {
      this.phases.delete(key);
      return;
    }
    const phase = { name, timer: null };
    if (duration) {
      phase.timer = this.scope.timeout(() => {
        const current = this.phases.get(key);
        if (current === phase) {
          this.phases.delete(key);
          this.sync(type, id);
        }
      }, duration);
    }
    this.phases.set(key, phase);
  }

  iconFor(type, id, el) {
    const liked = this.is(type, id);
    const phase = this.phaseOf(type, id)?.name || null;
    const hovered = this.hovered.has(el);
    if (phase === "confirm" || phase === "error") return Icons.general.heart(20, true);
    return hovered ? Icons.general.heart(20, liked) : Icons.general.heart(18, liked);
  }

  render(el) {
    if (!el?.isConnected) return;
    const info = HeartManager.describe(el);
    if (!info) return;
    const liked = this.is(info.type, info.id);
    const phase = this.phaseOf(info.type, info.id)?.name || null;
    el.innerHTML = this.iconFor(info.type, info.id, el);
    el.classList.add("heart-bound");
    el.classList.toggle(StateClasses.FAVORITED, liked);
    el.classList.toggle(StateClasses.IS_FAVORITE, liked);
    el.classList.toggle("heart-busy", phase !== null);
    el.classList.toggle("heart-error", phase === "error");
    el.setAttribute("aria-pressed", String(liked));
    if (!el.hasAttribute("aria-label")) el.setAttribute("aria-label", "Favorite");
    el.setAttribute("title", liked ? "Remove from favorites" : "Add to favorites");
  }

  elements(type, id) {
    const selector = `[data-heart-type="${CSS.escape(type)}"][data-heart-id="${CSS.escape(id)}"]`;
    return Array.from(document.querySelectorAll(selector));
  }

  sync(type, id) {
    for (const el of this.elements(type, id)) this.render(el);
  }

  syncAll() {
    document.querySelectorAll(HEART_SELECTOR).forEach((el) => this.render(el));
  }

  async toggle(el) {
    const info = HeartManager.describe(el);
    if (!info) return;
    const { type, id } = info;
    const phase = this.phaseOf(type, id)?.name || null;
    if (phase === "confirm" || phase === "error") return;

    const wasLiked = this.is(type, id);
    if (wasLiked) {
      try {
        await Promise.resolve(this.store.toggleFavorite(type, id));
        this.setPhase(type, id, null);
        this.sync(type, id);
      } catch (error) {
        console.error("[hearts] failed to remove favorite", error);
        this.setPhase(type, id, "error", 4000);
        this.sync(type, id);
        window.popups?.toast({ type: "error", message: "Could not update favorites" });
      }
      return;
    }

    this.setPhase(type, id, "confirm");
    this.sync(type, id);
    try {
      await Promise.resolve(this.store.toggleFavorite(type, id));
      this.setPhase(type, id, "confirm", 3000);
      this.sync(type, id);
    } catch (error) {
      console.error("[hearts] failed to add favorite", error);
      this.setPhase(type, id, "error", 4000);
      this.sync(type, id);
      window.popups?.toast({ type: "error", message: "Could not update favorites" });
    }
  }

  /** Re-render hearts inside a freshly inserted subtree (hydration helper). */
  refresh(root = document) {
    if (!root) return;
    if (root instanceof HTMLElement && root.matches?.(HEART_SELECTOR)) this.render(root);
    root.querySelectorAll?.(HEART_SELECTOR).forEach((el) => this.render(el));
  }

  destroy() {
    this.scope.dispose();
    this.phases.clear();
  }
}

// ////////////////////////////////////////////////////////////////////////
// Favourites and playlists
// ////////////////////////////////////////////////////////////////////////
const FAVORITE_LISTS = Object.freeze({
  song: "favoriteSongs",
  artist: "favoriteArtists",
  album: "favoriteAlbums",
  playlist: "favoritePlaylists",
});

/**
 * Authoritative favourites (songs, artists, albums, playlists) plus playlist
 * CRUD, dialogs and the playlist picker. Every completed mutation emits
 * exactly one `favoritechange` or `playlistchange` event; persistence and
 * cross-tab sync subscribe to those events.
 */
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
    this.popups?.toast({
      type: options.type || "info",
      message: options.message,
      duration: 6000,
      onUndo: options.onUndo,
    });
  }

  // //////////////////////////////////////////////////////////////////////
  // Favourites
  // //////////////////////////////////////////////////////////////////////
  isSong(id) {
    return this.state.favoriteSongs.some((sid) => String(sid) === String(id));
  }

  isArtist(id) {
    return this.state.favoriteArtists.some((aid) => String(aid) === String(id));
  }

  isAlbum(id) {
    return this.state.favoriteAlbums.some((aid) => String(aid) === String(id));
  }

  isPlaylist(id) {
    return (this.state.favoritePlaylists || []).some((pid) => String(pid) === String(id));
  }

  list(type) {
    const key = FAVORITE_LISTS[type];
    if (!key) return [];
    if (!Array.isArray(this.state[key])) this.state[key] = [];
    return this.state[key];
  }

  /** Low-level setter used by toggles and undo actions. Emits once. */
  setFavorite(type, id, active) {
    const key = FAVORITE_LISTS[type];
    if (!key) return false;
    const sid = String(id);
    const values = this.list(type);
    const index = values.findIndex((value) => String(value) === sid);
    const next = !!active;
    if ((index >= 0) === next) return index >= 0;
    if (next) values.push(sid);
    else values.splice(index, 1);
    AppEvents.emit(Events.FAVORITE_CHANGE, { type, id: sid, active: next });
    return next;
  }

  toggleSong(song) {
    const id = String(song.id);
    const was = this.isSong(id);
    const active = this.setFavorite("song", id, !was);
    this.toast({
      message: active ? `Added "${song.title}" to favorites` : `Removed "${song.title}" from favorites`,
      type: active ? "success" : "info",
      onUndo: () => this.setFavorite("song", id, was),
    });
    return active;
  }

  toggleArtist(id) {
    const sid = String(id);
    const was = this.isArtist(sid);
    const name = this.state.getArtistById(sid)?.artist || "Artist";
    const active = this.setFavorite("artist", sid, !was);
    this.toast({
      message: active ? `Added ${name} to favorite artists` : `Removed ${name} from favorite artists`,
      type: active ? "success" : "info",
      onUndo: () => this.setFavorite("artist", sid, was),
    });
    return active;
  }

  toggleAlbum(id) {
    const sid = String(id);
    const was = this.isAlbum(sid);
    const name = this.state.getAlbumById(sid)?.album || "Album";
    const active = this.setFavorite("album", sid, !was);
    this.toast({
      message: active ? `Added ${name} to favorite albums` : `Removed ${name} from favorite albums`,
      type: active ? "success" : "info",
      onUndo: () => this.setFavorite("album", sid, was),
    });
    return active;
  }

  togglePlaylist(id) {
    const pid = String(id);
    const was = this.isPlaylist(pid);
    const name = this.getPlaylist(pid)?.name || "Playlist";
    const active = this.setFavorite("playlist", pid, !was);
    this.toast({
      message: active ? `Added ${name} to favorites` : `Removed ${name} from favorites`,
      type: active ? "success" : "info",
      onUndo: () => this.setFavorite("playlist", pid, was),
    });
    return active;
  }

  /** Toggle any favourite type by id (used by delegated heart controls). */
  toggleFavorite(type, id) {
    const sid = String(id);
    if (type === "song") {
      const song = this.state.getSongById(sid);
      if (song) return this.toggleSong(song);
      return this.setFavorite("song", sid, !this.isSong(sid));
    }
    if (type === "artist") return this.toggleArtist(sid);
    if (type === "album") return this.toggleAlbum(sid);
    if (type === "playlist") return this.togglePlaylist(sid);
    return false;
  }

  // //////////////////////////////////////////////////////////////////////
  // Playlist CRUD (each mutation emits playlistchange once)
  // //////////////////////////////////////////////////////////////////////
  getPlaylist(id) {
    const sid = String(id);
    return this.state.playlists.find((playlist) => String(playlist.id) === sid);
  }

  emitPlaylist(action, playlist, extra = {}) {
    AppEvents.emit(Events.PLAYLIST_CHANGE, {
      action,
      id: playlist?.id ?? extra.id ?? null,
      playlist: playlist || null,
      ...extra,
    });
  }

  createPlaylist({ name, description = "", tags = [], songs = [] } = {}) {
    const playlist = {
      id: Utils.newId("pl"),
      name: (name || "").trim() || "Unnamed Playlist",
      description,
      tags: Array.isArray(tags) ? tags.slice() : [],
      songs: Array.isArray(songs) ? songs.map((sid) => String(sid)) : [],
      created: new Date().toISOString(),
    };
    this.state.playlists.push(playlist);
    this.emitPlaylist("create", playlist);
    return playlist;
  }

  renamePlaylist(id, newName) {
    const playlist = this.getPlaylist(id);
    const clean = (newName || "").trim();
    if (!playlist || !clean) return false;
    playlist.name = clean;
    this.emitPlaylist("rename", playlist);
    return true;
  }

  updateDesc(id, description) {
    const playlist = this.getPlaylist(id);
    if (!playlist) return false;
    playlist.description = description;
    this.emitPlaylist("update", playlist, { field: "description" });
    return true;
  }

  updateTags(id, tags) {
    const playlist = this.getPlaylist(id);
    if (!playlist) return false;
    playlist.tags = Array.isArray(tags) ? tags.slice() : [];
    this.emitPlaylist("update", playlist, { field: "tags" });
    return true;
  }

  deletePlaylist(id) {
    const playlist = this.getPlaylist(id);
    if (!playlist) return false;
    const sid = String(id);
    const name = playlist.name;
    this.state.playlists = this.state.playlists.filter((entry) => String(entry.id) !== sid);
    if (this.isPlaylist(sid)) this.setFavorite("playlist", sid, false);
    this.emitPlaylist("delete", playlist, { id: sid });
    this.toast({ type: "success", message: `Playlist "${name}" deleted` });
    return true;
  }

  reorderSongs(id, newOrder) {
    const playlist = this.getPlaylist(id);
    if (!playlist || !Array.isArray(newOrder)) return false;
    playlist.songs = newOrder.map((sid) => String(sid));
    this.emitPlaylist("reorder", playlist);
    return true;
  }

  removeSongFromPlaylist(playlistId, songId) {
    const playlist = this.getPlaylist(playlistId);
    if (!playlist) return false;
    const sid = String(songId);
    const before = [...playlist.songs];
    const index = playlist.songs.findIndex((id) => String(id) === sid);
    if (index === -1) return false;
    playlist.songs.splice(index, 1);
    this.emitPlaylist("song-remove", playlist, { songId: sid });

    const song = this.state.getSongById(sid);
    if (song) {
      this.toast({
        message: `Removed "${song.title}" from ${playlist.name}`,
        onUndo: () => {
          if (!this.getPlaylist(playlistId)) return;
          playlist.songs = before;
          this.emitPlaylist("song-remove", playlist, { songId: sid, undo: true });
        },
      });
    }
    return true;
  }

  addSongToPlaylist(playlistId, songId) {
    const playlist = this.getPlaylist(playlistId);
    const sid = String(songId);
    if (!playlist || playlist.songs.some((id) => String(id) === sid)) return false;
    playlist.songs.push(sid);
    this.emitPlaylist("song-add", playlist, { songId: sid });

    const song = this.state.getSongById(sid);
    if (song) {
      this.toast({
        message: `Added "${song.title}" to ${playlist.name}`,
        onUndo: () => {
          if (!this.getPlaylist(playlistId)) return;
          playlist.songs = playlist.songs.filter((id) => String(id) !== sid);
          this.emitPlaylist("song-add", playlist, { songId: sid, undo: true });
        },
      });
    }
    return true;
  }

  // //////////////////////////////////////////////////////////////////////
  // Playlist dialogs and previews
  // //////////////////////////////////////////////////////////////////////
  openModal() {
    const popups = this.popups;
    if (!popups) return;

    const content = document.createElement("div");
    content.className = "popups-playlist-list";
    content.innerHTML = this.state.playlists.length
      ? this.state.playlists.map((playlist) => `
          <div class="popups-playlist-row" data-action="view" data-id="${Utils.esc(playlist.id)}" role="button" tabindex="0">
            <div class="popups-playlist-cover">${this.coverPreview(playlist, 40)}</div>
            <div class="popups-playlist-info">
              <p class="popups-playlist-name">${Utils.esc(playlist.name)}</p>
              <p class="popups-playlist-meta">${playlist.songs.length} songs</p>
            </div>
            <div class="popups-playlist-actions">
              <button type="button" class="popups-icon-btn" data-action="edit" data-id="${Utils.esc(playlist.id)}" title="Edit" aria-label="Edit playlist">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              <button type="button" class="popups-icon-btn popups-danger" data-action="delete" data-id="${Utils.esc(playlist.id)}" title="Delete" aria-label="Delete playlist">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>
            </div>
          </div>
        `).join("")
      : '<p class="popups-empty">No playlists yet.</p>';

    const modal = popups.modal({
      title: "Your Playlists",
      size: "md",
      content,
      closable: true,
      actions: [{ label: "Create New Playlist", action: "create", type: "primary" }],
      onAction: (action) => {
        if (action === "create") this.createNewPlaylist();
      },
    });

    modal.scope.listen(content, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-action]") : null;
      if (!button || !content.contains(button)) return;
      event.stopPropagation();
      const { id, action } = button.dataset;
      if (action === "view") {
        const playlist = this.getPlaylist(id);
        if (!playlist) return;
        modal.hide();
        this.state.selectedPlaylistName = playlist.name;
        this.state.selectedPlaylistId = playlist.id;
        this.ui?.navigate("playlists");
      } else if (action === "edit") {
        modal.hide();
        this.editPlaylist(id);
      } else if (action === "delete") {
        modal.hide();
        this.confirmDelete(id);
      }
    });
  }

  coverPreview(playlist, size = 40) {
    const songs = (playlist.songs || [])
      .map((sid) => this.state.getSongById(sid))
      .filter(Boolean)
      .slice(0, 4);
    if (!songs.length) {
      return `<div class="popups-cover-empty" style="width:${size}px;height:${size}px">${this.playlistIcon(Math.round(size * 0.5))}</div>`;
    }
    if (songs.length === 1) {
      return `<img src="${Utils.esc(songs[0].coverUrl)}" width="${size}" height="${size}" class="popups-cover-img" alt="">`;
    }
    return `
      <div class="popups-cover-mosaic" style="width:${size}px;height:${size}px">
        ${Array.from({ length: 4 }).map((_, index) => songs[index]
          ? `<img src="${Utils.esc(songs[index].coverUrl)}" class="popups-cover-quarter" alt="">`
          : '<div class="popups-cover-quarter popups-cover-quarter-empty"></div>').join("")}
      </div>
    `;
  }

  playlistIcon(size = 24) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l10 9-10 9-10-9 10-9z"/></svg>`;
  }

  confirmDelete(id) {
    const playlist = this.getPlaylist(id);
    if (!playlist || !this.popups) return;
    const selected = this.state.selectedPlaylistId === playlist.id
      || this.state.selectedPlaylistName === playlist.name;
    this.popups.dialog({
      title: "Delete Playlist?",
      message: `Are you sure you want to delete "${playlist.name}"? This cannot be undone.`,
      dangerous: true,
      confirmLabel: "Delete",
      cancelLabel: "Cancel",
      onConfirm: () => {
        this.deletePlaylist(id);
        if (selected) {
          this.state.selectedPlaylistName = null;
          this.state.selectedPlaylistId = null;
          if (this.state.currentPage !== "editPlaylist") this.ui?.refreshPage?.();
        }
      },
    });
  }

  createNewPlaylist() {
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
        <label for="new-pl-tags">Tags <span>(optional, press Enter)</span></label>
        <div class="popups-tag-input-wrap"><input type="text" id="new-pl-tags" class="popups-input" placeholder="e.g. Chill, Workout, Focus" maxlength="20"></div>
        <div class="popups-tag-list" id="new-pl-tag-list"></div>
      </div>
    `;

    const tagInput = wrap.querySelector("#new-pl-tags");
    const tagList = wrap.querySelector("#new-pl-tag-list");
    const nameInput = wrap.querySelector("#new-pl-name");
    const descInput = wrap.querySelector("#new-pl-desc");
    const tags = [];
    let created = false;

    const renderTags = () => {
      tagList.innerHTML = tags.map((tag) => `
        <span class="popups-tag-chip" data-tag="${Utils.esc(tag)}">
          ${Utils.esc(tag)}
          <button type="button" class="popups-tag-remove" data-tag="${Utils.esc(tag)}" aria-label="Remove tag ${Utils.esc(tag)}">×</button>
        </span>
      `).join("");
    };

    const submit = (modal) => {
      if (created) return;
      const name = nameInput.value.trim();
      if (!name) {
        popups.toast({ type: "warning", message: "Please enter a playlist name" });
        nameInput.focus();
        return;
      }
      const rawTags = [...tags];
      const pending = tagInput.value.trim();
      if (pending) {
        pending.split(/[,;]/).map((value) => value.trim()).filter(Boolean).forEach((value) => {
          if (!rawTags.includes(value) && rawTags.length < 8) rawTags.push(value);
        });
      }
      created = true;
      this.createPlaylist({ name, description: descInput.value.trim(), tags: rawTags });
      popups.toast({ type: "success", message: `Playlist "${name}" created` });
      modal.hide();
    };

    const modal = popups.modal({
      title: "Create Playlist",
      size: "sm",
      content: wrap,
      closable: true,
      actions: [
        { label: "Cancel", action: "cancel", type: "secondary" },
        { label: "Create", action: "create", type: "primary" },
      ],
      onAction: (action) => {
        if (action === "create") submit(modal);
      },
    });

    modal.scope.listen(tagInput, "keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const raw = tagInput.value.trim();
      if (!raw) return;
      raw.split(/[,;]/).map((value) => value.trim()).filter(Boolean).forEach((value) => {
        if (!tags.includes(value) && tags.length < 8) tags.push(value);
      });
      tagInput.value = "";
      renderTags();
    });

    modal.scope.listen(tagList, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest(".popups-tag-remove") : null;
      if (!button) return;
      const index = tags.indexOf(button.dataset.tag);
      if (index >= 0) tags.splice(index, 1);
      renderTags();
    });

    const submitOnEnter = (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      submit(modal);
    };
    modal.scope.listen(nameInput, "keydown", submitOnEnter);
    modal.scope.listen(descInput, "keydown", submitOnEnter);
    modal.scope.timeout(() => nameInput.focus(), 50);
  }

  editPlaylist(id) {
    const playlist = this.getPlaylist(id);
    if (!playlist) return;
    this.state.editingPlaylistId = playlist.id;
    this.state.selectedPlaylistName = playlist.name;
    this.state.selectedPlaylistId = playlist.id;
    this.ui?.navigate("editPlaylist", { id: playlist.id });
  }

  addToPlaylistModal(song) {
    const popups = this.popups;
    if (!popups) return;

    if (!this.state.playlists.length) {
      const modal = popups.modal({
        title: "Add to Playlist",
        size: "sm",
        content: '<p class="popups-empty">You don\'t have any playlists yet.</p>',
        actions: [{ label: "Create Playlist", action: "create", type: "primary" }],
        onAction: (action) => {
          if (action !== "create") return;
          modal.hide();
          this.createNewPlaylist();
        },
      });
      return;
    }

    const content = document.createElement("div");
    content.className = "popups-add-to-playlist";
    const songHeader = song
      ? `
      <div class="popups-song-context">
        <img src="${Utils.esc(song.coverUrl || Config.DEFAULT_COVER)}" class="popups-song-context-thumb" alt="">
        <div class="popups-song-context-info">
          <p class="popups-song-context-title">${Utils.esc(song.title)}</p>
          <p class="popups-song-context-sub">${Utils.esc(song.artist || "")}</p>
        </div>
      </div>`
      : "";

    const list = this.state.playlists.map((playlist) => `
      <button type="button" class="popups-playlist-row" data-action="add" data-id="${Utils.esc(playlist.id)}">
        <div class="popups-playlist-cover">${this.coverPreview(playlist, 44)}</div>
        <div class="popups-playlist-info">
          <p class="popups-playlist-name">${Utils.esc(playlist.name)}</p>
          <p class="popups-playlist-meta">${playlist.songs.length} songs</p>
        </div>
        ${song && playlist.songs.some((sid) => String(sid) === String(song.id)) ? '<span class="popups-in-list-badge">In playlist</span>' : ""}
      </button>
    `).join("");

    content.innerHTML = songHeader + `<div class="popups-playlist-list">${list}</div>`;

    const modal = popups.modal({
      title: song ? "Add to Playlist" : "Select Playlist",
      size: "sm",
      content,
      closable: true,
      actions: [{ label: "Create New", action: "create", type: "secondary" }],
      onAction: (action) => {
        if (action !== "create") return;
        modal.hide();
        this.createNewPlaylist();
      },
    });

    modal.scope.listen(content, "click", (event) => {
      const button = event.target instanceof Element ? event.target.closest('[data-action="add"]') : null;
      if (!button || !content.contains(button)) return;
      event.stopPropagation();
      const playlist = this.getPlaylist(button.dataset.id);
      if (!playlist || !song) return;
      if (playlist.songs.some((sid) => String(sid) === String(song.id))) {
        popups.toast({ type: "warning", message: `"${song.title}" is already in ${playlist.name}` });
        return;
      }
      this.addSongToPlaylist(playlist.id, song.id);
      modal.hide();
    });
  }
}
