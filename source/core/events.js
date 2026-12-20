/**
 * core/events.js — Event architecture
 * ---------------------------------------------------------------------------
 * One cohesive event infrastructure for the whole application:
 *
 *   EVENT_SPECS   Canonical custom-event catalogue (owner, payload, cancelable)
 *   EventManager  EventTarget + CustomEvent bus: on / off / once / emit
 *   Scope         Lifecycle container: listener groups, timers, frames, observers
 *   Schedule      Debounce, throttle and animation-frame scheduling with flush
 *   Actions       Central `data-action` handler registry
 *   Delegate      Delegated DOM events with closest() + ownership validation
 *   ObserverHub   Shared ResizeObserver / IntersectionObserver / MutationObserver
 *   Gestures      Outside click, long press, double tap, hover intent, idle, media queries
 *   CrossTab      BroadcastChannel + storage-event cross-tab channel
 *   Simulate      Controlled event simulation for automated tests
 *
 * Load order: after map.js, before every behavioural module.
 */

const NOOP = () => {};

// ////////////////////////////////////////////////////////////////////////
// Event catalogue
// ////////////////////////////////////////////////////////////////////////
/**
 * `cancelable` events are intent events: `emit` returns false when a
 * subscriber calls preventDefault() and the initiating operation must stop.
 * `sticky` events keep their last payload so late subscribers can replay it.
 * `noisy` events are counted by diagnostics but never written to the console.
 */
const EVENT_SPECS = Object.freeze({
  [Events.SONG_BEFORE_CHANGE]: { cancelable: true, owner: "player", payload: "song, previousSong, queue, source" },
  [Events.PAGE_BEFORE_CHANGE]: { cancelable: true, owner: "navigator", payload: "from, to, options" },

  [Events.SONG_CHANGE]: { owner: "player", payload: "song, previousSong, queue, index, source, requestId, reason" },
  [Events.ALBUM_CHANGE]: { owner: "album", payload: "artistId, albumId, album, reason" },
  [Events.FAVORITE_CHANGE]: { owner: "favorites", payload: "type, id, active, remote" },
  [Events.QUEUE_CHANGE]: { owner: "player", payload: "queue, index, action, source" },
  [Events.PLAYLIST_CHANGE]: { owner: "playlists", payload: "action, id, playlist, remote" },
  [Events.PAGE_CHANGE]: { owner: "navigator", payload: "page, previousPage, path, artistId, albumId, id, historyAction" },
  [Events.THEME_CHANGE]: { owner: "prefs", payload: "theme, dark, remote", sticky: true },
  [Events.LIBRARY_READY]: { owner: "library", payload: "artists, artistCount", sticky: true },
  [Events.DRAWER_OPEN]: { owner: "player", payload: "song" },
  [Events.DRAWER_CLOSE]: { owner: "player", payload: "song" },
  [Events.SEARCH_COMPLETE]: { owner: "search", payload: "query, results, total, requestId, duration, cancelled" },

  [Events.PLAYBACK_STATE]: { owner: "player", payload: "isPlaying, volume, isMuted, reason, songId" },
  [Events.PROGRESS]: { owner: "player", payload: "currentTime, duration, percent, buffered", noisy: true },
  [Events.QUEUE_END]: { owner: "player", payload: "song, repeat" },
  [Events.RECENTLY_PLAYED]: { owner: "player", payload: "song, history" },
  [Events.PLAY_COUNT_CHANGE]: { owner: "player", payload: "songId, count" },
  [Events.SEARCH_OPEN]: { owner: "search", payload: "source" },
  [Events.SEARCH_CLOSE]: { owner: "search", payload: "source" },
  [Events.MODAL_OPEN]: { owner: "popups", payload: "type, id" },
  [Events.MODAL_CLOSE]: { owner: "popups", payload: "type, id" },
  [Events.USER_IDLE]: { owner: "runtime", payload: "idleFor" },
  [Events.USER_ACTIVE]: { owner: "runtime", payload: "idleFor" },
  [Events.PWA_READY]: { owner: "pwa", payload: "registration" },
});

// ////////////////////////////////////////////////////////////////////////
// Scheduler
// ////////////////////////////////////////////////////////////////////////
/** Debounce / throttle / rAF helpers. Every wrapper exposes cancel() and flush(). */
const Schedule = {
  debounce(fn, wait = 150, { leading = false } = {}) {
    let timer = null;
    let lastArgs = null;
    let lastThis = null;

    const invoke = () => {
      timer = null;
      if (!lastArgs) return;
      const args = lastArgs;
      const context = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(context, args);
    };

    const run = function (...args) {
      const callNow = leading && timer === null;
      lastArgs = args;
      lastThis = this;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(invoke, wait);
      if (callNow) {
        const args2 = lastArgs;
        lastArgs = null;
        lastThis = null;
        fn.apply(this, args2);
      }
    };

    run.cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      lastArgs = null;
      lastThis = null;
    };
    run.flush = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      invoke();
    };
    run.pending = () => timer !== null;
    return run;
  },

  throttle(fn, wait = 100, { leading = true, trailing = true } = {}) {
    let timer = null;
    let lastRun = 0;
    let lastArgs = null;
    let lastThis = null;

    const invoke = () => {
      timer = null;
      lastRun = performance.now();
      if (!lastArgs) return;
      const args = lastArgs;
      const context = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(context, args);
    };

    const run = function (...args) {
      const now = performance.now();
      const remaining = lastRun === 0 && !leading ? wait : wait - (now - lastRun);
      lastArgs = args;
      lastThis = this;
      if (remaining <= 0 || remaining > wait) {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        lastRun = now;
        const args2 = lastArgs;
        const context = lastThis;
        lastArgs = null;
        lastThis = null;
        fn.apply(context, args2);
      } else if (trailing && timer === null) {
        timer = setTimeout(invoke, remaining);
      }
    };

    run.cancel = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      lastArgs = null;
      lastThis = null;
      lastRun = 0;
    };
    run.flush = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (!lastArgs) return;
      const args = lastArgs;
      const context = lastThis;
      lastArgs = null;
      lastThis = null;
      fn.apply(context, args);
    };
    run.pending = () => timer !== null;
    return run;
  },

  frame(fn) {
    let raf = null;
    let lastArgs = null;

    const run = (...args) => {
      lastArgs = args;
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        const args2 = lastArgs;
        lastArgs = null;
        fn(...(args2 || []));
      });
    };

    run.cancel = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      lastArgs = null;
    };
    run.flush = () => {
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
      if (!lastArgs) return;
      const args = lastArgs;
      lastArgs = null;
      fn(...args);
    };
    run.pending = () => raf !== null;
    return run;
  },
};

