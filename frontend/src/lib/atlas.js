// Pure data and motion for the /atlas view. No MapLibre and no DOM, so the node tests can
// import it. The timings follow the Meridian globe: a spin coasts, holds for 2.5s, then drifts
// again at 0.085 rad/s. MapLibre's own gesture inertia is the visible coast; this module is the
// clock the view actually steps.

export const PALETTE = {
  night: "#07090f",
  surface: "#121820",
  mist: "#e7eef8",
  muted: "#9aabbf",
  gold: "#e8b15a",
  ice: "#7eb8ff",
};

// OpenFreeMap's dark style. No key. The style's vector source is named in the style itself;
// vectorSourceId() reads it so a renamed source doesn't silently drop the buildings.
export const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
// What a search found (a searched address's pin, an owner's properties). No other layer uses green.
export const FOUND_GREEN = "#22c55e";
// One line for the basemap's credits, one link. OpenStreetMap's data (ODbL) asks for its credit and a
// link to its copyright page; OpenMapTiles' tile schema (CC-BY) and OpenFreeMap, which serves the
// tiles, each ask to be named.
export const MAP_CREDIT =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> · OpenMapTiles · OpenFreeMap';

export const MOTION = {
  holdSeconds: 2.5,
  driftRadiansPerSecond: 0.085,
  coastDecay: 2.8,
  coastEpsilon: 0.02,
  introSeconds: 2.4,
  maxFrameSeconds: 0.05,
};

export const MODE_LABEL = {
  drift: "Drifting",
  hold: "Holding",
  focus: "Centering",
  drag: "Turning",
};

// Orleans and Jefferson, with a little room around the lake and the river bends.
export const METRO_BOUNDS = { west: -90.32, south: 29.84, east: -89.88, north: 30.08 };

// Arrival framing. Zoom is high enough that building tiles (present from z12, detailed at z14)
// extrude, and low enough that the crescent still reads. Tuned against the sheet padding.
export const CITY_CAMERA = {
  center: [-90.078, 29.965],
  zoom: 13.15,
  pitch: 57,
  bearing: -22,
};

// A short look at the Gulf before the flight in. Not the subject; the city is.
export const GLOBE_CAMERA = {
  center: [-90.2, 26.6],
  zoom: 2.35,
  pitch: 18,
  bearing: -16,
};

export const CITY_CARD = {
  id: "new-orleans",
  name: "New Orleans",
  area: "Orleans & Jefferson",
  lng: CITY_CAMERA.center[0],
  lat: CITY_CAMERA.center[1],
  blurb: "A city in a bowl between the Mississippi and Lake Pontchartrain. Tap a light to come in close.",
};

// Neighborhoods the reader can step through. Coordinates are the place itself, not a parcel.
// bearing is where the camera looks once the place is in front (0 is north, positive is counterclockwise).
export const PLACES = [
  {
    id: "french-quarter",
    name: "French Quarter",
    area: "Orleans",
    lng: -90.0644,
    lat: 29.9584,
    bearing: 12,
    blurb: "The original grid: iron galleries, courtyards, and Jackson Square on the river.",
  },
  {
    id: "treme",
    name: "Tremé",
    area: "Orleans",
    lng: -90.0742,
    lat: 29.9676,
    bearing: -8,
    blurb: "The oldest Black neighborhood in America, beside Congo Square.",
  },
  {
    id: "bywater",
    name: "Bywater",
    area: "Orleans",
    lng: -90.0368,
    lat: 29.9642,
    bearing: 18,
    blurb: "Shotgun houses and a high levee, downriver of the Marigny.",
  },
  {
    id: "garden-district",
    name: "Garden District",
    area: "Orleans",
    lng: -90.0847,
    lat: 29.9278,
    bearing: 24,
    blurb: "Live oaks and nineteenth-century houses above St. Charles.",
  },
  {
    id: "lower-ninth",
    name: "Lower Ninth Ward",
    area: "Orleans",
    lng: -90.0155,
    lat: 29.9712,
    bearing: -16,
    blurb: "East of the Industrial Canal, still marked by the floodwall failures of 2005.",
  },
  {
    id: "lakeview",
    name: "Lakeview",
    area: "Orleans",
    lng: -90.1072,
    lat: 30.0062,
    bearing: 4,
    blurb: "Rebuilt houses toward the lake, near the 17th Street Canal.",
  },
  {
    id: "mid-city",
    name: "Mid-City",
    area: "Orleans",
    lng: -90.0952,
    lat: 29.9716,
    bearing: -12,
    blurb: "Bayou St. John and the old high ground of the Esplanade Ridge.",
  },
  {
    id: "gentilly",
    name: "Gentilly",
    area: "Orleans",
    lng: -90.0588,
    lat: 30.0014,
    bearing: 8,
    blurb: "A broad residential bowl between the ridge and the lake.",
  },
  {
    id: "algiers-point",
    name: "Algiers Point",
    area: "Orleans",
    lng: -90.0518,
    lat: 29.9525,
    bearing: -28,
    blurb: "A west-bank village, one ferry ride across the Mississippi.",
  },
  {
    id: "old-metairie",
    name: "Old Metairie",
    area: "Jefferson",
    lng: -90.1286,
    lat: 29.9874,
    bearing: 20,
    blurb: "Oaks and cottages along Metairie Road, up on the old ridge.",
  },
];

