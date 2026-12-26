// @ts-check
/**
 * Lakbay PH - app controller.
 * Wires the screens together; game rules live in quiz.js, drawing in map.js.
 */

import { REGIONS, GROUPS, PH_BOUNDS } from "./data.js";
import { getGeoForCodes, findFeature, namesMatch, reportUnmatched } from "./geo.js";
import { MapView } from "./map.js";
import {
  loadSettings, saveSettings, loadProfile, saveProfile,
  loadHistory, addHistory, clearHistory, reviewSuggestions, newId
} from "./store.js";
import {
  allItems, itemsForRegion, regionLabel, regionIsland,
  checkTypedAnswer, makePinQuestions, makeTypeQuestions, makeGuessQuestions,
  findMarathonMatch, regionsByIsland, provinceColorMap, PROVINCE_GREENS
} from "./quiz.js";

/** Solid per-province greens, assigned once globally (same color in every
 *  scope). Computed from item centroids — cheap, runs at module load. */
const PROVINCE_COLORS = provinceColorMap();

/** @param {string} sel @param {ParentNode} [root] */
const $ = (sel, root = document) => /** @type {HTMLElement} */ (root.querySelector(sel));
/** @param {string} sel @param {ParentNode} [root] */
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** @param {string} value */
const esc = (value) => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] || ch));

const MODE_LABEL = {
  pin: "Map pinning",
  type: "Type mode",
  guess: "Guess the region",
  marathon: "PH marathon",
  review: "Review map"
};

const SETUP_COPY = {
  pin: ["Map pinning · choose area", "Pick a region or the whole Philippines, then preview the map."],
  type: ["Type mode · choose area", "Pick a region, preview it, then answer from memory."],
  guess: ["Guess the region", "Pick how many items and how hard the choices should be."],
  marathon: ["PH marathon", "One run across the whole Philippines. Type every province or capital."],
  review: ["Review a region", "Browse provinces, capitals and regions at your own pace."]
};

const state = {
  settings: loadSettings(),
  profile: loadProfile(),
  mode: /** @type {"pin"|"type"|"guess"|"marathon"|"review"} */ ("pin"),
  regionCode: "ALL",
  playStyle: /** @type {"normal"|"speedrun"} */ ("normal"),
  seconds: 300,
  guessCount: 10,
  difficulty: /** @type {"easy"|"normal"|"hard"} */ ("easy"),
  previewMode: false,
  reviewCodes: /** @type {string[]} */ ([]),
  reviewSelected: /** @type {string|null} */ (null),
  reviewMap: /** @type {MapView|null} */ (null),
  quizMap: /** @type {MapView|null} */ (null),
  session: /** @type {any} */ (null),
  lastConfig: /** @type {any} */ (null),
  timer: /** @type {ReturnType<typeof setInterval>|null} */ (null),
  hintTimer: /** @type {ReturnType<typeof setTimeout>|number} */ (0),
  autoNextTimer: /** @type {ReturnType<typeof setTimeout>|number} */ (0),
  countdownActive: false,
  /** @type {Element|null} */
  focusReturn: null,
  returnScreen: "home"
};

/* ------------------------------------------------------------------ */
/* Theme, motion, sound                                               */
/* ------------------------------------------------------------------ */

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function effectiveTheme() {
  if (state.settings.theme === "system") return darkQuery.matches ? "dark" : "light";
  return state.settings.theme;
}

function applyTheme() {
  const theme = effectiveTheme();
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#15171b" : "#fdf8ee");
  $$("[data-theme-choice]").forEach(btn => {
    btn.classList.toggle("is-active", /** @type {HTMLElement} */ (btn).dataset.themeChoice === state.settings.theme);
  });
  requestAnimationFrame(layoutAllSegThumbs);
}

function applyMotion() {
  document.documentElement.setAttribute("data-motion", state.settings.reduceMotion ? "reduce" : "auto");
  const box = /** @type {HTMLInputElement|null} */ ($("#set-reduce-motion"));
  if (box) box.checked = state.settings.reduceMotion;
}

/** Interface style: "performance" Notebook (default — light on low-end
 *  devices, no switching needed) or "ios" (glass + system colors).
 *  In Notebook mode WAAPI/CSS motion is also stood down in JS guards. */
function applyStyle() {
  const style = state.settings.uiStyle === "ios" ? "ios" : "performance";
  document.documentElement.setAttribute("data-style", style);
  refreshMapPalettes();
  requestAnimationFrame(layoutAllSegThumbs);
  $$("[data-ui-style]").forEach(btn => btn.classList.toggle("is-active", /** @type {HTMLElement} */ (btn).dataset.uiStyle === style));
  $$("[data-style-choice]").forEach(btn => btn.classList.toggle("is-active", /** @type {HTMLElement} */ (btn).dataset.styleChoice === style));
}

/** @type {{ from: string, deadline: number, timerId: ReturnType<typeof setInterval> }|null} */
let styleTrial = null;

/** @param {string} value @param {boolean} [trial] Settings-seg switches to
 *  iOS run as a 10s trial with a confirm popup (auto-revert), so a low-end
 *  device that struggles can fall back to Notebook on its own. Switching
 *  back to Notebook, and first-run chooser picks, apply instantly. */
function setUiStyle(value, trial = false) {
  const target = value === "ios" ? "ios" : "performance";
  const current = document.documentElement.getAttribute("data-style") === "ios" ? "ios" : "performance";
  if (target === current && !styleTrial) {
    state.settings.uiStyle = target;
    saveSettings(state.settings);
    applyStyle();
    return;
  }
  if (trial && target === "ios" && !styleTrial) {
    startStyleTrial(current);
    return;
  }
  if (styleTrial) endStyleTrial();
  state.settings.uiStyle = target;
  saveSettings(state.settings);
  applyStyle();
}

/** Preview iOS unsaved; confirm to keep, or auto-revert after 10s. @param {string} from */
function startStyleTrial(from) {
  state.settings.uiStyle = "ios";
  applyStyle();
  styleTrial = { from, deadline: Date.now() + 10000, timerId: setInterval(tickStyleTrial, 100) };
  openOverlay("style-confirm-overlay");
  const fill = $("#style-countdown-fill");
  if (fill) {
    fill.style.transition = "none";
    fill.style.transform = "scaleX(1)";
    void fill.offsetWidth;
    fill.style.transition = "transform 10s linear";
    requestAnimationFrame(() => { fill.style.transform = "scaleX(0)"; });
  }
  tickStyleTrial();
}

function tickStyleTrial() {
  if (!styleTrial) return;
  const left = Math.max(0, styleTrial.deadline - Date.now());
  const num = $("#style-countdown-num");
  if (num) num.textContent = String(Math.ceil(left / 1000));
  if (left <= 0) revertStyleTrial(true);
}

/** @returns {boolean} whether a trial was active */
function endStyleTrial() {
  if (!styleTrial) return false;
  clearInterval(styleTrial.timerId);
  styleTrial = null;
  return true;
}

function confirmStyleTrial() {
  if (!endStyleTrial()) return;
  saveSettings(state.settings);
  closeOverlay("style-confirm-overlay");
  showToast("iOS style kept.");
}

/** @param {boolean} [auto] */
function revertStyleTrial(auto = false) {
  if (!styleTrial) return;
  const from = styleTrial.from;
  endStyleTrial();
  state.settings.uiStyle = from;
  applyStyle();
  closeOverlay("style-confirm-overlay");
  if (auto) showToast("Back to Notebook.");
}

/** User font choice (inter/rounded/hand), applied in both interface
 *  styles via the --font/--font-head tokens. "inter" keeps each style's
 *  own default (SF stack on iOS, Caveat headings on Notebook). */
function applyFont() {
  const font = ["rounded", "hand"].includes(state.settings.font) ? state.settings.font : "inter";
  document.documentElement.setAttribute("data-font", font);
  $$("[data-font-choice]").forEach(btn => btn.classList.toggle("is-active", /** @type {HTMLElement} */ (btn).dataset.fontChoice === font));
}

/** @param {string} value */
function setFont(value) {
  state.settings.font = value === "rounded" || value === "hand" ? value : "inter";
  saveSettings(state.settings);
  applyFont();
}

/** Map style: "color" (default, vivid province greens) or "sketch"
 *  (paper water, washed pencil fills, ink outlines) in any UI style. */
function applyMapStyle() {
  const style = state.settings.mapStyle === "sketch" ? "sketch" : "color";
  document.documentElement.setAttribute("data-mapstyle", style);
  $$("[data-map-style-choice]").forEach(btn => btn.classList.toggle("is-active", /** @type {HTMLElement} */ (btn).dataset.mapStyleChoice === style));
  refreshMapPalettes();
}

/** @param {string} value */
function setMapStyle(value) {
  state.settings.mapStyle = value === "sketch" ? "sketch" : "color";
  saveSettings(state.settings);
  applyMapStyle();
}

/** Smart POV: aspect-aware scope framing with balanced padding and
 *  portrait rotation. Remounts the live maps so base extents rebuild. */
function applySmartPov() {
  const on = state.settings.smartPov !== false;
  document.documentElement.setAttribute("data-smartpov", on ? "on" : "off");
  const box = /** @type {HTMLInputElement|null} */ ($("#set-smartpov"));
  if (box) box.checked = on;
}

async function remountMapsForSmartPov() {
  if (state.reviewMap) await mountReviewMap();
  if (state.quizMap && state.session) {
    const s = state.session;
    const code = s.mode === "pin" || s.mode === "type" ? s.regionCode : null;
    await mountQuizMap(code, s.items || []);
    renderQuestion();
  }
}

/** Rebuild canvas palettes so map tokens follow the interface style
 *  (Notebook paper water/ink) without a reload. */
function refreshMapPalettes() {
  $$(".map").forEach(el => {
    const view = /** @type {any} */ (el).__mapView;
    if (view && typeof view.refreshPalette === "function") { view.refreshPalette(); view.draw(); }
  });
}

let audioCtx = /** @type {AudioContext|null} */ (null);
/** @type {AudioBuffer|null} */
let noiseBuffer = null;

/** Create/resume the shared AudioContext. Browsers start it suspended
 *  unless created inside a user gesture, and a suspended context is
 *  silent forever — so every sound call resumes it first. */
