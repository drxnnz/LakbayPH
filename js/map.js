// @ts-check
/**
 * Canvas map: one Path2D per province, single-pass paint.
 * Label methods are no-ops - names live in the prompt/info text, not the map.
 */

const MAX_ZOOM = 40;

/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** @typedef {{ name: string, lng: number, lat: number }} LabelItem */
/** @typedef {{ at: number, x: number, y: number }} Tap */

/** @param {any} geometry @param {(lng: number, lat: number) => void} cb */
function eachCoord(geometry, cb) {
  if (!geometry || !geometry.coordinates) return;
  const walk = (/** @type {any} */ node) => {
    if (typeof node[0] === "number") { cb(node[0], node[1]); return; }
    for (const child of node) walk(child);
  };
  walk(geometry.coordinates);
}

/** @param {number} v @param {number} min @param {number} max */
function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/**
 * Normalize Polygon/MultiPolygon coordinates to a polygon list, tolerating
 * MultiPolygons that were written one nesting level too shallow.
 * @param {any} geometry
 */
function geometryToPolygons(geometry) {
  if (!geometry || !geometry.coordinates) return [];
  const coords = geometry.coordinates;
  if (geometry.type === "Polygon") return [coords];
  if (geometry.type === "MultiPolygon") {
    // Proper: coords[polygon][ring][point][component]
    // Shallow: coords[ring][point][component]  -> coords[0][0][0] is a number
    const shallow = Array.isArray(coords[0]) && Array.isArray(coords[0][0]) && typeof coords[0][0][0] === "number";
    return shallow ? coords.map((/** @type {any} */ ring) => [ring]) : coords;
  }
  return [];
}