// Within-A quintiles from etl/data/floodlens_tracts.geojson. 5 is the top fifth.
// Ice to gold so the layer belongs to the night palette.
export const QUINTILE_COLOR = {
  1: "#1e4d73",
  2: "#2f6f99",
  3: "#5aa0c4",
  4: "#c4924e",
  5: "#e8b15a",
};

export const QUINTILE_LABEL = {
  1: "Lowest fifth",
  2: "Second fifth",
  3: "Middle fifth",
  4: "Fourth fifth",
  5: "Top fifth",
};

// Meters of extrusion per score point, by zoom. Tall at the city scale so the flat bowl
// reads, then a thin carpet once buildings are what you came to see.
export const FLOOD_HEIGHT_STOPS = [
  [9, 12],
  [11.2, 4],
  [12.4, 2],
  [14.2, 0.15],
  [15.2, 0.025],
];

export const FLOOD_OPACITY_STOPS = [
  [9, 0.78],
  [12.4, 0.55],
  [15.2, 0.34],
];

const RAD2DEG = 180 / Math.PI;

export function inMetro(lng, lat) {
  return lng >= METRO_BOUNDS.west && lng <= METRO_BOUNDS.east && lat >= METRO_BOUNDS.south && lat <= METRO_BOUNDS.north;
}

