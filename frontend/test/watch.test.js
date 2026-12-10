import assert from "node:assert/strict";
import { test } from "node:test";
import { alertFor, countsText, digestLine, feedRows, fieldsText, watchDigest } from "../src/lib/watch.js";

const HOME = "1116 Vallette St, New Orleans, LA 70114";
const FEED = {
  updated: "2026-12-01",
  from: "2026-08-15",
  items: [
    [HOME, "owner", "2026-12-01", "70114"],
    [HOME, "sale", "2026-12-01", "70114"],
    [HOME, "zone", "2026-09-01", "70114"], // before it was saved
    ["2 Other St, New Orleans, LA 70114", "sale", "2026-11-20", "70114"],
    ["3 Far St, New Orleans, LA 70115", "owner", "2026-11-20", "70115"],
    ["4 Old St, New Orleans, LA 70114", "sale", "2026-10-01", "70114"], // outside 30 days
    ["junk"],
    [HOME, "mailing", "2026-12-01", "70114"], // not a feed field
  ],
};
const LIST = [
  { type: "property", id: HOME, label: "1116 Vallette St", savedAt: "2026-10-05T12:00:00Z" },
  { type: "property", id: "9 Quiet St", label: "9 Quiet St", savedAt: "2026-10-05T12:00:00Z" },
  { type: "zip", id: "70114", label: "70114 (Algiers)", savedAt: "2026-10-05T12:00:00Z" },
  { type: "zip", id: "70130", label: "70130", savedAt: "2026-10-05T12:00:00Z" },
  { type: "owner", id: "someone", label: "Someone", savedAt: "2026-10-05T12:00:00Z" },
];

test("feed rows drop malformed entries and unknown fields", () => {
  assert.equal(feedRows(FEED).length, 6);
  assert.deepEqual(feedRows(null), []);
});

test("a digest matches saved homes after they were saved, and counts saved ZIPs", () => {
  const d = watchDigest(FEED, LIST);
  assert.equal(d.since, "2026-11-02");
  assert.deepEqual(d.homes, [{ id: HOME, label: "1116 Vallette St", fields: ["owner", "sale"], date: "2026-12-01" }]);
  assert.deepEqual(d.zips, [{ id: "70114", label: "70114 (Algiers)", counts: { owner: 1, sale: 2 }, total: 3 }]);
});

test("the window starts no earlier than the feed's own start", () => {
  const d = watchDigest({ ...FEED, from: "2026-11-25" }, LIST, { days: 30 });
  assert.equal(d.since, "2026-11-25");
  assert.deepEqual(d.zips[0].counts, { owner: 1, sale: 1 });
});

test("an empty or missing feed gives an empty digest", () => {
  assert.deepEqual(watchDigest(null, LIST), { since: null, updated: null, homes: [], zips: [] });
  assert.equal(digestLine(watchDigest(null, LIST)), null);
});

test("text for counts, fields and a notification line", () => {
  assert.equal(countsText({ sale: 2, owner: 1, zone: 1 }), "1 new owner · 2 sales · 1 flood zone change");
  assert.equal(fieldsText(["owner", "sale"]), "new owner, sale");
  assert.equal(digestLine(watchDigest(FEED, LIST)), "1116 Vallette St: new owner, sale. 70114 (Algiers): 1 new owner · 2 sales");
});

test("an alert covers only what came after the last one, and says so when nothing moved", () => {
  const first = alertFor(FEED, LIST);
  assert.equal(first.title, "NOLA Atlas: 2 saved items changed");
  assert.equal(first.body, "1116 Vallette St: new owner, sale. 70114 (Algiers): 1 new owner · 2 sales");
  assert.equal(first.updated, "2026-12-01");
  // The last alert covered up to Nov 20: only Dec 1 is news.
  const next = alertFor(FEED, LIST, "2026-11-20");
  assert.equal(next.body, "1116 Vallette St: new owner, sale. 70114 (Algiers): 1 new owner · 1 sale");
  // Nothing after the last alert: a plain "updated" notice.
  const none = alertFor(FEED, LIST, "2026-12-01");
  assert.deepEqual(none, {
    title: "NOLA Atlas: new data",
    body: "The Assessor's roll and FEMA's flood map were updated. Nothing you saved changed.",
    updated: "2026-12-01",
    changed: false,
  });
  assert.equal(alertFor(FEED, []).changed, false);
});
