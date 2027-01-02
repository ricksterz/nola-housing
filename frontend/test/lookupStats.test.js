import assert from "node:assert/strict";
import { test } from "node:test";
import {
  daysSinceBucket,
  hashLookupKey,
  lookupEventParams,
  noteLookup,
  paramsFromReport,
  readLookupStats,
  reportLookupKey,
  sanitizeEventParams,
  shareEventParams,
} from "../src/lib/lookupStats.js";
import { markLookupSource, peekLookupSource, takeLookupSource } from "../src/lib/lookupSource.js";

function memory() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

const DAY = 86400000;
const NOW = Date.parse("2026-12-31T12:00:00Z");

test("days since the last lookup fall into coarse buckets", () => {
  assert.equal(daysSinceBucket(null, NOW), "first");
  assert.equal(daysSinceBucket(NOW - 1000, NOW), "same_day");
  assert.equal(daysSinceBucket(NOW - 3 * DAY, NOW), "1_7");
  assert.equal(daysSinceBucket(NOW - 20 * DAY, NOW), "8_30");
  assert.equal(daysSinceBucket(NOW - 40 * DAY, NOW), "31_plus");
});

test("a lookup is a repeat only after the same report was counted on this device", () => {
  const store = memory();
  const first = noteLookup("p:orleans:103109601", { storage: store, now: NOW, enabled: true });
  assert.deepEqual(first, { repeat: false, daysSince: "first" });
  const again = noteLookup("p:orleans:103109601", { storage: store, now: NOW + 2 * DAY, enabled: true });
  assert.deepEqual(again, { repeat: true, daysSince: "1_7" });
  const other = noteLookup("p:jefferson:0820020036", { storage: store, now: NOW + 2 * DAY, enabled: true });
  assert.equal(other.repeat, false);
  assert.equal(readLookupStats(store).keys[0], hashLookupKey("p:jefferson:0820020036"));
});

test("analytics off writes nothing and reports a first lookup", () => {
  const store = memory();
  const flags = noteLookup("p:orleans:1", { storage: store, now: NOW, enabled: false });
  assert.deepEqual(flags, { repeat: false, daysSince: "first" });
  assert.deepEqual(readLookupStats(store), { lastAt: null, keys: [] });
});

test("event params keep parish and ZIP and drop an address or owner name", () => {
  const parcel = paramsFromReport(
    { parcel: { parish: "orleans", zip_code: "70130", parcel_id: "103109601", full_address: "1 Poydras St", owner_name: "SECRET" } },
    { entrySource: "search", repeat: false, daysSince: "first" },
  );
  assert.deepEqual(parcel, {
    parish: "orleans",
    zip: "70130",
    entry_source: "search",
    repeat_lookup: "no",
    days_since_last_lookup: "first",
    report_kind: "parcel",
  });
  const sneaky = sanitizeEventParams("property_lookup", {
    parish: "orleans",
    zip: "70130",
    entry_source: "url",
    repeat_lookup: "yes",
    days_since_last_lookup: "8_30",
    report_kind: "parcel",
    address: "1 Poydras St, New Orleans, LA 70130",
    owner: "SECRET",
  });
  assert.equal(sneaky.address, undefined);
  assert.equal(sneaky.owner, undefined);
  assert.equal(JSON.stringify(sneaky).includes("Poydras"), false);
  assert.equal(sanitizeEventParams("search_address", { zip: "70130" }), null);
});

test("a building report uses the lot ZIP and never the street", () => {
  const params = paramsFromReport(
    { building: { parish: "orleans", full: "1300 Perdido St, New Orleans, LA 70112", lot: { zip_code: "70112" } } },
    { entrySource: "sample", repeat: true, daysSince: "same_day" },
  );
  assert.equal(params.report_kind, "building");
  assert.equal(params.zip, "70112");
  assert.equal(params.entry_source, "sample");
  assert.equal(reportLookupKey({ building: { parish: "orleans", full: "1300 Perdido St, New Orleans, LA 70112" } }).startsWith("b:"), true);
});

test("share params are the GA4 recommended ones, without an item id", () => {
  assert.deepEqual(shareEventParams("web_share"), { method: "web_share", content_type: "property_report" });
  assert.deepEqual(sanitizeEventParams("share", { method: "copy_link", item_id: "1 Poydras St" }), {
    method: "copy_link",
    content_type: "property_report",
  });
});

test("feedback_submit keeps only helpful yes or no, and a known site", () => {
  assert.deepEqual(sanitizeEventParams("feedback_submit", { helpful: "yes", deciding: "Whether to buy" }), {
    helpful: "yes",
  });
  assert.deepEqual(sanitizeEventParams("feedback_submit", { helpful: "no", site: "atlas", data_wish: "secret" }), {
    helpful: "no",
    site: "atlas",
  });
  assert.deepEqual(sanitizeEventParams("feedback_submit", { helpful: "yes", site: "flood" }), {
    helpful: "yes",
    site: "flood",
  });
  assert.deepEqual(sanitizeEventParams("feedback_submit", { helpful: "no" }), { helpful: "no" });
  assert.equal(sanitizeEventParams("feedback_submit", { helpful: "maybe", deciding: "secret" }), null);
});

test("lookup params reject a parish or ZIP that isn't one", () => {
  const params = lookupEventParams({
    parish: "1 Poydras St",
    zip: "70130 extra",
    entrySource: "not-a-source",
    repeat: false,
    daysSince: "yesterday",
    reportKind: "parcel",
  });
  assert.equal(params.parish, undefined);
  assert.equal(params.zip, undefined);
  assert.equal(params.entry_source, "url");
  assert.equal(params.days_since_last_lookup, "first");
});

test("the entry source is remembered for the next report and then cleared", () => {
  const store = memory();
  markLookupSource("owner", store);
  assert.equal(peekLookupSource(store), "owner");
  assert.equal(takeLookupSource("url", store), "owner");
  assert.equal(peekLookupSource(store), null);
  assert.equal(takeLookupSource("url", store), "url");
  markLookupSource("not-a-source", store);
  assert.equal(peekLookupSource(store), null);
});
