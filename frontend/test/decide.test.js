import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CRITERIA,
  DEFAULT_WEIGHTS,
  formatValue,
  rankZips,
  standouts,
  weightsFromParam,
  weightsToParam,
  yearlyCost,
  zipRows,
} from "../src/lib/decide.js";

const tax = { full_rate: 0.01, effective_rate: 0.008 };
const flood = (median) => ({ all: { median } });
const scorecard = {
  rows: [
    { geo_level: "metro", geo_id: "35380", zhvi: 1 },
    { geo_level: "zip", geo_id: "70001", name: "A", parish: "jefferson", zhvi: 200000, zhvi_yoy_pct: 2, months_supply: 6, gross_yield_pct: 8 },
    { geo_level: "zip", geo_id: "70002", name: "B", parish: "jefferson", zhvi: 300000, zhvi_yoy_pct: 1, months_supply: 4, gross_yield_pct: 6 },
    { geo_level: "zip", geo_id: "70130", name: "C", parish: "orleans", zhvi: 900000, zhvi_yoy_pct: -1, months_supply: 8, gross_yield_pct: null },
  ],
};
const costs = {
  homestead_exempt_value: 75000,
  zips: {
    70001: { tax, flood: flood(1200), zones: { properties: 100, sfha: 60 } },
    70002: { tax, flood: flood(1000), zones: { properties: 100, sfha: 10 } },
    70130: { tax, flood: flood(900) },
  },
};
const zips = zipRows(scorecard, costs);

test("only ZIP rows are ranked, each with its costs entry", () => {
  assert.deepEqual(zips.map((z) => z.zip), ["70001", "70002", "70130"]);
  assert.equal(zips[0].costs.zones.sfha, 60);
});

test("the cost criterion is a year of tax (after the homestead exemption) and flood insurance per dollar of value", () => {
  const cost = CRITERIA.find((c) => c.key === "cost");
  const yearly = Math.round(0.01 * (200000 - 75000) + 1200);
  assert.equal(yearlyCost(zips[0]), yearly);
  assert.equal(cost.value(zips[0]), yearly / 200000);
  assert.equal(cost.value({ row: { zhvi: 1 }, costs: { tax } }), null); // no flood premium: no figure
  assert.equal(formatValue("costShare", yearly / 200000, zips[0]), "1.23% of value ($2,450 a year)");
});

test("a criterion's part is the ZIP's standing among ZIPs with the figure, best 100", () => {
  const [only] = rankZips(zips, { price: 1 });
  assert.equal(only.zip, "70001"); // cheapest
  const parts = Object.fromEntries(rankZips(zips, { price: 1 }).map((r) => [r.zip, r.parts.price]));
  assert.deepEqual(parts, { 70001: 100, 70002: 50, 70130: 0 });
});

test("weights decide the order; a weighted figure a ZIP lacks counts as the middle and is flagged", () => {
  const rental = rankZips(zips, { yield: 5, choice: 1 });
  assert.equal(rental[0].zip, "70001");
  const c = rental.find((r) => r.zip === "70130");
  assert.deepEqual(c.missing, ["yield"]);
  assert.equal(c.score, Math.round((5 * 50 + 1 * 100) / 6)); // no yield: 50; most supply: 100
  const flood = rankZips(zips, { flood: 1 });
  assert.deepEqual(flood.map((r) => [r.zip, r.score]), [["70002", 100], ["70130", 50], ["70001", 0]]);
  assert.equal(rankZips(zips, {})[0].score, null); // nothing weighted: no scores
});

test("standouts name the strong and weak weighted criteria", () => {
  const top = rankZips(zips, { price: 3, trend: 1, flood: 2 })[0];
  assert.deepEqual(standouts(top, { price: 3, trend: 1, flood: 2 }), { strong: ["price", "trend"], weak: ["flood"] });
});

test("weights round-trip through the URL, and bad input falls back to the defaults", () => {
  const w = { price: 5, cost: 0, flood: 3, trend: 1, choice: 2, yield: 4 };
  assert.equal(weightsToParam(w), "5-0-3-1-2-4");
  assert.deepEqual(weightsFromParam("5-0-3-1-2-4"), w);
  assert.deepEqual(weightsFromParam("9-9"), DEFAULT_WEIGHTS);
  assert.deepEqual(weightsFromParam("<script>"), DEFAULT_WEIGHTS);
  assert.deepEqual(weightsFromParam("7-0-0-0-0-0"), DEFAULT_WEIGHTS); // only 0–5
});

test("values read as text", () => {
  assert.equal(formatValue("money", 312400), "$312K");
  assert.equal(formatValue("money", 1250000), "$1.25M");
  assert.equal(formatValue("share", 0.184), "18% high-risk");
  assert.equal(formatValue("change", -1.25), "−1.3%");
  assert.equal(formatValue("months", 4.06), "4.1 months");
  assert.equal(formatValue("pct", null), "no data");
});