// ////////////////////////////////////////////////////////////////////////
// Lifecycle scope
// ////////////////////////////////////////////////////////////////////////
/**
 * Owns a group of resources for one lifetime (application, page, popup,
 * drawer, temporary gesture...). Disposing aborts DOM listeners through the
 * scope AbortController, unsubscribes events, clears timers and frames,
 * disconnects observers, disposes children and runs custom cleanups.
 */
class Scope {
  constructor(name = "scope", parent = null) {
    this.name = name;
    this.parent = parent || null;
    this.controller = new AbortController();
    this.children = new Set();
    this.cleanups = new Set();
    this.timeouts = new Set();
    this.frames = new Set();
    this.disposed = false;
    if (this.parent) {
      if (this.parent.active) this.parent.children.add(this);
      else this.dispose();
    }
  }

  get active() {
    return !this.disposed;
  }

  get signal() {
    return this.controller.signal;
  }

  /** Create a child scope with its own independent AbortController. */
  child(name) {
    return new Scope(name, this);
  }

  /** Register a cleanup function; returns an idempotent disposer. */
  add(cleanup) {
    if (typeof cleanup !== "function") return NOOP;
    if (!this.active) {
      this.runCleanup(cleanup);
      return NOOP;
    }
    const dispose = () => {
      if (this.cleanups.delete(dispose)) this.runCleanup(cleanup);
    };
    this.cleanups.add(dispose);
    return dispose;
  }

  runCleanup(cleanup) {
    try {
      cleanup();
    } catch (error) {
      console.error(`[scope:${this.name}] cleanup failed`, error);
    }
  }

  /** Subscribe to an application event; unsubscribes when the scope disposes. */
  on(type, handler, options = {}) {
    const signal = options.signal
      ? AbortSignal.any([this.signal, options.signal])
      : this.signal;
    return AppEvents.on(type, handler, { ...options, signal });
  }

  /** Add a DOM listener owned by this scope. */
  listen(target, type, handler, options = {}, extra) {
    if (!target || typeof target.addEventListener !== "function" || typeof handler !== "function") {
      return NOOP;
    }
    const config = typeof options === "boolean" ? { capture: options } : options || {};
    const capture = config.capture === true;
    const passive = config.passive;
    const once = config.once === true;
    const external = config.signal || extra || null;
    if (!this.active) return NOOP;
    if (external && external.aborted) return NOOP;

    let listener = handler;
    let off = NOOP;
    const eventOptions = { capture, signal: this.signal };
    if (passive !== undefined) eventOptions.passive = passive;
    if (once) {
      listener = (event) => {
        off();
        handler(event);
      };
    }

    target.addEventListener(type, listener, eventOptions);

    let removed = false;
    off = () => {
      if (removed) return;
      removed = true;
      target.removeEventListener(type, listener, capture);
      this.cleanups.delete(off);
      if (external) external.removeEventListener("abort", off);
    };

    this.cleanups.add(off);

    if (external) external.addEventListener("abort", off, { once: true });
    return off;
  }

  /** Run `fn` once after `ms` unless the scope is disposed first. */
  timeout(fn, ms = 0) {
    if (!this.active) return null;
    const id = setTimeout(() => {
      this.timeouts.delete(id);
      if (this.active) fn();
    }, ms);
    this.timeouts.add(id);
    return id;
  }

  /** Run `fn` every `ms` until the scope is disposed. */
  interval(fn, ms) {
    if (!this.active) return null;
    const id = setInterval(() => {
      if (this.active) fn();
    }, ms);
    this.timeouts.add(id);
    return id;
  }

  clear(id) {
    if (id == null) return;
    clearTimeout(id);
    clearInterval(id);
    this.timeouts.delete(id);
  }

  /** Run `fn` on the next animation frame unless the scope is disposed first. */
  frame(fn) {
    if (!this.active) return null;
    const id = requestAnimationFrame((time) => {
      this.frames.delete(id);
      if (this.active) fn(time);
    });
    this.frames.add(id);
    return id;
  }

  cancelFrame(id) {
    if (id == null) return;
    cancelAnimationFrame(id);
    this.frames.delete(id);
  }

