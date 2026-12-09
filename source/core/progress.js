/**
 * core/progress.js — Top progress bar
 * ---------------------------------------------------------------------------
 * A dependency-free port of NProgress used while pages and fragments load.
 */

class NProgress {
  static settings = {
    minimum: 0.08,
    easing: "ease",
    positionUsing: "",
    speed: 200,
    trickle: true,
    trickleRate: 0.02,
    trickleSpeed: 800,
    showSpinner: true,
    barSelector: '[role="bar"]',
    spinnerSelector: '[role="spinner"]',
    parent: "body",
    template:
      '<div class="bar" role="bar"><div class="peg"></div></div><div class="spinner" role="spinner"><div class="spinner-icon"></div></div>',
  };

  static status = null;
  static pending = [];
  static initial = 0;
  static current = 0;

  static configure(options) {
    for (const key in options) {
      if (options[key] !== undefined && this.settings.hasOwnProperty(key)) {
        this.settings[key] = options[key];
      }
    }
    return this;
  }

  static set(n) {
    const started = this.isStarted();
    n = this.clamp(n, this.settings.minimum, 1);
    this.status = n === 1 ? null : n;

    const progress = this.render(!started);
    const bar = progress.querySelector(this.settings.barSelector);
    const speed = this.settings.speed;
    const ease = this.settings.easing;

    // Force layout so the initial transform is applied before animation.
    progress.offsetWidth;

    this.queue(
      function (next) {
        if (this.settings.positionUsing === "") {
          this.settings.positionUsing = this.getPositioningCSS();
        }
        this.css(bar, this.barPositionCSS(n, speed, ease));

        if (n === 1) {
          this.css(progress, { transition: "none", opacity: 1 });
          progress.offsetWidth;
          setTimeout(() => {
            this.css(progress, { transition: "all " + speed + "ms linear", opacity: 0 });
            setTimeout(() => {
              this.remove();
              next();
            }, speed);
          }, speed);
        } else {
          setTimeout(next, speed);
        }
      }.bind(this)
    );

    return this;
  }

  static isStarted() {
    return typeof this.status === "number";
  }

  static start() {
    if (!this.status) this.set(0);

    const work = () => {
      setTimeout(() => {
        if (!this.status) return;
        this.trickle();
        work();
      }, this.settings.trickleSpeed);
    };

    if (this.settings.trickle) work();
    return this;
  }

  static done(force) {
    if (!force && !this.status) return this;
    return this.inc(0.3 + 0.5 * Math.random()).set(1);
  }

  static inc(amount) {
    let n = this.status;
    if (!n) return this.start();

    if (typeof amount !== "number") {
      amount = (1 - n) * this.clamp(Math.random() * n, 0.1, 0.95);
    }

    n = this.clamp(n + amount, 0, 0.994);
    return this.set(n);
  }

  static trickle() {
    return this.inc(Math.random() * this.settings.trickleRate);
  }

  static promise(promise) {
    if (!promise || promise.state() === "resolved") return this;

    if (this.current === 0) this.start();
    this.initial++;
    this.current++;

    promise.always(() => {
      this.current--;
      if (this.current === 0) {
        this.initial = 0;
        this.done();
      } else {
        this.set((this.initial - this.current) / this.initial);
      }
    });

    return this;
  }

  static render(fromStart) {
    if (this.isRendered()) return document.getElementById(ElementIds.NPROGRESS);

    this.addClass(document.documentElement, "nprogress-busy");

    const progress = document.createElement("div");
    progress.id = ElementIds.NPROGRESS;
    progress.innerHTML = this.settings.template;

    const bar = progress.querySelector(this.settings.barSelector);
    const percentage = fromStart ? "-100" : this.toBarPerc(this.status || 0);
    const parent = document.querySelector(this.settings.parent);

    this.css(bar, {
      transition: "all 0 linear",
      transform: "translate3d(" + percentage + "%,0,0)",
    });

    if (!this.settings.showSpinner) {
      const spinner = progress.querySelector(this.settings.spinnerSelector);
      if (spinner) this.removeElement(spinner);
    }

    if (parent != document.body) {
      this.addClass(parent, "nprogress-custom-parent");
    }

    parent.appendChild(progress);
    return progress;
  }