function ensureAudio() {
  if (!state.settings.sound) return null;
  try {
    audioCtx = audioCtx || new (window.AudioContext || /** @type {any} */ (window).webkitAudioContext)();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch (_) { return null; }
}

/** @param {number} freq @param {number} [duration] @param {OscillatorType} [type] @param {number} [gain] */
function tone(freq, duration = 0.1, type = "sine", gain = 0.05) {
  const ctx = ensureAudio();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (_) { /* audio is optional */ }
}

/** Filtered noise burst — the pencil/paper texture for Notebook sounds.
 * @param {number} duration @param {number} freq @param {BiquadFilterType} type @param {number} gain @param {number} [sweepTo] */
function playNoise(duration, freq, type, gain, sweepTo) {
  const ctx = ensureAudio();
  if (!ctx) return;
  try {
    if (!noiseBuffer) {
      const len = Math.floor(ctx.sampleRate * 0.4);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, ctx.currentTime);
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, ctx.currentTime + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    src.connect(filter).connect(g).connect(ctx.destination);
    src.start();
    src.stop(ctx.currentTime + duration);
  } catch (_) { /* audio is optional */ }
}

/** Style-matched feedback sounds: clean system blips on iOS, pencil
 *  scratch + soft tap on Notebook. @param {boolean} good */
function playFeedback(good) {
  if (!state.settings.sound) return;
  if (document.documentElement.getAttribute("data-style") === "performance") {
    if (good) {
      playNoise(0.16, 1400, "bandpass", 0.1, 2600);
      setTimeout(() => tone(660, 0.07, "sine", 0.05), 70);
    } else {
      playNoise(0.12, 420, "lowpass", 0.16);
      tone(140, 0.12, "sine", 0.08);
    }
    return;
  }
  if (good) { tone(880, 0.1); setTimeout(() => tone(1175, 0.12), 80); }
  else tone(220, 0.16, "triangle", 0.06);
}

/** Short spring pop for a value that changed. @param {Element|null} el */
function bump(el) {
  if (!el || state.settings.reduceMotion || state.settings.uiStyle === "performance" || typeof (/** @type {any} */ (el)).animate !== "function") return;
  /** @type {any} */ (el).animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.16)" }, { transform: "scale(1)" }],
    { duration: 260, easing: "cubic-bezier(.34, 1.4, .64, 1)" }
  );
}

/** Short staggered rise for a freshly rendered group (choices, dock).
 *  @param {NodeListOf<Element>|Element[]} els */
