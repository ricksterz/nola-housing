// The Atlas view's data and motion, without a map. The WebGL piece is the lazy route.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  CITY_CAMERA,
  FLOOD_HEIGHT_STOPS,
  GLOBE_CAMERA,
  METRO_BOUNDS,
  MODE_LABEL,
  MOTION,
  PLACES,
  QUINTILE_COLOR,
  floodExtrusionMeters,
  floodHeightExpression,
  formatCoords,
  formatScore,
  inMetro,
  mapPadding,
  placeCamera,
  quintileLabel,
  sampleStops,
  stepMotion,
  stepPlace,
  vectorSourceId,
  webglSupported,
} from "../src/lib/atlas.js";

const REQUIRED = ["French Quarter", "Tremé", "Bywater", "Garden District", "Lower Ninth Ward", "Lakeview", "Mid-City", "Gentilly"];

test("places are a short list inside the metro, with the neighborhoods the view promises", () => {
  assert.ok(PLACES.length >= 8 && PLACES.length <= 10);
  assert.equal(new Set(PLACES.map((place) => place.id)).size, PLACES.length);
  for (const name of REQUIRED) assert.ok(PLACES.some((place) => place.name === name), name);
  for (const place of PLACES) {
    assert.ok(inMetro(place.lng, place.lat), place.id);
    assert.equal(placeCamera(place).center[0], place.lng);
    assert.equal(placeCamera(place).pitch, 60);
  }
  assert.ok(PLACES.some((place) => place.area === "Jefferson"));
});

test("the city camera sits over the crescent and the globe camera starts out in the Gulf", () => {
  assert.ok(inMetro(CITY_CAMERA.center[0], CITY_CAMERA.center[1]));
  assert.ok(CITY_CAMERA.zoom > 11 && CITY_CAMERA.zoom < 14);
  assert.ok(CITY_CAMERA.pitch > 40 && CITY_CAMERA.pitch <= 60);
  const [lng, lat] = GLOBE_CAMERA.center;
  assert.ok(lng < METRO_BOUNDS.east && lng > -100);
  assert.ok(lat < METRO_BOUNDS.south);
  assert.ok(GLOBE_CAMERA.zoom < 4);
});

test("arrow keys wrap the list and treat the overview as before the first place", () => {
  assert.equal(stepPlace(-1, 1, 10), 0);
  assert.equal(stepPlace(-1, -1, 10), 9);
  assert.equal(stepPlace(0, -1, 10), 9);
  assert.equal(stepPlace(9, 1, 10), 0);
  assert.equal(stepPlace(0, 1, 0), -1);
});

test("coordinates read as degrees, at a scale that separates neighborhoods", () => {
  assert.equal(formatCoords(29.9584, -90.0644), "29.96° N  ·  90.06° W");
  assert.equal(formatScore(55), "55.0");
  assert.equal(formatScore(null), "—");
});

test("a spin coasts, holds for 2.5s, then drifts at the globe's idle rate", () => {
  let state = { mode: "hold", hold: 0, yawRate: 0.5 };
  let spun = 0;
  for (let i = 0; i < 80 && Math.abs(state.yawRate) > MOTION.coastEpsilon; i++) {
    const next = stepMotion(state, 0.05);
    spun += Math.abs(next.bearingDeltaDeg);
    state = next;
    assert.equal(state.mode, "hold");
    assert.equal(state.hold, 0);
  }
  assert.ok(spun > 0);
  assert.ok(Math.abs(state.yawRate) <= MOTION.coastEpsilon);

  state = { mode: "hold", hold: 0, yawRate: 0 };
  let steps = 0;
  while (state.mode === "hold" && steps < 80) {
    state = stepMotion(state, 0.05);
    steps += 1;
  }
  assert.equal(state.mode, "drift");
  assert.ok(Math.abs(steps * 0.05 - MOTION.holdSeconds) < 0.06);

  const drift = stepMotion({ mode: "drift", hold: 0, yawRate: 0 }, 0.05);
  const expected = MOTION.driftRadiansPerSecond * 0.05 * (180 / Math.PI);
  assert.ok(Math.abs(drift.bearingDeltaDeg - expected) < 1e-9);
  assert.equal(MODE_LABEL.drift, "Drifting");
  assert.equal(MODE_LABEL.hold, "Holding");
  assert.equal(MODE_LABEL.focus, "Centering");
  assert.equal(MODE_LABEL.drag, "Turning");
});

