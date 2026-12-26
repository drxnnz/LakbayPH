// @ts-check
/**
 * Local persistence. Everything stays in the browser: no account, no network.
 * Keys are versioned so a future schema change can migrate instead of break.
 */

const SETTINGS_KEY = "lakbay.settings.v1";
const HISTORY_KEY = "lakbay.history.v1";
const PROFILE_KEY = "lakbay.profile.v1";
const HISTORY_MAX = 60;

/** @typedef {{ theme: "light"|"dark"|"system", sound: boolean, autoNext: boolean, shuffle: boolean, reduceMotion: boolean, uiStyle: "ios"|"performance", font: "inter"|"rounded"|"hand", mapStyle: "color"|"sketch", smartPov: boolean }} Settings */
/** @typedef {{ name: string, seen: boolean, styleSeen?: boolean }} Profile */
/** @typedef {{ id: string, at: number, mode: string, region: string, regionCode?: string, playStyle: string, score: number, total: number, missed: string[] }} HistoryEntry */

/** @type {Settings} */
export const DEFAULT_SETTINGS = {
  theme: "system",
  sound: true,
  autoNext: false,
  autoNextWrong: false,
  shuffle: false,
  reduceMotion: false,
  uiStyle: "performance",
  font: "inter",
  mapStyle: "color",
  smartPov: true
};

/** @param {Storage} store @param {string} key @returns {string|null} */
function safeGet(store, key) {
  try { return store.getItem(key); } catch (_) { return null; }
}

/** @param {Storage} store @param {string} key @param {string} value */
function safeSet(store, key, value) {
  try { store.setItem(key, value); } catch (_) { /* private mode / quota */ }
}

/** @template T @param {string} key @param {T} fallback @returns {T|any} */
function readJSON(key, fallback) {
  const raw = safeGet(localStorage, key);
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

/** First-run default heuristic: iOS glass needs backdrop-filter, a few
 *  cores and RAM, and no data-saver. Anything less gets Notebook, which
 *  is light enough for every device. @returns {boolean} */
export function detectCapableStyle() {
  try {
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;
    const saveData = !!(navigator.connection && navigator.connection.saveData);
    const glass = typeof CSS !== "undefined" && CSS.supports("backdrop-filter", "blur(2px)");
    return glass && cores >= 4 && mem >= 3 && !saveData;
  } catch (_) { return false; }
}

/** @returns {Settings} */
export function loadSettings() {
  const stored = readJSON(SETTINGS_KEY, {});
  const merged = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" ? stored : {}) };
  if (!["light", "dark", "system"].includes(merged.theme)) merged.theme = "system";
  const storedStyle = stored && typeof stored === "object" ? stored.uiStyle : undefined;
  if (!["ios", "performance"].includes(storedStyle)) merged.uiStyle = detectCapableStyle() ? "ios" : "performance";
  if (!["inter", "rounded", "hand"].includes(merged.font)) merged.font = "inter";
  if (!["color", "sketch"].includes(merged.mapStyle)) merged.mapStyle = "color";
  if (typeof merged.smartPov !== "boolean") merged.smartPov = true;
  return merged;
}

/** @param {Settings} settings */
export function saveSettings(settings) {
  safeSet(localStorage, SETTINGS_KEY, JSON.stringify(settings));
}

/** @returns {Profile} */
export function loadProfile() {
  const stored = readJSON(PROFILE_KEY, null);
  if (!stored || typeof stored !== "object") return { name: "", seen: false, styleSeen: false };
  return { name: String(stored.name || "").slice(0, 40), seen: !!stored.seen, styleSeen: !!stored.styleSeen };
}

/** @param {Profile} profile */
export function saveProfile(profile) {
  safeSet(localStorage, PROFILE_KEY, JSON.stringify(profile));
}

/** @returns {HistoryEntry[]} */
export function loadHistory() {
  const stored = readJSON(HISTORY_KEY, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter(e => e && typeof e === "object" && Number.isFinite(e.total));
}

/** @param {HistoryEntry} entry */
export function addHistory(entry) {
  const list = loadHistory();
  list.unshift(entry);
  safeSet(localStorage, HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_MAX)));
}

export function clearHistory() {
  safeSet(localStorage, HISTORY_KEY, "[]");
}

/** Aggregate missed answers across saved quizzes, most-missed first. */
export function reviewSuggestions() {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const entry of loadHistory()) {
    for (const name of entry.missed || []) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, count]) => ({ name, count }));
}

export function newId() {
  try {
    if (crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch (_) { /* older browsers */ }
  return `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
