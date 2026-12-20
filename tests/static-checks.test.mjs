/**
 * Repository guards for the event-system refactor (dependency-free).
 * Verifies the canonical architecture wiring, migrated selectors/events,
 * absence of legacy implementations and JavaScript syntax for every app JS file.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8");

function walk(relativeDir, extensions) {
  const base = path.join(ROOT, relativeDir);
  if (!fs.existsSync(base)) return [];
  const out = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (extensions.some((ext) => entry.name.endsWith(ext))) {
        out.push(path.relative(ROOT, full).split(path.sep).join("/"));
      }
    }
  };
  visit(base);
  return out.sort();
}

const appJs = [
  ...walk("source", [".js"]),
  "pwa.js",
  "serviceWorker.js",
];
const appCss = walk("stylings", [".css"]);

test("dead implementations and third-party DOM library are removed", () => {
  for (const file of ["source/layouts.js", "test.dev.boot.js", "source/jQuery.js"]) {
    assert.equal(fs.existsSync(path.join(ROOT, file)), false, `${file} should be deleted`);
  }
  const index = read("index.html");
  assert.ok(!/source\/jQuery\.js/.test(index));
  assert.ok(!/layouts\.js/.test(index));
});

test("index.html loads the event core and downloads module in order", () => {
  const index = read("index.html");
  const scripts = [...index.matchAll(/<script(?:\s+[^>]*)?\s+src="([^"]+)"/g)].map((match) => match[1]);
  const mapAt = scripts.indexOf("./source/map.js");
  const eventsAt = scripts.indexOf("./source/core/events.js");
  const builderAt = scripts.indexOf("./source/builder.js");
  const downloadsAt = scripts.indexOf("./source/downloads.js");
  const bootAt = scripts.indexOf("./source/shell.js");
  assert.ok(mapAt >= 0 && eventsAt === mapAt + 1, "core/events.js must follow map.js");
  assert.ok(builderAt > eventsAt && downloadsAt === builderAt + 1, "downloads.js must follow builder.js");
  assert.ok(bootAt > downloadsAt, "shell.js must load after downloads.js");
  assert.ok(index.includes("./source/boot.js"), "bootstrap loads boot.js dynamically");
  assert.ok(!scripts.some((src) => src.includes("jQuery")), "no jQuery script tag");

  for (const src of scripts) {
    if (/^(https?:)?\/\//.test(src)) continue;
    const relative = src.replace(/^\.\//, "").split("?")[0];
    assert.ok(fs.existsSync(path.join(ROOT, relative)), `missing script ${src}`);
  }
  for (const match of index.matchAll(/<link[^>]+href="(\.\/[^"]+\.(?:css|png|ttf|ico))"/g)) {
    const relative = match[1].replace(/^\.\//, "").split("?")[0];
    if (relative.startsWith("dev/")) continue;
    assert.ok(fs.existsSync(path.join(ROOT, relative)), `missing linked asset ${relative}`);
  }
});

test("no obsolete event names, selectors, aliases or inline handlers remain", () => {
  const htmlJs = ["index.html", "pwa.js", ...walk("source", [".js"])];
  const forbidden = [
    /mybeats:/,
    /data-fav-song/,
    /data-artist-heart/,
    /data-heart-playlist/,
    /data-more-song/,
    /data-more-album/,
    /data-playlist-more/,
    /heartOLD/,
    /\bsrItem\b/,
    /attachContentEvents/,
    /attachHeartEvents/,
    /setupHeartButton/,
    /\bAppListeners\b/,
    /\bpagesActions\b/,
    /\bsaveDrawer\b/,
    /toggleFavAndReRender/,
    /refreshFavoritesContent/,
    /refreshArtistContent/,
    /softUpdateDrawer/,
    /updateProgressOnly/,
    /\bFAVORITES_CHANGED\b/,
    /\bPAGE_CHANGED\b/,
    /\bTHEME_CHANGED\b/,
    /\bLIBRARY_CHANGED\b/,
    /\bALBUM_SWAPPED\b/,
    /\bwindow\.(createNewPlaylist|toggleFavAndReRender|pagesActions)\b/,
  ];
  for (const file of htmlJs) {
    const source = read(file);
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(source), `${file} matches forbidden pattern ${pattern}`);
    }
  }
  for (const file of htmlJs.concat(appCss)) {
    const source = read(file);
    const inline = /\son(?:click|error|load|change|input|keydown|keyup|mousedown|submit)\s*=/.exec(source);
    assert.equal(inline, null, `${file} contains inline handler attribute: ${inline?.[0]}`);
  }
});

test("application modules use scoped timers and the central event infrastructure", () => {
  const sourceJs = walk("source", [".js"]).filter((file) => file !== "source/core/events.js");
  for (const file of sourceJs) {
    const source = read(file);
    assert.ok(!/\bsetInterval\s*\(/.test(source), `${file} uses setInterval directly`);
    assert.ok(!/window\.addEventListener\s*\(/.test(source), `${file} registers a global window listener`);
    assert.ok(!/document\.addEventListener\s*\(/.test(source), `${file} registers an unowned document listener`);
    assert.ok(!/new\s+MutationObserver\s*\(/.test(source), `${file} creates a private MutationObserver`);
    assert.ok(!/new\s+IntersectionObserver\s*\(/.test(source), `${file} creates a private IntersectionObserver`);
    assert.ok(!/new\s+ResizeObserver\s*\(/.test(source), `${file} creates a private ResizeObserver`);
  }
  const events = read("source/core/events.js");
  for (const marker of [
    "class EventManager extends EventTarget",
    "  on(type, handler, options = {})",
    "  off(type, handler)",
    "  once(type, handler, options = {})",
    "  emit(type, detail, options = {})",
    "class Scope",
    "class Diagnostics",
    "const Actions =",
    "const Delegate =",
    "const ObserverHub =",
    "const Gestures =",
    "class CrossTab",
    "const Simulate =",
    "const AppEvents = new EventManager()",
  ]) {
    assert.ok(events.includes(marker), `events.js missing ${marker}`);
  }
});

test("song rows preserve dblclick playback and never play on single click", () => {
  const builder = read("source/builder.js");
  const clickStart = builder.indexOf("  onClick(event) {");
  const clickEnd = builder.indexOf("  onDoubleClick(event) {", clickStart);
  assert.ok(clickStart > 0 && clickEnd > clickStart);
  const clickBody = builder.slice(clickStart, clickEnd);
  assert.ok(clickBody.includes("this.selectRow(row)"), "single click selects the row");
  assert.ok(!clickBody.includes("playRow("), "single click must not play the row");
  assert.ok(clickBody.includes("Actions.trigger(action"), "controls dispatch through Actions");
  assert.ok(builder.includes('this.playRow(row, "dblclick")'), "native dblclick plays the row");
  assert.ok(builder.includes('this.playRow(row, "doubletap")'), "touch double-tap plays the row");
  assert.ok(builder.includes("Gestures.doubleTap(this.scope, this.main"), "double-tap is scoped");
  assert.ok(builder.includes("Gestures.longPress(this.scope, this.main"), "long-press is scoped");
  assert.ok(builder.includes("ObserverHub.intersect.observe(this.scope, img"), "lazy images share IntersectionObserver hub");
  assert.ok(builder.includes('selector: "[data-song-row][data-song-id]"'), "row selector is stable");
  assert.ok(!/document\.body/.test(builder.slice(builder.indexOf("observeImage("), builder.indexOf("class OfflineCache"))), "image observation never scans body");
  const player = read("source/player.js");
  assert.ok(player.includes("Events.SONG_BEFORE_CHANGE"), "song changes are cancelable");
  assert.ok(player.includes("this.playQueueIndex(index)"), "queue rows play on double click / tap / Enter");
  assert.ok(player.includes("togglePlayback?.()"), "player actions use VideoController.togglePlayback");
});

test("custom events stay centralized and cancelable/sticky contracts remain wired", () => {
  const navigator = read("source/navigator.js");
  assert.ok(navigator.includes("Events.PAGE_BEFORE_CHANGE"), "navigation intent is cancelable");
  const builder = read("source/builder.js");
  assert.ok(builder.includes("AppEvents.emit(Events.PAGE_CHANGE"), "pagechange is emitted after navigation");
  const artist = read("source/navigator/routes/artist.js");
  assert.ok(artist.includes("AppEvents.emit(Events.ALBUM_CHANGE"), "albumchange is emitted by album swap");
  const artistRoute = read("source/navigator/routes/artist.js");
  assert.ok(artistRoute.includes("ALBUM_CHANGE"));
  const prefs = read("source/core/prefs.js");
  assert.ok(prefs.includes("Events.THEME_CHANGE"), "themechange is emitted");
  const boot = read("source/boot.js");
  assert.ok(boot.includes("Events.LIBRARY_READY"), "libraryready is emitted");
  assert.ok(boot.includes("MyBeats?.Downloads?.install?.(window.uiManager)"), "downloads install after UI creation");
  const pwa = read("pwa.js");
  assert.ok(pwa.includes("Events.SONG_CHANGE"), "widgets react to songchange");
  assert.ok(pwa.includes("Events.PLAYBACK_STATE"), "widgets react to playbackstate");
  assert.ok(pwa.includes("Events.PWA_READY"), "service worker readiness uses the app event bus");
  assert.ok(!pwa.includes("mybeats:trackchange"));
  const downloads = read("source/downloads.js");
  assert.ok(downloads.includes("function install(ui)"), "downloads exposes install(ui)");
  assert.ok(downloads.includes("togglePlayback(song)"), "video controller exposes togglePlayback");
  assert.ok(downloads.includes("Actions.register(downloadScope"), "download actions are registered centrally");
  assert.ok(!downloads.includes("setInterval"), "downloads does not poll");
});

test("heart markup and styles use the unified data-heart-type contract", () => {
  for (const file of ["stylings/base/setup.css", "stylings/pages/favorites.css"]) {
    const css = read(file);
    assert.ok(css.includes("[data-heart-type]"), `${file} styles unified hearts`);
    assert.ok(!/data-fav-song|data-artist-heart|data-heart-playlist/.test(css), `${file} keeps legacy heart selectors`);
  }
  const builder = read("source/builder.js");
  assert.ok(builder.includes('data-heart-type="song"'));
  assert.ok(builder.includes('data-heart-type="artist"'));
  assert.ok(builder.includes('data-heart-type="album"'));
  const interactions = read("source/interactions.js");
  assert.ok(interactions.includes("[data-heart-type][data-heart-id]"));
  assert.ok(interactions.includes("show() {"));
  assert.ok(interactions.includes("if (!this.el) this.el = this.render();"), "tooltips render before showing");
});

test("service worker precache matches the new module graph", () => {
  const sw = read("serviceWorker.js");
  for (const asset of [
    "source/core/events.js",
    "source/downloads.js",
    "stylings/overlays/searches.css",
    "stylings/overlays/search.css",
  ]) {
    assert.ok(sw.includes(asset), `serviceWorker precache missing ${asset}`);
  }
  for (const asset of ["source/jQuery.js", "source/layouts.js"]) {
    assert.ok(!sw.includes(asset), `serviceWorker still precaches ${asset}`);
  }
});

test("search overlay styles are loaded and render the current result markup", () => {
  const index = read("index.html");
  assert.ok(index.includes('./stylings/overlays/searches.css'));
  assert.ok(index.includes('./stylings/overlays/search.css'));
  const searchCss = read("stylings/overlays/search.css");
  for (const selector of [".srResults", ".srHero", ".srRow", ".srCard", ".srFoot"]) {
    assert.ok(searchCss.includes(selector), `search.css missing ${selector}`);
  }
  const searchesCss = read("stylings/overlays/searches.css");
  assert.ok(!/\bsrItem\b/.test(searchesCss), "searches.css keeps legacy .srItem rules");
  const builder = read("source/builder.js");
  assert.ok(builder.includes('data-action="song-menu"'), "search rows use delegated controls");
  assert.ok(builder.includes('data-heart-type="song"'), "search rows use unified hearts");
});

test("every application JavaScript file passes node --check", () => {
  assert.ok(appJs.length > 20, "expected all application scripts");
  for (const file of appJs) {
    const result = spawnSync(process.execPath, ["--check", path.join(ROOT, file)], { encoding: "utf8" });
    assert.equal(result.status, 0, `${file} failed syntax check:\n${result.stderr}`);
  }
});