  /** Scope-owned debounced function (cancelled automatically on dispose). */
  debounce(fn, wait, options) {
    const task = Schedule.debounce(fn, wait, options);
    this.add(() => task.cancel());
    return task;
  }

  /** Scope-owned throttled function (cancelled automatically on dispose). */
  throttle(fn, wait, options) {
    const task = Schedule.throttle(fn, wait, options);
    this.add(() => task.cancel());
    return task;
  }

  /** Scope-owned rAF batcher (cancelled automatically on dispose). */
  batcher(fn) {
    const task = Schedule.frame(fn);
    this.add(() => task.cancel());
    return task;
  }

  /** Observe an element's size through the shared ResizeObserver. */
  resize(target, callback, options) {
    return ObserverHub.resize.observe(this, target, callback, options);
  }

  /** Observe an element's visibility through a shared IntersectionObserver. */
  intersect(target, callback, options) {
    return ObserverHub.intersect.observe(this, target, callback, options);
  }

  /** Observe DOM mutations through a shared MutationObserver. */
  mutate(target, options, callback) {
    return ObserverHub.mutation.observe(this, target, options, callback);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.controller.abort();
    } catch (error) {
      console.error(`[scope:${this.name}] abort failed`, error);
    }
    for (const child of Array.from(this.children)) child.dispose();
    this.children.clear();
    for (const id of Array.from(this.timeouts)) {
      clearTimeout(id);
      clearInterval(id);
    }
    this.timeouts.clear();
    for (const id of Array.from(this.frames)) cancelAnimationFrame(id);
    this.frames.clear();
    for (const cleanup of Array.from(this.cleanups)) {
      this.runCleanup(cleanup);
    }
    this.cleanups.clear();
    if (this.parent) this.parent.children.delete(this);
  }
}

// ////////////////////////////////////////////////////////////////////////
// Diagnostics
// ////////////////////////////////////////////////////////////////////////
/** Opt-in event diagnostics. Off by default; never floods the console. */
class Diagnostics {
  constructor() {
    this.enabled = false;
    this.entries = [];
    this.counts = new Map();
    this.errors = [];
    this.suppressed = 0;
    this.limit = 250;
    this.restore();
  }

  restore() {
    let persisted = false;
    try {
      persisted = localStorage.getItem(StorageKeys.DEBUG_EVENTS) === "1";
    } catch {
      persisted = false;
    }
    let viaUrl = false;
    try {
      const params = new URLSearchParams(window.location.search);
      viaUrl = params.get("events") === "debug" || params.has("events-debug");
    } catch {
      viaUrl = false;
    }
    if (viaUrl) {
      try {
        localStorage.setItem(StorageKeys.DEBUG_EVENTS, "1");
      } catch {
        /* storage unavailable */
      }
    }
    this.enabled = viaUrl || persisted || window.__MYBEATS_EVENTS_DEBUG__ === true;
    if (this.enabled) console.info("[events] diagnostics enabled");
  }

  enable({ persist = true } = {}) {
    this.enabled = true;
    if (persist) {
      try {
        localStorage.setItem(StorageKeys.DEBUG_EVENTS, "1");
      } catch {
        /* storage unavailable */
      }
    }
    return this;
  }

  disable({ persist = true } = {}) {
    this.enabled = false;
    if (persist) {
      try {
        localStorage.removeItem(StorageKeys.DEBUG_EVENTS);
      } catch {
        /* storage unavailable */
      }
    }
    return this;
  }

  toggle() {
    return this.enabled ? this.disable() : this.enable();
  }

  record(type, detail, extra = {}) {
    this.counts.set(type, (this.counts.get(type) || 0) + 1);
    this.entries.push({ type, detail, at: Math.round(performance.now() * 10) / 10, ...extra });
    if (this.entries.length > this.limit) this.entries.shift();
    if (!this.enabled) return;
    const spec = EVENT_SPECS[type];
    if (spec?.noisy) return;
    console.debug(`[events] ${type}`, detail ?? "");
  }

  suppress(type) {
    this.suppressed += 1;
    if (this.enabled) console.warn(`[events] suppressed recursive dispatch of "${type}"`);
  }

  error(type, error) {
    this.errors.push({ type, message: String(error?.message || error), at: Date.now() });
    if (this.errors.length > 50) this.errors.shift();
    console.error(`[events] async listener for "${type}" rejected`, error);
  }

  clear() {
    this.entries.length = 0;
    this.counts.clear();
    this.errors.length = 0;
    this.suppressed = 0;
  }

  snapshot() {
    return {
      enabled: this.enabled,
      counts: Object.fromEntries(this.counts),
      entries: this.entries.map((entry) => ({ ...entry })),
      errors: this.errors.map((entry) => ({ ...entry })),
      suppressed: this.suppressed,
    };
  }
}

// ////////////////////////////////////////////////////////////////////////
// Event manager
// ////////////////////////////////////////////////////////////////////////
/**
 * Central event bus. Extends EventTarget and dispatches CustomEvent instances.
 * `on`/`once` return unsubscribe functions; all subscription methods accept an
 * AbortSignal, a conditional `when` predicate and `replay` for sticky events.
 */
class EventManager extends EventTarget {
  constructor() {
    super();
    this.registry = new Map();
    this.stickyState = new Map();
    this.dispatching = new Set();
    this.depth = 0;
    this.diagnostics = new Diagnostics();
    this.simulate = Simulate;
  }