export function formatCoords(lat, lng) {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(2)}° ${ns}  ·  ${Math.abs(lng).toFixed(2)}° ${ew}`;
}

/** index -1 means the city overview is showing. Arrows wrap through the places. */
export function stepPlace(index, delta, count) {
  if (count <= 0) return -1;
  const start = index < 0 ? (delta > 0 ? -1 : 0) : index;
  return (start + delta + count * 8) % count;
}

export function placeCamera(place) {
  return {
    center: [place.lng, place.lat],
    zoom: 14.15,
    pitch: 60,
    bearing: place.bearing,
  };
}

/** The sheet covers the left on a wide screen and the bottom on a phone, so the camera aims at what's left. */
export function mapPadding(width, height) {
  if (width >= 800) return { top: 76, bottom: 52, left: 400, right: 36 };
  const sheet = Math.round(Math.max(height, 1) * 0.46);
  return { top: 64, bottom: sheet + 8, left: 10, right: 10 };
}

export function sampleStops(stops, zoom) {
  if (!stops.length) return 0;
  if (zoom <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [z0, v0] = stops[i - 1];
    const [z1, v1] = stops[i];
    if (zoom <= z1) return v0 + ((v1 - v0) * (zoom - z0)) / (z1 - z0);
  }
  return stops[stops.length - 1][1];
}

export function floodExtrusionMeters(score, zoom) {
  const s = Number.isFinite(score) ? Math.max(0, score) : 0;
  return s * sampleStops(FLOOD_HEIGHT_STOPS, zoom);
}

export function quintileLabel(quintile) {
  return QUINTILE_LABEL[quintile] || "Unscored";
}

export function formatScore(score) {
  if (score == null || score === "") return "—";
  const value = Number(score);
  return Number.isFinite(value) ? value.toFixed(1) : "—";
}

/**
 * One frame of the idle camera.
 * state: { mode: 'drag'|'focus'|'hold'|'drift', hold: seconds, yawRate: rad/s }
 * While |yawRate| is still above the coast threshold, the spin decays and the hold clock stays at 0.
 */
export function stepMotion(state, dtSeconds, { reducedMotion = false } = {}) {
  const dt = Math.min(Math.max(Number(dtSeconds) || 0, 0), MOTION.maxFrameSeconds);
  if (state.mode === "drag" || state.mode === "focus") {
    return { mode: state.mode, hold: 0, yawRate: state.mode === "drag" ? state.yawRate || 0 : 0, bearingDeltaDeg: 0 };
  }
  const yawRate = state.yawRate || 0;
  if (Math.abs(yawRate) > MOTION.coastEpsilon) {
    const next = yawRate * Math.exp(-MOTION.coastDecay * dt);
    return { mode: "hold", hold: 0, yawRate: next, bearingDeltaDeg: ((yawRate + next) / 2) * dt * RAD2DEG };
  }
  if (reducedMotion) return { mode: "hold", hold: state.hold || 0, yawRate: 0, bearingDeltaDeg: 0 };
  if (state.mode === "drift") {
    return { mode: "drift", hold: 0, yawRate: 0, bearingDeltaDeg: MOTION.driftRadiansPerSecond * dt * RAD2DEG };
  }
  const hold = (state.hold || 0) + dt;
  if (hold >= MOTION.holdSeconds) return { mode: "drift", hold: 0, yawRate: 0, bearingDeltaDeg: 0 };
  return { mode: "hold", hold, yawRate: 0, bearingDeltaDeg: 0 };
}

export function webglSupported(doc = globalThis.document) {
  if (!doc?.createElement) return false;
  try {
    const canvas = doc.createElement("canvas");
    return !!(canvas.getContext?.("webgl2") || canvas.getContext?.("webgl") || canvas.getContext?.("experimental-webgl"));
  } catch {
    return false;
  }
}

export function prefersReducedMotion(win = globalThis) {
  try {
    return !!win.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  } catch {
    return false;
  }
}

export function vectorSourceId(style) {
  const building = (style?.layers || []).find((layer) => layer["source-layer"] === "building" && layer.source);
  if (building) return building.source;
  const sources = style?.sources || {};
  return Object.keys(sources).find((id) => sources[id]?.type === "vector") || null;
}

export function firstSymbolLayerId(layers) {
  return (layers || []).find((layer) => layer.type === "symbol")?.id;
}

export function waterColorExpression() {
  return ["match", ["coalesce", ["get", "class"], ""], "river", "#1a4e7c", "dock", "#1a4e7c", "lake", "#14324f", "ocean", "#10283f", "#16344f"];
}

export function floodColorExpression() {
  const match = ["match", ["get", "quintile"]];
  for (const [quintile, color] of Object.entries(QUINTILE_COLOR)) match.push(Number(quintile), color);
  match.push(QUINTILE_COLOR[3]);
  return ["case", ["boolean", ["feature-state", "selected"], false], "#f4e2c2", match];
}

export function floodHeightExpression() {
  const expr = ["interpolate", ["linear"], ["zoom"]];
  for (const [zoom, perScore] of FLOOD_HEIGHT_STOPS) {
    expr.push(zoom, ["*", ["coalesce", ["get", "score"], 0], perScore]);
  }
  return expr;
}

export function floodOpacityExpression() {
  const expr = ["interpolate", ["linear"], ["zoom"]];
  for (const [zoom, opacity] of FLOOD_OPACITY_STOPS) expr.push(zoom, opacity);
  return expr;
}

export function buildingExtrusionLayer(source) {
  return {
    id: "atlas-buildings",
    type: "fill-extrusion",
    source,
    "source-layer": "building",
    minzoom: 12,
    filter: ["all", ["!=", ["get", "hide_3d"], true], ["!=", ["get", "hide_3d"], 1]],
    paint: {
      "fill-extrusion-color": [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "render_height"], 8],
        6, "#1b2332",
        16, "#2a3548",
        40, "#6a5a40",
        90, "#c49a55",
        160, "#e8b15a",
      ],
      "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": 0.92,
      "fill-extrusion-vertical-gradient": true,
    },
  };
}

// ---- NOLA Atlas's own data on the 3D view: ZIP markets and parcels ----------------------------

// Typical home value (Zillow ZHVI) by ZIP, in fifths across the 24 ZIPs. Green, so it can't be
// read as the flood layer's ice-to-gold.
export const MARKET_COLOR = ["#1d3b3a", "#2a5f5a", "#3f8a7d", "#7bbf9a", "#c7e8a5"];

// Meters of extrusion per $1,000 of typical home value, by zoom: tall enough at the city scale to
// compare ZIPs, a thin carpet once buildings are in view.
export const MARKET_HEIGHT_STOPS = [
  [9, 2.2],
  [11.2, 0.9],
  [12.4, 0.45],
  [14.2, 0.04],
  [15.2, 0.008],
];

/** The ZIP outlines with each ZIP's latest market row attached; ZIPs with no row are left out. */
export function zipMarketCollection(zips, rows) {
  const byZip = new Map((rows || []).filter((r) => r.geo_level === "zip").map((r) => [String(r.geo_id), r]));
  const features = [];
  for (const feature of zips?.features || []) {
    const zip = String(feature.properties?.zip || "");
    const row = byZip.get(zip);
    if (!row || !Number.isFinite(row.zhvi)) continue;
    features.push({
      type: "Feature",
      id: Number(zip),
      geometry: feature.geometry,
      properties: {
        zip,
        zhvi: row.zhvi,
        zhvi_yoy_pct: row.zhvi_yoy_pct ?? null,
        zhvi_month: row.zhvi_month || "",
        median_sale_price: row.median_sale_price ?? null,
        price_month: row.price_month || "",
        zori: row.zori ?? null,
        months_supply: row.months_supply ?? null,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Four cut points that split the values into equal-count fifths. */
export function fifthBreaks(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return [0, 0, 0, 0];
  return [1, 2, 3, 4].map((i) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * i) / 5))]);
}

export function marketColorExpression(breaks) {
  const step = ["step", ["get", "zhvi"], MARKET_COLOR[0]];
  breaks.forEach((b, i) => step.push(b, MARKET_COLOR[i + 1]));
  return ["case", ["boolean", ["feature-state", "selected"], false], "#f4e2c2", step];
}

export function marketHeightExpression() {
  const expr = ["interpolate", ["linear"], ["zoom"]];
  for (const [zoom, perThousand] of MARKET_HEIGHT_STOPS) expr.push(zoom, ["*", ["/", ["get", "zhvi"], 1000], perThousand]);
  return expr;
}

// Parcels by assessed value. Jefferson's roll carries assessed amounts (10% of market value for a
// home); Orleans publishes none yet, so its parcels are grey.
export const PARCEL_BREAKS = [10000, 25000, 50000, 100000];
export const PARCEL_COLOR = ["#38506b", "#4f7fa6", "#7eb8ff", "#d9b26b", "#f0c879"];
export const PARCEL_NO_VALUE = "#5b6573";
export const PARCEL_MIN_ZOOM = 15;

/** The near/ rows ([label, address, lat, lng, assessed, sale, zone]) as map points. */
export function parcelCollection(rows) {
  const seen = new Set();
  const features = [];
  for (const row of rows || []) {
    const [label, address, lat, lng, assessed, sale, zone] = row;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const key = `${address}|${lat}|${lng}`;
    if (seen.has(key)) continue;
    seen.add(key);
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: { label: label || address || "", address: address || "", assessed: Number.isFinite(assessed) ? assessed : -1, sale: sale ?? null, zone: zone || "" },
    });
  }
  return { type: "FeatureCollection", features };
}

/** An owner's records (owners/<slug>.json "records": slug, label, lat, lng, zone) as map points.
 *  Records without a location (no lot centre on the roll) are left off the map, not guessed at. */
export function ownerCollection(records) {
  const features = [];
  for (const r of records || []) {
    if (!Number.isFinite(r?.lat) || !Number.isFinite(r?.lng)) continue;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r.lng, r.lat] },
      properties: { slug: r.slug || "", label: r.label || "", zone: r.zone || "" },
    });
  }
  return { type: "FeatureCollection", features };
}

/** [[west, south], [east, north]] around a collection's points, or null when it has none. */
export function pointBounds(collection) {
  const pts = (collection?.features || []).map((f) => f.geometry.coordinates);
  if (pts.length === 0) return null;
  const lngs = pts.map((c) => c[0]);
  const lats = pts.map((c) => c[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}

export function parcelColorExpression() {
  const step = ["step", ["get", "assessed"], PARCEL_COLOR[0]];
  PARCEL_BREAKS.forEach((b, i) => step.push(b, PARCEL_COLOR[i + 1]));
  return ["case", ["<", ["get", "assessed"], 0], PARCEL_NO_VALUE, step];
}

/** Which 3D layer a page address asks for. Anything other than "market" is the address view. */
export function atlasLayerFromSearch(search = "") {
  const raw = String(search || "");
  const q = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : raw;
  return new URLSearchParams(q).get("layer") === "market" ? "market" : "flood";
}

/** `/3d/` with the market layer set or cleared, keeping any other query. */
export function atlasLayerHref(search, layer) {
  const raw = String(search || "");
  const q = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : raw;
  const params = new URLSearchParams(q);
  if (layer === "market") params.set("layer", "market");
  else params.delete("layer");
  const next = params.toString();
  return next ? `/3d/?${next}` : "/3d/";
}

/** The site's own pages, and FloodLens's 3D view at a point. */
export const propertyReportUrl = (query) => `/property/?${new URLSearchParams({ q: query })}`;
export const marketPageUrl = (zip) => `/market/${zip}/`;
export const ownershipPageUrl = (zip) => `/ownership/${zip}/`;
export const ownerPageUrl = (slug) => `/ownership/?${new URLSearchParams({ owner: slug })}`;
export function floodLens3dUrl(lat, lng, base = "https://flood.nolaatlas.com") {
  const params = new URLSearchParams({ lat: lat.toFixed(5), lng: lng.toFixed(5) });
  return `${base}/3d?${params}`;
}
