import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GEO, PARISH_DEFAULT_ZIP, scopeForGeo } from "../src/lib/geo.js";

test("the market opens on an Orleans ZIP, matching the Orleans snapshot", () => {
  assert.equal(DEFAULT_GEO.geo_id, "70115");
  assert.equal(scopeForGeo(DEFAULT_GEO), "22071");
  assert.equal(PARISH_DEFAULT_ZIP["22071"], "70115");
  assert.equal(PARISH_DEFAULT_ZIP["22051"], "70005");
});

test("a ZIP's snapshot scope is its parish", () => {
  assert.equal(scopeForGeo({ geo_level: "zip", geo_id: "70005" }), "22051");
  assert.equal(scopeForGeo({ geo_level: "zip", geo_id: "70121" }), "22051");
  assert.equal(scopeForGeo({ geo_level: "zip", geo_id: "70130" }), "22071");
  assert.equal(scopeForGeo({ geo_level: "county", geo_id: "22051" }), "22051");
  assert.equal(scopeForGeo({ geo_level: "metro", geo_id: "35380" }), "35380");
  assert.equal(scopeForGeo(null), "22071");
});

test("a loaded geography wins over the built-in ZIP list", () => {
  const geos = [{ geo_level: "zip", geo_id: "70115", parish: "jefferson" }];
  assert.equal(scopeForGeo({ geo_level: "zip", geo_id: "70115" }, geos), "22051");
});