  records(type) {
    let map = this.registry.get(type);
    if (!map) {
      map = new Map();
      this.registry.set(type, map);
    }
    return map;
  }

  on(type, handler, options = {}) {
    if (typeof type !== "string" || typeof handler !== "function") return NOOP;
    const signal = options.signal || null;
    const when = typeof options.when === "function" ? options.when : null;
    const once = options.once === true;
    if (signal?.aborted) return NOOP;

    const map = this.records(type);
    const existing = map.get(handler);
    if (existing && existing.once === once && existing.when === when) {
      return existing.unsubscribe;
    }
    if (existing) this.removeRecord(existing);

    const record = { type, handler, once, when, signal, removed: false };
    const listener = (event) => {
      if (record.removed) return;
      if (record.when && !record.when(event)) return;
      if (record.once) this.removeRecord(record);
      let result;
      try {
        result = handler.call(this, event);
      } catch (error) {
        this.reportError(type, error);
        throw error;
      }
      if (result && typeof result.then === "function") {
        result.catch((error) => this.diagnostics.error(type, error));
      }
    };
    record.listener = listener;
    record.unsubscribe = () => this.removeRecord(record);
    record.abort = signal
      ? () => this.removeRecord(record)
      : null;
    if (signal) signal.addEventListener("abort", record.abort, { once: true });

    map.set(handler, record);
    this.addEventListener(type, listener);

    if (options.replay === true && this.stickyState.has(type)) {
      const event = new CustomEvent(type, { detail: this.stickyState.get(type) });
      queueMicrotask(() => {
        if (record.removed) return;
        try {
          handler.call(this, event);
        } catch (error) {
          this.reportError(type, error);
          throw error;
        }
      });
    }
    return record.unsubscribe;
  }

  once(type, handler, options = {}) {
    return this.on(type, handler, { ...options, once: true });
  }

  off(type, handler) {
    if (typeof type !== "string") return false;
    const map = this.registry.get(type);
    if (!map) return false;
    if (typeof handler === "function") {
      const record = map.get(handler);
      if (!record) return false;
      this.removeRecord(record);
      return true;
    }
    for (const record of Array.from(map.values())) this.removeRecord(record);
    return true;
  }

  removeRecord(record) {
    if (!record || record.removed) return;
    record.removed = true;
    this.removeEventListener(record.type, record.listener);
    const map = this.registry.get(record.type);
    if (map && map.get(record.handler) === record) map.delete(record.handler);
    if (map && map.size === 0) this.registry.delete(record.type);
    if (record.signal && record.abort) {
      record.signal.removeEventListener("abort", record.abort);
    }
  }

  reportError(type, error) {
    this.diagnostics.errors.push({ type, message: String(error?.message || error), at: Date.now() });
    if (this.diagnostics.errors.length > 50) this.diagnostics.errors.shift();
    console.error(`[events] listener for "${type}" failed`, error);
  }

  /**
   * Dispatch a custom event. Returns false when a cancelable event was
   * prevented (or when a recursive same-type dispatch was suppressed),
   * otherwise true.
   */
  emit(type, detail, options = {}) {
    if (typeof type !== "string") return false;
    const spec = EVENT_SPECS[type];
    const cancelable = options.cancelable === true
      || (options.cancelable !== false && spec?.cancelable === true);

    if (this.dispatching.has(type) || this.depth >= 32) {
      this.diagnostics.suppress(type);
      return false;
    }

    const event = new CustomEvent(type, { detail, cancelable });
    if (options.simulated === true) {
      Object.defineProperty(event, "simulated", { value: true });
    }
    if (spec?.sticky || options.sticky === true) {
      this.stickyState.set(type, detail);
    }
    this.diagnostics.record(type, detail, { cancelable });

    this.depth += 1;
    this.dispatching.add(type);
    try {
      this.dispatchEvent(event);
    } finally {
      this.depth -= 1;
      this.dispatching.delete(type);
    }
    return cancelable ? !event.defaultPrevented : true;
  }

  /** Emit a simulated event (used by automated tests). */
  simulateEvent(type, detail, options = {}) {
    return this.emit(type, detail, { ...options, simulated: true });
  }

  sticky(type) {
    return this.stickyState.get(type);
  }

  hasSticky(type) {
    return this.stickyState.has(type);
  }

  listenerCount(type) {
    if (type) return this.registry.get(type)?.size || 0;
    let total = 0;
    for (const map of this.registry.values()) total += map.size;
    return total;
  }

  subscriptions() {
    const out = {};
    for (const [type, map] of this.registry) out[type] = map.size;
    return out;
  }

  scope(name, parent = null) {
    return new Scope(name, parent);
  }

  /** Remove every subscription and reset sticky state (tests / teardown). */
  reset() {
    for (const map of Array.from(this.registry.values())) {
      for (const record of Array.from(map.values())) this.removeRecord(record);
    }
    this.registry.clear();
    this.stickyState.clear();
    this.dispatching.clear();
    this.depth = 0;
  }
}

// ////////////////////////////////////////////////////////////////////////
// Central delegated action registry
// ////////////////////////////////////////////////////////////////////////
/**
 * Maps `data-action` values to handlers. Page scopes register and unregister
 * their own actions; the global delegated click listener dispatches once.
 */
