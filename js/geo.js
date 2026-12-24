// @ts-check
/**
 * Boundary data + name matching.
 *
 * Geometry is vector TopoJSON (PSA-derived) split per region under
 * data/topo/<REGION>.json and fetched only when that region is opened.
 * NCR is the exception: its topo file has four districts, so the legacy
 * 17-city vector GeoJSON is used instead (data/ncr-cities.geo.json).
 */

import { REGIONS } from "./data.js";

/** @typedef {{ p: string, c: string, lat: number, lng: number, regionCode: string, regionName: string }} RegionItemFull */
/** @typedef {{ type: string, properties: any, geometry: any }} Feature */
/** @typedef {{ type: string, features: Feature[] }} FeatureCollection */

/** @type {Map<string, Promise<FeatureCollection>>} */
const geoCache = new Map();

/** @param {string} name */
export function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bsta\b\.?/g, "santa")
    .replace(/\bsto\b\.?/g, "santo")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Feature names come from PSA; item names come from the study list.
 * Only add entries here when the two spellings genuinely differ.
 * @type {Record<string, string>}
 */
const ALIASES = {
  "compostela valley": "davao de oro",
  "city of manila": "manila"
};

/**
 * @param {string} featureName
 * @param {string} itemName
 */
export function namesMatch(featureName, itemName) {
  const f = normalizeName(featureName);
  const i = normalizeName(itemName);
  if (f === i) return true;
  if (ALIASES[f] === i || ALIASES[i] === f) return true;
  return false;
}

/** @param {Feature} feature */
export function featureName(feature) {
  const p = feature.properties || {};
  return String(p.adm2_en || p.name || p.NAME_2 || p.province || "").trim();
}

/**
 * @param {string} code
 * @returns {Promise<FeatureCollection>}
 */
async function loadRegionGeo(code) {
  if (code === "NCR") {
    const res = await fetch("data/ncr-cities.geo.json");
    if (!res.ok) throw new Error("Could not load NCR city boundaries");
    return res.json();
  }
  const res = await fetch(`data/detail/${encodeURIComponent(code)}.json`);
  if (!res.ok) throw new Error(`Could not load boundaries for ${code}`);
  const geo = await res.json();

  // The high-detail source may lack a province (for example the 2022
  // Maguindanao split). Fill only those from the PSA-derived topo file.
  const missing = (REGIONS[code] ? REGIONS[code].items : []).filter(item => !findFeature(geo, item.p));
  if (missing.length) {
    try {
      const topoRes = await fetch(`data/topo/${encodeURIComponent(code)}.json`);
      if (topoRes.ok) {
        const topo = await topoRes.json();
        const key = Object.keys(topo.objects)[0];
        const fallback = topojson.feature(topo, topo.objects[key]);
        for (const feature of fallback.features || []) {
          if (missing.some(item => namesMatch(featureName(feature), item.p))) geo.features.push(feature);
        }
      }
    } catch (_) { /* keep the detailed geometry we already have */ }
  }
  return geo;
}

/**
 * @param {string} code
 * @returns {Promise<FeatureCollection>}
 */
export function getRegionGeo(code) {
  let pending = geoCache.get(code);
  if (!pending) {
    pending = loadRegionGeo(code).then(async geo => {
      // Tag every feature with its region so whole-PH views can trace it back.
      for (const feature of geo.features || []) {
        if (feature.properties) feature.properties.__region = code;
      }
      return geo;
    });
    // Don't cache failures forever: a retry should refetch.
    pending.catch(() => geoCache.delete(code));
    geoCache.set(code, pending);
  }
  return pending;
}

/**
 * @param {string[]} codes
 * @returns {Promise<FeatureCollection>}
 */
export async function getGeoForCodes(codes) {
  const collections = await Promise.all(codes.map(getRegionGeo));
  return { type: "FeatureCollection", features: collections.flatMap(c => c.features || []) };
}

/**
 * Find the feature that represents a study item (province, or NCR city).
 * @param {FeatureCollection} geo
 * @param {string} itemName
 * @returns {Feature|null}
 */
export function findFeature(geo, itemName) {
  for (const feature of geo.features || []) {
    if (namesMatch(featureName(feature), itemName)) return feature;
  }
  return null;
}

/**
 * Which study items have no matching polygon? Used in development to catch
 * PSA renames early instead of silently dropping quiz questions.
 * @param {FeatureCollection} geo
 * @param {RegionItemFull[]} items
 */
export function reportUnmatched(geo, items) {
  const missing = items.filter(item => !findFeature(geo, item.p));
  if (missing.length) {
    console.warn("[Lakbay] Items without a matching boundary:", missing.map(m => m.p));
  }
  return missing;
}