  static remove() {
    this.removeClass(document.documentElement, "nprogress-busy");
    this.removeClass(document.querySelector(this.settings.parent), "nprogress-custom-parent");

    const progress = document.getElementById(ElementIds.NPROGRESS);
    if (progress) this.removeElement(progress);
  }

  static isRendered() {
    return !!document.getElementById(ElementIds.NPROGRESS);
  }

  static getPositioningCSS() {
    const bodyStyle = document.body.style;
    const vendorPrefix =
      "WebkitTransform" in bodyStyle
        ? "Webkit"
        : "MozTransform" in bodyStyle
          ? "Moz"
          : "msTransform" in bodyStyle
            ? "ms"
            : "OTransform" in bodyStyle
              ? "O"
              : "";

    if (vendorPrefix + "Perspective" in bodyStyle) return "translate3d";
    if (vendorPrefix + "Transform" in bodyStyle) return "translate";
    return "margin";
  }

  static clamp(n, min, max) {
    return n < min ? min : n > max ? max : n;
  }

  static toBarPerc(n) {
    return (-1 + n) * 100;
  }

  static barPositionCSS(n, speed, ease) {
    let barCSS;

    if (this.settings.positionUsing === "translate3d") {
      barCSS = { transform: "translate3d(" + this.toBarPerc(n) + "%,0,0)" };
    } else if (this.settings.positionUsing === "translate") {
      barCSS = { transform: "translate(" + this.toBarPerc(n) + "%,0)" };
    } else {
      barCSS = { "margin-left": this.toBarPerc(n) + "%" };
    }

    barCSS.transition = "all " + speed + "ms " + ease;
    return barCSS;
  }

  static queue(fn) {
    const next = () => {
      const current = this.pending.shift();
      if (current) current(next);
    };

    this.pending.push(fn);
    if (this.pending.length === 1) next();
  }

  static css(element, properties) {
    const cssPrefixes = ["Webkit", "O", "Moz", "ms"];
    const cssProps = {};

    const camelCase = (string) =>
      string.replace(/^-ms-/, "ms-").replace(/-([\da-z])/gi, (match, letter) =>
        letter.toUpperCase()
      );

    const getVendorProp = (name) => {
      const style = document.body.style;
      if (name in style) return name;

      let i = cssPrefixes.length;
      const capName = name.charAt(0).toUpperCase() + name.slice(1);
      let vendorName;

      while (i--) {
        vendorName = cssPrefixes[i] + capName;
        if (vendorName in style) return vendorName;
      }

      return name;
    };

    const getStyleProp = (name) => {
      name = camelCase(name);
      return cssProps[name] || (cssProps[name] = getVendorProp(name));
    };

    const applyCss = (element, prop, value) => {
      prop = getStyleProp(prop);
      element.style[prop] = value;
    };

    if (arguments.length === 2) {
      for (const prop in properties) {
        const value = properties[prop];
        if (value !== undefined && properties.hasOwnProperty(prop)) {
          applyCss(element, prop, value);
        }
      }
    } else {
      applyCss(element, arguments[1], arguments[2]);
    }
  }

  static hasClass(element, name) {
    const list = typeof element === "string" ? element : this.classList(element);
    return list.indexOf(" " + name + " ") >= 0;
  }

  static addClass(element, name) {
    const oldList = this.classList(element);
    const newList = oldList + name;
    if (this.hasClass(oldList, name)) return;
    element.className = newList.substring(1);
  }

  static removeClass(element, name) {
    const oldList = this.classList(element);
    const newList = oldList.replace(" " + name + " ", " ");
    element.className = newList.substring(1, newList.length - 1);
  }

  static classList(element) {
    return (" " + (element.className || "") + " ").replace(/\s+/gi, " ");
  }

  static removeElement(element) {
    if (element && element.parentNode) element.parentNode.removeChild(element);
  }
}