const Actions = {
  handlers: new Map(),

  register(scope, map) {
    const entries = [];
    for (const [name, handler] of Object.entries(map || {})) {
      if (typeof handler !== "function") continue;
      this.handlers.set(name, { handler, scope });
      entries.push([name, handler]);
    }
    const unregister = () => {
      for (const [name, handler] of entries) {
        const current = this.handlers.get(name);
        if (current && current.handler === handler) this.handlers.delete(name);
      }
    };
    if (scope) scope.add(unregister);
    return unregister;
  },

  resolve(name) {
    return this.handlers.get(name)?.handler || null;
  },

  trigger(name, event, element) {
    const entry = this.handlers.get(name);
    if (!entry) return false;
    let result;
    try {
      result = entry.handler(event, element);
    } catch (error) {
      console.error(`[actions] "${name}" failed`, error);
      return true;
    }
    if (result && typeof result.catch === "function") {
      result.catch((error) => console.error(`[actions] "${name}" failed`, error));
    }
    return true;
  },

  names() {
    return Array.from(this.handlers.keys());
  },
};

// ////////////////////////////////////////////////////////////////////////
// Delegation helpers
// ////////////////////////////////////////////////////////////////////////
const Delegate = {
  /** Elements that must never trigger their parent row's playback/navigation. */
  controls: [
    "button",
    "a[href]",
    "input",
    "select",
    "textarea",
    "label",
    "[role='button']",
    "[role='menuitem']",
    "[contenteditable='true']",
    "[data-action]",
    "[data-heart-type]",
  ].join(", "),

  /** Resolve `selector` under the event target with container ownership. */
  match(event, selector, root = document) {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const found = target.closest(selector);
    if (!found) return null;
    const owner = root || document;
    return owner.contains(found) ? found : null;
  },

  /** Delegate an event on `root` to descendants matching `selector`. */
  on(scope, root, type, selector, handler, options = {}) {
    if (!root || typeof handler !== "function") return NOOP;
    return scope.listen(root, type, (event) => {
      const target = this.match(event, selector, root);
      if (target) handler(event, target);
    }, options);
  },

  /** Nearest independent control inside `boundary`, or null. */
  control(event, boundary = null) {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    let control = target.closest(this.controls);
    if (!control) return null;
    if (
      control.matches("[data-song-row][data-song-id]")
      && !control.dataset.action
      && !/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(control.tagName)
    ) {
      return null;
    }
    if (boundary && !boundary.contains(control)) return null;
    return control;
  },

  /** True when the event target sits inside an interactive control. */
  fromControl(event, boundary = null) {
    return this.control(event, boundary) !== null;
  },

  /** Find the action element for an event; validates it belongs to `root`. */
  action(event, root = document) {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    const element = target.closest("[data-action]");
    if (!element) return null;
    return (root || document).contains(element) ? element : null;
  },
};

// ////////////////////////////////////////////////////////////////////////
// Observer hub
// ////////////////////////////////////////////////////////////////////////
/** Shared observers keyed by target/options so elements are never observed twice. */
const ObserverHub = {
  resize: {
    observer: null,
    targets: new Map(),

    ensure() {
      if (!this.observer) {
        this.observer = new ResizeObserver((entries) => {
          for (const entry of entries) {
            const callbacks = this.targets.get(entry.target);
            if (!callbacks) continue;
            for (const callback of Array.from(callbacks)) {
              try {
                callback(entry);
              } catch (error) {
                console.error("[resize] callback failed", error);
              }
            }
          }
        });
      }
      return this.observer;
    },

    observe(scope, target, callback, options = {}) {
      if (!target || typeof callback !== "function") return NOOP;
      const observer = this.ensure();
      let callbacks = this.targets.get(target);
      if (!callbacks) {
        callbacks = new Set();
        this.targets.set(target, callbacks);
        observer.observe(target, options.box ? { box: options.box } : undefined);
      }
      callbacks.add(callback);
      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        const current = this.targets.get(target);
        if (current) {
          current.delete(callback);
          if (current.size === 0) {
            this.targets.delete(target);
            this.observer?.unobserve(target);
            if (this.targets.size === 0) {
              this.observer?.disconnect();
              this.observer = null;
            }
          }
        }
        scope?.cleanups.delete(stop);
      };
      if (scope) {
        if (!scope.active) {
          stop();
          return NOOP;
        }
        scope.cleanups.add(stop);
      }
      return stop;
    },
  },

  intersect: {
    groups: new Map(),

    key(options) {
      const margin = options.rootMargin ?? "200px 0px";
      const threshold = options.threshold ?? 0.01;
      return `${margin}|${Array.isArray(threshold) ? threshold.join(",") : threshold}`;
    },

    group(options) {
      const margin = options.rootMargin ?? "200px 0px";
      const threshold = options.threshold ?? 0.01;
      const key = this.key(options);
      let group = this.groups.get(key);
      if (!group) {
        const callbacks = new Map();
        const observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const set = callbacks.get(entry.target);
            if (!set) continue;
            for (const callback of Array.from(set)) {
              try {
                callback(entry, observer);
              } catch (error) {
                console.error("[intersect] callback failed", error);
              }
            }
          }
        }, { rootMargin: margin, threshold });
        group = { key, observer, callbacks };
        this.groups.set(key, group);
      }
      return group;
    },

    observe(scope, target, callback, options = {}) {
      if (!target || typeof callback !== "function") return NOOP;
      const group = this.group(options);
      let callbacks = group.callbacks.get(target);
      if (!callbacks) {
        callbacks = new Set();
        group.callbacks.set(target, callbacks);
        group.observer.observe(target);
      }
      callbacks.add(callback);
      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        const current = group.callbacks.get(target);
        if (current) {
          current.delete(callback);
          if (current.size === 0) {
            group.callbacks.delete(target);
            group.observer.unobserve(target);
            if (group.callbacks.size === 0) {
              group.observer.disconnect();
              this.groups.delete(group.key);
            }
          }
        }
        scope?.cleanups.delete(stop);
      };
      if (scope) {
        if (!scope.active) {
          stop();
          return NOOP;
        }
        scope.cleanups.add(stop);
      }
      return stop;
    },
  },

  mutation: {
    registry: new WeakMap(),

    observe(scope, target, options, callback) {
      if (!target || typeof callback !== "function") return NOOP;
      const signature = JSON.stringify(options);
      let groups = this.registry.get(target);
      if (!groups) {
        groups = new Map();
        this.registry.set(target, groups);
      }
      let group = groups.get(signature);
      if (!group) {
        const callbacks = new Set();
        const observer = new MutationObserver((records) => {
          for (const cb of Array.from(callbacks)) {
            try {
              cb(records, observer);
            } catch (error) {
              console.error("[mutation] callback failed", error);
            }
          }
        });
        observer.observe(target, options);
        group = { callbacks, observer };
        groups.set(signature, group);
      }
      group.callbacks.add(callback);
      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        group.callbacks.delete(callback);
        if (group.callbacks.size === 0) {
          group.observer.disconnect();
          groups.delete(signature);
          if (groups.size === 0) this.registry.delete(target);
        }
        scope?.cleanups.delete(stop);
      };
      if (scope) {
        if (!scope.active) {
          stop();
          return NOOP;
        }
        scope.cleanups.add(stop);
      }
      return stop;
    },
  },
};

