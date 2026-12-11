(function () {
  "use strict";

  const Files = {
    stripId3: (arrayBuffer) => {
      const bytes = new Uint8Array(arrayBuffer);
      const tagged =
        bytes.length >= 10 &&
        bytes[0] === 0x49 &&
        bytes[1] === 0x44 &&
        bytes[2] === 0x33;

      if (!tagged) return arrayBuffer;

      const size =
        ((bytes[6] & 0x7f) << 21) |
        ((bytes[7] & 0x7f) << 14) |
        ((bytes[8] & 0x7f) << 7) |
        (bytes[9] & 0x7f);

      return arrayBuffer.slice(10 + size);
    },

    sanitize: (value, fallback = "song") => {
      const text = String(value == null ? "" : value)
        .replace(/[\\/:*?"<>|]+/g, "")
        .replace(/\s+/g, " ")
        .trim();

      return text || fallback;
    },

    saveBlob: (blob, filename) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = filename;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();

      setTimeout(() => {
        URL.revokeObjectURL(url);
        link.remove();
      }, 400);
    },

    saveUrl: (url, filename) => {
      const link = document.createElement("a");

      link.href = url;
      link.download = filename;
      link.rel = "noopener";
      link.target = "_blank";
      document.body.appendChild(link);
      link.click();

      setTimeout(() => link.remove(), 400);
    },

    mime: (url) => {
      const path = String(url || "").split("?")[0].toLowerCase();

      if (path.endsWith(".png")) return "image/png";
      if (path.endsWith(".webp")) return "image/webp";
      if (path.endsWith(".gif")) return "image/gif";
      if (path.endsWith(".avif")) return "image/avif";

      return "image/jpeg";
    },
  };

  class ID3v2Writer {
    constructor() {
      this.frames = [];
    }

    bytes = {
      u32: (value) =>
        new Uint8Array([
          (value >>> 24) & 255,
          (value >>> 16) & 255,
          (value >>> 8) & 255,
          value & 255,
        ]),

      synch: (value) =>
        new Uint8Array([
          (value >>> 21) & 127,
          (value >>> 14) & 127,
          (value >>> 7) & 127,
          value & 127,
        ]),

      latin: (value) => {
        const text = String(value == null ? "" : value);
        const out = new Uint8Array(text.length);

        for (let index = 0; index < text.length; index++) {
          out[index] = text.charCodeAt(index) & 255;
        }

        return out;
      },

      utf16: (value) => {
        const text = String(value == null ? "" : value);
        const out = new Uint8Array(2 + text.length * 2);

        out[0] = 0xff;
        out[1] = 0xfe;

        for (let index = 0; index < text.length; index++) {
          const code = text.charCodeAt(index);
          out[2 + index * 2] = code & 255;
          out[3 + index * 2] = (code >>> 8) & 255;
        }

        return out;
      },

      cat: (chunks) => {
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const out = new Uint8Array(total);

        let offset = 0;
        for (const chunk of chunks) {
          out.set(chunk, offset);
          offset += chunk.length;
        }

        return out;
      },
    };

    frame = {
      write: (id, data) => {
        this.frames.push(
          this.bytes.cat([
            this.bytes.latin(id),
            this.bytes.u32(data.length),
            new Uint8Array([0, 0]),
            data,
          ])
        );
      },

      text: (id, value) => {
        const text = value == null ? "" : String(value).trim();
        if (!text) return this;

        this.frame.write(id, this.bytes.cat([new Uint8Array([0x01]), this.bytes.utf16(text)]));
        return this;
      },

      comment: (text, description = "", lang = "eng") => {
        const value = text == null ? "" : String(text);
        if (!value.trim()) return this;

        this.frame.write(
          "COMM",
          this.bytes.cat([
            new Uint8Array([0x01]),
            this.bytes.latin(lang).slice(0, 3),
            this.bytes.utf16(description),
            new Uint8Array([0x00, 0x00]),
            this.bytes.utf16(value),
          ])
        );

        return this;
      },

      picture: (bytes, mime = "image/jpeg", type = 0x03, description = "") => {
        if (!bytes || !bytes.length) return this;

        const mimeBytes = this.bytes.cat([this.bytes.latin(mime), new Uint8Array([0])]);
        const descBytes = this.bytes.cat([this.bytes.latin(description), new Uint8Array([0])]);

        this.frame.write(
          "APIC",
          this.bytes.cat([
            new Uint8Array([0x00]),
            mimeBytes,
            new Uint8Array([type]),
            descBytes,
            bytes,
          ])
        );

        return this;
      },
    };

    build() {
      const body = this.bytes.cat(this.frames);
      const header = this.bytes.cat([
        new Uint8Array([0x49, 0x44, 0x33]),
        new Uint8Array([0x03, 0x00]),
        new Uint8Array([0x00]),
        this.bytes.synch(body.length),
      ]);

      return this.bytes.cat([header, body]);
    }

    text(id, value) {
      return this.frame.text(id, value);
    }

    comment(text, description, lang) {
      return this.frame.comment(text, description, lang);
    }

    picture(bytes, mime, type, description) {
      return this.frame.picture(bytes, mime, type, description);
    }
  }

  const YOUTUBE_IFRAME_API = "https://www.youtube.com/iframe_api";

  class YouTubeService {
    constructor() {
      this.cache = new Map();
      this.player = null;
    }

    static keys = {
      api: () => Prefs.get("youtubeApiKey", "") || window.MYBEATS_YT_API_KEY || "",
    };

    status = {
      loading: null,
    };

    get available() {
      return !!YouTubeService.keys.api();
    }

    video = {
      search: async (query) => {
        const key = String(query || "").trim().toLowerCase();
        if (!key) return null;
        if (this.cache.has(key)) return this.cache.get(key);

        const apiKey = YouTubeService.keys.api();

        if (!apiKey) {
          throw new Error("YouTube API key not configured. Open Settings → YouTube.");
        }

        const url =
          "https://www.googleapis.com/youtube/v3/search" +
          `?part=snippet&type=video&maxResults=1&videoEmbeddable=true&safeSearch=none&q=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;

        const response = await fetch(url);
        if (!response.ok) throw new Error(`YouTube search failed (${response.status})`);

        const data = await response.json();
        const item = data.items && data.items[0];
        if (!item || !item.id || !item.id.videoId) return null;

        const thumbs = item.snippet.thumbnails || {};
        const result = {
          videoId: item.id.videoId,
          title: item.snippet.title,
          channel: item.snippet.channelTitle,
          thumbnail: (thumbs.high || thumbs.medium || thumbs.default || {}).url || "",
        };

        this.cache.set(key, result);
        return result;
      },

      find: (song) => {
        if (!song) return null;

        const parts = [song.title, song.artist, "official music video"].filter(Boolean);
        return this.video.search(parts.join(" "));
      },
    };

    api = {
      load: () => {
        if (window.YT && window.YT.Player) return Promise.resolve();
        if (this.status.loading) return this.status.loading;

        this.status.loading = new Promise((resolve, reject) => {
          const prior = window.onYouTubeIframeAPIReady;

          window.onYouTubeIframeAPIReady = () => {
            if (typeof prior === "function") {
              try {
                prior();
              } catch {}
            }

            resolve();
          };

          const script = document.createElement("script");

          script.src = YOUTUBE_IFRAME_API;
          script.async = true;
          script.onerror = () => reject(new Error("Failed to load YouTube IFrame API"));

          document.head.appendChild(script);
        });

        return this.status.loading;
      },

      create: async (hostEl, videoId, options = {}) => {
        await this.api.load();
        this.api.destroy();

        return new Promise((resolve) => {
          const player = new window.YT.Player(hostEl, {
            videoId,
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: options.autoplay ? 1 : 0,
              playsinline: 1,
              rel: 0,
              modestbranding: 1,
              iv_load_policy: 3,
              fs: 1,
            },
            events: {
              onReady: (event) => {
                try {
                  if (options.autoplay) event.target.playVideo();
                } catch {}

                resolve(event.target);
              },
              onError: () => resolve(null),
            },
          });

          this.player = player;
        });
      },

      destroy: () => {
        if (!this.player) return;

        try {
          this.player.destroy();
        } catch {}

        this.player = null;
      },
    };

    search(query) {
      return this.video.search(query);
    }

    findMusicVideo(song) {
      return this.video.find(song);
    }

    loadApi() {
      return this.api.load();
    }

    createPlayer(hostEl, videoId, options) {
      return this.api.create(hostEl, videoId, options);
    }

    destroyPlayer() {
      return this.api.destroy();
    }
  }

  class DownloadSheet {
    constructor(ui, options = {}) {
      this.ui = ui;
      this.song = options.song || null;
      this.playlist = options.playlist || null;
      this.onComplete = options.onComplete || null;
      this.el = null;
      this.metadata = null;
      this.busy = false;
    }

    data = {
      initial: (song) => ({
        title: song?.title || "",
        artist: song?.artist || song?._artistName || "",
        album: song?.album || song?._albumName || "",
        albumArtist: song?.artist || song?._artistName || "",
        genre: song?.genre || "",
        year: String(song?.year || new Date().getFullYear()),
        track: song?.track ? String(song.track) : "",
        disc: song?.disc ? String(song.disc) : "",
        composer: song?.composer || "",
        comment: "",
        coverUrl: song?.coverUrl || "",
      }),
    };

    view = {
      field: (label, key, value, required = false, type = "text") => `
        <label class="dsheet-field">
          <span class="dsheet-field-label">${label}${required ? " <em>*</em>" : ""}</span>
          <input class="dsheet-input" type="${type}" data-dsheet-field="${key}" value="${Utils.esc(value)}">
        </label>`,

      markup: () => {
        const metadata = this.metadata;
        const batchCount = this.playlist ? this.playlist.songs?.length || 0 : 0;

        return `
        <div class="dsheet-scrim" data-dsheet-close></div>
        <div class="dsheet-panel" role="dialog" aria-modal="true" aria-label="Download options">
          <div class="dsheet-handle" aria-hidden="true"><span></span></div>
          <header class="dsheet-header">
            <div class="dsheet-header-text">
              <h3 class="dsheet-title">${this.playlist ? `Download playlist - ${Utils.esc(this.playlist.name)}` : "Download song"}</h3>
              <p class="dsheet-sub">${
                this.playlist
                  ? `${batchCount} track${batchCount === 1 ? "" : "s"} - title/genre edits apply to each track, per-track number preserved.`
                  : "Edit the metadata below. The downloaded file will be tagged like an iTunes purchase."
              }</p>
            </div>
            <button type="button" class="dsheet-close" data-dsheet-close aria-label="Close">${Icons.general.close(20)}</button>
          </header>
          <div class="dsheet-body scroll-contain">
            <div class="dsheet-art">
              <div class="dsheet-art-frame">
                <img class="dsheet-art-img" data-dsheet-art src="${Utils.esc(metadata.coverUrl)}" alt="Cover art" onerror="this.style.opacity='0'">
              </div>
              <div class="dsheet-art-controls">
                <label class="dsheet-art-pick">
                  <input type="file" accept="image/*" data-dsheet-cover-file hidden>
                  <span>Upload artwork</span>
                </label>
                <input class="dsheet-input" type="url" data-dsheet-field="coverUrl" value="${Utils.esc(metadata.coverUrl)}" placeholder="...or paste an image URL">
              </div>
            </div>
            <div class="dsheet-grid">
              ${this.view.field("Title", "title", metadata.title, true)}
              ${this.view.field("Artist", "artist", metadata.artist, true)}
              ${this.view.field("Album", "album", metadata.album)}
              ${this.view.field("Album Artist", "albumArtist", metadata.albumArtist)}
              ${this.view.field("Genre", "genre", metadata.genre)}
              ${this.view.field("Year", "year", metadata.year, false, "number")}
              ${this.view.field("Track #", "track", metadata.track)}
              ${this.view.field("Disc #", "disc", metadata.disc)}
              ${this.view.field("Composer", "composer", metadata.composer)}
            </div>
            <label class="dsheet-field dsheet-field-wide">
              <span class="dsheet-field-label">Comment</span>
              <textarea class="dsheet-input dsheet-textarea" rows="2" data-dsheet-field="comment">${Utils.esc(metadata.comment)}</textarea>
            </label>
          </div>
          <footer class="dsheet-footer">
            <div class="dsheet-progress" data-dsheet-progress hidden>
              <div class="dsheet-progress-track"><span class="dsheet-progress-fill" data-dsheet-progress-fill></span></div>
              <span class="dsheet-progress-label" data-dsheet-progress-label>Preparing...</span>
            </div>
            <div class="dsheet-actions">
              <button type="button" class="dsheet-btn ghost" data-dsheet-close>Cancel</button>
              <button type="button" class="dsheet-btn primary" data-dsheet-confirm>
                ${Icons.general.checkBadge(16)} <span>Download${this.playlist ? ` (${batchCount})` : ""}</span>
              </button>
            </div>
          </footer>
        </div>`;
      },
    };

    lifecycle = {
      open: () => {
        this.metadata = this.data.initial(this.song);
        this.el = document.createElement("div");
        this.el.className = "dsheet-overlay";
        this.el.setAttribute("data-download-sheet", "");
        this.el.innerHTML = this.view.markup();
        document.body.appendChild(this.el);
        document.documentElement.classList.add("dsheet-lock");

        requestAnimationFrame(() => this.el.classList.add("is-open"));

        this.events.bind();
        setTimeout(
          () => this.el?.querySelector("[data-dsheet-field='title']")?.focus(),
          260
        );

        return this;
      },

      close: () => {
        if (!this.el || this.busy) return;

        const el = this.el;
        el.classList.remove("is-open");
        document.documentElement.classList.remove("dsheet-lock");
        document.removeEventListener("keydown", this.escHandler, true);
        setTimeout(() => el.remove(), 320);
        this.el = null;
      },
    };

    events = {
      bind: () => {
        const el = this.el;

        el.addEventListener("click", (event) => {
          if (event.target.closest("[data-dsheet-close]")) {
            event.preventDefault();
            this.lifecycle.close();
          }
        });

        el.querySelectorAll("[data-dsheet-field]").forEach((input) => {
          input.addEventListener("input", () => {
            this.metadata[input.dataset.dsheetField] = input.value;

            if (input.dataset.dsheetField !== "coverUrl") return;

            const art = el.querySelector("[data-dsheet-art]");

            if (art) {
              art.src = input.value;
              art.style.opacity = "1";
            }
          });
        });

        el.querySelector("[data-dsheet-cover-file]")?.addEventListener("change", (event) => {
          const file = event.target.files?.[0];
          if (!file) return;

          const reader = new FileReader();

          reader.onload = () => {
            const dataUrl = String(reader.result || "");
            this.metadata.coverUrl = dataUrl;

            const urlInput = el.querySelector("[data-dsheet-field='coverUrl']");
            if (urlInput) urlInput.value = dataUrl;

            const art = el.querySelector("[data-dsheet-art]");

            if (art) {
              art.src = dataUrl;
              art.style.opacity = "1";
            }
          };

          reader.readAsDataURL(file);
        });

        el.querySelector("[data-dsheet-confirm]")?.addEventListener("click", () =>
          this.download.run()
        );

        this.escHandler = (event) => {
          if (event.key !== "Escape") return;

          event.stopPropagation();
          this.lifecycle.close();
        };

        document.addEventListener("keydown", this.escHandler, true);
      },
    };

    download = {
      progress: (percent, label) => {
        const wrap = this.el?.querySelector("[data-dsheet-progress]");
        const fill = this.el?.querySelector("[data-dsheet-progress-fill]");
        const text = this.el?.querySelector("[data-dsheet-progress-label]");

        if (wrap) wrap.hidden = false;
        if (fill) fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
        if (text && label) text.textContent = label;
      },

      run: async () => {
        if (this.busy) return;

        const metadata = this.metadata;

        if (!metadata.title.trim() || !metadata.artist.trim()) {
          this.ui.state.showToast?.("Title and Artist are required", "warning");
          return;
        }

        this.busy = true;
        const button = this.el.querySelector("[data-dsheet-confirm]");
        if (button) button.disabled = true;

        try {
          if (this.playlist) {
            const songs = this.playlist.songs
              .map((id) => this.ui.state.getSongById(id))
              .filter(Boolean);

            for (let index = 0; index < songs.length; index++) {
              const total = songs.length;
              this.download.progress((index / total) * 100, `Downloading ${index + 1} / ${total}`);

              await DownloadManager.downloadOne(
                songs[index],
                { ...metadata, title: songs[index].title || metadata.title, track: String(index + 1) },
                {
                  onProgress: (percent) =>
                    this.download.progress(
                      ((index + percent / 100) / total) * 100,
                      `Downloading ${index + 1} / ${total}`
                    ),
                }
              );
            }

            this.download.progress(100, "Done");
            this.ui.state.showToast?.(
              `Downloaded ${songs.length} track${songs.length === 1 ? "" : "s"}`,
              "success"
            );
          } else {
            this.download.progress(2, "Fetching audio...");
            await DownloadManager.downloadOne(this.song, metadata, {
              onProgress: (percent) => this.download.progress(percent * 0.9, "Fetching audio..."),
            });
            this.download.progress(100, "Done");
            this.ui.state.showToast?.("Download ready", "success");
          }

          this.onComplete?.();
          this.busy = false;
          if (button) button.disabled = false;
          this.lifecycle.close();
        } catch (error) {
          console.error("[DownloadSheet] failed:", error);
          this.busy = false;
          if (button) button.disabled = false;

          this.download.progress(0, error?.message || "Download failed");
          this.ui.state.showToast?.(error?.message || "Download failed", "error");
        }
      },
    };

    open() {
      return this.lifecycle.open();
    }

    close() {
      return this.lifecycle.close();
    }

    render() {
      return this.view.markup();
    }

    bindEvents() {
      return this.events.bind();
    }

    setProgress(percent, label) {
      return this.download.progress(percent, label);
    }

    handleDownload() {
      return this.download.run();
    }
  }

  class DownloadManager {
    static sheet = {
      open: (song, options = {}) => {
        if (!song) return;

        new DownloadSheet(window.uiManager, { song, ...options }).open();
      },

      openPlaylist: (playlist) => {
        if (!playlist) return;

        new DownloadSheet(window.uiManager, { playlist }).open();
      },
    };

    static audio = {
      url: (song) => {
        const base = Config.AUDIO_CDN_BASE;
        if (!base || !song?.id) return song?.downloadPath || "";

        return `${base}/${song.id}.mp3`;
      },

      cover: async (metadata) => {
        const url = metadata?.coverUrl;
        if (!url) return null;

        try {
          const response = await fetch(url, { mode: "cors", credentials: "omit" });
          if (!response.ok) return null;

          const bytes = new Uint8Array(await response.arrayBuffer());
          const mime = response.headers.get("content-type") || Files.mime(url);

          return { bytes, mime };
        } catch (error) {
          console.warn("[Download] Cover fetch failed:", error);
          return null;
        }
      },

      filename: (metadata) => {
        const artist = Files.sanitize(metadata.artist, "Unknown Artist");
        const title = Files.sanitize(metadata.title, "Untitled");
        const track = Files.sanitize(metadata.track, "");
        const prefix = track ? `${track.padStart(2, "0")} ` : "";

        return `${artist} - ${prefix}${title}.mp3`.replace(/\s+/g, " ").trim();
      },
    };

    static download = {
      one: async (song, metadata, options = {}) => {
        const onProgress = options.onProgress || (() => {});
        const audioUrl = DownloadManager.audio.url(song);

        if (!audioUrl) throw new Error("Audio source not found");

        let raw;
        onProgress(4);

        try {
          const response = await fetch(audioUrl, { mode: "cors", credentials: "omit" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);

          raw = await response.arrayBuffer();
        } catch (error) {
          console.warn("[Download] Tagged download failed, falling back to direct link:", error);
          Files.saveUrl(audioUrl, DownloadManager.audio.filename(metadata));
          throw new Error("Server blocked cross-origin access - downloaded raw file instead of tagged.");
        }

        onProgress(55);

        const audioBuffer = Files.stripId3(raw);
        const writer = new ID3v2Writer();

        writer
          .text("TIT2", metadata.title)
          .text("TPE1", metadata.artist)
          .text("TPE2", metadata.albumArtist || metadata.artist)
          .text("TALB", metadata.album)
          .text("TYER", metadata.year)
          .text("TCON", metadata.genre)
          .text("TRCK", metadata.track)
          .text("TPOS", metadata.disc)
          .text("TCOM", metadata.composer)
          .text("TENC", "MyBeats")
          .text("TSSE", "MyBeats")
          .comment(metadata.comment || "");

        onProgress(70);

        const cover = await DownloadManager.audio.cover(metadata);
        if (cover) writer.picture(cover.bytes, cover.mime, 0x03, "");

        onProgress(85);

        const tag = writer.build();
        const out = new Uint8Array(tag.length + audioBuffer.byteLength);

        out.set(tag, 0);
        out.set(new Uint8Array(audioBuffer), tag.length);

        Files.saveBlob(
          new Blob([out], { type: "audio/mpeg" }),
          DownloadManager.audio.filename(metadata)
        );

        onProgress(100);
      },
    };

    static openSheet(song, options) {
      return DownloadManager.sheet.open(song, options);
    }

    static openPlaylistSheet(playlist) {
      return DownloadManager.sheet.openPlaylist(playlist);
    }

    static downloadOne(song, metadata, options) {
      return DownloadManager.download.one(song, metadata, options);
    }

    static audioUrl(song) {
      return DownloadManager.audio.url(song);
    }

    static coverBytes(metadata) {
      return DownloadManager.audio.cover(metadata);
    }

    static makeFilename(metadata) {
      return DownloadManager.audio.filename(metadata);
    }
  }

  class VideoController {
    static icons = {
      video: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="3"/><polygon points="10,9 16,12 10,15" fill="currentColor" stroke="none"/><path d="M16 10l5-3v10l-5-3"/></svg>`,
    };

    constructor(ui) {
      this.ui = ui;
      this.service = new YouTubeService();
      this.player = null;
      this.activeVideoId = null;
      this.busy = false;
    }

    get isActive() {
      return !!this.ui.state.isVideoOpen;
    }

    video = {
      open: async (song) => {
        if (!song || this.busy) return;

        const wrapper = DOM.id(ElementIds.ALBUM_WRAPPER);
        if (!wrapper) return;

        this.busy = true;
        wrapper.classList.add("video-mode", "is-loading");
        wrapper.innerHTML = `<div class="video-loading"><div class="spnr-circle"></div><span>Finding music video...</span></div>`;

        let result = null;
        let error = null;

        try {
          result = await this.service.findMusicVideo(song);
        } catch (failure) {
          error = failure;
        }

        if (!result) {
          wrapper.classList.remove("is-loading");
          wrapper.innerHTML = this.view.error(error);

          wrapper
            .querySelector("[data-video-retry]")
            ?.addEventListener("click", () => {
              this.busy = false;
              this.video.open(song);
            });

          wrapper
            .querySelector("[data-video-close]")
            ?.addEventListener("click", () => {
              this.busy = false;
              this.view.restore();
              this.view.drawer();
            });

          this.busy = false;
          return;
        }

        this.activeVideoId = result.videoId;
        this.ui.state.isVideoOpen = true;
        this.ui.state.videoInfo = {
          videoId: result.videoId,
          title: result.title,
          channel: result.channel,
        };
        this.view.drawer();

        if (this.ui.state.isPlaying) this.ui.audioPlayer.togglePlay();

        wrapper.classList.remove("is-loading");
        wrapper.innerHTML = `<div class="yt-player-host" id="yt-player-host"></div>`;

        const host = wrapper.querySelector("#yt-player-host");
        this.player = await this.service.createPlayer(host, result.videoId, { autoplay: true });
        this.busy = false;
      },

      close: ({ resumeAudio = true } = {}) => {
        this.service.destroyPlayer();
        this.player = null;
        this.activeVideoId = null;
        this.ui.state.isVideoOpen = false;
        this.ui.state.videoInfo = null;
        this.busy = false;

        this.view.restore();
        this.view.drawer();

        if (resumeAudio && this.ui.state.currentSong && !this.ui.state.isPlaying) {
          this.ui.audioPlayer.togglePlay();
        }
      },
    };

    view = {
      error: (error) => {
        const message = error ? Utils.esc(error.message) : "No matching video found.";

        return `
          <div class="video-error">
            <p class="video-error-title">Video unavailable</p>
            <p class="video-error-msg">${message}</p>
            <p class="video-error-hint">Add a YouTube Data API key in Settings → YouTube to enable video search.</p>
            <div class="video-error-actions">
              <button type="button" class="dsheet-btn ghost" data-video-retry>Try again</button>
              <button type="button" class="dsheet-btn ghost" data-video-close>Back to artwork</button>
            </div>
          </div>`;
      },

      restore: () => {
        const wrapper = DOM.id(ElementIds.ALBUM_WRAPPER);
        if (!wrapper) return;

        const song = this.ui.state.currentSong;
        wrapper.classList.remove("video-mode", "is-loading");

        if (!song) {
          wrapper.innerHTML = "";
          return;
        }

        wrapper.innerHTML = `<img src="${Utils.esc(song.coverUrl)}" alt="${Utils.esc(song.title)}" class="album-art">`;
      },

      drawer: () => {
        const button = DOM.id(ElementIds.VIDEO_BUTTON);

        if (button) {
          const active = this.isActive;
          button.classList.toggle(StateClasses.ACTIVE, active);
          button.setAttribute("title", active ? "Listen to Audio" : "Watch Video");
          button.setAttribute("aria-label", active ? "Listen to Audio" : "Watch Video");
          button.innerHTML = active ? Icons.player.play(18) : VideoController.icons.video;
        }

        const wrapper = DOM.id(ElementIds.ALBUM_WRAPPER);
        if (wrapper) wrapper.classList.toggle("video-mode", this.isActive);
      },
    };

    toggle(song) {
      if (this.isActive) return this.video.close();

      return this.video.open(song || this.ui.state.currentSong);
    }

    open(song) {
      return this.video.open(song);
    }

    close(options) {
      return this.video.close(options);
    }

    onSongChange() {
      if (this.isActive) this.video.close({ resumeAudio: false });
      else this.view.drawer();
    }

    updateDrawerUI() {
      return this.view.drawer();
    }

    restoreArtwork() {
      return this.view.restore();
    }
  }

  const Setup = {
    controller: () => {
      const ui = window.uiManager;
      if (!ui) return null;

      if (!ui.videoController) ui.videoController = new VideoController(ui);

      return ui;
    },

    delegates: () => {
      if (document.mbDownloadDelegated) return;

      document.mbDownloadDelegated = true;

      document.addEventListener(
        "click",
        (event) => {
          const songButton = event.target.closest('[data-action="download-song"]');

          if (songButton) {
            event.preventDefault();
            event.stopPropagation();

            const song = window.uiManager?.state?.getSongById(songButton.dataset.songId);

            if (!song) {
              window.uiManager?.state?.showToast?.("Song not found", "error");
              return;
            }

            Setup.controller();
            DownloadManager.openSheet(song);
            return;
          }

          const playlistButton = event.target.closest('[data-action="download-playlist"]');
          if (!playlistButton) return;

          event.preventDefault();
          event.stopPropagation();

          const state = window.uiManager?.state;
          const playlist =
            state?.playlists?.find((item) => item.name === state.selectedPlaylistName) ||
            state?.playlists?.find((item) => String(item.id) === String(state.selectedPlaylistId));

          if (!playlist) {
            state?.showToast?.("Playlist not found", "error");
            return;
          }

          Setup.controller();
          DownloadManager.openPlaylistSheet(playlist);
        },
        true
      );
    },
  };

  Setup.delegates();
  Setup.controller();

  const poll = setInterval(() => {
    if (!window.uiManager) return;

    Setup.controller();
    clearInterval(poll);
  }, 250);

  window.addEventListener("load", Setup.controller);

  window.MyBeats = window.MyBeats || {};
  window.MyBeats.Downloads = {
    ID3v2Writer,
    YouTubeService,
    DownloadSheet,
    DownloadManager,
    VideoController,
    install: Setup.controller,
  };
})();