test("reduced motion never drifts, and a drag or a flight adds no bearing", () => {
  const held = stepMotion({ mode: "drift", hold: 0, yawRate: 0 }, 0.05, { reducedMotion: true });
  assert.equal(held.mode, "hold");
  assert.equal(held.bearingDeltaDeg, 0);
  assert.equal(stepMotion({ mode: "drag", hold: 0, yawRate: 1 }, 1).bearingDeltaDeg, 0);
  assert.equal(stepMotion({ mode: "focus", hold: 4, yawRate: 1 }, 1).mode, "focus");
});

test("flood extrusion is tall over the city and nearly flat once a place is in front", () => {
  assert.ok(floodExtrusionMeters(80, 9) > 800);
  assert.ok(floodExtrusionMeters(80, CITY_CAMERA.zoom) > 50);
  assert.ok(floodExtrusionMeters(80, 14.15) < 20);
  assert.equal(floodExtrusionMeters(Number.NaN, 12), 0);
  for (const [zoom, perScore] of FLOOD_HEIGHT_STOPS) {
    assert.ok(Math.abs(sampleStops(FLOOD_HEIGHT_STOPS, zoom) - perScore) < 1e-9);
    assert.ok(Math.abs(floodExtrusionMeters(10, zoom) - 10 * perScore) < 1e-6);
  }
  const expr = floodHeightExpression();
  assert.equal(expr[0], "interpolate");
  assert.equal(expr.filter((part) => part === 12.4).length, 1);
});

test("quintile labels stay inside the A-zone fifths", () => {
  assert.equal(quintileLabel(5), "Top fifth");
  assert.equal(quintileLabel(1), "Lowest fifth");
  assert.equal(Object.keys(QUINTILE_COLOR).length, 5);
  assert.equal(QUINTILE_COLOR[5], "#e8b15a");
});

test("wide screens pad for the side sheet and phones pad for the bottom sheet", () => {
  assert.ok(mapPadding(1200, 800).left > mapPadding(1200, 800).right);
  assert.ok(mapPadding(390, 800).bottom > mapPadding(390, 800).top);
});

test("the vector source is whichever style layer actually draws buildings", () => {
  assert.equal(vectorSourceId({ layers: [{ id: "building", type: "fill", source: "openmaptiles", "source-layer": "building" }] }), "openmaptiles");
  assert.equal(vectorSourceId({ layers: [], sources: { streets: { type: "vector" } } }), "streets");
  assert.equal(vectorSourceId({}), null);
});

test("webgl support is false where there is no document", () => {
  assert.equal(webglSupported(undefined), false);
  assert.equal(webglSupported({ createElement: () => ({ getContext: () => null }) }), false);
  assert.equal(webglSupported({ createElement: () => ({ getContext: () => ({}) }) }), true);
});

test("the tract file is the A-zone FloodLens set the layer extrudes", () => {
  const fc = JSON.parse(readFileSync(new URL("../../etl/data/floodlens_tracts.geojson", import.meta.url), "utf8"));
  assert.equal(fc.type, "FeatureCollection");
  assert.ok(fc.features.length > 100);
  assert.match(fc.floodlens.zone_family, /A/);
  const props = fc.features[0].properties;
  assert.ok(props.geoid);
  assert.ok(props.quintile >= 1 && props.quintile <= 5);
  assert.equal(typeof props.score, "number");
});