// ////////////////////////////////////////////////////////////////////////
// Gesture and interaction capabilities
// ////////////////////////////////////////////////////////////////////////
const Gestures = {
  /**
   * Call `onOutside(event)` when a pointerdown lands outside every boundary
   * and outside any `ignore` selector. Returns a disposer.
   */
  outside(scope, boundary, onOutside, options = {}) {
    const boundaries = (Array.isArray(boundary) ? boundary : [boundary]).filter(Boolean);
    const ignore = options.ignore || null;
    const trigger = options.event || "pointerdown";
    return scope.listen(document, trigger, (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (boundaries.some((element) => element.contains(target))) return;
      if (ignore && target.closest(ignore)) return;
      if (options.when && !options.when(event)) return;
      onOutside(event);
    }, { capture: true, passive: trigger !== "keydown" });
  },

  /**
   * Delegated press-and-hold detection on `root`. The click that follows a
   * fired long press is suppressed so it cannot trigger a separate action.
   */
  longPress(scope, root, options = {}) {
    const {
      selector,
      delay = 500,
      tolerance = 10,
      ignore = null,
      onPress,
      onCancel = null,
    } = options;
    if (!root || !selector || typeof onPress !== "function") return NOOP;

    let press = null;
    let firedAt = 0;
    let firedRow = null;

    const cancel = (notify) => {
      if (!press) return;
      scope.clear(press.timer);
      if (notify && !press.fired && typeof onCancel === "function") onCancel(press.event);
      press = null;
    };

    scope.listen(root, "pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!event.isPrimary) return;
      const target = event.target instanceof Element ? event.target.closest(selector) : null;
      if (!target || !root.contains(target)) return;
      if (ignore && event.target instanceof Element) {
        const control = event.target.closest(ignore);
        if (control && control !== target) return;
      }
      cancel(false);
      const timer = scope.timeout(() => {
        if (!press) return;
        press.fired = true;
        firedAt = performance.now();
        firedRow = target;
        onPress(event, target);
      }, delay);
      press = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        target,
        event,
        timer,
        fired: false,
      };
    }, { passive: true });

    scope.listen(root, "pointermove", (event) => {
      if (!press || press.fired || event.pointerId !== press.pointerId) return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > tolerance) cancel(true);
    }, { passive: true });

    const finish = (event) => {
      if (press && event.pointerId === press.pointerId) cancel(false);
    };
    scope.listen(root, "pointerup", finish, { passive: true });
    scope.listen(root, "pointercancel", finish, { passive: true });

    scope.listen(root, "click", (event) => {
      if (!firedRow || performance.now() - firedAt > 700) return;
      const target = event.target instanceof Element ? event.target.closest(selector) : null;
      if (target !== firedRow || !root.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      firedRow = null;
    }, { capture: true });

    scope.listen(root, "contextmenu", (event) => {
      if (firedRow && performance.now() - firedAt < 700) event.preventDefault();
    }, { capture: true });

    return () => cancel(false);
  },

  /**
   * Touch / pen double-tap detection with synthetic click suppression.
   * Mouse double-clicks stay on the native `dblclick` path.
   */
  doubleTap(scope, root, options = {}) {
    const {
      selector,
      ignore = null,
      delay = 320,
      tolerance = 28,
      onDoubleTap,
    } = options;
    if (!root || !selector || typeof onDoubleTap !== "function") return NOOP;

    let down = null;
    let lastTap = null;
    let suppress = null;

    const rowOf = (event) => event.target instanceof Element
      ? event.target.closest(selector)
      : null;

    scope.listen(root, "pointerdown", (event) => {
      if (event.pointerType === "mouse" || !event.isPrimary) return;
      const row = rowOf(event);
      down = row ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY, cancelled: false } : null;
    }, { passive: true });

    scope.listen(root, "pointermove", (event) => {
      if (!down || event.pointerId !== down.pointerId) return;
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > tolerance) down.cancelled = true;
    }, { passive: true });

    scope.listen(root, "pointercancel", () => {
      down = null;
      lastTap = null;
    }, { passive: true });

    scope.listen(root, "pointerup", (event) => {
      if (!down || event.pointerId !== down.pointerId) return;
      const start = down;
      down = null;
      if (start.cancelled) return;
      if (event.pointerType === "mouse" || !event.isPrimary) return;
      const row = rowOf(event);
      if (!row || !root.contains(row)) {
        lastTap = null;
        return;
      }
      if (ignore && event.target instanceof Element) {
        const control = event.target.closest(ignore);
        if (control && control !== row) {
          lastTap = null;
          return;
        }
      }
      const time = performance.now();
      const isDouble = lastTap
        && lastTap.row === row
        && time - lastTap.time <= delay
        && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= tolerance;

      if (!isDouble) {
        lastTap = { row, time, x: event.clientX, y: event.clientY };
        return;
      }

      lastTap = null;
      suppress = { row, until: time + 450 };
      onDoubleTap(event, row);
    }, { passive: true });

    const blockSynthetic = (event) => {
      if (!suppress || performance.now() > suppress.until) {
        suppress = null;
        return;
      }
      const row = rowOf(event);
      if (!row || !suppress.row.contains(row) && row !== suppress.row) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "dblclick") suppress = null;
    };
    scope.listen(root, "click", blockSynthetic, { capture: true });
    scope.listen(root, "dblclick", blockSynthetic, { capture: true });

    return () => {
      down = null;
      lastTap = null;
      suppress = null;
    };
  },

  /**
   * Delegated hover intent: delays `enter` and `leave` callbacks per element.
   */
  hover(scope, root, options = {}) {
    const {
      selector,
      delay = 200,
      leaveDelay = 120,
      onEnter,
      onLeave,
    } = options;
    if (!root || !selector) return NOOP;

    const timers = new Map();
    const clearTimer = (element) => {
      const id = timers.get(element);
      if (id != null) {
        scope.clear(id);
        timers.delete(element);
      }
    };
    const schedule = (element, wait, callback) => {
      clearTimer(element);
      const id = scope.timeout(() => {
        timers.delete(element);
        if (element.isConnected) callback(element);
      }, wait);
      timers.set(element, id);
    };

    scope.listen(root, "pointerover", (event) => {
      if (event.pointerType === "touch") return;
      const target = event.target instanceof Element ? event.target.closest(selector) : null;
      if (!target || !root.contains(target)) return;
      if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
      clearTimer(target);
      if (typeof onEnter === "function") schedule(target, delay, onEnter);
    }, { passive: true });

    scope.listen(root, "pointerout", (event) => {
      if (event.pointerType === "touch") return;
      const target = event.target instanceof Element ? event.target.closest(selector) : null;
      if (!target || !root.contains(target)) return;
      if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
      clearTimer(target);
      if (typeof onLeave === "function") schedule(target, leaveDelay, onLeave);
    }, { passive: true });

    scope.listen(root, "pointercancel", (event) => {
      const target = event.target instanceof Element ? event.target.closest(selector) : null;
      if (target) {
        clearTimer(target);
        onLeave?.(target);
      }
    }, { passive: true });

    scope.add(() => {
      for (const id of timers.values()) scope.clear(id);
      timers.clear();
    });
    return () => {
      for (const id of timers.values()) scope.clear(id);
      timers.clear();
    };
  },

  /**
   * User inactivity detection. Calls `onIdle` once after `timeout` ms without
   * input and `onActive` on the first input after idling.
   */
  idle(scope, options = {}) {
    const {
      timeout = 45000,
      events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"],
      onIdle,
      onActive,
    } = options;

    let idle = false;
    let timer = null;
    let lastActivity = performance.now();
    let pending = null;

    const arm = () => {
      if (timer != null) scope.clear(timer);
      timer = scope.timeout(() => {
        timer = null;
        if (idle) return;
        idle = true;
        onIdle?.(performance.now() - lastActivity);
      }, timeout);
    };

    const activate = () => {
      const wasIdle = idle;
      idle = false;
      lastActivity = performance.now();
      arm();
      if (wasIdle) onActive?.(performance.now() - lastActivity);
    };

    pending = Schedule.frame(() => activate());
    scope.add(() => pending.cancel());

    for (const type of events) {
      scope.listen(window, type, () => pending(), { passive: true, capture: true });
    }
    scope.listen(document, "visibilitychange", () => {
      if (document.hidden) {
        if (timer != null) scope.clear(timer);
        timer = null;
      } else {
        activate();
      }
    });

    arm();
    return {
      get isIdle() {
        return idle;
      },
      touch: activate,
      dispose: () => {
        if (timer != null) scope.clear(timer);
        pending.cancel();
      },
    };
  },

  /** Subscribe to a media query; calls `handler(matches, event)` immediately. */
  mediaQuery(scope, query, handler, options = {}) {
    if (typeof window.matchMedia !== "function") return null;
    const mql = window.matchMedia(query);
    if (options.immediate !== false) handler(mql.matches, null);
    scope.listen(mql, "change", (event) => handler(event.matches, event));
    return mql;
  },
};