function staggerIn(els) {
  if (state.settings.reduceMotion || state.settings.uiStyle === "performance") return;
  [...els].forEach((el, i) => {
    if (typeof (/** @type {any} */ (el)).animate !== "function") return;
    /** @type {any} */ (el).animate(
      [{ transform: "translateY(10px)", opacity: "0" }, { transform: "none", opacity: "1" }],
      { duration: 320, delay: i * 45, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" }
    );
  });
}

/** @param {boolean} good */
function haptic(good) {
  try {
    // Avoid browser policy warnings when there is no real user gesture.
    if (!navigator.vibrate || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    navigator.vibrate(good ? 8 : [12, 40, 12]);
  } catch (_) { /* unsupported */ }
}

/* ------------------------------------------------------------------ */
/* Navigation                                                         */
/* ------------------------------------------------------------------ */

const SCREENS = ["home", "select", "review", "quiz", "results"];
let currentScreen = "home";

/** @type {any} */
let viewTransition = null;

/** @param {string} name */
function show(name) {
  const fromIndex = SCREENS.indexOf(currentScreen);
  const toIndex = SCREENS.indexOf(name);
  document.documentElement.dataset.navDir = toIndex < fromIndex ? "back" : "forward";
  currentScreen = name;
  const update = () => {
    for (const screen of SCREENS) {
      const el = $(`#screen-${screen}`);
      if (el) el.classList.toggle("is-active", screen === name);
    }
    document.body.classList.toggle("is-quizzing", name === "quiz");
    const header = document.querySelector(".app-header");
    if (header) /** @type {HTMLElement} */ (header).hidden = name !== "home";
    window.scrollTo(0, 0);
  };
  const reduce = state.settings.reduceMotion || state.settings.uiStyle === "performance" || document.documentElement.getAttribute("data-motion") === "reduce";
  if (document.startViewTransition && !reduce && !viewTransition) {
    viewTransition = document.startViewTransition(update);
    viewTransition.finished.finally(() => { viewTransition = null; });
  } else {
    update();
  }
}

/* ------------------------------------------------------------------ */
/* Overlays                                                           */
/* ------------------------------------------------------------------ */

/** @param {string} id */
function openOverlay(id) {
  const el = $(`#${id}`);
  if (!el) return;
  state.focusReturn = document.activeElement;
  el.hidden = false;
  document.body.style.overflow = "hidden";
  setBackgroundInert(true);
  const focusable = /** @type {HTMLElement|null} */ (el.querySelector("input, button"));
  if (focusable) focusable.focus();
}

/** @param {string} id */
function closeOverlay(id) {
  const el = $(`#${id}`);
  if (!el) return;
  el.hidden = true;
  if (!$$(".overlay").some(o => !o.hidden)) {
    document.body.style.overflow = "";
    setBackgroundInert(false);
  }
  const back = state.focusReturn;
  state.focusReturn = null;
  if (back && typeof (/** @type {HTMLElement} */ (back)).focus === "function" && document.contains(back)) {
    /** @type {HTMLElement} */ (back).focus();
  }
}

/**
 * Background content can't receive focus while a modal is open.
 * `inert` is ignored by browsers that don't support it, so this degrades.
 * @param {boolean} inert
 */
function setBackgroundInert(inert) {
  for (const node of [$("#main"), document.querySelector(".app-header")]) {
    if (node) /** @type {any} */ (node).inert = inert;
  }
}

let toastTimer = 0;
/** @param {string} message */
function showToast(message) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  requestAnimationFrame(() => el.classList.add("is-show"));
  toastTimer = setTimeout(() => {
    el.classList.remove("is-show");
    setTimeout(() => { el.hidden = true; }, 240);
  }, 2600);
}

/** @type {((value: boolean) => void) | null} */
let confirmResolver = null;

/**
 * @param {string} title @param {string} message @param {string} [confirmLabel]
 * @returns {Promise<boolean>}
 */
function askConfirm(title, message, confirmLabel = "Yes, continue") {
  return new Promise(resolve => {
    confirmResolver = resolve;
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    $("#confirm-yes").textContent = confirmLabel;
    openOverlay("confirm-overlay");
  });
}

/** @param {boolean} value */
function resolveConfirm(value) {
  closeOverlay("confirm-overlay");
  const resolve = confirmResolver;
  confirmResolver = null;
  if (resolve) resolve(value);
}

function anyOverlayOpen() {
  return $$(".overlay").find(o => !o.hidden) || null;
}

/* ------------------------------------------------------------------ */
/* Region list                                                        */
/* ------------------------------------------------------------------ */

function renderRegionList() {
  const list = $("#region-list");
  if (!list) return;
  const openAll = window.matchMedia("(min-width: 700px)").matches;
  list.innerHTML = regionsByIsland().map((group, index) => `
    <div class="region-group ${openAll || index === 0 ? "is-open" : ""}" data-island="${esc(group.island)}">
      <button class="region-group-head" type="button" aria-expanded="${openAll || index === 0}">
        ${esc(group.island)} <span>${group.codes.length} regions</span>
        <svg class="icon"><use href="#i-next"/></svg>
      </button>
      <div class="region-group-body">
        ${group.codes.map(code => {
          const region = REGIONS[code];
          return `<button class="region-option" type="button" data-region="${code}">
            <span class="region-code">${esc(code)}</span>
            <span class="region-text"><strong>${esc(region.name)}</strong><span>${region.items.length} provinces${code === "NCR" ? " / cities" : ""}</span></span>
          </button>`;
        }).join("")}
      </div>
    </div>`).join("");
}

/* ------------------------------------------------------------------ */
/* Setup screen                                                       */
/* ------------------------------------------------------------------ */

/** @param {"pin"|"type"|"guess"|"marathon"|"review"} mode */
function openSetup(mode) {
  state.mode = mode;
  state.returnScreen = "select";
  const [title, sub] = SETUP_COPY[mode];
  $("#select-title").textContent = title;
  $("#select-sub").textContent = sub;
  $("#setup-playstyle").hidden = mode === "review";
  $("#setup-guess").hidden = mode !== "guess";
  $("#setup-regions").hidden = mode === "guess";
  $("#region-list").hidden = mode === "marathon";
  $("#btn-start-marathon").hidden = mode !== "marathon";
  const phOption = /** @type {HTMLElement|null} */ (document.querySelector(".region-option-all"));
  if (phOption) phOption.hidden = mode === "marathon";
  $("#time-options").hidden = state.playStyle !== "speedrun";
  show("select");
}

/** @param {string} code */
async function pickRegion(code) {
  state.regionCode = code;
  if (state.mode === "marathon") {
    await startQuiz({ mode: "marathon", regionCode: "ALL", playStyle: state.playStyle, seconds: state.seconds });
    return;
  }
  if (state.mode === "review") {
    await openReview(code, { preview: false });
    return;
  }
  await openReview(code, { preview: true });
}

/* ------------------------------------------------------------------ */
/* Review map                                                         */
/* ------------------------------------------------------------------ */

/**
 * @param {string} code region code or ALL
 * @param {{ preview: boolean }} options
 */
async function openReview(code, options) {
  state.previewMode = options.preview;
  const backBtn = document.querySelector('#screen-review [data-action="review-back"]');
  if (backBtn) backBtn.setAttribute("aria-label", options.preview ? "Back to region select" : state.session ? "Back to quiz" : "Back home");
  state.regionCode = code;
  state.reviewCodes = code === "ALL" ? Object.keys(REGIONS) : [code];
  state.reviewSelected = null;
  show("review");
  $("#review-title").textContent = regionLabel(code);
  $("#review-sub").textContent = options.preview ? "Study the map, then start when ready." : "Tap a province to see its capital.";
  $("#btn-review-start").hidden = !options.preview;
  $("#review-info").innerHTML = `<div class="review-info-empty">Tap a province on the map.</div>`;
  try {
    await mountReviewMap();
  } catch (err) {
    console.warn("[Lakbay] review map failed", err);
    $("#review-info").innerHTML = `<div class="review-info-empty">Could not load this map. Check your connection and try again.</div>`;
  }
  renderRegionNav();
  renderIslandChips();
}

/** Cinematic entry: start wide and ease into the framed scope. @param {MapView} map */
function zoomInEntry(map) {
  const b = typeof map.fittedBase === "function" ? map.fittedBase() : map.base;
  map.view = { x: b.x - b.w * 0.18, y: b.y - b.h * 0.18, w: b.w * 1.35, h: b.h * 1.35 };
  map.animateTo({ ...b }, 520);
}

async function mountReviewMap() {
  // Switching scope (chips/provinces) invalidates any previous selection.
  state.reviewSelected = null;
  const infoEl = $("#review-info");
  if (infoEl) infoEl.innerHTML = `<div class="review-info-empty">Tap a province on the map.</div>`;
  const codes = state.reviewCodes;
  const isWhole = codes.length >= Object.keys(REGIONS).length;
  const activeCode = codes.length === 1 ? codes[0] : null;
  // A focused scope (region or island) keeps the whole country for context,
  // dimmed around it, and frames the scope itself.
  const mapCodes = isWhole ? codes : Object.keys(REGIONS);
  const geo = await getGeoForCodes(mapCodes);
  const items = codes.flatMap(code => REGIONS[code].items.map(item => ({ ...item, regionCode: code })));
  const scopeNames = isWhole ? [] : codes.flatMap(code => REGIONS[code].items.map(item => item.p));
  if (state.reviewMap) {
    // Reuse the live map: re-dim for the new scope and fly the camera there
    // (zoom out to frame both ends, travel, then zoom in). No fade/remount.
    const existing = state.reviewMap;
    existing.dimRegions(codes);
    const targetBase = existing.computeBase(scopeNames, { bounds: isWhole ? PH_BOUNDS : null, clip: null, scopeCodes: codes });
    existing.flyTo(targetBase);
    return;
  }
  const map = new MapView($("#review-map"), {
    interactive: true,
    hint: "Drag to pan · pinch or scroll to zoom",
    provinceColors: PROVINCE_COLORS,
    provinceGreens: PROVINCE_GREENS,
    onPick: selectProvince,
    onBlank: clearReviewSelection
  });
  map.setFeatures(geo.features, {
    labels: items.map(item => ({ name: item.p, lng: item.lng, lat: item.lat })),
    // Like v1: a focused scope shows every name; the whole-country view
    // declutters automatically as you zoom.
    showLabels: isWhole ? "auto" : true,
    focus: scopeNames,
    // Only the multi-region view needs the official frame; a focused scope
    // must show ALL of its geometry (declared bounds can be too tight).
    bounds: isWhole ? PH_BOUNDS : null,
    clip: PH_BOUNDS
  });
  if (!isWhole) map.dimRegions(codes);
  // Dimmed regions are disabled everywhere, review included: a province
  // outside the focused region becomes tappable only after the focus moves
  // there via the region chips/list.
  state.reviewMap = map;
  zoomInEntry(map);
}

function renderRegionNav() {
  const nav = $("#review-region-nav");
  const codes = state.reviewCodes;
  const isWhole = codes.length >= Object.keys(REGIONS).length;
  const single = codes.length === 1 ? codes[0] : null;
  // Scope lock: an island (or a single region's island) only enables its own
  // region chips; PH always stays available as the escape back to everything.
  const group = GROUPS.find(g => g.codes.length === codes.length && g.codes.every(c => codes.includes(c)));
  const scopeGroup = group || (single ? GROUPS.find(g => g.codes.includes(single)) : null);
  const allowed = isWhole || !scopeGroup ? null : new Set(scopeGroup.codes);
  /** @param {string} code @param {string} label @param {string} [title] */
  const chip = (code, label, title = "") => {
    const disabled = code !== "ALL" && allowed && !allowed.has(code);
    const active = code === "ALL" ? isWhole : code === single;
    return `<button class="chip ${active ? "is-active" : ""}" type="button" data-review-region="${code}" title="${esc(title)}"${disabled ? " disabled" : ""}>${esc(label)}</button>`;
  };
  const ordered = GROUPS.flatMap(group => group.codes).filter(code => REGIONS[code]);
  // Scope-locked: only the active island's codes render (PH + that island
  // fills one clean row). Out-of-scope regions stay one tap away via the
  // island segmented control above instead of a row of dead disabled chips.
  const visible = allowed ? ordered.filter(code => allowed.has(code)) : ordered;
  nav.innerHTML =
    chip("ALL", "PH", "Whole Philippines") +
    visible.map(code => chip(code, code, REGIONS[code].name)).join("");
}

function renderIslandChips() {
  const group = GROUPS.find(g => g.codes.length === state.reviewCodes.length && g.codes.every(c => state.reviewCodes.includes(c)));
  const island = group ? group.label
    : state.reviewCodes.length === 1 ? regionIsland(state.reviewCodes[0])
    : "ALL";
  $$("#island-chips .chip").forEach(chip => chip.classList.toggle("is-active", chip.getAttribute("data-island") === island));
  layoutIslandThumb();
}

/** Sliding segmented thumb behind the active island chip. First placement
 *  is transition-free; after that it springs between segments and tracks
 *  container resizes (the review screen is display:none until opened). */
function layoutIslandThumb() {
  const wrap = $("#island-chips");
  const thumb = $("#island-seg-thumb");
  const active = wrap?.querySelector(".chip.is-active");
  if (!wrap || !thumb || !active || !active.offsetWidth) return;
  const first = !thumb.dataset.placed;
  if (first) thumb.style.transition = "none";
  wrap.classList.add("has-thumb");
  thumb.style.width = `${active.offsetWidth}px`;
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  if (first) {
    thumb.dataset.placed = "1";
    requestAnimationFrame(() => { thumb.style.transition = ""; });
  }
}

/** Sliding thumb behind the active button of any .seg control — the same
 *  system as the island segmented control, so every segmented selection in
 *  the app moves the same way. Thumb elements are created lazily; first
 *  placement is transition-free (containers start display:none). */
function layoutSegThumb(seg) {
  if (!(seg instanceof HTMLElement)) return;
  const active = seg.querySelector(".seg-btn.is-active");
  if (!active || !active.offsetWidth) return;
  let thumb = seg.querySelector(":scope > .seg-thumb");
  if (!thumb) {
    thumb = document.createElement("span");
    thumb.className = "seg-thumb";
    thumb.setAttribute("aria-hidden", "true");
    seg.prepend(thumb);
  }
  const first = !thumb.dataset.placed;
  if (first) thumb.style.transition = "none";
  seg.classList.add("has-thumb");
  thumb.style.width = `${active.offsetWidth}px`;
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  if (first) {
    thumb.dataset.placed = "1";
    requestAnimationFrame(() => { thumb.style.transition = ""; });
  }
}

function layoutAllSegThumbs() {
  $$(".seg").forEach(layoutSegThumb);
}

/** FLIP for review scope switches: Luzon (1 nav row, tall map) <-> All
 *  (2 nav rows, shorter map) used to snap. Capture heights before the
 *  re-render, then scaleY-morph map + nav to their new heights while the
 *  canvas camera flight runs. */
function captureReviewLayout() {
  const map = $(".map-review");
  const nav = $("#review-region-nav");
  if (!map || !nav) return null;
  return { mapH: map.getBoundingClientRect().height, navH: nav.getBoundingClientRect().height };
}

/** @param {{mapH: number, navH: number}|null} prev */
function playReviewLayoutFlip(prev) {
  if (!prev || state.settings.reduceMotion || state.settings.uiStyle === "performance") return;
  const map = $(".map-review");
  const nav = $("#review-region-nav");
  if (!map || !nav) return;
  /** @param {HTMLElement} el @param {number} fromH */
  const morph = (el, fromH) => {
    const toH = el.getBoundingClientRect().height;
    if (!toH || Math.abs(toH - fromH) < 2) return;
    el.animate(
      [{ transform: `scaleY(${fromH / toH})` }, { transform: "none" }],
      { duration: 520, easing: "cubic-bezier(.32,.72,0,1)" }
    );
  };
  morph(/** @type {HTMLElement} */ (map), prev.mapH);
  morph(nav, prev.navH);
  const title = $("#review-title");
  title?.animate(
    [{ transform: "translateY(8px)", opacity: "0" }, { transform: "none", opacity: "1" }],
    { duration: 300, easing: "cubic-bezier(.22,1,.36,1)" }
  );
}

/** Tap on water/blank in review: undo only the map action (selection + view). */
function clearReviewSelection() {
  if (!state.reviewMap) return;
  state.reviewMap.clearStates();
  state.reviewMap.clearMarkers();
  state.reviewSelected = null;
  const info = $("#review-info");
  if (info) info.innerHTML = `<div class="review-info-empty">Tap a province on the map.</div>`;
  state.reviewMap.animateTo(state.reviewMap.fittedBase(), 320);
}

/** @param {string} name */
function selectProvince(name) {
  const previous = state.reviewSelected;
  state.reviewSelected = name;
  if (state.reviewMap) {
    state.reviewMap.clearStates();
    state.reviewMap.clearMarkers();
    state.reviewMap.setState(name, "selected");
    if (previous && previous !== name) state.reviewMap.showLabel(previous, false);
    state.reviewMap.showLabel(name, true);
    state.reviewMap.focusFeature(name);
  }
  const item = Object.entries(REGIONS)
    .flatMap(([code, region]) => region.items.map(it => ({ ...it, regionCode: code })))
    .find(it => namesMatch(name, it.p));
  // While focused on one region, tapping a neighbour switches the focus there.
  if (item && state.reviewCodes.length === 1 && state.reviewCodes[0] !== item.regionCode) {
    state.reviewCodes = [item.regionCode];
    state.regionCode = item.regionCode;
    $("#review-title").textContent = REGIONS[item.regionCode].name;
    if (state.reviewMap) state.reviewMap.dimRegions([item.regionCode]);
    renderRegionNav();
    renderIslandChips();
  }
  $("#review-info").innerHTML = item
    ? `<strong>${esc(item.p)}</strong> <span class="ri-capital">· capital ${esc(item.c)}</span>`
    : `<strong>${esc(name)}</strong>`;
  const infoEl = $("#review-info");
  if (infoEl && !state.settings.reduceMotion && state.settings.uiStyle !== "performance" && typeof infoEl.animate === "function") {
    infoEl.animate(
      [{ transform: "translateY(6px)", opacity: "0" }, { transform: "none", opacity: "1" }],
      { duration: 260, easing: "cubic-bezier(.22,1,.36,1)" }
    );
  }
}

/* ------------------------------------------------------------------ */
/* Quiz session                                                       */
/* ------------------------------------------------------------------ */

/** @param {any} config */
/** @param {number} ms */
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 3·2·1 pop countdown before a speedrun starts. */
async function runCountdown() {
  const overlay = $("#countdown-overlay");
  const num = $("#countdown-num");
  if (!overlay || !num) return;
  const reduce = state.settings.reduceMotion || document.documentElement.getAttribute("data-motion") === "reduce";
  overlay.hidden = false;
  for (const n of [3, 2, 1]) {
    num.textContent = String(n);
    num.style.animation = "none";
    void num.offsetWidth;
    num.style.animation = "";
    if (document.documentElement.getAttribute("data-style") === "performance") playNoise(0.07, 1800, "bandpass", 0.08);
    else tone(700, 0.08, "square", 0.035);
    await sleep(reduce ? 60 : 620);
  }
  overlay.hidden = true;
  if (document.documentElement.getAttribute("data-style") === "performance") {
    playNoise(0.2, 1200, "bandpass", 0.1, 2800);
    tone(660, 0.09, "sine", 0.05);
  } else tone(880, 0.12);
}

async function startQuiz(config) {
  const { mode, regionCode, playStyle, seconds, count, difficulty } = config;
  state.lastConfig = config;
  state.mode = mode;
  state.regionCode = regionCode;
  state.playStyle = playStyle || "normal";
  state.returnScreen = mode === "pin" || mode === "type" ? "review" : "select";
  stopTimer();

  if (mode === "marathon") {
    await startMarathon(config);
    return;
  }

  const items = itemsForRegion(regionCode);
  let questions = [];
  let mapCodes = regionCode === "ALL" ? Object.keys(REGIONS) : [regionCode];

  if (mode === "pin") {
    const geo = await getGeoForCodes(mapCodes);
    const usable = items.filter(item => findFeature(geo, item.p));
    if (import.meta && location.hostname === "localhost") reportUnmatched(geo, items);
    questions = makePinQuestions(usable, { shuffleOn: state.settings.shuffle });
  } else if (mode === "type") {
    questions = makeTypeQuestions(items, { shuffleOn: state.settings.shuffle });
  } else {
    questions = makeGuessQuestions(items, { count, difficulty, shuffleOn: true });
  }

  if (!questions.length) {
    showToast("No questions available for this region yet.");
    return;
  }

  state.session = {
    mode, regionCode, playStyle: state.playStyle,
    questions, index: 0, correct: 0, missed: [],
    locked: false, attempts: 0,
    seconds: seconds || 0, secondsLeft: seconds || 0,
    startedAt: Date.now()
  };

  $("#quiz-timer").hidden = state.playStyle !== "speedrun";
  $("#quiz-actions").hidden = false;
  syncQuizActions(mode);
  $("#answer-dock").hidden = true;
  $("#choice-list").hidden = true;
  setFeedbackShown(false);
  $("#quiz-map").hidden = true;
  $("#quiz-stage").classList.remove("has-map", "has-choices");
  if (mode === "guess") $("#quiz-stage").classList.add("has-choices");

  show("quiz");
  renderQuizTop();

  if (mode === "pin" || mode === "type" || mode === "guess") {
    try {
      await mountQuizMap(regionCode === "ALL" ? null : regionCode, mode === "guess" ? allItems() : items);
    } catch (err) {
      console.warn("[Lakbay] map load failed", err);
      state.session = null;
      show(state.returnScreen || "home");
      showToast("Could not load the map. Check your connection and try again.");
      return;
    }
  }

  if (state.playStyle === "speedrun" && seconds) {
    state.countdownActive = true;
    await runCountdown();
    state.countdownActive = false;
    startTimer();
  }
  renderQuestion();
}

/** @param {any} config */
async function startMarathon(config) {
  const items = allItems();
  const codes = Object.keys(REGIONS);
  state.session = {
    mode: "marathon", regionCode: "ALL", playStyle: config.playStyle || "normal",
    items, remaining: items.slice(), found: [], correct: 0,
    seconds: config.seconds || 0, secondsLeft: config.seconds || 0,
    startedAt: Date.now(), locked: false
  };
  $("#quiz-timer").hidden = state.session.playStyle !== "speedrun";
  $("#quiz-actions").hidden = false;
  syncQuizActions("marathon");
  setFeedbackShown(false);
  $("#choice-list").hidden = true;
  show("quiz");
  renderQuizTop();
  try {
    await mountQuizMap(null, items);
  } catch (err) {
    console.warn("[Lakbay] marathon map failed", err);
    state.session = null;
    state.quizMap = null;
    show("home");
    showToast("Could not load the map. Check your connection and try again.");
    return;
  }
  if (state.session.playStyle === "speedrun" && state.session.seconds) {
    state.countdownActive = true;
    await runCountdown();
    state.countdownActive = false;
    startTimer();
  }
  renderMarathon();
}

/**
 * @param {string[]} codes
 * @param {{ p: string, c: string, lat: number, lng: number }[]} items
 */
async function mountQuizMap(focusCode, items) {
  // Always draw the whole country; a regional quiz dims everything outside
  // the active region and frames it, so learners keep the geographic context.
  const codes = Object.keys(REGIONS);
  const geo = await getGeoForCodes(codes);
  if (state.quizMap) state.quizMap.destroy();
  $("#quiz-map").hidden = false;
  $("#quiz-stage").classList.add("has-map");
  const activeNames = focusCode ? (REGIONS[focusCode] ? REGIONS[focusCode].items.map(item => item.p) : []) : [];
  const map = new MapView($("#quiz-map"), {
    interactive: state.session && (state.session.mode === "pin" || state.session.mode === "guess"),
    hint: "Drag to pan · pinch to zoom",
    provinceColors: PROVINCE_COLORS,
    provinceGreens: PROVINCE_GREENS,
    menu: true,
    onMenu: () => toggleQuizMenu(),
    onPick: name => handlePinPick(name)
  });
  map.setFeatures(geo.features, {
    labels: items.map(item => ({ name: item.p, lng: item.lng, lat: item.lat })),
    showLabels: false,
    // Frame the region (clamped to the zoom-out limit) and dim the rest.
    focus: activeNames,
    // Whole-country view keeps the official frame; a single region uses its
    // own full extent so nothing is cut off at the default zoom.
    bounds: focusCode ? null : PH_BOUNDS,
    clip: PH_BOUNDS
  });
  if (activeNames.length) map.dimRegions([focusCode]);
  if (focusCode && map.hintEl) map.hintEl.textContent = `Tap inside ${focusCode} · drag to pan`;
  zoomInEntry(map);
  state.quizMap = map;
}

function renderQuizTop() {
  const s = state.session;
  if (!s) return;
  if (s.mode === "marathon") {
    $("#quiz-progress").textContent = `${s.found.length} / ${s.items.length}`;
    $("#quiz-score").textContent = "Marathon";
  } else {
    $("#quiz-progress").textContent = `${s.index + 1} / ${s.questions.length}`;
    $("#quiz-score").textContent = `Score ${s.correct}`;
  }
  const fill = $("#quiz-progress-fill");
  if (fill) {
    const pct = s.mode === "marathon"
      ? (s.found.length / Math.max(1, s.items.length)) * 100
      : ((s.index + 1) / Math.max(1, s.questions.length)) * 100;
    fill.style.width = `${pct}%`;
  }
  updateTimerUI();
}

function currentQuestion() {
  const s = state.session;
  if (!s || !s.questions) return null;
  return s.questions[s.index] || null;
}

function renderQuestion() {
  const s = state.session;
  const q = currentQuestion();
  if (!q) { finishQuiz(); return; }
  s.locked = false;
  s.attempts = 0;
  hideAssists();
  setFeedbackShown(false);
  const promptEl = $("#quiz-prompt");
  if (promptEl) {
    // Restart the pop animation for each new question.
    promptEl.style.animation = "none";
    void promptEl.offsetWidth;
    promptEl.style.animation = "";
  }
  $("#q-kicker").textContent = q.kicker;
  $("#q-text").textContent = q.prompt;
  renderQuizTop();

  if (q.kind === "pin") {
    if (state.quizMap) {
      state.quizMap.unlock();
      state.quizMap.clearStates();
      state.quizMap.clearMarkers();
      state.quizMap.showAllLabels(false);
    }
    $("#btn-hint").hidden = false;
    $("#btn-reveal").hidden = false;
    syncActionsBarVisibility();
    $("#answer-dock").hidden = true;
    $("#choice-list").hidden = true;
  } else if (q.kind === "type") {
    // Exact-location cue while answering: highlight the province when the
    // capital is asked for; drop a dot on the capital when the province is.
    if (state.quizMap) {
      state.quizMap.clearStates();
      state.quizMap.clearMarkers();
      state.quizMap.showAllLabels(false);
      if (q.ask === "capital") state.quizMap.setState(q.item.p, "cue");
      else state.quizMap.addMarker("question", q.item.lng, q.item.lat);
    }
    renderTypeDock();
  } else {
    // Guess gets the same assists as pin: staged hint + reveal below.
    s.hintLevel = 0;
    const hintEl = $("#q-hint");
    if (hintEl) { hintEl.hidden = true; hintEl.textContent = ""; }
    $("#btn-hint").hidden = false;
    $("#btn-reveal").hidden = false;
    syncActionsBarVisibility();
    // Visualize on the mini-map: fly to the item's island (so the cue is
    // actually visible) and cue the exact province (no picking).
    if (state.quizMap) {
      state.quizMap.clearStates();
      const islandCodes = (GROUPS.find(g => g.codes.includes(q.item.regionCode)) || { codes: [] }).codes;
      const islandItems = islandCodes.flatMap(c => (REGIONS[c] ? REGIONS[c].items.map(it => it.p) : []));
      const target = state.quizMap.computeBase(islandItems, { scopeCodes: islandCodes });
      state.quizMap.flyTo(target);
      state.quizMap.addMarker("question", q.item.lng, q.item.lat);
    }
    renderChoices(q);
  }
}

function renderTypeDock() {
  // Type mode gets the same assists as pin/guess: staged hint + reveal.
  const s = state.session;
  if (s) s.hintLevel = 0;
  const hintEl = $("#q-hint");
  if (hintEl) { hintEl.hidden = true; hintEl.textContent = ""; }
  $("#btn-hint").hidden = false;
  $("#btn-reveal").hidden = false;
  syncActionsBarVisibility();
  $("#answer-dock").hidden = false;
  $("#choice-list").hidden = true;
  const input = /** @type {HTMLInputElement} */ ($("#type-input"));
  input.value = "";
  input.disabled = false;
  input.placeholder = "Type your answer…";
  $("#type-submit").removeAttribute("disabled");
  $("#type-attempts").textContent = "3 tries";
  staggerIn([input.closest(".type-row") || input, $("#type-attempts")].filter(Boolean));
  input.focus();
}

/** @param {any} q */
function renderChoices(q) {
  $("#quiz-stage").classList.toggle("has-choices", !!state.quizMap);
  $("#answer-dock").hidden = true;
  const list = $("#choice-list");
  list.hidden = false;
  list.innerHTML = q.choices.map((code, index) => {
    const region = REGIONS[code];
    return `<button class="choice-btn" type="button" data-choice="${code}">
      <span>${esc(region ? region.name : code)}</span><span class="pill">${index + 1}</span>
    </button>`;
  }).join("");
  staggerIn(list.querySelectorAll(".choice-btn"));
}

/** @param {string} name */
function handlePinPick(name) {
  const s = state.session;
  const q = currentQuestion();
  if (!s || !q || s.locked || state.countdownActive || q.kind !== "pin") return;
  const correct = namesMatch(name, q.answer);
  s.locked = true;
  $("#choice-list").hidden = true;
  if (state.quizMap) {
    state.quizMap.lock();
    state.quizMap.setState(name, correct ? "correct" : "wrong");
    if (!correct) state.quizMap.setState(q.answer, "found");
    state.quizMap.showLabel(q.answer, true);
  }
  hideAssists();
  if (correct) {
    s.correct++;
  } else {
    s.missed.push(q.answer);
  }
  renderQuizTop();
  showFeedback(correct, correct ? "Correct." : `That is ${name}. The answer is ${q.answer}.`);
}

function submitType() {
  const s = state.session;
  const q = currentQuestion();
  if (!s || !q || s.locked || q.kind !== "type") return;
  const input = /** @type {HTMLInputElement} */ ($("#type-input"));
  const value = input.value.trim();
  if (!value) return;
  if (checkTypedAnswer(q.item, q.ask, value)) {
    s.locked = true;
    s.correct++;
    if (state.quizMap) state.quizMap.setState(q.item.p, "correct");
    input.disabled = true;
    $("#type-submit").setAttribute("disabled", "");
    hideAssists();
    renderQuizTop();
    showFeedback(true, `Correct - ${q.expected}.`);
    return;
  }
  s.attempts++;
  if (s.attempts >= 3) {
    s.locked = true;
    s.missed.push(`${q.prompt} → ${q.expected}`);
    if (state.quizMap) state.quizMap.setState(q.item.p, "found");
    input.disabled = true;
    $("#type-submit").setAttribute("disabled", "");
    hideAssists();
    playFeedback(false);
    $("#type-attempts").textContent = "";
    showFeedback(false, `The answer is ${q.expected}.`);
  } else {
    playFeedback(false);
    $("#type-attempts").textContent = `${3 - s.attempts} ${3 - s.attempts === 1 ? "try" : "tries"} left`;
    input.select();
  }
}

/** @param {string} code */
function submitChoice(code) {
  const s = state.session;
  const q = currentQuestion();
  if (!s || !q || s.locked || q.kind !== "guess") return;
  s.locked = true;
  const correct = code === q.correct;
  $$("#choice-list .choice-btn").forEach(btn => {
    const el = /** @type {HTMLElement} */ (btn);
    el.disabled = true;
    if (el.dataset.choice === q.correct) el.classList.add("is-correct");
    else if (el.dataset.choice === code && !correct) el.classList.add("is-wrong");
  });
  if (correct) s.correct++;
  else s.missed.push(`${q.prompt} → ${regionLabel(q.correct)}`);
  if (state.quizMap) {
    state.quizMap.clearMarkers();
    for (const it of itemsForRegion(q.correct)) state.quizMap.setState(it.p, "found");
  }
  hideAssists();
  renderQuizTop();
  showFeedback(correct, correct ? "Correct." : `It is in ${regionLabel(q.correct)}.`);
}

/** @param {boolean} good @param {string} message */
/** @param {boolean} shown */
function setFeedbackShown(shown) {
  const box = $("#feedback");
  if (!box) return;
  box.classList.toggle("is-shown", shown);
  box.setAttribute("aria-hidden", String(!shown));
}

function showFeedback(good, message) {
  const s = state.session;
  const box = $("#feedback");
  setFeedbackShown(true);
  box.classList.toggle("is-good", good);
  box.classList.toggle("is-bad", !good);
  const parts = message.split(". ").filter(Boolean);
  $("#feedback-text").innerHTML = parts.map((part, i) =>
    `<span class="fb-part" style="animation-delay:${i * 0.14}s">${esc(part)}${i < parts.length - 1 ? "." : ""}</span>`
  ).join(" ");
  const next = /** @type {HTMLElement} */ ($("#feedback-next"));
  next.hidden = !!s && s.mode === "marathon";
  next.textContent = s && s.questions && s.index + 1 >= s.questions.length ? "See results" : "Next";
  playFeedback(good);
  haptic(good);
  if (good) bump($("#quiz-score"));
  clearTimeout(state.autoNextTimer);
  if ((good && state.settings.autoNext) || (!good && state.settings.autoNextWrong)) {
    state.autoNextTimer = setTimeout(nextQuestion, good ? 750 : 1500);
  }
}

/** Quiz action bar adapts to the mode: Guess has no map to review. @param {string} mode */
function syncQuizActions(mode) {
  const label = mode === "guess" ? "Change difficulty" : "Change region";
  document.querySelectorAll('#quiz-actions [data-action="quiz-review"], #menu-review')
    .forEach(b => { /** @type {HTMLElement} */ (b).hidden = mode === "guess"; });
  const changeBtn = document.querySelector('#quiz-actions [data-action="quit-quiz"]');
  if (changeBtn) changeBtn.textContent = label;
  const menuChange = document.querySelector("#menu-change");
  if (menuChange) menuChange.textContent = label;
  const menuList = document.querySelector("#menu-list");
  if (menuList) menuList.hidden = mode !== "pin";
  toggleQuizMenu(false);
  syncActionsBarVisibility();
}

/** @param {boolean} [force] */
function toggleQuizMenu(force) {
  const menu = $("#quiz-menu");
  if (!menu) return;
  const open = force !== undefined ? force : menu.hidden;
  menu.hidden = !open;
  const btn = document.querySelector("#quiz-map [data-menu]");
  if (btn) btn.setAttribute("aria-expanded", String(open));
}

/** Hide the whole actions bar when no button in it is visible (map modes
 *  after answering: Hint/Reveal/List hide and Review/Reset/Change live in
 *  the kebab menu — an empty strip with just a border line remained).
 *  The map height change is FLIP-animated so the canvas glides instead of
 *  snapping; transform-only, so it runs in Performance mode too. */
function syncActionsBarVisibility() {
  const bar = $("#quiz-actions");
  const mapEl = $("#quiz-map");
  if (!bar) return;
  const anyVisible = [...bar.querySelectorAll(".btn")].some(b => !b.hidden && getComputedStyle(b).display !== "none");
  const targetHidden = !anyVisible;
  if (bar.hidden === targetHidden) return;
  const canFlip = !!mapEl && !state.settings.reduceMotion && $("#screen-quiz")?.classList.contains("is-active");
  const beforeH = canFlip ? mapEl.getBoundingClientRect().height : 0;
  bar.hidden = targetHidden;
  if (canFlip && beforeH) {
    const afterH = mapEl.getBoundingClientRect().height;
    if (afterH && Math.abs(afterH - beforeH) > 2 && typeof mapEl.animate === "function") {
      mapEl.animate(
        [{ transform: `scaleY(${beforeH / afterH})` }, { transform: "none" }],
        { duration: 340, easing: "cubic-bezier(.22,1,.36,1)" }
      );
    }
  }
}

function hideAssists() {
  $("#btn-hint").hidden = true;
  $("#btn-reveal").hidden = true;
  syncActionsBarVisibility();
}

function nextQuestion() {
  const s = state.session;
  if (!s || !s.questions) return;
  clearTimeout(state.autoNextTimer);
  clearTimeout(state.hintTimer);
  s.index++;
  if (s.index >= s.questions.length) finishQuiz();
  else renderQuestion();
}

function renderMarathon() {
  const s = state.session;
  if (!s) return;
  hideAssists();
  $("#q-kicker").textContent = "Type any province or capital";
  $("#q-text").textContent = s.remaining.length ? "Fill the whole map" : "Complete";
  $("#answer-dock").hidden = false;
  $("#choice-list").hidden = true;
  const input = /** @type {HTMLInputElement} */ ($("#type-input"));
  input.value = "";
  input.placeholder = "e.g. Apayao or Kabugao";
  input.focus();
  $("#type-attempts").textContent = `${s.remaining.length} left · each hit lights up the map`;
  syncActionsBarVisibility();
  renderQuizTop();
}

function submitMarathon() {
  const s = state.session;
  if (!s || s.mode !== "marathon") return;
  const input = /** @type {HTMLInputElement} */ ($("#type-input"));
  const match = findMarathonMatch(input.value, s.remaining);
  if (!match) {
    playFeedback(false);
    $("#type-attempts").textContent = "Not on the list - check the spelling and try again.";
    input.select();
    return;
  }
  s.remaining = s.remaining.filter(item => item !== match);
  s.found.push(match);
  s.correct++;
  if (state.quizMap) {
    state.quizMap.setState(match.p, "found");
    state.quizMap.showLabel(match.p, true);
  }
  input.value = "";
  playFeedback(true);
  $("#type-attempts").textContent = `${s.remaining.length} left`;
  renderQuizTop();
  if (!s.remaining.length) finishQuiz();
}

/* ------------------------------------------------------------------ */
/* Timer                                                              */
/* ------------------------------------------------------------------ */

function startTimer() {
  stopTimer();
  const s = state.session;
  if (!s) return;
  // Deadline-based: background-tab throttling cannot stretch or shrink the run.
  s.endsAt = Date.now() + s.secondsLeft * 1000;
  updateTimerUI();
  state.timer = setInterval(() => {
    if (!state.session) { stopTimer(); return; }
    state.session.secondsLeft = Math.max(0, Math.round((state.session.endsAt - Date.now()) / 1000));
    updateTimerUI();
    if (state.session.secondsLeft <= 0) {
      stopTimer();
      finishQuiz();
    }
  }, 250);
}

function stopTimer() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

function updateTimerUI() {
  const s = state.session;
  const el = $("#quiz-timer");
  if (!s || !el) return;
  if (s.playStyle !== "speedrun") { el.hidden = true; return; }
  const left = Math.max(0, s.secondsLeft || 0);
  el.hidden = false;
  el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  el.classList.toggle("is-low", left <= 15);
}

/* ------------------------------------------------------------------ */
/* Finish + results                                                   */
/* ------------------------------------------------------------------ */

function finishQuiz() {
  const s = state.session;
  if (!s) return;
  stopTimer();
  const total = s.mode === "marathon" ? s.items.length : s.questions.length;
  const missed = s.mode === "marathon" ? s.remaining.map(item => item.p) : s.missed.slice();
  const entry = {
    id: newId(),
    at: Date.now(),
    mode: s.mode,
    region: s.mode === "marathon" ? "Whole Philippines" : regionLabel(s.regionCode),
    regionCode: s.regionCode,
    playStyle: s.playStyle,
    score: s.correct,
    total,
    missed
  };
  addHistory(entry);
  renderResults(entry);
  if (state.quizMap) { state.quizMap.destroy(); state.quizMap = null; }
  state.session = null;
  show("results");
}

/** @param {{ mode: string, region: string, score: number, total: number, missed: string[], playStyle: string }} entry */
function renderResults(entry) {
  const pct = entry.total ? Math.round((entry.score / entry.total) * 100) : 0;
  $("#results-eyebrow").textContent = `${MODE_LABEL[entry.mode] || entry.mode} · ${entry.region}${entry.playStyle === "speedrun" ? " · speedrun" : ""}`;
  $("#results-score").textContent = String(entry.score);
  if (!state.settings.reduceMotion && entry.score > 0) {
    const scoreEl = $("#results-score");
    const started = performance.now();
    /** @param {number} now */
    const tick = now => {
      const t = Math.min(1, (now - started) / 650);
      scoreEl.textContent = String(Math.round(entry.score * (1 - Math.pow(1 - t, 3))));
      if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  $("#results-total").textContent = `/ ${entry.total}`;
  $("#results-pct").textContent = `${pct}% · ${entry.missed.length} missed`;
  $("#results-breakdown").innerHTML = `
    <span class="pill good">${entry.score} correct</span>
    <span class="pill bad">${entry.missed.length} missed</span>
    <span class="pill">${pct}%</span>`;
  $("#results-missed").innerHTML = entry.missed.length
    ? `<h3>Review these</h3><ul>${entry.missed.slice(0, 14).map(name => `<li>${esc(name)}</li>`).join("")}</ul>`
    : `<p class="muted">Clean run. Nothing missed.</p>`;

  const card = $(".results-card");
  if (card) {
    card.querySelector(".confetti")?.remove();
    if (pct === 100 && !state.settings.reduceMotion) spawnConfetti(card);
  }
  const nextBtn = $("#results-next");
  const config = state.lastConfig;
  const canContinue = config && config.regionCode !== "ALL" && config.mode !== "marathon" && config.mode !== "guess";
  nextBtn.hidden = !canContinue;
  if (canContinue) nextBtn.dataset.nextCode = nextRegionCode(config.regionCode);
}

/** @param {string} code */
function nextRegionCode(code) {
  const order = GROUPS.flatMap(group => group.codes);
  const index = order.indexOf(code);
  return order[(index + 1) % order.length] || order[0];
}

/** @param {HTMLElement} card */
function spawnConfetti(card) {
  const colors = ["#c2410c", "#f4b63f", "#1f6f8b", "#2f6b3f", "#6b4fa0"];
  const wrap = document.createElement("div");
  wrap.className = "confetti";
  wrap.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 24; i++) {
    const bit = document.createElement("i");
    bit.style.setProperty("--x", `${Math.random() * 100}%`);
    bit.style.setProperty("--c", colors[i % colors.length]);
    bit.style.setProperty("--dx", `${(Math.random() - 0.5) * 170}px`);
    bit.style.setProperty("--rot", `${Math.round(Math.random() * 720 - 360)}deg`);
    bit.style.setProperty("--dur", `${1.4 + Math.random() * 1.1}s`);
    bit.style.setProperty("--delay", `${Math.random() * 0.3}s`);
    wrap.append(bit);
  }
  card.append(wrap);
  setTimeout(() => { if (wrap.isConnected) wrap.remove(); }, 3200);
}

/* ------------------------------------------------------------------ */
/* History                                                            */
/* ------------------------------------------------------------------ */

function renderHistory() {
  const entries = loadHistory();
  $("#history-list").innerHTML = entries.length
    ? entries.map(entry => {
        const code = entry.regionCode && REGIONS[entry.regionCode] ? entry.regionCode
          : entry.region === "Whole Philippines" ? "ALL"
          : (Object.keys(REGIONS).find(c => REGIONS[c].name === entry.region) || "ALL");
        return `
      <button class="history-item" type="button" data-action="history-open" data-code="${esc(code)}" title="Open this region in Review">
        <span class="history-mode">${esc(MODE_LABEL[entry.mode] || entry.mode)}</span>
        <span class="history-region">${esc(entry.region)}</span>
        <span class="history-score">${entry.score}/${entry.total}</span>
        <span class="history-date">${new Date(entry.at).toLocaleString()}</span>
      </button>`;
      }).join("")
    : `<div class="history-empty">No saved quizzes yet. Finish a run and it shows up here.</div>`;

  const suggestions = reviewSuggestions();
  $("#suggestions-list").innerHTML = suggestions.length
    ? suggestions.map(s => `<div class="suggestion-item"><strong>${esc(s.name)}</strong><br><span>Missed ${s.count} time${s.count === 1 ? "" : "s"}</span></div>`).join("")
    : `<div class="history-empty">Missed answers will collect here as you play.</div>`;
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */

function bindSettings() {
  const s = state.settings;
  /** @type {HTMLInputElement} */ ($("#set-sound")).checked = s.sound;
  /** @type {HTMLInputElement} */ ($("#set-autonext")).checked = s.autoNext;
  /** @type {HTMLInputElement} */ ($("#set-autonext-wrong")).checked = s.autoNextWrong;
  /** @type {HTMLInputElement} */ ($("#set-shuffle")).checked = s.shuffle;
  /** @type {HTMLInputElement} */ ($("#set-reduce-motion")).checked = s.reduceMotion;
  const smartBox = /** @type {HTMLInputElement|null} */ ($("#set-smartpov"));
  if (smartBox) smartBox.checked = s.smartPov !== false;

  $("#set-sound").addEventListener("change", e => { s.sound = /** @type {HTMLInputElement} */ (e.target).checked; saveSettings(s); });
  $("#set-autonext").addEventListener("change", e => { s.autoNext = /** @type {HTMLInputElement} */ (e.target).checked; saveSettings(s); });
  $("#set-autonext-wrong").addEventListener("change", e => { s.autoNextWrong = /** @type {HTMLInputElement} */ (e.target).checked; saveSettings(s); });
  $("#set-shuffle").addEventListener("change", e => { s.shuffle = /** @type {HTMLInputElement} */ (e.target).checked; saveSettings(s); });
  $("#set-reduce-motion").addEventListener("change", e => {
    s.reduceMotion = /** @type {HTMLInputElement} */ (e.target).checked;
    saveSettings(s);
    applyMotion();
  });
  $("#set-smartpov")?.addEventListener("change", async e => {
    s.smartPov = /** @type {HTMLInputElement} */ (e.target).checked;
    saveSettings(s);
    applySmartPov();
    await remountMapsForSmartPov();
  });
}

/* ------------------------------------------------------------------ */
/* Welcome + greeting                                                 */
/* ------------------------------------------------------------------ */

function initWelcome() {
  if (state.profile.seen) return;
  openOverlay("welcome-overlay");
  /** @type {HTMLInputElement|null} */ ($("#welcome-name")).focus();
}

/** @param {boolean} skip */
function saveWelcome(skip) {
  const input = /** @type {HTMLInputElement|null} */ ($("#welcome-name"));
  const name = skip || !input ? "" : input.value.trim().slice(0, 40);
  state.profile = { name, seen: true, styleSeen: state.profile.styleSeen };
  saveProfile(state.profile);
  closeOverlay("welcome-overlay");
  renderGreeting();
  setTimeout(maybeAskStyle, 250);
}

/** One-time style chooser: shown right after the welcome name step (and
 *  once for existing users on their first load after this update). */
function maybeAskStyle() {
  if (state.profile.styleSeen) return;
  state.profile.styleSeen = true;
  saveProfile(state.profile);
  applyStyle();
  openOverlay("style-overlay");
}

function renderGreeting() {
  $("#home-greeting").textContent = state.profile.name
    ? `Welcome back, ${state.profile.name}`
    : "Provinces · Capitals · Regions";
}

/* ------------------------------------------------------------------ */
/* Surprise me                                                        */
/* ------------------------------------------------------------------ */

async function surprise() {
  const modes = ["pin", "type", "guess", "marathon"];
  const mode = modes[Math.floor(Math.random() * modes.length)];
  const codes = Object.keys(REGIONS);
  const code = codes[Math.floor(Math.random() * codes.length)];
  playStyleDefault();
  openSetup(/** @type {any} */ (mode));
  if (mode === "guess") { await startQuiz({ mode: "guess", regionCode: "ALL", playStyle: "normal", count: 10, difficulty: "easy" }); return; }
  if (mode === "marathon") { await pickRegion("ALL"); return; }
  await pickRegion(code);
}

function playStyleDefault() {
  state.playStyle = "normal";
  $$("[data-playstyle]").forEach(btn => btn.classList.toggle("is-active", btn.getAttribute("data-playstyle") === "normal"));
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                       */
/* ------------------------------------------------------------------ */

/** @param {string} action @param {HTMLElement} el */
async function handleAction(action, el) {
  switch (action) {
    case "go-home":
      stopTimer();
      show("home");
      break;
    case "open-history": renderHistory(); openOverlay("history-overlay"); break;
    case "history-open": {
      const code = el?.dataset?.code || "ALL";
      closeOverlay("history-overlay");
      await openReview(code, { preview: false });
      break;
    }
    case "close-history": closeOverlay("history-overlay"); break;
    case "open-settings": openOverlay("settings-overlay"); break;
    case "close-settings": closeOverlay("settings-overlay"); break;
    case "style-later": closeOverlay("style-overlay"); break;
    case "style-keep": confirmStyleTrial(); break;
    case "style-revert": revertStyleTrial(); break;
    case "open-about": openOverlay("about-overlay"); break;
    case "close-about": closeOverlay("about-overlay"); break;
    case "confirm-yes": resolveConfirm(true); break;
    case "confirm-no": resolveConfirm(false); break;
    case "clear-history":
      if (await askConfirm("Clear history?", "All saved quiz history will be permanently deleted.", "Clear history")) { clearHistory(); renderHistory(); showToast("History cleared."); }
      break;
    case "surprise": await surprise(); break;
    case "review-all": openSetup("review"); await pickRegion("ALL"); break;
    case "review-back":
      if (state.session) show("quiz");
      else if (state.previewMode) show("select");
      else show("home");
      break;
    case "start-from-review":
      await startQuiz({
        mode: state.mode, regionCode: state.regionCode, playStyle: state.playStyle,
        seconds: state.seconds, count: state.guessCount, difficulty: state.difficulty
      });
      break;
    case "start-marathon":
      await pickRegion("ALL");
      break;
    case "start-guess":
      await startQuiz({
        mode: "guess", regionCode: "ALL", playStyle: state.playStyle,
        seconds: state.seconds, count: state.guessCount, difficulty: state.difficulty
      });
      break;
    case "quit-quiz":
      toggleQuizMenu(false);
      if (state.session && !(await askConfirm("Quit this quiz?", "Your current score and progress will be lost.", "Quit"))) break;
      stopTimer();
      if (state.quizMap) { state.quizMap.destroy(); state.quizMap = null; }
      state.session = null;
      show(state.returnScreen || "home");
      break;
    case "quiz-review":
      toggleQuizMenu(false);
      if (state.mode === "guess") break;
      await openReview(state.regionCode, { preview: false });
      break;
    case "quiz-reset":
      toggleQuizMenu(false);
      if (state.lastConfig) await startQuiz(state.lastConfig);
      break;
    case "quiz-hint": {
      const s = state.session;
      const q = currentQuestion();
      if (!s || !q || s.locked) break;
      if (q.kind === "guess") {
        // Staged hint: island first (dims choices outside it), then the
        // region code + first letter. Two stages, then the button rests.
        const level = (s.hintLevel || 0) + 1;
        s.hintLevel = level;
        const island = regionIsland(q.correct);
        const hintEl = $("#q-hint");
        if (hintEl) {
          hintEl.textContent = level === 1
            ? `Hint: it's in ${island}.`
            : `Hint: Region ${q.correct} — starts with ${regionLabel(q.correct).charAt(0)}.`;
          hintEl.hidden = false;
        }
        if (level === 1) {
          $$("#choice-list .choice-btn").forEach(btn => {
            const el = /** @type {HTMLElement} */ (btn);
            el.classList.toggle("is-dimmed", regionIsland(el.dataset.choice || "") !== island);
          });
        }
        if (level >= 2) $("#btn-hint").hidden = true;
        break;
      }
      if (q.kind === "type") {
        // Staged hint: first letter, then region + letter count.
        const level = (s.hintLevel || 0) + 1;
        s.hintLevel = level;
        const hintEl = $("#q-hint");
        const letters = q.expected.replace(/[^A-Za-zÑñ]/g, "").length;
        if (hintEl) {
          hintEl.textContent = level === 1
            ? `Hint: starts with “${q.expected.charAt(0)}”.`
            : `Hint: ${q.item.regionName} · ${letters} letters.`;
          hintEl.hidden = false;
        }
        if (level >= 2) $("#btn-hint").hidden = true;
        break;
      }
      if (q.kind !== "pin" || !state.quizMap) break;
      state.quizMap.setState(q.answer, "target");
      state.quizMap.showLabel(q.answer, true);
      clearTimeout(state.hintTimer);
      state.hintTimer = setTimeout(() => {
        if (state.session !== s || s.locked || !state.quizMap) return;
        state.quizMap.clearStates();
        state.quizMap.showLabel(q.answer, false);
      }, 1600);
      break;
    }
    case "quiz-list": {
      const s = state.session;
      const q = currentQuestion();
      if (!s || !q || s.locked || q.kind !== "pin") break;
      toggleQuizMenu(false);
      const list = $("#choice-list");
      list.hidden = false;
      list.innerHTML = itemsForRegion(s.regionCode)
        .map(item => `<button class="choice-btn" type="button" data-pin-choice="${esc(item.p)}"><span>${esc(item.p)}</span></button>`)
        .join("");
      const first = /** @type {HTMLButtonElement|null} */ (list.querySelector("button"));
      if (first) first.focus();
      break;
    }
    case "quiz-reveal": {
      const s = state.session;
      const q = currentQuestion();
      if (!s || !q || s.locked) break;
      if (q.kind === "guess") {
        s.locked = true;
        $$("#choice-list .choice-btn").forEach(btn => {
          const el = /** @type {HTMLButtonElement} */ (btn);
          el.disabled = true;
          el.classList.toggle("is-correct", el.dataset.choice === q.correct);
        });
        if (state.quizMap) {
          state.quizMap.clearMarkers();
          for (const it of itemsForRegion(q.correct)) state.quizMap.setState(it.p, "found");
        }
        s.missed.push(`${q.prompt} → ${regionLabel(q.correct)}`);
        hideAssists();
        showFeedback(false, `It is in ${regionLabel(q.correct)}.`);
        break;
      }
      if (q.kind === "type") {
        s.locked = true;
        const input = /** @type {HTMLInputElement} */ ($("#type-input"));
        input.disabled = true;
        $("#type-submit").setAttribute("disabled", "");
        if (state.quizMap) {
          state.quizMap.clearStates();
          state.quizMap.setState(q.item.p, "found");
          state.quizMap.showLabel(q.item.p, true);
        }
        s.missed.push(`${q.prompt} → ${q.expected}`);
        hideAssists();
        showFeedback(false, `The answer is ${q.expected}.`);
        break;
      }
      if (q.kind !== "pin" || !state.quizMap) break;
      s.locked = true;
      state.quizMap.lock();
      state.quizMap.clearStates();
      state.quizMap.setState(q.answer, "found");
      state.quizMap.showLabel(q.answer, true);
      s.missed.push(q.answer);
      hideAssists();
      showFeedback(false, `It's ${q.answer}.`);
      break;
    }
    case "retry":
      if (state.lastConfig) await startQuiz(state.lastConfig);
      break;
    case "next-region": {
      const code = $("#results-next").dataset.nextCode;
      if (!code || !state.lastConfig) break;
      state.mode = state.lastConfig.mode;
      state.playStyle = state.lastConfig.playStyle;
      await openReview(code, { preview: true });
      break;
    }
    case "welcome-save": saveWelcome(false); break;
    case "welcome-skip": saveWelcome(true); break;
    default: break;
  }
}

document.addEventListener("click", async event => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const quizMenu = document.querySelector("#quiz-menu");
  if (quizMenu && !quizMenu.hidden && !target.closest("#quiz-menu") && !target.closest("[data-menu]")) {
    toggleQuizMenu(false);
  }

  const action = target.closest("[data-action]");
  if (action) {
    event.preventDefault();
    await handleAction(/** @type {HTMLElement} */ (action).dataset.action || "", /** @type {HTMLElement} */ (action));
    return;
  }

  const modeCard = target.closest("[data-mode]");
  if (modeCard) { openSetup(/** @type {any} */ (/** @type {HTMLElement} */ (modeCard).dataset.mode)); return; }

  const groupHead = target.closest(".region-group-head");
  if (groupHead) {
    const group = groupHead.closest(".region-group");
    const body = group?.querySelector(".region-group-body");
    if (group && body) {
      const opening = !group.classList.contains("is-open");
      groupHead.setAttribute("aria-expanded", String(opening));
      const canAnimate = !state.settings.reduceMotion && state.settings.uiStyle !== "performance" && typeof body.animate === "function";
      if (!canAnimate) {
        group.classList.toggle("is-open", opening);
      } else if (opening) {
        group.classList.add("is-open");
        const fullH = body.scrollHeight;
        body.style.overflow = "hidden";
        const anim = body.animate(
          [{ height: "0px", opacity: "0" }, { height: `${fullH}px`, opacity: "1" }],
          { duration: 340, easing: "cubic-bezier(.32,.72,0,1)" }
        );
        anim.onfinish = () => { body.style.overflow = ""; };
      } else {
        const fullH = body.scrollHeight;
        body.style.overflow = "hidden";
        const anim = body.animate(
          [{ height: `${fullH}px`, opacity: "1" }, { height: "0px", opacity: "0" }],
          { duration: 300, easing: "cubic-bezier(.32,.72,0,1)" }
        );
        const settle = () => { group.classList.remove("is-open"); body.style.overflow = ""; };
        anim.onfinish = settle;
        setTimeout(settle, 330);
      }
    }
    return;
  }

  const regionOpt = target.closest("[data-region]");
  if (regionOpt) { await pickRegion(/** @type {HTMLElement} */ (regionOpt).dataset.region || "ALL"); return; }

  const playstyle = target.closest("[data-playstyle]");
  if (playstyle) {
    state.playStyle = /** @type {any} */ (/** @type {HTMLElement} */ (playstyle).dataset.playstyle);
    $$("[data-playstyle]").forEach(btn => btn.classList.toggle("is-active", btn === playstyle));
    $("#time-options").hidden = state.playStyle !== "speedrun";
    return;
  }

  const secs = target.closest("[data-seconds]");
  if (secs) {
    state.seconds = Number(/** @type {HTMLElement} */ (secs).dataset.seconds);
    $$("[data-seconds]").forEach(btn => btn.classList.toggle("is-active", btn === secs));
    return;
  }

  const count = target.closest("[data-count]");
  if (count) {
    const wrap = $("#guess-custom-wrap");
    if (count.dataset.count === "custom") {
      if (wrap) wrap.hidden = false;
      $$("[data-count]").forEach(btn => btn.classList.toggle("is-active", btn === count));
      const input = /** @type {HTMLInputElement|null} */ ($("#guess-custom-count"));
      if (input) { input.focus(); input.select(); }
    } else {
      if (wrap) wrap.hidden = true;
      state.guessCount = Number(count.dataset.count);
      $("#guess-count-label").textContent = String(state.guessCount);
      $$("[data-count]").forEach(btn => btn.classList.toggle("is-active", btn === count));
    }
    return;
  }

  const diff = target.closest("[data-difficulty]");
  if (diff) {
    state.difficulty = /** @type {any} */ (/** @type {HTMLElement} */ (diff).dataset.difficulty);
    $$("[data-difficulty]").forEach(btn => btn.classList.toggle("is-active", btn === diff));
    return;
  }

  const island = target.closest("[data-island]");
  if (island) {
    const label = /** @type {HTMLElement} */ (island).dataset.island || "ALL";
    const layoutPrev = captureReviewLayout();
    state.reviewCodes = label === "ALL" ? Object.keys(REGIONS) : (GROUPS.find(g => g.label === label) || { codes: [] }).codes;
    // An island is not a quiz unit: "Start quiz" falls back to whole PH.
    state.regionCode = "ALL";
    $("#review-title").textContent = label === "ALL" ? "Whole Philippines" : label;
    await mountReviewMap();
    renderRegionNav();
    renderIslandChips();
    playReviewLayoutFlip(layoutPrev);
    return;
  }

  const reviewRegion = target.closest("[data-review-region]");
  if (reviewRegion) {
    const code = /** @type {HTMLElement} */ (reviewRegion).dataset.reviewRegion || "ALL";
    const layoutPrev = captureReviewLayout();
    state.reviewCodes = code === "ALL" ? Object.keys(REGIONS) : [code];
    state.regionCode = code;
    $("#review-title").textContent = regionLabel(code);
    await mountReviewMap();
    renderRegionNav();
    renderIslandChips();
    playReviewLayoutFlip(layoutPrev);
    return;
  }

  const styleChoice = target.closest("[data-style-choice]");
  if (styleChoice) {
    setUiStyle(/** @type {HTMLElement} */ (styleChoice).dataset.styleChoice || "ios");
    closeOverlay("style-overlay");
    return;
  }

  const uiStyleBtn = target.closest("[data-ui-style]");
  if (uiStyleBtn) {
    setUiStyle(/** @type {HTMLElement} */ (uiStyleBtn).dataset.uiStyle || "ios", true);
    return;
  }

  const fontChoice = target.closest("[data-font-choice]");
  if (fontChoice) {
    setFont(/** @type {HTMLElement} */ (fontChoice).dataset.fontChoice || "inter");
    return;
  }

  const mapStyleChoice = target.closest("[data-map-style-choice]");
  if (mapStyleChoice) {
    setMapStyle(/** @type {HTMLElement} */ (mapStyleChoice).dataset.mapStyleChoice || "color");
    return;
  }

  const themeChoice = target.closest("[data-theme-choice]");
  if (themeChoice) {
    state.settings.theme = /** @type {any} */ (/** @type {HTMLElement} */ (themeChoice).dataset.themeChoice);
    saveSettings(state.settings);
    applyTheme();
    return;
  }

  const historyTab = target.closest("[data-history-tab]");
  if (historyTab) {
    const tab = /** @type {HTMLElement} */ (historyTab).dataset.historyTab;
    $$("[data-history-tab]").forEach(btn => {
      const active = btn === historyTab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    $("#history-list").hidden = tab !== "history";
    $("#suggestions-list").hidden = tab !== "suggestions";
    return;
  }

  const choice = target.closest("[data-choice]");
  if (choice) { submitChoice(/** @type {HTMLElement} */ (choice).dataset.choice || ""); return; }

  const pinChoice = target.closest("[data-pin-choice]");
  if (pinChoice) {
    const name = /** @type {HTMLElement} */ (pinChoice).dataset.pinChoice || "";
    $("#choice-list").hidden = true;
    handlePinPick(name);
    return;
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    const menu = document.querySelector("#quiz-menu");
    if (menu && !menu.hidden) { toggleQuizMenu(false); return; }
    const open = anyOverlayOpen();
    if (open) {
      if (open.id === "confirm-overlay") resolveConfirm(false);
      else if (open.id === "style-confirm-overlay") revertStyleTrial();
      else closeOverlay(open.id);
      return;
    }
    if ($("#screen-quiz").classList.contains("is-active")) handleAction("quit-quiz", document.body);
    return;
  }
  if (event.key === "Enter") {
    const target = /** @type {HTMLElement} */ (event.target);
    if (target.id === "type-input") {
      event.preventDefault();
      if (state.session && state.session.mode === "marathon") submitMarathon();
      else submitType();
    } else if (target.id === "welcome-name") {
      event.preventDefault();
      saveWelcome(false);
    }
    return;
  }
  if ($("#screen-quiz").classList.contains("is-active") && state.session && state.session.mode === "guess" && !state.countdownActive) {
    const index = Number(event.key) - 1;
    const buttons = $$("#choice-list .choice-btn");
    if (index >= 0 && index < buttons.length) {
      const btn = buttons[index];
      if (!/** @type {HTMLButtonElement} */ (btn).disabled) submitChoice(/** @type {HTMLElement} */ (btn).dataset.choice || "");
    }
  }
});

/* ------------------------------------------------------------------ */
/* PWA: installable + offline                                         */
/* ------------------------------------------------------------------ */

/** @type {any} */
let deferredPrompt = null;

function initPwa() {
  const isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if ("serviceWorker" in navigator && location.protocol.startsWith("http") && !isLocal) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => { /* offline support is optional */ });
    });
  } else if (isLocal && "serviceWorker" in navigator) {
    // Development: never let a cached shell hide fresh edits.
    navigator.serviceWorker.getRegistrations()
      .then(regs => regs.forEach(reg => reg.unregister()))
      .catch(() => {});
    if (window.caches) caches.keys().then(keys => keys.forEach(key => caches.delete(key))).catch(() => {});
  }

  const button = /** @type {HTMLButtonElement|null} */ ($("#btn-install"));
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredPrompt = event;
    if (button) button.hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    if (button) button.hidden = true;
    const hint = $("#install-hint");
    if (hint) hint.textContent = "Installed. It works offline now.";
  });
  if (button) {
    button.addEventListener("click", async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      button.hidden = true;
    });
  }

  // iOS has no install prompt event; show the manual path instead.
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  if (isIos && !standalone) {
    const hint = $("#install-hint");
    if (hint) hint.textContent = "On iPhone: Share → Add to Home Screen.";
  }
}