test("ZIP outlines carry their latest market row; ZIPs without one are left out", async () => {
  const { zipMarketCollection, fifthBreaks, marketColorExpression } = await import("../src/lib/atlas.js");
  const square = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
  const zips = { features: ["70130", "70115", "70999"].map((zip) => ({ properties: { zip }, geometry: square })) };
  const rows = [
    { geo_level: "zip", geo_id: "70130", zhvi: 300000, zhvi_yoy_pct: 2.1, zhvi_month: "2026-09-01", median_sale_price: 350000, price_month: "2026-05-01", zori: 1600, months_supply: 4.2 },
    { geo_level: "zip", geo_id: "70115", zhvi: 450000 },
    { geo_level: "county", geo_id: "70999", zhvi: 1 },
  ];
  const data = zipMarketCollection(zips, rows);
  assert.deepEqual(data.features.map((f) => f.properties.zip), ["70130", "70115"]);
  assert.equal(data.features[0].id, 70130);
  assert.equal(data.features[0].properties.median_sale_price, 350000);
  assert.equal(data.features[1].properties.zori, null);
  const breaks = fifthBreaks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(breaks, [3, 5, 7, 9]);
  assert.deepEqual(fifthBreaks([]), [0, 0, 0, 0]);
  const expr = marketColorExpression(breaks);
  assert.equal(expr[0], "case");
  assert.deepEqual(expr[3].slice(0, 3), ["step", ["get", "zhvi"], "#1d3b3a"]);
});

test("parcel rows become points; a parcel with no assessed value is grey", async () => {
  const { parcelCollection, parcelColorExpression, PARCEL_NO_VALUE } = await import("../src/lib/atlas.js");
  const rows = [
    ["505 Yale Dr", "505 YALE DR", 30.0164, -90.2651, 22800, null, "AE"],
    ["505 Yale Dr", "505 YALE DR", 30.0164, -90.2651, 22800, null, "AE"], // the same parcel from a neighboring cell
    ["1033 Joliet St", "1033 JOLIET ST", 29.95, -90.11, null, 125000, "X"],
    ["No point", "NO POINT", null, null, 1, null, ""],
  ];
  const data = parcelCollection(rows);
  assert.equal(data.features.length, 2);
  assert.deepEqual(data.features[0].geometry.coordinates, [-90.2651, 30.0164]);
  assert.equal(data.features[0].properties.assessed, 22800);
  assert.equal(data.features[1].properties.assessed, -1);
  const expr = parcelColorExpression();
  assert.deepEqual(expr.slice(0, 3), ["case", ["<", ["get", "assessed"], 0], PARCEL_NO_VALUE]);
});

test("links go to the site's own pages and to FloodLens 3D at the tapped point", async () => {
  const { propertyReportUrl, marketPageUrl, ownershipPageUrl, floodLens3dUrl, atlasLayerFromSearch, atlasLayerHref } = await import("../src/lib/atlas.js");
  assert.equal(propertyReportUrl("505 Yale Dr"), "/property/?q=505+Yale+Dr");
  assert.equal(marketPageUrl("70130"), "/market/70130/");
  assert.equal(ownershipPageUrl("70130"), "/ownership/70130/");
  assert.equal(floodLens3dUrl(29.96412, -90.0365), "https://flood.nolaatlas.com/3d?lat=29.96412&lng=-90.03650");
  assert.equal(atlasLayerFromSearch(""), "flood");
  assert.equal(atlasLayerFromSearch("?layer=market"), "market");
  assert.equal(atlasLayerFromSearch("?layer=flood"), "flood");
  assert.equal(atlasLayerHref("", "market"), "/3d/?layer=market");
  assert.equal(atlasLayerHref("?layer=market", "flood"), "/3d/");
  assert.equal(atlasLayerHref("?layer=market", "market"), "/3d/?layer=market");
});
