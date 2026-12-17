import assert from "node:assert/strict";
import { test } from "node:test";
import { zipMarketFigures, zipMarketPath } from "../src/lib/zipMarket.js";

const row = {
  geo_level: "zip",
  geo_id: "70115",
  zhvi: 538000,
  zhvi_yoy_pct: 1.4,
  zhvi_month: "2026-09-01",
  median_sale_price: 525000,
  price_yoy_pct: -2.1,
  price_month: "2026-05-01",
  zori: 2140,
  zori_yoy_pct: 3.2,
  zori_month: "2026-09-01",
};

test("a scorecard row supplies home value, sale price and rent, each with its own change", () => {
  const figures = zipMarketFigures({ zhvi: 1, redfin_median_sale_price: 2, zori: 3 }, row);
  assert.deepEqual(
    figures.map((f) => f.key),
    ["zhvi", "sale", "rent"],
  );
  assert.equal(figures[0].value, 538000);
  assert.equal(figures[0].yoy, 1.4);
  assert.equal(figures[0].month, "2026-09-01");
  assert.equal(figures[1].value, 525000);
  assert.equal(figures[1].yoy, -2.1);
  assert.equal(figures[2].value, 2140);
  assert.equal(figures[2].per, "mo");
  assert.equal(figures[2].source, "Zillow ZORI");
});

test("without a scorecard row, only the parcel's own figures show, and no change is invented", () => {
  const figures = zipMarketFigures({ zhvi: 538000, zori: null, redfin_median_sale_price: null }, null);
  assert.deepEqual(figures.map((f) => [f.key, f.value, f.yoy, f.month]), [["zhvi", 538000, null, null]]);
});

test("a missing series is left out", () => {
  const figures = zipMarketFigures({}, { zhvi: 400000, median_sale_price: null, zori: null });
  assert.deepEqual(figures.map((f) => f.key), ["zhvi"]);
  assert.equal(zipMarketFigures({}, null).length, 0);
  assert.equal(zipMarketFigures(null, { zhvi: "nope" }).length, 0);
});

test("the market link is the ZIP's market page", () => {
  assert.equal(zipMarketPath("70115"), "/market/70115/");
  assert.equal(zipMarketPath(""), null);
  assert.equal(zipMarketPath("7011"), null);
  assert.equal(zipMarketPath("metro"), null);
});