/** Must match colorKey() in quiz.js (province color lookup key). @param {string} name */
function colorKey(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export class MapView {
  /**
   * @param {HTMLElement} container
   * @param {{ interactive?: boolean, onPick?: ((name: string) => void) | null, hint?: string, provinceColors?: Map<string, number> | null, provinceGreens?: string[] | null }} [options]
   */
  constructor(container, options = {}) {
    this.container = container;
    this.interactive = options.interactive !== false;
    /** @type {((name: string) => void) | null} */
    this.onPick = options.onPick || null;
    /** @type {(() => void) | null} */
    this.onMenu = options.onMenu || null;
    /** @type {(() => void) | null} */
    this.onBlank = options.onBlank || null;
    this.hint = options.hint || "";
    /** @type {Map<string, number> | null} colorKey(name) -> index into provinceGreens */
    this.provinceColors = options.provinceColors || null;
    /** @type {string[] | null} solid per-province palette (greens); null = single land color */
    this.provinceGreens = options.provinceGreens || null;

    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "Map of the Philippines");
    if (this.interactive) this.canvas.setAttribute("tabindex", "0");
    container.append(this.canvas);
    this.ctx = this.canvas.getContext("2d");

    /** @type {{ name: string, regionCode: string, path: Path2D, box: Box, dim: boolean }[]} */
    this.features = [];
    /** @type {Map<string, { path: Path2D, sample: any }>} duplicate-name groups (e.g. Manila districts) */
    this.groups = new Map();
    /** @type {Map<string, any>} name -> feature (kept for compatibility) */
    this.paths = new Map();
    /** @type {Map<string, Box>} */
    this.featureBoxes = new Map();
    /** @type {Map<string, string>} */
    this.states = new Map();
    /** @type {Map<string, number>} name -> last state change time (flash fx) */
    this.stateAt = new Map();
    this.lastPaint = 0;
    /** @type {Box} */
    this.base = { x: 0, y: 0, w: 1, h: 1 };
    /** @type {Box} */
    this.view = { x: 0, y: 0, w: 1, h: 1 };
    /** @type {((lng: number, lat: number) => [number, number]) | null} */
    this.project = null;

    /** @type {Map<number, { x: number, y: number }>} */
    this.pointers = new Map();
    this.gesture = null;
    this.startPoint = null;
    this.dragDist = 0;
    this.velocity = { x: 0, y: 0, t: 0 };
    this.wheelArmed = false;
    this.hoverName = null;
    this.markerTarget = null;

    this.drawRaf = 0;
    this.inertiaRaf = 0;
    this.zoomRaf = 0;
    this.animRaf = 0;
    /** @type {Box | null} */
    this.zoomTarget = null;
    this.locked = false;
    this.ready = false;

    this.controls = document.createElement("div");
    this.controls.className = "map-controls";
    this.controls.innerHTML = `
      ${options.menu ? `<button class="map-ctrl" type="button" data-menu aria-haspopup="menu" aria-expanded="false" aria-label="More actions"><svg class="icon"><use href="#i-more"/></svg></button>` : ""}
      <button class="map-ctrl" type="button" data-map-zoom="in" aria-label="Zoom in"><svg class="icon"><use href="#i-plus"/></svg></button>
      <button class="map-ctrl" type="button" data-map-zoom="out" aria-label="Zoom out"><svg class="icon"><use href="#i-minus"/></svg></button>
      <button class="map-ctrl" type="button" data-map-zoom="reset" aria-label="Reset view"><svg class="icon"><use href="#i-reset"/></svg></button>`;
    container.append(this.controls);

    if (this.hint) {
      this.hintEl = document.createElement("div");
      this.hintEl.className = "map-hint";
      this.hintEl.textContent = this.hint;
      container.append(this.hintEl);
    }

    (/** @type {any} */ (this.container)).__mapView = this;
    this.loadingEl = document.createElement("div");
    this.loadingEl.className = "map-loading";
    this.loadingEl.setAttribute("aria-hidden", "true");
    container.append(this.loadingEl);

    this.palette = null;
    this.themeObserver = new MutationObserver(() => { this.palette = null; this.draw(); });
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    this.hoverRaf = 0;
    this.hoverPos = null;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(container);
    this.bind();
  }

  bind() {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("keydown", this.onKeyDown);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.controls.addEventListener("click", this.onControlClick);
  }

  /* ------------------------------------------------ geometry / view */

  /**
   * @param {any[]} features
   * @param {{ labels?: LabelItem[], showLabels?: boolean|"auto", focus?: string[], bounds?: [[number, number], [number, number]], clip?: [[number, number], [number, number]] }} [options]
   */
  setFeatures(features, options = {}) {
    const usable = (features || []).filter(f => f && f.geometry);
    const focusNames = new Set(options.focus || []);

    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const f of usable) {
      const name = String((f.properties && (f.properties.adm2_en || f.properties.name)) || "").trim();
      // Frame the focused region only; the rest is context and must not
      // decide the scale.
      if (focusNames.size && !focusNames.has(name)) continue;
      eachCoord(f.geometry, (lng, lat) => {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      });
    }
    if (!Number.isFinite(minLng)) {
      this.base = { x: 0, y: 0, w: 1, h: 1 };
      this.resetView();
      return this;
    }
    // Official frame for the whole-country view: outlying claimed islets
    // (Kalayaan) must not shrink the country into the corner.
    if (options.bounds) {
      const [[south, west], [north, east]] = options.bounds;
      minLng = west; maxLng = east; minLat = south; maxLat = north;
    }
    // Clip a single-region extent to the national frame for the same reason.
    if (options.clip) {
      const [[south, west], [north, east]] = options.clip;
      minLng = Math.max(minLng, west);
      maxLng = Math.min(maxLng, east);
      minLat = Math.max(minLat, south);
      maxLat = Math.min(maxLat, north);
    }

    const midLat = options.clip ? (options.clip[0][0] + options.clip[1][0]) / 2 : (minLat + maxLat) / 2;
    this.smartPov = document.documentElement.getAttribute("data-smartpov") === "on";
    const cos = Math.cos(midLat * Math.PI / 180);
    /** @param {number} lng @param {number} lat @returns {[number, number]} */
    const project = (lng, lat) => [lng * cos, -lat];
    this.project = project;

    const [x0, y0] = project(minLng, maxLat);
    const [x1, y1] = project(maxLng, minLat);
    // Smart POV framing: balanced padding around the scope so a peek of
    // neighbors (Sabah below Mindanao, the sea above Batanes) is visible
    // without dwarfing the focus. Classic framing keeps it tighter.
    const smart = document.documentElement.getAttribute("data-smartpov") === "on";
    const padX = (x1 - x0) * (smart ? 0.07 : (focusNames.size > 10 ? 0.08 : 0.04));
    const padY = (y1 - y0) * (smart ? 0.06 : (focusNames.size > 10 ? 0.08 : 0.04));
    this.base = { x: x0 - padX, y: y0 - padY, w: (x1 - x0) + padX * 2, h: (y1 - y0) + padY * 2 };

    this.features = [];
    this.paths.clear();
    this.featureBoxes.clear();
    this.states.clear();
    this.markerTarget = null;
    this.hoverName = null;

    for (const feature of usable) {
      const name = String((feature.properties && (feature.properties.adm2_en || feature.properties.name)) || "").trim();
      const regionCode = feature.properties.__region || "";
      const path = new Path2D();
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      const polygons = geometryToPolygons(feature.geometry);
      for (const polygon of polygons) {
        for (const ring of polygon) {
          ring.forEach((/** @type {any} */ pt, /** @type {number} */ i) => {
            const [x, y] = project(pt[0], pt[1]);
            if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
            if (x < bx0) bx0 = x;
            if (x > bx1) bx1 = x;
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
          });
          path.closePath();
        }
      }
      if (!Number.isFinite(bx0)) continue;
      const box = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
      const item = { name, regionCode, path, box, dim: false, dimT: 0 };
      this.features.push(item);
      if (name) {
        this.paths.set(name, item);
        // Union boxes for duplicate names (Manila's districts): focusing the
        // city must frame the whole city, not its last district.
        const prev = this.featureBoxes.get(name);
        if (prev) {
          const nx = Math.min(prev.x, box.x);
          const ny = Math.min(prev.y, box.y);
          const nx1 = Math.max(prev.x + prev.w, box.x + box.w);
          const ny1 = Math.max(prev.y + prev.h, box.y + box.h);
          this.featureBoxes.set(name, { x: nx, y: ny, w: nx1 - nx, h: ny1 - ny });
        } else {
          this.featureBoxes.set(name, box);
        }
      }
    }

    // Group duplicate names (Manila is stored as its 14 ADM3 districts).
    // Their internal borders are dimmed at paint time; the city outline
    // stays at full strength like every other province.
    this.groups.clear();
    {
      const byName = new Map();
      for (const f of this.features) {
        if (!f.name) continue;
        if (!byName.has(f.name)) byName.set(f.name, []);
        byName.get(f.name).push(f);
      }
      for (const [name, list] of byName) {
        if (list.length < 2) continue;
        const combined = new Path2D();
        for (const f of list) combined.addPath(f.path);
        this.groups.set(name, { path: combined, sample: list[0] });
      }
    }

    this.resetView();
    this.container.classList.toggle("is-interactive", this.interactive);
    if (this.loadingEl) { this.loadingEl.remove(); this.loadingEl = null; }
    this.ready = true;
    this.draw();
    return this;
  }

  /** Full-extent view adjusted to the container aspect. With Smart POV
   *  (data-smartpov=on) it contain-fits the whole scope with a breathing
   *  margin (the scope extent already carries balanced padding, so a
   *  sliver of neighbors peeks in) — nothing of the scope is ever
   *  cropped, and the scope frames as large as the container allows.
   *  Without it, cover-fit crops to the long axis (classic framing).
   *  View aspect always equals container aspect, so zooming never
   *  stretches or off-centers the picked province. */
  fittedBase() {
    const rect = this.canvas?.getBoundingClientRect();
    const ratio = rect && rect.width > 0 ? rect.height / rect.width : this.base.h / this.base.w;
    const smart = document.documentElement.getAttribute("data-smartpov") === "on";
    const w = smart
      ? Math.max(this.base.w, this.base.h / ratio)
      : Math.min(this.base.w, this.base.h / ratio);
    const h = w * ratio;
    return {
      x: this.base.x + this.base.w / 2 - w / 2,
      y: this.base.y + this.base.h / 2 - h / 2,
      w, h
    };
  }

  /** @param {Box} box @returns {Box} */
  clampView(box) {
    const fb = this.fittedBase();
    const minW = fb.w / MAX_ZOOM;
    const w = clamp(box.w, minW, fb.w);
    const h = w * (fb.h / fb.w);
    // Pan stays within the base extent; when the view is larger than
    // the base on an axis it centers on the base for that axis.
    const cx = clamp(box.x, fb.x, fb.x + fb.w - w);
    const cy = clamp(box.y, fb.y, fb.y + fb.h - h);
    return { x: cx, y: cy, w, h };
  }

  /** @param {Box} box */
  setView(box) {
    this.view = this.clampView(box);
    this.draw();
  }

  resetView() {
    this.stopInertia();
    this.stopZoom();
    if (this.animRaf) { cancelAnimationFrame(this.animRaf); this.animRaf = 0; }
    this.view = this.fittedBase();
    this.draw();
  }

  /** @param {Box} box @param {{x:number,y:number}} anchor @param {number} factor @returns {Box} */
  zoomBox(box, anchor, factor) {
    const fb = this.fittedBase();
    const w = clamp(box.w / factor, fb.w / MAX_ZOOM, fb.w);
    const ratio = w / box.w;
    return this.clampView({
      x: anchor.x - (anchor.x - box.x) * ratio,
      y: anchor.y - (anchor.y - box.y) * ratio,
      w,
      h: box.h * ratio
    });
  }

  /** @param {Box} box @param {number} [duration] @param {() => void} [onDone] */
  animateTo(box, duration = 260, onDone) {
    this.stopInertia();
    this.stopZoom();
    if (this.animRaf) cancelAnimationFrame(this.animRaf);
    const from = { ...this.view };
    const to = this.clampView(box);
    const started = performance.now();
    /** @param {number} now */
    const step = now => {
      const t = Math.min(1, (now - started) / duration);
      const locked = document.documentElement.getAttribute("data-motion") === "reduce";
      const k = locked ? 1 : 1 - Math.pow(1 - t, 3);
      this.view = {
        x: from.x + (to.x - from.x) * k,
        y: from.y + (to.y - from.y) * k,
        w: from.w + (to.w - from.w) * k,
        h: from.h + (to.h - from.h) * k
      };
      this.draw();
      this.animRaf = t < 1 && !locked ? requestAnimationFrame(step) : 0;
      if ((t >= 1 || locked) && onDone) { const cb = onDone; onDone = undefined; cb(); }
    };
    if (document.documentElement.getAttribute("data-motion") === "reduce") { this.view = to; this.draw(); if (onDone) onDone(); return; }
    this.animRaf = requestAnimationFrame(step);
  }

  /**
   * Compute the framing box for a scope from already-loaded features.
   * @param {string[]} focusNames
   * @param {{ bounds?: [[number, number], [number, number]], clip?: [[number, number], [number, number]] }} [options]
   * @returns {Box}
   */
  computeBase(focusNames, options = {}) {
    if (!this.project) return { ...this.base };
    let box;
    if (options.bounds) {
      const [[south, west], [north, east]] = options.bounds;
      const [x0, y0] = this.project(west, north);
      const [x1, y1] = this.project(east, south);
      box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } else if (options.scopeCodes && options.scopeCodes.length && typeof this.features?.find === "function") {
      // Region-aware scope extent: featureBoxes are name-keyed and
      // provinces like "Sultan Kudarat" exist in two islands, so a
      // name-only union can stretch the frame across the country.
      let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
      const wanted = new Set(options.scopeCodes);
      for (const f of this.features) {
        if (!wanted.has(f.regionCode)) continue;
        const b = f.box;
        fx0 = Math.min(fx0, b.x); fy0 = Math.min(fy0, b.y);
        fx1 = Math.max(fx1, b.x + b.w); fy1 = Math.max(fy1, b.y + b.h);
      }
      if (!Number.isFinite(fx0)) return { ...this.base };
      box = { x: fx0, y: fy0, w: fx1 - fx0, h: fy1 - fy0 };
    } else {
      let fx0 = Infinity, fy0 = Infinity, fx1 = -Infinity, fy1 = -Infinity;
      for (const name of focusNames) {
        const b = this.featureBoxes.get(name);
        if (!b) continue;
        fx0 = Math.min(fx0, b.x); fy0 = Math.min(fy0, b.y);
        fx1 = Math.max(fx1, b.x + b.w); fy1 = Math.max(fy1, b.y + b.h);
      }
      if (!Number.isFinite(fx0)) return { ...this.base };
      box = { x: fx0, y: fy0, w: fx1 - fx0, h: fy1 - fy0 };
    }
    if (options.clip) {
      const [[south, west], [north, east]] = options.clip;
      const [cx0, cy0] = this.project(west, north);
      const [cx1, cy1] = this.project(east, south);
      const nx = Math.max(box.x, cx0);
      const ny = Math.max(box.y, cy0);
      box = {
        x: nx, y: ny,
        w: Math.max(0, Math.min(box.x + box.w, cx1) - nx),
        h: Math.max(0, Math.min(box.y + box.h, cy1) - ny)
      };
    }
    const pad = Math.max(box.w, box.h) * (focusNames && focusNames.length > 10 ? 0.18 : 0.04);
    return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 };
  }

  /** Camera flight: zoom out to frame both ends, travel, then zoom in.
   *  The destination becomes the new base FIRST (before any clamping),
   *  so fittedBase/clampView frame the scope — not the old extent.
   *  @param {Box} target */
  flyTo(target) {
    const from = { ...this.view };
    const ux0 = Math.min(from.x, target.x);
    const uy0 = Math.min(from.y, target.y);
    const ux1 = Math.max(from.x + from.w, target.x + target.w);
    const uy1 = Math.max(from.y + from.h, target.y + target.h);
    const pad = Math.max(ux1 - ux0, uy1 - uy0) * 0.12;
    const mid = { x: ux0 - pad, y: uy0 - pad, w: (ux1 - ux0) + pad * 2, h: (uy1 - uy0) + pad * 2 };
    this.base = { ...target };
    const midC = this.clampView(mid);
    this.animateTo(midC, 430, () => {
      this.animateTo(this.fittedBase(), 620);
    });
  }

  /** Smooth zoom for wheel / +/- buttons. @param {number} factor @param {{x:number,y:number}} [anchor] */
  zoomBy(factor, anchor = this.centerView()) {
    const base = this.zoomTarget || this.view;
    this.zoomTarget = this.zoomBox(base, anchor, factor);
    if (this.zoomRaf) return;
    const tick = () => {
      if (!this.zoomTarget) { this.zoomRaf = 0; return; }
      const k = 0.3;
      this.view = {
        x: this.view.x + (this.zoomTarget.x - this.view.x) * k,
        y: this.view.y + (this.zoomTarget.y - this.view.y) * k,
        w: this.view.w + (this.zoomTarget.w - this.view.w) * k,
        h: this.view.h + (this.zoomTarget.h - this.view.h) * k
      };
      this.draw();
      if (Math.abs(this.zoomTarget.w - this.view.w) < this.base.w * 0.0005) {
        this.view = { ...this.zoomTarget };
        this.draw();
        this.zoomTarget = null;
        this.zoomRaf = 0;
        return;
      }
      this.zoomRaf = requestAnimationFrame(tick);
    };
    this.zoomRaf = requestAnimationFrame(tick);
  }

  stopZoom() {
    if (this.zoomRaf) cancelAnimationFrame(this.zoomRaf);
    this.zoomRaf = 0;
    this.zoomTarget = null;
  }

  startInertia() {
    let vx = this.velocity.x;
    let vy = this.velocity.y;
    if (Math.hypot(vx, vy) < 0.00015) return;
    const step = () => {
      vx *= 0.92;
      vy *= 0.92;
      const wantX = this.view.x - vx * 16;
      const wantY = this.view.y - vy * 16;
      const next = this.clampView({ x: wantX, y: wantY, w: this.view.w, h: this.view.h });
      if (next.x !== wantX) vx = 0;
      if (next.y !== wantY) vy = 0;
      this.view = next;
      this.draw();
      this.inertiaRaf = Math.hypot(vx, vy) > 0.00005 ? requestAnimationFrame(step) : 0;
    };
    this.inertiaRaf = requestAnimationFrame(step);
  }

  stopInertia() {
    if (this.inertiaRaf) cancelAnimationFrame(this.inertiaRaf);
    this.inertiaRaf = 0;
  }

  centerView() {
    return { x: this.view.x + this.view.w / 2, y: this.view.y + this.view.h / 2 };
  }

  /** Pixels (CSS) per view unit, with the letterbox from the canvas size. */
  scale() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return 1;
    return Math.min(rect.width / this.view.w, rect.height / this.view.h);
  }

  /** @param {number} clientX @param {number} clientY */
  clientToView(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const scale = this.scale();
    const offsetX = (rect.width - this.view.w * scale) / 2;
    const offsetY = (rect.height - this.view.h * scale) / 2;
    return {
      x: this.view.x + (clientX - rect.left - offsetX) / scale,
      y: this.view.y + (clientY - rect.top - offsetY) / scale
    };
  }

  /** Inverse of clientToView, for tests/tooling. @param {number} lng @param {number} lat */
  pointFor(lng, lat) {
    if (!this.project) return { x: 0, y: 0 };
    const [vx, vy] = this.project(lng, lat);
    const rect = this.canvas.getBoundingClientRect();
    const scale = this.scale();
    const offsetX = (rect.width - this.view.w * scale) / 2;
    const offsetY = (rect.height - this.view.h * scale) / 2;
    return { x: rect.left + offsetX + (vx - this.view.x) * scale, y: rect.top + offsetY + (vy - this.view.y) * scale };
  }

  /* ------------------------------------------------ drawing */

  draw() {
    if (this.drawRaf) return;
    this.drawRaf = requestAnimationFrame(() => {
      this.drawRaf = 0;
      this.paint();
    });
  }

  /** Read theme colors once; cached until the theme changes. */
  refreshPalette() {
    const cs = getComputedStyle(this.container);
    const varOf = (/** @type {string} */ name, /** @type {string} */ fallback) =>
      cs.getPropertyValue(name).trim() || fallback;
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    const notebook = document.documentElement.getAttribute("data-style") === "performance";
    const sketchMap = document.documentElement.getAttribute("data-mapstyle") === "sketch";
    const sketch = notebook || sketchMap;
    const rgbOf = (/** @type {string} */ hex) => {
      const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
      if (!m) return [128, 128, 128];
      let h = m[1];
      if (h.length === 3) h = h.split("").map(c => c + c).join("");
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const entry = (/** @type {string} */ fill, /** @type {string} */ stroke, /** @type {number} */ width) =>
      ({ fill, stroke, width, fillRgb: rgbOf(fill), strokeRgb: rgbOf(stroke) });
    this.palette = {
      water: varOf("--map-water", "#e6f0f5"),
      dimAlpha: dark ? 0.24 : 0.32,
      hoverFill: varOf("--map-land-hover", "#ecdcb4"),
      hoverFillRgb: rgbOf(varOf("--map-land-hover", "#ecdcb4")),
      default: entry(varOf("--map-land", "#f3e7c9"), varOf("--map-line", "#a68b58"), 1.2),
      correct: entry(varOf("--good-soft", "#e2f3e5"), varOf("--good", "#15803d"), 2.4),
      wrong: entry(varOf("--bad-soft", "#fbe7e3"), varOf("--bad", "#b91c1c"), 2.6),
      target: entry(varOf("--accent-soft", "#fbe8db"), varOf("--accent", "#c2410c"), 2),
      // Location cue (type mode): blue-grey, distinct from wrong/correct.
      cue: entry(varOf("--cue-soft", "#dfe7f2"), varOf("--cue", "#5a6a86"), 2),
      // "found" = the revealed correct answer (and marathon finds): green,
      // never the accent orange — orange-vs-red was unreadable on neighbors.
      found: entry(varOf("--good-soft", "#e2f3e5"), varOf("--good", "#15803d"), 2.4),
      selected: entry(varOf("--accent-soft", "#fbe8db"), varOf("--accent", "#c2410c"), 2.5)
    };
    // Per-province solid greens: each palette slot becomes a base entry
    // (themed: deepened toward dark green-black in dark mode) plus a
    // hover entry lightened from that province's own color. Entries are
    // shared objects keyed by colorKey(name); absent map = single land.
    /** @type {Map<string, { base: any, hover: any }>|null} */
    let province = null;
    if (this.provinceColors && this.provinceGreens && this.provinceGreens.length) {
      const landStroke = varOf("--map-line", "#a68b58");
      const strokeRgb = rgbOf(landStroke);
      /** @param {number[]} a @param {number[]} b @param {number} t */
      const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
      /** @param {number[]} rgb */
      const rgbCss = (rgb) => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      const byIndex = this.provinceGreens.map((hex) => {
        const srcRgb = rgbOf(hex);
        // Sketch wash toward paper, like colored-pencil shading. The
        // explicit Sketch map style washes harder than Notebook alone.
        const rgb = sketchMap
          ? mixRgb(srcRgb, dark ? [29, 23, 18] : [234, 217, 174], 0.45)
          : notebook
            ? mixRgb(srcRgb, dark ? [23, 25, 29] : [251, 247, 232], dark ? 0.35 : 0.28)
            : dark ? mixRgb(srcRgb, [16, 26, 20], 0.42) : srcRgb;
        const base = { fill: rgbCss(rgb), stroke: landStroke, width: 1.2, fillRgb: rgb, strokeRgb };
        const hovRgb = mixRgb(rgb, dark ? [190, 220, 195] : [255, 255, 255], dark ? 0.25 : 0.22);
        const hover = { fill: rgbCss(hovRgb), stroke: landStroke, width: 1.2, fillRgb: hovRgb, strokeRgb };
        return { base, hover };
      });
      province = new Map();
      for (const [key, idx] of this.provinceColors) {
        const slot = byIndex[idx];
        if (slot) province.set(key, slot);
      }
    }
    this.palette.province = province;
    this.palette.notebook = sketch;
    return this.palette;
  }

  paint() {
    const ctx = this.ctx;
    if (!ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(rect.width * dpr));
    const ch = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    const pal = this.palette || this.refreshPalette();
    const water = pal.water;
    const dimAlpha = pal.dimAlpha;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = water;
    ctx.fillRect(0, 0, cw, ch);

    // Smart rotation: on narrow/portrait canvases a tall scope is drawn
    // rotated 90 degrees (long axis along the screen width) so the whole
    // scope stays readable instead of shrinking into a sliver. Only for
    // the base framing (view == fitted extent), never mid-zoom.
    const smartRot = this.smartPov && this.base && this.view && Math.abs(this.view.w - this.fittedBase().w) < 0.01 && this.canvas.clientWidth > 0 && this.canvas.clientWidth < this.canvas.clientHeight * 1.05 && this.base.h > this.base.w * 1.25;
    this._smartRot = smartRot;
    const scale = smartRot
      ? Math.min(cw / this.view.h, ch / this.view.w)
      : Math.min(cw / this.view.w, ch / this.view.h);
    const offsetX = (cw - this.view.w * scale) / 2;
    const offsetY = (ch - this.view.h * scale) / 2;
    ctx.setTransform(scale, 0, 0, scale, offsetX - this.view.x * scale, offsetY - this.view.y * scale);
    ctx.lineJoin = "round";

    /** @param {any} f */
    const styleFor = (f) => {
      const state = this.states.get(f.name);
      const prov = f.name && pal.province ? pal.province.get(colorKey(f.name)) : null;
      const base = (state && pal[state]) || (prov ? prov.base : pal.default);
      if (!state && f.name && f.name === this.hoverName) {
        if (prov) return prov.hover;
        return { fill: pal.hoverFill, stroke: base.stroke, width: base.width, fillRgb: pal.hoverFillRgb, strokeRgb: base.strokeRgb };
      }
      return base;
    };

    // Advance dimming crossfades and collect flash timestamps.
    const nowTs = performance.now();
    const dt = Math.min(50, Math.max(1, nowTs - (this.lastPaint || nowTs)));
    this.lastPaint = nowTs;
    for (const f of this.features) {
      const target = f.dim ? 1 : 0;
      const step = dt / 280;
      if (f.dimT < target) f.dimT = Math.min(target, f.dimT + step);
      else if (f.dimT > target) f.dimT = Math.max(target, f.dimT - step);
    }
    const alphaOf = (/** @type {any} */ f) => 1 - (f.dimT || 0) * (1 - dimAlpha);
    /** @param {number[]} a @param {number[]} b @param {number} t */
    const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    /** @param {number[]} c */
    const rgbCss = (c) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;
    /**
     * Colors actually shown right now: when a province's target style
     * changes (correct/wrong/target/hover), blend from the previous colors
     * over 320ms instead of snapping.
     * @param {any} f
     */
    const displayedFor = (f) => {
      const target = styleFor(f);
      if (f._toFill !== target.fillRgb || f._toStroke !== target.strokeRgb) {
        let fromFill = target.fillRgb;
        let fromStroke = target.strokeRgb;
        if (f._fromFill && f._toFill) {
          const prevFt = Math.min(1, (nowTs - (f._t0 || nowTs)) / 320);
          const prevEase = 1 - Math.pow(1 - prevFt, 3);
          fromFill = lerp3(f._fromFill, f._toFill, prevEase);
          fromStroke = lerp3(f._fromStroke, f._toStroke, prevEase);
        }
        f._fromFill = fromFill; f._toFill = target.fillRgb;
        f._fromStroke = fromStroke; f._toStroke = target.strokeRgb;
        f._t0 = nowTs;
      }
      const ft = f._t0 ? Math.min(1, (nowTs - f._t0) / 320) : 1;
      if (ft >= 1 || !f._fromFill) return target;
      const e = 1 - Math.pow(1 - ft, 3);
      return {
        fill: rgbCss(lerp3(f._fromFill, f._toFill, e)),
        stroke: rgbCss(lerp3(f._fromStroke, f._toStroke, e)),
        width: target.width
      };
    };

    // Fill pass, then stroke pass: fills never cover neighbouring strokes.
    for (const f of this.features) {
      const st = displayedFor(f);
      const alpha = alphaOf(f);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = st.fill;
      ctx.fill(f.path, "evenodd");
      const ts = this.stateAt.get(f.name);
      if (ts !== undefined) {
        const ft = (nowTs - ts) / 450;
        if (ft < 1) {
          ctx.globalAlpha = (1 - ft) * 0.4 * alpha;
          ctx.fillStyle = st.stroke;
          ctx.fill(f.path, "evenodd");
        }
      }
      ctx.restore();
    }
    for (const f of this.features) {
      const st = displayedFor(f);
      ctx.save();
      ctx.globalAlpha = alphaOf(f);
      ctx.strokeStyle = st.stroke;
      if (pal.notebook) {
        // Ink bleed: a wider, faint stroke UNDER the crisp main line.
        // Centered (never translated) so outlines stay single — an
        // offset copy read as a mirrored ghost layer.
        ctx.save();
        ctx.globalAlpha = alphaOf(f) * 0.14;
        ctx.lineWidth = (st.width + 2) / scale;
        ctx.stroke(f.path);
        ctx.restore();
      }
      ctx.lineWidth = st.width / scale;
      ctx.stroke(f.path);
      ctx.restore();
    }

    // Grouped cities (Manila): cover the internal district lines with a
    // refill clipped to the group, then restroke only the outside half of
    // the outline so the city border keeps full strength like the others.
    for (const group of this.groups.values()) {
     try {
      const st = displayedFor(group.sample);
      const alpha = 1 - (group.sample.dimT || 0) * (1 - dimAlpha);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.clip(group.path);
      ctx.fillStyle = st.fill;
      ctx.fill(group.path); // nonzero: overlapping districts must stay filled
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha;
      const outside = new Path2D();
      outside.rect(this.view.x - this.view.w, this.view.y - this.view.h, this.view.w * 3, this.view.h * 3);
      outside.addPath(group.path);
      ctx.clip(outside, "evenodd");
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = (st.width * 2) / scale;
      ctx.stroke(group.path);
      ctx.restore();
     } catch (err) {
       // A group-paint failure must never blank the whole map.
       console.warn("[Lakbay] group paint failed", err);
     }
    }
    const stillAnimating = this.features.some(f => f.dimT !== (f.dim ? 1 : 0) || (f._t0 && nowTs - f._t0 < 320))
      || [...this.stateAt.values()].some(ts => nowTs - ts < 450);
    if (stillAnimating && !this.drawRaf) {
      this.drawRaf = requestAnimationFrame(() => { this.drawRaf = 0; this.paint(); });
    }
  }

  /* ------------------------------------------------ gestures */

  /** @param {PointerEvent} e */
  onPointerDown = (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    this.stopInertia();
    this.stopZoom();
    try { this.canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic/no active pointer */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.wheelArmed = true;
    this.startPoint = { x: e.clientX, y: e.clientY };
    this.dragDist = 0;
    const now = performance.now();
    this.velocity = { x: 0, y: 0, t: now };
    this.gesture = this.pointers.size === 2
      ? { kind: "pinch", startDist: this.pointerDistance(), start: { ...this.view }, anchor: this.midpointView(), mid: this.pointerMidpoint() }
      : { kind: "pan", lastX: e.clientX, lastY: e.clientY, lastT: now };
  };

  /** @param {PointerEvent} e */
  onPointerMove = (e) => {
    if (e.pointerType === "mouse" && this.pointers.size === 0) {
      // Hover lightening only; throttled to one hit-test per frame.
      this.hoverPos = { x: e.clientX, y: e.clientY };
      if (!this.hoverRaf) {
        this.hoverRaf = requestAnimationFrame(() => {
          this.hoverRaf = 0;
          if (!this.hoverPos) return;
          const hit = this.hitTest(this.hoverPos.x, this.hoverPos.y);
          const name = hit ? hit.name : null;
          if (name !== this.hoverName) {
            this.hoverName = name;
            this.draw();
          }
        });
      }
      return;
    }
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.startPoint) {
      this.dragDist = Math.max(this.dragDist, Math.hypot(e.clientX - this.startPoint.x, e.clientY - this.startPoint.y));
    }

    if (this.gesture && this.gesture.kind === "pinch" && this.pointers.size === 2) {
      const factor = this.pointerDistance() / Math.max(1, this.gesture.startDist);
      const start = this.gesture.start;
      const fb2 = this.fittedBase();
      const w = clamp(start.w / factor, fb2.w / MAX_ZOOM, fb2.w);
      const ratio = w / start.w;
      const anchor = this.gesture.anchor;
      const mid = this.pointerMidpoint();
      const px = this.scale();
      this.setView({
        x: anchor.x - (anchor.x - start.x) * ratio - (mid.x - this.gesture.mid.x) / px,
        y: anchor.y - (anchor.y - start.y) * ratio - (mid.y - this.gesture.mid.y) / px,
        w,
        h: start.h * ratio
      });
    } else if (this.gesture && this.gesture.kind === "pan" && this.pointers.size === 1) {
      const px = this.scale();
      const now = performance.now();
      const dx = (e.clientX - this.gesture.lastX) / px;
      const dy = (e.clientY - this.gesture.lastY) / px;
      const dt = Math.max(1, now - this.gesture.lastT);
      this.velocity = {
        x: this.velocity.x * 0.7 + (dx / dt) * 0.3,
        y: this.velocity.y * 0.7 + (dy / dt) * 0.3,
        t: now
      };
      this.gesture.lastX = e.clientX;
      this.gesture.lastY = e.clientY;
      this.gesture.lastT = now;
      this.setView({ x: this.view.x - dx, y: this.view.y - dy, w: this.view.w, h: this.view.h });
    }
  };

  /** @param {PointerEvent} e */
  onPointerUp = (e) => {
    const gesture = this.gesture;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.gesture = null;
      // A tap (not a drag) answers directly from pointerup: reliable even
      // when click retargets due to pointer capture.
      if (this.dragDist < 12 && gesture && gesture.kind === "pan") {
        const hit = this.hitTest(e.clientX, e.clientY);
        if (hit && hit.name && !this.locked && this.onPick) this.onPick(hit.name);
        else if (!hit && this.onBlank) this.onBlank();
      } else if (gesture && gesture.kind === "pan" && performance.now() - this.velocity.t < 90) {
        this.startInertia();
      }
      this.startPoint = null;
    } else if (this.pointers.size === 1) {
      const [p] = [...this.pointers.values()];
      this.gesture = { kind: "pan", lastX: p.x, lastY: p.y, lastT: performance.now() };
    }
  };

  onPointerLeave = () => {
    if (this.hoverName) {
      this.hoverName = null;
      this.draw();
    }
  };

  pointerMidpoint() {
    const pts = [...this.pointers.values()];
    if (!pts.length) return { x: 0, y: 0 };
    return {
      x: pts.reduce((sum, p) => sum + p.x, 0) / pts.length,
      y: pts.reduce((sum, p) => sum + p.y, 0) / pts.length
    };
  }

  pointerDistance() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  midpointView() {
    const mid = this.pointerMidpoint();
    return this.clientToView(mid.x, mid.y);
  }

  /** @param {number} clientX @param {number} clientY */
  hitTest(clientX, clientY, includeDim = false) {
    const v = this.clientToView(clientX, clientY);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = this.features.length - 1; i >= 0; i--) {
      const f = this.features[i];
      if (f.dim && !includeDim && !this.container.classList.contains("dim-interactive")) continue;
      if (ctx.isPointInPath(f.path, v.x, v.y, "evenodd")) {
        ctx.restore();
        return f;
      }
    }
    ctx.restore();
    return null;
  }

  /** @param {WheelEvent} e */
  onWheel = (e) => {
    // Hovering the map is enough: mouse scroll zooms, no click needed first.
    e.preventDefault();
    const anchor = this.clientToView(e.clientX, e.clientY);
    this.zoomBy(Math.exp(-e.deltaY * 0.0018), anchor);
  };

  /** @param {KeyboardEvent} e */
  onKeyDown = (e) => {
    const step = this.view.w * 0.12;
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "_", "0"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    if (e.key === "ArrowLeft") this.setView({ ...this.view, x: this.view.x - step });
    else if (e.key === "ArrowRight") this.setView({ ...this.view, x: this.view.x + step });
    else if (e.key === "ArrowUp") this.setView({ ...this.view, y: this.view.y - step });
    else if (e.key === "ArrowDown") this.setView({ ...this.view, y: this.view.y + step });
    else if (e.key === "+" || e.key === "=") this.zoomBy(1.35);
    else if (e.key === "-" || e.key === "_") this.zoomBy(1 / 1.35);
    else if (e.key === "0") this.animateTo(this.fittedBase(), 260);
  };

  /** @param {MouseEvent} e */
  onControlClick = (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest("[data-menu]")) {
      if (this.onMenu) this.onMenu();
      return;
    }
    const btn = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest("[data-map-zoom]"));
    if (!btn) return;
    const action = btn.dataset.mapZoom;
    if (action === "in") this.zoomBy(1.5);
    else if (action === "out") this.zoomBy(1 / 1.5);
    else this.animateTo(this.fittedBase(), 280);
  };

  /* ------------------------------------------------ state API */

  /** @param {boolean} interactive */
  setInteractive(interactive) {
    this.interactive = interactive;
    this.container.classList.toggle("is-interactive", interactive);
  }

  // Names are intentionally not rendered on the map any more.
  showLabel() {}
  showAllLabels() {}

  /** @param {string} name @param {"correct"|"wrong"|"target"|"found"|"selected"|null} state */
  setState(name, state) {
    if (state) {
      this.states.set(name, state);
      this.stateAt.set(name, performance.now());
    } else {
      this.states.delete(name);
      this.stateAt.delete(name);
    }
    this.draw();
  }

  clearStates() {
    // is-dim is context (outside the focused region), not an answer state.
    this.states.clear();
    this.stateAt.clear();
    this.markerTarget = null;
    this.draw();
  }

  dimExcept(names) {
    const keep = new Set(names);
    this.container.classList.add("has-focus");
    for (const f of this.features) f.dim = !keep.has(f.name);
    this.draw();
  }

  /** Dim everything outside the given region codes. @param {string[]} codes */
  dimRegions(codes) {
    const keep = new Set(codes);
    this.container.classList.add("has-focus");
    for (const f of this.features) f.dim = !keep.has(f.regionCode);
    this.draw();
  }

  /** @param {string} name */
  focusFeature(name) {
    const box = this.featureBoxes.get(name);
    if (!box) return;
    // Fit the picked province in the container (aspect-aware): the
    // province fills the smaller dimension with breathing room, centered.
    const rect = this.canvas?.getBoundingClientRect();
    const ratio = rect && rect.width > 0 ? rect.height / rect.width : this.base.h / this.base.w;
    const fitW = Math.max(box.w, box.h / ratio) * 1.7;
    const fb = this.fittedBase();
    const w = clamp(fitW, fb.w / MAX_ZOOM, fb.w);
    const h = w * ratio;
    this.animateTo({
      x: box.x + box.w / 2 - w / 2,
      y: box.y + box.h / 2 - h / 2,
      w, h
    }, 320);
  }

  /**
   * Exact-location cue without a marker circle: highlights the province that
   * contains the point (used by Type mode when the province is asked).
   * @param {string} _key @param {number} lng @param {number} lat
   */
  addMarker(_key, lng, lat) {
    this.clearMarkers();
    if (!this.project) return;
    const [x, y] = this.project(lng, lat);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = this.features.length - 1; i >= 0; i--) {
      const f = this.features[i];
      if (ctx.isPointInPath(f.path, x, y, "evenodd")) {
        this.markerTarget = f.name;
        this.states.set(f.name, "cue");
        this.stateAt.set(f.name, performance.now());
        break;
      }
    }
    ctx.restore();
    this.draw();
  }

  removeMarker(_key) {
    this.clearMarkers();
  }

  clearMarkers() {
    if (this.markerTarget) {
      this.states.delete(this.markerTarget);
      this.stateAt.delete(this.markerTarget);
      this.markerTarget = null;
      this.draw();
    }
  }

  /** @param {boolean} enabled */
  setDimInteractive(enabled) {
    this.container.classList.toggle("dim-interactive", enabled);
  }

  lock() { this.locked = true; }
  unlock() { this.locked = false; }

  destroy() {
    this.stopInertia();
    this.stopZoom();
    if (this.animRaf) cancelAnimationFrame(this.animRaf);
    if (this.drawRaf) cancelAnimationFrame(this.drawRaf);
    this.animRaf = 0;
    this.drawRaf = 0;
    this.ro.disconnect();
    this.themeObserver.disconnect();
    if (this.hoverRaf) cancelAnimationFrame(this.hoverRaf);
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("keydown", this.onKeyDown);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.controls.removeEventListener("click", this.onControlClick);
    this.container.replaceChildren();
    this.features = [];
    this.paths.clear();
    this.featureBoxes.clear();
    this.states.clear();
  }
}