// ////////////////////////////////////////////////////////////////////////
// Cross-tab channel
// ////////////////////////////////////////////////////////////////////////
/**
 * Cross-tab transport. Uses BroadcastChannel when available and falls back to
 * `storage` events. Messages carry the sender id so a tab never applies its
 * own broadcasts and receivers never re-broadcast, preventing feedback loops.
 */
class CrossTab {
  constructor(channelName = "mybeats-sync-v1") {
    this.id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.name = channelName;
    this.listeners = new Set();
    this.seq = 0;
    this.received = 0;
    this.channel = null;

    if (typeof BroadcastChannel === "function") {
      try {
        this.channel = new BroadcastChannel(channelName);
        this.onChannelMessage = (event) => this.receive(event.data, "broadcast");
        this.channel.addEventListener("message", this.onChannelMessage);
      } catch {
        this.channel = null;
      }
    }

    this.onStorage = (event) => {
      if (event.key !== StorageKeys.SYNC || !event.newValue) return;
      try {
        this.receive(JSON.parse(event.newValue), "storage");
      } catch {
        /* ignore malformed payloads */
      }
    };
    window.addEventListener("storage", this.onStorage);
  }

  get transport() {
    return this.channel ? "broadcast" : "storage";
  }

  subscribe(handler) {
    if (typeof handler !== "function") return NOOP;
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  receive(message, transport) {
    if (!message || typeof message !== "object") return;
    if (message.sender === this.id || typeof message.kind !== "string") return;
    this.received += 1;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(message.kind, message.payload, transport, message);
      } catch (error) {
        console.error(`[sync] handler for "${message.kind}" failed`, error);
      }
    }
  }

  send(kind, payload) {
    if (typeof kind !== "string") return null;
    this.seq += 1;
    const message = {
      id: `${this.id}:${this.seq}`,
      sender: this.id,
      kind,
      payload,
      at: Date.now(),
    };
    if (this.channel) {
      try {
        this.channel.postMessage(message);
      } catch (error) {
        console.error("[sync] broadcast failed", error);
      }
    } else {
      try {
        localStorage.setItem(StorageKeys.SYNC, JSON.stringify(message));
      } catch (error) {
        console.error("[sync] storage broadcast failed", error);
      }
    }
    return message;
  }

  close() {
    if (this.channel) {
      this.channel.removeEventListener("message", this.onChannelMessage);
      this.channel.close();
      this.channel = null;
    }
    window.removeEventListener("storage", this.onStorage);
    this.listeners.clear();
  }
}

