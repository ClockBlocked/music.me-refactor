/**
 * Core event architecture tests (dependency-free; node --test).
 * Loads map.js + source/core/events.js inside a VM sandbox with minimal
 * browser globals and exercises the event manager, scopes, scheduler,
 * diagnostics and action registry.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
    clear: () => data.clear(),
    get length() { return data.size; },
  };
}

function createSandbox({ storage = {}, search = "" } = {}) {
  const localStorage = memoryStorage(storage);
  const consoleErrors = [];
  const silentConsole = {
    log() {},
    info() {},
    debug() {},
    warn() {},
    error: (...args) => consoleErrors.push(args),
  };
  const document = {
    hidden: false,
    documentElement: { dataset: {} },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
    getElementById() { return null; },
    createElement() { return { style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {} }; },
  };
  const window = {
    location: { search, pathname: "/", origin: "http://localhost", href: "http://localhost/" },
    localStorage,
    document,
    __MYBEATS_EVENTS_DEBUG__: undefined,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    setTimeout,
    clearTimeout,
  };
  window.window = window;
  const sandbox = {
    console: silentConsole,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    performance,
    AbortController,
    AbortSignal,
    EventTarget,
    CustomEvent,
    Event,
    URL,
    URLSearchParams,
    localStorage,
    window,
    document,
    navigator: { onLine: true },
    requestAnimationFrame: (callback) => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  for (const file of ["source/map.js", "source/core/events.js"]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), sandbox, { filename: file });
  }
  const exported = vm.runInContext(
    "({ EVENT_SPECS, Events, Schedule, Scope, Diagnostics, EventManager, Actions, Delegate, ObserverHub, Gestures, CrossTab, Simulate, AppEvents, NOOP })",
    sandbox
  );
  return { ...exported, sandbox, localStorage, consoleErrors };
}

test("event catalogue exposes the canonical application events", () => {
  const { Events, EVENT_SPECS } = createSandbox();
  const expected = {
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
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(Events[key], value, key);
  for (const value of Object.values(Events)) assert.ok(!value.startsWith("mybeats:"), value);
  assert.equal(EVENT_SPECS[Events.SONG_CHANGE].owner, "player");
  assert.equal(EVENT_SPECS[Events.SONG_BEFORE_CHANGE].cancelable, true);
  assert.equal(EVENT_SPECS[Events.PAGE_BEFORE_CHANGE].cancelable, true);
  assert.equal(EVENT_SPECS[Events.THEME_CHANGE].sticky, true);
  assert.equal(EVENT_SPECS[Events.LIBRARY_READY].sticky, true);
  assert.equal(EVENT_SPECS[Events.FAVORITE_CHANGE].owner, "favorites");
  assert.equal(EVENT_SPECS[Events.PLAYLIST_CHANGE].owner, "playlists");
  assert.equal(EVENT_SPECS[Events.ALBUM_CHANGE].owner, "album");
});

test("diagnostics are off by default and opt-in through the events URL parameter", () => {
  const off = createSandbox();
  assert.equal(off.AppEvents.diagnostics.enabled, false);
  assert.equal(typeof off.Diagnostics.prototype.record, "function");
  assert.equal(off.AppEvents.diagnostics.snapshot().enabled, false);
  const on = createSandbox({ search: "?events=debug" });
  assert.equal(on.AppEvents.diagnostics.enabled, true);
  const snapshot = on.AppEvents.diagnostics.snapshot();
  assert.equal(snapshot.enabled, true);
  assert.equal(typeof snapshot.counts, "object");
});

test("EventManager supports on, once, off, AbortSignal, conditional listeners and async errors", async () => {
  const { EventManager, Event } = createSandbox();
  assert.equal(typeof EventManager, "function");
  const bus = new EventManager();

  let hits = 0;
  const handler = () => { hits += 1; };
  const unsubscribe = bus.on("unit:on", handler);
  assert.equal(typeof unsubscribe, "function");
  assert.equal(bus.emit("unit:on"), true);
  unsubscribe();
  assert.equal(bus.emit("unit:on"), true);
  assert.equal(hits, 1);

  let onceHits = 0;
  bus.once("unit:once", () => { onceHits += 1; });
  bus.emit("unit:once");
  bus.emit("unit:once");
  assert.equal(onceHits, 1);

  let offHits = 0;
  const offHandler = () => { offHits += 1; };
  bus.on("unit:off", offHandler);
  assert.equal(bus.off("unit:off", offHandler), true);
  bus.emit("unit:off");
  assert.equal(offHits, 0);

  let abortHits = 0;
  const controller = new AbortController();
  bus.on("unit:abort", () => { abortHits += 1; }, { signal: controller.signal });
  bus.emit("unit:abort");
  controller.abort();
  bus.emit("unit:abort");
  assert.equal(abortHits, 1);

  let whenHits = 0;
  const offWhen = bus.on("unit:when", () => { whenHits += 1; }, { when: (event) => event.detail?.ok === true });
  bus.emit("unit:when", { ok: false });
  bus.emit("unit:when", { ok: true });
  offWhen();
  assert.equal(whenHits, 1);

  let asyncError = null;
  bus.on("unit:async", async () => { throw new Error("async failure"); });
  bus.emit("unit:async");
  await new Promise((resolve) => setTimeout(resolve, 25));
  asyncError = bus.diagnostics.errors.find((entry) => entry.type === "unit:async");
  assert.ok(asyncError);
  assert.match(asyncError.message, /async failure/);

  let afterCancel = 0;
  bus.on("unit:cancel", (event) => event.preventDefault());
  bus.on("unit:cancel", () => { afterCancel += 1; });
  assert.equal(bus.emit("unit:cancel", { id: 1 }, { cancelable: true }), false);
  assert.equal(afterCancel, 1);
  assert.equal(bus.emit("unit:cancel", { id: 1 }, { cancelable: false }), true);
});

test("EventManager replays sticky events to late subscribers and suppresses recursive loops", async () => {
  const { EventManager, Events } = createSandbox();
  const bus = new EventManager();
  assert.equal(bus.emit(Events.THEME_CHANGE, { theme: "dark" }), true);
  assert.equal(bus.hasSticky(Events.THEME_CHANGE), true);
  assert.deepEqual(bus.sticky(Events.THEME_CHANGE), { theme: "dark" });

  const seen = [];
  const off = bus.on(Events.THEME_CHANGE, (event) => seen.push(event.detail.theme), { replay: true });
  await Promise.resolve();
  assert.deepEqual(seen, ["dark"]);
  off();
  await Promise.resolve();
  assert.deepEqual(seen, ["dark"]);

  let loops = 0;
  const offLoop = bus.on("unit:loop", () => {
    loops += 1;
    bus.emit("unit:loop", { nested: true });
  });
  assert.equal(bus.emit("unit:loop"), true);
  offLoop();
  assert.equal(loops, 1);
  assert.equal(bus.diagnostics.snapshot().suppressed, 1);
});

test("Scope groups listeners, timers and cleanups and disposes children", async () => {
  const { AppEvents, Actions } = createSandbox();
  const parent = AppEvents.scope("unit-parent");
  const child = parent.child("unit-child");

  let parentHits = 0;
  let childHits = 0;
  const target = new EventTarget();
  let onceHits = 0;
  parent.on("unit:scope", () => { parentHits += 1; });
  child.on("unit:scope", () => { childHits += 1; });
  parent.listen(target, "ping", () => { onceHits += 1; }, { once: true });
  let timedOut = 0;
  child.timeout(() => { timedOut += 1; }, 10);
  let cleaned = 0;
  child.add(() => { cleaned += 1; });
  let actionHits = 0;
  Actions.register(child, { "unit-action": (event, element) => { actionHits += element.id; } });

  target.dispatchEvent(new Event("ping"));
  target.dispatchEvent(new Event("ping"));
  assert.equal(onceHits, 1);
  AppEvents.emit("unit:scope");
  assert.equal(parentHits, 1);
  assert.equal(childHits, 1);
  assert.equal(Actions.trigger("unit-action", { type: "click" }, { id: 7 }), true);

  parent.dispose();
  assert.equal(parent.active, false);
  assert.equal(child.active, false);
  AppEvents.emit("unit:scope");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(parentHits, 1);
  assert.equal(childHits, 1);
  assert.equal(timedOut, 0);
  assert.equal(cleaned, 1);
  assert.equal(Actions.resolve("unit-action"), null);
  assert.equal(Actions.trigger("unit-action", {}, { id: 1 }), false);
  assert.equal(actionHits, 7);
  assert.equal(Actions.trigger("unit:missing", {}, null), false);
});

test("Schedule debounce, throttle and frame coalesce to the final value and flush", () => {
  const { Schedule } = createSandbox();

  const debounced = [];
  const d = Schedule.debounce((value) => debounced.push(value), 25);
  d(1); d(2); d(3);
  assert.deepEqual(debounced, []);
  assert.equal(d.pending(), true);
  d.flush();
  assert.deepEqual(debounced, [3]);
  assert.equal(d.pending(), false);
  d.cancel();

  const throttled = [];
  const t = Schedule.throttle((value) => throttled.push(value), 25);
  t(1); t(2); t(3);
  assert.deepEqual(throttled, [1]);
  t.flush();
  assert.deepEqual(throttled, [1, 3]);
  t.cancel();

  const frames = [];
  const f = Schedule.frame((value) => frames.push(value));
  f(1); f(2);
  f.flush();
  assert.deepEqual(frames, [2]);
  assert.equal(f.pending(), false);
});

test("Simulate and Gestures helpers expose the controlled-testing surface", () => {
  const { Simulate, Gestures, ObserverHub, Delegate } = createSandbox();
  assert.equal(typeof Simulate.click, "function");
  assert.equal(typeof Simulate.doubleClick, "function");
  assert.equal(typeof Simulate.key, "function");
  assert.equal(typeof Simulate.tap, "function");
  assert.equal(typeof Gestures.outside, "function");
  assert.equal(typeof Gestures.longPress, "function");
  assert.equal(typeof Gestures.doubleTap, "function");
  assert.equal(typeof Gestures.hover, "function");
  assert.equal(typeof Gestures.idle, "function");
  assert.equal(typeof Gestures.mediaQuery, "function");
  assert.equal(typeof Delegate.control, "function");
  assert.equal(typeof Delegate.on, "function");
  assert.equal(typeof ObserverHub.resize.observe, "function");
  assert.equal(typeof ObserverHub.intersect.observe, "function");
  assert.equal(typeof ObserverHub.mutation.observe, "function");
});
