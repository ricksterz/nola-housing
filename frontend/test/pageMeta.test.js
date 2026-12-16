import assert from "node:assert/strict";
import { test } from "node:test";
import { pageMeta } from "../src/lib/pageMeta.js";

// The same strings etl/prerender.py writes into the static HTML. A searched address never
// changes the title: property and owner pages share their tab's title.
const GEOS = [
  { geo_level: "county", geo_id: "22071", name: "Orleans Parish", parish: "orleans" },
  { geo_level: "county", geo_id: "22051", name: "Jefferson Parish", parish: "jefferson" },
  { geo_level: "zip", geo_id: "70130", name: "French Quarter", parish: "orleans" },
];

test("page titles match the pre-built HTML crawlers read", () => {
  assert.equal(pageMeta("home", {}, null).title, "New Orleans Property Search: Owner, Flood & Schools · NOLA Atlas");
  assert.equal(pageMeta("home", {}, null).canonical, "https://nolaatlas.com/");

  const property = "New Orleans Assessor Property Search by Address · NOLA Atlas";
  assert.equal(pageMeta("property", {}, null).title, property);
  assert.equal(pageMeta("property", { q: "1 Poydras St" }, null).title, property);
  assert.equal(pageMeta("property", { q: "1 Poydras St" }, null).canonical, "https://nolaatlas.com/property/");

  assert.equal(pageMeta("about", {}, null).title, "About NOLA Atlas: Assessor, Flood & Market Data Sources");
  assert.equal(pageMeta("about", {}, null).canonical, "https://nolaatlas.com/about/");

  const market = "New Orleans Home Values & Median Home Prices by ZIP · NOLA Atlas";
  assert.equal(pageMeta("overview", {}, null).title, market);
  assert.equal(pageMeta("overview", {}, null).canonical, "https://nolaatlas.com/market/");
  assert.equal(
    pageMeta("overview", { geo: "zip:70130" }, GEOS).title,
    "70130 · French Quarter housing market · NOLA Atlas"
  );

  assert.equal(pageMeta("power", {}, null).title, "Louisiana AI Data Centers & Power Plants Tracker · NOLA Atlas");
  assert.equal(pageMeta("power", {}, null).canonical, "https://nolaatlas.com/power/");

  const orleans = "Who Owns New Orleans? Orleans Parish Property Owners · NOLA Atlas";
  assert.equal(pageMeta("ownership", { geo: "county:22071" }, GEOS).title, orleans);
  assert.equal(pageMeta("ownership", { geo: "county:22071" }, null).title, orleans);
  assert.equal(pageMeta("ownership", { geo: "county:22071" }, GEOS).canonical, "https://nolaatlas.com/ownership/orleans/");
  assert.equal(
    pageMeta("ownership", { geo: "county:22051" }, GEOS).title,
    "Who owns Jefferson Parish · NOLA Atlas"
  );
  assert.equal(
    pageMeta("ownership", { geo: "zip:70130" }, GEOS).title,
    "Who owns 70130 · French Quarter · NOLA Atlas"
  );
  assert.equal(pageMeta("ownership", {}, null).title, "Who owns New Orleans and Metairie · NOLA Atlas");
  assert.equal(pageMeta("ownership", { owner: "city-of-new-orleans" }, GEOS).title, "Owner · NOLA Atlas");
  assert.equal(pageMeta("ownership", { owner: "city-of-new-orleans" }, GEOS).canonical, "https://nolaatlas.com/ownership/");
});