/* ------------------------------------------------------------------ */
/* Boot                                                               */
/* ------------------------------------------------------------------ */

function boot() {
  // Unlock audio inside the first real gestures so feedback sounds can
  // never be stranded on a suspended AudioContext.
  const unlockAudio = () => { ensureAudio(); };
  document.addEventListener("pointerdown", unlockAudio, { capture: true });
  document.addEventListener("keydown", unlockAudio, { capture: true });
  document.body.dataset.input = "pointer";
  document.addEventListener("pointerdown", () => { document.body.dataset.input = "pointer"; }, { capture: true });
  document.addEventListener("keydown", (event) => {
    // Only Tab navigation counts as keyboard use; arrows/typing don't reveal it.
    if (event.key === "Tab") document.body.dataset.input = "keyboard";
  }, { capture: true });
  applyTheme();
  applyMotion();
  applyStyle();
  applyFont();
  applyMapStyle();
  applySmartPov();
  bindSettings();
  layoutIslandThumb();
  requestAnimationFrame(layoutAllSegThumbs);
  document.addEventListener("click", () => requestAnimationFrame(layoutAllSegThumbs));
  window.addEventListener("resize", () => { layoutIslandThumb(); layoutAllSegThumbs(); });
  const islandWrap = $("#island-chips");
  if (islandWrap && "ResizeObserver" in window) new ResizeObserver(layoutIslandThumb).observe(islandWrap);
  renderRegionList();
  renderHistory();
  renderGreeting();
  initWelcome();
  if (state.profile.seen) setTimeout(maybeAskStyle, 600);
  initPwa();

  darkQuery.addEventListener("change", () => { if (state.settings.theme === "system") applyTheme(); });

  $("#type-submit").addEventListener("click", () => {
    if (state.session && state.session.mode === "marathon") submitMarathon();
    else submitType();
  });
  $("#feedback-next").addEventListener("click", nextQuestion);

  const syncCustomTime = () => {
    const mins = Math.max(0, Math.min(60, Number(/** @type {HTMLInputElement|null} */ ($("#custom-minutes"))?.value) || 0));
    const secs = Math.max(0, Math.min(59, Number(/** @type {HTMLInputElement|null} */ ($("#custom-seconds"))?.value) || 0));
    state.seconds = Math.max(10, Math.min(3600, mins * 60 + secs));
    $$("[data-seconds]").forEach(btn => btn.classList.remove("is-active"));
  };
  $("#custom-minutes")?.addEventListener("change", syncCustomTime);
  $("#custom-seconds")?.addEventListener("change", syncCustomTime);

  $("#guess-custom-count")?.addEventListener("change", e => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    const value = Math.max(1, Math.min(99, Number(input.value) || 10));
    input.value = String(value);
    state.guessCount = value;
    $("#guess-count-label").textContent = String(value);
    $$("[data-count]").forEach(b => b.classList.toggle("is-active", b.dataset.count === "custom"));
  });

  if (state.profile.name) renderGreeting();
}

boot();
