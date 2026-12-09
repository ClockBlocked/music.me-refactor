/**
 * core/color.js — Album colour extraction
 * ---------------------------------------------------------------------------
 * Samples cover artwork on a canvas and derives a three-colour scheme
 * (primary / secondary / accent) used to tint the player.
 */

class ColorExtractor {
  constructor(options = {}) {
    this.cache = new Map();

    this.defaultColors = {
      primary: "20 20 40",
      secondary: "28 32 52",
      accent: "220 38 38",
    };

    this.settings = {
      sampleRate: 10,
      skipThreshold: 30,
      whiteThreshold: 225,
      colorQuantize: 10,
      dominantColorCount: 3,
      ...options,
    };
  }

  /** Extract a colour scheme for `imageUrl` (cached per URL). */
  async extract(imageUrl) {
    if (!imageUrl) return { ...this.defaultColors };
    if (this.cache.has(imageUrl)) return this.cache.get(imageUrl);

    try {
      const img = await this.loadImage(imageUrl);
      const pixels = this.getPixels(img);
      const colors = this.dominantColors(pixels);
      this.cache.set(imageUrl, colors);
      return colors;
    } catch (err) {
      console.warn("[ColorExtractor] Extraction failed, using defaults.", err);
      return { ...this.defaultColors };
    }
  }

  /** Apply a scheme to the player's CSS custom properties. */
  applyPlayer(colors) {
    const root = document.documentElement;

    root.style.setProperty("--borderPrimary", colors.primary);
    root.style.setProperty("--textOthers", colors.secondary);
    root.style.setProperty("--playerAccent", colors.accent);
    root.style.setProperty(
      "--player-gradient",
      `linear-gradient(135deg, rgb(var(--player-primary)), rgb(var(--player-secondary)))`
    );
    root.style.setProperty("--player-glow", this.toRgba(colors.accent, 0.25));
    root.style.setProperty("--player-glow-strong", this.toRgba(colors.accent, 0.5));
    root.style.setProperty("--player-tint", this.mixBlack(colors.primary, 0.65));

    window.dispatchEvent(new CustomEvent(Events.THEME_CHANGED, { detail: { ...colors } }));
  }

  loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "Anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Image load error"));
      img.src = url;
    });
  }

  getPixels(img) {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const maxSize = 100;

    let { width, height } = img;
    if (width > height) {
      height = (height / width) * maxSize;
      width = maxSize;
    } else {
      width = (width / height) * maxSize;
      height = maxSize;
    }

    canvas.width = Math.max(1, Math.floor(width));
    canvas.height = Math.max(1, Math.floor(height));
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  }

  dominantColors(pixelData) {
    const colorMap = new Map();

    for (let i = 0; i < pixelData.length; i += this.settings.sampleRate * 4) {
      const r = pixelData[i];
      const g = pixelData[i + 1];
      const b = pixelData[i + 2];
      const a = pixelData[i + 3];

      if (a < 128) continue;

      const brightness = (r + g + b) / 3;
      if (
        brightness < this.settings.skipThreshold ||
        brightness > this.settings.whiteThreshold
      ) {
        continue;
      }

      const colorKey = `${Math.floor(r / this.settings.colorQuantize)},${Math.floor(
        g / this.settings.colorQuantize
      )},${Math.floor(b / this.settings.colorQuantize)}`;
      colorMap.set(colorKey, (colorMap.get(colorKey) || 0) + 1);
    }

    const sorted = [...colorMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, this.settings.dominantColorCount);

    const palette = sorted.map(([colorKey]) => {
      const [r, g, b] = colorKey
        .split(",")
        .map((part) => parseInt(part) * this.settings.colorQuantize);
      return { r, g, b };
    });

    return this.buildScheme(palette);
  }

  buildScheme(palette) {
    if (!palette.length) return { ...this.defaultColors };

    const hslPalette = palette.map((color) => this.rgbToHsl(color));

    const primaryHSL = {
      h: hslPalette[0].h,
      s: Math.min(hslPalette[0].s, 40),
      l: Math.max(hslPalette[0].l, 80),
    };

    const secondaryHSL = {
      h: hslPalette[0].h,
      s: Math.min(hslPalette[0].s, 30),
      l: Math.min(hslPalette[0].l, 70),
    };

    const vibrant = hslPalette.reduce((a, b) => (a.s > b.s ? a : b));
    const accentHSL = {
      h: vibrant.h,
      s: Math.min(vibrant.s + 20, 100),
      l: Math.round((45 + 55) / 2),
    };

    return {
      primary: this.hslToRgbString(primaryHSL),
      secondary: this.hslToRgbString(secondaryHSL),
      accent: this.hslToRgbString(accentHSL),
    };
  }

  hslToRgbString({ h, s, l }) {
    const rgb = this.hslToRgb(h, s, l);
    return `${rgb.r} ${rgb.g} ${rgb.b}`;
  }

  hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s /= 100;
    l /= 100;

    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;

    let r, g, b;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];

    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255),
    };
  }

  rgbToHsl({ r, g, b }) {
    r /= 255;
    g /= 255;
    b /= 255;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h, s;
    const l = (max + min) / 2;

    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

      switch (max) {
        case r:
          h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
          break;
        case g:
          h = ((b - r) / d + 2) / 6;
          break;
        case b:
          h = ((r - g) / d + 4) / 6;
          break;
      }
    } else {
      h = s = 0;
    }

    return {
      h: Math.round(h * 360),
      s: Math.round(s * 100),
      l: Math.round(l * 100),
    };
  }

  mixBlack(rgbString, ratio) {
    const [r, g, b] = rgbString.split(" ").map(Number);
    if (isNaN(r)) return rgbString;
    return `${Math.round(r * (1 - ratio))} ${Math.round(g * (1 - ratio))} ${Math.round(
      b * (1 - ratio)
    )}`;
  }

  toRgba(rgbString, alpha) {
    const [r, g, b] = rgbString.split(" ").map(Number);
    if (isNaN(r)) return `rgba(0,0,0,${alpha})`;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
}
