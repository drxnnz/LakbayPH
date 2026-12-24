// @ts-check
/**
 * Pure quiz logic: item pools, question builders, answer normalization.
 * No DOM here, which keeps it testable and easy to reason about.
 */

import { REGIONS, GROUPS } from "./data.js";

/** @typedef {{ p: string, c: string, lat: number, lng: number }} RegionItem */
/** @typedef {RegionItem & { regionCode: string, regionName: string }} FullItem */
/** @typedef {{ kind: "pin"|"type"|"guess", item: FullItem, kicker: string, prompt: string, answer?: string, ask?: "capital"|"province", expected?: string, choices?: string[], correct?: string }} Question */

/** @template T @param {T[]} list @returns {T[]} */
export function shuffle(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** @returns {FullItem[]} */
export function allItems() {
  /** @type {FullItem[]} */
  const out = [];
  for (const [code, region] of Object.entries(REGIONS)) {
    for (const item of region.items) {
      out.push({ ...item, regionCode: code, regionName: region.name });
    }
  }
  return out;
}

/** @param {string} code @returns {FullItem[]} */
export function itemsForRegion(code) {
  if (code === "ALL") return allItems();
  return allItems().filter(item => item.regionCode === code);
}

/** @param {string} code */
export function regionLabel(code) {
  return code === "ALL" ? "Whole Philippines" : (REGIONS[code] ? REGIONS[code].name : code);
}

/** @param {string} code */
export function regionIsland(code) {
  const group = GROUPS.find(g => g.codes.includes(code));
  return group ? group.label : "";
}

/**
 * Normalize a typed answer: case, accents, punctuation, and common
 * abbreviations ("Sta." -> "Santa", "City of X" -> "X").
 * @param {string} text
 */
export function normalizeAnswer(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bsta\b\.?/g, "santa")
    .replace(/\bsto\b\.?/g, "santo")
    .replace(/\b(city|municipality)\s+of\b/g, "")
    .replace(/\bcity\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * @param {FullItem} item
 * @param {"capital"|"province"} ask
 * @param {string} text
 */
export function checkTypedAnswer(item, ask, text) {
  const expected = normalizeAnswer(ask === "capital" ? item.c : item.p);
  return normalizeAnswer(text) === expected;
}

/**
 * @param {FullItem[]} items
 * @param {{ shuffleOn?: boolean }} [options]
 * @returns {Question[]}
 */
export function makePinQuestions(items, options = {}) {
  const ordered = options.shuffleOn === false ? items.slice() : shuffle(items);
  return ordered.map((item, index) => {
    const useCapital = index % 2 === 1 && item.p !== item.c;
    return {
      kind: "pin",
      item,
      kicker: useCapital ? "Click the province of this capital" : "Click the province",
      prompt: useCapital ? item.c : item.p,
      answer: item.p
    };
  });
}

/**
 * @param {FullItem[]} items
 * @param {{ shuffleOn?: boolean }} [options]
 * @returns {Question[]}
 */
export function makeTypeQuestions(items, options = {}) {
  const ordered = options.shuffleOn === false ? items.slice() : shuffle(items);
  return ordered.map((item, index) => {
    const ask = index % 2 === 0 ? "capital" : "province";
    return {
      kind: "type",
      item,
      ask,
      kicker: ask === "capital" ? "Type the capital" : "Type the province",
      prompt: ask === "capital" ? item.p : item.c,
      expected: ask === "capital" ? item.c : item.p
    };
  });
}

/**
 * @param {FullItem[]} items
 * @param {{ count?: number, difficulty?: "easy"|"normal"|"hard", shuffleOn?: boolean }} [options]
 * @returns {Question[]}
 */
export function makeGuessQuestions(items, options = {}) {
  const count = options.count || 10;
  const difficulty = options.difficulty || "easy";
  const ordered = options.shuffleOn === false ? items.slice() : shuffle(items);
  return ordered.slice(0, Math.min(count, ordered.length)).map((item, index) => {
    const askCapital = index % 2 === 1;
    return {
      kind: "guess",
      item,
      kicker: askCapital ? "Which region is this capital in?" : "Which region is this province in?",
      prompt: askCapital ? item.c : item.p,
      choices: guessChoices(item.regionCode, difficulty),
      correct: item.regionCode
    };
  });
}

/**
 * Correct region plus distractors. Difficulty decides how many.
 * @param {string} correct
 * @param {"easy"|"normal"|"hard"} difficulty
 */
export function guessChoices(correct, difficulty) {
  const total = difficulty === "hard" ? 5 : difficulty === "normal" ? 3 : 2;
  const pool = shuffle(Object.keys(REGIONS).filter(code => code !== correct));
  return shuffle([correct, ...pool.slice(0, total - 1)]);
}

/**
 * Marathon accepts any province or capital that has not been found yet.
 * @param {string} text
 * @param {FullItem[]} remaining
 * @returns {FullItem|null}
 */
export function findMarathonMatch(text, remaining) {
  const typed = normalizeAnswer(text);
  if (!typed) return null;
  return remaining.find(item =>
    normalizeAnswer(item.p) === typed || normalizeAnswer(item.c) === typed
  ) || null;
}

/** Solid greens in varied tints (satellite-vegetation family), one per
 *  palette slot. The map paints these as flat fills — no imagery. */
export const PROVINCE_GREENS = [
  "#b5cf9e", "#a3c48b", "#c9dc9f", "#8fb573",
  "#c2cfab", "#9db98a", "#b9d3ae", "#84a86b",
  "#d3dd9e", "#74975e", "#a8bf97", "#cfe0b8",
  "#93bd84", "#b8cb8a", "#7fa06e", "#d8dfae"
];

/** Key shared with the map engine: lowercase alphanumerics only, accents
 *  stripped, so "Parañaque" and "Paranaque" land on the same color. */
export function colorKey(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Global, deterministic color per province/city: greedy assignment over
 * the 8-nearest-centroid neighbor graph (from item lat/lng), always
 * picking the green farthest from already-colored neighbors. Computed
 * once over ALL items, so a province keeps its color in every scope.
 * @returns {Map<string, number>} colorKey(name) -> PROVINCE_GREENS index
 */
export function provinceColorMap() {
  const items = allItems();
  const rgbOf = (/** @type {string} */ hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const palette = PROVINCE_GREENS.map(rgbOf);
  const dist2 = (/** @type {number[]} */ a, /** @type {number[]} */ b) =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  /** @param {string} s */
  const hash = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  /** @type {Map<string, string[]>} item name -> nearest neighbor names */
  const neighbors = new Map();
  for (const item of items) {
    const near = items
      .filter(other => other !== item)
      .map(other => ({ name: other.p, d: (other.lng - item.lng) ** 2 + (other.lat - item.lat) ** 2 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 8)
      .map(o => o.name);
    neighbors.set(item.p, near);
  }
  const assigned = new Map();
  const ordered = [...items].sort((a, b) => hash(a.p) - hash(b.p));
  for (const item of ordered) {
    const used = (neighbors.get(item.p) || []).map(n => assigned.get(n)).filter(v => v !== undefined);
    const preferred = hash(item.p) % palette.length;
    let best = preferred, bestScore = -1;
    for (let i = 0; i < palette.length; i++) {
      let score = used.length ? Math.min(...used.map(u => dist2(palette[i], palette[/** @type {number} */ (u)]))) : 0;
      if (i === preferred) score += 1; // tie-break toward the hashed favorite
      if (score > bestScore) { bestScore = score; best = i; }
    }
    assigned.set(item.p, best);
  }
  const out = new Map();
  for (const item of items) out.set(colorKey(item.p), /** @type {number} */ (assigned.get(item.p)));
  return out;
}

/**
 * Region codes ordered by island, for the region list.
 * @returns {{ island: string, codes: string[] }[]}
 */
export function regionsByIsland() {
  return GROUPS.map(group => ({ island: group.label, codes: group.codes.filter(code => REGIONS[code]) }));
}