// ////////////////////////////////////////////////////////////////////////
// Controlled event simulation (automated tests)
// ////////////////////////////////////////////////////////////////////////
const KEY_CODES = Object.freeze({
  " ": "Space",
  Enter: "Enter",
  Escape: "Escape",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  "/": "Slash",
  "?": "Slash",
  ".": "Period",
  ",": "Comma",
  "[": "BracketLeft",
  "]": "BracketRight",
});

function keyCodeFor(key) {
  if (Object.hasOwn(KEY_CODES, key)) return KEY_CODES[key];
  if (typeof key === "string" && key.length === 1) {
    if (/[a-z]/i.test(key)) return `Key${key.toUpperCase()}`;
    if (/[0-9]/.test(key)) return `Digit${key}`;
  }
  return key;
}

/**
 * Dispatches real DOM events so delegated/registered listeners run exactly as
 * they do for user input. `doubleClick` emits the complete click, click,
 * dblclick sequence produced by a native double-click.
 */
const Simulate = {
  click(target, init = {}) {
    if (!target) return false;
    return target.dispatchEvent(new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      detail: 1,
      ...init,
    }));
  },

  doubleClick(target, init = {}) {
    if (!target) return false;
    this.click(target, { detail: 1, ...init });
    this.click(target, { detail: 2, ...init });
    return target.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 0,
      detail: 2,
      ...init,
    }));
  },

  contextMenu(target, init = {}) {
    if (!target) return false;
    return target.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 2,
      ...init,
    }));
  },

  key(target, key, init = {}) {
    if (!target) return false;
    const code = init.code || keyCodeFor(key);
    const base = {
      key,
      code,
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      ...init,
    };
    const accepted = target.dispatchEvent(new KeyboardEvent("keydown", base));
    if (accepted && init.onlyDown !== true) {
      target.dispatchEvent(new KeyboardEvent("keyup", { ...base, ...(init.onlyDown ? { onlyDown: undefined } : {}) }));
    }
    return accepted;
  },

  pointer(target, type, init = {}) {
    if (!target) return false;
    const Ctor = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    return target.dispatchEvent(new Ctor(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      ...init,
    }));
  },

  tap(target, init = {}) {
    const options = { pointerType: "touch", isPrimary: true, pointerId: 7, ...init };
    this.pointer(target, "pointerdown", options);
    this.pointer(target, "pointerup", options);
  },

  input(target, value) {
    if (!target) return false;
    target.value = value;
    return target.dispatchEvent(new Event("input", { bubbles: true }));
  },
};

// ////////////////////////////////////////////////////////////////////////
// Singleton
// ////////////////////////////////////////////////////////////////////////
const AppEvents = new EventManager();

window.MyBeats = window.MyBeats || {};
window.MyBeats.events = AppEvents;
window.MyBeats.lifecycle = Object.freeze({ Scope, schedule: Schedule, observers: ObserverHub, gestures: Gestures, actions: Actions, delegate: Delegate, tabs: CrossTab, simulate: Simulate });
